"""Separate composer persistence and source-based whole-schedule presentation."""

from copy import deepcopy
from datetime import datetime, timezone
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from openpyxl import load_workbook
from PIL import Image as PILImage
from pypdf import PdfReader
from reportlab.pdfbase.pdfmetrics import stringWidth

from estimator.catalog import ValidationError
from estimator.excel_engine import FormulaError, column_number
from estimator.penetration_breakdown import schedule_breakdown
from estimator.penetration_calculator import (
    PenetrationEngine, SUMMARY_COLUMNS, calculate, definition, engine_for_draft,
    normalize_composer, normalize_draft, source_model,
)
from estimator.penetration_report import build_penetration_register, render_penetration_pdf
from estimator.pdf_fonts import FONT_BOLD
from estimator.reference_library import ReferenceLibrary, ReferenceNotFound
from estimator.project_file import export_project, load_project_bytes
from estimator.storage import Store


class PenetrationScheduleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        cls.store = Store(Path(cls.temporary.name) / 'projects.sqlite3')
        cls.spec = definition({})

    @classmethod
    def tearDownClass(cls):
        cls.temporary.cleanup()

    def options(self, column):
        return next(field['options'] for field in self.spec['row_fields'] if field['column'] == column)

    def mixed_schedule(self):
        return {'globals': {'J': 'Yes', 'K': 2.1234567890123, 'L': .15, 'M': .2}, 'rows': [
            {'id': f'item-{index}', 'inputs': {
                'O': index + 2, 'T': f'Service Ø65 – {index}', 'W': self.options('W')[index],
                'X': self.options('X')[index], 'AA': self.options('AA')[index],
                'AW': 600, 'AX': 450, 'AY': 1, 'AZ': .1,
                'AL': 65, 'AM': 300, 'AN': 1, 'AO': .15,
                'P': 'Concrete wall', 'Q': 'Standard', 'R': 'Standard',
            }} for index in range(2)]}

    def test_empty_schedule_keeps_globals_but_has_no_template_or_fixed_charges(self):
        draft = {'globals': {'J': 'Yes', 'K': 7.25, 'L': .35, 'M': .45}, 'rows': []}
        before_source = deepcopy(source_model())
        result = calculate(draft)
        self.assertEqual(result['draft'], normalize_draft(draft))
        self.assertEqual(result['rows'], [])
        self.assertEqual(result['errors'], [])
        self.assertTrue(all(value == 0 for value in result['summary'].values()))
        self.assertEqual(result['summary_cells'], dict.fromkeys(SUMMARY_COLUMNS, 0))
        self.assertTrue(all(value == 0 for value in result['breakdown_cells'].values()))
        table = result['schedule_breakdown']
        self.assertEqual(table['totals'], {'material_costs': 0, 'labour_costs': 0, 'task_hours': 0})
        for row in table['rows']:
            self.assertEqual(row['unit_prices'], [])
            self.assertEqual(row['material_quantities'], [])
            self.assertEqual([row[key] for key in ('material_costs', 'labour_costs', 'task_hours')], [0, 0, 0])
        self.assertTrue(all(not group['rows'] for group in table['source_groups']))
        engine, normalized = engine_for_draft(draft)
        self.assertEqual(normalized['rows'], [])
        self.assertEqual(engine.value('CALC', 'D2'), 0)
        self.assertIsNone(engine.value('CALC', 'T4'))
        self.assertEqual(source_model(), before_source)

    def test_empty_exports_have_no_pricing_or_invented_line(self):
        result = calculate({'globals': {'J': 'Yes', 'K': 10}, 'rows': []})
        workbook = load_workbook(BytesIO(build_penetration_register(result, result['definition'], {})))
        self.assertFalse(any(row[0].value for row in workbook['Schedule'].iter_rows(min_row=5)))
        summary_values = {row[0].value: row[1].value for row in workbook['Summary'].iter_rows()}
        for name in ('Labour', 'Materials', 'Grand total'):
            self.assertNotIn(name, summary_values)
        pdf = PdfReader(BytesIO(render_penetration_pdf(result, result['definition'], {})))
        text = '\n'.join(page.extract_text() for page in pdf.pages)
        self.assertIn('Schedule', text)
        self.assertNotIn('Line 1', text)
        self.assertNotIn('Pair Coil Bundle', text)

    def test_download_date_and_red_centered_schedule_title_are_on_the_first_page(self):
        source = self.mixed_schedule()
        source['rows'] = [{**source['rows'][0], 'id': f'line-{number}'} for number in range(40)]
        result = calculate(source)
        instant = datetime(2026, 1, 1, 15, 20, tzinfo=timezone.utc)
        with patch('estimator.date_display.datetime') as clock:
            clock.now.side_effect = instant.astimezone
            payload = render_penetration_pdf(result, result['definition'], {'site_address': '10 Test Street'})
        pdf = PdfReader(BytesIO(payload))
        title = 'FIRESTOPPING SCHEDULE'
        first = pdf.pages[0]
        self.assertGreater(len(pdf.pages), 1)
        positions, colors = [], []
        fill = None

        def track_fill(operator, operands, current_matrix, text_matrix):
            nonlocal fill
            if operator == b'rg':
                fill = tuple(round(float(value) * 255) for value in operands)

        def track_title(text, current_matrix, text_matrix, font, size):
            if text.strip() == title:
                positions.append(tuple(text_matrix[4:6]))
                colors.append(fill)

        first_text = first.extract_text(visitor_operand_before=track_fill, visitor_text=track_title)
        self.assertIn('Site Address 10 Test Street Date 02/01/2026', ' '.join(first_text.split()))
        self.assertEqual(len(positions), 1)
        self.assertEqual(colors, [(189, 0, 24)])
        x, y = positions[0]
        self.assertAlmostEqual(x + stringWidth(title, FONT_BOLD, 16) / 2, float(first.mediabox.width) / 2, places=2)
        self.assertAlmostEqual(y, float(first.mediabox.height) - 43, places=2)
        self.assertTrue(all(title not in page.extract_text() for page in pdf.pages[1:]))

    def test_pdf_and_excel_schedules_include_entered_dimensions_frl_orientation_without_prices(self):
        source = self.mixed_schedule()
        source['rows'][0]['inputs'].update({'M': 'Wall', 'N': '-/120/120', 'AI': 9876.54, 'AJ': 8765.43})
        source['rows'][1]['inputs'].update({'M': 'Floor', 'N': '-/60/60', 'AL': None, 'AQ': 450, 'AR': 100})
        result = calculate(source)
        before = deepcopy(result)
        pdf = PdfReader(BytesIO(render_penetration_pdf(result, result['definition'], {})))
        text = ' '.join(' '.join(page.extract_text() for page in pdf.pages).split())
        for value in ('Service size', 'Orientation', 'FRL', '65 mm', '450 mm wide', '100 mm deep', 'Wall', 'Floor', '-/120/120', '-/60/60'):
            self.assertIn(value, text)
        for value in ('$', 'Grand total', 'Item total', '9876.54', '8765.43'):
            self.assertNotIn(value, text)
        workbook = load_workbook(BytesIO(build_penetration_register(result, result['definition'], {})))
        headers = [cell.value for cell in workbook['Schedule'][4]]
        self.assertEqual(headers, ['Line', 'Service', 'Quantity', 'FRL', 'Service size', 'Orientation', 'Substrate', 'Report'])
        self.assertEqual(workbook['Schedule']['E5'].value, '65 mm')
        self.assertEqual(workbook['Schedule']['F6'].value, 'Floor')
        for sheet in workbook:
            for row in sheet:
                for cell in row:
                    self.assertNotIn('$', cell.number_format)
                    self.assertNotIn(cell.value, (9876.54, 8765.43, 'Grand total', 'ITEM TOTAL', 'Labour Price ($)'))
        self.assertEqual(result, before)

    def test_pdf_schedule_embeds_linked_source_thumbnail_and_tolerates_missing_images(self):
        result = calculate(self.mixed_schedule())
        result['draft']['rows'][0]['library_item_id'] = 'linked-source'
        source = BytesIO()
        PILImage.new('RGB', (320, 180), '#c62828').save(source, format='PNG')

        class Library(ReferenceLibrary):
            calls = []

            def __init__(self):
                super().__init__(Path(self_path) / 'missing-reference-library')

            def diagram_asset(self, key, thumbnail):
                self.calls.append((key, thumbnail))
                return source.getvalue(), 'image/png', 'source.png'

            def diagram_contact(self, key):
                return 'https://example.com/manufacturer'

        self_path = self.temporary.name
        library = Library()
        before = deepcopy(result)
        pdf = PdfReader(BytesIO(render_penetration_pdf(result, result['definition'], {}, library=library)))
        self.assertEqual(library.calls, [('linked-source', True)])
        text = '\n'.join(page.extract_text() for page in pdf.pages)
        self.assertIn('Illustration', text)
        self.assertNotIn('Contact the manufacturer', text)
        links = [link.get_object().get('/A', {}).get('/URI') for page in pdf.pages for link in page.get('/Annots', [])]
        self.assertNotIn('https://example.com/manufacturer', links)
        images = [asset.get_object() for page in pdf.pages
                  for asset in page['/Resources']['/XObject'].values()]
        self.assertTrue(any(image.get('/Subtype') == '/Image' and image.get('/Width') == 320
                            and image.get('/Height') == 180 for image in images))
        self.assertEqual(result, before)

        library.diagram_asset = lambda key, thumbnail: (_ for _ in ()).throw(ReferenceNotFound())
        missing = render_penetration_pdf(result, result['definition'], {}, library=library)
        self.assertIn('Illustration', '\n'.join(page.extract_text()
            for page in PdfReader(BytesIO(missing)).pages))

    def test_schedule_page_breaks_have_one_header_with_body_and_preserve_long_rows(self):
        spec = {'row_fields': [{'column': column} for column in ('K', 'O', 'P')],
                'output_fields': [{'column': column, 'format': 'currency'} for column in ('F', 'G', 'H')]}
        source = BytesIO()
        PILImage.new('RGB', (320, 180), '#c62828').save(source, format='PNG')

        self_path = self.temporary.name

        class Library(ReferenceLibrary):
            def __init__(self):
                super().__init__(Path(self_path) / 'missing-reference-library')
                self.calls = []

            def diagram_asset(self, key, thumbnail):
                self.calls.append((key, thumbnail))
                return source.getvalue(), 'image/png', 'source.png'

        for long_lines in (28, 70):
            rows, draft_rows = [], []
            for index, lines in enumerate((1, 1, long_lines), 1):
                service = '\n'.join(f'ROW{index}-TOKEN{line}-DETAILS' for line in range(lines))
                rows.append({'id': str(index), 'inputs': {'K': service, 'O': 1.234567890123,
                            'P': 'Concrete wall'}, 'outputs': {'F': 1.234567890123,
                            'G': 2.345678901234, 'H': 3.456789012345}})
                draft_rows.append({'id': str(index), 'inputs': {}, 'library_item_id': f'source-{index}'})
            result = {'summary': {'labour': 3.456789012345, 'materials': 7.036,
                      'grand_total': 10.493, 'total_days': .012345678901},
                      'rows': rows, 'draft': {'globals': {}, 'rows': draft_rows}, 'errors': []}
            before = deepcopy(result)
            library = Library()
            with self.subTest(long_lines=long_lines):
                pdf = PdfReader(BytesIO(render_penetration_pdf(result, spec, {}, library=library)))
                texts = [page.extract_text() for page in pdf.pages]
                # Portrait A4 fits the 28-line case on one page; the longer
                # case must still exercise continuation-page headers.
                self.assertGreaterEqual(len(texts), 1)
                if long_lines == 70:
                    self.assertGreater(len(texts), 1)
                for text in texts:
                    self.assertEqual(sum(line.strip() == 'Line' for line in text.splitlines()), 1)
                    self.assertIn('ROW', text)
                compact = ''.join(''.join(texts).split())
                for index, lines in enumerate((1, 1, long_lines), 1):
                    for line in range(lines):
                        self.assertEqual(compact.count(f'ROW{index}-TOKEN{line}-DETAILS'), 1)
                self.assertEqual(library.calls, [(f'source-{index}', True) for index in range(1, 4)])
                images = [asset.get_object() for page in pdf.pages
                          for asset in page['/Resources']['/XObject'].values()]
                self.assertTrue(any(image.get('/Subtype') == '/Image' and image.get('/Width') == 320
                                    and image.get('/Height') == 180 for image in images))
                self.assertEqual(result, before)

    def test_composer_and_schedule_defaults_are_independent(self):
        spec = definition({})
        self.assertEqual(spec['schedule_defaults']['rows'], [])
        self.assertEqual(len(spec['defaults']['rows']), 1)
        spec['schedule_defaults']['globals']['K'] = 3
        self.assertIsNone(spec['defaults']['globals']['K'])
        self.assertEqual(len(normalize_draft(None)['rows']), 1)  # historical API default
        for invalid in (None, {'rows': []}, {'rows': [{'id': 'a'}, {'id': 'b'}]}):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                normalize_composer(invalid)

    def test_project_round_trip_preserves_independent_drafts_and_frozen_configuration(self):
        composer = deepcopy(self.spec['defaults'])
        composer['globals'].update(J='Yes', K=9.876543210987, L=.333, M=.777)
        composer['rows'][0]['inputs'].update(T='Ø65 未保存', O=0, AL=None, AI=12.345678901234,
                                           W='Historical labour selection')
        for draft in (self.spec['schedule_defaults'], self.mixed_schedule()):
            with self.subTest(rows=len(draft['rows'])):
                request = {'estimate': {'configuration': {'inventory': {'0': {'sales_price': 123.456789}}}},
                           'penetration': {'draft': deepcopy(draft), 'composer': deepcopy(composer)}}
                original = deepcopy(request)
                payload = export_project(self.store, request)
                loaded = load_project_bytes(self.store, payload)
                self.assertEqual(loaded['penetration'], {'source_sha256': self.spec['source_sha256'],
                                 'draft': normalize_draft(draft),
                                 'composer': normalize_composer(composer)})
                self.assertEqual(request, original)
                before = calculate(draft, loaded['estimate']['configuration'])
                self.store.save_configuration({'inventory': {'0': {'sales_price': 876.54321}}})
                again = load_project_bytes(self.store, payload)
                self.assertEqual(again['estimate']['configuration'], loaded['estimate']['configuration'])
                self.assertEqual(calculate(again['penetration']['draft'], again['estimate']['configuration']), before)

    def test_legacy_snapshot_keeps_schedule_without_making_it_a_composer(self):
        draft = self.mixed_schedule()
        payload = export_project(self.store, {'estimate': {}, 'penetration': {'draft': draft}})
        self.assertEqual(load_project_bytes(self.store, payload)['penetration'],
                         {'source_sha256': self.spec['source_sha256'],
                          'draft': normalize_draft(draft)})

    def test_project_rejects_invalid_composer_and_source_version(self):
        valid = json.loads(export_project(self.store, {'estimate': {}, 'penetration': {
            'draft': self.spec['schedule_defaults'], 'composer': self.spec['defaults']}}))
        for replacement in (None, {'rows': []}, {'rows': [{'id': 'a'}, {'id': 'b'}]},
                            {'rows': [{'id': 'a', 'inputs': {'H': 5}}]},
                            {'rows': [{'id': 'a', 'inputs': {'AL': '65'}}]}):
            invalid = deepcopy(valid)
            invalid['penetration']['composer'] = replacement
            with self.subTest(composer=replacement), self.assertRaises(ValidationError):
                load_project_bytes(self.store, json.dumps(invalid).encode())
        invalid = deepcopy(valid)
        invalid['penetration']['source_sha256'] = '0' * 64
        with self.assertRaisesRegex(ValidationError, 'different Firestopping'):
            load_project_bytes(self.store, json.dumps(invalid).encode())

    def test_mixed_products_keep_distinct_prices_quantities_and_per_line_multipliers(self):
        draft = self.mixed_schedule()
        before = deepcopy(draft)
        result = calculate(draft)
        self.assertEqual(result['errors'], [])
        table = result['schedule_breakdown']
        self.assertEqual(table['totals'], {'material_costs': result['summary']['materials'],
                         'labour_costs': result['summary']['labour'], 'task_hours': result['summary']['labour_hours']})
        by_task = {row['label']: row for row in table['rows']}
        board = by_task['Board']
        self.assertEqual([item['product'] for item in board['unit_prices']], self.options('X')[:2])
        self.assertEqual([item['value'] for item in board['unit_prices']],
                         [row['outputs']['CX'] for row in result['rows']])
        self.assertEqual([item['row_ids'] for item in board['unit_prices']], [['item-0'], ['item-1']])
        for item in board['material_quantities']:
            self.assertEqual(len(item['row_ids']), 1)
            row = next(row for row in result['rows'] if row['id'] == item['row_ids'][0])
            self.assertEqual(item['value'], row['outputs'][item['column']] * row['inputs']['O'])
            self.assertEqual(item['product'], row['inputs']['X'])
            self.assertIn(item['product'], item['label'])
        for key in ('material_costs', 'labour_costs', 'task_hours'):
            self.assertAlmostEqual(sum(row[key] for row in table['rows']), table['totals'][key], places=9)
        for group in table['source_groups']:
            self.assertEqual([row['label'] for row in group['rows']], ['Line 1', 'Line 2'])
            for line in group['rows']:
                row = next(row for row in result['rows'] if row['id'] == line['row_id'])
                self.assertTrue(all(value['value'] == row['outputs'][value['column']] for value in line['values']))
        no_travel = deepcopy(draft)
        no_travel['globals']['K'] = None
        without = calculate(no_travel)
        source_lists = next(sheet for sheet in source_model()['sheets'] if sheet['name'] == 'LISTS')['cells']
        expected_travel = source_lists['BZ2']['value'] * draft['globals']['K']
        self.assertEqual(result['summary'], without['summary'])
        self.assertIn(result['summary']['travel_lafha'], ('', 0))
        self.assertEqual(draft, before)

    def test_matching_products_deduplicate_prices_and_total_mastic_and_other_quantities(self):
        draft = self.mixed_schedule()
        draft['rows'][0]['inputs'].update(AB=self.options('AB')[0], AC=.5, O=3)
        draft['rows'][1]['inputs'] = deepcopy(draft['rows'][0]['inputs'])
        draft['rows'][1]['inputs'].update(AC=.75, O=4)
        original = deepcopy(draft)
        result = calculate(draft)
        self.assertEqual(result['errors'], [])
        tasks = {row['label']: row for row in result['schedule_breakdown']['rows']}
        for task in ('Additional Labour', 'Register allowance', 'Board', 'Wrap', 'Mastic'):
            self.assertEqual(len(tasks[task]['unit_prices']), 1)
            self.assertEqual(tasks[task]['unit_prices'][0]['row_ids'], ['item-0', 'item-1'])
            self.assertNotIn('Line ', tasks[task]['unit_prices'][0]['label'])
        mastic = tasks['Mastic']['material_quantities']
        self.assertEqual(len(mastic), 1)
        self.assertEqual(mastic[0]['column'], 'AC')
        self.assertEqual(mastic[0]['value'], .5 * 3 + .75 * 4)
        self.assertEqual(mastic[0]['product'], self.options('AB')[0])
        self.assertEqual(mastic[0]['row_ids'], ['item-0', 'item-1'])
        for task in ('Board', 'Wrap'):
            for entry in tasks[task]['material_quantities']:
                expected = sum(row['outputs'][entry['column']] * row['inputs']['O'] for row in result['rows'])
                self.assertEqual(entry['value'], expected)
                self.assertEqual(entry['row_ids'], ['item-0', 'item-1'])
        for row, expected in zip(result['rows'], (1.5, 3)):
            item = next(task for task in row['breakdown']['rows'] if task['label'] == 'Mastic')
            self.assertEqual(item['material_quantities'][0]['value'], expected)
        self.assertEqual(draft, original)

    def test_grouping_keeps_distinct_rates_units_contexts_and_unselected_products(self):
        result = calculate(self.mixed_schedule())
        first, second = result['rows']
        second['inputs']['X'] = first['inputs']['X']
        board1 = next(task for task in first['breakdown']['rows'] if task['label'] == 'Board')
        board2 = next(task for task in second['breakdown']['rows'] if task['label'] == 'Board')
        board1['unit_prices'][0]['value'] = 1.23456789012345
        board2['unit_prices'][0]['value'] = 1.23456789012346
        board1['material_quantities'] = [{'column': 'CJ', 'label': 'Substrate', 'value': .123456789012345, 'units': 'sheets', 'format': 'number'},
                                          {'column': 'CQ', 'label': 'Bulkhead', 'value': 2, 'units': 'sheets', 'format': 'number'}]
        board2['material_quantities'] = [{'column': 'CJ', 'label': 'Substrate', 'value': .234567890123456, 'units': 'sheets', 'format': 'number'},
                                          {'column': 'CJ', 'label': 'Substrate', 'value': 4, 'units': 'm²', 'format': 'number'}]
        original = deepcopy(result)
        board = next(task for task in schedule_breakdown(result)['rows'] if task['label'] == 'Board')
        self.assertEqual([item['value'] for item in board['unit_prices']], [1.23456789012345, 1.23456789012346])
        self.assertEqual([item['value'] for item in board['material_quantities']],
                         [.123456789012345 + .234567890123456, 2, 4])
        self.assertEqual(board['material_quantities'][0]['row_ids'], ['item-0', 'item-1'])
        self.assertEqual(result, original)
        # Without a product identity, coincidentally equal values cannot be combined.
        for row in result['rows']:
            row['inputs']['X'] = None
        board = next(task for task in schedule_breakdown(result)['rows'] if task['label'] == 'Board')
        self.assertEqual(len(board['material_quantities']), 4)
        self.assertTrue(all(len(item['row_ids']) == 1 for item in board['material_quantities']))

    def test_collar_quantities_require_a_selected_product_and_keep_pipe_quantities(self):
        template = self.mixed_schedule()['rows'][0]['inputs']
        product = self.options('Y')[0]
        draft = {'rows': [
            {'id': 'missing', 'inputs': {**template, 'AN': 2}},
            {'id': 'blank', 'inputs': {**template, 'Y': '', 'AN': 4}},
            {'id': 'null', 'inputs': {**template, 'Y': None, 'AN': 6}},
            {'id': 'selected-one', 'inputs': {**template, 'Y': product, 'AN': 2}},
            {'id': 'selected-two', 'inputs': {**template, 'Y': product, 'AN': 3}},
        ]}
        before = deepcopy(draft)
        result = calculate(draft)
        self.assertEqual(result['errors'], [])
        collars = next(task for task in result['schedule_breakdown']['rows'] if task['label'] == 'Collars')
        self.assertEqual(len(collars['material_quantities']), 1)
        self.assertEqual(collars['material_quantities'][0]['value'], (2 + 3) * template['O'])
        self.assertEqual(collars['material_quantities'][0]['row_ids'], ['selected-one', 'selected-two'])
        materials = [item for item in result['material_breakdown'] if item['quantity_column'] == 'AN']
        self.assertEqual(len(materials), 1)
        self.assertEqual(materials[0]['quantity'], (2 + 3) * template['O'])
        self.assertEqual(materials[0]['product'], product)
        for row in result['rows'][:3]:
            tasks = {task['label']: task for task in row['breakdown']['rows']}
            self.assertEqual(tasks['Collars']['material_quantities'], [])
            pipe = next(value for value in tasks['Wrap']['material_quantities'] if value['column'] == 'BS')
            self.assertEqual(pipe['value'], row['outputs']['BS'] * row['inputs']['O'])
            self.assertGreater(pipe['value'], 0)
        self.assertEqual(draft, before)

        # Clearing a previously selected product removes only its collar entry.
        draft['rows'] = [draft['rows'][3]]
        draft['rows'][0]['inputs']['Y'] = None
        cleared = calculate(draft)
        self.assertEqual(next(task for task in cleared['schedule_breakdown']['rows']
                              if task['label'] == 'Collars')['material_quantities'], [])
        self.assertFalse(any(item['quantity_column'] == 'AN' for item in cleared['material_breakdown']))
        self.assertEqual(cleared['rows'][0]['inputs']['AN'], 2)

    def test_grouped_mastic_keeps_blank_zero_negative_and_error_distinctions(self):
        result = calculate(self.mixed_schedule())
        for row in result['rows']:
            row['inputs']['AB'] = self.options('AB')[0]
            mastic = next(task for task in row['breakdown']['rows'] if task['label'] == 'Mastic')
            mastic['unit_prices'][0]['value'] = 0
        for values, expected in (((None, ''), None), ((0, None), 0), ((2, -2), 0),
                                 ((2, '#DIV/0!'), '#DIV/0!'), ((float('inf'), 2), '#NUM!')):
            with self.subTest(values=values):
                for row, value in zip(result['rows'], values):
                    next(task for task in row['breakdown']['rows'] if task['label'] == 'Mastic')['material_quantities'][0]['value'] = value
                before = deepcopy(result)
                mastic = next(task for task in schedule_breakdown(result)['rows'] if task['label'] == 'Mastic')
                self.assertEqual(len(mastic['unit_prices']), 1)
                self.assertEqual(mastic['unit_prices'][0]['value'], 0)
                if expected is None:
                    self.assertEqual(mastic['material_quantities'], [])
                else:
                    self.assertEqual(mastic['material_quantities'][0]['value'], expected)
                self.assertEqual(result, before)

    def test_schedule_projection_retains_zero_and_errors_without_mutating_calculation(self):
        result = calculate(self.mixed_schedule())
        row = result['rows'][0]
        board = next(task for task in row['breakdown']['rows'] if task['label'] == 'Board')
        board['unit_prices'][0]['value'] = 0
        board['material_quantities'][0]['value'] = '#DIV/0!'
        board['material_quantities'][1]['value'] = ''
        row['outputs']['BI'] = 0
        before = deepcopy(result)
        table = schedule_breakdown(result)
        self.assertEqual(next(task for task in table['rows'] if task['label'] == 'Board')['unit_prices'][0]['value'], 0)
        quantities = next(task for task in table['rows'] if task['label'] == 'Board')['material_quantities']
        self.assertEqual(quantities[0]['value'], '#DIV/0!')
        self.assertFalse(any(value['value'] == '' for value in quantities))
        self.assertEqual([group['label'] for group in table['source_groups']], ['Summary'])
        self.assertEqual(result, before)

    def test_calculation_error_remains_visible_in_aggregate_and_canonical_footer(self):
        original = PenetrationEngine.cell
        def failed_material(engine, sheet, row, column):
            if sheet == 'CALC' and row == 5 and column == column_number('DM'):
                raise FormulaError('#DIV/0!')
            return original(engine, sheet, row, column)
        with patch.object(PenetrationEngine, 'cell', failed_material):
            result = calculate(self.mixed_schedule())
        table = result['schedule_breakdown']
        self.assertEqual(next(row for row in table['rows'] if row['label'] == 'Board')['material_costs'], '#DIV/0!')
        self.assertEqual(table['totals']['material_costs'], '#DIV/0!')
        self.assertEqual(result['summary']['grand_total'], '#DIV/0!')
        self.assertTrue(any(error['row_id'] == 'item-1' and error['cell'] == 'DM5' for error in result['errors']))


if __name__ == '__main__':
    unittest.main()
