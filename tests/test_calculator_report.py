"""PDF schedule projections checked against independent Microsoft Excel captures."""

from copy import deepcopy
from functools import lru_cache
from io import BytesIO
import unittest
from unittest.mock import patch

from pypdf import PdfReader
from reportlab.pdfbase.pdfmetrics import stringWidth

from estimator.calculator_report import build_calculator_report, build_calculator_summary_report, project_calculator_report, report_label, _material_rows, _source_text
from estimator.catalog import ValidationError
from estimator.company_settings import DEFAULTS
from estimator.document_theme import document_theme
from estimator.excel_engine import WorkbookEngine, column_number
from estimator.pdf_fonts import FONT_BOLD
from estimator.perlifoc_assessment import Assessment as PerlifocAssessment
from estimator.promat_spray_assessment import Assessment as PromatAssessment
from estimator.workbook_calculators import calculator_engine, source_model
from tests.test_workbook_parity import read_fixture, scenario_inputs, excel_equal


REMOVED_SECTIONS = (
    'Schedule inputs, calculations and complete notes',
    'Single-member calculator - separate from the schedule',
    'Manual bag calculation - separate from the schedule',
    'Settings used for this report',
)

MISSING_PERLIFOC_EVIDENCE = PerlifocAssessment('missing', error='Synthetic missing Perlifoc assessment.')
MISSING_PROMAT_EVIDENCE = PromatAssessment('missing', error='Synthetic missing Promat spray assessment.')
PROMAT_REPORTS = {'CAFCO 300': 'FC13107-01-05', 'MANDOLITE CP2': 'FC21286-01-01',
                  'FENDOLITE MII': 'FAR3541 Issue 7'}
PROMAT_REPLACED_COLUMNS = frozenset(('M', 'N', 'O', 'P', 'S', 'T', 'U', 'V', 'W', 'X', 'Y'))
PROMAT_REPLACED_SUMMARY_COLUMNS = frozenset(('D', 'E', 'G', 'H', 'I'))


def assert_missing_promat_projection(test, data):
    """Missing current evidence withholds demand; no historical numeric fallback."""
    rows = [row for row in data['rows'] if row['values'].get('B') in PROMAT_REPORTS]
    if not rows:
        return
    receipt = next(item for item in data['assessment_evidences'] if item['id'] == 'promat-steel-spray-reports-v1')
    test.assertEqual(receipt['dataset_sha256'], 'missing')
    test.assertEqual(receipt['source_report_sha256s'], [])
    test.assertFalse(receipt['available'])
    test.assertIn(MISSING_PROMAT_EVIDENCE.error, data['assessment_receipt'])
    historical = None
    for row in rows:
        product = row['values']['B']
        test.assertFalse(row['complete'])
        for column in ('M', 'N', 'O', 'P', 'S', 'T', 'U'):
            test.assertEqual(row['values'][column], '', (row['row'], column))
        test.assertEqual(row['values']['V'], 'ASSESSMENT DATA UNAVAILABLE')
        if row['values']['W'] != 'THICKNESS NOT AVAILABLE':
            # Existing member/geometry guards have priority over missing
            # thickness. They must remain the exact historical guard, while
            # every quantity and the assessment status above stay withheld.
            test.assertIn(row['values']['W'], ('CHECK WHOLE MEMBER QUANTITY', 'EXPERT REVIEW - GIRTH >5%'))
            if historical is None:
                historical = WorkbookEngine(source_model('steel_vermiculite'), data['inputs'])
            test.assertEqual(row['values']['W'], historical.value('SCHEDULE', 'W' + str(row['row'])))
        test.assertEqual(row['values']['X'], PROMAT_REPORTS[product])
        test.assertEqual(row['assessment_id'], 'promat-steel-spray-reports-v1')
        test.assertEqual(row['assessment_reference'], PROMAT_REPORTS[product])
        test.assertIn(MISSING_PROMAT_EVIDENCE.error, row['assessment_source'])
        test.assertTrue(row['result_unavailable'])
        test.assertEqual(row['report_references'], [])
    for product in {row['values']['B'] for row in rows}:
        summary = next(row['values'] for table in data['summaries'] for row in table['rows']
                       if row['values'].get('A') == product)
        test.assertEqual(summary['D'], 0)
        test.assertEqual(summary['E'], 0)
        test.assertEqual(summary['G'], 'INCOMPLETE')
        test.assertEqual(summary['H'], sum(row['values']['B'] == product for row in data['rows']))
        test.assertEqual(summary['I'], 'INCOMPLETE - CHECK SCHEDULE')


def assert_missing_perlifoc_projection(test, data):
    """Current exports withhold Perlifoc demand; historical Excel remains separate."""
    rows = [row for row in data['rows'] if row['values'].get('B') == 'PERLIFOC HP ECO+']
    if not rows:
        return
    receipt = next(item for item in data['assessment_evidences'] if item['id'] == 'perlifoc-fc21278-01-1')
    test.assertEqual(receipt['dataset_sha256'], 'missing')
    test.assertFalse(receipt['available'])
    for row in rows:
        test.assertFalse(row['complete'])
        for column in ('O', 'P', 'S', 'T', 'U'):
            test.assertEqual(row['values'][column], '', (row['row'], column))
        test.assertEqual(row['values']['V'], 'ASSESSMENT DATA UNAVAILABLE')
        test.assertEqual(row['values']['W'], 'THICKNESS NOT AVAILABLE')
        test.assertIn(MISSING_PERLIFOC_EVIDENCE.error, row['values']['Y'])
        test.assertIn('FC21278-01-1', row['assessment_source'])
    summary = next(row['values'] for table in data['summaries'] for row in table['rows']
                   if row['values'].get('A') == 'PERLIFOC HP ECO+')
    test.assertEqual(summary['D'], 0)
    test.assertEqual(summary['E'], 0)
    test.assertEqual(summary['F'], 0)
    test.assertEqual(summary['I'], 'INCOMPLETE - CHECK SCHEDULE')


def cleared_inputs(identity):
    model = source_model(identity)
    schedule = model['schedule']
    columns = [field['column'] for field in schedule['columns'] if field['editable']]
    inputs = {schedule['sheet']: {column + str(row): None for column in columns
              for row in range(schedule['first_row'], schedule['last_row'] + 1)}}
    if identity == 'steel_board':
        inputs['EXTRA BOARDS'] = {column + str(row): None for column in list('ABCDEFGHI') + ['N'] for row in range(6, 46)}
    return inputs


@lru_cache(maxsize=3)
def default_projection(identity):
    return project_calculator_report(identity, {})


@lru_cache(maxsize=3)
def blank_projection(identity):
    return project_calculator_report(identity, cleared_inputs(identity))


class CalculatorReportTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        missing = patch('estimator.promat_spray_assessment.load_assessment', return_value=MISSING_PROMAT_EVIDENCE)
        missing.start()
        cls.addClassCleanup(missing.stop)
        default_projection.cache_clear()
        blank_projection.cache_clear()

    def test_repeated_report_reuses_workbook_only_while_inputs_and_evidence_match(self):
        inputs = {'SCHEDULE': {'A10': 'Report session check', 'B10': 'CAFCO 300'}}
        with patch('estimator.workbook_calculators.calculator_engine', wraps=calculator_engine) as build:
            first = project_calculator_report('steel_vermiculite', inputs)
            self.assertEqual(project_calculator_report('steel_vermiculite', inputs), first)
            self.assertEqual(build.call_count, 1)
            inputs['SCHEDULE']['A10'] = 'Revised report session check'
            project_calculator_report('steel_vermiculite', inputs)
            self.assertEqual(build.call_count, 2)
            changed = PromatAssessment('missing', error='Different evidence access failure')
            with patch('estimator.promat_spray_assessment.load_assessment', return_value=changed):
                project_calculator_report('steel_vermiculite', inputs)
            self.assertEqual(build.call_count, 3)

    def assert_native_projection(self, identity, projected, expected):
        comparisons = 0
        original = None
        def retained_value(sheet, address):
            nonlocal original
            if original is None:
                original = WorkbookEngine(source_model(identity), projected['inputs'])
            return original.value(sheet, address)
        if identity == 'steel_vermiculite':
            assert_missing_perlifoc_projection(self, projected)
            assert_missing_promat_projection(self, projected)
        for row in projected['rows']:
            for column, actual in row['values'].items():
                address = column + str(row['row'])
                if address in expected.get(projected['sheet'], {}):
                    if identity == 'ductwork' and row['values'].get('C') == 'CAFCO 300' and column == 'AM':
                        original_note = retained_value(projected['sheet'], address)
                        self.assertEqual(actual, original_note.removesuffix(' Use the pin and mesh details in the header comment.'))
                        actual = original_note
                    if (identity == 'ductwork' and row['values'].get('C') == 'MONOKOTE'
                            and column in {'AM', 'AP', 'AQ'}):
                        # The current assessment changes these three descriptions.
                        # Still check their complete historical Excel oracle;
                        # every numeric/default quantity comparison stays below.
                        if column == 'AM' and actual == '':
                            self.assertIn(row['values']['L'], ('', None))
                        else:
                            self.assertIn('FC15909-01-03' if column in {'AP', 'AQ'} else '8:1', actual)
                        actual = retained_value(projected['sheet'], address)
                    if (identity == 'steel_board' and row['values'].get('C') in {'PROMATECT 100', 'PROMATECT 250'}
                            and column_number(column) > 24):
                        # The new assessment deliberately replaces these application
                        # outputs. Preserve the complete historical Excel oracle;
                        # test the current assessment separately with published cells.
                        actual = retained_value(projected['sheet'], address)
                    if (identity == 'steel_vermiculite' and row['values'].get('B') in PROMAT_REPORTS
                            and column in PROMAT_REPLACED_COLUMNS):
                        # Current reviewed tables replace these result/provenance
                        # fields. Keep every original Excel comparison via the
                        # bare engine, alongside the explicit fail-closed checks.
                        actual = retained_value(projected['sheet'], address)
                    if identity == 'ductwork' and (column == 'AL' or (row['wrap'] and column in ('AP', 'AQ'))):
                        # Fixing text has its own native fixture. The new directional
                        # application notes are asserted in test_fyrewrap_rules;
                        # all quantity outputs here still match the original oracle.
                        continue
                    if (identity == 'steel_vermiculite' and row['values'].get('B') == 'PERLIFOC HP ECO+'
                            and column in ('V', 'Y')):
                        # The current missing-assessment status replaces this old
                        # status/note only. Still verify the untouched raw model
                        # against both historical oracle cells; all input, geometry,
                        # quantity and summary comparisons below remain unchanged.
                        if original is None:
                            original = WorkbookEngine(source_model(identity), projected['inputs'])
                        self.assertTrue(excel_equal(original.value(projected['sheet'], address),
                                                    expected[projected['sheet']][address]), address)
                        comparisons += 1
                        continue
                    self.assertTrue(excel_equal(actual, expected[projected['sheet']][address]), (identity, address, actual, expected[projected['sheet']][address]))
                    comparisons += 1
        for table in projected['summaries']:
            for row in table['rows']:
                for column, actual in row['values'].items():
                    address = column + str(row['row'])
                    if address in expected.get(table['sheet'], {}):
                        if identity == 'steel_board' and row['values'].get('A') in {'PROMATECT 100', 'PROMATECT 250'}:
                            actual = retained_value(table['sheet'], address)
                        if (identity == 'steel_vermiculite' and row['values'].get('A') in PROMAT_REPORTS
                                and column in PROMAT_REPLACED_SUMMARY_COLUMNS):
                            actual = retained_value(table['sheet'], address)
                        self.assertTrue(excel_equal(actual, expected[table['sheet']][address]), (identity, table['sheet'], address))
                        comparisons += 1
        for row in projected['extra_rows']:
            for column, actual in row['values'].items():
                address = column + str(row['row'])
                if address in expected.get('EXTRA BOARDS', {}):
                    if identity == 'steel_board' and row['values'].get('B') in {'PROMATECT 100', 'PROMATECT 250'} and column_number(column) >= 10:
                        actual = retained_value('EXTRA BOARDS', address)
                    self.assertTrue(excel_equal(actual, expected['EXTRA BOARDS'][address]), ('EXTRA BOARDS', address))
                    comparisons += 1
        self.assertGreater(comparisons, 20)

    def test_all_default_schedules_and_product_totals_match_native_excel(self):
        for identity, count in [('ductwork', 3), ('steel_vermiculite', 1), ('steel_board', 36)]:
            with self.subTest(identity=identity):
                expected = read_fixture(identity, 'default')['scenarios'][0]['expected']
                data = default_projection(identity)
                self.assertEqual(len(data['rows']), count)
                self.assert_native_projection(identity, data, expected)
        board = default_projection('steel_board')
        self.assertTrue(excel_equal(dict(board['totals'])['Reference box area (m²)'], read_fixture('steel_board', 'default')['scenarios'][0]['expected']['CALCULATOR']['AA4']))
        self.assertEqual(WorkbookEngine(source_model('steel_board'), {}).value('BOARD SUMMARY', 'E6'), 27)
        self.assertEqual(dict(board['totals'])['Pooled whole sheets'],
                         sum(row['values']['I'] for row in board['summaries'][0]['rows']))
        verm = default_projection('steel_vermiculite')
        historical = WorkbookEngine(source_model('steel_vermiculite'), {})
        self.assertAlmostEqual(historical.value('BAGS', 'E20'), 218.37775141101426)
        self.assertEqual(historical.value('BAGS', 'G20'), 219)
        assert_missing_promat_projection(self, verm)

    def test_monokote_current_report_changes_thickness_and_keeps_raw_source_oracle(self):
        inputs = {'CALCULATOR': {'B12': '1000 x 250', 'C12': 'MONOKOTE', 'D12': 10,
                                'E12': '180/180/180', 'F12': 0, 'G12': 0,
                                'H12': 'Internal', 'I12': 'Horizontal', 'CM12': 1}}
        before = deepcopy(inputs)
        data = project_calculator_report('ductwork', inputs)
        row = next(item for item in data['rows'] if item['row'] == 12)
        self.assertEqual(row['values']['L'], 73)
        self.assertEqual(row['values']['AN'], row['values']['K'] * 73 / 1000)
        self.assertEqual(row['values']['M'], row['values']['AN'] / row['values']['AO'])
        self.assertIn('FC15909-01-03', row['values']['AQ'])
        self.assertEqual(row['report_references'][0]['label'], 'FC15909-01-03')
        historical = WorkbookEngine(source_model('ductwork'), inputs)
        self.assertEqual(historical.value('CALCULATOR', 'L12'), 64)
        self.assertIn('FC15909-01-2', historical.value('CALCULATOR', 'AQ12'))
        pdf = PdfReader(BytesIO(build_calculator_report('ductwork', inputs)))
        self.assertIn('FC15909-01-03', '\n'.join(page.extract_text() or '' for page in pdf.pages))
        self.assertEqual(inputs, before)

    def test_separate_helpers_do_not_change_schedule_projection_or_product_orders(self):
        default = default_projection('steel_vermiculite')
        changed = project_calculator_report('steel_vermiculite', {
            'CALCULATOR': {'D6': 'MANDOLITE CP2', 'D16': 456.789},
            'BAGS': {'D6': 'MANDOLITE CP2', 'D7': 1234.56789, 'D8': 19.875},
        })
        for key in ('rows', 'totals', 'summaries'):
            self.assertEqual(changed[key], default[key])
        self.assertNotIn('context', changed)
        self.assertNotIn('settings', changed)

    @patch('estimator.perlifoc_assessment.load_assessment', return_value=MISSING_PERLIFOC_EVIDENCE)
    def test_native_changed_yields_rounding_unresolved_rows_and_extra_board_stock(self, _perlifoc_evidence):
        cases = [('ductwork', 'calibration_reference_precision'),
                 ('steel_vermiculite', 'missing_yield_and_zero_area'),
                 ('steel_vermiculite', 'rounding_manual_bags_and_helpers'),
                 ('steel_board', 'advanced_choices_boundaries_and_all_stock'),
                 ('steel_board', 'zero_waste_rounding_and_manual_geometry')]
        for identity, name in cases:
            scenario = next(scenario for scenario in read_fixture(identity, 'variations')['scenarios'] if scenario['id'] == name)
            with self.subTest(identity=identity, scenario=name):
                data = project_calculator_report(identity, scenario_inputs(scenario))
                self.assert_native_projection(identity, data, scenario['expected'])
                self.assertEqual(data['source']['sha256'], read_fixture(identity, 'variations')['source_sha256'])

    def test_used_row_detection_retains_blank_product_zero_and_last_row(self):
        for identity, cell, value in [('ductwork', 'D1010', 0), ('steel_vermiculite', 'A1009', 'Last incomplete member'),
                                      ('steel_board', 'X1008', 'Last design reference')]:
            inputs = cleared_inputs(identity)
            sheet = source_model(identity)['schedule']['sheet']
            self.assertEqual(project_calculator_report(identity, inputs)['rows'], [])
            inputs[sheet][cell] = value
            before = deepcopy(inputs)
            data = project_calculator_report(identity, inputs)
            self.assertEqual(inputs, before)
            self.assertEqual(len(data['rows']), 1)
            self.assertEqual(data['rows'][0]['values'][cell.rstrip('0123456789')], value)
            self.assertEqual(data['incomplete_rows'], 1)
        inputs = cleared_inputs('steel_board')
        inputs['EXTRA BOARDS']['N45'] = 'Evidence without a quantity'
        data = project_calculator_report('steel_board', inputs)
        self.assertEqual(len(data['extra_rows']), 1)
        self.assertEqual(data['extra_rows'][0]['values']['M'], '')
        self.assertEqual(dict(data['totals'])['Required net board including extras (m²)'], 0)

    def test_board_pooled_totals_include_valid_extras_and_never_sum_line_sheet_orders(self):
        scenario = next(s for s in read_fixture('steel_board', 'variations')['scenarios'] if s['id'] == 'advanced_choices_boundaries_and_all_stock')
        data = project_calculator_report('steel_board', scenario_inputs(scenario))
        self.assertTrue(data['extra_rows'])
        expected = scenario['expected']['BOARD SUMMARY']
        totals = dict(data['totals'])
        historical = WorkbookEngine(source_model('steel_board'), scenario_inputs(scenario))
        for label, cell in [('Required net board including extras (m²)', 'A6'), ('Pooled whole sheets', 'E6'), ('Pooled purchase area (m²)', 'I6')]:
            self.assertTrue(excel_equal(historical.value('BOARD SUMMARY', cell), expected[cell]))
        for label, column in [('Required net board including extras (m²)', 'G'), ('Pooled whole sheets', 'I'), ('Pooled purchase area (m²)', 'J')]:
            self.assertAlmostEqual(totals[label], sum(row['values'][column] for row in data['summaries'][0]['rows']))
        self.assertNotEqual(totals['Pooled whole sheets'], sum(row['values']['AG'] for row in data['rows'] if type(row['values']['AG']) in (int, float)))

    def test_both_pdfs_preserve_branding_precision_and_separate_schedule_from_materials(self):
        for identity in ['ductwork', 'steel_vermiculite', 'steel_board']:
            with self.subTest(identity=identity):
                reports = []
                for builder, header in [(build_calculator_report, 'FULL SCHEDULE'),
                                        (build_calculator_summary_report, 'MATERIALS & SUMMARY')]:
                    payload = builder(identity, {})
                    reader = PdfReader(BytesIO(payload))
                    texts = [page.extract_text() for page in reader.pages]
                    text = '\n'.join(texts)
                    reports.append(text)
                    self.assertTrue(payload.startswith(b'%PDF'))
                    self.assertTrue(all(float(page.mediabox.width) < float(page.mediabox.height) for page in reader.pages))
                    expected_width = 595
                    self.assertTrue(all(round(float(page.mediabox.width)) == expected_width for page in reader.pages))
                    footer = report_label(identity, builder is build_calculator_summary_report)
                    self.assertTrue(all(footer in content for content in texts))
                    self.assertNotIn('CLASSIFIRE ESTIMATOR |', text)
                    self.assertNotIn('CALCULATORS |', text)
                    abn_label = f"ABN: {DEFAULTS['abn']}"
                    for contact in (abn_label, f"Phone: {DEFAULTS['phone']}", f"Email: {DEFAULTS['email']}"):
                        self.assertTrue(all(contact in content for content in texts))
                    for field in ('Project No.', 'Client', 'Site Address', 'Not recorded'):
                        self.assertIn(field, text)
                    self.assertTrue(all(f'Page {number}' in content for number, content in enumerate(texts, 1)))
                    self.assertTrue(all(page.images for page in reader.pages))
                    if builder is build_calculator_report:
                        counts = [sum(line.strip() == 'Line' for line in content.splitlines()) for content in texts]
                        self.assertIn(1, counts)
                        for content, count in zip(texts, counts):
                            if identity in ('steel_board', 'steel_vermiculite') and count == 0:
                                # Detailed current assessment evidence can occupy
                                # its own page; actual schedule pages keep Line.
                                self.assertIn('FC15555-01-03' if identity == 'steel_board' else 'FC13107-01-05', content)
                            else:
                                self.assertEqual(count, 1)
                    for page in reader.pages:
                        positions = {}
                        def located(value, cm, tm, font, size):
                            for token in (footer, abn_label):
                                if token in value and (token != footer or size == 7):
                                    positions[token] = (tm[4], tm[5])
                        page.extract_text(visitor_text=located)
                        label = positions[footer]
                        contact = positions[abn_label]
                        self.assertAlmostEqual(label[0], 32)
                        self.assertAlmostEqual(label[1], 20)
                        self.assertLess(label[1], contact[1])
                        self.assertGreater(contact[0], float(page.mediabox.width) / 2)
                    self.assertIn('Current calculator snapshot', text)
                    for removed in ('Report generated from the complete', 'Authoritative workbook',
                                    'Source SHA-256', source_model(identity)['source']['sha256']):
                        self.assertNotIn(removed, text)
                    self.assertNotIn('Display rounding is limited', text)
                    for heading in REMOVED_SECTIONS:
                        self.assertNotIn(heading, text)
                    self.assertNotIn('Schedule item 1', text)
                    self.assertNotIn('CALCULATOR column AI', text)
                    self.assertNotIn('CALCULATOR column AD', text)
                    self.assertNotIn('header comment', text)
                text, summary = reports
                self.assertIn('Full schedule', text)
                self.assertNotIn('Full schedule', summary)
                self.assertNotIn('Material quantities and summary', text)
                (self.assertNotIn if identity == 'ductwork' else self.assertIn)('Material quantities and summary', summary)
                self.assertNotIn('Overall schedule totals', summary)
                self.assertNotIn('Final product and material summary', text)
                if identity == 'steel_vermiculite':
                    self.assertNotIn('Final product and material summary', summary)
                else:
                    self.assertIn('Final product and material summary', summary)
                self.assertNotIn('EXTRA BOARDS', text)
                if identity == 'ductwork':
                    self.assertIn('11.70', text)
                    self.assertIn('38.00 per layer', ' '.join(text.split()))
                    self.assertIn('27.81', text)
                    for heading in ('Product totals', 'Penetration angles by size and location',
                                    'Maxilite 60 mm boards and cut strips'):
                        self.assertNotIn(heading, text)
                        (self.assertIn if heading == 'Product totals' else self.assertNotIn)(heading, summary)
                    for removed in ('Material quantities and summary', 'FyreWrap application notes', 'Totals use available source results', 'Working spray yields', 'Calibrated estimate', 'Original example: 11.7 bags',
                                    'Based on duct use', 'Duct use sets the full-length layers',
                                    'Confirm penetration steel sizes and layout'):
                        self.assertNotIn(removed, summary)
                elif identity == 'steel_vermiculite':
                    for retained in ('165.00', '2.00'):
                        self.assertIn(retained, text)
                    historical = WorkbookEngine(source_model(identity), {})
                    self.assertEqual(historical.value('SCHEDULE', 'O10'), 26)
                    self.assertNotIn('26.00', text)
                    self.assertNotIn('FC13107-01-05', text)
                    self.assertIn('N / A', text)
                    assert_missing_promat_projection(self, default_projection(identity))
                    self.assertNotIn('Product order totals', text)
                    self.assertNotIn('Product order totals', summary)
                    for removed in ('Totals use available source results', 'Display rounding is limited',
                                    'Whole bags per product are pooled from net bags'):
                        self.assertNotIn(removed, summary)
                    self.assertIn('CAFCO 300', summary)
                    self.assertNotIn('Order status', summary)
                    # The new shared authority paragraph names all three
                    # products; it must not create unused material stock rows.
                    stock_summary = ' '.join(summary.split()).replace(
                        ' '.join(default_projection(identity)['assessment_scope'].split()), '')
                    for unused in ('MONOKOTE MK-6 HY', 'MANDOLITE CP2', 'FENDOLITE MII', 'PERLIFOC HP ECO+'):
                        self.assertNotIn(unused, stock_summary)
                else:
                    self.assertIn('30.00', text)
                    self.assertIn('Total thickness mm', ' '.join(text.split()))
                    self.assertNotIn('EXTRA BOARDS', summary)
                    self.assertNotIn('EXTRA BOARDS', summary.splitlines())
                    self.assertIn('Board stock totals by product and thickness', summary)
                    self.assertNotIn('Bags are not applicable', summary)

    def test_standalone_schedules_put_red_title_in_first_page_header_and_date_after_address(self):
        schedules = (
            ('ductwork', 'DUCT SCHEDULE', 'CALCULATOR', 11,
             {'B': '250x250', 'C': 'CAFCO 300', 'D': 10, 'E': '120/120/120', 'F': 1, 'G': 0,
              'H': 'External', 'I': 'Horizontal'}),
            ('steel_board', 'STEEL SCHEDULE', 'CALCULATOR', 9,
             {'A': 'Board fixture', 'B': 'Level 2', 'C': 'PROMATECT-XS', 'D': '200UC46',
              'F': 10, 'G': 4, 'H': 120, 'I': 'Column', 'J': 550}),
            ('steel_intumescent', 'STEEL SCHEDULE', 'SCHEDULE', 10,
             {'A': 'Paint fixture', 'B': 'Nullifire SC902', 'C': 'I/H beam - 3 sides',
              'D': 550, 'E': 'A/V', 'G': 200, 'H': 120, 'I': 2, 'J': 3, 'K': .4}),
            ('steel_vermiculite', 'STEEL SCHEDULE', 'SCHEDULE', 10,
             {'A': 'Spray fixture', 'B': 'CAFCO 300', 'C': 'Re-entrant - 3 sides',
              'D': 620, 'E': 'Section', 'F': '410UB54', 'H': 120, 'I': 2, 'J': 3}),
        )
        date = '03/02/2026'
        details = {'project_no': 'SC-22', 'client': 'Sample client', 'site_address': '123 Export Street'}
        with document_theme('ocean'), patch('estimator.calculator_report.pdf_download_date', return_value=date):
            for identity, title, sheet, start, values in schedules:
                with self.subTest(calculator=identity):
                    inputs = {sheet: {f'{column}{row}': value for row in range(start, start + 35)
                                      for column, value in values.items()}}
                    pdf = PdfReader(BytesIO(build_calculator_report(identity, inputs, project_details=details)))
                    self.assertGreater(len(pdf.pages), 1)
                    for number, page in enumerate(pdf.pages, 1):
                        headings = []
                        location = color = None
                        for operands, operator in page.get_contents().operations:
                            if operator == b'rg':
                                color = tuple(round(channel * 255) for channel in operands)
                            elif operator == b'Tm':
                                location = operands[4:6]
                            elif operator == b'Tj' and str(operands[0]) == title:
                                headings.append((color, location))

                        words = ' '.join(page.extract_text().split())
                        if number == 1:
                            (color, (x, y)), = headings
                            self.assertEqual(color, (189, 0, 24))
                            self.assertAlmostEqual(x + stringWidth(title, FONT_BOLD, 16) / 2,
                                                   float(page.mediabox.width) / 2, places=3)
                            self.assertAlmostEqual(y, float(page.mediabox.height) - 43, places=3)
                            self.assertIn(f'Site Address 123 Export Street Date {date}', words)
                        else:
                            self.assertEqual(headings, [])
                            self.assertNotIn(date, words)

    def test_board_summary_omits_only_requested_text_and_retains_extra_items_and_guidance(self):
        scenario = next(s for s in read_fixture('steel_board', 'variations')['scenarios']
                        if s['id'] == 'advanced_choices_boundaries_and_all_stock')
        for inputs in ({}, cleared_inputs('steel_board'), scenario_inputs(scenario)):
            with self.subTest(extra_inputs=inputs.get('EXTRA BOARDS', {})):
                data = project_calculator_report('steel_board', inputs)
                before = deepcopy(data)
                with patch('estimator.calculator_report.project_calculator_report', return_value=data):
                    text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(
                        build_calculator_summary_report('steel_board', inputs))).pages)
                normalized = ' '.join(text.split())
                for omitted in ('Display rounding is limited', 'Valid allowances are already included',
                                'No extra-board inputs are entered.', 'Report generated from the complete',
                                'Authoritative workbook:', 'Source SHA-256:', data['source']['sha256']):
                    self.assertNotIn(omitted, text)
                self.assertNotIn('EXTRA BOARDS', text.splitlines())
                for paragraph in data['summary_notes'][0].splitlines():
                    self.assertNotIn(' '.join(_source_text('steel_board', 'BOARD SUMMARY', 'A8', paragraph).split()), normalized)
                for note in data['summary_notes'][1:]:
                    self.assertNotIn(' '.join(_source_text('steel_board', 'BOARD SUMMARY', 'A31', note).split()), normalized)
                if data['rows'] or data['extra_rows']:
                    self.assertIn('Board stock totals by product and thickness', normalized)
                else:
                    self.assertNotIn('Board stock totals by product and thickness', normalized)
                self.assertNotIn('used schedule items.', normalized)
                if data['incomplete_rows']:
                    self.assertIn('Unresolved material requirements:', normalized)
                self.assertNotIn('Overall schedule totals', normalized)
                for item in data['extra_rows']:
                    self.assertIn(f"Extra-board item {item['line']}", text)
                self.assertEqual(data, before)

    def test_summary_filters_default_material_stock_without_changing_projection(self):
        expected = {
            'ductwork': [[9, 10, 11], [19, 23, 25], [40]],
            'steel_vermiculite': [[20]],
            'steel_board': [[12, 13, 14, 15, 19, 23, 25, 27, 28]],
        }
        for identity, wanted in expected.items():
            data = default_projection(identity)
            before = deepcopy(data)
            tables = [summary for summary in data['summaries'] if summary['title'] != 'Working spray yields']
            self.assertEqual([[row['row'] for row in _material_rows(identity, table)] for table in tables], wanted)
            with patch('estimator.calculator_report.project_calculator_report', return_value=data):
                text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(
                    build_calculator_summary_report(identity))).pages)
            self.assertNotIn('Overall schedule totals', text)
            self.assertEqual(data, before)

    def test_spray_schedule_has_separate_source_columns_and_only_requested_thickness(self):
        data = deepcopy(default_projection('steel_vermiculite'))
        data['rows'] = data['rows'][:1]
        data['rows'][0]['result_unavailable'] = False
        values = data['rows'][0]['values']
        values.update(B='PDF-PRODUCT', F='PDF-SECTION', I=123.456789, J=9.87654321,
                      O=26.123456, P=93.876543, R=94.876543, T=95.876543, U=96.876543,
                      V='PDF-THICKNESS-STATUS', W='PDF-QUANTITY-STATUS')
        before = deepcopy(data)
        with patch('estimator.calculator_report.project_calculator_report', return_value=data):
            text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(
                build_calculator_report('steel_vermiculite'))).pages)
        normalized = ' '.join(text.split())
        for retained in ('Product', 'Section', 'Quantity', 'Length (m)', 'Thickness (mm)',
                         'PDF-PRODUCT', 'PDF-SECTION', '123.46', '9.88', '26.12'):
            self.assertIn(retained, normalized)
        for removed in ('Product / section', 'Quantity x length', 'Published mm', 'Estimate mm',
                        'Spray m²', 'Net bags', 'Whole bags / line', 'Status', '93.88', '94.88',
                        '95.88', '96.88', 'PDF-THICKNESS-STATUS', 'PDF-QUANTITY-STATUS'):
            self.assertNotIn(removed, normalized)
        self.assertEqual(data, before)

    def test_spray_summary_uses_source_pooled_whole_bags_and_retains_incomplete_values(self):
        scenario = next(s for s in read_fixture('steel_vermiculite', 'variations')['scenarios']
                        if s['id'] == 'rounding_manual_bags_and_helpers')
        # Preserve the positive pooled-rounding rendering case as a controlled
        # historical fixture, never as an application calculation fallback.
        historical_data = deepcopy(default_projection('steel_vermiculite'))
        historical = WorkbookEngine(source_model('steel_vermiculite'), historical_data['inputs'])
        for table in historical_data['summaries']:
            for row in table['rows']:
                row['values'] = {column: historical.value(table['sheet'], column + str(row['row']))
                                 for column in table['columns']}
        historical_data['incomplete_rows'] = 0
        for row in historical_data['rows']:
            row['complete'] = True
        self.assertEqual(historical_data['summaries'][0]['rows'][0]['values']['G'], 219)
        for data in (historical_data, deepcopy(default_projection('steel_vermiculite')),
                     project_calculator_report('steel_vermiculite', scenario_inputs(scenario))):
            before = deepcopy(data)
            with self.subTest(incomplete_rows=data['incomplete_rows']), patch(
                    'estimator.calculator_report.project_calculator_report', return_value=data):
                text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(
                    build_calculator_summary_report('steel_vermiculite'))).pages)
                lines = [line.strip() for line in text.splitlines()]
                self.assertIn('Whole bags', lines)
                self.assertNotIn('Net bags', lines)
                if not data['incomplete_rows']:
                    self.assertEqual(data['summaries'][0]['rows'][0]['values']['G'], 219)
                    self.assertIn('219.00', lines)
                    self.assertNotIn('218.38', lines)
                else:
                    # Retain the source's withheld order while marking known
                    # PDF quantities as incomplete beside their numeric value.
                    self.assertEqual(data['summaries'][0]['rows'][0]['values']['G'], 'INCOMPLETE')
                    self.assertTrue(any(line.endswith(' INCOMPLETE') for line in lines))
                    self.assertNotIn('5.54', lines)
                    self.assertIn('Unresolved material requirements:', text)
                    assert_missing_promat_projection(self, data)
                self.assertEqual(data, before)

    def test_steel_material_pdfs_omit_requested_fields_and_keep_unresolved_warning(self):
        for identity, product_column, product in [('steel_vermiculite', 'B', 'MANDOLITE CP2'),
                                                   ('steel_board', 'C', 'PROMATECT 100')]:
            inputs = cleared_inputs(identity)
            schedule = source_model(identity)['schedule']
            inputs[schedule['sheet']][product_column + str(schedule['first_row'])] = product
            data = project_calculator_report(identity, inputs)
            before = deepcopy(data)
            with self.subTest(identity=identity), patch(
                    'estimator.calculator_report.project_calculator_report', return_value=data):
                text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(
                    build_calculator_summary_report(identity))).pages)
            normalized = ' '.join(text.split())
            layout_text = normalized
            if identity == 'steel_vermiculite':
                for note in data.get('assessment_notes', []):
                    rendered_note = ' '.join(note.replace('m⁻¹', '1/m').split())
                    self.assertNotIn(rendered_note, normalized)
                    layout_text = layout_text.replace(rendered_note, '')
            for removed in ('used schedule items.', 'Review the schedule PDF for individual items and their statuses.',
                            'Whole bags / product', 'Incomplete rows', 'Order status', 'Schedule lines'):
                self.assertNotIn(removed, layout_text)
            if identity == 'steel_vermiculite':
                self.assertNotIn('Waste', normalized)
                self.assertNotIn('estimating thickness are reported separately.', normalized)
                self.assertNotIn('Spray surface follows', normalized)
                self.assertNotIn('Material quantities retain the source estimating thickness.', normalized)
                for retained in ('Product', 'Area entered (m²)', 'Volume quantified (m³)', 'Whole bags'):
                    self.assertIn(retained, normalized)
            self.assertIn('Unresolved material requirements:', normalized)
            self.assertIn(product + ' (1 schedule item(s))', normalized)
            self.assertEqual(data, before)

    def test_board_schedule_separates_product_and_section_without_losing_identifiers(self):
        data = deepcopy(default_projection('steel_board'))
        data['rows'] = data['rows'][:1]
        data['rows'][0]['values'].update(C='PDF-BOARD-PRODUCT', D='SECTION-123.456789')
        before = deepcopy(data)
        with patch('estimator.calculator_report.project_calculator_report', return_value=data):
            pdf = PdfReader(BytesIO(build_calculator_report('steel_board')))
        text = '\n'.join(page.extract_text() for page in pdf.pages)
        extracted_lines = [line.strip() for line in text.splitlines()]
        self.assertIn('Product', extracted_lines)
        self.assertIn('Section', extracted_lines)
        self.assertNotIn('Product / section', text)
        compact = ''.join(text.split())
        self.assertIn('PDF-BOARD-PRODUCT', compact)
        self.assertIn('SECTION-123.456789', compact)
        self.assertEqual(data, before)

    def test_schedule_header_stays_with_body_when_a_long_cell_spans_pages(self):
        data = deepcopy(default_projection('ductwork'))
        data['rows'] = data['rows'][:1]
        literal = 'Long product identifier ' * 90 + 'END OF IDENTIFIER'
        data['rows'][0]['values']['C'] = literal
        with patch('estimator.calculator_report.project_calculator_report', return_value=data):
            reader = PdfReader(BytesIO(build_calculator_report('ductwork')))
        texts = [page.extract_text() for page in reader.pages]
        self.assertGreater(len(texts), 1)
        compact = ''.join(''.join(texts).split())
        # A phrase may continue across a page boundary, with the repeated
        # page header between its words in extracted text. Count each part.
        self.assertEqual(sum(text.split().count('Long') for text in texts), 90)
        self.assertEqual(sum(text.split().count('product') for text in texts), 90)
        self.assertEqual(sum(text.split().count('identifier') for text in texts), 90)
        self.assertIn('ENDOFIDENTIFIER', compact)
        self.assertTrue(all(sum(line.strip() == 'Line' for line in text.splitlines()) == 1 for text in texts))

    def test_blank_material_summaries_have_no_product_stock_or_empty_table_headings(self):
        for identity in ('ductwork', 'steel_vermiculite', 'steel_board'):
            data = blank_projection(identity)
            before = deepcopy(data)
            with self.subTest(identity=identity), patch('estimator.calculator_report.project_calculator_report', return_value=data):
                text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(
                    build_calculator_summary_report(identity))).pages)
            self.assertIn('No materials are required by the current inputs.', text)
            self.assertNotIn('Final product and material summary', text)
            for summary in data['summaries']:
                self.assertNotIn(summary['title'], text)
                for row in summary['rows']:
                    if isinstance(row['values']['A'], str) and row['values']['A'] not in data['basis']:
                        self.assertNotIn(row['values']['A'], text)
            self.assertEqual(data, before)

    def test_one_used_product_does_not_publish_unused_stock(self):
        for identity, product, original_row in [('ductwork', 'FyreWrap', 13),
                                                 ('steel_vermiculite', 'CAFCO 300', 10),
                                                 ('steel_board', 'TRAFALGAR COREX', 10)]:
            model = source_model(identity)
            schedule = model['schedule']
            source = next(sheet for sheet in model['sheets'] if sheet['name'] == schedule['sheet'])
            inputs = cleared_inputs(identity)
            inputs[schedule['sheet']].update({field['column'] + str(schedule['first_row']):
                source['cells'].get(field['column'] + str(original_row), {}).get('value')
                for field in schedule['columns'] if field['editable']})
            data = project_calculator_report(identity, inputs)
            before = deepcopy(data)
            with self.subTest(identity=identity), patch('estimator.calculator_report.project_calculator_report', return_value=data):
                text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(
                    build_calculator_summary_report(identity))).pages)
            self.assertIn(product, text)
            stock_text = ' '.join(text.split())
            if identity == 'steel_vermiculite':
                stock_text = stock_text.replace(' '.join(data['assessment_scope'].split()), '')
            for table in data['summaries'][:1]:
                for row in table['rows']:
                    if row['values']['A'] != product:
                        self.assertNotIn(row['values']['A'], stock_text)
            self.assertEqual(data, before)

    def test_material_summary_preserves_tiny_negative_and_unknown_demand(self):
        # Distinct names prove the PDF includes each row, even though a normal
        # two-decimal display could have hidden a small quantity as zero.
        cases = [('steel_vermiculite', 0, 'E'), ('steel_vermiculite', 0, 'G'),
                 ('steel_board', 0, 'F'), ('ductwork', 0, 'D')]
        for identity, table_index, column in cases:
            for demand in (0.0000001, -0.0000001, '#N/A', None):
                data = deepcopy(blank_projection(identity))
                table = data['summaries'][table_index]
                table['rows'][0]['values']['A'] = 'REQUIRED-MATERIAL'
                table['rows'][0]['values'][column] = demand
                with self.subTest(identity=identity, table=table_index, demand=demand), patch(
                        'estimator.calculator_report.project_calculator_report', return_value=data):
                    text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(
                        build_calculator_summary_report(identity))).pages)
                    compact = ''.join(text.split())
                    self.assertIn('REQUIRED-MATERIAL', compact)
                    if identity == 'steel_vermiculite' and column == 'E':
                        # Net demand still retains the material row, while
                        # its whole-bag cell uses the source's blank value.
                        self.assertNotIn('Net bags', text)
                        self.assertIn('Whole bags', text)
                    elif demand == '#N/A':
                        self.assertIn('Unavailable:#N/A', compact)
                    elif isinstance(demand, float):
                        self.assertIn('1.00E-7', compact)

    def test_unresolved_products_and_withheld_quantities_are_not_treated_as_unused(self):
        for identity, column, product in [('steel_vermiculite', 'B', 'MANDOLITE CP2'),
                                          ('steel_board', 'C', 'PROMATECT 100'),
                                          ('ductwork', 'C', 'CAFCO 300')]:
            schedule = source_model(identity)['schedule']
            inputs = cleared_inputs(identity)
            inputs[schedule['sheet']][column + str(schedule['first_row'])] = product
            data = project_calculator_report(identity, inputs)
            self.assertEqual(data['incomplete_rows'], 1)
            with self.subTest(identity=identity), patch('estimator.calculator_report.project_calculator_report', return_value=data):
                text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(
                    build_calculator_summary_report(identity))).pages)
            self.assertIn('Unresolved material requirements:', text)
            self.assertIn(product + ' (1 schedule item(s))', ' '.join(text.split()))
            self.assertNotIn('No materials are required', text)
        data = deepcopy(blank_projection('ductwork'))
        data['summaries'][0]['rows'][1]['values']['J'] = 1
        with patch('estimator.calculator_report.project_calculator_report', return_value=data):
            text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(
                build_calculator_summary_report('ductwork'))).pages)
        self.assertIn('MONOKOTE', text)
        self.assertIn('Steel rows withheld', ' '.join(text.split()))
        self.assertNotIn('Penetration angles by size and location', text)

    def test_extra_only_board_quantities_and_incomplete_extra_evidence_survive_filtering(self):
        inputs = cleared_inputs('steel_board')
        inputs['EXTRA BOARDS'].update({'A6': 'Extra stock only', 'B6': 'PROMATECT 250', 'C6': 30,
                                       'G6': 0.0000001, 'N7': 'Allowance still under review'})
        data = project_calculator_report('steel_board', inputs)
        self.assertEqual(data['rows'], [])
        self.assertGreater(data['summaries'][0]['rows'][7]['values']['F'], 0)
        with patch('estimator.calculator_report.project_calculator_report', return_value=data):
            text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(
                build_calculator_summary_report('steel_board'))).pages)
        self.assertIn('PROMATECT 250', text)
        self.assertNotIn('TRAFALGAR COREX', text)
        self.assertIn('Extra-board item 1', text)
        self.assertIn('Extra-board item 2', text)
        self.assertIn('Allowance still under review', text)
        self.assertIn('1.00E-7', text)

    def test_pdf_preserves_long_free_text_and_identifier_precision(self):
        inputs = cleared_inputs('steel_board')
        note = 'R3 P250 M12 report 1.2345 <literal> ' + 'Design reference ' * 80
        inputs['CALCULATOR'].update({'A1008': 'Last member R3 P250 M12 1.2345', 'X1008': 'Private calculation detail'})
        inputs['EXTRA BOARDS'].update({'A45': 'Last allowance', 'G45': -1.005, 'H45': 0.14505, 'N45': note})
        before = deepcopy(inputs)
        text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(build_calculator_report('steel_board', inputs))).pages)
        summary = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(build_calculator_summary_report('steel_board', inputs))).pages)
        self.assertIn('Last member R3 P250 M12 1.2345', ' '.join(text.split()))
        self.assertNotIn('Last member', summary)
        self.assertNotIn('Extra-board item', text)
        self.assertIn('Extra-board item 40', summary)
        self.assertIn('R3 P250 M12 report 1.2345 <literal>', ' '.join(summary.split()))
        self.assertIn('14.51%', summary)
        self.assertIn('-1.01', summary)
        self.assertNotIn('Private calculation detail', text)
        self.assertNotIn('Private calculation detail', summary)
        self.assertEqual(inputs, before)
        self.assertEqual(_source_text('steel_board', 'CALCULATOR', 'AI9', 'Ask Promat for P250, report 1.2345 and M12 fixings.'), 'Ask Promat for P250, report 1.2345 and M12 fixings.')
        self.assertIn('Box girth override', _source_text('steel_board', 'CALCULATOR', 'AV9', 'Check V is the INSIDE box girth'))

    def test_wrap_only_has_no_invented_bag_order_and_blank_reports_are_supported(self):
        inputs = cleared_inputs('ductwork')
        original = next(sheet for sheet in source_model('ductwork')['sheets'] if sheet['name'] == 'CALCULATOR')
        inputs['CALCULATOR'].update({column + '1010': original['cells'][column + '13'].get('value') for column in 'BCDEFGHI'})
        data = project_calculator_report('ductwork', inputs)
        self.assertEqual(dict(data['totals'])['Available net spray bags'], 'N/A')
        self.assertEqual(data['rows'][0]['values']['M'], '')
        self.assertEqual(data['rows'][0]['wrap_layer_mm'], 38)
        for identity in ['ductwork', 'steel_vermiculite', 'steel_board']:
            text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(build_calculator_report(identity, cleared_inputs(identity)))).pages)
            self.assertIn('No schedule inputs are entered.', text)
            summary = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(build_calculator_summary_report(identity, cleared_inputs(identity)))).pages)
            self.assertNotIn('used schedule items.', summary)
            self.assertNotIn('Overall schedule totals', summary)
            self.assertNotIn('Full schedule', summary)

    def test_removed_details_do_not_remove_incomplete_last_items_from_pdf(self):
        for identity, cell, value, expected in [
            ('ductwork', 'D1010', 0, 'Product missing'),
            ('steel_vermiculite', 'A1009', 'Final incomplete spray member', 'Final incomplete spray member'),
            ('steel_board', 'A1008', 'Final incomplete board member', 'Final incomplete board member'),
        ]:
            with self.subTest(identity=identity):
                inputs = cleared_inputs(identity)
                sheet = source_model(identity)['schedule']['sheet']
                inputs[sheet][cell] = value
                projected = project_calculator_report(identity, inputs)
                self.assertEqual(len(projected['rows']), 1)
                self.assertEqual(projected['rows'][0]['row'], source_model(identity)['schedule']['last_row'])
                text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(build_calculator_report(identity, inputs))).pages)
                # Narrow schedule cells may wrap within a long word; the full
                # identifier must survive PDF extraction without losing text.
                self.assertIn(''.join(expected.split()), ''.join(text.split()))
                self.assertNotIn('used schedule items.', text)
                for heading in REMOVED_SECTIONS:
                    self.assertNotIn(heading, text)

    def test_thousand_row_spray_schedule_retains_raw_oracle_and_missing_assessment_holds(self):
        identity = 'steel_vermiculite'
        source = next(sheet for sheet in source_model(identity)['sheets'] if sheet['name'] == 'SCHEDULE')
        inputs = cleared_inputs(identity)
        sample = {column: source['cells'].get(column + '10', {}).get('value') for column in 'ABCDEFGHIJKL'}
        for row in range(10, 1010):
            inputs['SCHEDULE'].update({column + str(row): value for column, value in sample.items()})
            inputs['SCHEDULE']['A' + str(row)] = 'Capacity member ' + str(row - 9)
        data = project_calculator_report(identity, inputs)
        native = read_fixture(identity, 'default')['scenarios'][0]['expected']['SCHEDULE']
        self.assertEqual(len(data['rows']), 1000)
        self.assertEqual(data['incomplete_rows'], 1000)
        self.assertEqual(data['rows'][-1]['line'], 1000)
        assert_missing_promat_projection(self, data)
        historical = WorkbookEngine(source_model(identity), inputs)
        for row in data['rows']:
            for column in 'OPRSTU':
                actual = (row['values'][column] if column == 'R' else
                          historical.value('SCHEDULE', column + str(row['row'])))
                self.assertTrue(excel_equal(actual, native[column + '10']))

    def test_steel_locations_and_distinct_line_columns_reach_schedule_only(self):
        for identity, sheet, row, location in [('steel_vermiculite', 'SCHEDULE', 1009, 'AA'),
                                               ('steel_board', 'CALCULATOR', 1008, 'B')]:
            with self.subTest(identity=identity):
                inputs = cleared_inputs(identity)
                inputs[sheet][f'{location}{row}'] = 'North building / level 12 - zone B'
                inputs[sheet][f'A{row}'] = 'LAST-MARK-1000'
                before = deepcopy(inputs)
                data = project_calculator_report(identity, inputs)
                self.assertEqual(len(data['rows']), 1)
                self.assertEqual(data['rows'][0]['line'], 1000)
                self.assertEqual(data['rows'][0]['values'][location], inputs[sheet][f'{location}{row}'])
                text = ' '.join(page.extract_text() for page in PdfReader(BytesIO(build_calculator_report(identity, inputs))).pages)
                self.assertIn('Location', text)
                self.assertIn('1000', text)
                self.assertIn('LAST-MARK-1000', ''.join(text.split()))
                self.assertIn('Northbuilding/level12-zoneB', ''.join(text.split()))
                summary = ' '.join(page.extract_text() for page in PdfReader(BytesIO(build_calculator_summary_report(identity, inputs))).pages)
                self.assertNotIn('LAST-MARK-1000', summary)
                self.assertEqual(inputs, before)

    def test_numeric_marks_and_locations_keep_identifier_digits_in_pdf(self):
        for identity, location in [('steel_vermiculite', 'AA'), ('steel_board', 'B')]:
            with self.subTest(identity=identity):
                inputs = cleared_inputs(identity)
                schedule = source_model(identity)['schedule']
                row, sheet = schedule['last_row'], schedule['sheet']
                inputs[sheet][f'A{row}'] = 123.456789
                inputs[sheet][f'{location}{row}'] = 987.654321
                before = deepcopy(inputs)
                payload = build_calculator_report(identity, inputs)
                text = ''.join(''.join(page.extract_text().split()) for page in PdfReader(BytesIO(payload)).pages)
                self.assertIn('123.456789', text)
                self.assertIn('987.654321', text)
                self.assertNotIn('123.46', text)
                self.assertNotIn('987.65', text.replace('987.654321', ''))
                self.assertEqual(inputs, before)

    def test_invalid_input_types_and_reference_cell_writes_fail_before_reporting(self):
        for inputs in [{'CALCULATOR': {'K11': 3}}, {'CALCULATOR': {'D11': True}}, {'CALCULATOR': {'D11': 10 ** 400}}]:
            for builder in (build_calculator_report, build_calculator_summary_report):
                with self.assertRaises(ValidationError):
                    builder('ductwork', inputs)

    def test_project_details_are_literal_complete_and_do_not_change_report_data(self):
        details = {'project_no': 'CF-1000 <reference> & ' + 'P' * 70 + ' PROJECT END',
                   'client': 'Client <b>literal</b> & ' + 'C' * 160 + ' CLIENT END',
                   'site_address': 'Site address <literal> & ' + 'S' * 260 + ' ADDRESS END'}
        original = deepcopy(details)
        for identity in ('steel_vermiculite', 'steel_board', 'ductwork'):
            data = project_calculator_report(identity, {})
            before = deepcopy(data)
            for builder in (build_calculator_report, build_calculator_summary_report):
                with self.subTest(identity=identity, builder=builder.__name__), patch(
                        'estimator.calculator_report.project_calculator_report', return_value=data):
                    reader = PdfReader(BytesIO(builder(identity, {}, project_details=details)))
                    text = ''.join(''.join(page.extract_text().split()) for page in reader.pages)
                    for value in details.values():
                        self.assertIn(''.join(value.split()), text)
                    self.assertNotIn('Notrecorded', text)
                    self.assertEqual(data, before)
                    self.assertEqual(details, original)


if __name__ == '__main__':
    unittest.main()
