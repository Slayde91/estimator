from copy import deepcopy
import unittest

from estimator.library_collar_fixings import move_collar_fixings
from estimator.technical_table_navigation import field_tables, validate_table_navigation


STRICT = {'columns': ['Internal Diameter of Collar', 'Number of Tabs on Collar'],
          'rows': [['Less than 50mm', '2 tabs'], ['Greater than 50mm', '3 tabs']]}
BRACKETS = {'columns': ['Internal Collar Diameter', 'Number of Mounting Brackets'],
            'rows': [['40mm', '3x'], ['100mm', '4x']]}
SOURCE = 'Source table: D-test.pdf, page 2. Collar diameter and fixing tabs.'
INSTALL = 'Installation Details'
SIZE = 'Service Size / Configuration'
FIX = '4. Install the remaining mounting brackets, and secure into the substrate using M6 × 50 mm masonry anchors.'


class LibraryCollarFixingsTests(unittest.TestCase):
    def test_strict_diameter_thresholds_and_mixed_service_links(self):
        other = {'columns': ['Service', 'FRL'], 'rows': [['Power cable', '-/120/120']]}
        owner = {'label': SIZE, 'value': 'Service detail: 50 mm OD pipe', 'table': STRICT, 'tables': [other],
                 'table_captions': [SOURCE, 'Other services'], 'table_row_ids': [['low', 'high'], ['selected']]}
        link = {'field': SIZE, 'table_index': 0}
        report = {'label': 'Report Number', 'value': 'FCO 3527', 'report_links': [{'url': '/original'}]}
        gallery = {'label': 'Illustration', 'value': '', 'images': [{'id': 'source', 'caption': 'Source drawing'}]}
        fields = [owner, {'label': 'Collar', 'value': '', 'table_links': [link]},
                  {'label': INSTALL, 'value': '3. Secure the ends with one mounting bracket.\n' + FIX},
                  {'label': 'FRL', 'value': '-/120/120', 'table_links': [{'field': SIZE, 'table_index': 1}]},
                  report, gallery]
        original = deepcopy(fields)
        result = move_collar_fixings(fields)
        self.assertEqual(fields, original)
        self.assertEqual(field_tables(result[0]), [other])
        self.assertEqual(result[0]['table_row_ids'], [['selected']])
        self.assertEqual(result[0]['table_captions'], ['Other services'])
        self.assertEqual(result[0]['value'], 'Service detail: 50 mm OD pipe')
        self.assertNotIn('table_links', result[1])
        self.assertEqual(result[3]['table_links'], [link])
        self.assertEqual(result[-2:], [report, gallery])
        text = result[2]['value']
        self.assertIn('one mounting bracket', text)
        self.assertIn('M6 × 50 mm masonry anchors', text)
        self.assertIn('below 50 mm and three above 50 mm', text)
        self.assertIn('no tab count at exactly 50 mm', text)
        self.assertIs(move_collar_fixings(result), result)
        validate_table_navigation(result)

    def test_older_drawing_boundaries_include_50_and_keep_distinct_counts(self):
        for low, high, words in [('2', '3', ('two', 'three')), ('5', '6', ('five', 'six'))]:
            with self.subTest(low=low):
                table = {'columns': ['Internal diameter of collar', 'Tabs on Collar'],
                         'rows': [['Up to 50mm', low], ['Greater than 50mm', high]]}
                fields = [{'label': 'Collar', 'value': 'Conditional collar-diameter fixing table.', 'table': table},
                          {'label': INSTALL, 'value': '1. Cut the collar. Space mounting tabs equally, using the first tab to join the cut ends.'}]
                result = move_collar_fixings(fields)
                self.assertEqual(field_tables(result[0]), [])
                self.assertNotIn('table', result[0]['value'])
                self.assertIn(words[0] + ' tabs in total for internal collar diameters up to and including 50 mm and ' +
                              words[1] + ' above 50 mm', result[1]['value'])
                self.assertIn('first tab to join the cut ends', result[1]['value'])
                self.assertNotIn('no tab count', result[1]['value'])

    def test_two_discrete_bracket_sizes_retain_substrate_and_wall_face_instructions(self):
        for pointer in ('Use the mounting brackets specified for the collar.',
                        'Use the mounting brackets specified for the 40 mm or 100 mm internal collar, as applicable.'):
            for hardware in ('M6 × 50 mm masonry anchors', '8g × 65 mm steel screws'):
                with self.subTest(hardware=hardware, pointer=pointer):
                    text = f'4. Secure using {hardware}. {pointer}\n5. Repeat steps 2-4 on both sides of the penetration.'
                    fields = [{'label': 'Collar', 'value': '', 'table': BRACKETS},
                              {'label': INSTALL, 'value': text}, {'label': SIZE, 'value': '50 mm PVC pipe'}]
                    result = move_collar_fixings(fields)
                    self.assertEqual(field_tables(result[0]), [])
                    self.assertIn(hardware, result[1]['value'])
                    self.assertNotIn(pointer, result[1]['value'])
                    self.assertIn('40 mm internal collar diameter, use three mounting brackets in total', result[1]['value'])
                    self.assertIn('100 mm internal collar diameter, use four mounting brackets in total', result[1]['value'])
                    self.assertIn('both sides', result[1]['value'])
                    self.assertNotIn('50 mm internal collar', result[1]['value'])

    def test_specific_copper_drawing_preserves_assessed_condition(self):
        ids = ['trafalgar-doc-09f3fee08114eaf5f2200004:p1:row1', 'trafalgar-doc-09f3fee08114eaf5f2200004:p1:row2']
        fields = [{'label': 'Collar', 'value': 'Conditional fixing table; select the applicable source condition.',
                   'table': STRICT, 'table_row_ids': [ids]}, {'label': INSTALL, 'value': FIX},
                  {'label': 'Assessment Status', 'value': 'Assessor confirmation pending.'}]
        result = move_collar_fixings(fields)
        self.assertIn('For the copper-only installation, FCO-3527 Rev G, Table 11a', result[1]['value'])
        self.assertEqual(result[-1], fields[-1])
        fields[0].pop('table_row_ids')
        fields.append({'label': SIZE, 'value': '2 x 20mm OD Copper Pipe'})
        self.assertNotIn('copper-only', move_collar_fixings(fields)[1]['value'])

    def test_existing_counts_and_boundary_conditions_survive(self):
        counts = 'Use two tabs below 50 mm collar internal diameter and three above 50 mm.'
        additional = 'Use at least three tabs where the collar is against an adjacent fire barrier.'
        fields = [{'label': 'Collar', 'value': 'At exactly 50 mm the FRL requires assessor confirmation.', 'table': STRICT},
                  {'label': INSTALL, 'value': '1. ' + counts + ' ' + additional +
                                              ' Use the tab arrangement specified for the collar diameter.'}]
        result = move_collar_fixings(fields)
        self.assertEqual(result[1]['value'].lower().count('two tabs'), 1)
        self.assertIn('no tab count at exactly 50 mm', result[1]['value'])
        self.assertIn(additional, result[1]['value'])
        self.assertNotIn('tab arrangement specified', result[1]['value'])
        self.assertEqual(result[0]['value'], fields[0]['value'])

    def test_unknown_or_cross_referenced_schedules_preserve_all_fields(self):
        base = [{'label': SIZE, 'value': 'Selected cable', 'table': STRICT}, {'label': INSTALL, 'value': FIX}]
        for case in ('changed count', 'extended caption', 'numeric reference', 'different method',
                     'two schedules', 'other incoming link', 'changed service scope', 'missing instructions'):
            with self.subTest(case=case):
                fields = deepcopy(base)
                if case == 'changed count':
                    fields[0]['table']['rows'][1][1] = '4 tabs subject to approval'
                elif case == 'extended caption':
                    fields[0]['table_captions'] = [SOURCE + ' Check the adjacent wall.']
                elif case == 'numeric reference':
                    fields[1]['value'] += ' See Service Size / Configuration table 1.'
                elif case == 'different method':
                    fields[1]['value'] = 'A project-specific alternate fixing applies.'
                elif case == 'two schedules':
                    fields[0]['tables'] = [BRACKETS]
                elif case == 'other incoming link':
                    fields.append({'label': 'FRL', 'value': 'Conditional', 'table_links': [{'field': SIZE, 'table_index': 0}]})
                elif case == 'changed service scope':
                    fields.append({'label': 'Collar', 'value': 'For this option, use three tabs for internal collar diameters below 50 mm.'})
                elif case == 'missing instructions':
                    fields.pop()
                original = deepcopy(fields)
                self.assertIs(move_collar_fixings(fields), fields)
                self.assertEqual(fields, original)
