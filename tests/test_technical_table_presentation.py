from copy import deepcopy
import unittest

from estimator.technical_table_navigation import field_tables, validate_table_navigation
from estimator.technical_table_presentation import compact_barrier_rows, present_redundant_tables


def single_row(construction, rating):
    return [
        {'label': 'Barrier Construction', 'value': construction,
         'table': {'columns': ['Barrier Construction', 'FRL'], 'rows': [[construction, rating]]},
         'table_row_ids': [['option-1']]},
        {'label': 'FRL', 'value': rating,
         'table_links': [{'field': 'Barrier Construction', 'table_index': 0}]},
    ]


class TechnicalTablePresentationTests(unittest.TestCase):
    def test_selected_firefly_barrier_keeps_source_qualification_as_text(self):
        construction = 'Min. 150 mm thick K-Roc panel wall. Capable of min. FRL of -/90/90'
        fields = single_row(construction, '-/90/90')
        owner = fields[0]
        owner['table']['columns'].append('Source qualification')
        owner['table']['rows'][0].append('-/90/90 (NOTE: The actual FRL is -/180/90)')
        compact_barrier_rows(fields)
        self.assertEqual(field_tables(owner), [])
        self.assertIn('The actual FRL is -/180/90', owner['value'])
        self.assertEqual(fields[1], {'label': 'FRL', 'value': '-/90/90'})
        validate_table_navigation(fields)

    def test_fire_direction_survives_without_a_duplicate_barrier_table(self):
        construction = 'Table 7 ID 1. Separating element must achieve 120/120/120 for the stated fire direction.'
        fields = single_row(construction, '-/120/120')
        fields[0]['table'] = {'columns': ['Construction ID', 'Barrier Construction', 'Separating element rating',
                                         'Permitted fire direction', 'FRL'],
                              'rows': [['1', construction, '120/120/120', 'Fire from above only', '-/120/120']]}
        mismatch = deepcopy(fields)
        mismatch[0]['table']['rows'][0][2] = '180/180/180'
        compact_barrier_rows(mismatch)
        self.assertTrue(field_tables(mismatch[0]))
        compact_barrier_rows(fields)
        self.assertEqual(fields[0], {'label': 'Barrier Construction', 'value': construction + ' Fire from above only.'})
        validate_table_navigation(fields)

    def test_compacting_a_wall_rating_preserves_adjacent_fixings_and_links(self):
        fields = single_row('Concrete wall', '-/120/120')
        barrier, rating = fields
        barrier['table']['columns'][0] = 'Type of Wall'
        fixing = {'columns': ['Substrate to Substrate', 'Fixings & Centres'],
                  'rows': [['Board to concrete', 'M6 × 50 mm masonry anchors at 200 mm centres']]}
        barrier['tables'] = [fixing]
        barrier['table_row_ids'].append(['fasteners'])
        barrier['table_captions'] = [
            'Selected reviewed substrate configuration; the stated rating and limits apply to this row and its '
            'installation conditions. Source: example.pdf, pages 1, 2. Source substrate and rating alternatives. '
            'Speedpanel appears in the fixing alternatives but has no row in this wall-rating table.',
            'Fixing requirements for selected construction.']
        fields.append({'label': 'Installation Details', 'value': 'Fit the fixings.',
                       'table_links': [{'field': 'Barrier Construction', 'table_index': 1}]})
        compact_barrier_rows(fields)
        self.assertEqual(field_tables(barrier), [fixing])
        self.assertEqual(barrier['table_row_ids'], [['fasteners']])
        self.assertIn('Speedpanel is listed for fixing details only', barrier['value'])
        self.assertNotIn('table_links', rating)
        self.assertEqual(fields[-1]['table_links'], [{'field': 'Barrier Construction', 'table_index': 0}])
        validate_table_navigation(fields)

    def test_selected_ceiling_promotes_risf_and_keeps_adjacent_wall_fixing_table(self):
        ceiling = {'columns': ['Substrate', 'FRL'], 'rows': [['FR Plasterboard 3x16mm', '-/120/120 + 60 RISF']]}
        fixing = {'columns': ['Substrate', 'Fixings at Max. 200mm centres'],
                  'rows': [['Hebel/AAC', 'Min. 8gx45mm Plasterboard Screws']]}
        fields = [
            {'label': 'Barrier Construction', 'value': 'FR Plasterboard 3 × 16 mm',
             'table': ceiling, 'tables': [fixing], 'table_row_ids': [['ceiling'], ['fixings']],
             'table_captions': [
                 'Selected reviewed substrate configuration; the stated rating and limits apply to this row and '
                 'its installation conditions. Source: drawing.pdf, page 1. Source substrate and rating alternatives.',
                 'Steel angle to firewall fixings.']},
            {'label': 'FRL', 'value': '-/120/120',
             'table_links': [{'field': 'Barrier Construction', 'table_index': 0}]},
            {'label': 'Installation Details', 'value': 'Fix the angle to the firewall as per above table.',
             'table_links': [{'field': 'Barrier Construction', 'table_index': 1}]},
        ]
        for change in ('other construction', 'related source', 'conflicting rating'):
            with self.subTest(change=change):
                alternate = deepcopy(fields)
                if change == 'other construction':
                    alternate[0]['table']['rows'][0][0] = 'Corex 2x25mm'
                elif change == 'related source':
                    alternate[0]['table_captions'][0] = 'Related table; selected system applicability unresolved.'
                else:
                    alternate[0]['tables'].append({'columns': ['Substrate', 'FRL'],
                                                   'rows': [['FR Plasterboard 3x16mm', '-/120/120 + 90 RISF']]})
                    alternate[0]['table_captions'].append('Conflicting report evidence.')
                    alternate[0]['table_row_ids'].append(['other-ceiling'])
                original = deepcopy(alternate)
                present_redundant_tables(alternate)
                self.assertEqual(alternate, original)
        present_redundant_tables(fields)
        self.assertEqual(fields[0]['table'], fixing)
        self.assertEqual(fields[0]['table_captions'], ['Steel angle to firewall fixings.'])
        self.assertEqual(fields[0]['table_row_ids'], [['fixings']])
        self.assertEqual(fields[1], {'label': 'FRL', 'value': '-/120/120 + 60 RISF'})
        self.assertEqual(fields[2]['table_links'], [{'field': 'Barrier Construction', 'table_index': 0}])
        validate_table_navigation(fields)

    def test_service_size_table_disappears_when_size_and_wrap_are_exact_repeats(self):
        fields = [
            {'label': 'Service Size / Configuration', 'value': 'Service size / condition: up to 100mm; Wrap requirement: 600mm',
             'table': {'columns': ['Configuration', 'Service size / condition', 'Wrap requirement'],
                       'rows': [['Wrap configuration 2', 'up to 100 mm', '600 mm']]},
             'table_captions': ['Selector summary; not a verified diagram configuration table.']},
            {'label': 'Service Wrap', 'value': '600mm',
             'table_links': [{'field': 'Service Size / Configuration', 'table_index': 0}]},
        ]
        distinct = deepcopy(fields)
        distinct[1]['value'] = '600mm topside only'
        original = deepcopy(distinct)
        present_redundant_tables(distinct)
        self.assertEqual(distinct, original)
        present_redundant_tables(fields)
        self.assertEqual(fields, [
            {'label': 'Service Size / Configuration', 'value': 'Service size / condition: up to 100mm'},
            {'label': 'Service Wrap', 'value': '600mm'},
        ])

    def test_service_and_barrier_text_removes_only_duplicated_clauses(self):
        fields = [
            {'label': 'Barrier Construction', 'value': '64 mm Speedpanel wall; established FRL -/90/90'},
            {'label': 'FRL', 'value': '-/90/90'},
            {'label': 'Service Size / Configuration',
             'value': 'Service Type: Plastic Pipes; Service Detail: PEX or PEX-AL-PEX Pipes up to 32mm; TWrap Length: 450mm'},
            {'label': 'Service Wrap', 'value': 'TWrap Length: 450 mm'},
        ]
        present_redundant_tables(fields)
        self.assertEqual(fields[0]['value'], '64 mm Speedpanel wall')
        self.assertEqual(fields[2]['value'], 'PEX or PEX-AL-PEX Pipes up to 32mm')
        self.assertEqual(fields[3]['value'], 'TWrap Length: 450 mm')

    def test_floor_examples_keep_construction_rating_and_penetration_rating_separate(self):
        for thickness, material, construction_rating, locator, service_rating in (
                (120, 'concrete, masonry or AAC', '120/120/120', 13, '-/120/120'),
                (200, 'Concrete, Masonry or Hebel', '240/240/240', 58, '-/240/240'),
                (120, 'concrete, masonry or AAC', '90/90/90', 34, '-/90/90')):
            construction = (f'Min. {thickness} mm thick {material} floor.\n'
                            f'Capable of min. FRL of {construction_rating} (Item {locator})')
            fields = single_row(construction, service_rating)
            fields[0]['table']['rows'][0][0] = construction.replace('/', '\n/').replace('masonry or', 'masonry\nor')
            present_redundant_tables(fields)
            self.assertEqual(fields, [{'label': 'Barrier Construction', 'value': construction},
                                      {'label': 'FRL', 'value': service_rating}])
            present_redundant_tables(fields)
            validate_table_navigation(fields)

    def test_selected_service_summary_uses_same_cleanup_for_table_and_scalar_values(self):
        selected = {
            'Barrier Construction': '64 mm Speedpanel wall; established FRL -/90/90',
            'Service': 'PEX / PEX-AL-PEX pipes',
            'Service Size / Configuration': 'Service Type: Plastic Pipes; Service Detail: '
                                           'PEX or PEX-AL-PEX Pipes up to 32mm; TWrap Length: 450mm',
            'Service Wrap': 'TWrap Length: 450mm',
            'FRL': '-/90/90',
        }
        fields = [{'label': label, 'value': value} for label, value in selected.items()]
        owner = fields[2]
        owner['table'] = {'columns': list(selected), 'rows': [list(selected.values())]}
        owner['table_captions'] = ['Reviewed source configuration']
        for column, cell in ((0, '75 mm Speedpanel wall'), (2, 'PEX up to 25mm'),
                             (3, '450mm topside only'), (4, '-/90/60')):
            with self.subTest(column=column):
                distinct = deepcopy(fields)
                distinct[2]['table']['rows'][0][column] = cell
                before = deepcopy(distinct[2]['table'])
                present_redundant_tables(distinct)
                self.assertEqual(distinct[2]['table'], before)
        present_redundant_tables(fields)
        self.assertEqual(owner, {'label': 'Service Size / Configuration',
                                 'value': 'PEX or PEX-AL-PEX Pipes up to 32mm'})
        validate_table_navigation(fields)

    def test_complete_selected_service_row_matches_every_field_including_id(self):
        owner = {'label': 'Service Size / Configuration', 'value': '100 mm',
                 'table': {'columns': ['ID', 'Barrier Construction', 'Service Size / Configuration', 'FRL'],
                           'rows': [['A-2', 'Concrete slab ≥ 175 mm', '100 mm', '-/120/90']]},
                 'table_captions': ['Reviewed source configuration']}
        fields = [owner, {'label': 'Barrier Construction', 'value': 'Concrete slab ≥ 175 mm'},
                  {'label': 'FRL', 'value': '-/120/90'}, {'label': 'ID', 'value': 'A-2'}]
        wrong_id = deepcopy(fields)
        wrong_id[-1]['value'] = 'A-3'
        before = deepcopy(wrong_id)
        present_redundant_tables(wrong_id)
        self.assertEqual(wrong_id, before)
        present_redundant_tables(fields)
        self.assertEqual(owner, {'label': 'Service Size / Configuration', 'value': '100 mm'})

    def test_keep_distinct_values_mappings_source_captions_and_external_links(self):
        for difference in ('alternative', 'rating', 'item', 'condition', 'unknown column', 'caption',
                           'additional table', 'unrelated link', 'ambiguous scalar', 'prose pointer',
                           'concealed scalar'):
            with self.subTest(difference=difference):
                fields = single_row('120 mm concrete floor (Item 13)', '-/120/120')
                owner, rating = fields
                if difference == 'alternative':
                    owner['table']['rows'].append(['200 mm concrete floor', '-/240/240'])
                    owner['table_row_ids'][0].append('option-2')
                elif difference == 'rating':
                    rating['value'] = '-/90/90'
                elif difference == 'item':
                    owner['value'] = owner['value'].replace('13', '34')
                elif difference == 'condition':
                    owner['table']['rows'][0][1] += ' from below only'
                elif difference == 'unknown column':
                    owner['table']['columns'][1] = 'Unwrapped FRL'
                elif difference == 'caption':
                    owner['table_captions'] = ['Related system only. Applicability unresolved.']
                elif difference == 'additional table':
                    owner['tables'] = [deepcopy(owner['table'])]
                    owner['table_row_ids'].append(['option-2'])
                    rating['table_links'][0]['table_index'] = 1
                elif difference == 'unrelated link':
                    fields.append({'label': 'Service Wrap', 'value': 'See configuration',
                                   'table_links': deepcopy(rating['table_links'])})
                elif difference == 'ambiguous scalar':
                    fields.append({'label': 'FRL', 'value': '-/90/90'})
                elif difference == 'prose pointer':
                    fields.append({'label': 'Installation Details', 'value': 'See Barrier Construction table 1.'})
                elif difference == 'concealed scalar':
                    owner['table']['columns'].append('Reference Review')
                    owner['table']['rows'][0].append('Additional condition')
                    fields.append({'label': 'Reference Review', 'value': 'Additional condition'})
                before = deepcopy(fields)
                present_redundant_tables(fields)
                self.assertEqual(fields, before)

    def test_blank_seal_promotes_row_details_without_losing_size_or_rating_qualifications(self):
        fields = [
            {'label': 'Barrier Construction', 'value': '',
             'table': {'columns': ['Max Aperture Size', 'Separating Element', 'FRL'],
                       'rows': [['600 mm × 1200 mm', 'Min. 51 mm Speedpanel wall', '-/60/60']]}},
            {'label': 'Blank Seal FRL', 'value': '-/60/60'},
            {'label': 'Max. Opening Size', 'value': '600 mm x 1200 mm'}]
        row = fields[0]['table']['rows'][0]
        row[0] += ' or equivalent area'
        row[2] += ' Supporting self-weight of barrier only'
        present_redundant_tables(fields)
        self.assertEqual(fields, [
            {'label': 'Barrier Construction', 'value': 'Min. 51 mm Speedpanel wall (-/60/60 Supporting self-weight of barrier only)'},
            {'label': 'Blank Seal FRL', 'value': '-/60/60'},
            {'label': 'Max. Opening Size', 'value': '600 mm × 1200 mm or equivalent area'}])

    def test_unrelated_opening_or_rating_keeps_original_blank_seal_table(self):
        for aperture, rating in [('600 mm × 1200.5 mm', '-/60/60'), ('600 mm × 1200 mm', '-/60/90'),
                                 ('600 mm × 1200 mm', '-/60/60 or -/120/120')]:
            fields = [
                {'label': 'Barrier Construction', 'value': '',
                 'table': {'columns': ['Max Aperture Size', 'Separating Element', 'FRL'],
                           'rows': [[aperture, 'Concrete', rating]]}},
                {'label': 'Blank Seal FRL', 'value': '-/60/60'},
                {'label': 'Maximum Opening Size', 'value': '600 mm × 1200 mm'}]
            before = deepcopy(fields)
            present_redundant_tables(fields)
            self.assertEqual(fields, before)

    def test_promat_fixings_must_match_a_complete_paragraph(self):
        cell = 'Fixings: steel anchor 6 x 25mm'
        fields = [
            {'label': 'Service Size / Configuration', 'value': '40 mm',
             'table': {'columns': ['Service Size / Configuration', 'Installation Details', 'Local Protection'],
                       'rows': [['40 mm', cell, '']]}},
            {'label': 'Local Protection', 'value': ''},
            {'label': 'Installation Details', 'value': 'Fit the collar.\n\n' + cell + ' for floors only'}]
        before = deepcopy(fields)
        present_redundant_tables(fields)
        self.assertEqual(fields, before)
        fields[2]['value'] = 'Fit the collar.\n\n' + cell
        present_redundant_tables(fields)
        self.assertEqual(fields[0], {'label': 'Service Size / Configuration', 'value': '40 mm'})
        self.assertEqual(fields[2]['value'], 'Fit the collar.\n\n' + cell)

    def test_selected_aircon_insulation_row_must_match_its_complete_paragraph_and_each_field(self):
        insulation = 'Existing insulation: Armaflex (AF, SH, HT), K-Flex H'
        owner = {'label': 'Service Size / Configuration', 'value': 'Aircon bundle\n\n' + insulation,
                 'table': {'columns': ['ID', 'Service Size / Configuration', 'FRL', 'Maximum Opening Size'],
                           'rows': [['S3', insulation, '-/90/90', 'ø 121mm']]}, 'table_row_ids': [['S3']]}
        fields = [owner, {'label': 'ID', 'value': 'S3'}, {'label': 'FRL', 'value': '-/90/90'},
                  {'label': 'Maximum Opening Size', 'value': 'ø 121mm',
                   'table_links': [{'field': 'Service Size / Configuration', 'table_index': 0}]}]
        for i, value in enumerate(('S2', insulation + ' only', '-/90/60', 'ø 114mm')):
            different = deepcopy(fields)
            different[0]['table']['rows'][0][i] = value
            before = deepcopy(different)
            present_redundant_tables(different)
            self.assertEqual(different, before)
        present_redundant_tables(fields)
        self.assertNotIn('table', owner)
        self.assertEqual(owner['value'], 'Aircon bundle\n\n' + insulation)
        self.assertNotIn('table_links', fields[-1])

    def test_repeat_service_row_remaps_an_adjacent_distinct_fixing_table(self):
        row = {'columns': ['Service Type', 'Service Detail', 'TWrap Length', 'FRL'],
               'rows': [['Fibre cables', 'Up to five cables', 'N/A', '-/120/120']]}
        fixing = {'columns': ['Collar diameter', 'Tabs'], 'rows': [['40 mm', 'Two'], ['100 mm', 'Three']]}
        owner = {'label': 'Service Size / Configuration',
                 'value': 'Service Type: Fibre cables; Service Detail: Up to five cables',
                 'table': row, 'tables': [fixing], 'table_row_ids': [['r1'], ['f1', 'f2']],
                 'table_captions': ['Source table: test.pdf, page 1. Service configurations and ratings.', 'Fix only as shown.']}
        fields = [owner, {'label': 'Service', 'value': 'Fibre cables'}, {'label': 'Service Wrap', 'value': 'N/A'},
                  {'label': 'FRL', 'value': '-/120/120'}, {'label': 'Collar', 'value': '',
                   'table_links': [{'field': 'Service Size / Configuration', 'table_index': 1}]}]
        different = deepcopy(fields)
        different[2]['value'] = 'Wrap required'
        before = deepcopy(different)
        present_redundant_tables(different)
        self.assertEqual(different, before)
        present_redundant_tables(fields)
        self.assertEqual(owner['table'], fixing)
        self.assertEqual(owner['table_captions'], ['Fix only as shown.'])
        self.assertEqual(owner['table_row_ids'], [['f1', 'f2']])
        self.assertEqual(fields[-1]['table_links'][0]['table_index'], 0)
        validate_table_navigation(fields)
