import unittest

from estimator.installation_step_references import resolve_installation_references


class InstallationReferenceTests(unittest.TestCase):
    def test_retains_the_tested_overlap_and_interlayer_fixing(self):
        source = ('Use the 22SFR00020 assessed two-board arrangement, friction-fit on one side and '
                  'surface-mounted on the other side with 50 mm board overlap and mechanical fastening '
                  'between layers, as shown in Figure 13 except for the tested 50 mm overlap.')
        result = resolve_installation_references(source, [])
        self.assertEqual(result, 'Use the 22SFR00020 assessed two-board arrangement, friction-fit on one '
                                  'side and surface-mounted on the other side with the tested 50 mm board '
                                  'overlap and mechanical fastening between layers.')

    def test_keeps_assessed_pipe_identifier_and_actual_fixing_length(self):
        source = ('Match the pipe configuration in FCO3426 Table 16, pipe 5. '
                  'Use 10G × 40 mm screws (table specification; common illustration shows 38 mm).')
        result = resolve_installation_references(source, [])
        self.assertIn('pipe configuration 5 in FCO3426', result)
        self.assertIn('40 mm screws', result)
        self.assertIn('illustration shows 38 mm', result)
        self.assertNotRegex(result, '(?i)table|figure|page')

    def test_expands_only_selected_firewall_and_collar_fixings(self):
        fields = [{'label': 'Barrier Construction', 'table': {
            'columns': ['Substrate', 'Fixings at Max. 200mm centres'],
            'rows': [['Hebel/AAC', 'Min. 8gx45mm Plasterboard Screws']]}},
            {'label': 'Service Size / Configuration', 'table': {
                'columns': ['PVC PIPE SIZE', 'No. of TABS', 'FRL'],
                'rows': [['150mm', '5', '-/120/120']]}}]
        original = ('Fix the angle to the Maxilite, and to the firewall as per above table. '
                    'Fix Collars in place using tabs and M6x120mm bolts (refer to table in "Application" section).')
        actual = resolve_installation_references(original, fields)
        self.assertIn('Hebel or AAC firewall, use minimum 8g × 45 mm plasterboard screws at maximum 200 mm centres', actual)
        self.assertIn('Use 5 tabs per collar', actual)
        fields[1]['table']['rows'].append(['Up to 50mm', '2', '-/120/120'])
        actual = resolve_installation_references(original, fields)
        self.assertNotIn('5 tabs', actual)
        self.assertIn('tab count specified for the selected pipe size', actual)

    def test_different_wrap_layers_keep_their_respective_tie_counts(self):
        fields = [{'label': 'Service Size / Configuration', 'table': {
            'columns': ['Servowrap Length', 'Steel Ties on Wrap (per side)'],
            'rows': [['1200mm, 450mm & 300mm', '5, 1 & 2']]}}]
        text = resolve_installation_references('Use stainless steel cable ties (see table above)', fields)
        self.assertIn('On each side, use 5 ties for 1200mm, 1 tie for 450mm, 2 ties for 300mm', text)

    def test_physical_objects_product_codes_and_measurements_survive(self):
        source = ('Place the board on a level table. Use P40-MAK wrap 400 mm long. '
                  'Use a 5.5 mm gap and a 6–8 mm bead as described on p9.')
        self.assertEqual(resolve_installation_references(source, []), source.replace(' as described on p9', ''))

    def test_future_citations_do_not_consume_adjacent_component_counts(self):
        text = ('Use the bracket listed in Table 6 and 3 anchors at 150 mm centres. '
                'See Figure 5 for the earthing connection. See page 12.')
        self.assertEqual(resolve_installation_references(text, []),
                         'Use the bracket specified for the selected system and 3 anchors at 150 mm centres. '
                         'Use the manufacturer’s installation details for the earthing connection.')
