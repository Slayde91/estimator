"""Canonical evidence, both file formats, and read-only HTTP boundaries."""
from copy import deepcopy
from contextlib import closing
from hashlib import sha256
from io import BytesIO
import gc
import json
from pathlib import Path
import sqlite3
import tempfile
import threading
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from openpyxl import load_workbook
from PIL import Image
from pypdf import PdfReader

from feature_client import StaffConnection
from estimator.catalog import ROOT, ValidationError
from estimator.company_settings import DEFAULTS
from estimator.document_theme import document_theme
from estimator.reference_library import ReferenceLibrary
from estimator.server import create_server
from estimator.technical_item_exports import prepare_technical_item, build_technical_item_xlsx, render_technical_item_pdf
from estimator.technical_display import display_technical_title
from estimator.illustration_contacts import CONTACT_CAPTION, manufacturer_contact_url
from technical_item_fixture_data import technical_library, REPORT_URL


def inventory(root):
    return {str(path.relative_to(root)): sha256(path.read_bytes()).hexdigest() for path in root.rglob('*') if path.is_file()}


def logical_database(path):
    with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True)) as connection:
        connection.execute('PRAGMA query_only=ON')
        return {name: sorted(repr(row) for row in connection.execute('SELECT * FROM "' + name.replace('"', '""') + '"'))
                for (name,) in connection.execute("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")}


class TechnicalItemExportsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'library'
        technical_library(self.root)
        self.library = ReferenceLibrary(self.root)

    def capture(self, body=None):
        return prepare_technical_item(body or {'id': 'report-a-v1'}, library=self.library)

    def test_refetched_canonical_record_and_diagram_identity_without_mutation(self):
        before = inventory(self.root)
        snapshot = self.capture()
        self.assertEqual(snapshot['record']['id'], 'report-a-v1')
        self.assertEqual(snapshot['images'][0]['source_sha256'], sha256((self.root / 'images/diagram-a.png').read_bytes()).hexdigest())
        self.assertEqual(len(snapshot['images']), 1)
        self.assertNotIn('Lead Time', [field['label'] for field in snapshot['fields']])
        self.assertEqual(snapshot['tables'][0]['columns'], ['Service', 'FRL'])
        self.assertEqual(inventory(self.root), before)

    def test_one_shared_image_links_to_the_manufacturer_of_each_entry(self):
        record = self.library.detail('technical', 'report-a-v1')
        targets = set()
        for manufacturer in ('Trafalgar', 'Firefly'):
            entry = deepcopy(record)
            entry['manufacturers'] = [manufacturer]
            entry['fields'][0] = {'label': 'Manufacturer', 'value': manufacturer}
            with self.subTest(manufacturer=manufacturer), patch.object(self.library, 'detail', return_value=entry):
                target = manufacturer_contact_url(entry)
                self.assertTrue(target.startswith('https://'))
                targets.add(target)
                snapshot = self.capture()
                reader = PdfReader(BytesIO(render_technical_item_pdf(snapshot)))
                text = '\n'.join(page.extract_text() for page in reader.pages)
                self.assertIn('Illustration', text.splitlines())
                self.assertEqual(text.count(CONTACT_CAPTION), 1)
                self.assertNotIn('Source diagram', text)
                self.assertNotIn('Synthetic retained source diagram', text)
                contact_page = next(p for p in reader.pages if CONTACT_CAPTION in p.extract_text())
                self.assertIn(target, [a.get_object().get('/A', {}).get('/URI') for a in contact_page.get('/Annots', [])])
                workbook = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)))
                self.addCleanup(workbook.close)
                linked = [c for row in workbook['Source Diagrams'] for c in row if c.hyperlink]
                self.assertEqual([(c.value, c.hyperlink.target) for c in linked], [(CONTACT_CAPTION, target)])
        self.assertEqual(len(targets), 2)

    def test_pdf_and_workbook_display_complete_instructions_and_the_matching_table_cells(self):
        snapshot = self.capture()
        snapshot['fields'].append({'label': 'Seal Depth / Fillet Size', 'value':
            'Use PEbackingrod,asT00169detailG/instruction3;gap10mm. Keep the limits in FAS210123 Table 105.',
            'report_links': []})
        snapshot['tables'][0]['rows'][0][0] = '40mm;nominal wall2.3mm'
        book = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)), data_only=False)
        workbook_text = ' '.join(str(cell.value) for sheet in book for row in sheet for cell in row)
        pdf = PdfReader(BytesIO(render_technical_item_pdf(snapshot)))
        pdf_text = ' '.join(' '.join(page.extract_text().split()) for page in pdf.pages)
        for text in (workbook_text, pdf_text):
            for term in ('PE backing rod', 'T00169 detail G', 'FAS210123 Table 105', '10 mm', '40 mm; nominal wall 2.3 mm'):
                self.assertIn(term, text)

    def test_explicit_pdf_palette_colours_generated_reference_table(self):
        with document_theme('forest', custom_pdf_palette=True):
            snapshot = self.capture()
            page = PdfReader(BytesIO(render_technical_item_pdf(snapshot))).pages[0]
            colours = {tuple(round(float(n)*255) for n in args)
                       for args, op in page.get_contents().operations if op == b'RG'}
            self.assertIn((22, 101, 52), colours)
            self.assertNotIn((189, 0, 24), colours)

    def test_item_downloads_start_with_field_values_and_keep_diagrams_at_the_end(self):
        snapshot = self.capture()
        snapshot['record']['classifire_system_id'] = 'CF-1145'
        snapshot['fields'].insert(0, {'label': 'ID', 'value': 'CF-1145', 'report_links': []})
        book = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)))
        self.addCleanup(book.close)
        sheet = book['Item Details']
        self.assertEqual((sheet['A4'].value, sheet['B4'].value), ('CLASSIFIRE System ID', 'CF-1145'))
        self.assertEqual(sheet.freeze_panes, 'A4')
        self.assertEqual(len(book.worksheets[-1]._images), 1)
        for cell in list(sheet.columns)[0][3:]:
            self.assertEqual(cell.fill.fgColor.rgb[-6:], 'BD0018')
            self.assertEqual(cell.font.color.rgb[-6:], 'FFFFFF')
        for name in ('Item Details', 'Installation Table 1'):
            for row in book[name].iter_rows(min_row=4):
                for cell in row:
                    for side in (cell.border.top, cell.border.right, cell.border.bottom, cell.border.left):
                        self.assertEqual((side.style, side.color.rgb[-6:]), ('thin', 'BD0018'))
        pdf = PdfReader(BytesIO(render_technical_item_pdf(snapshot)))
        lines = [line.strip() for page in pdf.pages for line in page.extract_text().splitlines()]
        self.assertIn('CLASSIFIRE System ID', lines)
        for output in (lines, [cell.value for row in sheet for cell in row]):
            for removed in ('Field', 'Value', 'Diagrams & Figures', 'Reference figures: 1a and 1b'):
                self.assertNotIn(removed, output)

    def test_firefly_downloads_keep_the_native_value_under_the_classifire_system_id_label(self):
        snapshot = self.capture()
        snapshot['record'].update(source_code='V236', system_id_label='CLASSIFIRE System ID')
        snapshot['fields'].insert(0, {'label': 'ID', 'value': 'V236', 'report_links': []})
        book = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)))
        self.addCleanup(book.close)
        sheet = book['Item Details']
        self.assertEqual((sheet['A4'].value, sheet['B4'].value), ('CLASSIFIRE System ID', 'V236'))
        text = PdfReader(BytesIO(render_technical_item_pdf(snapshot))).pages[0].extract_text()
        self.assertIn('CLASSIFIRE System ID', text)
        self.assertIn('V236', text)

    def test_payload_cannot_supply_record_content_paths_urls_or_schedule(self):
        for body in ({'id': '../private'}, {'id': 'report-a-v1', 'record': {}}, {'id': 'report-a-v1', 'images': []},
                     {'id': 'report-a-v1', 'url': REPORT_URL}, {'id': ['report-a-v1']}, {'items': ['report-a-v1']}):
            with self.subTest(body=body), self.assertRaises(ValidationError):
                self.capture(body)

    def test_both_formats_preserve_report_hyperlink_diagram_and_literal_cell(self):
        snapshot = self.capture()
        before = deepcopy(snapshot)
        workbook = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)), data_only=False)
        cells = [cell for sheet in workbook for row in sheet for cell in row]
        self.assertTrue(any(cell.value == '=Literal source text' and cell.data_type == 's' for cell in cells))
        linked = [cell for cell in cells if cell.hyperlink]
        self.assertEqual([(cell.value, cell.hyperlink.target) for cell in linked], [('SYN-123', REPORT_URL)])
        self.assertEqual(len(workbook['Source Diagrams']._images), 1)
        source = workbook['Source Diagrams']._images[0]
        self.assertEqual((source.width, source.height), (640, 360))
        self.assertTrue(any(cell.value == 'Copper pipe 25 mm' for cell in cells))
        self.assertFalse(any(cell.data_type == 'f' for cell in cells))
        reader = PdfReader(BytesIO(render_technical_item_pdf(snapshot)))
        with Image.open(ROOT / 'static/classifire-logo.png') as logo:
            expected_logo = logo.convert('RGBA')
        for page in reader.pages:
            footer = []
            def record_position(text, cm, tm, font, size):
                if text.strip() == 'TECHNICAL ITEM':
                    footer.append((tm[4], tm[5]))
            page_text = page.extract_text(visitor_text=record_position)
            for key in ('name', 'abn', 'phone', 'email'):
                self.assertNotIn(DEFAULTS[key], page_text)
            self.assertTrue(any(image.image.size == expected_logo.size
                                and image.image.convert('RGBA').tobytes() == expected_logo.tobytes()
                                for image in page.images), 'Missing bundled CLASSIFIRE logo')
            self.assertEqual(footer, [(32, 20)])
            self.assertNotIn('Technical Library record snapshot', page_text)
        text = '\n'.join(page.extract_text() for page in reader.pages)
        for value in ('SYN-123', 'Unlinked source report', '=Literal source text', 'Copper pipe 25 mm'):
            self.assertIn(value, text)
        for value in ('Item ID: ', 'Source SHA256:', snapshot['images'][0]['source_sha256'],
                      snapshot['images'][0]['filename'], 'Synthetic retained source diagram',
                      'Retain the original report, diagram and all source conditions.'):
            self.assertNotIn(value, text)
        self.assertFalse(any(cell.value == snapshot['images'][0]['source_sha256'] for cell in cells))
        self.assertFalse(any(cell.value == snapshot['images'][0]['filename'] for cell in cells))
        self.assertNotIn('Filename', [cell.value for cell in cells])
        self.assertFalse(any(cell.value in {'Id', 'Title', 'Subtitle', 'Source SHA256'} for row in workbook['Item Details'] for cell in row))
        self.assertNotIn(snapshot['record']['notice'], text)
        self.assertNotIn('Source information', text)
        self.assertNotIn('Source Information', workbook.sheetnames)
        for label, filename, document_id, page, sheet, row in snapshot['sources']:
            if label:
                self.assertNotIn(label, text)
        uris = [annotation.get_object()['/A']['/URI'] for page in reader.pages for annotation in page.get('/Annots', []) if '/A' in annotation.get_object() and '/URI' in annotation.get_object()['/A']]
        self.assertEqual(uris, [REPORT_URL])
        source_images = [image.image for page in reader.pages for image in page.images if image.image.size == (640, 360)]
        self.assertEqual(len(source_images), 1)
        self.assertLess(source_images[0].convert('RGB').getpixel((90, 90))[1], 70)
        self.assertGreater(source_images[0].convert('RGB').getpixel((480, 160))[2], 100)
        self.assertEqual(snapshot, before)

    def test_wide_table_all_source_columns_and_rows_remain_readable_and_complete(self):
        snapshot = self.capture({'id': 'report-a-v2'})
        snapshot['tables'] = [{'label': 'Source alternatives', 'caption': 'Every row retains its own source conditions.',
                               'columns': [f'Column {index}' for index in range(1, 21)],
                               'rows': [[f'row{row}-column{column}' for column in range(1, 21)] for row in (1, 2)]}]
        reader = PdfReader(BytesIO(render_technical_item_pdf(snapshot)))
        text = '\n'.join(page.extract_text() for page in reader.pages)
        self.assertIn('row numbers align these parts.', text)
        for row in (1, 2):
            for column in range(1, 21):
                self.assertIn(f'row{row}-column{column}', text)
        workbook = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)))
        self.assertIsNone(workbook['Installation Table 1']['A3'].value)
        self.assertEqual(list(workbook['Installation Table 1'].iter_rows(min_row=5, max_row=6, values_only=True)), [tuple(row) for row in snapshot['tables'][0]['rows']])

    def test_downloads_never_publish_related_records_source_metadata_or_notices(self):
        snapshot = self.capture()
        private = 'INTERNAL-PROVENANCE-DO-NOT-PUBLISH'
        snapshot['record'].update(notice=private, subtitle=private, diagram_status=private)
        snapshot['sources'] = [[private, private + '.pdf', private, 123, private, 456]]
        snapshot['related'] = [[private, private, private, private]]
        for image in snapshot['images']:
            image.update(caption=private, filename=private + '.png', source_sha256=private)
        before = deepcopy(snapshot)
        reader = PdfReader(BytesIO(render_technical_item_pdf(snapshot)))
        pdf = '\n'.join(page.extract_text() for page in reader.pages) + str(reader.metadata)
        payload = build_technical_item_xlsx(snapshot)
        with ZipFile(BytesIO(payload)) as archive:
            xlsx = '\n'.join(archive.read(name).decode('utf-8') for name in archive.namelist()
                             if name.endswith(('.xml', '.rels')))
        for output in (pdf, xlsx):
            for value in (private, 'Related firestopping records', 'Related Records', 'Source information', 'Source Information'):
                self.assertNotIn(value, output)
            self.assertIn('SYN-123', output)
            self.assertIn('Copper pipe 25 mm', output)
            self.assertIn('Retain original conditions.', output)
        self.assertEqual(snapshot, before)

    def test_selector_numeric_title_prefix_is_display_only_and_technical_ids_survive(self):
        for identity, title, expected in (
            ('promat-1138716', 'Promat: 1138716 — Copper pipe — -/120/120', 'Promat — Copper pipe — -/120/120'),
            ('promat-sys-var-1138716', 'Promat:1138716 — Copper pipe', 'Promat — Copper pipe'),
            ('trafalgar-selector-1165', 'Trafalgar: 1165 — Cable tray', 'Trafalgar — Cable tray'),
            ('trafalgar-selector-1165', 'Trafalgar 1165 — Cable tray', 'Trafalgar — Cable tray'),
            ('report-v11a', 'V11A — Cable tray 25 mm', 'V11A — Cable tray 25 mm'),
            ('promat-1138716', 'Promat: V11A — Cable tray', 'Promat: V11A — Cable tray'),
            ('unrelated-1165', 'Trafalgar: 1165 — Source title', 'Trafalgar: 1165 — Source title'),
        ):
            with self.subTest(identity=identity, title=title):
                record = {'id': identity, 'title': title}
                self.assertEqual(display_technical_title(record), expected)
                self.assertEqual(record['title'], title)
        for identity, title in (('promat-1138716', 'Promat: 1138716 — Copper pipe 25 mm'),
                                ('trafalgar-selector-1165', 'Trafalgar: 1165 — Copper pipe 25 mm')):
            snapshot = self.capture()
            snapshot['record'].update(id=identity, title=title)
            selector = 'sys_var_1138716_au (+3 variants listed below)' if identity.startswith('promat-') else '1165'
            snapshot['fields'].append({'label': 'ID', 'value': selector, 'report_links': []})
            text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(render_technical_item_pdf(snapshot))).pages)
            self.assertIn('Copper pipe 25 mm', text)
            self.assertNotIn(title.split(' — ')[0], text)
            self.assertNotIn(selector, text)
            workbook = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)))
            self.assertFalse(any(cell.value == selector for sheet in workbook for row in sheet for cell in row))
            workbook.close()
            snapshot['fields'][-1]['value'] = 'V11A'
            text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(render_technical_item_pdf(snapshot))).pages)
            self.assertIn('V11A', text)
            self.assertEqual(snapshot['record']['title'], title)
        snapshot['record'].update(id='private-record-identity', title='')
        text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(render_technical_item_pdf(snapshot))).pages)
        self.assertIn('Technical Library item', text)
        self.assertNotIn('private-record-identity', text)

    def test_tampered_registered_image_fails_closed_before_export(self):
        (self.root / 'images/diagram-a.png').write_bytes(b'changed original')
        with self.assertRaises(ValidationError):
            self.capture()

    def test_selected_variant_code_and_complete_configuration_survive_both_formats(self):
        generated = 'tv-' + 'a' * 40
        configuration = ('Concrete wall with minimum 25 mm wrap (see Table 7). ' * 5
                         + 'End condition: use the lower rating.')
        for manufacturer, code, custom_title in (('Promat', 'sys_var_1138717_au', ''),
                                                  ('Trafalgar', '1165', 'Site-specific reference'),
                                                  ('Synthetic', 'CF-202', 'Supplier reference')):
            with self.subTest(manufacturer=manufacturer):
                record = self.library.detail('technical', 'report-a-v1')
                record.update(id=generated, source_code=code, configuration=configuration,
                              title=custom_title or f'{manufacturer}: {code} — {configuration}')
                record['fields'] = [field for field in record['fields'] if field['label'] != 'ID']
                record['fields'].insert(0, {'label': 'ID', 'value': code})
                with patch.object(self.library, 'detail', return_value=record) as detail:
                    snapshot = self.capture({'id': generated})
                detail.assert_called_once_with('technical', generated)
                pdf = PdfReader(BytesIO(render_technical_item_pdf(snapshot)))
                text = ' '.join(' '.join(page.extract_text() for page in pdf.pages).split())
                self.assertIn(configuration, text)
                self.assertIn(code, text)
                self.assertNotIn(generated, text)
                book = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)), data_only=False)
                try:
                    sheet = book['Item Details']
                    rows = list(sheet.iter_rows(values_only=True))
                    self.assertIn(('ID', code), rows)
                    self.assertIn(('Selected configuration', configuration), rows)
                    self.assertFalse(any(generated in str(value) for row in rows for value in row))
                    links = [(cell.value, cell.hyperlink.target) for row in sheet for cell in row if cell.hyperlink]
                    self.assertEqual(links, [('SYN-123', REPORT_URL)])
                finally:
                    book.close()

    def test_invalid_report_link_and_finite_work_budgets_fail_closed(self):
        canonical = self.library.detail('technical', 'report-a-v1')
        field = next(field for field in canonical['fields'] if field['label'] == 'Report Number')
        field['report_links'][0]['url'] = 'https://untrusted.example/report.pdf'
        with patch.object(self.library, 'detail', return_value=canonical), self.assertRaisesRegex(ValidationError, 'report reference'):
            self.capture()
        for name, value, expected in (('MAX_CELLS', 1, 'download size'), ('MAX_IMAGE_BYTES', 1, 'bounded'), ('MAX_IMAGE_PIXELS', 1, 'pixel budget'), ('MAX_IMAGES', 0, 'too many')):
            with self.subTest(name=name), patch('estimator.technical_item_exports.' + name, value), patch('estimator.technical_item_exports._render_diagram') as decode:
                with self.assertRaisesRegex(ValidationError, expected):
                    self.capture()
                decode.assert_not_called()

    def test_record_without_diagram_explicit_in_both_formats(self):
        snapshot = self.capture({'id': 'report-a-v2'})
        text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(render_technical_item_pdf(snapshot))).pages)
        self.assertIn('No diagram is recorded.', text)
        workbook = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)))
        self.assertEqual(len(workbook['Source Diagrams']._images), 0)

    def test_full_report_illustrations_preserve_the_exact_pdf_page_link_in_both_formats(self):
        record = self.library.detail('technical', 'report-a-v2')
        caption = 'Detail <B> & C'
        status = 'No diagram link was present in the supplied selector record.'
        record['diagram_status'] = status
        record['fields'].append({'label': 'Diagrams & Figures', 'value': status})
        reports = [
            ('https://bossfire.com/documents/test-reports/148817%20FTR%20V2.1.pdf', 16),
            ('https://bossfire.com/documents/test-reports/CSIRO-FSP-2084.pdf', 34),
            ('https://media.promat.com/cert_372004_gb/original/-1398617563/ul-eu-00924-cpr---silverseal-hs-compound.pdf?brand=promatconstruction&market=gb', 12),
        ]
        for url, page in reports:
            with self.subTest(url=url), patch.object(self.library, 'detail', return_value=record):
                record['boss_report_diagram'] = {'caption': caption, 'url': url, 'page': page}
                snapshot = self.capture({'id': record['id']})
                target, label = f'{url}#page={page}', f'{caption} (full PDF)'
                reader = PdfReader(BytesIO(render_technical_item_pdf(snapshot)))
                text = '\n'.join(p.extract_text() for p in reader.pages)
                self.assertIn(label, text)
                self.assertNotIn(status, text)
                self.assertNotIn('No diagram is recorded.', text)
                urls = [ref.get_object().get('/A', {}).get('/URI') for p in reader.pages for ref in p.get('/Annots', [])]
                self.assertIn(target, urls)
                book = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)))
                sheet = book['Source Diagrams']
                self.assertEqual(sheet['A5'].value, label)
                self.assertEqual(sheet['A5'].hyperlink.target, target)
                self.assertFalse(sheet._images)
                self.assertFalse(any(cell.value in (status, 'No diagram is recorded.') for row in sheet for cell in row))

    def test_report_diagrams_respect_capture_filter_and_url_whitelist(self):
        record = self.library.detail('technical', 'report-a-v2')
        url = 'https://bossfire.com/documents/test-reports/CSIRO-FSP-2084.pdf'
        valid = {'caption': 'Synthetic figure', 'url': url, 'page': 34}
        with patch.object(self.library, 'detail', return_value=record):
            record['boss_report_diagram'] = valid
            snapshot = prepare_technical_item({'id': record['id']}, library=self.library, include_diagrams=False)
            self.assertIsNone(snapshot['report_diagram'])
            text = '\n'.join(p.extract_text() for p in PdfReader(BytesIO(render_technical_item_pdf(snapshot))).pages)
            self.assertNotIn('Synthetic figure', text)
            self.assertNotIn('No diagram is recorded.', text)
            self.assertNotIn('Source Diagrams', load_workbook(BytesIO(build_technical_item_xlsx(snapshot))).sheetnames)
            for change in ({'url': url + '#page=2'}, {'url': 'https://example.org/file.pdf'},
                           {'url': [url]}, {'page': 0}, {'page': True}, {'page': '34'}, {'caption': ' '}):
                with self.subTest(change=change):
                    record['boss_report_diagram'] = {**valid, **change}
                    self.assertIsNone(self.capture({'id': record['id']})['report_diagram'])

    def test_compact_export_prose_preserves_product_identity_conditions_and_snapshot(self):
        snapshot = self.capture({'id': 'report-a-v2'})
        snapshot['record']['diagram_status'] = 'FIREFLYPenowrap with minimum 25 mm; not approved for 50 mm.'
        snapshot['related'] = [['FIREFLYIntubatt with 60 mm', 'pkb-001',
                                'minimum 120 minutes per side', 'Only into the aperture of the damper.']]
        snapshot['fields'][0]['value'] = 'FIREFLYBatt with minimum 12.3456789012345 mm; maximum 50 mm only.'
        before = deepcopy(snapshot)
        pdf = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(render_technical_item_pdf(snapshot))).pages)
        workbook = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)), data_only=False)
        cells = [str(cell.value) for sheet in workbook for row in sheet for cell in row if cell.value is not None]
        xlsx = '\n'.join(cells)
        for text in (pdf, xlsx):
            for expected in ('Batt w/ min. 12.3456789012345 mm; max. 50 mm only.',):
                self.assertIn(expected, text)
            for hidden in ('Wrap w/ min. 25 mm; not approved for 50 mm.', 'pkb-001'):
                self.assertNotIn(hidden, text)
            self.assertNotIn('FIREFLY', text)
        self.assertEqual(snapshot, before)

    def test_oversized_canonical_xlsx_cells_fail_before_workbook_assignment(self):
        canonical = self.library.detail('technical', 'report-a-v2')
        canonical['fields'][0]['value'] = 'A' * 40000
        with patch.object(self.library, 'detail', return_value=canonical):
            snapshot = self.capture({'id': 'report-a-v2'})
        self.assertEqual(snapshot['fields'][0]['value'], 'A' * 40000)
        with patch('estimator.technical_item_exports.Workbook') as workbook:
            with self.assertRaisesRegex(ValidationError, '32,767.*PDF.*original source'):
                build_technical_item_xlsx(snapshot)
            workbook.assert_not_called()
        for slot in ('title', 'caption', 'column', 'table_cell', 'diagram_caption'):
            with self.subTest(slot=slot):
                value = self.capture()
                if slot == 'title': value['tables'][0]['label'] = 'A' * 40000
                elif slot == 'caption': value['tables'][0]['caption'] = 'A' * 40000
                elif slot == 'column': value['tables'][0]['columns'][0] = 'A' * 40000
                elif slot == 'table_cell': value['tables'][0]['rows'][0][0] = 'A' * 40000
                else: value['images'][0]['caption'] = 'A' * 40000
                with patch('estimator.technical_item_exports.Workbook') as workbook, self.assertRaises(ValidationError):
                    build_technical_item_xlsx(value)
                workbook.assert_not_called()

    def test_xlsx_cell_utf16_boundary_and_long_literal_text_round_trip_exactly(self):
        for text in ('=' + 'A' * 32766, '\U0001f4cb' * 16383 + 'x'):
            with self.subTest(utf16_units=len(text.encode('utf-16-le')) // 2):
                snapshot = self.capture({'id': 'report-a-v2'})
                snapshot['fields'][0]['value'] = text
                workbook = load_workbook(BytesIO(build_technical_item_xlsx(snapshot)))
                try:
                    cells = [cell for sheet in workbook for row in sheet for cell in row if cell.value == text]
                    self.assertEqual(len(cells), 1)
                    self.assertEqual(cells[0].data_type, 's')
                finally: workbook.close()
        snapshot['fields'][0]['value'] = '\U0001f4cb' * 16384
        with patch('estimator.technical_item_exports.Workbook') as workbook, self.assertRaises(ValidationError):
            build_technical_item_xlsx(snapshot)
        workbook.assert_not_called()


class TechnicalItemHTTPTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.folder = Path(cls.temp.name)
        cls.library = cls.folder / 'library'
        technical_library(cls.library)
        cls.database = cls.folder / 'qa.sqlite3'
        cls.server = create_server(0, cls.database, library_directory=cls.library)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown(); cls.server.server_close(); cls.thread.join(); gc.collect(); cls.temp.cleanup()

    def request(self, route, body, method='POST', headers=None):
        connection = StaffConnection(self.server, timeout=30)
        connection.request(method, route, json.dumps(body), {'Content-Type': 'application/json', **(headers or {})})
        response = connection.getresponse()
        result = response.status, response.getheader('Content-Type'), response.getheader('Content-Disposition'), response.read()
        connection.close()
        return result

    def test_routes_refetch_canonical_evidence_and_preserve_database_library(self):
        files, database = inventory(self.library), logical_database(self.database)
        for extension, magic in (('pdf', b'%PDF-'), ('xlsx', b'PK')):
            status, mime, disposition, output = self.request('/api/technical/item.' + extension, {'id': 'report-a-v1'})
            self.assertEqual(status, 200)
            self.assertTrue(output.startswith(magic))
            self.assertIn('TECHNICAL_ITEM.' + extension, disposition)
            self.assertIn('application/', mime)
        self.assertEqual(inventory(self.library), files)
        self.assertEqual(logical_database(self.database), database)

    def test_method_origin_query_unknown_field_and_missing_record_guards(self):
        for route, body, method, headers, expected in (
                ('/api/technical/item.pdf', {'id': 'report-a-v1'}, 'PUT', {}, 405),
                ('/api/technical/item.pdf', {'id': 'report-a-v1'}, 'POST', {'Origin': 'https://untrusted.example'}, 403),
                ('/api/technical/item.xlsx?path=private', {'id': 'report-a-v1'}, 'POST', {}, 400),
                ('/api/technical/item.pdf', {'id': 'report-a-v1', 'text': 'untrusted'}, 'POST', {}, 400),
                ('/api/technical/item.xlsx', {'id': 'missing-record'}, 'POST', {}, 404)):
            with self.subTest(route=route, method=method):
                self.assertEqual(self.request(route, body, method, headers)[0], expected)

    def test_measure_icon_route_returns_exact_supplied_asset_with_png_mime(self):
        status, mime, _, payload = self.request('/icons/takeoff-measure.png', {}, method='GET')
        self.assertEqual(status, 200)
        self.assertEqual(mime, 'image/png')
        self.assertEqual(payload, (Path(__file__).resolve().parents[1] / 'static/icons/takeoff-measure.png').read_bytes())


if __name__ == '__main__':
    unittest.main()
