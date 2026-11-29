"""Browser-only tabs keep the original calculator sheets and input contracts."""

from copy import deepcopy
import unittest

from estimator.catalog import ValidationError
from estimator.workbook_calculators import (
    calculate_page, calculator_definition, input_field, normalize_calculator_inputs, source_model,
)
from estimator.workbook_catalog import editable_cells
from estimator.workbook_runtime import application_editable_cells
from tests.test_calculator_section_navigation import contains, digest
from tests.test_workbook_parity import read_fixture


SOURCE_PAGES = ['CALCULATOR', 'SCHEDULE', 'BAGS', 'SETTINGS']
DISPLAY_PAGES = ['START', 'CALCULATOR', 'SCHEDULE', 'BAGS', 'SETTINGS', 'FACTOR CALCS']
DISPLAY_LABELS = ['START', 'CALCULATOR', 'SCHEDULE', 'SUMMARY', 'SETTINGS', 'FACTOR CALCS']
ALIASES = {
    'A9': 'GLOBAL SETTINGS', 'A17': 'COMMON CALCULATION RULES', 'A31': 'CAFCO 300',
    'A64': 'MANDOLITE CP2', 'A96': 'FENDOLITE MII', 'A173': 'PERLIFOC HP ECO+',
    'A229': 'MONOKOTE MK-6 HY', 'A270': 'COMPLETE WORKBOOK OPERATING RULES',
}
REFERENCES = {'D42', 'D75', 'D107', 'D184', 'D240'}


class CalculatorDisplayTabsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.definitions = {identity: calculator_definition(identity)
                           for identity in ('steel_vermiculite', 'steel_board', 'ductwork')}

    def metadata(self, identity, sheet):
        return next(value for value in self.definitions[identity]['sheets'] if value['name'] == sheet)

    def test_six_display_tabs_keep_four_original_source_pages(self):
        definition = self.definitions['steel_vermiculite']
        pages = definition['display_pages']
        self.assertEqual([page['id'] for page in pages], DISPLAY_PAGES)
        self.assertEqual([page['label'] for page in pages], DISPLAY_LABELS)
        self.assertEqual([page['sheet'] for page in pages],
                         ['SETTINGS', 'CALCULATOR', 'SCHEDULE', 'BAGS', 'SETTINGS', 'SETTINGS'])
        self.assertEqual(definition['pages'], SOURCE_PAGES)
        self.assertEqual(source_model('steel_vermiculite')['pages'], SOURCE_PAGES)
        self.assertEqual([sheet['name'] for sheet in definition['sheets']], SOURCE_PAGES)
        self.assertEqual(pages[0]['section_ids'], ['A270'])
        self.assertEqual(pages[0]['section_mode'], 'content')
        self.assertFalse(pages[0]['include_common'])
        self.assertEqual(pages[4]['section_ids'], ['A9', 'A17', 'A31', 'A64', 'A96', 'A173', 'A229', 'A559', 'A571'])
        self.assertTrue(pages[4]['include_common'])
        self.assertEqual(pages[5]['section_ids'], ['A341', 'A356', 'A370'])
        self.assertFalse(pages[5]['include_common'])
        for identity in ('steel_board', 'ductwork'):
            original = self.definitions[identity]
            self.assertEqual(original['display_pages'], [
                {'id': sheet, 'label': sheet, 'sheet': sheet} for sheet in original['pages']])

    def test_settings_sections_and_all_inputs_belong_to_one_display_tab(self):
        metadata = self.metadata('steel_vermiculite', 'SETTINGS')
        sections = {section['id']: section for section in metadata['settings_sections']}
        pages = [page for page in self.definitions['steel_vermiculite']['display_pages']
                 if page['sheet'] == 'SETTINGS']
        assigned = [section for page in pages for section in page['section_ids']]
        self.assertEqual(len(assigned), 13)
        self.assertEqual(set(assigned), set(sections))
        self.assertEqual(len(set(assigned)), len(assigned))
        source = next(sheet for sheet in source_model('steel_vermiculite')['sheets'] if sheet['name'] == 'SETTINGS')
        counts = {'START': 0, 'SETTINGS': 0, 'FACTOR CALCS': 0}
        readonly = []
        for address in editable_cells('steel_vermiculite', 'SETTINGS'):
            owners = [page['id'] for page in pages if any(
                contains(reference, address) for section_id in page['section_ids']
                for reference in sections[section_id]['ranges'])]
            self.assertEqual(len(owners), 1, address)
            if input_field('steel_vermiculite', source, address).get('read_only'):
                readonly.append(address)
                self.assertEqual(owners, ['SETTINGS'])
            else:
                counts[owners[0]] += 1
        self.assertEqual(counts, {'START': 0, 'SETTINGS': 25, 'FACTOR CALCS': 9})
        self.assertEqual(set(readonly), REFERENCES)
        self.assertTrue({'D561', 'D562', 'D563', 'D564'}.issubset(
            application_editable_cells('steel_vermiculite', 'SETTINGS')))
        for virtual in ('START', 'FACTOR CALCS'):
            with self.assertRaises(ValidationError):
                normalize_calculator_inputs('steel_vermiculite', {virtual: {'D346': 2}})
            with self.assertRaises(ValidationError):
                calculate_page('steel_vermiculite', {}, virtual)
        inputs = {'SETTINGS': {'D346': 1.2345678901234567, 'D358': 'RHS', 'D372': 24.56789}}
        self.assertEqual(normalize_calculator_inputs('steel_vermiculite', inputs), inputs)

    def test_z106_settings_keep_the_same_three_column_panel_layout(self):
        merges = set(self.metadata('steel_vermiculite', 'SETTINGS')['merges'])
        self.assertIn('A559:L559', merges)
        for row in range(560, 567):
            with self.subTest(row=row):
                self.assertTrue({f'A{row}:C{row}', f'D{row}:F{row}',
                                 f'G{row}:L{row}'}.issubset(merges))
        self.assertTrue({'A567:C567', 'D567:L567',
                         'A568:C568', 'D568:L568'}.issubset(merges))

    def test_pyrocrete_settings_match_perlifoc_material_controls(self):
        metadata = self.metadata('steel_vermiculite', 'SETTINGS')
        section = next(item for item in metadata['settings_sections'] if item['id'] == 'A571')
        self.assertEqual(section['label'], 'PYROCRETE 60')
        settings = calculate_page('steel_vermiculite', {}, 'SETTINGS', 571, 8)
        cells = {c['address']: c for row in settings['rows'] for c in row['cells']}
        expected = (('Bag mass', 15), ('Direct estimating yield', 0.046875),
                    ('Estimating density', 320), ('Waste allowance', 0),
                    ('Yield used', 0.046875), ('Material status', 'ESTIMATING YIELD SET'))
        for row, (label, value) in enumerate(expected, 573):
            self.assertEqual(cells[f'A{row}']['value'], label)
            self.assertEqual(cells[f'D{row}']['value'], value)
            self.assertEqual(cells[f'D{row}']['editable'], row <= 576)
        self.assertIn('%', cells['D576']['number_format'])
        with self.assertRaises(ValidationError):
            normalize_calculator_inputs('steel_vermiculite', {'SETTINGS': {'D577': 1}})

    def test_display_page_metadata_is_detached_and_source_identity_is_unchanged(self):
        for identity in self.definitions:
            with self.subTest(identity=identity):
                model = source_model(identity)
                before = digest(model)
                definition = calculator_definition(identity)
                original = deepcopy(definition['display_pages'])
                definition['display_pages'][0]['label'] = 'Caller title'
                definition['display_pages'][0].setdefault('section_ids', []).append('Caller section')
                definition['display_pages'].append({'id': 'Caller tab', 'sheet': 'Caller sheet'})
                self.assertEqual(calculator_definition(identity)['display_pages'], original)
                self.assertEqual(digest(source_model(identity)), before)
                self.assertEqual(model['source']['sha256'], read_fixture(identity, 'default')['source_sha256'])

    def test_numbered_section_aliases_preserve_original_source_text(self):
        metadata = self.metadata('steel_vermiculite', 'SETTINGS')
        source = next(sheet for sheet in source_model('steel_vermiculite')['sheets'] if sheet['name'] == 'SETTINGS')
        for address, expected in ALIASES.items():
            with self.subTest(address=address):
                self.assertEqual(metadata['display_text'][address], expected)
                self.assertEqual(next(section['label'] for section in metadata['settings_sections']
                                      if section['title_address'] == address), expected)
                self.assertRegex(source['cells'][address]['value'], r'^\d{2}\s+/\s+')
                self.assertTrue(source['cells'][address]['value'].endswith(expected))
        self.assertNotIn('A341', metadata['display_text'])
        for address, title in (('A356', 'IDEALISED HOLLOW GEOMETRY'),
                               ('A370', 'FENDOLITE CASTELLATED SECTION')):
            self.assertEqual(metadata['display_text'][address], title)
            self.assertTrue(source['cells'][address]['value'].startswith(title + '  |  '))
        self.assertEqual(metadata['display_text']['A559'], 'MONOKOTE Z106')
        self.assertEqual(source['cells']['A559']['value'], 'MONOKOTE Z106')

    def test_section_id_native_dropdown_keeps_every_source_choice_and_strict_rule(self):
        metadata = self.metadata('steel_vermiculite', 'SCHEDULE')
        model = source_model('steel_vermiculite')
        source = next(sheet for sheet in model['sheets'] if sheet['name'] == 'SETTINGS')
        options = [source['cells'][f'BM{row}']['value'] for row in range(6, 559)]
        self.assertEqual(model['defined_names']['SectionList'], 'SETTINGS!$BM$6:$BM$558')
        self.assertEqual(len(options), 553)
        self.assertEqual(len(set(options)), 553)
        self.assertEqual(options[0], '1000WB215')
        self.assertEqual(options[-1], 'Z350-32H')
        for row in (10, 1009):
            result = calculate_page('steel_vermiculite', {}, 'SCHEDULE', row, 1)
            cell = next(cell for cell in result['rows'][0]['cells'] if cell['address'] == f'F{row}')
            self.assertEqual(cell['options'], options)
            self.assertEqual(cell['type'], 'select')
            self.assertTrue(cell['editable'])
            self.assertFalse(cell['allow_other'])
            self.assertEqual(cell['error_style'], 'stop')
            self.assertEqual(cell['validation']['allowBlank'], '1')
            self.assertEqual(cell['validation']['formula1'], 'SectionList')
        self.assertEqual({address for address, display in metadata['display_cells'].items()
                          if display.get('control') == 'select'}, {f'F{row}' for row in range(10, 1010)})
        calculator = self.metadata('steel_vermiculite', 'CALCULATOR')
        self.assertEqual({address for address, display in calculator['display_cells'].items()
                          if display.get('control') == 'select'}, {'D10'})
        result = calculate_page('steel_vermiculite', {}, 'CALCULATOR', 10, 1)
        quick = next(cell for cell in result['rows'][0]['cells'] if cell['address'] == 'D10')
        self.assertEqual(quick['options'], options)
        self.assertFalse(quick['allow_other'])
        self.assertEqual(quick['error_style'], 'stop')

    def test_quick_period_and_citation_omissions_keep_source_calculations_and_input_choices(self):
        metadata = self.metadata('steel_vermiculite', 'CALCULATOR')
        source = next(sheet for sheet in source_model('steel_vermiculite')['sheets']
                      if sheet['name'] == 'CALCULATOR')
        before = digest(source)
        self.assertEqual(metadata['omitted_ranges'], ['J28:N30', 'B28:B30', 'D28:D30', 'H23:N24'])
        self.assertEqual(metadata['omitted_columns'], [])
        comparison = metadata['presentation_tables'][2]
        self.assertEqual(comparison['columns'], [1, 3, 5, 6, 7, 8, 9])
        self.assertEqual(comparison['column_widths'], [190, *([115] * 6)])
        for address in editable_cells('steel_vermiculite', 'CALCULATOR'):
            self.assertFalse(any(contains(region, address) for region in metadata['omitted_ranges']), address)
        self.assertEqual(source['cells']['B28']['value'], 15)
        self.assertEqual(source['cells']['D28']['value'], 45)
        for address in ('B29', 'B30', 'D29', 'D30', 'H23'):
            self.assertIn('formula', source['cells'][address])
        self.assertEqual(source['cells']['H23']['formula'], 'IF(ENGINE!AL2="","",ENGINE!AL2)')
        self.assertIn('H23:N24', source['merges'])
        period_page = calculate_page('steel_vermiculite', {}, 'CALCULATOR', 12, 1)
        period = next(cell for cell in period_page['rows'][0]['cells'] if cell['address'] == 'D12')
        self.assertEqual(period['options'], [30, 60, 90, 120, 180, 240])
        result = calculate_page('steel_vermiculite', {}, 'CALCULATOR', 23, 8)
        values = {cell['address']: cell for row in result['rows'] for cell in row['cells']}
        for address in ('H23', 'B28', 'D28', 'B29', 'B30', 'D29', 'D30'):
            self.assertIn(address, values)
        self.assertIn('FC13107-01-05', values['H23']['value'])
        self.assertNotIn('H23:N24', result['omitted_ranges'])
        from estimator.excel_engine import WorkbookEngine
        self.assertEqual(WorkbookEngine(source_model('steel_vermiculite'), {}).value('CALCULATOR', 'H23'), 'C300-2021 p4')
        self.assertEqual(values['B28']['value'], 15)
        self.assertEqual(values['D28']['value'], 45)
        self.assertEqual(digest(source), before)

    def test_material_note_span_and_diagnostic_emphasis_preserve_source_content(self):
        bags = self.metadata('steel_vermiculite', 'BAGS')
        self.assertEqual(bags['display_cells']['H6'], {'merge': 'H6:N10'})
        self.assertNotIn('H10', bags['display_cells'])
        source = next(sheet for sheet in source_model('steel_vermiculite')['sheets'] if sheet['name'] == 'BAGS')
        self.assertIn('H6:N9', source['merges'])
        self.assertIn('H11:N15', source['merges'])
        self.assertNotIn('H6:N10', source['merges'])
        self.assertTrue(source['cells']['H6']['value'])
        self.assertTrue(source['cells']['H11']['value'])
        self.assertIn('formula', source['cells']['D10'])
        settings = self.metadata('steel_vermiculite', 'SETTINGS')['display_cells']
        for row in (52, *range(117, 122), 194, *range(250, 258)):
            self.assertTrue(settings[f'A{row}']['bold'])
        for row in (53, 122, 195, 258):
            self.assertNotIn('bold', settings.get(f'A{row}', {}))

    def test_display_only_weight_and_thickness_highlight_have_exact_scopes(self):
        schedule = self.metadata('steel_vermiculite', 'SCHEDULE')['display_cells']
        self.assertEqual({address for address, display in schedule.items() if display.get('bold') is False},
                         {f'{column}{row}' for column in 'CY' for row in range(10, 1010)})
        self.assertNotIn('Y9', schedule)
        for identity, sheet, column, first, last in (
                ('steel_vermiculite', 'SCHEDULE', 'C', 10, 1009),
                ('steel_board', 'CALCULATOR', 'M', 9, 1008),
                ('ductwork', 'CALCULATOR', 'H', 11, 1010)):
            with self.subTest(identity=identity):
                display = self.metadata(identity, sheet)['display_cells']
                source = source_model(identity)
                field = next(field for field in source['schedule']['columns'] if field['column'] == column)
                self.assertTrue(field['editable'])
                self.assertIn('exposure', field['label'].lower())
                self.assertTrue(all(display[f'{column}{row}']['bold'] is False for row in range(first, last + 1)))
                self.assertNotIn('bold', display.get(f'{column}{first - 1}', {}))
                self.assertNotIn('bold', display.get(f'{column}{last + 1}', {}))
        duct_display = self.metadata('ductwork', 'CALCULATOR')['display_cells']
        self.assertEqual({address for address, display in duct_display.items() if display.get('bold') is False},
                         {f'{column}{row}' for column in ('H', 'AM') for row in range(11, 1011)})
        self.assertTrue(all(duct_display[f'H{row}']['control'] == 'select' for row in range(11, 1011)))
        board_display = self.metadata('steel_board', 'CALCULATOR')['display_cells']
        self.assertEqual({address for address, display in board_display.items() if display.get('bold') is False},
                         {f'M{row}' for row in range(9, 1009)})
        self.assertTrue(self.metadata('steel_vermiculite', 'SETTINGS')['display_cells']['A55']['bold'])
        self.assertTrue(self.metadata('ductwork', 'PRODUCT SETTINGS')['display_cells']['J137']['bold'])
        calculator = self.metadata('steel_vermiculite', 'CALCULATOR')
        self.assertEqual(calculator['display_cells']['H6'],
                         {'align': 'left', 'suffix': ' mm', 'highlight': 'published-thickness'})
        self.assertEqual(calculator['display_text']['L6'], 'PUBLISHED VALUE')
        result = calculate_page('steel_vermiculite', {}, 'CALCULATOR', 6, 1)
        thickness = next(cell for cell in result['rows'][0]['cells'] if cell['address'] == 'H6')
        # Uninstalled private evidence withholds current thickness; the old
        # number remains verifiable only in the unchanged workbook graph.
        self.assertEqual(thickness['value'], '')
        from estimator.excel_engine import WorkbookEngine
        historical = WorkbookEngine(source_model('steel_vermiculite'), {}).value('CALCULATOR', 'H6')
        self.assertEqual(historical, 26)
        self.assertIsInstance(historical, (int, float))
        board = self.metadata('steel_board', 'SETTINGS')['display_cells']
        self.assertEqual({address for address, display in board.items() if display.get('bold') is True},
                         {f'A{row}' for row in range(6, 35)} | {f'P{row}' for row in range(6, 52)})
        self.assertNotIn('A5', board)
        self.assertNotIn('P5', board)

    def test_material_form_keeps_its_title_and_subtitle_when_tables_move(self):
        metadata = self.metadata('steel_vermiculite', 'BAGS')
        form, order = metadata['presentation_tables']
        self.assertEqual(metadata['display_table_order'], [1, 0])
        self.assertEqual((form['first_row'], form['last_row']), (1, 15))
        self.assertEqual((form['title_address'], form['subtitle_address']), ('A1', 'A3'))
        self.assertEqual((order['first_row'], order['last_row'], order['title_address']), (17, 25, 'A17'))
        source = next(sheet for sheet in source_model('steel_vermiculite')['sheets'] if sheet['name'] == 'BAGS')
        self.assertIn('CEASEFIRE', source['cells']['A1']['value'])
        self.assertTrue(source['cells']['A3']['value'])
        for address in editable_cells('steel_vermiculite', 'BAGS'):
            self.assertTrue(contains('A1:N15', address))
        duct = self.metadata('ductwork', 'SUMMARY')
        self.assertEqual(duct['navigation_mode'], 'hidden')
        self.assertEqual(len(duct['presentation_tables']), 4)
        self.assertEqual(duct['section_cells'], ['A17', 'A29', 'A38'])

    def test_requested_display_labels_and_notes_do_not_change_source_cells(self):
        board = self.metadata('steel_board', 'SETTINGS')
        labels = ['GENERAL SETTINGS', 'FIRE PERIODS AND TEMPERATURES', 'DIAGNOSTIC MESSAGES']
        self.assertEqual([section['label'] for section in board['settings_sections']], labels)
        self.assertEqual([table['label'] for table in board['presentation_tables']], labels)
        self.assertEqual(self.metadata('steel_board', 'START')['display_cells']['A1']['role'],
                         'compact_title')

        duct_summary = self.metadata('ductwork', 'SUMMARY')
        self.assertEqual(duct_summary['display_text']['A1'], 'PRODUCT SUMMARY')
        self.assertEqual(duct_summary['display_text']['A38'], 'MAXILITE')
        self.assertEqual(duct_summary['display_cells']['A1']['role'], 'compact_summary_title')

        product_settings = self.metadata('ductwork', 'PRODUCT SETTINGS')
        tables = {table['title_address']: table for table in product_settings['presentation_tables']}
        self.assertEqual(product_settings['display_text']['J115'], 'PENETRATION TAKEOFF')
        self.assertEqual(tables['J115']['label'], 'PENETRATION TAKEOFF')
        self.assertIn('FyreWrap application FRLs preserve directional requirements', tables['J94']['note'])
        self.assertNotIn('note', tables['J115'])
        self.assertIn('J132:Q149', product_settings['omitted_ranges'])

        source = next(sheet for sheet in source_model('ductwork')['sheets'] if sheet['name'] == 'PRODUCT SETTINGS')
        self.assertEqual(source['cells']['J115']['value'], 'PENETRATION TAKEOFF — STANDARD FOUR-SIDED DETAILS')
        self.assertIn('already counted once', source['cells']['J132']['value'])
        self.assertEqual(source['cells']['J137']['value'], 'Internal')


if __name__ == '__main__':
    unittest.main()
