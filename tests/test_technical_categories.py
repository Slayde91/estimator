import unittest

from estimator.technical_categories import reviewed_categories


class TechnicalCategoryTests(unittest.TestCase):
    def test_component_trades_replace_legacy_mixed_defaults(self):
        all_trades = ['Electrical & Communications', 'Mechanical', 'Plumbing & Hydraulic']
        cases = (
            (['Mixed Services', 'Copper Pipes', 'Coaxial Cables'],
             ['Electrical & Communications', 'Plumbing & Hydraulic']),
            (['Mixed Services', 'Fire Dampers', 'Air Transfer Grilles'], ['HVAC & Mechanical']),
            (['Mixed Services', 'Pair Coils', 'TPS & Fire Alarm Cables'],
             ['Electrical & Communications', 'HVAC & Mechanical', 'Plumbing & Hydraulic']),
            (['Water Valves and Tap Sets'], ['Plumbing & Hydraulic']),
        )
        for services, expected in cases:
            with self.subTest(services=services):
                self.assertEqual(reviewed_categories({}, all_trades, services), expected)
                self.assertEqual(reviewed_categories({}, expected, services), expected)

    def test_reviewed_configuration_identifies_condensate_application(self):
        fields = [{'label': 'Service Size / Configuration', 'value': 'Insulated uPVC condensate pipe'}]
        self.assertEqual(reviewed_categories({'fields': fields}, ['Plumbing & Hydraulic'], ['uPVC pipe']),
                         ['HVAC & Mechanical', 'Plumbing & Hydraulic'])

    def test_enclosure_and_blank_aperture_are_independent_categories(self):
        fields = [{'label': 'Installation Type', 'value': 'Vertical riser, three sides'}]
        old = ['Blank Seal', 'Bulkheads']
        self.assertEqual(reviewed_categories({'fields': fields}, old, ['N/A']), ['Bulkheads'])
        fields.append({'label': 'Service', 'value': 'Blank opening'})
        self.assertEqual(reviewed_categories({'fields': fields}, old, ['N/A']), old)
        self.assertEqual(reviewed_categories({}, ['Bulkheads'], ['Copper Pipes']),
                         ['Bulkheads', 'Plumbing & Hydraulic'])

    def test_authored_categories_survive_projection(self):
        item = {'authored_categories': ['HVAC & Mechanical']}
        self.assertEqual(reviewed_categories(item, ['Electrical & Communications'], ['Copper Pipes']),
                         ['Plumbing & Hydraulic', 'HVAC & Mechanical'])
