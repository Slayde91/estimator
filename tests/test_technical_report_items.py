import unittest

from estimator.technical_public_ids import public_item
from estimator.technical_report_items import without_report_items


class ReportItemPresentationTests(unittest.TestCase):
    def test_named_products_and_measurements_survive_wrapped_item_numbers(self):
        text = 'Fix the FIREFLY collar (Item\n58) with 4 screws. Apply FIREFLY HP (Item 17 B).'
        original = {'title': 'Collar (Item 58)', 'fields': [
            {'label': 'Installation Details', 'value': text},
            {'label': 'Barrier Construction', 'value': '200 mm masonry floor, FRL 240/240/240 (Item 58).'},
            {'label': 'Report Number', 'value': 'Assessment (Item 58)', 'url': 'https://example.org/report.pdf'}]}
        result = public_item({'_technical_public_ids': {'test': 'H118'}}, 'test', original)
        fields = {field['label']: field for field in result['fields']}
        self.assertEqual(result['title'], 'Collar')
        self.assertEqual(fields['Barrier Construction']['value'], '200 mm masonry floor, FRL 240/240/240.')
        self.assertEqual(fields['Installation Details']['value'],
                         '1. Fix the FIREFLY collar with 4 screws.\n2. Apply FIREFLY HP.')
        self.assertEqual(fields['Report Number'], original['fields'][2])
        self.assertEqual(original['fields'][0]['value'], text)

    def test_item_only_requirements_and_technical_qualifications_survive(self):
        for text in ('Use Item 58 for the fixing pattern.', '(Item 58)'):
            self.assertEqual(without_report_items(text), text)
        self.assertEqual(without_report_items('150 mm concrete (Item 9 or 10).'), '150 mm concrete.')
        self.assertEqual(without_report_items('FAS200363 Table 5 item 5 (p40).'), 'FAS200363 Table 5 (p40).')
        self.assertEqual(without_report_items('FRL 90/90/90 (Item 40'), 'FRL 90/90/90')

    def test_saved_steps_with_a_dangling_item_marker(self):
        self.assertEqual(without_report_items(
            '2. Install a FIREFLY FRF150 Fire Collar (Item\n3. Secured using 6 screws.'),
            '2. Install a FIREFLY FRF150 Fire Collar.\n3. Secure the collar using 6 screws.')
        self.assertEqual(without_report_items(
            '1. Fit the strap. FIREFLY HP (item\n2. is then applied to annular gap (10–20 mm).'),
            '1. Fit the strap.\n2. Apply FIREFLY HP to the annular gap (10–20 mm).')
