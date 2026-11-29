from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from estimator.catalog import baseline, effective_catalog, ValidationError
from estimator.estimate_composition import calculate as calculate_quote
from estimator.quote_details import compile_work_summary
from estimator.storage import Store


class StorageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = Store(Path(self.temp.name) / "quotes.sqlite3")

    def test_currency_preference_persists_only_supported_codes(self):
        self.assertEqual(self.store.currency_settings(), {'currency': 'AUD'})
        self.store.save_currency_settings({'currency': 'NZD'})
        reopened = Store(Path(self.temp.name) / "quotes.sqlite3")
        with self.assertRaises(ValidationError):
            reopened.save_currency_settings({'currency': 'USD'})
        self.assertEqual(reopened.currency_settings(), {'currency': 'NZD'})

    @contextmanager
    def pending_update(self, update):
        """Release a competing transaction only once this writer reaches SQLite."""
        attempted = threading.Event()
        connect = self.store.connect

        def note_write(sql):
            if sql.startswith(('BEGIN IMMEDIATE', 'INSERT INTO', 'UPDATE ')):
                attempted.set()

        @contextmanager
        def observed_connection():
            with connect() as db:
                db.set_trace_callback(note_write)
                yield db

        with ThreadPoolExecutor(max_workers=1) as pool, connect() as competing:
            competing.execute("BEGIN IMMEDIATE")
            yield competing
            with patch.object(self.store, 'connect', observed_connection):
                future = pool.submit(update)
                try:
                    self.assertTrue(attempted.wait(10), "Waiting writer did not reach SQLite")
                finally:
                    competing.commit()
                future.result(timeout=10)

    def test_overlapping_partial_quote_updates_preserve_both_changes(self):
        initial = self.store.save_quote({"client": "Initial client"})
        amended = self.store.prepare_quote({"client": "Revised client"}, initial['id'])
        with self.pending_update(lambda: self.store.save_quote(
                {"measurements": "Site visit complete"}, initial["id"])) as db:
            db.execute("UPDATE quotes SET title=?,updated_at=?,data=? WHERE id=?",
                       (amended['title'], amended['updated_at'], json.dumps(amended), initial['id']))
        saved = self.store.quote(initial['id'])
        self.assertEqual(saved['client'], 'Revised client')
        self.assertEqual(saved['measurements'], 'Site visit complete')

    def test_contact_only_save_preserves_concurrently_changed_cover(self):
        from estimator.company_settings import DEFAULTS
        from tests.test_pdf_cover import data_url, pdf_pages
        company = self.store.save_company_settings({**DEFAULTS, 'logo': None})
        with_cover = {**company, 'cover_pdf': data_url(pdf_pages('Revised cover')), 'cover_pdf_name': 'New.pdf'}
        old_client = {key: value for key, value in company.items() if not key.startswith('cover_')}
        with self.pending_update(lambda: self.store.save_company_settings({**old_client, 'phone': 'New phone'})) as db:
            db.execute("UPDATE app_preferences SET value=? WHERE key='company_settings'", (json.dumps(with_cover),))
        self.assertEqual(self.store.company_settings(), {**with_cover, 'phone': 'New phone'})

    def test_sc902_defaults_are_read_only_and_new_state_does_not_rewrite_old_saved_bytes(self):
        from estimator.schedule_rows import empty_schedule_inputs
        from estimator.workbook_calculators import source_model
        self.store.save_quote({'title': 'Frozen before SC902', 'inputs': {'B15': 10}})
        self.store.save_calculator_state('ductwork', {'CALCULATOR': {'B11': 'Keep existing duct inputs'}})
        def rows():
            with self.store.connect() as db:
                return {name: db.execute('SELECT * FROM ' + name + ' ORDER BY id').fetchall()
                        for name in ('settings', 'quotes', 'calculator_states')}
        before = rows()
        state = self.store.calculator_state('steel_intumescent')
        self.assertEqual(state['inputs'], empty_schedule_inputs('steel_intumescent'))
        self.assertEqual(state['source_sha256'], source_model('steel_intumescent')['source']['sha256'])
        self.assertEqual(rows(), before)
        inputs = {'SCHEDULE': {'A1009': 'SC902 last row', 'G1009': 123.1234567890123},
                  'SETTINGS': {'D16': .071234567890123}}
        saved = self.store.save_calculator_state('steel_intumescent', inputs, [10, 1009])
        self.assertEqual(self.store.calculator_state('steel_intumescent'), saved)
        after = rows()
        self.assertEqual(after['quotes'], before['quotes'])
        self.assertEqual(after['settings'], before['settings'])
        self.assertEqual([row for row in after['calculator_states'] if row[0] != 'steel_intumescent'],
                         before['calculator_states'])
        self.assertEqual(saved['schedule_rows'], [10, 1009])
        with self.assertRaises(ValidationError):
            self.store.calculator_state('unknown_sc902')
        self.assertEqual(rows(), after)

    def test_quote_pricing_is_frozen_across_settings_changes_and_restart(self):
        original = self.store.save_quote({"title": "Duct quote", "inputs": {"B15": 10}})
        rate = baseline()["rate_groups"]["sprays"][1]
        self.store.save_configuration({"inventory": {rate["inventory_id"]: {"supplier_price": 999, "markup": 0}}})
        reopened = Store(self.store.path)
        stored = reopened.quote(original["id"])
        self.assertEqual(stored, original)
        new = reopened.save_quote({"title": "New pricing", "inputs": {"B15": 10}})
        self.assertNotEqual(new["result"]["summary"]["total"], original["result"]["summary"]["total"])
        updated = reopened.save_quote({"title": "Original revision", "inputs": original["inputs"]}, original["id"])
        self.assertEqual(updated["result"]["summary"]["total"], original["result"]["summary"]["total"])
        self.assertEqual(len(reopened.list_quotes()), 2)

    def test_invalid_updates_are_atomic_and_unknown_quote_is_not_created(self):
        before = self.store.configuration()
        with self.assertRaises(ValidationError):
            self.store.save_configuration({"rates": {"missing": {"price": 10}}})
        self.assertEqual(self.store.configuration(), before)
        with self.assertRaises(KeyError):
            self.store.save_quote({"title": "Unknown"}, "missing")
        self.assertEqual(self.store.list_quotes(), [])

    def test_quote_also_freezes_imported_default_lookup_prices(self):
        from estimator.calculator import calculate
        quote = self.store.save_quote({"title": "Frozen workbook defaults", "inputs": {"B15": 10}})
        changed = baseline()
        for rate in changed["rate_groups"]["sprays"]:
            rate["price"] *= 2
        with patch("estimator.catalog.baseline", return_value=changed):
            reopened = calculate(quote["inputs"], quote["configuration"])
        self.assertEqual(reopened["summary"], quote["result"]["summary"])

    def test_catalogue_reordering_cannot_reinterpret_a_saved_rate_id(self):
        quote = self.store.save_quote({"title": "Stable identities", "inputs": {"B15": 10}})
        changed = baseline()
        changed["rate_groups"]["sprays"][1]["name"] = "A different product"
        with patch("estimator.catalog.baseline", return_value=changed):
            recalculated = calculate_quote(quote["inputs"], quote["configuration"])
            self.assertEqual(recalculated, quote["result"])
            # Older records have no embedded catalog. Keep their original guard
            # rather than silently reinterpreting positional IDs after a change.
            legacy_configuration = deepcopy(quote["configuration"])
            del legacy_configuration["catalog"]
            with self.assertRaisesRegex(ValidationError, "catalogue structure"):
                calculate_quote(quote["inputs"], legacy_configuration)
        self.assertEqual(self.store.quote(quote["id"])["result"], quote["result"])

    def test_resaving_with_original_pricing_retains_original_source_hashes(self):
        quote = self.store.save_quote({"title": "Source lineage", "inputs": {"B15": 10}})
        changed = baseline()
        changed["sources"]["quote"]["sha256"] = "later-source-hash"
        with patch("estimator.catalog.baseline", return_value=changed):
            revised = self.store.save_quote({"title": "Revised inputs", "inputs": {"B15": 12}}, quote["id"])
        self.assertEqual(revised["source_hashes"], quote["source_hashes"])

    def replacement(self):
        replacement = baseline()
        replacement["inventory"] = [r for r in replacement["inventory"] if r["id"] != "200"]
        for group, rows in replacement["rate_groups"].items():
            replacement["rate_groups"][group] = [r for r in rows if r["inventory_id"] != "200"]
        replacement["inventory"].append({"id": "replacement-spray", "name": "Replacement spray",
                                         "sales_description": "Replacement spray", "supplier_price": 60,
                                         "markup": 0.5, "sales_price": 90, "pricing_mode": "supplier_markup"})
        replacement["rate_groups"]["sprays"].append({"id": "sprays:replacement", "name": "Replacement spray",
                                                   "price": 90, "yield": None, "inventory_id": "replacement-spray"})
        replacement["sources"]["pricing_import"] = {"filename": "Updated prices.xlsx", "sha256": "1" * 64}
        return {"catalog": replacement, "inventory": {}, "rates": {}}

    def test_library_replacement_survives_restart_and_does_not_rewrite_saved_quotes(self):
        original = self.store.save_quote({"title": "Original products", "inputs": {"B15": 10}})
        replacement = self.replacement()
        self.assertEqual(len(self.store.configuration().get("catalog", {}).get("inventory", [])), 0)
        saved_configuration = self.store.save_configuration(replacement)
        restarted = Store(self.store.path)
        self.assertEqual(restarted.configuration(), saved_configuration)
        self.assertEqual(restarted.quote(original["id"]), original)
        updated = restarted.save_quote({"title": "Same quote", "inputs": original["inputs"]}, original["id"])
        self.assertEqual(updated["result"], original["result"])
        self.assertEqual(updated["source_hashes"], original["source_hashes"])
        self.assertIn("200", [r["id"] for r in updated["configuration"]["catalog"]["inventory"]])
        new = restarted.save_quote({"title": "Imported products", "inputs": {"B15": 10, "D15": "Replacement spray"}})
        self.assertEqual(new["result"]["cells"]["A63"], 90)
        self.assertEqual(new["source_hashes"], replacement["catalog"]["sources"])
        self.assertNotIn("200", [r["id"] for r in new["configuration"]["catalog"]["inventory"]])
        self.assertEqual(len(restarted.list_quotes()), 2)

    def test_explicit_repricing_uses_replacement_and_marks_removed_selections(self):
        original = self.store.save_quote({"title": "To reprice", "inputs": {"B15": 10}})
        current = self.store.save_configuration(self.replacement())
        removed = self.store.prepare_quote({"title": original["title"], "inputs": original["inputs"],
                                           "configuration": current}, original["id"])
        self.assertIsNone(removed["result"]["summary"]["total"])
        self.assertEqual(removed["result"]["errors"]["A63"], "#N/A")
        updated = self.store.save_quote({"title": original["title"], "inputs": {**original["inputs"], "D15": "Replacement spray"},
                                        "configuration": current}, original["id"])
        self.assertEqual(updated["result"]["cells"]["A63"], 90)
        self.assertEqual(updated["source_hashes"], current["catalog"]["sources"])

    def test_legacy_snapshot_uses_original_library_after_a_replacement(self):
        # Legacy snapshots used the historical workbook, before catalogue retirement.
        original = self.store.save_quote({"title": "Older saved quote", "inputs": {"B15": 10}, "configuration": {}})
        del original["configuration"]["catalog"]
        with self.store.connect() as db:
            db.execute("UPDATE quotes SET data=? WHERE id=?", (json.dumps(original), original["id"]))
        self.store.save_configuration(self.replacement())
        self.assertEqual(self.store.quote(original["id"]), original)
        revised = self.store.save_quote({"title": "Older quote revised", "inputs": original["inputs"]}, original["id"])
        self.assertEqual(revised["result"], original["result"])
        self.assertEqual(revised["source_hashes"], original["source_hashes"])
        self.assertIn("catalog", revised["configuration"])

    def test_imported_yields_and_explicit_rate_mode_are_frozen_in_saved_quote(self):
        replacement = self.replacement()
        rate = replacement["catalog"]["rate_groups"]["boards"][0]
        rate.update(source={}, price_mode="override", price=19, **{"yield": 2.5})
        # Historical snapshots can still carry an explicit rate price.
        quote = self.store.save_quote({"title": "Imported board", "configuration": replacement,
                                       "inputs": {"D15": "Replacement spray", "D22": rate["name"], "B22": 5, "D9": "1 Team - 1x"}})
        self.assertEqual(quote["configuration"]["rates"][rate["id"]], {"price": 19, "yield": 2.5})
        self.assertEqual(quote["result"]["cells"]["F22"], 2.5)
        replacement["catalog"]["rate_groups"]["boards"] = []
        self.store.save_configuration(replacement)
        updated = self.store.save_quote({"title": "Same board quote", "inputs": quote["inputs"]}, quote["id"])
        self.assertEqual(updated["result"], quote["result"])
        self.assertEqual(effective_catalog(updated["configuration"])["rate_groups"]["boards"][0]["price_mode"], "override")

    def test_invalid_replacement_is_atomic(self):
        valid = self.store.save_configuration(self.replacement())
        invalid = deepcopy(valid)
        invalid["catalog"]["inventory"] = []
        with self.assertRaises(ValidationError):
            self.store.save_configuration(invalid)
        self.assertEqual(self.store.configuration(), valid)

    def test_errors_can_be_saved_as_drafts_without_fabricated_totals(self):
        quote = self.store.save_quote({"title": "Missing pricing", "inputs": {"D15": "Unknown product"}})
        self.assertIsNone(quote["result"]["summary"]["total"])
        self.assertEqual(self.store.quote(quote["id"])["result"]["errors"]["A63"], "#N/A")

    def test_quote_metadata_derives_title_and_survives_restart(self):
        quote = self.store.save_quote({"title": "ignored manual title", "project_no": " P-42 ",
                                       "client": " Client Ltd ", "site_address": " 12 Main Street ",
                                       "workflow": "Fire wrap to ductwork", "inputs": {"B15": 12.345}})
        self.assertEqual(quote["title"], "P-42- Client Ltd- 12 Main Street")
        self.assertEqual((quote["project_no"], quote["client"], quote["site_address"]), ("P-42", "Client Ltd", "12 Main Street"))
        self.assertEqual(quote["work_summary"], compile_work_summary(quote["workflow"], quote["result"]))
        self.assertIn("quantity 12.35", quote["work_summary"])
        self.assertEqual(quote["result"], calculate_quote({"B15": 12.345}, self.store.shared_configuration()))
        self.assertEqual(Store(self.store.path).quote(quote["id"]), quote)
        self.assertEqual(self.store.list_quotes()[0]["title"], quote["title"])

    def test_metadata_only_revision_preserves_other_fields_and_calculation_snapshot(self):
        original = self.store.save_quote({"project_no": "P-1", "client": "Original client", "site_address": "Original site",
                                          "workflow": "Fire wrap to ductwork", "measurements": "Assessment notes", "inputs": {"B15": 16, "B26": .1}})
        revised = self.store.save_quote({"client": "Revised client"}, original["id"])
        self.assertEqual(revised["title"], "P-1- Revised client- Original site")
        for key in ("project_no", "site_address", "inputs", "workflow", "measurements", "result", "configuration", "source_hashes", "work_summary"):
            with self.subTest(key=key):
                self.assertEqual(revised[key], original[key])

    def test_explicit_empty_metadata_clears_fields_and_composed_title(self):
        quote = self.store.save_quote({"project_no": "P-1", "client": "Client", "site_address": "Site"})
        partly_cleared = self.store.save_quote({"client": " "}, quote["id"])
        self.assertEqual(partly_cleared["title"], "P-1- Site")
        self.assertEqual(partly_cleared["client"], "")
        cleared = self.store.save_quote({"project_no": "", "site_address": ""}, quote["id"])
        self.assertEqual(cleared["title"], "Untitled quote")
        self.assertEqual((cleared["project_no"], cleared["client"], cleared["site_address"]), ("", "", ""))

    def test_legacy_title_and_records_are_preserved_until_an_explicit_revision(self):
        quote = self.store.save_quote({"title": "Legacy manual name", "workflow": "Vermiculite spray", "inputs": {"B15": 7}})
        for field in ("client", "site_address", "project_no", "work_summary"):
            del quote[field]
        with self.store.connect() as db:
            db.execute("UPDATE quotes SET data=? WHERE id=?", (json.dumps(quote), quote["id"]))
        self.assertEqual(self.store.quote(quote["id"]), quote)
        with self.store.connect() as db:
            self.assertEqual(json.loads(db.execute("SELECT data FROM quotes WHERE id=?", (quote["id"],)).fetchone()[0]), quote)
        revised = self.store.save_quote({"measurements": "New notes"}, quote["id"])
        self.assertEqual(revised["title"], quote["title"])
        self.assertEqual(revised["result"], quote["result"])
        self.assertEqual(revised["workflow"], quote["workflow"])
        self.assertEqual(revised["work_summary"], compile_work_summary(quote["workflow"], quote["result"]))

    def test_metadata_and_summary_preview_never_persist_or_accept_supplied_summary(self):
        original = self.store.save_quote({"title": "Saved quote", "inputs": {"B15": 10}})
        preview = self.store.prepare_quote({"client": "Preview client", "inputs": {"B15": 20}}, original["id"])
        self.assertEqual(preview["title"], "Preview client")
        self.assertIn("quantity 20.00", preview["work_summary"])
        self.assertNotEqual(preview["work_summary"], original["work_summary"])
        self.assertEqual(self.store.quote(original["id"]), original)
        with self.assertRaises(ValidationError):
            self.store.save_quote({"work_summary": "Unverified work description"}, original["id"])

    def test_long_generated_title_and_invalid_metadata_are_bounded_and_atomic(self):
        quote = self.store.save_quote({"project_no": "P" * 100, "client": "C" * 200, "site_address": "S" * 400})
        self.assertEqual(len(quote["title"]), 704)
        for invalid in ({"project_no": "x" * 101}, {"client": None}, {"site_address": "bad\x00address"}):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                self.store.save_quote(invalid, quote["id"])
        self.assertEqual(self.store.quote(quote["id"]), quote)


if __name__ == "__main__":
    unittest.main()
