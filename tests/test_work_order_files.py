import base64
from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from uuid import uuid4

from PIL import Image
from pypdf import PdfReader
from reportlab.pdfgen.canvas import Canvas

from estimator.catalog import ValidationError
from estimator.commercial_documents import CommercialDocuments, default_fields
from estimator.company_settings import DEFAULTS
from estimator.document_theme import document_theme
from tests.test_commercial_documents import Projects
from tests.commercial_ready_fixtures import complete_quote, complete_work_order


class WorkOrderFileTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.projects = Projects(self.root)
        self.workspace = self.projects.add()
        self.project = self.projects.project_id(self.workspace)
        self.store = CommercialDocuments(self.projects)
        quote = self.save('quote', terms='')
        self.quote = self.issue(quote)['document']

    def save(self, kind, **fields):
        values = default_fields(kind)
        values.update(fields)
        values['details']['project_no'] = 'PN-00001'
        values = complete_quote(values) if kind == 'quote' else complete_work_order(values) if kind == 'work_order' else values
        if kind == 'work_order':
            values['order']['quote_id'] = self.quote['id']
        return self.store.save(self.workspace, {
            'id': str(uuid4()), 'version': 0, 'kind': kind, 'status': 'Draft', 'fields': values,
        })

    def issue(self, document, request=None):
        return self.store.issue(self.workspace, document['id'], document['version'], request or str(uuid4()))

    def upload(self, name, payload):
        encoded = base64.b64encode(payload).decode('ascii')
        return self.store.files.add(self.project, name, encoded)

    def test_monochrome_issue_keeps_source_drawing_and_freezes_the_printed_copy(self):
        drawing = BytesIO()
        source = Canvas(drawing)
        source.setFillColorRGB(0, 0, 1)
        source.drawString(40, 60, 'Source drawing')
        source.save()
        attachment = self.upload('drawing.pdf', drawing.getvalue())
        document = self.save('work_order', files=[attachment])
        request = str(uuid4())
        with document_theme('monochrome', custom_pdf_palette=True):
            issued = self.issue(document, request)
        pages = PdfReader(BytesIO(issued['pdf'])).pages
        for page in pages[:-1]:
            colours = {tuple(values) for values, op in page.get_contents().operations if op in (b'rg', b'RG')}
            self.assertLessEqual(colours, {(0, 0, 0), (1, 1, 1)})
        self.assertIn('Page 1 of', pages[0].extract_text())
        with Image.open(BytesIO(base64.b64decode(DEFAULTS['logo'].split(',', 1)[1]))) as original_logo:
            expected_logo = original_logo.convert('RGB').tobytes()
        self.assertTrue(any(image.image.convert('RGB').tobytes() == expected_logo for image in pages[0].images))
        self.assertIn('Source drawing', pages[-1].extract_text())
        self.assertIn(([0, 0, 1], b'rg'), pages[-1].get_contents().operations)
        self.assertEqual(self.store.read_attachment(self.workspace, document['id'], attachment['id'])[1], drawing.getvalue())
        with document_theme('forest', custom_pdf_palette=True):
            self.assertEqual(self.issue(document, request)['pdf'], issued['pdf'])
            self.assertEqual(self.store.read_pdf(self.workspace, issued['id'])[1], issued['pdf'])

    def test_pdf_image_and_video_follow_order_and_remain_portable(self):
        drawing = BytesIO()
        canvas = Canvas(drawing)
        canvas.drawString(50, 60, 'Original drawing detail')
        canvas.save()
        image = BytesIO()
        Image.new('RGB', (32, 16), 'red').save(image, 'PNG')
        originals = [('drawing.pdf', drawing.getvalue()), ('Site photo.png', image.getvalue()),
                     ('walkthrough.mp4', b'video content')]
        files = [self.upload(name, payload) for name, payload in originals]
        order = self.save('work_order', files=files)
        request = str(uuid4())
        issued = self.issue(order, request)
        pdf = PdfReader(BytesIO(issued['pdf']))
        count = len(pdf.pages)
        self.assertIn(f'Page 1 of {count}', pdf.pages[0].extract_text())
        self.assertIn('Original drawing detail', pdf.pages[-3].extract_text())
        self.assertNotIn('Page ', pdf.pages[-3].extract_text())
        self.assertIn(f'Page {count} of {count}', pdf.pages[-1].extract_text())
        self.assertIn('Site photo.png', pdf.pages[-2].extract_text())
        self.assertTrue(pdf.pages[-2].images)
        self.assertIn('walkthrough.mp4', pdf.pages[-1].extract_text())
        self.assertEqual(pdf.attachments['walkthrough.mp4'], [b'video content'])

        snapshot = self.store.capture(self.workspace)
        path = self.root / 'portable' / 'project.cf.json'
        self.store.files.transfer(snapshot, path)
        other = Projects(self.root / 'fresh-install')
        workspace = other.add(self.project)
        restored = CommercialDocuments(other)
        restored.files.transfer(snapshot, path, restore=True)
        restored.restore(workspace, snapshot)
        for item, (_, original) in zip(files, originals):
            self.assertEqual(restored.read_attachment(workspace, order['id'], item['id'])[1], original)
        (self.store.files.folder(self.project) / files[0]['id']).write_bytes(b'changed')
        self.assertEqual(self.issue(order, request)['pdf'], issued['pdf'])
        with self.assertRaises(ValidationError):
            self.store.files.read(self.project, files[0])

    def test_enforces_owner_file_and_metadata_integrity(self):
        item = self.upload('plans.txt', b'abc')
        for bad in (dict(item, size=2), dict(item, id='a' * 64)):
            with self.assertRaises(ValidationError):
                self.save('work_order', files=[bad])
        with self.assertRaises(ValidationError):
            self.store.files.read(str(uuid4()), item)
        for name in ('../plans.txt', 'folder/plans.txt', 'bad\nname.txt'):
            with self.assertRaises(ValidationError):
                self.upload(name, b'abc')
        order = self.save('work_order', files=[item])
        with self.assertRaises(ValidationError):
            self.store.read_attachment(self.workspace, self.quote['id'], item['id'])
        self.assertEqual(self.store.read_attachment(self.workspace, order['id'], item['id']), (item, b'abc'))
