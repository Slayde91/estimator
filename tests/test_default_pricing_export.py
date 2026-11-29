from io import BytesIO
import unittest

from openpyxl import load_workbook

from estimator.active_pricing import DEFAULT_PRICING_WORKBOOK, default_pricing_configuration
from estimator.document_theme import document_theme
from estimator.pricing_workbook import (COMBINED_SHEET, PRICING_METADATA_SHEET,
                                        export_pricing_workbook, import_pricing_workbook)


class DefaultPricingExportTests(unittest.TestCase):
    def test_default_download_is_the_supplied_file(self):
        config = default_pricing_configuration()
        self.assertEqual(export_pricing_workbook(config), DEFAULT_PRICING_WORKBOOK.read_bytes())

    def test_draft_prices_round_trip_in_supplied_layout(self):
        config = default_pricing_configuration()
        config["inventory"]["204"] = {"supplier_price": 200.0, "markup": 0.25}
        with document_theme('ocean'):
            payload = export_pricing_workbook(config)
        source = load_workbook(DEFAULT_PRICING_WORKBOOK)
        exported = load_workbook(BytesIO(payload))
        try:
            self.assertEqual(exported.sheetnames, source.sheetnames)
            sheet = exported[COMBINED_SHEET]
            template = source[COMBINED_SHEET]
            for title in (COMBINED_SHEET, 'Instructions'):
                self.assertEqual(exported[title]['A1'].fill.fgColor.rgb[-6:], '155E75')
            self.assertEqual(next(sheet.values), next(template.values))
            self.assertEqual(sheet.sheet_view.zoomScale, template.sheet_view.zoomScale)
            self.assertEqual(sheet.freeze_panes, template.freeze_panes)
            self.assertEqual(list(exported["Instructions"].values), list(source["Instructions"].values))
            self.assertEqual(exported[PRICING_METADATA_SHEET].sheet_state, "veryHidden")
        finally:
            source.close()
            exported.close()
        result = import_pricing_workbook(payload, "edited.xlsx", config, active_library=True)
        catalog = result["configuration"]["catalog"]
        product = next(item for item in catalog["inventory"] if item["id"] == "204")
        self.assertEqual(product["sales_price"], 250.0)
        self.assertEqual(result["summary"]["inventory"]["updated"], 0)
