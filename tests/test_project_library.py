import copy
import base64
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch, MagicMock

from feature_client import StaffConnection
from estimator.active_pricing import active_configuration
from estimator.catalog import ValidationError, baseline, validate_configuration
from estimator.commercial_sources import source_id
from estimator.native_dialogs import NativeDialogs, SaveSelection
from estimator.project_file import export_project, project_filename, project_download_header, LEGACY_CALCULATOR_IDS, MAX_PROJECT_FILE, PROJECT_FILE_LIMIT_LABEL
from estimator.schedule_rows import blank_schedule_defaults
from estimator.project_library import ProjectLibrary, file_fingerprint, _DIALOG_LOCK, _linked
from estimator.server import create_server
from estimator.storage import Store


class Chooser:
    folder = None
    selection = None
    opened = None

    def __init__(self):
        self.calls = []

    def choose_folder(self, initial_directory):
        self.calls.append(("folder", initial_directory))
        return self.folder

    def choose_save(self, initial_directory, filename):
        self.calls.append(("save", initial_directory, filename))
        return self.selection

    def choose_open(self, initial_directory):
        self.calls.append(("open", initial_directory))
        return self.opened


def database_rows(store):
    with store.connect() as db:
        return {table: db.execute(f"SELECT * FROM {table} ORDER BY 1").fetchall()
                for table in ("settings", "quotes", "calculator_states", "app_preferences")}


def complete_estimate(value=None):
    """Synthetic metadata for explicit file-write tests, not legacy load fixtures."""
    return {'project_no':'Synthetic Project','client':'Synthetic Company','site_address':'Synthetic Site',
            'contact_name':'Synthetic Contact','contact_phone':'0400 000 001','contact_email':'project@example.test',**(value or {})}


def complete_missing_metadata(value):
    # Explicitly correct an incomplete imported Project before exercising Save.
    return {**value,**{key:default for key,default in complete_estimate().items() if not value.get(key)}}


class ProjectLibraryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory() as temporary:
            cls.payload = export_project(Store(Path(temporary) / "source.sqlite3"), {
                "estimate": complete_estimate({"project_no": "Project 17", "client": "A client", "measurements": "Keep this note"}),
                "calculators": {"steel_vermiculite": {"inputs": {"SCHEDULE": {"AA1009": "Last location", "A1009": "LAST"}}}},
            })
        snapshot = json.loads(cls.payload)
        cls.request = {"estimate": snapshot["estimate"],
                       "calculators": {key: {"inputs": value["inputs"]} for key, value in snapshot["calculators"].items()}}

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name).resolve()
        self.folder = self.root / "Estimates"
        self.folder.mkdir()
        self.store = Store(self.root / "state.sqlite3")
        self.dialogs = Chooser()
        self.library = ProjectLibrary(self.store, self.dialogs)
        self.addCleanup(self.library.close)

    def complete_listing(self, **options):
        for _ in range(100):
            listing = self.library.listing(**options)
            if not listing["scan_pending"]:
                return listing
            options["refresh"] = False
        self.fail("The project folder scan did not finish within 100 batches.")

    def test_follow_up_saved_file_copy_replays_and_legacy_projection(self):
        path = self.folder / 'Alpha.cf.json'
        copy_path = self.folder / 'Copy.cf.json'
        first = {"id":"ab317c67-92ff-4063-812b-e8089511ff8d", "next_action":"Book visit", "follow_up_date":"2027-01-05", "status":""}
        second = {"id":"d396b89a-c4e1-40a8-9539-894db34b97c4", "next_action":"Request plans", "follow_up_date":"2027-02-05", "status":""}
        self.dialogs.selection = SaveSelection(str(path), None)
        created = self.library.save_as({**self.request, "project_follow_up":{"actions":[first, second]}})
        completed = {**first, "status":"Completed"}
        saved = self.library.save({**self.request, "save_token":created["file"]["save_token"], "project_follow_up":{"actions":[completed, second]}})
        wrapper = saved["project"]["project_follow_up"]
        self.assertEqual([(event["id"], event["status"]) for event in wrapper["history"]], [(first["id"], "Completed")])
        # The older browser only knows the projected text/date pair and must retain all other actions and history.
        legacy = self.library.save({**self.request, "save_token":saved["file"]["save_token"],
                                    "project_follow_up":{"next_action":"Updated plans","follow_up_date":"2027-04-02"}})
        updated = legacy["project"]["project_follow_up"]
        self.assertEqual(updated["actions"], [completed, {**second, "next_action":"Updated plans", "follow_up_date":"2027-04-02"}])
        self.assertEqual(updated["history"], wrapper["history"])
        original = path.read_bytes()
        self.dialogs.selection = SaveSelection(str(copy_path), None)
        copy_result = self.library.save_as({**self.request, "project_follow_up":updated})
        self.assertEqual(copy_result["project"]["project_follow_up"],updated)
        copy_current = self.library.save({**self.request, "save_token":copy_result["file"]["save_token"],
                                          "project_follow_up":{"actions":[completed, {**updated["actions"][1], "status":"Canceled"}]}})
        self.assertEqual([row["status"] for row in copy_current["project"]["project_follow_up"]["history"]], ["Completed", "Canceled"])
        self.assertEqual(path.read_bytes(),original)
        with self.assertRaises(ValidationError):
            self.library.save({**self.request, "save_token":copy_current["file"]["save_token"], "project_follow_up":{"actions":[completed]}})

    def test_linked_navigation_requires_authorized_matching_file_including_native_project(self):
        first = self.root / 'native.cf.json'
        second = self.root / 'copy.cf.json'
        for path in (first, second):
            path.write_bytes(self.payload)
        target = {'source':source_id(first), 'owner':'', 'project_no':'Project 17'}
        with self.assertRaises(ValidationError):
            self.library.load_linked(target)
        self.dialogs.opened = str(first)
        self.library.open_file()
        self.assertEqual(self.library.load_linked(target)['file']['path'], str(first))
        for bad in ({'source':source_id(second)}, {'owner':'wrong owner'}, {'project_no':'another bid'}):
            with self.assertRaises(ValidationError):
                self.library.load_linked({**target, **bad})
        first.write_bytes(self.payload + b'\n')
        with self.assertRaises(ValidationError):
            self.library.load_linked(target)

    def test_schema_upgrade_adds_preference_without_rewriting_existing_data(self):
        database = self.root / "old.sqlite3"
        # A valid shared pricing record already using the active catalog should
        # survive a preference-only upgrade byte for byte, including its whitespace.
        original_settings = json.dumps(validate_configuration(active_configuration({})), indent=1)
        with sqlite3.connect(database) as db:
            db.executescript("CREATE TABLE settings(id INTEGER PRIMARY KEY,data TEXT);"
                             "CREATE TABLE quotes(id TEXT PRIMARY KEY,title TEXT,updated_at TEXT,data TEXT);"
                             "CREATE TABLE calculator_states(id TEXT PRIMARY KEY,data TEXT,updated_at TEXT);"
                             "INSERT INTO quotes VALUES('old','Original','date','original quote bytes');"
                             "INSERT INTO calculator_states VALUES('ductwork','original calculator bytes','date');"
                             "PRAGMA user_version=2;")
            db.execute("INSERT INTO settings VALUES(1,?)", (original_settings,))
        db.close()
        upgraded = Store(database)
        upgraded.set_project_folder(self.folder)
        self.assertEqual(Store(database).project_folder(), str(self.folder))
        rows = database_rows(upgraded)
        self.assertEqual(rows["settings"], [(1, original_settings)])
        self.assertEqual(rows["quotes"], [("old", "Original", "date", "original quote bytes")])
        self.assertEqual(rows["calculator_states"], [("ductwork", "original calculator bytes", "date")])
        with upgraded.connect() as db:
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], 3)

    def test_cancel_and_invalid_snapshot_never_write_or_open_unnecessary_dialog(self):
        before = database_rows(self.store)
        self.assertEqual(self.library.save_as(self.request), {"cancelled": True})
        self.assertEqual(self.library.link_folder(), {"cancelled": True})
        calls = len(self.dialogs.calls)
        malformed = copy.deepcopy(self.request)
        malformed["calculators"]["steel_vermiculite"]["inputs"] = {"SCHEDULE": {"Z1009": "forged"}}
        with self.assertRaises(ValidationError):
            self.library.save_as(malformed)
        self.assertEqual(len(self.dialogs.calls), calls)
        self.assertEqual(database_rows(self.store), before)
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_save_load_and_initial_link_preserve_complete_snapshot_and_other_storage(self):
        self.store.save_quote({"title": "Legacy quote", "inputs": {"B15": 17.25}})
        spray = baseline()["rate_groups"]["sprays"][1]["inventory_id"]
        self.store.save_configuration({"inventory": {spray: {"supplier_price": 987.65, "markup": 0}}})
        self.store.save_calculator_state("ductwork", {"CALCULATOR": {"B1010": "Existing local mark"}})
        before = database_rows(self.store)
        target = self.folder / "Project 17.ceasefire-project.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        result = self.library.save_as(self.request)
        self.assertFalse(result["cancelled"])
        self.assertTrue(result["file"]["in_linked_folder"])
        self.assertEqual(result["folder"], str(self.folder))
        self.assertEqual(self.dialogs.calls, [("save", None, "Project 17- A client- Synthetic Site.cf.json")])
        self.assertEqual(json.loads(target.read_bytes()), json.loads(self.payload))
        self.assertEqual(result["project"]["estimate"]["id"], None)
        listing = self.library.listing()
        self.assertEqual(len(listing["files"]), 1)
        loaded = self.library.load(listing["files"][0]["id"])
        self.assertEqual(loaded["calculators"]["steel_vermiculite"]["inputs"]["SCHEDULE"]["AA1009"], "Last location")
        self.assertEqual(loaded["estimate"]["configuration"], result["project"]["estimate"]["configuration"])
        after = database_rows(self.store)
        for table in ("settings", "quotes", "calculator_states"):
            self.assertEqual(after[table], before[table])

    def test_project_folder_browser_lists_nested_files_and_opens_only_valid_relative_files(self):
        client = self.folder / "Client"
        documents = client / "Documents"
        documents.mkdir(parents=True)
        project_path = client / "Quote.cf.json"
        project_path.write_bytes(self.payload)
        (client / "manual note.txt").write_text("note", encoding="utf-8")
        (documents / "inspection.pdf").write_bytes(b"pdf")
        self.store.set_project_folder(self.folder)
        listing = self.complete_listing(refresh=True)
        project_id = listing["files"][0]["id"]

        root = self.library.browse_files({"id": project_id, "relative_path": ""})
        self.assertEqual(root["project"]["name"], "Quote.cf.json")
        self.assertEqual([(entry["type"], entry["name"]) for entry in root["entries"]],
                         [("folder", "Documents"), ("file", "manual note.txt"), ("file", "Quote.cf.json")])
        nested = self.library.browse_files({"id": project_id, "relative_path": "Documents"})
        self.assertEqual(nested["entries"][0]["relative_path"], "Documents/inspection.pdf")
        with patch("estimator.project_library._open_default_file") as opened:
            result = self.library.open_project_file({"id": project_id, "relative_path": "Documents/inspection.pdf"})
        opened.assert_called_once_with(documents / "inspection.pdf")
        self.assertEqual(result["relative_path"], "Documents/inspection.pdf")
        for relative in ("../Outside.txt", "Documents/../Quote.cf.json", "/absolute.txt", "Documents\\inspection.pdf",
                         "Documents/bad:name.pdf", "Documents/bad\x00name.pdf"):
            with self.assertRaises(ValidationError, msg=relative):
                self.library.open_project_file({"id": project_id, "relative_path": relative})

    def test_link_persists_but_later_save_elsewhere_does_not_relink(self):
        self.dialogs.folder = str(self.folder)
        self.assertEqual(self.library.link_folder()["folder"], str(self.folder))
        outside = self.root / "Outside.cf.json"
        self.dialogs.selection = SaveSelection(str(outside), None)
        result = self.library.save_as(self.request)
        self.assertFalse(result["file"]["in_linked_folder"])
        self.assertIsNone(result["file"]["id"])
        self.assertEqual(result["folder"], str(self.folder))
        self.assertEqual(self.dialogs.calls[-1][1], str(self.folder / "Project 17- A client- Synthetic Site"))
        self.assertEqual(Store(self.store.path).project_folder(), str(self.folder))
        self.assertEqual(self.library.listing()["files"], [])

    def test_save_as_creates_quote_folder_before_dialog_and_reuses_it(self):
        self.store.set_project_folder(self.folder)
        expected = self.folder / "Project 17- A client- Synthetic Site"
        before = database_rows(self.store)
        def choose(initial_directory, filename):
            self.assertEqual(Path(initial_directory), expected)
            self.assertTrue(expected.is_dir())
            self.assertEqual(filename, "Project 17- A client- Synthetic Site.cf.json")
            return None
        self.dialogs.choose_save = choose
        self.assertEqual(self.library.save_as(self.request), {"cancelled": True})
        note = expected / "Keep.txt"
        note.write_text("Existing quote contents", encoding="utf-8")
        self.assertEqual(self.library.save_as(self.request), {"cancelled": True})
        self.assertEqual(note.read_text(), "Existing quote contents")
        self.assertEqual(database_rows(self.store), before)

    def test_quote_folder_failure_and_invalid_snapshot_do_not_open_dialog(self):
        self.store.set_project_folder(self.folder)
        malformed = copy.deepcopy(self.request)
        malformed["calculators"]["steel_vermiculite"]["inputs"] = {"SCHEDULE": {"Z1009": "forged"}}
        with self.assertRaises(ValidationError):
            self.library.save_as(malformed)
        self.assertEqual(list(self.folder.iterdir()), [])
        with patch("estimator.project_library.Path.mkdir", side_effect=PermissionError("denied")):
            with self.assertRaisesRegex(ValidationError, "quote folder could not be created"):
                self.library.save_as(self.request)
        self.assertEqual(self.dialogs.calls, [])

    def test_quote_folder_save_and_later_save_keep_original_file_location(self):
        self.store.set_project_folder(self.folder)
        quote_folder = self.folder / "Project 17- A client- Synthetic Site"
        target = quote_folder / "Project 17- A client- Synthetic Site.cf.json"
        def choose(initial_directory, filename):
            self.assertTrue(quote_folder.is_dir())
            self.assertEqual(Path(initial_directory) / filename, target)
            return SaveSelection(str(target), None)
        self.dialogs.choose_save = choose
        saved = self.library.save_as(self.request)
        self.assertEqual(json.loads(target.read_bytes()), json.loads(self.payload))
        self.assertTrue(saved["file"]["in_linked_folder"])
        changed = copy.deepcopy(self.request)
        changed["save_token"] = saved["file"]["save_token"]
        changed["estimate"]["project_no"] = "Renamed quote"
        self.dialogs.choose_save = lambda *_: self.fail("Save must not reopen Save As")
        self.library.save(changed)
        self.assertEqual(json.loads(target.read_bytes())["estimate"]["project_no"], "Renamed quote")
        self.assertEqual([path.name for path in self.folder.iterdir()], [quote_folder.name])

    def test_quote_folder_rejects_file_collision_and_redirected_folder(self):
        self.store.set_project_folder(self.folder)
        expected = self.folder / "Project 17- A client- Synthetic Site"
        expected.write_text("Keep existing file", encoding="utf-8")
        with self.assertRaises(ValidationError):
            self.library.save_as(self.request)
        self.assertEqual(expected.read_text(), "Keep existing file")
        self.assertEqual(self.dialogs.calls, [])
        expected.unlink()
        outside = self.root / "Outside"
        outside.mkdir()
        expected.mkdir()
        original_lstat = Path.lstat
        def junction(path, *args, **kwargs):
            info = original_lstat(path, *args, **kwargs)
            if path == expected:
                return SimpleNamespace(st_mode=info.st_mode, st_file_attributes=0x400, st_reparse_tag=0xA0000003)
            return info
        with patch("estimator.project_library.Path.lstat", junction):
            with self.assertRaisesRegex(ValidationError, "symbolic link or junction"):
                self.library.save_as(self.request)
        self.assertEqual(list(outside.iterdir()), [])
        self.assertEqual(self.dialogs.calls, [])

    def test_save_overwrites_only_authorized_file_preserves_precision_and_rotates_capability(self):
        target = self.folder / "Existing.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        saved = self.library.save_as(self.request)
        before = database_rows(self.store)
        request = copy.deepcopy(self.request)
        request["estimate"]["inputs"]["B15"] = 432.123456789
        request["estimate"]["measurements"] = "Latest notes, stored exactly"
        request["calculators"] = {
            "steel_vermiculite": {"inputs": {"SCHEDULE": {"AA1009": "Last spray", "J1009": 12.3456789012345}}},
            "steel_board": {"inputs": {"CALCULATOR": {"F1008": 2.123456789}, "EXTRA BOARDS": {"A45": "Keep allowance"}}},
            "ductwork": {"inputs": {"CALCULATOR": {"D1010": 9.876543210987}, "PRODUCT SETTINGS": {"B97": 1.22}}},
        }
        original_request = copy.deepcopy(request)
        calls = len(self.dialogs.calls)
        overwrite = {**request, "save_token": saved["file"]["save_token"]}
        result = self.library.save(overwrite)
        snapshot = json.loads(target.read_bytes())
        self.assertEqual(len(self.dialogs.calls), calls)
        self.assertEqual(result["file"]["path"], str(target))
        self.assertEqual(snapshot["estimate"]["inputs"]["B15"], 432.123456789)
        self.assertEqual(snapshot["estimate"]["measurements"], request["estimate"]["measurements"])
        self.assertEqual(snapshot["estimate"]["configuration"], saved["project"]["estimate"]["configuration"])
        for name, calculator in request["calculators"].items():
            expected_inputs = blank_schedule_defaults(name, calculator["inputs"])
            self.assertEqual(snapshot["calculators"][name]["inputs"], expected_inputs)
        self.assertEqual(request, original_request)
        self.assertNotEqual(result["file"]["save_token"], overwrite["save_token"])
        with self.assertRaisesRegex(ValidationError, "no longer available"):
            self.library.save(overwrite)
        self.assertEqual(database_rows(self.store), before)
        self.assertNotIn("save_token", self.library.listing()["files"][0])

    def test_project_attachments_require_saved_capability_and_never_overwrite(self):
        with self.assertRaisesRegex(ValidationError, 'There is no saved project'):
            self.library.save_attachment({"project_token": None, "filename": "scope.pdf", "content_base64": "QQ=="})
        target = self.folder / "Existing.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        saved = self.library.save_as(self.request)
        token = saved["file"]["save_token"]
        first = self.library.save_attachment({"project_token": token, "filename": "scope notes.txt",
                                              "content_base64": base64.b64encode(b"first").decode("ascii")})
        second = self.library.save_attachment({"project_token": token, "filename": "scope notes.txt",
                                               "content_base64": base64.b64encode(b"second").decode("ascii")})
        self.assertEqual((first["filename"], second["filename"]), ("scope notes.txt", "scope notes (1).txt"))
        self.assertEqual((self.folder / first["filename"]).read_bytes(), b"first")
        self.assertEqual((self.folder / second["filename"]).read_bytes(), b"second")
        self.assertEqual(target.read_bytes(), self.payload)

    def test_project_attachments_reject_paths_invalid_content_and_stale_projects(self):
        target = self.folder / "Existing.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        token = self.library.save_as(self.request)["file"]["save_token"]
        for filename in ("../outside.txt", "folder/file.txt", "CON.txt", "trailing. ", "bad?.txt"):
            with self.subTest(filename=filename), self.assertRaisesRegex(ValidationError, "valid filename"):
                self.library.save_attachment({"project_token": token, "filename": filename, "content_base64": "QQ=="})
        with self.assertRaisesRegex(ValidationError, "content is invalid"):
            self.library.save_attachment({"project_token": token, "filename": "safe.txt", "content_base64": "%%%"})
        target.write_text("changed outside the application", encoding="utf-8")
        with self.assertRaisesRegex(ValidationError, "changed or was removed"):
            self.library.save_attachment({"project_token": token, "filename": "safe.txt", "content_base64": "QQ=="})
        self.assertFalse((self.folder / "safe.txt").exists())

    def test_older_browser_cannot_remove_saved_current_item_on_save_or_save_as(self):
        from estimator.penetration_calculator import definition
        current = copy.deepcopy(definition({})['defaults'])
        current['rows'][0]['inputs'].update(T='Keep my unscheduled item', O=2.123456789)
        schedule = {**copy.deepcopy(current), 'rows': []}
        request = {**copy.deepcopy(self.request), 'penetration': {'draft': schedule, 'composer': current}}
        target = self.folder / 'Schedule and current item.cf.json'
        self.dialogs.selection = SaveSelection(str(target), None)
        saved = self.library.save_as(request)
        before = target.read_bytes()
        older = {**request, 'penetration': {'draft': schedule}}
        with self.assertRaisesRegex(ValidationError, 'Refresh the application'):
            self.library.save({**older, 'save_token': saved['file']['save_token']})
        self.assertEqual(target.read_bytes(), before)
        self.dialogs.selection = SaveSelection(str(target), file_fingerprint(target))
        with self.assertRaisesRegex(ValidationError, 'Refresh the application'):
            self.library.save_as(older)
        self.assertEqual(target.read_bytes(), before)
        # A complete current browser can still save the project, using the same
        # capability retained after the rejected incomplete write.
        current['rows'][0]['inputs']['O'] = 3.123456789
        receipt = self.library.save({**request, 'save_token': saved['file']['save_token']})
        self.assertEqual(receipt['project']['penetration']['composer']['rows'][0]['inputs']['O'], 3.123456789)
        self.assertEqual(receipt['project']['penetration']['draft']['rows'], [])

    def test_overwrite_reports_malformed_estimates_and_retains_the_confirmed_target(self):
        target = self.folder / 'Damaged.cf.json'
        damaged = b'{"format":"ceasefire-project","estimates":null}'
        target.write_bytes(damaged)
        self.dialogs.selection = SaveSelection(str(target), file_fingerprint(target))
        with self.assertRaisesRegex(ValidationError, 'incomplete or invalid records'):
            self.library.save_as({**self.request, 'project_status':'Draft'})
        self.assertEqual(target.read_bytes(), damaged)

    def test_save_refuses_unknown_path_modified_deleted_or_replaced_target(self):
        target = self.folder / "Existing.cf.json"
        target.write_bytes(self.payload)
        self.dialogs.opened = str(target)
        opened = self.library.open_file()
        request = {**self.request, "save_token": opened["file"]["save_token"]}
        before = database_rows(self.store)
        for invalid in ({**request, "path": str(target)}, {**request, "save_token": str(target)},
                        {**request, "save_token": None}, {**request, "calculators": {}}):
            with self.assertRaises(ValidationError):
                self.library.save(invalid)
        target.write_text("Changed externally", encoding="utf-8")
        with self.assertRaisesRegex(ValidationError, "changed or was removed"):
            self.library.save(request)
        self.assertEqual(target.read_text(), "Changed externally")
        target.unlink()
        with self.assertRaisesRegex(ValidationError, "changed or was removed"):
            self.library.save(request)
        self.assertFalse(target.exists())
        self.assertEqual(database_rows(self.store), before)

    def test_legacy_three_calculator_save_preserves_original_maps_and_pricing(self):
        snapshot = json.loads(self.payload)
        snapshot['calculators'].pop('steel_intumescent')
        target = self.folder / 'Legacy.cf.json'
        target.write_text(json.dumps(snapshot), encoding='utf-8')
        self.dialogs.opened = str(target)
        opened = self.library.open_file()
        request = {'save_token': opened['file']['save_token'], 'estimate': snapshot['estimate'],
                   'calculators': {key: {'inputs': value['inputs'], 'schedule_rows': value['schedule_rows']}
                                  for key, value in snapshot['calculators'].items()}}
        before = database_rows(self.store)
        self.library.save(request)
        saved = json.loads(target.read_bytes())
        for identity in LEGACY_CALCULATOR_IDS:
            self.assertEqual(saved['calculators'][identity], snapshot['calculators'][identity])
        self.assertEqual(saved['estimate']['configuration'], snapshot['estimate']['configuration'])
        self.assertIn('steel_intumescent', saved['calculators'])
        self.assertEqual(database_rows(self.store), before)

    def test_older_three_draft_browser_cannot_erase_existing_sc902_on_save_or_save_as(self):
        target = self.folder / 'Contains SC902.cf.json'
        snapshot = json.loads(self.payload)
        snapshot['calculators']['steel_intumescent']['inputs']['SCHEDULE']['A10'] = 'Keep this SC902 draft'
        payload = json.dumps(snapshot).encode()
        target.write_bytes(payload)
        self.dialogs.opened = str(target)
        opened = self.library.open_file()
        request = copy.deepcopy(self.request)
        request['calculators'].pop('steel_intumescent')
        before = database_rows(self.store)
        with self.assertRaisesRegex(ValidationError, 'steel intumescent'):
            self.library.save({**request, 'save_token': opened['file']['save_token']})
        self.assertEqual(target.read_bytes(), payload)
        self.dialogs.selection = SaveSelection(str(target), file_fingerprint(target))
        with self.assertRaisesRegex(ValidationError, 'steel intumescent'):
            self.library.save_as(request)
        self.assertEqual(target.read_bytes(), payload)
        self.assertEqual(database_rows(self.store), before)

    def test_older_browser_cannot_erase_nondefault_sc902_settings_without_rows(self):
        snapshot = json.loads(self.payload)
        snapshot['calculators']['steel_intumescent']['inputs']['SETTINGS']['D16'] = .1234567890123
        target = self.folder / 'SC902 settings.cf.json'
        payload = json.dumps(snapshot).encode()
        target.write_bytes(payload)
        self.dialogs.opened = str(target)
        opened = self.library.open_file()
        request = copy.deepcopy(self.request)
        request['calculators'].pop('steel_intumescent')
        before = database_rows(self.store)
        with self.assertRaisesRegex(ValidationError, 'steel intumescent'):
            self.library.save({**request, 'save_token': opened['file']['save_token']})
        self.assertEqual(target.read_bytes(), payload)
        self.assertEqual(database_rows(self.store), before)

    def test_older_browser_preserves_added_sc902_blank_rows_but_can_save_default_row(self):
        before = database_rows(self.store)
        for rows in ([10], [10, 11]):
            with self.subTest(rows=rows):
                snapshot = json.loads(self.payload)
                snapshot['calculators']['steel_intumescent']['schedule_rows'] = rows
                target = self.folder / ('SC902 rows ' + str(len(rows)) + '.cf.json')
                payload = json.dumps(snapshot).encode()
                target.write_bytes(payload)
                self.dialogs.opened = str(target)
                opened = self.library.open_file()
                request = copy.deepcopy(self.request)
                request['calculators'].pop('steel_intumescent')
                if rows == [10]:
                    self.library.save({**request, 'save_token': opened['file']['save_token']})
                    self.assertEqual(json.loads(target.read_bytes())['calculators']['steel_intumescent']['schedule_rows'], [10])
                else:
                    with self.assertRaisesRegex(ValidationError, 'steel intumescent'):
                        self.library.save({**request, 'save_token': opened['file']['save_token']})
                    self.assertEqual(target.read_bytes(), payload)
                    self.dialogs.selection = SaveSelection(str(target), file_fingerprint(target))
                    with self.assertRaisesRegex(ValidationError, 'steel intumescent'):
                        self.library.save_as(request)
                    self.assertEqual(target.read_bytes(), payload)
                self.assertEqual(database_rows(self.store), before)

    def test_save_failure_is_atomic_and_retains_target_for_retry(self):
        target = self.folder / "Existing.cf.json"
        target.write_bytes(self.payload)
        self.dialogs.opened = str(target)
        opened = self.library.open_file()
        request = {**copy.deepcopy(self.request), "save_token": opened["file"]["save_token"]}
        request["estimate"]["measurements"] = "Retry me"
        with patch("estimator.project_library.os.replace", side_effect=PermissionError("locked")):
            with self.assertRaisesRegex(ValidationError, "could not be saved"):
                self.library.save(request)
        self.assertEqual(target.read_bytes(), self.payload)
        self.assertEqual([path.name for path in self.folder.iterdir()], [target.name])
        self.library.save(request)
        self.assertEqual(json.loads(target.read_bytes())["estimate"]["measurements"], "Retry me")

    def test_native_open_and_folder_load_authorize_only_the_selected_snapshot(self):
        target = self.root / "Outside.cf.json"
        target.write_bytes(self.payload)
        before = database_rows(self.store)
        self.assertEqual(self.library.open_file(), {"cancelled": True})
        self.dialogs.opened = str(target)
        opened = self.library.open_file()
        self.assertEqual(opened["file"]["path"], str(target))
        self.assertIsNone(opened["file"]["id"])
        self.assertEqual(database_rows(self.store), before)
        self.library.save({**self.request, "save_token": opened["file"]["save_token"]})
        inside = self.folder / "Inside.cf.json"
        inside.write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        loaded = self.library.load(self.library.listing()["files"][0]["id"])
        result = self.library.save({**self.request, "save_token": loaded["file"]["save_token"]})
        self.assertEqual(result["file"]["path"], str(inside))

    def test_simultaneous_saves_cannot_consume_one_capability_twice(self):
        target = self.folder / "Existing.cf.json"
        target.write_bytes(self.payload)
        self.dialogs.opened = str(target)
        opened = self.library.open_file()
        request = {**self.request, "save_token": opened["file"]["save_token"]}
        original_export = export_project
        barrier = threading.Barrier(2)
        outcomes = []
        def prepare(*args, **kwargs):
            payload = original_export(*args, **kwargs)
            barrier.wait(timeout=30)
            return payload
        def save():
            try:
                outcomes.append(self.library.save(request))
            except Exception as error:
                outcomes.append(error)
        with patch("estimator.project_library.export_project", side_effect=prepare):
            workers = [threading.Thread(target=save) for _ in range(2)]
            for worker in workers:
                worker.start()
            for worker in workers:
                worker.join(timeout=60)
        self.assertTrue(all(not worker.is_alive() for worker in workers))
        self.assertEqual(sum(isinstance(value, dict) for value in outcomes), 1, outcomes)
        self.assertEqual(sum(isinstance(value, ValidationError) for value in outcomes), 1, outcomes)
        self.assertEqual(json.loads(target.read_bytes()), json.loads(self.payload))

    def test_successful_file_save_is_reported_when_initial_folder_preference_fails(self):
        target = self.folder / "Saved.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        before = database_rows(self.store)
        with patch.object(self.store, "set_project_folder", side_effect=sqlite3.OperationalError("locked")):
            result = self.library.save_as(self.request)
        self.assertFalse(result["cancelled"])
        self.assertIn("saved", result["warning"])
        self.assertIsNone(result["folder"])
        self.assertFalse(result["file"]["in_linked_folder"])
        self.assertEqual(json.loads(target.read_bytes()), json.loads(self.payload))
        self.assertEqual(database_rows(self.store), before)

    def test_overwrite_requires_unchanged_confirmed_target_and_is_atomic_on_failure(self):
        target = self.folder / "Existing.cf.json"
        target.write_bytes(self.payload)
        self.dialogs.selection = SaveSelection(str(target), file_fingerprint(target))
        target.write_text("Changed by another process", encoding="utf-8")
        with self.assertRaisesRegex(ValidationError, "changed"):
            self.library.save_as(self.request)
        self.assertEqual(target.read_text(), "Changed by another process")
        self.dialogs.selection = SaveSelection(str(target), file_fingerprint(target))
        before = database_rows(self.store)
        with patch("estimator.project_library.os.replace", side_effect=PermissionError("locked")):
            with self.assertRaisesRegex(ValidationError, "could not be saved"):
                self.library.save_as(self.request)
        self.assertEqual(target.read_text(), "Changed by another process")
        self.assertEqual([path.name for path in self.folder.iterdir()], [target.name])
        self.assertEqual(database_rows(self.store), before)
        saved = self.library.save_as(self.request)
        self.assertFalse(saved["cancelled"])
        self.assertEqual(json.loads(target.read_bytes()), json.loads(self.payload))

    def test_new_target_appearing_during_write_is_not_overwritten(self):
        target = self.folder / "Collision.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        original_fsync = os.fsync
        def collision(descriptor):
            original_fsync(descriptor)
            target.write_text("Someone else's file", encoding="utf-8")
        with patch("estimator.project_library.os.fsync", side_effect=collision):
            with self.assertRaisesRegex(ValidationError, "changed"):
                self.library.save_as(self.request)
        self.assertEqual(target.read_text(), "Someone else's file")
        self.assertIsNone(self.store.project_folder())
        self.assertEqual([path.name for path in self.folder.iterdir()], [target.name])

    def test_first_save_preserves_file_created_after_the_final_fingerprint(self):
        target = self.folder / "Concurrent.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        def competing_save(path):
            previous = file_fingerprint(path)
            if list(self.folder.glob(".cf-*.tmp")):
                target.write_bytes(b"Other writer's completed save")
            return previous
        with patch("estimator.project_library.file_fingerprint", side_effect=competing_save):
            with self.assertRaisesRegex(ValidationError, "changed"):
                self.library.save_as(self.request)
        self.assertEqual(target.read_bytes(), b"Other writer's completed save")
        self.assertEqual(list(self.folder.iterdir()), [target])
        self.assertIsNone(self.store.project_folder())

    def test_listing_errors_limits_unavailable_folder_and_opaque_ids(self):
        (self.folder / "valid.cf.json").write_bytes(self.payload)
        (self.folder / "broken.cf.json").write_text('{"format":"ceasefire-project","version":1}', encoding="utf-8")
        (self.folder / "ignored.txt").write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        listing = self.complete_listing()
        self.assertEqual([item["name"] for item in listing["files"]], ["valid.cf.json"])
        self.assertEqual([item["name"] for item in listing["errors"]], ["broken.cf.json"])
        identifier = listing["files"][0]["id"]
        for value in ("../valid.cf.json", str(self.folder / "valid.cf.json"), "0" * 64, [], None):
            with self.assertRaises(ValidationError):
                self.library.load(value)
        with patch("estimator.project_library.MAX_PROJECT_FILES", 1):
            self.assertTrue(self.library.listing(refresh=True)["scan_pending"])
        with patch("estimator.project_library.MAX_LIST_BYTES", 1):
            self.library._cache.clear()
            self.assertTrue(self.library.listing(refresh=True)["scan_pending"])
        other = self.root / "Other"
        other.mkdir()
        (other / "valid.cf.json").write_bytes(self.payload)
        self.store.set_project_folder(other)
        with self.assertRaises(ValidationError):
            self.library.load(identifier)
        self.store.set_project_folder(self.root / "missing")
        self.assertEqual(len(self.library.listing()["errors"]), 1)

    def test_scan_ignores_other_file_types_before_stat_read_or_validation(self):
        ignored = {
            "legacy.json": self.payload,
            "legacy.ceasefire-project.json": self.payload,
            "broken.json": b'{"format":"ceasefire-project","version":',
            "registers.json": b'not json',
            "unreadable.json": b'{}',
            "near.cf.json.backup": self.payload,
            "partial.cf (1).json": self.payload,
            "project.txt": self.payload,
        }
        for name, payload in ignored.items():
            (self.folder / name).write_bytes(payload)
        nested = self.folder / "Client"
        nested.mkdir()
        (nested / "Project.CF.JSON").write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        from estimator.project_library import _read_file
        original_lstat = Path.lstat
        def only_project_stat(path, *args, **kwargs):
            if path.name in ignored:
                raise AssertionError("An unrelated file was inspected")
            return original_lstat(path, *args, **kwargs)
        with patch.object(Path, "lstat", only_project_stat), patch("estimator.project_library._read_file", wraps=_read_file) as read:
            listing = self.complete_listing()
        self.assertEqual([item["relative_path"] for item in listing["files"]], ["Client/Project.CF.JSON"])
        self.assertEqual(listing["errors"], [])
        self.assertEqual(listing["scanned_files"], 1)
        self.assertEqual(read.call_count, 1)
        self.assertEqual({name: (self.folder / name).read_bytes() for name in ignored}, ignored)

    def test_native_open_and_save_reject_other_extensions_without_reading_or_writing(self):
        target = self.folder / "Legacy.json"
        target.write_bytes(self.payload)
        self.dialogs.opened = str(target)
        self.dialogs.selection = SaveSelection(str(target), file_fingerprint(target))
        with patch("estimator.project_library._read_file", side_effect=AssertionError("Unrelated file was read")):
            with self.assertRaisesRegex(ValidationError, r"\.cf\.json"):
                self.library.open_file()
        with self.assertRaisesRegex(ValidationError, r"\.cf\.json"):
            self.library.save_as(self.request)
        self.assertEqual(target.read_bytes(), self.payload)
        self.assertIsNone(self.store.project_folder())

    def test_project_attachment_collisions_preserve_the_compound_extension(self):
        target = self.folder / "Existing.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        saved = self.library.save_as(self.request)
        token = saved["file"]["save_token"]
        first = self.library.save_attachment({"project_token": token, "filename": "Other.cf.json",
                                              "content_base64": base64.b64encode(self.payload).decode("ascii")})
        second = self.library.save_attachment({"project_token": token, "filename": "Other.cf.json",
                                               "content_base64": base64.b64encode(self.payload).decode("ascii")})
        self.assertEqual(first["filename"], "Other.cf.json")
        self.assertEqual(second["filename"], "Other (1).cf.json")
        listing = self.complete_listing(refresh=True)
        self.assertEqual({item["name"] for item in listing["files"]}, {target.name, first["filename"], second["filename"]})
        self.assertEqual(listing["errors"], [])

    def test_scan_ignores_unrelated_project_contents_without_using_names_or_nested_markers(self):
        unrelated = {
            "CEASEFIRE Project.cf.json": b'{}',
            "export.cf.json": b'{"format":"exporter-data","estimate":{"title":"Export"}}',
            "array.cf.json": b'[{"format":"ceasefire-project"}]',
            "nested.cf.json": b'{"export":{"format":"ceasefire-project"}}',
            "text.cf.json": b'"format: ceasefire-project"',
            "number.cf.json": b'12.5',
            "true.cf.json": b'true',
            "null.cf.json": b'null',
            "malformed.cf.json": b'{"export":',
            "prose.cf.json": b'not JSON {"format":"ceasefire-project"}',
            "encoding.cf.json": b'\xffbroken',
            "deep-export.cf.json": b'{"data":' + b'[' * 1100 + b'0' + b']' * 1100 + b'}',
        }
        for name, payload in unrelated.items():
            (self.folder / name).write_bytes(payload)
        (self.folder / "arbitrary-name.cf.json").write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        from estimator.project_file import project_summary
        with (patch("estimator.project_library.project_summary", wraps=project_summary) as summary,
              patch("estimator.project_library.load_project_bytes", side_effect=AssertionError("Listing recalculated a project")),
              patch("estimator.project_library.MAX_SCAN_SECONDS", 0)):
            self.assertTrue(self.library.listing()["scan_pending"])
            listing = self.complete_listing()
        self.assertEqual([item["name"] for item in listing["files"]], ["arbitrary-name.cf.json"])
        self.assertEqual(listing["errors"], [])
        self.assertEqual(listing["scanned_files"], len(unrelated) + 1)
        self.assertEqual(summary.call_count, 1)
        self.assertFalse(listing["scan_pending"])

    def test_recognized_project_errors_remain_strict_and_unrelated_manual_open_fails(self):
        invalid = {
            "version.cf.json": b'{"format":"ceasefire-project","version":999}',
            "missing-fields.cf.json": b'{"format":"ceasefire-project","version":1}',
            "truncated.cf.json": b'{"format":"ceasefire-project","version":',
            "duplicate.cf.json": b'{"format":"exporter","format":"ceasefire-project","version":1}',
            "nonfinite.cf.json": b'{"format":"ceasefire-project","number":NaN}',
            "overflow.cf.json": b'{"format":"ceasefire-project","number":1e999}',
            "encoding.cf.json": b'{"format":"ceasefire-project","value":"\xff"}',
            "nested.cf.json": b'{"format":"ceasefire-project","data":' + b'[' * 40 + b'0' + b']' * 40 + b'}',
            "escaped-marker.cf.json": b'{"for\\u006dat":"ceasefire-\\u0070roject","version":',
        }
        for name, payload in invalid.items():
            (self.folder / name).write_bytes(payload)
        self.store.set_project_folder(self.folder)
        listing = self.complete_listing()
        self.assertEqual(listing["files"], [])
        self.assertEqual({item["name"] for item in listing["errors"]}, set(invalid))
        self.assertEqual(listing["scanned_files"], len(invalid))
        target = self.folder / "unrelated.cf.json"
        before = database_rows(self.store)
        for payload in (b'{}', b'{"format":"exporter"}', b'{'):
            target.write_bytes(payload)
            self.dialogs.opened = str(target)
            with self.assertRaises(ValidationError):
                self.library.open_file()
        self.assertEqual(database_rows(self.store), before)

    def test_ignored_files_refresh_into_projects_and_known_corruption_is_not_hidden(self):
        target = self.folder / "changing.cf.json"
        target.write_bytes(b'{"format":"exporter"}')
        self.store.set_project_folder(self.folder)
        from estimator.project_library import _read_file
        with patch("estimator.project_library._read_file", wraps=_read_file) as read:
            self.assertEqual(self.library.listing()["errors"], [])
            self.assertEqual(self.library.listing(refresh=True)["files"], [])
            self.assertEqual(read.call_count, 1)
            target.write_bytes(self.payload)
            listed = self.library.listing(refresh=True)
            self.assertEqual([item["name"] for item in listed["files"]], [target.name])
            self.assertEqual(read.call_count, 2)
            target.write_bytes(b'{')
            for expected_reads in (3, 4):
                broken = self.library.listing(refresh=True)
                self.assertEqual([item["name"] for item in broken["errors"]], [target.name])
                self.assertEqual(broken["files"], [])
                self.assertEqual(read.call_count, expected_reads)
            target.write_bytes(b'{"format":"different-export"}')
            unrelated = self.library.listing(refresh=True)
            self.assertEqual((unrelated["files"], unrelated["errors"]), ([], []))
            target.write_bytes(b'{')
            self.assertEqual(self.library.listing(refresh=True)["errors"], [])
            target.write_bytes(self.payload)
            self.assertEqual(len(self.library.listing(refresh=True)["files"]), 1)
            for foreign in (
                b'{"format":"different-export","value":' + b'[' * 40 + b'0' + b']' * 40 + b'}',
                b'{"format":"different-export","value":1e999}',
                b'{"format":"different-export","value":1,"value":2}',
            ):
                target.write_bytes(foreign)
                unrelated = self.library.listing(refresh=True)
                self.assertEqual((unrelated["files"], unrelated["errors"]), ([], []))
                target.write_bytes(self.payload)
                self.assertEqual(len(self.library.listing(refresh=True)["files"]), 1)
        target.unlink()
        self.assertEqual(self.library.listing(refresh=True)["files"], [])
        self.assertEqual(self.library._cache, {})
        target.write_bytes(b'{')
        self.assertEqual(self.library.listing(refresh=True)["errors"], [])

    def test_large_multi_estimate_save_scan_and_reopen(self):
        target = self.folder / 'Large multi-estimate project.cf.json'
        self.dialogs.selection = SaveSelection(str(target), None)
        initial = self.library.save_as(self.request)
        estimates = [{"id": "estimate-1" if index == 1 else f"estimate-{index:032x}", "name": f"Floor {index}", "workspace": self.request}
                     for index in range(1, 21)]
        saved = self.library.save({**self.request, "save_token": initial["file"]["save_token"],
                                   "estimates": estimates, "active_estimate_id": estimates[0]["id"]})
        self.assertGreater(target.stat().st_size, 16 * 1_048_576)
        self.assertEqual(len(saved["project"]["estimates"]), len(estimates))
        # A single project can now be larger than a folder scan's batch budget.
        # Use a small batch beside another real file to test progress across both.
        (self.folder / 'Second.cf.json').write_bytes(self.payload)
        with patch("estimator.project_library.MAX_LIST_BYTES", len(self.payload)):
            listing = self.complete_listing(refresh=True)
        self.assertEqual(listing["errors"], [])
        self.assertEqual({row["name"] for row in listing["files"]}, {target.name, "Second.cf.json"})
        row = next(row for row in listing["files"] if row["name"] == target.name)
        reopened = self.library.load(row['id'])
        self.assertEqual([e["name"] for e in reopened["estimates"]], [e["name"] for e in estimates])
        self.assertEqual(reopened["calculators"]["steel_vermiculite"]["inputs"]["SCHEDULE"]["AA1009"], "Last location")

    def test_oversized_scan_reads_one_bounded_prefix_and_charges_each_read(self):
        (self.folder / "unrelated.cf.json").write_bytes(b'{"export":"' + b'x' * 1000 + b'"}')
        (self.folder / "project.cf.json").write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        from estimator.project_library import _read_file
        read_sizes = []
        def bounded_read(*args, **kwargs):
            result = _read_file(*args, **kwargs)
            read_sizes.append(len(result[0]))
            return result
        with patch("estimator.project_library.MAX_PROJECT_FILE", 256), patch("estimator.project_library.MAX_LIST_BYTES", 513), patch("estimator.project_library._read_file", side_effect=bounded_read):
            first = self.library.listing()
            self.assertTrue(first["scan_pending"])
            self.assertEqual(first["scanned_files"], 1)
            for _ in range(5):
                listing = self.library.listing()
                if not listing["scan_pending"]:
                    break
            self.assertFalse(listing["scan_pending"])
            self.assertEqual(read_sizes, [257, 257])
            self.assertEqual(listing["files"], [])
            self.assertEqual([item["name"] for item in listing["errors"]], ["project.cf.json"])
            self.assertIn(PROJECT_FILE_LIMIT_LABEL, listing["errors"][0]["error"])
            self.assertEqual(listing["scanned_files"], 2)

    def test_ignored_json_still_counts_toward_scan_batch_limits(self):
        for number in range(7):
            (self.folder / f"export-{number}.cf.json").write_bytes(b'{}')
        (self.folder / "project.cf.json").write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        with patch("estimator.project_library.MAX_PROJECT_FILES", 2), patch("estimator.project_library.MAX_SCAN_ENTRIES", 3):
            for calls in range(10):
                listing = self.library.listing()
                if not listing["scan_pending"]:
                    break
        self.assertGreater(calls, 1)
        self.assertFalse(listing["scan_pending"])
        self.assertEqual(listing["scanned_files"], 8)
        self.assertEqual([item["name"] for item in listing["files"]], ["project.cf.json"])
        self.assertEqual(listing["errors"], [])

    def test_loading_revalidates_changed_source_and_file_size(self):
        target = self.folder / "valid.cf.json"
        target.write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        identifier = self.library.listing()["files"][0]["id"]
        changed = json.loads(self.payload)
        changed["calculators"]["ductwork"]["source_sha256"] = "other source"
        target.write_text(json.dumps(changed), encoding="utf-8")
        with self.assertRaisesRegex(ValidationError, "different calculator source"):
            self.library.load(identifier)
        with patch("estimator.project_library.MAX_PROJECT_FILE", 100):
            with self.assertRaisesRegex(ValidationError, PROJECT_FILE_LIMIT_LABEL):
                self.library.load(identifier)

    def test_reparse_files_and_directories_are_rejected(self):
        target = self.folder / "valid.cf.json"
        target.write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        original_lstat = Path.lstat
        for linked in (target, self.folder):
            def reparse(path, *args, **kwargs):
                info = original_lstat(path, *args, **kwargs)
                return SimpleNamespace(st_mode=info.st_mode, st_file_attributes=0x400, st_size=info.st_size) if path == linked else info
            with patch.object(Path, "lstat", reparse):
                listing = self.library.listing(refresh=True)
                self.assertEqual(listing["files"], [])
                self.assertEqual(len(listing["errors"]), 1)
                self.dialogs.folder = str(self.folder)
                if linked == self.folder:
                    with self.assertRaisesRegex(ValidationError, "symbolic link or junction"):
                        self.library.link_folder()
                else:
                    self.dialogs.selection = SaveSelection(str(target), None)
                    with self.assertRaisesRegex(ValidationError, "not links"):
                        self.library.save_as(self.request)

    def test_dialog_lock_and_native_adapter_do_not_invoke_shell_or_accept_bad_results(self):
        with _DIALOG_LOCK:
            with self.assertRaisesRegex(ValidationError, "file chooser is still starting"):
                self.library.link_folder()
        self.assertEqual(self.dialogs.calls, [])
        native = NativeDialogs()
        process = MagicMock()
        process.__enter__.return_value = process
        process.returncode = 0
        process.poll.return_value = 0
        process.communicate.return_value = ('null', '')
        with patch("estimator.native_dialogs.subprocess.Popen", return_value=process) as run:
            self.assertIsNone(native.choose_save(str(self.folder), '$(bad); title.cf.json'))
            self.assertNotIn("shell", run.call_args.kwargs)
            request = json.loads(process.communicate.call_args.args[0])
            self.assertEqual(request["filename"], '$(bad); title.cf.json')
            self.assertEqual(request['max_project_bytes'], MAX_PROJECT_FILE)
            self.assertNotIn('$(bad)', ' '.join(run.call_args.args[0]))
            self.assertEqual(process.communicate.call_args.kwargs['timeout'], 20)
        process.communicate.return_value = (json.dumps({"path": str(self.folder / "Selected.cf.json")}), '')
        with patch("estimator.native_dialogs.subprocess.Popen", return_value=process):
            self.assertEqual(native.choose_open(str(self.folder)), str(self.folder / "Selected.cf.json"))

    def test_invisible_dialog_helper_is_killed_and_lock_released_before_retry(self):
        process = MagicMock()
        process.__enter__.return_value = process
        process.returncode = 0
        process.poll.return_value = None
        process.communicate.side_effect = [subprocess.TimeoutExpired('dialog', 20, output=b''), ('', '')]
        self.library.dialogs = NativeDialogs()
        with patch('estimator.native_dialogs.subprocess.Popen', return_value=process):
            with self.assertRaisesRegex(ValidationError, 'file chooser did not open'):
                self.library.link_folder()
        process.kill.assert_called_once()
        self.assertFalse(_DIALOG_LOCK.locked())
        self.library.dialogs = self.dialogs
        self.assertTrue(self.library.link_folder()['cancelled'])

    def test_activated_dialog_can_wait_for_user_and_timeout_cleanup_is_safe(self):
        for final in [('null', ''), subprocess.TimeoutExpired('dialog', 600)]:
            process = MagicMock()
            process.__enter__.return_value = process
            process.returncode = 0
            process.poll.return_value = None
            process.communicate.side_effect = [subprocess.TimeoutExpired('dialog', 20, output=b'CEASEFIRE_DIALOG_READY\r\n'), final, ('', '')]
            with patch('estimator.native_dialogs.subprocess.Popen', return_value=process), patch('estimator.native_dialogs.Path.is_file', return_value=True):
                if isinstance(final, Exception):
                    with self.assertRaisesRegex(ValidationError, 'native file dialog'):
                        NativeDialogs().choose_folder()
                else:
                    self.assertIsNone(NativeDialogs().choose_folder())
            self.assertEqual(process.communicate.call_args_list[1].kwargs['timeout'], 600)
            process.kill.assert_called_once()

    def test_filename_sanitization_retains_names_without_paths_or_header_injection(self):
        self.assertEqual(project_filename("CON"), "_CON.cf.json")
        self.assertEqual(project_filename('  A/B: quote?  '), "A-B- quote-.cf.json")
        filename = project_filename('A\r\n"é/quote')
        header = project_download_header(filename)
        self.assertNotIn("\r", header)
        self.assertNotIn("\n", header)
        self.assertIn("filename*=UTF-8''A---%C3%A9-quote", header)
        self.assertLessEqual(len(project_filename("😀" * 400).encode("utf-16-le")) // 2, 255)

    def test_native_dialog_helpers_only_offer_the_project_extension(self):
        from estimator.native_dialogs import _TK_DIALOG, _WINDOWS_DIALOG
        self.assertEqual(_WINDOWS_DIALOG.count("$dialog.Filter = 'Ceasefire project (*.cf.json)|*.cf.json'"), 2)
        self.assertIn("$dialog.DefaultExt = 'cf.json'", _WINDOWS_DIALOG)
        self.assertEqual(_TK_DIALOG.count("filetypes=[('Ceasefire project', '*.cf.json')]"), 2)
        self.assertIn("defaultextension='.cf.json'", _TK_DIALOG)

    def test_recursive_duplicate_filenames_search_sort_pagination_and_nested_save(self):
        for directory in (self.folder / "2025", self.folder / "2026" / "Client"):
            directory.mkdir(parents=True)
            (directory / "Same quote.cf.json").write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        listing = self.complete_listing(sort="name_asc", limit=1)
        self.assertEqual((listing["total"], listing["matched"], len(listing["files"])), (2, 2, 1))
        first = listing["files"][0]
        second = self.complete_listing(sort="name_asc", limit=1, offset=1)["files"][0]
        self.assertEqual(first["relative_path"], "2025/Same quote.cf.json")
        self.assertEqual(second["relative_folder"], "2026/Client")
        self.assertNotEqual(first["id"], second["id"])
        for entry in (first, second):
            loaded = self.library.load(entry["id"])
            self.assertEqual(loaded["file"]["relative_path"], entry["relative_path"])
            self.assertTrue(Path(loaded["file"]["path"]).is_absolute())
        searched = self.complete_listing(search="2026/client", sort="modified_asc")
        self.assertEqual([item["id"] for item in searched["files"]], [second["id"]])
        self.dialogs.selection = SaveSelection(str(self.folder / "2026" / "New quote.cf.json"), None)
        saved = self.library.save_as(self.request)
        self.assertTrue(saved["file"]["in_linked_folder"])
        self.assertEqual(saved["file"]["relative_path"], "2026/New quote.cf.json")
        self.assertEqual(self.library.load(saved["file"]["id"])["file"]["relative_path"], "2026/New quote.cf.json")

    def test_scan_budgets_continue_until_every_descendant_is_discovered(self):
        for number in range(7):
            directory = self.folder / str(number)
            directory.mkdir()
            (directory / "Quote.cf.json").write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        with patch("estimator.project_library.MAX_PROJECT_FILES", 2), patch("estimator.project_library.MAX_SCAN_ENTRIES", 3), patch("estimator.project_library.MAX_LIST_BYTES", len(self.payload) + 1):
            for calls in range(30):
                listing = self.library.listing()
                if not listing["scan_pending"]:
                    break
            self.assertGreater(calls, 1)
            self.assertFalse(listing["scan_pending"])
            self.assertEqual(listing["total"], 7)
            self.assertEqual(len({item["id"] for item in listing["files"]}), 7)
            self.assertEqual(listing["errors"], [])

    def test_metadata_cache_avoids_calculation_and_rereads_only_changed_files(self):
        target = self.folder / "Quote.cf.json"
        target.write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        from estimator.project_library import _read_file
        with patch("estimator.project_library._read_file", wraps=_read_file) as read, patch("estimator.project_library.load_project_bytes", side_effect=AssertionError("Listing recalculated a project")):
            first = self.complete_listing()
            self.assertEqual(read.call_count, 1)
            self.assertTrue(self.library.listing(search="client")["cached"])
            self.complete_listing(refresh=True)
            self.assertEqual(read.call_count, 1)
            changed = json.loads(self.payload)
            changed["estimate"]["title"] = "Changed project"
            target.write_text(json.dumps(changed), encoding="utf-8")
            self.assertEqual(self.complete_listing(refresh=True)["files"][0]["title"], "Changed project")
            self.assertEqual(read.call_count, 2)
        target.unlink()
        self.assertEqual(self.complete_listing(refresh=True)["files"], [])
        with self.assertRaises(ValidationError):
            self.library.load(first["files"][0]["id"])

    def test_deferred_file_replaced_by_directory_does_not_repeat_forever(self):
        for name in ("First.cf.json", "Second.cf.json"):
            (self.folder / name).write_bytes(self.payload)
        self.store.set_project_folder(self.folder)
        # Exercise byte-budget deferral even if reading the first file is slow.
        with (patch("estimator.project_library.MAX_LIST_BYTES", len(self.payload) + 1),
              patch("estimator.project_library.MAX_SCAN_SECONDS", float("inf"))):
            self.assertTrue(self.library.listing()["scan_pending"])
            deferred = self.library._scan["deferred"]
            self.assertIsNotNone(deferred)
            deferred.unlink()
            deferred.mkdir()
            (deferred / "Nested.cf.json").write_bytes(self.payload)
            for _ in range(10):
                listing = self.library.listing()
                if not listing["scan_pending"]:
                    break
            self.assertFalse(listing["scan_pending"])
            self.assertEqual(listing["total"], 2)
            self.assertIn(deferred.name + "/Nested.cf.json", [item["relative_path"] for item in listing["files"]])

    def test_cloud_placeholders_are_allowed_but_name_redirection_is_not(self):
        regular = 0o100644
        for variant in range(16):
            self.assertFalse(_linked(SimpleNamespace(st_mode=regular, st_file_attributes=0x400, st_reparse_tag=0x9000001A | (variant << 12))))
        for tag in (0, 0xA0000003, 0xA000000C, 0x80000021, 0x9000001C):
            self.assertTrue(_linked(SimpleNamespace(st_mode=regular, st_file_attributes=0x400, st_reparse_tag=tag)))
        self.assertTrue(_linked(SimpleNamespace(st_mode=0o120777)))

    def test_bad_pagination_arguments_and_unreadable_subfolder_are_reported(self):
        for arguments in ({"limit": 0}, {"limit": 201}, {"offset": -1}, {"offset": "../x"}, {"sort": "bad"}, {"refresh": "yes"}):
            with self.assertRaises(ValidationError):
                self.library.listing(**arguments)
        directory = self.folder / "Unavailable"
        directory.mkdir()
        self.store.set_project_folder(self.folder)
        scandir = os.scandir
        def unreadable(path):
            if path == directory:
                raise PermissionError("Access denied")
            return scandir(path)
        with patch("estimator.project_library.os.scandir", side_effect=unreadable):
            listing = self.complete_listing()
        self.assertFalse(listing["scan_pending"])
        self.assertEqual(listing["errors"], [{"name": "Unavailable", "error": "Access denied"}])


class ProjectLibraryApiTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name).resolve()
        self.store = Store(self.root / "state.sqlite3")
        self.dialogs = Chooser()
        self.server = create_server(0, self.store.path, self.dialogs)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temporary.cleanup()

    def request(self, method, path, body=None, headers=None):
        connection = StaffConnection(self.server, timeout=60)
        try:
            connection.request(method, path, json.dumps(body) if body is not None else None,
                               {"Content-Type": "application/json", **(headers or {})})
            response = connection.getresponse()
            return response.status, json.loads(response.read())
        finally:
            connection.close()

    def test_saved_address_search_continues_until_every_linked_project_is_visible(self):
        folder = self.root / 'projects'
        folder.mkdir()
        expected = []
        for index in range(3):
            address = f'{index + 1} Shared Test Street, Sydney NSW 2000'
            expected.append(address)
            payload = export_project(self.store, {'estimate':complete_estimate({'billing_address':address})})
            (folder / f'test-{index}.cf.json').write_bytes(payload)
        self.store.set_project_folder(folder)
        with patch('estimator.project_library.MAX_PROJECT_FILES', 1):
            query = {'query':'Shared Test Street', 'source':'saved'}
            status, first = self.request('POST', '/api/addresses/search', query)
            self.assertEqual(status, 200)
            self.assertTrue(first['scan_pending'])
            self.assertLess(len(first['addresses']), len(expected))
            result = first
            for _ in range(8):
                if not result.get('scan_pending'):
                    break
                status, result = self.request('POST', '/api/addresses/search', query)
                self.assertEqual(status, 200)
        self.assertNotIn('scan_pending', result)
        self.assertCountEqual(result['addresses'], expected)

    def test_native_routes_cancel_validate_methods_and_origins_without_writes(self):
        before = database_rows(self.store)
        self.assertEqual(self.request("GET", "/api/projects")[1]["folder"], None)
        self.assertEqual(self.request("POST", "/api/projects/link-folder", {}), (200, {"cancelled": True}))
        self.assertEqual(self.request("POST", "/api/project/save-as", {"estimate": complete_estimate()}), (200, {"cancelled": True}))
        self.assertEqual(self.request("POST", "/api/project/open", {}), (200, {"cancelled": True}))
        calls = len(self.dialogs.calls)
        for method, route, body in (("GET", "/api/projects/link-folder", None), ("PUT", "/api/project/save-as", {"estimate": {}}),
                                    ("POST", "/api/projects/link-folder", {"path": str(self.root)}),
                                    ("POST", "/api/project/open", {"path": str(self.root / "file.cf.json")}),
                                    ("PUT", "/api/project/open", {}),
                                    ("GET", "/api/project/save", None),
                                    ("POST", "/api/project/save", {"path": str(self.root / "file.cf.json"), "estimate": {}}),
                                    ("POST", "/api/projects/load", {"path": "../file.cf.json"})):
            self.assertGreaterEqual(self.request(method, route, body)[0], 400)
        self.assertEqual(self.request("POST", "/api/project/save-as", {"estimate": {}}, {"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.request("POST", "/api/project/open", {}, {"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.request("POST", "/api/project/save", {}, {"Origin": "https://evil.example"})[0], 403)
        self.assertEqual(self.request("POST", "/api/projects/link-folder", {}, {"Host": "evil.example"})[0], 403)
        self.assertEqual(len(self.dialogs.calls), calls)
        self.assertEqual(database_rows(self.store), before)

    def test_project_details_routes_validate_settings_and_origin(self):
        status, initial = self.request('GET', '/api/project-details')
        self.assertEqual(status, 200)
        self.assertEqual(initial['next_reference'], 'PN-01')
        status, changed = self.request('POST', '/api/project-details', {'prefix': 'test', 'start_number': 25})
        self.assertEqual(status, 200, changed)
        self.assertEqual(changed['next_reference'], 'TEST-25')
        self.assertEqual(self.request('POST', '/api/project-details', {'prefix': '../test', 'start_number': 25})[0], 400)
        self.assertEqual(self.request('POST', '/api/project-details', {'prefix': 'PN', 'start_number': 1}, {'Origin': 'https://evil.example'})[0], 403)
        self.assertEqual(self.request('GET', '/api/project-clients')[1]['clients'], [])
        self.assertEqual(self.request('GET', '/api/project-clients', headers={'Origin': 'https://evil.example'})[0], 403)

    def test_imported_legacy_project_save_as_keeps_number_and_assigns_next_to_new_project(self):
        payload = export_project(self.store, {'estimate': {'project_no': 'PN-00019', 'client': 'Legacy client'}})
        snapshot = json.loads(payload)
        status, imported = self.request('POST', '/api/project/import', {
            'filename': 'Legacy.cf.json', 'content_base64': base64.b64encode(payload).decode('ascii')})
        self.assertEqual(status, 200, imported)
        self.dialogs.selection = SaveSelection(str(self.root / 'Legacy copy.cf.json'), None)
        request = {'estimate': complete_missing_metadata(snapshot['estimate']),
                   'calculators': {key: {'inputs': value['inputs']} for key, value in snapshot['calculators'].items()},
                   'certifications': {'workspace_id': imported['certification_workspace_id'], 'draft': None}}
        status, saved = self.request('POST', '/api/project/save-as', request)
        self.assertEqual(status, 200, saved)
        self.assertEqual(saved['project']['estimate']['project_no'], 'PN-00019')
        self.dialogs.selection = SaveSelection(str(self.root / 'New.cf.json'), None)
        status, new = self.request('POST', '/api/project/save-as', {'estimate': complete_estimate({'project_no': 'FORGED'})})
        self.assertEqual(status, 200, new)
        self.assertEqual(new['project']['estimate']['project_no'], 'PN-01')

    def test_full_native_save_folder_list_and_load_preserve_storage(self):
        target = self.root / "Saved.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        before = database_rows(self.store)
        status, saved = self.request("POST", "/api/project/save-as", {"estimate": complete_estimate({"project_no": "Saved native"})})
        self.assertEqual(status, 200, saved)
        self.assertEqual(saved["project"]["estimate"]["project_no"], "PN-01")
        with patch("estimator.project_library.MAX_SCAN_SECONDS", 0):
            for _ in range(100):
                status, listing = self.request("GET", "/api/projects")
                self.assertEqual(status, 200, listing)
                if not listing["scan_pending"]:
                    break
        self.assertFalse(listing["scan_pending"])
        status, loaded = self.request("POST", "/api/projects/load", {"id": listing["files"][0]["id"]})
        self.assertEqual(status, 200, loaded)
        self.assertEqual(loaded["estimate"]["configuration"], saved["project"]["estimate"]["configuration"])
        for table in ("settings", "quotes", "calculator_states"):
            self.assertEqual(database_rows(self.store)[table], before[table])

    def test_older_browser_reopens_and_resaves_scalar_projection_without_losing_actions(self):
        path = self.root / 'Follow-ups.cf.json'
        self.dialogs.selection = SaveSelection(str(path), None)
        estimate = complete_estimate()
        first = {'id':'9289607b-f32c-4d1e-b0c4-0742d6544444', 'next_action':'Order',
                 'follow_up_date':'2027-02-14', 'status':''}
        second = {'id':'fb9bb075-a826-4f44-86cf-aea92c13fd17', 'next_action':'Call',
                  'follow_up_date':'2027-02-01', 'status':''}
        closed = {'id':'8fd24429-942d-4097-b73e-f8fa9c213a16', 'next_action':'Email',
                  'follow_up_date':'', 'status':'Completed'}
        rows = [first, second, closed]
        history = [{**closed, 'at':'2026-01-02T00:00:00+00:00'}]
        status, saved = self.request('POST', '/api/project/save-as',
                                     {'estimate':estimate, 'project_follow_up':{'actions':rows,'history':history}})
        self.assertEqual(status, 200, saved)
        self.dialogs.opened = str(path)
        status, opened = self.request('POST', '/api/project/open', {})
        self.assertEqual(status, 200, opened)
        wrapper = opened['project_follow_up']
        self.assertEqual(saved['project']['project_follow_up'], wrapper)
        # This is precisely what the previous browser extracted and submitted on ordinary Save.
        projected = {key:wrapper.get(key, '') for key in ('next_action','follow_up_date')}
        self.assertEqual(projected, {'next_action':'Call','follow_up_date':'2027-02-01'})
        request = {'estimate':json.loads(path.read_bytes())['estimate'],
                   'calculators':{key:{'inputs':item['inputs']} for key,item in opened['calculators'].items()}}
        status, old_save = self.request('POST', '/api/project/save',
                                        {**request, 'save_token':opened['file']['save_token'], 'project_follow_up':projected})
        self.assertEqual(status, 200, old_save)
        self.assertEqual(old_save['project']['project_follow_up'], wrapper)
        status, modern_save = self.request('POST', '/api/project/save',
                                           {**request, 'save_token':old_save['file']['save_token'], 'project_follow_up':wrapper})
        self.assertEqual(status, 200, modern_save)
        stored = json.loads(path.read_bytes())['project_follow_up']
        self.assertEqual(stored, {'actions':rows, 'history':wrapper['history']})

    def test_project_attachment_route_uses_saved_project_capability(self):
        target = self.root / "Saved.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        status, saved = self.request("POST", "/api/project/save-as", {"estimate": complete_estimate({"project_no": "Attachment target"})})
        self.assertEqual(status, 200, saved)
        status, attachment = self.request("POST", "/api/project/attachment", {
            "project_token": saved["file"]["save_token"], "filename": "inspection photo.jpg",
            "content_base64": base64.b64encode(b"image bytes").decode("ascii"),
        })
        self.assertEqual(status, 200, attachment)
        self.assertEqual(attachment["filename"], "inspection photo.jpg")
        self.assertEqual((self.root / "inspection photo.jpg").read_bytes(), b"image bytes")
        self.assertEqual(self.request("POST", "/api/project/attachment", {
            "project_token": None, "filename": "no-project.txt", "content_base64": "QQ==",
        })[0], 400)

    def test_project_file_browser_routes_list_and_open_files_without_accepting_absolute_paths(self):
        target = self.root / "Saved.cf.json"
        self.dialogs.selection = SaveSelection(str(target), None)
        status, saved = self.request("POST", "/api/project/save-as", {"estimate": complete_estimate({"project_no": "Folder browser"})})
        self.assertEqual(status, 200, saved)
        project_id = saved["file"]["id"]
        documents = self.root / "Documents"
        documents.mkdir()
        report = documents / "report.pdf"
        report.write_bytes(b"report")
        status, root = self.request("POST", "/api/projects/files", {"id": project_id, "relative_path": ""})
        self.assertEqual(status, 200, root)
        self.assertIn(("folder", "Documents"), [(entry["type"], entry["name"]) for entry in root["entries"]])
        with patch("estimator.project_library._open_default_file") as opened:
            status, response = self.request("POST", "/api/projects/open-file", {"id": project_id, "relative_path": "Documents/report.pdf"})
        self.assertEqual(status, 200, response)
        opened.assert_called_once_with(report)
        for route, body in (("/api/projects/files", {"id": project_id, "relative_path": "../"}),
                            ("/api/projects/open-file", {"id": project_id, "relative_path": str(report)}),
                            ("/api/projects/open-file", {"id": project_id, "relative_path": "report.pdf", "path": str(report)})):
            self.assertEqual(self.request("POST", route, body)[0], 400)

    def test_project_pricing_preview_is_read_only_and_validates_configuration(self):
        before = database_rows(self.store)
        status, response = self.request("POST", "/api/configuration/preview", {"configuration": {"inventory": {}, "rates": {}}})
        self.assertEqual(status, 200)
        self.assertIn("fields", response)
        self.assertEqual(response["configuration"], {"inventory": {}, "rates": {}})
        self.assertEqual(self.request("POST", "/api/configuration/preview", {"configuration": {"rates": {"missing": {"price": 1}}}})[0], 400)
        self.assertEqual(self.request("POST", "/api/configuration/preview", {"configuration": {}, "path": "bad"})[0], 400)
        self.assertEqual(database_rows(self.store), before)

    def test_native_open_and_save_http_preserve_complete_state_without_exposing_path_writes(self):
        target = self.root / "Selected.cf.json"
        payload = export_project(self.store, {"estimate": {"project_no": "Native target"}})
        target.write_bytes(payload)
        self.dialogs.opened = str(target)
        before = database_rows(self.store)
        status, loaded = self.request("POST", "/api/project/open", {})
        self.assertEqual(status, 200, loaded)
        token = loaded["file"]["save_token"]
        snapshot = json.loads(payload)
        body = {"save_token": token, "estimate": complete_missing_metadata(snapshot["estimate"]),
                "calculators": {name: {"inputs": value["inputs"]} for name, value in snapshot["calculators"].items()}}
        body["estimate"]["inputs"]["B15"] = 234.567890123
        status, saved = self.request("POST", "/api/project/save", body)
        self.assertEqual(status, 200, saved)
        self.assertNotEqual(saved["file"]["save_token"], token)
        self.assertEqual(json.loads(target.read_bytes())["estimate"]["inputs"]["B15"], 234.567890123)
        self.assertEqual(self.request("POST", "/api/project/save", body)[0], 400)
        status, imported = self.request("POST", "/api/project/import", {
            "filename": "Selected.cf.json", "content_base64": base64.b64encode(payload).decode("ascii")})
        self.assertEqual(status, 200, imported)
        self.assertNotIn("file", imported)
        self.assertNotIn("save_token", imported)
        self.assertEqual(database_rows(self.store), before)

    def test_recursive_search_and_page_query_options_are_validated(self):
        parent = self.root / "Estimates"
        nested = parent / "Client work"
        nested.mkdir(parents=True)
        payload = export_project(self.store, {"estimate": {"project_no": "P27", "client": "Example client"}})
        (parent / "Quote.cf.json").write_bytes(payload)
        (nested / "Quote.cf.json").write_bytes(payload)
        self.store.set_project_folder(parent)
        query = "/api/projects?search=Client%20work&sort=name_asc&offset=0&limit=1"
        # Exercise partial responses deterministically. Both the entry budget
        # and the elapsed-time budget require callers to continue the scan.
        with patch("estimator.project_library.MAX_SCAN_ENTRIES", 1):
            status, response = self.request("GET", query + "&refresh=1")
            self.assertEqual(status, 200, response)
            self.assertTrue(response["scan_pending"])
            for _ in range(10):
                status, response = self.request("GET", query)
                self.assertEqual(status, 200, response)
                if not response["scan_pending"]:
                    break
        self.assertFalse(response["scan_pending"], "The recursive folder scan must finish.")
        self.assertEqual((response["total"], response["matched"], len(response["files"])), (2, 1, 1))
        self.assertEqual(response["files"][0]["relative_path"], "Client work/Quote.cf.json")
        for suffix in ("?path=x", "?limit=1&limit=2", "?limit=201", "?offset=-1", "?sort=wrong", "?refresh=yes"):
            self.assertEqual(self.request("GET", "/api/projects" + suffix)[0], 400, suffix)


if __name__ == "__main__":
    unittest.main()
