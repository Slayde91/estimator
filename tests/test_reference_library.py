"""Synthetic library fixtures: no supplier documents or workbook content in Git."""

from copy import deepcopy
import hashlib
from io import BytesIO
import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest.mock import patch

from PIL import Image

from feature_client import StaffConnection
from estimator.catalog import ValidationError
from estimator.reference_library import ReferenceLibrary, ReferenceNotFound
from estimator.server import create_server
from estimator.technical_library_edits import ManualTechnicalLibrary
from scripts.install_reference_library import install


def sample_library(root):
    root.mkdir(parents=True, exist_ok=True)
    (root / 'documents').mkdir(exist_ok=True)
    (root / 'images').mkdir(exist_ok=True)
    pdf = b'%PDF-1.4\nSynthetic reference bytes for transport checks.\n%%EOF'
    png = b'\x89PNG\r\n\x1a\nSynthetic image transport bytes'
    (root / 'documents/report-a.pdf').write_bytes(pdf)
    (root / 'images/diagram-a.png').write_bytes(png)
    data = {'schema_version': 1, 'notice': 'References retain their source conditions.',
            'documents': [{'id': 'report-a', 'filename': 'Sample report.pdf', 'sha256': hashlib.sha256(pdf).hexdigest(), 'pages': 2}],
            'images': [{'id': 'diagram-a', 'filename': 'image1.png', 'extension': '.png', 'sha256': hashlib.sha256(png).hexdigest()}],
            'libraries': {'penetration': {'filters': [{'key': 'manufacturer', 'label': 'Manufacturer'}], 'items': [
                {'id': 'pkb-001', 'title': 'PKB-001', 'subtitle': 'Copper service', 'summary': 'Example installation', 'source_label': 'Workbook · CALC row 4',
                 'fields': [{'label': 'Description', 'value': '<script>literal source text</script>'}, {'label': 'Installation', 'value': 'Apply sample sealant around copper pipe.'}],
                 'sources': [{'label': 'CALC row 4', 'filename': 'Example.xlsb', 'sheet': 'CALC', 'row': 4}],
                 'images': [{'id': 'diagram-a', 'caption': 'Original workbook diagram'}], 'filter_values': {'manufacturer': ['Sample manufacturer']}},
                {'id': 'pkb-002', 'title': 'PKB-002', 'summary': 'No supplied report', 'filter_values': {'manufacturer': ['Other manufacturer']}}]},
                'technical': {'filters': [{'key': 'report', 'label': 'Report'}], 'items': [
                    {'id': 'report-a-v1', 'title': 'V1 — Copper service', 'subtitle': 'Sample report · revision 2',
                     'sources': [{'label': 'Table 1, PDF page 2', 'filename': 'Sample report.pdf', 'document_id': 'report-a', 'page': 2}],
                     'fields': [{'label': 'System', 'value': 'V1'}], 'filter_values': {'report': ['Sample report']}}]}},
            'links': [{'penetration_id': 'pkb-001', 'technical_id': 'report-a-v1', 'relationship': 'Matching installation text; check report conditions.'}]}
    (root / 'library.json').write_text(json.dumps(data), encoding='utf-8')
    return data, pdf, png


class ReferenceLibraryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / 'library'
        self.data, self.pdf, self.png = sample_library(self.root)
        self.library = ReferenceLibrary(self.root)

    def test_summary_counts_cover_inventory_even_when_listing_is_filtered(self):
        for kind in ('technical', 'penetration'):
            full = self.library.listing(kind)['counts']
            filtered = self.library.listing(kind, search='no-record-can-match', limit='1')
            self.assertEqual(filtered['total'], 0)
            self.assertEqual(filtered['counts'], full)
            self.assertGreaterEqual(sum(row['count'] for row in full['manufacturers']), full['total'])
            self.assertEqual(full['linked'] + full['unlinked'], full['total'])

    def write(self, data):
        (self.root / 'library.json').write_text(json.dumps(data), encoding='utf-8')

    def test_missing_library_has_usable_empty_state(self):
        library = ReferenceLibrary(self.root / 'absent')
        self.assertFalse(library.overview()['libraries'][0]['available'])
        self.assertEqual(library.listing('technical')['items'], [])
        with self.assertRaises(ReferenceNotFound):
            library.detail('technical', 'missing')

    def test_unreadable_library_index_is_a_bounded_validation_error(self):
        with patch('estimator.reference_library.Path.stat', side_effect=PermissionError('denied')):
            with self.assertRaisesRegex(ValidationError, 'could not be read'):
                self.library.overview()

    def test_preparation_and_first_listing_share_validation_and_reload_changes(self):
        with patch.object(self.library, '_validate', wraps=self.library._validate) as validate:
            self.library.listing('penetration')
            self.assertEqual(self.library.listing('technical')['total'], 1)
            self.assertEqual(validate.call_count, 1)
            self.data['libraries']['technical']['items'][0]['title'] = 'Updated source title'
            self.write(self.data)
            self.library.overview()
            self.assertEqual(validate.call_count, 2)

    def test_server_accepts_requests_while_installed_library_is_preparing(self):
        started, resume, refresh_queued = threading.Event(), threading.Event(), threading.Event()
        def prepare(kind):
            started.set()
            resume.wait(10)
        # The pricing worker has its own tests. Observe the handoff so no worker
        # is left using the temporary library when this test tears it down.
        with (
            patch.object(ManualTechnicalLibrary, 'listing', side_effect=prepare) as listing,
            patch.object(ManualTechnicalLibrary, 'queue_main_price_refresh', side_effect=refresh_queued.set),
        ):
            server = create_server(0, self.root.parent / 'test.sqlite3', library_directory=self.root, warm_libraries=True)
            try:
                self.assertTrue(started.wait(2))
                thread = threading.Thread(target=server.serve_forever, daemon=True)
                thread.start()
                try:
                    from http.client import HTTPConnection
                    connection = HTTPConnection(*server.server_address, timeout=5)
                    try:
                        connection.request('GET', '/')
                        self.assertEqual(connection.getresponse().status, 200)
                        self.assertFalse(refresh_queued.is_set())
                    finally:
                        connection.close()
                finally:
                    server.shutdown()
                    thread.join()
            finally:
                resume.set()
                queued = refresh_queued.wait(5)
                server.server_close()
            self.assertTrue(queued, 'Library preparation did not hand off the pricing refresh.')
            listing.assert_called_once_with('penetration')

    def test_search_filters_pagination_and_source_preservation(self):
        self.assertEqual(self.library.listing('penetration', search='COPPER sealant')['total'], 1)
        self.assertEqual(self.library.listing('penetration', manufacturer='Other manufacturer')['items'][0]['id'], 'pkb-002')
        self.assertEqual(self.library.listing('penetration', offset='1', limit='1')['items'][0]['id'], 'pkb-002')
        item = self.library.detail('penetration', 'pkb-001')
        self.assertEqual(item['fields'][0]['value'], '<script>literal source text</script>')
        self.assertEqual(item['sources'][0]['row'], 4)
        item['fields'].clear()
        self.assertEqual(len(self.library.detail('penetration', 'pkb-001')['fields']), 2)

    def test_libraries_return_a_full_200_item_page_and_the_remaining_items(self):
        for source in self.data['libraries'].values():
            source['items'].extend({'id': f'page-{i:03}', 'title': f'Page fixture {i:03}'} for i in range(205))
        self.write(self.data)
        for kind in self.data['libraries']:
            with self.subTest(kind=kind):
                first = self.library.listing(kind, search='Page fixture', limit='200')
                last = self.library.listing(kind, search='Page fixture', limit='200', offset='200')
                self.assertEqual((first['total'], len(first['items']), len(last['items'])), (205, 200, 5))
                self.assertEqual(len({item['id'] for item in first['items'] + last['items']}), 205)

    def test_one_edge_is_reciprocal_and_unmatched_rows_stay_unlinked(self):
        left = self.library.detail('penetration', 'pkb-001')['links'][0]
        right = self.library.detail('technical', left['id'])['links'][0]
        self.assertEqual((left['kind'], right['kind'], right['id']), ('technical', 'penetration', 'pkb-001'))
        self.assertEqual(left['relationship'], right['relationship'])
        self.assertEqual(self.library.detail('penetration', 'pkb-002')['links'], [])

    def test_legacy_firefly_reports_gain_a_working_manufacturer_filter(self):
        self.data['documents'][0]['filename'] = 'Synthetic FIREFLYBATT substrate report.pdf'
        source = self.data['libraries']['technical']['items'][0]
        source['fields'].append({'label': 'Barrier Construction', 'value': 'Concrete wall'})
        self.write(self.data)
        original = (self.root / 'library.json').read_bytes()
        result = self.library.listing('technical', manufacturer='Firefly', substrate='Concrete/masonry wall')
        self.assertEqual([item['id'] for item in result['items']], [source['id']])
        options = next(f['options'] for f in result['filters'] if f['key'] == 'manufacturer')
        self.assertEqual(options, [{'value': 'Firefly', 'label': 'Firefly'}])
        self.assertEqual(self.library.listing('technical', manufacturer='Promat')['total'], 0)
        self.assertEqual(self.library.detail('technical', source['id'])['manufacturers'], ['Firefly'])
        self.assertEqual(self.library.detail('technical', source['id'])['technical_basis']['source_fields'], source['fields'])
        self.assertEqual((self.root / 'library.json').read_bytes(), original)

    def test_all_explicit_manufacturers_remain_available_alongside_firefly(self):
        technical = self.data['libraries']['technical']
        technical['filters'].append({'key': 'manufacturer', 'label': 'Manufacturer'})
        self.data['documents'][0]['filename'] = 'Synthetic FIREFLY report.pdf'
        source = technical['items'][0]
        for key, values in (('promat', ['Promat']), ('trafalgar', ['Trafalgar']), ('multi', ['Supplier A', 'Supplier B'])):
            item = deepcopy(source)
            item['id'] = key
            item['filter_values']['manufacturer'] = values
            technical['items'].append(item)
        field_item = deepcopy(source)
        field_item['id'] = 'field-manufacturer'
        field_item['fields'].append({'label': 'Manufacturer', 'value': 'Supplier C'})
        technical['items'].append(field_item)
        self.write(self.data)
        result = self.library.listing('technical')
        names = [o['value'] for f in result['filters'] if f['key'] == 'manufacturer' for o in f['options']]
        self.assertEqual(names, ['Firefly', 'Promat', 'Supplier A', 'Supplier B', 'Supplier C', 'Trafalgar'])
        for name, key in (('Promat', 'promat'), ('Trafalgar', 'trafalgar'), ('Supplier A', 'multi'), ('Supplier B', 'multi'), ('Supplier C', 'field-manufacturer')):
            self.assertEqual(self.library.listing('technical', manufacturer=name)['items'][0]['id'], key)

    def test_incidental_firefly_text_does_not_classify_an_unrelated_report(self):
        item = self.data['libraries']['technical']['items'][0]
        item['title'] = 'Comparison mentioning FIREFLY'
        item['fields'].append({'label': 'Installation Details', 'value': 'FIREFLY is mentioned here.'})
        item['sources'][0]['filename'] = 'Unregistered FIREFLY filename.pdf'
        self.write(self.data)
        self.assertEqual(self.library.listing('technical', manufacturer='Firefly')['total'], 0)

    def test_substrate_replaces_table_filter_and_matches_each_supported_barrier(self):
        library = self.data['libraries']['technical']
        library['filters'].append({'key': 'table', 'label': 'Table'})
        source = library['items'][0]
        source['filter_values']['table'] = ['Table 1']
        source['fields'].append({'label': 'Barrier Construction', 'value':
                                 'Plasterboard walls and concrete/masonry walls'})
        self.write(self.data)
        original = (self.root / 'library.json').read_bytes()
        for substrate in ('Plasterboard wall', 'Concrete/masonry wall'):
            listing = self.library.listing('technical', substrate=substrate, report='Sample report')
            self.assertEqual([item['id'] for item in listing['items']], [source['id']])
            self.assertNotIn('table', {field['key'] for field in listing['filters']})
            self.assertEqual(listing['filters'][1]['label'], 'Substrate')
        self.assertEqual(self.library.listing('technical', substrate='Concrete/masonry floor')['total'], 0)
        with self.assertRaises(ValidationError):
            self.library.listing('technical', table='Table 1')
        self.assertEqual((self.root / 'library.json').read_bytes(), original)
        self.assertEqual(self.library._load()['libraries']['technical'], library)
        self.assertEqual(self.library.detail('technical', source['id'])['technical_basis']['source_fields'], source['fields'])

    def test_derived_substrate_does_not_authorize_undeclared_imported_filter_keys(self):
        source = self.data['libraries']['technical']['items'][0]
        source['filter_values']['substrate'] = ['Plasterboard wall']
        self.write(self.data)
        with self.assertRaises(ValidationError):
            self.library.overview()

    def test_substrate_filter_is_recomputed_after_source_refresh(self):
        source = self.data['libraries']['penetration']['items'][0]
        source['fields'].append({'label': 'Substrate', 'value': 'Concrete wall'})
        self.write(self.data)
        self.assertEqual(self.library.listing('penetration', substrate='Concrete/masonry wall')['total'], 1)
        source['fields'][-1]['value'] = 'Speedpanel wall'
        self.write(self.data)
        self.assertEqual(self.library.listing('penetration', substrate='Concrete/masonry wall')['total'], 0)
        self.assertEqual(self.library.listing('penetration', substrate='Speedpanel wall')['total'], 1)

    def test_invalid_edges_duplicate_ids_and_page_references_are_rejected(self):
        mutations = [
            lambda d: d['links'][0].update(technical_id='missing'),
            lambda d: d['links'].append(deepcopy(d['links'][0])),
            lambda d: d['libraries']['penetration']['items'].append(deepcopy(d['libraries']['penetration']['items'][0])),
            lambda d: d['libraries']['technical']['items'][0]['sources'][0].update(page=3),
            lambda d: d['libraries']['technical']['items'][0]['sources'][0].update(document_id='diagram-a'),
            lambda d: d['images'][0].update(extension='.svg'),
        ]
        for mutate in mutations:
            with self.subTest(mutation=mutate):
                invalid = deepcopy(self.data)
                mutate(invalid)
                self.write(invalid)
                with self.assertRaises(ValidationError):
                    ReferenceLibrary(self.root).overview()

    def test_bad_queries_and_path_references_cannot_escape_library(self):
        for query in ({'limit': '0'}, {'limit': '201'}, {'offset': '-1'}, {'limit': 'inf'}, {'unknown': 'x'}, {'search': 'a' * 501}):
            with self.subTest(query=query), self.assertRaises(ValidationError):
                self.library.listing('penetration', **query)
        for key in ('../private', 'C:/secret', 'x\\y', 'report-a.pdf', 'a\n'):
            with self.subTest(key=key), self.assertRaises(ValidationError):
                self.library.asset(key)
        with self.assertRaises(ReferenceNotFound):
            self.library.asset('diagram-a')

    def test_asset_fingerprints_fail_closed_and_local_index_refreshes(self):
        self.assertEqual(self.library.asset('report-a')[0], self.pdf)
        self.assertEqual(self.library.asset('diagram-a', False)[0], self.png)
        (self.root / 'documents/report-a.pdf').write_bytes(self.pdf.replace(b'Synthetic', b'Modified!'))
        with self.assertRaisesRegex(ValidationError, 'changed'):
            self.library.asset('report-a')
        self.data['libraries']['penetration']['items'][1]['title'] = 'Updated source title'
        self.write(self.data)
        self.assertEqual(self.library.detail('penetration', 'pkb-002')['title'], 'Updated source title')

    def test_diagrams_remain_attached_to_their_source_table_field(self):
        field = {'label': 'Installation concept', 'value': '',
                 'images': [{'id': 'diagram-a', 'caption': 'Table cell, page 2'}]}
        self.data['libraries']['technical']['items'][0]['fields'].append(field)
        self.write(self.data)
        actual = next(value for value in self.library.detail('technical', 'report-a-v1')['fields']
                      if value['label'] == 'Illustration')
        self.assertEqual(actual['images'][0]['id'], field['images'][0]['id'])
        self.assertEqual(actual['images'][0]['caption'], 'Contact the manufacturer for further information')
        self.assertEqual(self.data['libraries']['technical']['items'][0]['fields'][-1]['images'][0]['caption'],
                         'Table cell, page 2')
        self.assertEqual(self.library.asset(actual['images'][0]['id'], False)[0], self.png)
        for invalid in ('missing', 'report-a'):
            self.data['libraries']['technical']['items'][0]['fields'][-1]['images'][0]['id'] = invalid
            self.write(self.data)
            with self.assertRaises(ValidationError):
                ReferenceLibrary(self.root).overview()

    def test_embedded_source_tables_preserve_row_pairings_and_search(self):
        field = {'label': 'Service', 'value': '', 'table': {
            'columns': ['Service', 'Wrap', 'FRL'],
            'rows': [['Small', '600 mm', '120'], ['Small', '750 mm', '180']]}}
        self.data['libraries']['technical']['items'][0]['fields'].append(field)
        self.write(self.data)
        actual = next(value for value in self.library.detail('technical', 'report-a-v1')['fields']
                      if value['label'] == 'Service')
        self.assertEqual(actual['table'], field['table'])
        self.assertEqual(self.library.listing('technical', search='750')['total'], 1)
        field['table']['rows'][0].pop()
        self.write(self.data)
        with self.assertRaises(ValidationError):
            ReferenceLibrary(self.root).overview()

    def test_technical_projection_updates_search_and_detail_without_changing_imported_evidence(self):
        item = self.data['libraries']['technical']['items'][0]
        item['fields'] = [{'label': 'Service', 'value': 'Synthetic pipe'},
                          {'label': 'Service Size', 'value': 'Up to 110mm'},
                          {'label': 'Max Aperture Size', 'value': '200 x 200 mm'},
                          {'label': 'Lead Time', 'value': 'Never-index-this-delivery-term'},
                          {'label': 'Source table notes', 'value': 'Internal extraction notes'},
                          {'label': 'Service Wrap', 'value': 'None'},
                          {'label': 'Empty', 'value': ''}]
        self.write(self.data)
        original = (self.root / 'library.json').read_bytes()
        detail = self.library.detail('technical', item['id'])
        labels = {field['label'] for field in detail['fields']}
        self.assertIn('Service Size / Configuration', labels)
        self.assertIn('Maximum Opening Size', labels)
        self.assertTrue({'Lead Time', 'Source table notes', 'Empty'}.isdisjoint(labels))
        self.assertEqual(next(field['value'] for field in detail['fields'] if field['label'] == 'Service Wrap'), 'None')
        self.assertEqual(detail['technical_basis']['source_fields'], item['fields'])
        self.assertEqual(self.library.listing('technical', search='configuration 110mm')['total'], 1)
        self.assertEqual(self.library.listing('technical', search='Never-index-this-delivery-term')['total'], 0)
        self.assertEqual(self.library._load()['libraries']['technical']['items'][0], item)
        self.assertEqual((self.root / 'library.json').read_bytes(), original)

    def test_asset_symlinks_outside_the_library_are_not_served(self):
        target = Path(self.temp.name) / 'outside.pdf'
        target.write_bytes(self.pdf)
        link = self.root / 'documents/report-a.pdf'
        link.unlink()
        try:
            link.symlink_to(target)
        except OSError:
            self.skipTest('This account cannot create symbolic links.')
        with self.assertRaisesRegex(ValidationError, 'outside'):
            self.library.asset('report-a')

    def test_installation_copies_verified_assets_and_retains_previous_bundle(self):
        destination = Path(self.temp.name) / 'installed'
        receipt = install(self.root, destination)
        self.assertTrue(receipt['installed'])
        self.assertEqual(receipt['assets'], 2)
        self.assertEqual(ReferenceLibrary(destination).asset('report-a')[0], self.pdf)
        before = (destination / 'library.json').read_bytes()
        with self.assertRaisesRegex(ValueError, 'already installed'):
            install(self.root, destination)
        self.data['libraries']['penetration']['items'][0]['title'] = 'Reviewed update'
        self.write(self.data)
        receipt = install(self.root, destination, replace=True)
        self.assertEqual((Path(receipt['backup']) / 'library.json').read_bytes(), before)
        self.assertEqual(ReferenceLibrary(destination).detail('penetration', 'pkb-001')['title'], 'Reviewed update')
        self.assertFalse(list(destination.parent.glob('.reference-library-*')))

    def test_installation_does_not_expand_valid_index_past_reader_limit(self):
        compact = (json.dumps(self.data, ensure_ascii=False, separators=(',', ':')) + '\n').encode('utf-8')
        (self.root / 'library.json').write_bytes(compact)
        limit = len(compact)
        self.assertGreater(len(json.dumps(self.data, ensure_ascii=False, indent=2).encode('utf-8')), limit)
        destination = Path(self.temp.name) / 'installed'
        with patch('estimator.reference_library.MAX_INDEX', limit):
            receipt = install(self.root, destination)
            self.assertTrue(receipt['installed'])
            self.assertEqual(ReferenceLibrary(destination).asset('report-a')[0], self.pdf)
        self.assertLessEqual((destination / 'library.json').stat().st_size, limit)
        self.assertEqual(json.loads((destination / 'library.json').read_bytes()), self.data)

    def test_installation_refuses_changed_assets_without_disturbing_destination(self):
        destination = Path(self.temp.name) / 'installed'
        install(self.root, destination)
        original = (destination / 'library.json').read_bytes()
        (self.root / 'documents/report-a.pdf').write_bytes(self.pdf + b'altered')
        with self.assertRaisesRegex(ValidationError, 'changed'):
            install(self.root, destination, replace=True)
        self.assertEqual((destination / 'library.json').read_bytes(), original)
        self.assertEqual(ReferenceLibrary(destination).asset('report-a')[0], self.pdf)
        self.assertFalse(list(destination.parent.glob('.reference-library-*')))
        with self.assertRaisesRegex(ValueError, 'separate'):
            install(self.root, self.root)


class ReferenceLibraryApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.root = Path(cls.temp.name)
        cls.data, cls.pdf, cls.png = sample_library(cls.root / 'library')
        original = BytesIO()
        Image.new('RGB', (1200, 800), 'navy').save(original, format='PNG')
        (cls.root / 'library/images/technical-only.png').write_bytes(original.getvalue())
        cls.data['images'].append({'id': 'technical-only', 'filename': 'technical-only.png', 'extension': '.png',
                                   'sha256': hashlib.sha256(original.getvalue()).hexdigest()})
        cls.data['libraries']['technical']['items'][0]['images'] = [{'id': 'technical-only', 'caption': 'Illustration'}]
        shared = {**cls.data['images'][-1], 'id': 'shared-diagram', 'filename': 'shared-diagram.png'}
        (cls.root / 'library/images/shared-diagram.png').write_bytes(original.getvalue())
        cls.data['images'].append(shared)
        cls.data['libraries']['technical']['items'][0]['fields'].append(
            {'label': 'Illustration', 'value': '', 'images': [{'id': 'shared-diagram'}]})
        cls.data['libraries']['penetration']['items'][1]['images'] = [{'id': 'shared-diagram'}]
        (cls.root / 'library/library.json').write_text(json.dumps(cls.data), encoding='utf-8')
        cls.server = create_server(0, cls.root / 'test.sqlite3', library_directory=cls.root / 'library')
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()
        cls.temp.cleanup()

    def request(self, path, headers=None):
        connection = StaffConnection(self.server, timeout=15)
        try:
            connection.request('GET', path, headers=headers or {})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_navigation_and_bidirectional_links(self):
        status, _, body = self.request('/api/libraries')
        self.assertEqual(status, 200)
        self.assertEqual([item['count'] for item in json.loads(body)['libraries']], [2, 1])
        status, _, body = self.request('/api/libraries/penetration?search=copper&limit=1')
        self.assertEqual(status, 200)
        item = json.loads(body)['items'][0]
        status, _, body = self.request('/api/libraries/penetration/' + item['id'])
        linked = json.loads(body)['links'][0]
        status, _, body = self.request('/api/libraries/' + linked['kind'] + '/' + linked['id'])
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['links'][0]['id'], item['id'])

    def test_technical_illustrations_only_serve_an_embedded_preview(self):
        raw = '/api/libraries/images/technical-only'
        embedded = {'Sec-Fetch-Dest': 'image', 'Sec-Fetch-Site': 'same-origin'}
        status, headers, content = self.request(raw + '/preview', embedded)
        self.assertEqual((status, headers['Content-Type']), (200, 'image/jpeg'))
        self.assertNotIn('Content-Disposition', headers)
        with Image.open(BytesIO(content)) as image:
            self.assertEqual(image.size, (780, 520))
        for other in ({}, {**embedded, 'Sec-Fetch-Dest': 'document'}, {**embedded, 'Sec-Fetch-Dest': 'empty'},
                      {**embedded, 'Sec-Fetch-Site': 'cross-site'}):
            with self.subTest(headers=other):
                self.assertEqual(self.request(raw + '/preview', other)[0], 403)
        for path in (raw, '/api/libraries/replicas/technical-only'):
            self.assertEqual(self.request(path, embedded)[0], 404)
        status, _, body = self.request('/api/libraries/technical/report-a-v1')
        self.assertEqual(status, 200)
        self.assertNotIn('image_replicas', json.loads(body))

    def test_linked_illustration_requires_an_embedded_view_via_both_libraries(self):
        embedded = {'Sec-Fetch-Dest': 'image', 'Sec-Fetch-Site': 'same-origin'}
        standalone = {**embedded, 'Sec-Fetch-Dest': 'document'}
        for route in ('images/shared-diagram/preview', 'images/shared-diagram/thumbnail',
                      'images/shared-diagram', 'penetration/pkb-002/image', 'penetration/pkb-002/thumbnail',
                      'penetration/pkb-002/preview'):
            with self.subTest(route=route):
                path = '/api/libraries/' + route
                self.assertIn(self.request(path, standalone)[0], (403, 404))
                self.assertIn(self.request(path)[0], (403, 404))
                status, headers, payload = self.request(path, embedded)
                self.assertEqual(status, 200)
                self.assertTrue(headers['Content-Type'].startswith('image/'))
                with Image.open(BytesIO(payload)) as image:
                    image.verify()

    def test_reviewed_replica_is_optional_presentation_with_separate_original_transport(self):
        folder = self.root / 'library/replicas'
        folder.mkdir()
        self.addCleanup(folder.rmdir)
        payload = b'\x89PNG\r\n\x1a\nSynthetic AI illustration bytes'
        fingerprint = hashlib.sha256(payload).hexdigest()
        path = folder / (fingerprint + '.png')
        path.write_bytes(payload); self.addCleanup(path.unlink)
        index = folder / 'index.json'
        index.write_text(json.dumps({'version': 1, 'images': {'diagram-a': {
            'source_sha256': hashlib.sha256(self.png).hexdigest(), 'file': path.name,
            'sha256': fingerprint, 'review': 'visual_review_passed'}}}), encoding='utf-8')
        self.addCleanup(index.unlink)
        status, _, body = self.request('/api/libraries/penetration/pkb-001')
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)['image_replicas'], {'diagram-a': '/api/libraries/replicas/diagram-a'})
        status, headers, body = self.request('/api/libraries/replicas/diagram-a')
        self.assertEqual((status, headers['Content-Type'], body), (200, 'image/png', payload))
        status, _, body = self.request('/api/libraries/images/diagram-a')
        self.assertEqual((status, body), (200, self.png))

    def test_pdf_ranges_and_original_bytes(self):
        route = '/api/libraries/documents/report-a.pdf'
        status, headers, body = self.request(route)
        self.assertEqual((status, body), (200, self.pdf))
        self.assertEqual(headers['Content-Type'], 'application/pdf')
        self.assertTrue(headers['Content-Disposition'].startswith('inline;'))
        for span, expected in [('bytes=0-4', self.pdf[:5]), ('bytes=-5', self.pdf[-5:]), ('bytes=5-', self.pdf[5:])]:
            with self.subTest(span=span):
                status, headers, body = self.request(route, {'Range': span})
                self.assertEqual((status, body), (206, expected))
                self.assertIn('Content-Range', headers)
        for span in ('bytes=9999-', 'bytes=10-1', 'bytes=0-1,4-5', 'bytes=-0', 'nonsense'):
            self.assertEqual(self.request(route, {'Range': span})[0], 416)
        self.assertEqual(self.request('/api/libraries/images/diagram-a')[2], self.png)

    def test_origin_queries_and_unknown_references_are_rejected(self):
        self.assertEqual(self.request('/api/libraries', {'Origin': 'https://example.com'})[0], 403)
        self.assertEqual(self.request('/api/libraries', {'Host': 'example.com'})[0], 403)
        for route in ('/api/libraries/penetration?search=a&search=b', '/api/libraries/technical?limit=999'):
            self.assertEqual(self.request(route)[0], 400)
        for route in ('/api/libraries/technical/missing', '/api/libraries/documents/missing.pdf', '/api/libraries/documents/../private.pdf', '/api/libraries/images/report-a'):
            self.assertEqual(self.request(route)[0], 404)


if __name__ == '__main__':
    unittest.main()
