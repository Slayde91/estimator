"""Portable project round trips and untrusted-file boundaries on disposable DBs."""

import base64
from copy import deepcopy
import json
import math
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from feature_client import StaffConnection
from estimator.calculator import fields
from estimator.calculator_defaults import default_calculator_inputs
from estimator.schedule_rows import blank_schedule_defaults, empty_schedule_inputs
from estimator.catalog import ValidationError, baseline, effective_catalog
from estimator.project_file import (
    CALCULATOR_IDS, LEGACY_CALCULATOR_IDS, ESTIMATE_FIELDS, PROJECT_FILENAME, export_project, import_project,
)
from estimator.server import create_server
from estimator.storage import Store
from estimator.quote_details import validate_quote_details
from estimator.workbook_calculators import source_model


def upload(payload):
    return {"filename": PROJECT_FILENAME, "content_base64": base64.b64encode(payload).decode("ascii")}


def stored_rows(store):
    with store.connect() as db:
        return {table: db.execute(f"SELECT * FROM {table} ORDER BY id").fetchall()
                for table in ("quotes", "settings", "calculator_states")}


class ProjectFileTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.sender = Store(Path(cls.temp.name) / "sender.sqlite3")
        cls.receiver = Store(Path(cls.temp.name) / "receiver.sqlite3")
        cls.original = export_project(cls.sender, {"estimate": {"project_no": "CF-1000", "client": "Client & Co", "site_address": "1 Main Street"}})

    @classmethod
    def tearDownClass(cls):
        cls.temp.cleanup()

    def setUp(self):
        for store in (self.sender, self.receiver):
            with store.connect() as db:
                for table in ("quotes", "settings", "calculator_states"):
                    db.execute(f"DELETE FROM {table}")

    def load(self, payload):
        return import_project(self.receiver, **upload(payload))

    def altered(self, edit):
        snapshot = json.loads(self.original)
        edit(snapshot)
        return json.dumps(snapshot).encode()

    def test_round_trip_keeps_pricing_precision_settings_all_schedules_and_extra_boards(self):
        rate = baseline()["rate_groups"]["labour_rates"][0]
        self.sender.save_configuration({"inventory": {rate["inventory_id"]: {"supplier_price": 876.5432109876543, "markup": 0}}})
        estimate = {"project_no": " CF-1000 ", "client": "Client & Co", "site_address": "1 Main Street",
                    "measurements": "Existing measurement notes", "inputs": {"B15": 432.123456789}}
        drafts = {
            "steel_vermiculite": {"inputs": {**default_calculator_inputs("steel_vermiculite"),
                                             "SCHEDULE": {"AA1009": "Level 12 / Zone A", "J1009": 12.3456789012345}}},
            "steel_board": {"inputs": {"CALCULATOR": {"B1008": "Level 15", "F1008": 2.123456789},
                                       "EXTRA BOARDS": {"A45": "Keep allowance"}}},
            "ductwork": {"inputs": {"CALCULATOR": {"B1010": "1200x450", "D1010": 9.876543210987},
                                    "PRODUCT SETTINGS": {"B97": 1.22}}},
        }
        original_drafts = deepcopy(drafts)
        before_sender = stored_rows(self.sender)
        payload = export_project(self.sender, {"estimate": estimate, "calculators": drafts})
        self.receiver.save_configuration({"inventory": {rate["inventory_id"]: {"supplier_price": 22, "markup": 0}}})
        self.receiver.save_quote({"title": "Existing local quote"})
        self.receiver.save_calculator_state("ductwork", {"CALCULATOR": {"B11": "Existing local schedule"}})
        before_receiver = stored_rows(self.receiver)
        loaded = self.load(payload)
        self.assertEqual(stored_rows(self.sender), before_sender)
        self.assertEqual(stored_rows(self.receiver), before_receiver)
        self.assertEqual(loaded["project_details"], validate_quote_details({"project_no": "CF-1000", "client": "Client & Co", "site_address": "1 Main Street"}))
        self.assertIsNone(loaded["estimate"]["id"])
        self.assertEqual(loaded["estimate"]["configuration"]["rates"][rate["id"]]["price"], 876.5432109876543)
        self.assertEqual(loaded["estimate"]["result"], self.sender.prepare_quote(estimate)["result"])
        self.assertEqual(loaded["fields"], fields(effective_catalog(loaded["estimate"]["configuration"])))
        for identity, draft in drafts.items():
            expected_inputs = blank_schedule_defaults(identity, draft["inputs"])
            self.assertEqual(loaded["calculators"][identity]["inputs"], expected_inputs)
            self.assertEqual(loaded["calculators"][identity]["source_sha256"], source_model(identity)["source"]["sha256"])
        self.assertEqual(drafts, original_drafts)
        second = export_project(self.receiver, {"estimate": {key: loaded["estimate"][key] for key in ESTIMATE_FIELDS},
                                               "calculators": {key: {"inputs": value["inputs"]} for key, value in loaded["calculators"].items()}})
        self.assertEqual(json.loads(second), json.loads(payload))

    def test_current_and_project_prices_round_trip_with_distinct_totals(self):
        product = next(rate for rate in baseline()["rate_groups"]["sprays"] if rate["name"] == "Promat Cafco 300")
        estimate = {"title": "Pricing switch", "inputs": {"B15": 100}}
        own = self.sender.prepare_quote({**estimate, "configuration": {
            "inventory": {product["inventory_id"]: {"supplier_price": 150, "markup": 0}}}})
        current = self.sender.prepare_quote(estimate)
        self.assertNotEqual(own["result"]["summary"]["total"], current["result"]["summary"]["total"])
        for source, active in (("current", current), ("project", own)):
            with self.subTest(source=source):
                selection = {"source": source}
                if source == "current":
                    selection["project_configuration"] = own["configuration"]
                saved = self.load(export_project(self.sender, {"estimate": {**estimate,
                    "configuration": active["configuration"], "pricing_selection": selection}}))["estimate"]
                self.assertEqual(saved["pricing_selection"], selection)
                self.assertEqual(saved["result"]["summary"]["total"], active["result"]["summary"]["total"])
        self.assertEqual(self.sender.prepare_quote(estimate)["result"], current["result"])

    def test_export_includes_unopened_saved_calculators_and_reviewed_defaults(self):
        saved = {"CALCULATOR": {"B1010": "saved last row"}}
        self.sender.save_calculator_state("ductwork", saved)
        before = stored_rows(self.sender)
        snapshot = json.loads(export_project(self.sender, {"estimate": {}}))
        self.assertEqual(set(snapshot["calculators"]), set(CALCULATOR_IDS))
        self.assertEqual(snapshot["calculators"]["ductwork"]["inputs"],
                         blank_schedule_defaults("ductwork", saved))
        self.assertEqual(saved, {"CALCULATOR": {"B1010": "saved last row"}})
        self.assertEqual(snapshot["calculators"]["steel_vermiculite"]["inputs"], empty_schedule_inputs("steel_vermiculite"))
        self.assertEqual(stored_rows(self.sender), before)
        self.assertNotIn("result", snapshot["estimate"])
        self.assertNotIn("id", snapshot["estimate"])

    def test_legacy_three_calculator_project_gets_only_an_empty_new_draft(self):
        snapshot = json.loads(self.original)
        snapshot['calculators'].pop('steel_intumescent')
        original_maps = deepcopy(snapshot['calculators'])
        original_prices = deepcopy(snapshot['estimate']['configuration'])
        self.receiver.save_calculator_state('steel_intumescent', {
            'SCHEDULE': {'A10': 'Unrelated saved SC902', 'AA1009': 'Keep the other project'}})
        self.receiver.save_quote({'title': 'Separate frozen quote'})
        before = stored_rows(self.receiver)
        loaded = self.load(json.dumps(snapshot).encode())
        self.assertEqual(stored_rows(self.receiver), before)
        self.assertEqual(set(loaded['calculators']), set(CALCULATOR_IDS))
        self.assertEqual(loaded['calculators']['steel_intumescent']['inputs'],
                         empty_schedule_inputs('steel_intumescent'))
        self.assertEqual(loaded['estimate']['configuration'], original_prices)
        for identity in LEGACY_CALCULATOR_IDS:
            self.assertEqual(loaded['calculators'][identity], original_maps[identity])
        # An older client may re-export exactly its original three draft maps.
        second = export_project(self.receiver, {
            'estimate': {key: loaded['estimate'][key] for key in ESTIMATE_FIELDS},
            'calculators': {key: {'inputs': value['inputs'], 'schedule_rows': value['schedule_rows']}
                           for key, value in loaded['calculators'].items() if key in LEGACY_CALCULATOR_IDS}})
        exported = json.loads(second)
        self.assertEqual({key: exported['calculators'][key] for key in LEGACY_CALCULATOR_IDS}, original_maps)
        self.assertEqual(exported['calculators']['steel_intumescent']['inputs'],
                         empty_schedule_inputs('steel_intumescent'))
        self.assertEqual(exported['estimate']['configuration'], original_prices)
        self.assertEqual(stored_rows(self.receiver), before)

    def test_four_calculators_round_trip_sc902_precision_and_schedule_rows_without_writes(self):
        inputs = {'SCHEDULE': {'A10': 'SC902 / literal <mark>', 'B10': 'Nullifire SC902',
                              'C10': 'I/H beam - 3 sides', 'D10': 550, 'E10': 'A/V',
                              'G10': 122.1234567890123, 'H10': 120, 'I10': 2,
                              'J10': 12.3456789012345, 'K10': .812345678901234,
                              'AA1009': 'Last SC902 location'},
                  'SETTINGS': {'D14': .851234567890123, 'D16': .071234567890123}}
        before_sender, before_receiver = stored_rows(self.sender), stored_rows(self.receiver)
        payload = export_project(self.sender, {'estimate': {}, 'calculators': {
            'steel_intumescent': {'inputs': inputs, 'schedule_rows': [10, 1009]}}})
        loaded = self.load(payload)
        self.assertEqual(set(loaded['calculators']), set(CALCULATOR_IDS))
        current = loaded['calculators']['steel_intumescent']
        self.assertEqual(current['inputs'], blank_schedule_defaults('steel_intumescent', inputs))
        self.assertEqual(current['schedule_rows'], [10, 1009])
        self.assertEqual(current['source_sha256'], source_model('steel_intumescent')['source']['sha256'])
        second = export_project(self.receiver, {
            'estimate': {key: loaded['estimate'][key] for key in ESTIMATE_FIELDS},
            'calculators': {key: {'inputs': value['inputs'], 'schedule_rows': value['schedule_rows']}
                           for key, value in loaded['calculators'].items()}})
        self.assertEqual(json.loads(second), json.loads(payload))
        self.assertEqual(stored_rows(self.sender), before_sender)
        self.assertEqual(stored_rows(self.receiver), before_receiver)
        self.assertEqual(inputs['SCHEDULE']['G10'], 122.1234567890123)

    def test_mixed_intumescent_project_retains_independent_settings_precision_and_legacy_identity(self):
        inputs = {'SCHEDULE': {'B10': 'Nullifire SC902', 'B11': 'FIRETEX FX5090',
                              'B1009': 'FIRETEX FX6010', 'AA1009': 'Three-component pack',
                              'G1009': 122.1234567890123},
                  'SETTINGS': {'D16': .071234567890123, 'F38': .691234567890123,
                               'F37': 18.1234567890123, 'H66': 1.4234567890123,
                               'H71': 'Component mass (kg)', 'H72': 24.1234567890123,
                               'H73': 1.23456789012345, 'H74': .212345678901234}}
        before_sender, before_receiver = stored_rows(self.sender), stored_rows(self.receiver)
        payload = export_project(self.sender, {'estimate': {}, 'calculators': {
            'steel_intumescent': {'inputs': inputs, 'schedule_rows': [10, 11, 1009]}}})
        loaded = self.load(payload)
        current = loaded['calculators']['steel_intumescent']
        self.assertEqual(current['inputs'], blank_schedule_defaults('steel_intumescent', inputs))
        self.assertEqual(current['schedule_rows'], [10, 11, 1009])
        self.assertEqual(current['source_sha256'], '3bf3499358d6f2e4b75a8ed1402995cba8f9f72142ee81e79ed22fc73e4a4344')
        self.assertEqual(stored_rows(self.sender), before_sender)
        self.assertEqual(stored_rows(self.receiver), before_receiver)
        second = export_project(self.receiver, {
            'estimate': {key: loaded['estimate'][key] for key in ESTIMATE_FIELDS},
            'calculators': {key: {'inputs': value['inputs'], 'schedule_rows': value['schedule_rows']}
                           for key, value in loaded['calculators'].items()}})
        self.assertEqual(json.loads(second), json.loads(payload))

    def test_fx6010_saved_raw_settings_round_trip_while_reports_use_effective_defaults(self):
        from estimator.calculator_report import project_calculator_report
        from estimator.firetex_assessment import Assessment, PRODUCTS
        settings_cases = ({}, dict.fromkeys(('H66', 'H67', 'H68', 'H71', 'H72', 'H73')),
                          {'H67': None, 'H68': None, 'H74': 0.0},
                          {'H66': 1.4234567890123, 'H67': 8.1234567890123,
                           'H68': .812345678901234, 'H71': 'Pack volume (L)',
                           'H72': 8.1234567890123, 'H73': 2.1234567890123,
                           'H69': .071234567890123, 'H74': 0},
                          {'H67': 0}, {'H71': 'Unrecognised pack basis'},
                          {'H67': 8.1234567890123, 'H68': .812345678901234,
                           'H71': 'Component mass (kg)', 'H72': 8.1234567890123,
                           'H73': 2.1234567890123, 'H74': .212345678901234})
        for settings in settings_cases:
            with self.subTest(settings=settings):
                inputs = {'SCHEDULE': {'B1009': 'FIRETEX FX6010',
                                       'C1009': 'I/H beam - 3 sides', 'D1009': 550,
                                       'E1009': 'A/V', 'H1009': 60, 'L1009': 10,
                                       'G1009': 122.1234567890123,
                                       'AA1009': 'Retain saved quantity assumptions'},
                          'SETTINGS': deepcopy(settings)}
                original = deepcopy(inputs)
                before_sender, before_receiver = stored_rows(self.sender), stored_rows(self.receiver)
                payload = export_project(self.sender, {'estimate': {}, 'calculators': {
                    'steel_intumescent': {'inputs': inputs, 'schedule_rows': [1009]}}})
                loaded = self.load(payload)
                current = loaded['calculators']['steel_intumescent']
                self.assertEqual(current['inputs'], blank_schedule_defaults('steel_intumescent', inputs))
                self.assertEqual(current['inputs']['SETTINGS'], settings)
                self.assertEqual(current['schedule_rows'], [1009])
                self.assertEqual(current['source_sha256'],
                                 '3bf3499358d6f2e4b75a8ed1402995cba8f9f72142ee81e79ed22fc73e4a4344')
                snapshots = tuple(Assessment(name, str(index) * 64, str(index + 2) * 64)
                                  for index, name in enumerate(PRODUCTS, 1))
                with patch('estimator.firetex_assessment.load_assessments', return_value=snapshots), \
                     patch('estimator.firetex_assessment.lookup', return_value={
                         'dft': 1000, 'factor': 125, 'status': 'PUBLISHED',
                         'source': 'Synthetic certificate p2 Table 1', 'note': 'Invented 1000 µm test cell.'}):
                    report = project_calculator_report('steel_intumescent', current['inputs'])
                fx6010 = next(row['values'] for row in report['summaries'][0]['rows']
                              if row['values']['A'] == 'FIRETEX FX6010')
                held = settings.get('H74', 0) not in (None, 0) or settings.get('H67') == 0 or settings.get('H71') == 'Unrecognised pack basis'
                if held:
                    self.assertEqual(fx6010['G'], '')
                    self.assertEqual(fx6010['H'], '')
                    self.assertIn('INCOMPLETE', fx6010['I'])
                else:
                    solids = settings.get('H68') or .92
                    litres = 10 / solids
                    density = settings.get('H66') or (25.915 + .3) / 18
                    pack = settings.get('H67') or 18
                    whole = math.ceil(litres / pack * (1 + settings.get('H69', 0)))
                    self.assertAlmostEqual(fx6010['C'], litres * density)
                    self.assertAlmostEqual(fx6010['D'], litres)
                    self.assertEqual(fx6010['G'], whole)
                    self.assertAlmostEqual(fx6010['H'], whole * pack)
                    self.assertIn('READY', fx6010['I'])
                self.assertEqual(report['inputs']['SETTINGS'], settings)
                self.assertEqual(current['inputs']['SETTINGS'], settings)
                second = export_project(self.receiver, {
                    'estimate': {key: loaded['estimate'][key] for key in ESTIMATE_FIELDS},
                    'calculators': {key: {'inputs': value['inputs'], 'schedule_rows': value['schedule_rows']}
                                   for key, value in loaded['calculators'].items()}})
                self.assertEqual(json.loads(second), json.loads(payload))
                self.assertEqual(stored_rows(self.sender), before_sender)
                self.assertEqual(stored_rows(self.receiver), before_receiver)
                self.assertEqual(inputs, original)

    def test_saved_fx6010_state_uses_effective_estimates_without_rewriting_database_rows(self):
        from estimator.calculator_report import project_calculator_report
        from estimator.firetex_assessment import Assessment, PRODUCTS
        snapshots = tuple(Assessment(name, str(index) * 64, str(index + 2) * 64)
                          for index, name in enumerate(PRODUCTS, 1))
        for settings in ({}, dict.fromkeys(('H66', 'H67', 'H68', 'H71', 'H72', 'H73')),
                         {'H74': .212345678901234}):
            with self.subTest(settings=settings):
                inputs = {'SCHEDULE': {'B1009': 'FIRETEX FX6010',
                                       'C1009': 'I/H beam - 3 sides', 'D1009': 550,
                                       'E1009': 'A/V', 'G1009': 100, 'H1009': 60,
                                       'L1009': 10, 'AA1009': 'Preserve saved row'},
                          'SETTINGS': deepcopy(settings)}
                self.receiver.save_calculator_state('steel_intumescent', inputs, [1009])
                before = stored_rows(self.receiver)
                loaded = self.receiver.calculator_state('steel_intumescent')
                with patch('estimator.firetex_assessment.load_assessments', return_value=snapshots), \
                     patch('estimator.firetex_assessment.lookup', return_value={
                         'dft': 1000, 'factor': 100, 'status': 'PUBLISHED',
                         'source': 'Synthetic certificate p2 Table 1', 'note': 'Invented 1000 µm test cell.'}):
                    report = project_calculator_report('steel_intumescent', loaded['inputs'])
                fx6010 = next(row['values'] for row in report['summaries'][0]['rows']
                              if row['values']['A'] == 'FIRETEX FX6010')
                if settings.get('H74'):
                    self.assertEqual(fx6010['G'], '')
                    self.assertIn('INCOMPLETE', fx6010['I'])
                else:
                    self.assertEqual(fx6010['G'], 1)
                    self.assertEqual(fx6010['H'], 18)
                    self.assertAlmostEqual(fx6010['C'], 10 / .92 * ((25.915 + .3) / 18))
                snapshot = json.loads(export_project(self.receiver, {'estimate': {}}))
                saved = snapshot['calculators']['steel_intumescent']
                self.assertEqual(saved['inputs']['SETTINGS'], settings)
                self.assertEqual(saved['source_sha256'], loaded['source_sha256'])
                self.assertEqual(saved['schedule_rows'], [1009])
                self.assertEqual(report['inputs']['SETTINGS'], settings)
                self.assertEqual(loaded['inputs']['SETTINGS'], settings)
                self.assertEqual(stored_rows(self.receiver), before)

    def test_new_calculator_source_outputs_unknown_ids_and_missing_legacy_maps_reject(self):
        cases = [lambda d: d['calculators']['steel_intumescent'].update(source_sha256='0' * 64),
                 lambda d: d['calculators']['steel_intumescent'].update(inputs={'SCHEDULE': {'O10': 999}}),
                 lambda d: d['calculators'].update(unknown_intumescent={}),
                 lambda d: d['calculators'].pop('steel_board')]
        before = stored_rows(self.receiver)
        for edit in cases:
            with self.subTest(edit=edit), self.assertRaises(ValidationError):
                self.load(self.altered(edit))
            self.assertEqual(stored_rows(self.receiver), before)

    def test_standalone_product_service_survives_quote_and_project_snapshots(self):
        catalog = baseline()
        service = catalog["rate_groups"]["primers"][0]
        service.update(inventory_id=None, price_mode="override")
        identity, lookup_name = service["id"], service["name"]
        label = "Standalone primer service; <literal>"
        patch = {"product_service": label, "price": 401.1234567890123, "yield": 71.9876543210987}
        configuration = {"catalog": catalog, "inventory": {}, "rates": {identity: patch}}
        self.sender.save_configuration(configuration)
        estimate = {"title": "Standalone service project", "inputs": {"D20": lookup_name, "B20": 142, "D4": "1 Team - 1x"}}
        saved_quote = self.sender.save_quote(estimate)
        reopened_quote = self.sender.quote(saved_quote["id"])
        self.assertEqual(reopened_quote["configuration"]["rates"][identity], patch)
        self.assertEqual(reopened_quote["inputs"]["D20"], lookup_name)
        self.assertEqual(reopened_quote["result"]["cells"]["A87"], patch["price"])
        self.assertEqual(reopened_quote["result"]["cells"]["F20"], patch["yield"])
        before_sender = stored_rows(self.sender)
        payload = export_project(self.sender, {"estimate": {key: reopened_quote[key] for key in ESTIMATE_FIELDS}})
        linked_product = baseline()["rate_groups"]["primers"][0]["inventory_id"]
        self.receiver.save_configuration({
            "inventory": {linked_product: {"supplier_price": 22, "markup": 0}},
            "rates": {identity: {"product_service": "Current shared label"}},
        })
        before_receiver = stored_rows(self.receiver)
        loaded = self.load(payload)
        self.assertEqual(stored_rows(self.sender), before_sender)
        self.assertEqual(stored_rows(self.receiver), before_receiver)
        self.assertEqual(loaded["estimate"]["configuration"]["rates"][identity], patch)
        self.assertEqual(loaded["estimate"]["result"], reopened_quote["result"])
        loaded_rate = next(rate for rate in effective_catalog(loaded["estimate"]["configuration"])["rate_groups"]["primers"]
                           if rate["id"] == identity)
        self.assertEqual((loaded_rate["name"], loaded_rate["display_name"], loaded_rate["inventory_id"]),
                         (lookup_name, label, None))
        primer_field = next(field for field in loaded["fields"] if field["cell"] == "D20")
        self.assertEqual(primer_field["option_labels"][lookup_name], label)
        second = export_project(self.receiver, {"estimate": {key: loaded["estimate"][key] for key in ESTIMATE_FIELDS},
                                               "calculators": {key: {"inputs": value["inputs"]}
                                                               for key, value in loaded["calculators"].items()}})
        self.assertEqual(json.loads(second), json.loads(payload))

    def test_import_rejects_tampering_before_any_database_write(self):
        cases = {
            "format": lambda data: data.update(format="other"),
            "version": lambda data: data.update(version=2),
            "boolean version": lambda data: data.update(version=True),
            "fractional version": lambda data: data.update(version=1.0),
            "extra root field": lambda data: data.update(result={"grand_total": 1}),
            "saved quote identity": lambda data: data["estimate"].update(id="local-quote"),
            "fake result": lambda data: data["estimate"].update(result={"grand_total": 1}),
            "missing snapshot": lambda data: data["estimate"]["configuration"].pop("catalog"),
            "calculated estimate cell": lambda data: data["estimate"]["inputs"].update(F9=1),
            "missing calculator": lambda data: data["calculators"].pop("ductwork"),
            "unknown calculator": lambda data: data["calculators"].update(fake={}),
            "source version": lambda data: data["calculators"]["ductwork"].update(source_sha256="0" * 64),
            "fake calculator output": lambda data: data["calculators"]["ductwork"].update(results={}),
            "calculated calculator cell": lambda data: data["calculators"]["ductwork"].update(inputs={"CALCULATOR": {"K11": 2}}),
            "readonly line": lambda data: data["calculators"]["steel_vermiculite"].update(inputs={"SCHEDULE": {"Z1009": 1}}),
            "out of bounds": lambda data: data["calculators"]["steel_board"].update(inputs={"CALCULATOR": {"F1009": 2}}),
            "reference text": lambda data: data["calculators"]["steel_vermiculite"].update(inputs={"SETTINGS": {"D42": "Forged evidence"}}),
            "numeric formula": lambda data: data["calculators"]["ductwork"].update(inputs={"CALCULATOR": {"D11": "=1+1"}}),
            "nonfinite": lambda data: data["calculators"]["ductwork"].update(inputs={"CALCULATOR": {"D11": float("inf")}}),
            "invalid pricing": lambda data: data["estimate"]["configuration"].update(rates={"fake": {"price": 2}}),
            "invalid project details": lambda data: data["estimate"].update(client="x\x00y"),
        }
        before = stored_rows(self.receiver)
        for label, edit in cases.items():
            with self.subTest(label=label), self.assertRaises(ValidationError):
                self.load(self.altered(edit))
            self.assertEqual(stored_rows(self.receiver), before)

    def test_file_parse_limits_duplicate_keys_and_invalid_utf8(self):
        for payload in (b"", b"\xff", b"{}", b"[]", b'{"format":"first","format":"second"}',
                        b"[" * 1000 + b"]" * 1000, b'{"value":1e999}', b'{"value":NaN}',
                        b'{"value":"\\ud800"}', b'{"value":' + b"9" * 5000 + b'}'):
            with self.subTest(payload=payload[:60]), self.assertRaises(ValidationError):
                self.load(payload)
        # Both would otherwise be valid snapshots if a decoder silently kept
        # the last duplicate, so the duplicate-key boundary is exercised.
        for payload in (self.original.replace(b'"version": 1,', b'"version": 2, "version": 1,', 1),
                        self.original.replace(b'"project_no": "CF-1000",', b'"project_no": "other", "project_no": "CF-1000",', 1)):
            self.assertNotEqual(payload, self.original)
            with self.assertRaises(ValidationError):
                self.load(payload)
        with self.assertRaises(ValidationError):
            import_project(self.receiver, "project.xlsx", "AA==")
        with self.assertRaises(ValidationError):
            import_project(self.receiver, PROJECT_FILENAME, "not base64")
        with patch("estimator.project_file.MAX_PROJECT_FILE", 100):
            with self.assertRaises(ValidationError):
                self.load(self.original)
            with self.assertRaisesRegex(ValidationError, r"The complete project, including all estimates, is [\d,]+ bytes.*100 bytes"):
                export_project(self.sender, {"estimate": {}})

    def test_valid_project_can_be_renamed_with_the_project_extension(self):
        encoded = upload(self.original)["content_base64"]
        before = stored_rows(self.receiver)
        for filename in ("CEASEFIRE-Project (1).cf.json", "Colleague project.cf.json", "PROJECT.CF.JSON"):
            with self.subTest(filename=filename):
                imported = import_project(self.receiver, filename, encoded)
                self.assertEqual(imported["project_details"]["project_no"], "CF-1000")
                self.assertIsNone(imported["estimate"]["id"])
        self.assertEqual(stored_rows(self.receiver), before)

    def test_import_rejects_other_extensions_before_decoding_and_preserves_legacy_content(self):
        before = stored_rows(self.receiver)
        for filename in ("Project.json", "Project.ceasefire-project.json", "Project.cf.json.backup", "Project.cf (1).json", "Project.xlsx"):
            with self.subTest(filename=filename), self.assertRaisesRegex(ValidationError, r"\.cf\.json"):
                import_project(self.receiver, filename, "not base64")
        imported = import_project(self.receiver, "Renamed legacy.cf.json", upload(self.original)["content_base64"])
        self.assertEqual(imported["project_details"]["project_no"], "CF-1000")
        self.assertEqual(stored_rows(self.receiver), before)

    def test_portable_reference_policy_accepts_source_and_reviewed_but_not_saved_exceptions(self):
        model = source_model("steel_vermiculite")
        settings = next(sheet for sheet in model["sheets"] if sheet["name"] == "SETTINGS")["cells"]
        for value in (settings["D42"]["value"], default_calculator_inputs("steel_vermiculite")["SETTINGS"]["D42"]):
            inputs = {"SETTINGS": {"D42": value}}
            payload = export_project(self.sender, {"estimate": {}, "calculators": {"steel_vermiculite": {"inputs": inputs}}})
            self.assertEqual(self.load(payload)["calculators"]["steel_vermiculite"]["inputs"],
                             blank_schedule_defaults("steel_vermiculite", inputs))
        # A locally retained historical reference must not become an authority
        # exception merely because an external file repeats its text.
        malicious = {"inputs": {"SETTINGS": {"D42": "Historical custom reference"}},
                     "source_sha256": model["source"]["sha256"]}
        with self.receiver.connect() as db:
            db.execute("INSERT INTO calculator_states VALUES(?,?,?)", ("steel_vermiculite", json.dumps(malicious), "earlier"))
        payload = self.altered(lambda data: data["calculators"].update(steel_vermiculite=malicious))
        with self.assertRaises(ValidationError):
            self.load(payload)
        with self.assertRaises(ValidationError):
            export_project(self.receiver, {"estimate": {}})

    def test_previous_reviewed_reference_notes_remain_portable_and_read_only(self):
        historical = json.loads((Path(__file__).parent / 'fixtures' / 'legacy_material_references.json').read_text(encoding='utf-8'))
        payload = self.altered(lambda data: data['calculators']['steel_vermiculite']['inputs']
                               .setdefault('SETTINGS', {}).update(historical))
        before = stored_rows(self.receiver)
        loaded = self.load(payload)
        self.assertEqual({address: loaded['calculators']['steel_vermiculite']['inputs']['SETTINGS'][address]
                          for address in historical}, historical)
        self.assertEqual(stored_rows(self.receiver), before)
        exported = export_project(self.receiver, {'estimate': {key: loaded['estimate'][key] for key in ESTIMATE_FIELDS},
                                                  'calculators': {key: {'inputs': value['inputs']}
                                                                  for key, value in loaded['calculators'].items()}})
        self.assertEqual(json.loads(exported)['calculators']['steel_vermiculite']['inputs']['SETTINGS'],
                         loaded['calculators']['steel_vermiculite']['inputs']['SETTINGS'])
        for address, value in historical.items():
            altered = self.altered(lambda data: data['calculators']['steel_vermiculite']['inputs']
                                   .setdefault('SETTINGS', {}).update({address: value + ' edited'}))
            with self.subTest(address=address), self.assertRaises(ValidationError):
                self.load(altered)


class ProjectFileApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.store = Store(Path(cls.temp.name) / "project-api.sqlite3")
        cls.server = create_server(0, cls.store.path)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        cls.temp.cleanup()

    def request(self, path, body, headers=None):
        connection = StaffConnection(self.server, timeout=60)
        try:
            connection.request("POST", path, json.dumps(body), {"Content-Type": "application/json", **(headers or {})})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_browser_project_download_carries_decision_history_through_import(self):
        action = {"id":"ab317c67-92ff-4063-812b-e8089511ff8d", "next_action":"Call client", "follow_up_date":"2027-04-01", "status":"Completed"}
        status, _, payload = self.request("/api/project/export", {"estimate":{}, "project_follow_up":{"actions":[action]}})
        self.assertEqual(status, 200)
        follow_up = json.loads(payload)["project_follow_up"]
        self.assertEqual(follow_up["actions"], [action])
        self.assertEqual([{key:event[key] for key in action} for event in follow_up["history"]], [action])
        status, _, restored = self.request("/api/project/import", upload(payload))
        self.assertEqual(status, 200)
        imported = json.loads(restored)["project_follow_up"]
        self.assertEqual(imported, {**follow_up, "next_action":"", "follow_up_date":""})
        status, _, reexport = self.request("/api/project/export", {"estimate":{}, "project_follow_up":imported})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(reexport)["project_follow_up"], follow_up)

    def test_project_import_accepts_base64_larger_than_the_generic_request_limit(self):
        status, _, payload = self.request('/api/project/export', {'estimate': {'project_no':'LARGE-IMPORT'}})
        self.assertEqual(status, 200)
        # Whitespace is valid in formatted project JSON. Cross the HTTP limit
        # without coupling this transport test to a particular estimate type.
        upload_data = upload(payload.ljust(19 * 1024 * 1024))
        status, _, result = self.request('/api/project/import', upload_data)
        self.assertEqual(status, 200, result[:500])
        self.assertEqual(json.loads(result)['estimate']['project_no'], 'LARGE-IMPORT')

    def test_project_transport_rejects_oversized_requests_before_reading_the_body(self):
        from estimator.server import MAX_BODY, MAX_PROJECT_FILE, PROJECT_REQUEST_OVERHEAD
        write_limit = MAX_PROJECT_FILE + PROJECT_REQUEST_OVERHEAD
        import_limit = 4 * ((MAX_PROJECT_FILE + 2) // 3) + PROJECT_REQUEST_OVERHEAD
        for path, limit in (('/api/project/save-as', write_limit), ('/api/project/import', import_limit),
                            ('/api/project/attachment', MAX_BODY)):
            with self.subTest(path=path):
                status, _, result = self.request(path, {}, {'Content-Length':str(limit + 1)})
                self.assertEqual(status, 400, result)
                self.assertIn('24 MB' if path.endswith('attachment') else '256 MB', json.loads(result)['error'])

    def test_download_and_load_round_trip_without_local_save(self):
        before = stored_rows(self.store)
        status, headers, payload = self.request("/api/project/export", {"estimate": {"project_no": "Project 17"}})
        self.assertEqual(status, 200)
        self.assertIn('filename="Project 17.cf.json"', headers["Content-Disposition"])
        status, _, loaded = self.request("/api/project/import", upload(payload))
        self.assertEqual(status, 200, loaded)
        self.assertEqual(json.loads(loaded)["estimate"]["project_no"], "Project 17")
        self.assertEqual(stored_rows(self.store), before)

    def test_unknown_fields_and_cross_origin_uploads_rejected(self):
        for path, body in (("/api/project/export", {}), ("/api/project/export", {"estimate": {}, "unknown": 1}),
                           ("/api/project/import", {}), ("/api/project/import", {"filename": PROJECT_FILENAME, "content_base64": "bad"})):
            with self.subTest(path=path, body=body):
                self.assertEqual(self.request(path, body)[0], 400)
        self.assertEqual(self.request("/api/project/export", {"estimate": {}}, {"Origin": "https://elsewhere.example"})[0], 403)

    def test_both_pdf_routes_validate_and_forward_project_identity_only(self):
        details = {"project_no": " P-1 ", "client": "Client", "site_address": "Site"}
        for action, builder in (("report.pdf", "build_calculator_report"), ("summary.pdf", "build_calculator_summary_report")):
            for identity in CALCULATOR_IDS:
                with self.subTest(action=action, identity=identity), patch(f"estimator.calculator_report.{builder}", return_value=b"%PDF-test") as build:
                    self.assertEqual(self.request(f"/api/calculators/{identity}/{action}", {"inputs": {}, "project_details": details})[0], 200)
                    self.assertEqual(build.call_args.kwargs["project_details"], validate_quote_details({**details, "project_no": "P-1"}))
                    for invalid in ({"client": "x" * 201}, {"client": "x\ny"}, {"fake": "value"}, []):
                        self.assertEqual(self.request(f"/api/calculators/{identity}/{action}", {"project_details": invalid})[0], 400)


if __name__ == "__main__":
    unittest.main()
