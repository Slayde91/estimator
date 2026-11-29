import unittest
from copy import deepcopy

from estimator.library_entry_tables import compact_entry_tables
from estimator.technical_table_navigation import validate_table_navigation


class LibraryEntryTablesTests(unittest.TestCase):
    def test_single_numbered_approved_wall_repeats_construction_only(self):
        barrier = '75mm AAC (Hebel/Walsc)'
        def project(rows, columns=('*', 'Approved wall systems'), caption=''):
            field = {'label': 'Barrier Construction', 'value': barrier,
                     'table': {'columns': list(columns), 'rows': rows}, 'table_captions': [caption]}
            return compact_entry_tables([field])[0]
        self.assertNotIn('table', project([['1', barrier]]))
        self.assertIn('table', project([['1', barrier], ['2', 'Concrete wall']]))
        self.assertIn('table', project([['1a (excludes joints)', barrier]]))
        self.assertIn('table', project([['1', barrier, 'At least 75mm']],
                                       ('*', 'Approved wall systems', 'Installation limit')))
        self.assertIn('table', project([['1', barrier + ' with perimeter angle']]))
        self.assertIn('table', project([['1', barrier]], caption='Only approved with additional perimeter anchors.'))

    def test_only_matching_field_values_make_a_selected_row_redundant(self):
        fields = [{'label': 'Barrier Construction', 'value': 'Masonry wall', 'table':
                   {'columns': ['Barrier Construction', 'FRL'], 'rows': [['Masonry wall', '-/90/90']]}},
                  {'label': 'FRL', 'value': '-/90/90'}]
        self.assertNotIn('table', compact_entry_tables(fields)[0])
        fields[1]['value'] = '-/60/60'
        self.assertIs(compact_entry_tables(fields), fields)

    def test_board_fixing_schedule_goes_with_board_placement_and_preserves_collar_step(self):
        barrier = 'Barrier Construction'
        fixing = {'columns': ['Substrate to Substrate', 'Fixings & Centres'],
                  'rows': [['RyanBATT 502 to Plasterboard',
                            'Min. 6g x 75mm Plasterboard screws with washers at Max. 165mm centres']]}
        rating = {'columns': ['Wall', 'FRL'], 'rows': [['Double layer FR plasterboard', '-/120/120']]}
        install = ('1. Coat the edges.\n2. Install 2x layers of 50mm thick Ryan batt into the oversized opening.\n'
                   '3. Fix collars in place using tabs and 3x M6x120mm bolts.')
        fields = [{'label': barrier, 'value': 'Double layer FR Plasterboard 2x13mm', 'table': fixing,
                   'tables': [rating], 'table_row_ids': [['fix'], ['wall']]},
                  {'label': 'Installation Details', 'value': install, 'table_links': [{'field': barrier, 'table_index': 0}]},
                  {'label': 'FRL', 'value': '-/120/120', 'table_links': [{'field': barrier, 'table_index': 1}]}]
        original = deepcopy(fields)
        shown = compact_entry_tables(fields)
        self.assertEqual(shown[0]['table'], rating)
        self.assertEqual(shown[0]['table_row_ids'], [['wall']])
        self.assertEqual(shown[2]['table_links'], [{'field': barrier, 'table_index': 0}])
        step = 'RyanBATT 502 to Plasterboard — minimum 6g × 75 mm Plasterboard screws with washers at maximum 165 mm centres.'
        self.assertEqual(shown[1], {'label': 'Installation Details', 'value': install.replace('opening.', 'opening. ' + step)})
        self.assertEqual(fields, original)
        self.assertIs(compact_entry_tables(shown), shown)
        validate_table_navigation(shown)

    def test_keep_fixing_limits_conditions_and_source_qualification_together(self):
        caution = 'The printed pig-tail fixing interval differs from the corresponding value on other diagrams. Retain the printed value pending supplier confirmation.'
        fields = [{'label': 'Barrier Construction', 'value': 'Korok 51mm',
                   'table': {'columns': ['Substrate to Substate', 'Fixings & Centres'],
                             'rows': [['Board to panel', '6g x 75mm screws'], ['Board to board (KOROK only)',
                                       '100mm pig tail screws at Max. 20mm centres (200mm from top and bottom only)']]},
                   'table_captions': ['Complete source fixing alternatives by substrate; fixing rows do not establish '
                                      'approved wall or floor types. Source: D-123.pdf, page 1. Substrate fixing alternatives. ' + caution]}]
        shown = compact_entry_tables(fields)
        self.assertNotIn('table', shown[0])
        step = shown[1]['value']
        self.assertIn('Board to panel — 6g × 75 mm screws.', step)
        self.assertIn('The drawing lists Board to board (KOROK only) — 100 mm pigtail screws at maximum 20 mm centres '
                      '(200 mm from top and bottom only).', step)
        self.assertIn(caution, step)
        fields[0]['table_captions'] = ['A qualification with additional installation conditions.']
        self.assertIs(compact_entry_tables(fields), fields)

    def test_friction_fit_does_not_inherit_the_surface_mount_screws(self):
        fields = [{'label': 'Barrier Construction', 'value': 'Double layer FR Plasterboard 2x13mm',
                   'table': {'columns': ['Substrate to Substrate', 'Fixings & Centres'],
                             'rows': [['RyanBATT 502 to Plasterboard', 'Min. 6gx75mm Plasterboard screws with washers of Max.165mm centres']]},
                   'table_captions': ['Complete source fixing alternatives by substrate; fixing rows do not establish '
                                      'approved wall or floor types. Source: D-5ed1f0734a10eda0.pdf, page 1. Substrate fixing alternatives.']},
                  {'label': 'Service', 'value': 'Blank Opening'}, {'label': 'Report Number', 'value': 'FAS 200363\nFAS 210123'},
                  {'label': 'Installation Details', 'value': '1. Friction-fit one 50 mm FyreBATT layer flush with each wall face.'}]
        shown = compact_entry_tables(fields)
        self.assertNotIn('table', shown[0])
        self.assertEqual(shown[3], fields[3])

    def test_restored_qualification_references_the_original_drawing_after_table_removal(self):
        service = 'Service Size / Configuration'
        barrier = 'Barrier Construction'
        fields = [
            {'label': barrier, 'value': 'CLT Floor 130mm',
             'table': {'columns': ['Floor scope', 'FRL'], 'rows': [['CLT Floors', '-/60/60']]}},
            {'label': service, 'value': '', 'table_captions': ['Source table: Drawing.pdf, page 2.'],
             'table': {'columns': ['Barrier', 'FRL'], 'rows': [['150mm concrete slab', '-/120/120']]}},
            {'label': 'FRL', 'value': '-/120/120 — observed concrete-slab service ratings '
             '(Service Size / Configuration table 1; applicability to the CLT entry is not established).\n\n'
             '-/60/60 — matched source barrier row (Barrier Construction table 1; Floor scope: CLT Floors).',
             'table_links': [{'field': service, 'table_index': 0}, {'field': barrier, 'table_index': 0}]},
        ]
        original = deepcopy(fields)
        shown = compact_entry_tables(fields, sources=[{'filename': 'T012345 - page 2.jpg', 'page': 2}])
        self.assertNotIn('table', shown[1])
        self.assertEqual(shown[2]['value'], fields[2]['value'].replace(service + ' table 1', 'drawing T012345, page 2'))
        self.assertEqual(shown[2]['table_links'], [{'field': barrier, 'table_index': 0}])
        self.assertEqual(fields, original)
        validate_table_navigation(shown)
        fallback = compact_entry_tables(fields)
        self.assertIn('Drawing.pdf, page 2', fallback[2]['value'])

    def test_concrete_service_schedule_cannot_document_clt(self):
        service = 'Service Size / Configuration'
        fields = [
            {'label': 'Barrier Construction', 'value': 'CLT Floor 130mm',
             'table': {'columns': ['Floor scope', 'FRL'], 'rows': [['CLT Floors', '-/60/60']]}},
            {'label': service, 'value': '',
             'table': {'columns': ['Barrier', 'Wrap'], 'rows': [['150mm concrete slab', '300mm']]}},
            {'label': 'Installation Details', 'value': '1. Fit the board.\n2. See Service Size / Configuration table 1.\n3. Seal the edges.',
             'table_links': [{'field': service, 'table_index': 0}]},
        ]
        original = deepcopy(fields)
        result = compact_entry_tables(fields)
        self.assertEqual(result[0], fields[0])
        self.assertNotIn('table', result[1])
        self.assertEqual(result[2], {'label': 'Installation Details', 'value': '1. Fit the board.\n2. Seal the edges.'})
        self.assertEqual(fields, original)
        fields[1]['table']['rows'].append(['CLT floor', '300mm'])
        self.assertIs(compact_entry_tables(fields), fields)

    def test_concrete_review_scope_identifies_exact_table(self):
        service = 'Service Size / Configuration'
        fields = [
            {'label': 'Barrier Construction', 'value': 'Steel Deck floor slabs'},
            {'label': service, 'value': '', 'table_captions': ['Source table: original.pdf, page 2.'],
             'table': {'columns': ['Service Type', 'Service Detail', 'TWrap Length', 'FRL'],
                       'rows': [['Pipes', 'Steel NB50', '300mm', '-/120/120']]}},
        ]
        self.assertIs(compact_entry_tables(fields), fields)
        evidence = fields + [{'label': 'Source Issues', 'value': 'The source identifies a concrete floor slab '
                               'without establishing the steel-deck construction assigned by the selector.'}]
        self.assertNotIn('table', compact_entry_tables(fields, evidence_fields=evidence)[1])
        fields[1]['table_captions'] = ['Selector summary; not a verified diagram configuration table.']
        self.assertIs(compact_entry_tables(fields, evidence_fields=evidence), fields)

    def test_adjacent_firewall_fixings_are_present_in_the_correct_step(self):
        fields = [
            {'label': 'Barrier Construction', 'value': 'FR Plasterboard 3x16mm',
             'table': {'columns': ['Substrate', 'Fixings at Max. 200mm centres'],
                       'rows': [['Hebel/AAC', 'Min. 8gx45mm Plasterboard Screws']]}},
            {'label': 'Installation Details', 'value': '4. Fix the steel angle. For a Hebel or AAC firewall, '
             'use minimum 8g × 45 mm plasterboard screws at maximum 200 mm centres',
             'table_links': [{'field': 'Barrier Construction', 'table_index': 0}]},
        ]
        original = deepcopy(fields)
        result = compact_entry_tables(fields)
        self.assertEqual(result, [{'label': f['label'], 'value': f['value']} for f in fields])
        self.assertEqual(fields, original)
        for term in ('steel angle', 'Hebel or AAC', '45 mm', '200 mm'):
            other = deepcopy(fields)
            other[1]['value'] = other[1]['value'].replace(term, 'different')
            self.assertIs(compact_entry_tables(other), other)

    def test_selected_wrap_sizes_keep_non_matching_layers_and_other_tables(self):
        label = 'Service Size / Configuration'
        other = {'columns': ['Collar size', 'Tabs'], 'rows': [['30mm', '2'], ['40mm', '3']]}
        fields = [
            {'label': label, 'value': 'Up to NB300 stainless-steel pipe',
             'table': {'columns': ['Pipe Size', '1st Layer Twrap Length', '2nd Layer TWrap Length'],
                       'rows': [['Up to NB300', '1700mm', '600mm']]},
             'tables': [other], 'table_captions': ['Pipe lengths', 'Collar tabs'], 'table_row_ids': [['P'], ['A', 'B']]},
            {'label': 'Service Wrap', 'value': '1700mm first layer; 600mm second layer',
             'table_links': [{'field': label, 'table_index': 0}]},
            {'label': 'Collar', 'value': '', 'table_links': [{'field': label, 'table_index': 1}]},
        ]
        result = compact_entry_tables(fields)
        self.assertEqual(result[0]['table'], other)
        self.assertEqual(result[0]['table_captions'], ['Collar tabs'])
        self.assertEqual(result[0]['table_row_ids'], [['A', 'B']])
        self.assertEqual(result[2]['table_links'], [{'field': label, 'table_index': 0}])
        self.assertNotIn('table_links', result[1])
        validate_table_navigation(result)
        self.assertIs(compact_entry_tables(result), result)
        wrong = deepcopy(fields)
        wrong[1]['value'] = '600mm first layer; 1700mm second layer'
        self.assertIs(compact_entry_tables(wrong), wrong)
        fields[1]['value'] += '. See Service Size / Configuration table 1.'
        self.assertIs(compact_entry_tables(fields), fields)

    def test_thickness_in_rating_column_is_a_condition(self):
        fields = [
            {'label': 'Service Size / Configuration', 'value': '32mm copper pipe; 20–38mm thick Armaflex',
             'table': {'columns': ['Service Detail', 'FRL - Min. 116mm walls'],
                       'rows': [['20–38mm thick Armaflex', '-/60/60']]}},
            {'label': 'Barrier Construction', 'value': 'Masonry wall, minimum 116mm'},
            {'label': 'FRL', 'value': '-/60/60'},
        ]
        self.assertNotIn('table', compact_entry_tables(fields)[0])
        fields[1]['value'] = 'Masonry wall, minimum 90mm'
        self.assertIs(compact_entry_tables(fields), fields)

    def test_construction_conditions_and_all_protection_steps_must_match(self):
        fields = [
            {'label': 'Barrier Construction', 'value': '150mm concrete walls',
             'table': {'columns': ['Reviewed wall construction', 'Local protection'],
                       'rows': [['150mm concrete/masonry walls', 'Wrap the pipe. Secure the wrap.']]}},
            {'label': 'Installation Details', 'value': '1. Install the pipe.\n2. Wrap the pipe.\n3. Secure the wrap.'},
        ]
        self.assertNotIn('table', compact_entry_tables(fields)[0])
        fields[1]['value'] = '1. Do not wrap the pipe.\n2. Secure the wrap.'
        self.assertIs(compact_entry_tables(fields), fields)
        fields[0]['table']['rows'][0][0] = '180mm concrete/masonry walls'
        fields[1]['value'] = '1. Wrap the pipe.\n2. Secure the wrap.'
        self.assertIs(compact_entry_tables(fields), fields)
