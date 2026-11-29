"""Exercise the printed table precision, report citation and unavailable result in both downloads."""
from io import BytesIO
from math import ceil
from typing import NamedTuple
import unittest

from openpyxl import load_workbook
from pypdf import PdfReader

from estimator import pyrocrete60
from estimator.calculator_inspections import inspection_calculator_rows
from estimator.calculator_register import build_calculator_register
from estimator.calculator_report import build_calculator_report, build_calculator_summary_report, project_calculator_report
from tests.test_calculator_report import cleared_inputs


class Correction(NamedTuple):
    table: int
    page: int
    exposure: str
    temperature: int
    factor: int
    period: int
    printed: float
    estimate: float


CORRECTIONS = (
    Correction(18, 25, 'I/H or re-entrant beam - 4 sides (web depth verified)', 500, 225, 60, 11.9, 19.9),
    Correction(38, 45, 'RHS/SHS/CHS column - 4 sides', 500, 225, 60, 14.6, 24.6),
    Correction(39, 46, 'RHS/SHS/CHS column - 4 sides', 550, 95, 210, 398.6, 39.6),
)


class PyrocreteDownloadTests(unittest.TestCase):
    def test_material_summary_uses_project_yield(self):
        calculator = 'steel_vermiculite'
        inputs = cleared_inputs(calculator)
        inputs['SETTINGS'] = {'D573': 20, 'D574': None, 'D575': 400}
        inputs['SCHEDULE'].update({'B10': pyrocrete60.PRODUCT, 'C10': 'Re-entrant - 3 sides',
                                   'D10': 500, 'E10': 'Hp/A', 'G10': 195, 'H10': 120, 'L10': 10})
        register = load_workbook(BytesIO(build_calculator_register(calculator, inputs)), read_only=True)
        notices = ' '.join(str(row[0]) for row in register['Summary'].values)
        self.assertIn('0.05 m³/bag (20 kg/bag)', notices)
        self.assertNotIn('15 kg bags', notices)

    def test_named_section_lookup_is_carried_to_the_schedule_report(self):
        calculator = 'steel_vermiculite'
        inputs = cleared_inputs(calculator)
        inputs['SCHEDULE'].update({'A10': 'B17', 'B10': pyrocrete60.PRODUCT,
                                   'C10': 'I/H or re-entrant beam - 3 sides, concrete slab',
                                   'D10': 500, 'E10': 'Section', 'F10': '1200WB278',
                                   'H10': 120, 'L10': 10})
        row, = project_calculator_report(calculator, inputs)['rows']
        self.assertEqual(row['values']['O'], 22.5)
        self.assertEqual(row['values']['P'], 22.5)
        self.assertEqual(row['report_references'], [{'label': 'FC20361-01-3', 'url': None}])
        self.assertIn('95 m⁻¹', row['assessment_source'])

    def test_next_higher_row_is_exported_as_an_estimate_and_inspections_retain_its_source(self):
        calculator = 'steel_vermiculite'
        inputs = cleared_inputs(calculator)
        cases = (
            ('Section', '410UB54', None, 'I/H or re-entrant beam - 3 sides, concrete slab', 120, 29.3, 8, 15),
            ('Hp/A', None, 224, 'RHS/SHS/CHS column - 4 sides', 60, 24.6, 38, 45),
        )
        for i, (method, section, factor, exposure, period, _, _, _) in enumerate(cases, 10):
            fields = {'A': f'Section {i}', 'B': pyrocrete60.PRODUCT, 'C': exposure, 'D': 500,
                      'E': method, 'F': section, 'G': factor, 'H': period, 'L': 10}
            inputs['SCHEDULE'].update({f'{col}{i}': value for col, value in fields.items()})
        projection = project_calculator_report(calculator, inputs)
        inspections = inspection_calculator_rows(calculator, inputs, [10, 11])
        with BytesIO(build_calculator_register(calculator, inputs)) as stream:
            workbook = load_workbook(stream)
            sheet = workbook['Schedule']
            headers = {cell.value: cell.column for cell in sheet[5]}
            for i, (_, _, _, _, _, thickness, table, page) in enumerate(cases):
                row = projection['rows'][i]
                self.assertTrue(row['complete'])
                self.assertIn(row['values']['O'], ('', None))
                self.assertEqual(row['values']['P'], thickness)
                self.assertIsNone(sheet.cell(6+i, headers['Published thickness (mm)']).value)
                self.assertEqual(sheet.cell(6+i, headers['Estimating thickness (mm)']).value, thickness)
                citation = sheet.cell(6+i, headers['Report']).value
                self.assertEqual(citation, 'FC20361-01-3')
                self.assertIn(f'Table {table}, p{page}', row['assessment_source'])
                self.assertLessEqual(len(row['calculation_notes']), 40)
                inspection = inspections['rows'][i]
                self.assertEqual(inspection['required_thickness'], 'N / A')
                self.assertEqual(inspection['report'], citation)
            summary = ' '.join(str(row[0]) for row in workbook['Summary'].values if row[0])
            self.assertIn('BRANZ printed 14.6 mm', summary)
            self.assertNotIn('BRANZ printed 11.9 mm', summary)
            workbook.close()
        pdf = PdfReader(BytesIO(build_calculator_report(calculator, inputs)))
        pdf_text = ' '.join(' '.join(page.extract_text().lower().split()) for page in pdf.pages)
        self.assertIn('29.3', pdf_text)
        self.assertNotIn('29.3 (next higher factor)', pdf_text)
        self.assertIn('24.6', pdf_text)
        self.assertNotIn('24.6 (next higher factor', pdf_text)

    def test_printed_corrected_and_held_cells_have_distinct_export_bases(self):
        calculator = 'steel_vermiculite'
        inputs = cleared_inputs(calculator)
        for row, exposure, temperature, factor, period in (
            (10, 'I/H or re-entrant beam - 3 sides, concrete slab (web depth verified)', 300, 75, 150),
            (11, 'RHS/SHS/CHS column - 4 sides', 550, 95, 210),
            (12, 'I/H or re-entrant beam - 4 sides (web depth verified)', 500, 400, 240),
        ):
            values = {'A': f'Pyrocrete sample {row}', 'B': pyrocrete60.PRODUCT, 'C': exposure,
                      'D': temperature, 'E': 'Hp/A', 'G': factor, 'H': period, 'L': 10}
            inputs['SCHEDULE'].update({f'{col}{row}': value for col, value in values.items()})

        projection = project_calculator_report(calculator, inputs)
        valid, corrected, blank = projection['rows']
        label = 'FC20361-01-3'
        corrected_label = 'FC20361-01-3'
        self.assertEqual(valid['values']['O'], 35.0)
        self.assertEqual(valid['report_references'], [{'label': label, 'url': None}])
        self.assertEqual(projection['assessment_evidence']['source_report_sha256'], pyrocrete60.REPORT_SHA256)
        self.assertTrue(blank['result_unavailable'])
        self.assertIn('BLANK', blank['values']['V'])
        self.assertTrue(valid['complete'])
        self.assertTrue(corrected['complete'])
        self.assertIn(corrected['values']['O'], ('', None))
        self.assertEqual(corrected['values']['P'], 39.6)
        self.assertEqual(corrected['report_references'], [{'label': corrected_label, 'url': None}])
        self.assertFalse(blank['complete'])
        self.assertEqual(projection['incomplete_rows'], 1)
        printed_net_bags = 10 * (35.0 / 1000) / 0.046875
        corrected_net_bags = 10 * (39.6 / 1000) / 0.046875
        expected_net_bags = printed_net_bags + corrected_net_bags
        self.assertAlmostEqual(valid['values']['T'], printed_net_bags)
        self.assertAlmostEqual(corrected['values']['T'], corrected_net_bags)
        self.assertIn(blank['values']['T'], ('', None))
        product_total = next(record['values'] for record in projection['summaries'][0]['rows']
                             if record['values']['A'] == pyrocrete60.PRODUCT)
        self.assertAlmostEqual(product_total['E'], expected_net_bags)
        self.assertEqual(product_total['G'], 'INCOMPLETE')
        self.assertIn('INCOMPLETE', product_total['I'])
        self.assertEqual(dict(projection['totals'])['Available pooled whole bags (incomplete products excluded)'], 0)

        register = load_workbook(BytesIO(build_calculator_register(calculator, inputs)))
        sheet = register['Schedule']
        headers = {cell.value: cell.column for cell in sheet[5]}
        thickness = headers['Published thickness (mm)']
        self.assertEqual(sheet.cell(6, thickness).value, 35.0)
        self.assertEqual(sheet.cell(6, thickness).number_format, '0.0')
        self.assertEqual(sheet.cell(6, headers['Report']).value, label)
        self.assertIn(sheet.cell(6, headers['Calculation Notes']).value, (None, ''))
        self.assertIsNone(sheet.cell(7, thickness).value)
        estimating = headers['Estimating thickness (mm)']
        self.assertEqual(sheet.cell(7, estimating).value, 39.6)
        self.assertEqual(sheet.cell(7, estimating).number_format, '0.0')
        self.assertEqual(sheet.cell(7, headers['Report']).value, corrected_label)
        self.assertEqual(sheet.cell(8, thickness).value, 'N / A')
        product_row = next(row for row in register['Summary'].values if row[0] == pyrocrete60.PRODUCT)
        self.assertAlmostEqual(product_row[4], expected_net_bags)
        self.assertEqual(product_row[6], 'INCOMPLETE')
        pdf = PdfReader(BytesIO(build_calculator_report(calculator, inputs)))
        text = ' '.join(' '.join(page.extract_text().split()) for page in pdf.pages)
        self.assertRegex(text, r'\b35\.0\b')
        self.assertIn('FC20361-01-3', text)
        self.assertIn('N / A', text)
        self.assertNotRegex(text, r'39\.6\s*\(user correction\)')
        summary = PdfReader(BytesIO(build_calculator_summary_report(calculator, inputs)))
        summary_text = ' '.join(' '.join(page.extract_text().split()) for page in summary.pages)
        self.assertRegex(summary_text, r'16\.00\s+INCOMPLETE')
        excel_text = ' '.join(str(row[0]) for row in register['Summary'].values if row[0])
        for source, content in [('material PDF', summary_text), ('Excel Summary', excel_text)]:
            with self.subTest(source=source):
                notice = content.lower()
                for term in ('theoretical', '3.2 kg/m', '10 mm', '15 kg'):
                    self.assertIn(term, notice)
                self.assertRegex(notice, r'\b(?:p\.?|page)\s*37\b')

        inspections = inspection_calculator_rows(calculator, inputs, [10, 11, 12])
        published, estimate_only, held = inspections['rows']
        self.assertEqual(published['required_thickness'], '35')
        self.assertEqual(estimate_only['required_thickness'], 'N / A')
        self.assertEqual(estimate_only['report'], corrected_label)
        self.assertIn('39.6 mm', inspections['notes'][str(estimate_only['line'])])
        self.assertEqual(held['required_thickness'], 'N / A')

    def test_exports_disclose_only_corrections_used_in_the_schedule(self):
        calculator = 'steel_vermiculite'
        # The first two cells deliberately have identical factor, time and
        # temperature. Their shape classes select different printed tables.
        for used in ((CORRECTIONS[0],), (CORRECTIONS[1],), (CORRECTIONS[2],), (*CORRECTIONS, CORRECTIONS[0])):
            with self.subTest(tables=[case.table for case in used]):
                inputs = cleared_inputs(calculator)
                for row, case in enumerate(used, 10):
                    cells = {'A': f'Table {case.table} member', 'B': pyrocrete60.PRODUCT,
                             'C': case.exposure, 'D': case.temperature, 'E': 'Hp/A',
                             'G': case.factor, 'H': case.period, 'L': 10}
                    inputs['SCHEDULE'].update({f'{col}{row}': value for col, value in cells.items()})
                register = load_workbook(BytesIO(build_calculator_register(calculator, inputs)))
                sheet = register['Schedule']
                columns = {cell.value: cell.column for cell in sheet[5]}
                inspections = inspection_calculator_rows(calculator, inputs, list(range(10, 10 + len(used))))
                for row, case in enumerate(used, 6):
                    label = 'FC20361-01-3'
                    self.assertIsNone(sheet.cell(row, columns['Published thickness (mm)']).value)
                    thickness = sheet.cell(row, columns['Estimating thickness (mm)'])
                    self.assertEqual((thickness.value, thickness.number_format), (case.estimate, '0.0'))
                    self.assertEqual(sheet.cell(row, columns['Report']).value, label)
                    inspection = inspections['rows'][row - 6]
                    self.assertEqual((inspection['required_thickness'], inspection['report']), ('N / A', label))
                    for notes in (sheet.cell(row, columns['Calculation Notes']).value,
                                  inspections['notes'][str(inspection['line'])]):
                        self.assertIn(f'{case.estimate} mm', notes)
                        self.assertIn(f'{case.printed} mm', notes)
                summary_text = ' '.join(str(row[0]) for row in register['Summary'].values if row[0])
                summary = PdfReader(BytesIO(build_calculator_summary_report(calculator, inputs)))
                pdf_text = ' '.join(' '.join(page.extract_text().split()) for page in summary.pages)
                schedule = PdfReader(BytesIO(build_calculator_report(calculator, inputs)))
                schedule_text = ' '.join(' '.join(page.extract_text().split()) for page in schedule.pages)
                for output in (summary_text, pdf_text):
                    for case in CORRECTIONS:
                        notice = f'Table {case.table} (p. {case.page})'
                        if case in used:
                            self.assertEqual(output.count(notice), 1)
                            self.assertIn(f'{case.estimate} mm', output)
                            self.assertIn(f'{case.printed} mm', output)
                        else:
                            self.assertNotIn(f'Table {case.table}', output)
                            self.assertNotIn(f'{case.printed} mm', output)
                for case in used:
                    self.assertIn(f'{case.estimate}', schedule_text)
                    self.assertNotIn(f'{case.estimate} (user correction)', schedule_text)
                total = next(row for row in register['Summary'].values if row[0] == pyrocrete60.PRODUCT)
                expected = sum(10 * case.estimate / 1000 / 0.046875 for case in used)
                self.assertAlmostEqual(total[4], expected)
                self.assertEqual(total[6], ceil(expected))

    def test_complete_register_pools_fractional_bags_before_rounding_and_waste(self):
        calculator = 'steel_vermiculite'
        inputs = cleared_inputs(calculator)
        for row in (10, 11):
            cells = {'A': f'Beam {row}', 'B': pyrocrete60.PRODUCT,
                     'C': 'I/H or re-entrant beam - 3 sides, concrete slab (web depth verified)',
                     'D': 300, 'E': 'Hp/A', 'G': 75, 'H': 15, 'L': 1}
            inputs['SCHEDULE'].update({f'{col}{row}': value for col, value in cells.items()})
        for waste, total in ((None, 1), (.25, 2)):
            with self.subTest(waste=waste):
                inputs['SETTINGS'] = {'D576': waste}
                data = project_calculator_report(calculator, inputs)
                self.assertEqual(data['incomplete_rows'], 0)
                self.assertEqual([row['values']['U'] for row in data['rows']], [1, 1])
                register = load_workbook(BytesIO(build_calculator_register(calculator, inputs)))
                order = next(row for row in register['Summary'].values if row[0] == pyrocrete60.PRODUCT)
                self.assertAlmostEqual(order[4], 2 * (19.6 / 1000) / 0.046875)
                self.assertEqual(order[5], waste or 0)
                self.assertEqual(order[6], total)

    def test_other_spray_summary_does_not_show_pyrocrete_consumption(self):
        calculator = 'steel_vermiculite'
        inputs = cleared_inputs(calculator)
        inputs['SCHEDULE'].update(A10='Other spray', B10='CAFCO 300')
        register = load_workbook(BytesIO(build_calculator_register(calculator, inputs)))
        workbook_text = ' '.join(str(row[0]) for row in register['Summary'].values if row[0])
        self.assertNotIn('3.2 kg/m', workbook_text)
        pdf = PdfReader(BytesIO(build_calculator_summary_report(calculator, inputs)))
        self.assertNotIn('3.2 kg/m', ' '.join(page.extract_text() for page in pdf.pages))

    def test_table_8_values_stay_published_on_export_and_inspection(self):
        calc = 'steel_vermiculite'
        inputs = cleared_inputs(calc)
        for row, factor in ((10, 175), (11, 180)):
            cells = {'A': f'Beam {row}', 'B': pyrocrete60.PRODUCT,
                     'C': 'I/H or re-entrant beam - 3 sides, concrete slab (web depth verified)',
                     'D': 500, 'E': 'Hp/A', 'G': factor, 'H': 105, 'L': 1}
            inputs['SCHEDULE'].update({f'{col}{row}': value for col, value in cells.items()})
        register = load_workbook(BytesIO(build_calculator_register(calc, inputs)))
        sheet = register['Schedule']
        headers = {cell.value: cell.column for cell in sheet[5]}
        self.assertNotIn('Estimating thickness (mm)', headers)
        published = headers['Published thickness (mm)']
        self.assertEqual([sheet.cell(row, published).value for row in (6, 7)], [26.9, 26.2])
        label = 'FC20361-01-3'
        inspected = inspection_calculator_rows(calc, inputs, [10, 11])['rows']
        self.assertEqual([(row['required_thickness'], row['report']) for row in inspected],
                         [('26.9', label), ('26.2', label)])
