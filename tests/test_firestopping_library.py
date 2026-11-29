"""Synthetic item editing: pricing capture, persistence and isolation boundaries."""

from copy import deepcopy
import base64
import hashlib
from io import BytesIO
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from PIL import Image
from pypdf import PdfReader

from feature_client import StaffConnection
from estimator.catalog import ValidationError, configuration_catalog, validate_configuration
from estimator.firestopping_library import FirestoppingLibrary, LibraryConflict
from estimator.reference_library import ReferenceNotFound
from estimator.penetration_calculator import definition, source_model
from estimator.library_facets import SERVICES
from estimator.technical_service_options import TECHNICAL_SERVICES
from tests.test_library_facets import REQUESTED_SERVICES
from estimator.server import create_server
from estimator.storage import Store
from test_reference_library import sample_library


def editable_library(root, *, complete_entries=False):
    data, _, _ = sample_library(root)
    diagram = BytesIO()
    Image.new('RGB', (640, 360), '#f6f0e9').save(diagram, format='PNG')
    diagram_bytes = diagram.getvalue()
    (root / 'images/diagram-a.png').write_bytes(diagram_bytes)
    data['images'][0]['sha256'] = hashlib.sha256(diagram_bytes).hexdigest()
    data['firestopping'] = {'source_sha256': 'a' * 64,
        'calculator_source_sha256': source_model()['source']['sha256'],
        'configuration': validate_configuration({'catalog': configuration_catalog({})})}
    for index, item in enumerate(data['libraries']['penetration']['items'], 1):
        item.update(library_id=f'FL-ID-{index:03d}', title=f'PKB-{index} — Copper service',
                    price={'amount': 150, 'currency': 'AUD', 'label': 'Workbook price'},
                    estimate={'draft': {'globals': {}, 'rows': [{'id': f'row-{index}', 'inputs': {
                        'K': 'Copper service', 'V': 'Sample manufacturer', 'O': 1, 'AH': 2, 'AI': 50, 'AJ': 100}}]}})
        if complete_entries:
            item['estimate']['draft']['rows'][0]['inputs'].update(
                J='Plumbing & Hydraulic', L='Core Hole', M='Vertical',
                N='-/120/120', P='Concrete/masonry wall')
        item.setdefault('fields', []).extend([{'label': 'PKB Entry ID', 'value': 'old-id'},
            {'label': 'Service', 'value': 'Copper service', 'column': 'K'}])
    (root / 'library.json').write_text(json.dumps(data), encoding='utf-8')
    return data


class FirestoppingLibraryTests(unittest.TestCase):
    def test_technical_service_choices_preserve_independent_calculator_vocabulary(self):
        listing = self.library.listing('technical')
        expected = next(field['options'] for field in listing['filters'] if field['key'] == 'services')
        choices = self.library.service_types()
        # Approved Technical Library descriptions do not create calculator
        # choices or new pricing/quantity routes.
        self.assertEqual(choices, list(SERVICES))
        self.assertEqual(choices, REQUESTED_SERVICES)
        self.assertCountEqual(TECHNICAL_SERVICES, [entry['value'] for entry in expected])
        self.assertEqual(list(TECHNICAL_SERVICES[:len(SERVICES)]), choices)
        field = next(field for field in definition(service_types=choices)['row_fields'] if field['column'] == 'K')
        self.assertEqual(field['options'], choices)
        self.assertNotIn('Downlight Box', choices)
        self.assertNotIn('CPVC pipe', choices)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.data = editable_library(self.root / 'library')
        self.store = Store(self.root / 'test.sqlite3')
        self.library = FirestoppingLibrary(self.root / 'library', self.store)
        self.source_bytes = (self.root / 'library/library.json').read_bytes()
        self.source_image_bytes = (self.root / 'library/images/diagram-a.png').read_bytes()

    def body(self, edit):
        return {name: deepcopy(edit[name]) for name in ('draft', 'revision', 'pricing_token')}

    def protected(self):
        with self.store.connect() as db:
            return {table: db.execute(f'SELECT * FROM {table} ORDER BY 1').fetchall()
                    for table in ('settings', 'quotes', 'calculator_states', 'app_preferences')}

    def test_original_inputs_price_alias_and_source_are_preserved(self):
        before = self.protected()
        detail = self.library.detail('penetration', 'pkb-001')
        self.assertEqual(detail['library_id'], 'FL-ID-001')
        self.assertNotIn('PKB Entry ID', [f['label'] for f in detail['fields']])
        self.assertNotIn('estimate', detail)
        edit = self.library.edit('pkb-001')
        self.assertEqual(edit['price']['amount'], 150)
        self.assertEqual(edit['source_price']['amount'], 150)
        self.assertEqual(edit['pricing_basis'], 'workbook')
        self.assertEqual(edit['draft']['rows'][0]['inputs']['AI'], 50)
        edit['source_price']['amount'] = -1
        self.assertEqual(self.library.edit('pkb-001')['source_price']['amount'], 150)
        self.assertEqual(self.protected(), before)
        self.assertEqual(self.library.edits.stamp(), (0, 0))
        self.assertEqual((self.root / 'library/library.json').read_bytes(), self.source_bytes)

    def test_legacy_service_survives_unrelated_save_reopen_with_frozen_price_and_source(self):
        edit = self.library.edit('pkb-001')
        self.assertEqual(edit['draft']['rows'][0]['inputs']['K'], 'Copper service')
        self.assertEqual(next(field['options'] for field in edit['definition']['row_fields']
                              if field['column'] == 'K'), REQUESTED_SERVICES)
        before = deepcopy(edit['result']['rows'][0]['outputs'])
        protected = self.protected()
        body = self.body(edit)
        body['draft']['rows'][0]['inputs']['T'] = 'Unrelated descriptive edit'
        saved = self.library.action('pkb-001', 'save', body)
        reopened = FirestoppingLibrary(self.root / 'library', self.store).edit('pkb-001')
        self.assertEqual(reopened['draft']['rows'][0]['inputs']['K'], 'Copper service')
        self.assertEqual(reopened['draft']['rows'][0]['inputs']['T'], 'Unrelated descriptive edit')
        self.assertEqual(reopened['result']['rows'][0]['outputs'], before)
        self.assertEqual(reopened['pricing_token'], edit['pricing_token'])
        self.assertEqual(reopened['source_price'], edit['source_price'])
        self.assertEqual(reopened['revision'], saved['revision'])
        self.assertEqual(self.protected(), protected)
        self.assertEqual((self.root / 'library/library.json').read_bytes(), self.source_bytes)
        self.assertEqual((self.root / 'library/images/diagram-a.png').read_bytes(), self.source_image_bytes)

    def test_saving_selected_material_requires_quantity_before_writing(self):
        edit = self.library.edit('pkb-001')
        body = self.body(edit)
        material = next(field for field in edit['definition']['row_fields'] if field['column'] == 'AE')['options'][0]
        body['draft']['rows'][0]['inputs']['AE'] = material
        with self.assertRaisesRegex(ValidationError, 'Material QTY greater than zero'):
            self.library.action('pkb-001', 'save', body)
        self.assertEqual(self.library.edit('pkb-001')['revision'], edit['revision'])
        body['draft']['rows'][0]['inputs']['AF'] = .75
        saved = self.library.action('pkb-001', 'save', body)
        self.assertEqual(saved['draft']['rows'][0]['inputs']['AF'], .75)

    def test_unreadable_optional_library_does_not_disable_estimator_service_types(self):
        with patch('estimator.reference_library.Path.stat', side_effect=PermissionError('denied')):
            self.assertEqual(self.library.service_types(), [])

    def test_substrate_alternatives_follow_effective_saved_fields_without_changing_calculator_inputs(self):
        path = self.root / 'library/library.json'
        data = json.loads(path.read_text(encoding='utf-8'))
        item = data['libraries']['penetration']['items'][0]
        description = 'Copper pipe\n- Concrete/masonry wall\n- Plasterboard wall'
        item['estimate']['draft']['rows'][0]['inputs'].update(P='Concrete wall', T=description)
        item['fields'].extend([
            {'label': 'Substrate', 'column': 'P', 'value': 'Concrete wall'},
            {'label': 'Item(s)', 'column': 'T', 'value': description},
        ])
        path.write_text(json.dumps(data), encoding='utf-8')
        original = path.read_bytes()
        library = FirestoppingLibrary(self.root / 'library', self.store)
        self.assertEqual(library.listing('penetration', substrate='Plasterboard wall')['total'], 1)
        self.assertEqual(library.listing('penetration', substrate='Concrete/masonry wall')['total'], 1)
        opened = library.edit('pkb-001')
        saved_draft = deepcopy(opened['draft'])
        saved_draft['rows'][0]['inputs']['P'] = 'CLT wall'
        snapshot = library._context('pkb-001')[3]
        library.edits.save('pkb-001', 0, data['firestopping']['source_sha256'], {
            'draft': saved_draft, 'pricing_token': opened['pricing_token'], 'amount': 150}, snapshot)
        self.assertEqual(library.listing('penetration', substrate='CLT wall')['total'], 1)
        self.assertEqual(library.listing('penetration', substrate='Plasterboard wall')['total'], 0)
        self.assertEqual(library.listing('penetration', substrate='Concrete/masonry wall')['total'], 0)
        self.assertEqual(path.read_bytes(), original)
        reopened = FirestoppingLibrary(self.root / 'library', self.store)
        self.assertEqual(reopened.listing('penetration', substrate='CLT wall')['total'], 1)
        self.assertEqual(reopened.edit('pkb-001')['draft']['rows'][0]['inputs']['T'], description)

    def test_legacy_frl_is_canonical_in_source_and_saved_library_presentations(self):
        path = self.root / 'library/library.json'
        data = json.loads(path.read_text(encoding='utf-8'))
        item = data['libraries']['penetration']['items'][0]
        item['estimate']['draft']['rows'][0]['inputs']['N'] = '120 min'
        item['fields'].append({'label': 'FRL', 'column': 'N', 'value': '120 min'})
        item['subtitle'] = 'Sample manufacturer · 120 min · Concrete wall'
        data['libraries']['penetration']['filters'].append({'key': 'frl', 'label': 'FRL'})
        item.setdefault('filter_values', {})['frl'] = ['120 min']
        path.write_text(json.dumps(data), encoding='utf-8')
        library = FirestoppingLibrary(self.root / 'library', self.store)
        detail = library.detail('penetration', 'pkb-001')
        self.assertEqual(next(field['value'] for field in detail['fields'] if field.get('column') == 'N'), '-/120/120')
        self.assertIn('-/120/120', detail['subtitle'])
        self.assertEqual(library.listing('penetration', frl='-/120/120')['total'], 1)
        opened = library.edit('pkb-001')
        legacy = deepcopy(opened['draft'])
        legacy['rows'][0]['inputs']['N'] = '90 min'
        snapshot = library._context('pkb-001')[3]
        library.edits.save('pkb-001', 0, data['firestopping']['source_sha256'], {
            'draft': legacy, 'pricing_token': opened['pricing_token'], 'amount': 150}, snapshot)
        saved = library.detail('penetration', 'pkb-001')
        self.assertEqual(next(field['value'] for field in saved['fields'] if field.get('column') == 'N'), '-/90/90')
        self.assertIn('-/90/90', saved['subtitle'])
        self.assertEqual(library.listing('penetration', frl='-/90/90')['total'], 1)
        self.assertEqual(library.edit('pkb-001')['draft']['rows'][0]['inputs']['N'], '-/90/90')

    def test_legacy_substrates_resolve_to_the_reviewed_options_without_rewriting_source(self):
        path = self.root / 'library/library.json'
        data = json.loads(path.read_text(encoding='utf-8'))
        item = data['libraries']['penetration']['items'][0]
        item['estimate']['draft']['rows'][0]['inputs']['P'] = 'Lightweight wall'
        item['fields'].append({'label': 'Substrate', 'column': 'P', 'value': 'Lightweight wall'})
        item['subtitle'] = 'Sample manufacturer · Lightweight wall'
        data['libraries']['penetration']['filters'].append({'key': 'substrate', 'label': 'Substrate'})
        item.setdefault('filter_values', {})['substrate'] = ['Lightweight wall']
        path.write_text(json.dumps(data), encoding='utf-8')
        source = path.read_bytes()
        library = FirestoppingLibrary(self.root / 'library', self.store)
        detail = library.detail('penetration', 'pkb-001')
        self.assertEqual(next(field['value'] for field in detail['fields'] if field.get('column') == 'P'), 'Plasterboard wall')
        self.assertIn('Plasterboard wall', detail['subtitle'])
        self.assertEqual(library.listing('penetration', substrate='Plasterboard wall')['total'], 1)
        opened = library.edit('pkb-001')
        self.assertEqual(opened['draft']['rows'][0]['inputs']['P'], 'Plasterboard wall')
        legacy = deepcopy(opened['draft'])
        legacy['rows'][0]['inputs']['P'] = 'Concrete wall'
        snapshot = library._context('pkb-001')[3]
        library.edits.save('pkb-001', 0, data['firestopping']['source_sha256'], {
            'draft': legacy, 'pricing_token': opened['pricing_token'], 'amount': 150}, snapshot)
        self.assertEqual(library.edit('pkb-001')['draft']['rows'][0]['inputs']['P'], 'Concrete/masonry wall')
        self.assertEqual(path.read_bytes(), source)

    def test_legacy_conduit_records_and_manufacturer_totals_are_canonical_without_rewriting_source(self):
        path = self.root / 'library/library.json'
        data = json.loads(path.read_text(encoding='utf-8'))
        item = data['libraries']['penetration']['items'][0]
        item['estimate']['draft']['rows'][0]['inputs']['K'] = 'Conduit'
        item['fields'].append({'label': 'Service Type', 'column': 'K', 'value': 'Conduit'})
        data['libraries']['penetration']['filters'].append({'key': 'service_type', 'label': 'Service type'})
        item.setdefault('filter_values', {})['service_type'] = ['Conduit']
        path.write_text(json.dumps(data), encoding='utf-8')
        source = path.read_bytes()
        library = FirestoppingLibrary(self.root / 'library', self.store)
        detail = library.detail('penetration', 'pkb-001')
        self.assertEqual(next(field['value'] for field in detail['fields'] if field.get('label') == 'Services'), 'Conduits')
        self.assertEqual(library.edit('pkb-001')['draft']['rows'][0]['inputs']['K'], 'Conduits')
        self.assertEqual(library.service_types().count('Conduits'), 1)
        self.assertNotIn('Conduit', library.service_types())
        listing = library.listing('penetration', service_type='Conduits')
        self.assertEqual(listing['total'], 1)
        self.assertEqual(listing['counts']['manufacturers'], [
            {'name': 'Other manufacturer', 'count': 1},
            {'name': 'Sample manufacturer', 'count': 1}])
        self.assertEqual(path.read_bytes(), source)

    def test_collar_pipe_labour_removes_only_the_duplicate_effective_additional_hours(self):
        collar = {'globals': {}, 'rows': [{'id': 'collar', 'inputs': {
            'K': 'Plastic Pipes', 'Y': 'Selected collar', 'AL': 50,
            'AN': 1, 'AH': .25, 'O': 1}}]}
        before = deepcopy(collar)
        effective = self.library._library_draft(collar)
        self.assertIsNone(effective['rows'][0]['inputs']['AH'])
        self.assertEqual(collar, before)
        no_collar = deepcopy(collar)
        no_collar['rows'][0]['inputs']['Y'] = None
        self.assertEqual(self.library._library_draft(no_collar)['rows'][0]['inputs']['AH'], .25)
        no_pipe = deepcopy(collar)
        no_pipe['rows'][0]['inputs']['AL'] = None
        self.assertEqual(self.library._library_draft(no_pipe)['rows'][0]['inputs']['AH'], .25)
        no_positive_additional = deepcopy(collar)
        no_positive_additional['rows'][0]['inputs']['AH'] = 0
        self.assertEqual(self.library._library_draft(no_positive_additional)['rows'][0]['inputs']['AH'], 0)
        other_service = deepcopy(collar)
        other_service['rows'][0]['inputs']['K'] = 'D1 Power Cables'
        self.assertEqual(self.library._library_draft(other_service)['rows'][0]['inputs']['AH'], .25)
        self.assertEqual((self.root / 'library/library.json').read_bytes(), self.source_bytes)

    def test_save_reopen_updates_price_search_filters_and_reciprocal_links(self):
        before = self.protected()
        body = self.body(self.library.edit('pkb-001'))
        body['draft']['rows'][0]['inputs'].update(K='Edited service', V='Edited manufacturer', AI=75)
        saved = self.library.action('pkb-001', 'save', body)
        self.assertEqual((saved['revision'], saved['price']['amount']), (1, 175))
        reopened = FirestoppingLibrary(self.root / 'library', self.store)
        self.assertEqual(reopened.edit('pkb-001')['draft'], saved['draft'])
        found = reopened.listing('penetration', search='Edited service', manufacturer='Edited manufacturer')
        self.assertEqual(found['total'], 1)
        self.assertEqual(found['items'][0]['price']['amount'], 175)
        self.assertIn('FL-ID-001', found['items'][0]['title'])
        reverse = reopened.detail('technical', 'report-a-v1')['links'][0]
        self.assertEqual(reverse['title'], found['items'][0]['title'])
        self.assertIn('original workbook entry', reverse['notice'])
        self.assertEqual(reopened.detail('penetration', 'pkb-002')['price']['amount'], 150)
        self.assertEqual(self.protected(), before)
        self.assertEqual((self.root / 'library/library.json').read_bytes(), self.source_bytes)

    def test_source_diagram_upload_is_compressed_saved_thumbnails_and_can_revert(self):
        opened = self.library.edit('pkb-001')
        self.assertEqual(opened['diagram']['custom'], False)
        self.assertTrue(opened['diagram']['available'])
        source_full = self.library.diagram_asset('pkb-001')
        source_thumb = self.library.diagram_asset('pkb-001', True)
        self.assertEqual(source_full[0], self.source_image_bytes)
        self.assertEqual(source_thumb[1], 'image/jpeg')
        with Image.open(BytesIO(source_thumb[0])) as image:
            self.assertLessEqual(image.width, 240)
            self.assertLessEqual(image.height, 160)

        upload = BytesIO()
        Image.new('RGBA', (3200, 1200), (180, 40, 50, 180)).save(upload, format='PNG')
        body = self.body(opened)
        body['diagram'] = {'filename': 'site screenshot.PNG',
                           'content_base64': base64.b64encode(upload.getvalue()).decode('ascii')}
        saved = self.library.action('pkb-001', 'save', body)
        self.assertTrue(saved['diagram']['custom'])
        self.assertEqual(saved['diagram']['mime_type'], 'image/jpeg')
        self.assertIn('editable item overlay', self.library.detail('penetration', 'pkb-001')['notice'])
        self.assertLessEqual(saved['diagram']['width'], 2000)
        self.assertLessEqual(saved['diagram']['height'], 2000)
        full = self.library.diagram_asset('pkb-001')
        thumb = self.library.diagram_asset('pkb-001', True)
        self.assertTrue(full[0].startswith(b'\xff\xd8\xff'))
        self.assertTrue(thumb[0].startswith(b'\xff\xd8\xff'))
        self.assertLess(len(full[0]), len(upload.getvalue()))
        with Image.open(BytesIO(thumb[0])) as image:
            self.assertLessEqual(image.width, 240)
            self.assertLessEqual(image.height, 160)
        reopened = FirestoppingLibrary(self.root / 'library', self.store)
        self.assertEqual(reopened.diagram_asset('pkb-001')[0], full[0])
        self.assertEqual((self.root / 'library/library.json').read_bytes(), self.source_bytes)
        self.assertEqual((self.root / 'library/images/diagram-a.png').read_bytes(), self.source_image_bytes)

        remove = self.body(saved)
        remove['diagram'] = None
        reverted = reopened.action('pkb-001', 'save', remove)
        self.assertFalse(reverted['diagram']['custom'])
        self.assertTrue(reverted['diagram']['available'])
        self.assertEqual(reopened.diagram_asset('pkb-001')[0], self.source_image_bytes)

    def test_invalid_diagram_uploads_are_rejected_before_any_write(self):
        original = self.body(self.library.edit('pkb-001'))
        invalid = [
            {'filename': 'diagram.svg', 'content_base64': base64.b64encode(b'<svg/>').decode()},
            {'filename': 'diagram.png', 'content_base64': 'not-base64!'},
            {'filename': 'diagram.jpg', 'content_base64': base64.b64encode(b'not an image').decode()},
        ]
        for diagram in invalid:
            body = deepcopy(original)
            body['diagram'] = diagram
            with self.subTest(filename=diagram['filename']), self.assertRaises(ValidationError):
                self.library.action('pkb-001', 'save', body)
        self.assertEqual(self.library.edit('pkb-001')['revision'], 0)
        self.assertIsNone(self.library.edits.image('pkb-001'))

    def test_png_jpeg_and_webp_diagrams_are_accepted_and_normalized(self):
        current = self.library.edit('pkb-001')
        for extension, image_format in (('png', 'PNG'), ('jpg', 'JPEG'), ('webp', 'WEBP')):
            payload = BytesIO()
            Image.new('RGB', (900, 500), '#2f5d6c').save(payload, format=image_format)
            body = self.body(current)
            body['diagram'] = {'filename': f'screenshot.{extension}',
                               'content_base64': base64.b64encode(payload.getvalue()).decode('ascii')}
            with self.subTest(extension=extension):
                current = self.library.action('pkb-001', 'save', body)
                self.assertTrue(current['diagram']['custom'])
                self.assertEqual(current['diagram']['mime_type'], 'image/jpeg')
                self.assertTrue(self.library.diagram_asset('pkb-001')[0].startswith(b'\xff\xd8\xff'))

    def test_shared_items_follow_saved_sell_prices_without_rewriting_the_source(self):
        config = deepcopy(self.data['firestopping']['configuration'])
        worker = next(field for field in definition(config)['row_fields'] if field['column'] == 'W')['options'][0]
        product = next(item for item in config['catalog']['inventory'] if item['sales_description'] == worker)
        old_price = product['sales_price']
        self.assertGreater(old_price, 0)
        body = self.body(self.library.edit('pkb-001'))
        body['draft']['rows'][0]['inputs'] = {'O': 1, 'W': worker, 'AH': 1}
        original = self.library.action('pkb-001', 'calculate', body)['price']['amount']
        self.library.action('pkb-001', 'save', body)
        old_editor = self.body(self.library.edit('pkb-001'))
        # Enter a supplier cost and a markup through the same configuration
        # override that the Main Library saves.
        config['inventory'][product['id']] = {'supplier_price': old_price, 'markup': 1}
        self.store.save_configuration(config)
        self.assertEqual(self.library.refresh_main_prices(), {'priced': 2, 'unavailable': []})
        with self.store.connect() as db:
            self.assertAlmostEqual(db.execute(
                'SELECT amount FROM firestopping_live_prices WHERE id=?', ('pkb-001',)).fetchone()[0], original * 2)
        reopened = FirestoppingLibrary(self.root / 'library', self.store)
        self.assertAlmostEqual(reopened.detail('penetration', 'pkb-001')['price']['amount'], original * 2)
        self.assertAlmostEqual(reopened.edit('pkb-001')['price']['amount'], original * 2)
        refreshed = self.library.action('pkb-001', 'refresh-pricing', old_editor)
        self.assertEqual(refreshed['pricing_basis'], 'shared')
        self.assertAlmostEqual(refreshed['price']['amount'], original * 2)
        config['inventory'][product['id']]['supplier_price'] = old_price * 1.5
        self.store.save_configuration(config)
        with self.assertRaisesRegex(LibraryConflict, 'Main Library prices have changed'):
            reopened.action('pkb-001', 'save', self.body(refreshed))
        current = reopened.edit('pkb-001')
        self.assertAlmostEqual(current['price']['amount'], original * 3)
        self.assertEqual(current['source_price']['amount'], 150)
        self.assertEqual(current['revision'], 1)
        self.assertEqual((self.root / 'library/library.json').read_bytes(), self.source_bytes)

        # A removed option must not produce a lower price by dropping its cost.
        config['catalog']['inventory'] = [r for r in config['catalog']['inventory'] if r['id'] != product['id']]
        for rates in config['catalog']['rate_groups'].values():
            rates[:] = [rate for rate in rates if rate.get('inventory_id') != product['id']]
        config['inventory'].pop(product['id'])
        self.store.save_configuration(config)
        unavailable = reopened.detail('penetration', 'pkb-001')
        self.assertIsNone(unavailable['price'])
        self.assertIn('no longer available', unavailable['price_error'])

    def test_stale_revision_and_injected_outputs_cannot_overwrite(self):
        other = FirestoppingLibrary(self.root / 'library', self.store)
        stale = self.body(other.edit('pkb-001'))
        self.library.action('pkb-001', 'save', stale)
        with self.assertRaises(LibraryConflict):
            other.action('pkb-001', 'save', stale)
        current = self.body(other.edit('pkb-001'))
        mutations = [lambda b: b.update(price=1), lambda b: b.update(revision=True),
                     lambda b: b.update(pricing_token='0' * 64),
                     lambda b: b['draft']['rows'][0]['inputs'].update(H=1),
                     lambda b: b['draft']['rows'].append(deepcopy(b['draft']['rows'][0]))]
        for mutate in mutations:
            invalid = deepcopy(current)
            mutate(invalid)
            with self.subTest(mutation=mutate), self.assertRaises(ValidationError):
                other.action('pkb-001', 'save', invalid)
        self.assertEqual(other.edit('pkb-001')['revision'], 1)

    def test_oversized_library_text_is_rejected_before_commit(self):
        for column in ('K', 'T', 'V'):
            body = self.body(self.library.edit('pkb-001'))
            body['draft']['rows'][0]['inputs']['K'] = None
            body['draft']['rows'][0]['inputs'][column] = 'x' * 2000
            with self.subTest(column=column), self.assertRaisesRegex(ValidationError, 'nothing has been saved'):
                self.library.action('pkb-001', 'save', body)
            self.assertEqual(self.library.edits.stamp(), (0, 0))
            self.assertEqual(self.library.listing('penetration')['total'], 2)
            self.assertEqual(self.library.edit('pkb-001')['revision'], 0)
        with self.store.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM firestopping_prices').fetchone()[0], 0)

    def test_source_version_changes_retain_saved_values_but_refuse_edit(self):
        self.library.action('pkb-001', 'save', self.body(self.library.edit('pkb-001')))
        self.data['firestopping']['source_sha256'] = 'b' * 64
        (self.root / 'library/library.json').write_text(json.dumps(self.data), encoding='utf-8')
        with self.assertRaises(LibraryConflict):
            self.library.edit('pkb-001')
        self.assertFalse(self.library.detail('penetration', 'pkb-001')['editable'])
        self.assertEqual(self.library.edits.stamp(), (1, 1))
        self.data['firestopping']['calculator_source_sha256'] = 'c' * 64
        (self.root / 'library/library.json').write_text(json.dumps(self.data), encoding='utf-8')
        with self.assertRaises(LibraryConflict):
            self.library.edit('pkb-002')

    def test_confirmed_delete_hides_item_and_removes_mutable_overlays_without_changing_source(self):
        before = self.source_bytes
        self.library.action('pkb-001', 'save', self.body(self.library.edit('pkb-001')))
        receipt = self.library.action('pkb-001', 'delete', {})
        self.assertEqual(receipt, {'deleted': True, 'id': 'pkb-001'})
        self.assertEqual(self.library.listing('penetration')['total'], 1)
        self.assertEqual(self.library.overview()['libraries'][0]['count'], 1)
        with self.assertRaises(ReferenceNotFound):
            self.library.detail('penetration', 'pkb-001')
        with self.assertRaises(ReferenceNotFound):
            self.library.edit('pkb-001')
        reopened = FirestoppingLibrary(self.root / 'library', self.store)
        self.assertEqual(reopened.listing('penetration')['total'], 1)
        self.assertFalse(any(link['id'] == 'pkb-001'
                             for link in reopened.detail('technical', 'report-a-v1')['links']))
        with self.store.connect() as db:
            self.assertEqual(db.execute('SELECT id FROM firestopping_deleted').fetchall(), [('pkb-001',)])
            self.assertEqual(db.execute('SELECT count(*) FROM firestopping_items').fetchone()[0], 0)
            self.assertEqual(db.execute('SELECT count(*) FROM firestopping_links WHERE penetration_id=?', ('pkb-001',)).fetchone()[0], 0)
        self.assertEqual((self.root / 'library/library.json').read_bytes(), before)
        with self.assertRaises(ValidationError):
            self.library.action('pkb-002', 'delete', {'unexpected': True})


class FirestoppingApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temp.name)
        editable_library(cls.root / 'library')
        cls.server = create_server(0, cls.root / 'api.sqlite3', library_directory=cls.root / 'library')
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        cls.temp.cleanup()

    def request(self, method, suffix, body=None, headers=None):
        connection = StaffConnection(self.server, timeout=30)
        try:
            connection.request(method, '/api/libraries/penetration/pkb-001/' + suffix,
                body=json.dumps(body) if body is not None else None,
                headers={'Content-Type': 'application/json', **(headers or {})})
            response = connection.getresponse()
            return response.status, json.loads(response.read())
        finally:
            connection.close()

    def raw_request(self, suffix):
        connection = StaffConnection(self.server, timeout=30)
        try:
            connection.request('GET', '/api/libraries/penetration/pkb-001/' + suffix)
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_routes_conflicts_and_origin_guards(self):
        status, edit = self.request('GET', 'edit')
        self.assertEqual(status, 200)
        body = {key: edit[key] for key in ('draft', 'revision', 'pricing_token')}
        self.assertEqual(self.request('PUT', 'save', body)[0], 405)
        self.assertEqual(self.request('POST', 'save', body, {'Origin': 'https://example.com'})[0], 403)
        self.assertEqual(self.request('POST', 'save', body, {'Host': 'example.com'})[0], 403)
        self.assertEqual(self.request('POST', 'calculate', body)[0], 200)
        self.assertEqual(self.request('POST', 'save', body)[0], 200)
        self.assertEqual(self.request('POST', 'save', body)[0], 409)
        self.assertEqual(self.request('GET', 'edit')[1]['revision'], edit['revision'] + 1)

    def test_diagram_and_thumbnail_routes_serve_valid_images(self):
        for suffix, maximum in (('image', None), ('thumbnail', (240, 160))):
            status, headers, payload = self.raw_request(suffix)
            self.assertEqual(status, 200)
            self.assertIn(headers['Content-Type'], {'image/png', 'image/jpeg'})
            with Image.open(BytesIO(payload)) as image:
                if maximum:
                    self.assertLessEqual(image.width, maximum[0])
                    self.assertLessEqual(image.height, maximum[1])
        status, _, _ = self.raw_request('unknown')
        self.assertEqual(status, 404)

    def test_firestopping_pdf_download_embeds_linked_library_thumbnail(self):
        edit = self.request('GET', 'edit')[1]
        draft = deepcopy(edit['draft'])
        draft['rows'][0]['library_item_id'] = 'pkb-001'
        connection = StaffConnection(self.server, timeout=30)
        try:
            connection.request('POST', '/api/penetration/report.pdf',
                body=json.dumps({'draft': draft}), headers={'Content-Type': 'application/json'})
            response = connection.getresponse()
            payload = response.read()
            self.assertEqual(response.status, 200, payload[:300])
        finally:
            connection.close()
        reader = PdfReader(BytesIO(payload))
        images = [image.get_object() for page in reader.pages
                  for image in page['/Resources']['/XObject'].values()]
        self.assertTrue(any(image.get('/Subtype') == '/Image' and image.get('/Width') <= 240
                            and image.get('/Height') <= 160 and image.get('/Width') > 0
                            for image in images))

    def test_z_delete_route_requires_same_origin_and_empty_confirmed_request(self):
        self.assertEqual(self.request('POST', 'delete', {}, {'Origin': 'https://example.com'})[0], 403)
        self.assertEqual(self.request('POST', 'delete', {'unexpected': True})[0], 400)
        status, receipt = self.request('POST', 'delete', {})
        self.assertEqual((status, receipt), (200, {'deleted': True, 'id': 'pkb-001'}))
        self.assertEqual(self.request('GET', 'edit')[0], 404)
        self.assertEqual(self.request('POST', 'delete', {})[0], 404)


if __name__ == '__main__':
    unittest.main()
