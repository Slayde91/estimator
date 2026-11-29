"""Public system identities must survive ordinary authoring and library imports."""
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from estimator.storage import Store
from estimator.catalog import ValidationError
from estimator.technical_library_edits import FACETS, ManualTechnicalLibrary
from estimator.technical_public_ids import _allocated_ids, public_item
from estimator.technical_item_exports import prepare_technical_item
from test_firestopping_library import editable_library


class TechnicalPublicIdTests(unittest.TestCase):
    def test_current_transit_box_names_in_library_search_editor_and_download(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            editable_library(root / 'library')
            lib = ManualTechnicalLibrary(root / 'library', Store(root / 'state.sqlite3'))
            key = 'legacy-transit-box'
            url = 'https://tfire.com.au/documents/FyreBOX-Manual'
            record = lib.technical_edit('report-a-v1', for_display=False)['record']
            record.update(id=key, title='FyreBOX Circular', source_label='Trafalgar')
            record['filter_values'].update(manufacturer=['Trafalgar'], report=['FC10266-01-5'])
            record['sources'] = [{'label': 'Trafalgar report', 'filename': 'FyreBOX-original.pdf'}]
            record['fields'] = [
                {'label': 'System Products', 'value': 'SuperSTOPPER Circular'},
                {'label': 'Collar', 'value': 'SuperStopper Circular (150 mm only)'},
                {'label': 'Installation Details', 'value': 'Use FyreBOX Maxi with FyreFLEX.'},
                {'label': 'Report Number', 'value': 'FC10266-01-5',
                 'report_links': [{'label': 'FC10266-01-5', 'url': url}]},
            ]
            lib.technical_edits.save(key, 0, 'b' * 64, record, created=True)
            detail = lib.detail('technical', key)
            editor = lib.technical_edit(key)['record']
            export = prepare_technical_item({'id': key}, library=lib, include_diagrams=False)
            for result in (detail, editor, export):
                fields = {field['label']: field for field in result['fields']}
                self.assertEqual(fields['System Products']['value'], 'SuperSTOPPER Transit Box')
                self.assertEqual(fields['Collar']['value'], 'SuperSTOPPER Transit Box (150 mm only)')
                self.assertIn('SuperSTOPPER Maxi with FyreFLEX', fields['Installation Details']['value'])
                self.assertEqual(fields['Report Number']['report_links'][0]['url'], url)
            self.assertEqual(detail['sources'][0]['filename'], 'FyreBOX-original.pdf')
            self.assertEqual(lib.technical_edits.read()[0][key]['record'], record)
            for query in ('SuperSTOPPER Transit Box', 'SuperSTOPPER Circular', 'FyreBOX Maxi'):
                cards = lib.listing('technical', search=query)['items']
                self.assertEqual([card['id'] for card in cards], [key])
                self.assertIn('SuperSTOPPER Transit Box', cards[0]['summary'])

    def test_one_sequence_concurrent_replay_reserves_deleted_numbers(self):
        with TemporaryDirectory() as folder:
            store = Store(Path(folder) / 'state.sqlite3')
            self.assertEqual(_allocated_ids(store, {'b', 'a'}), {'a': 'CF-01', 'b': 'CF-02'})
            with ThreadPoolExecutor(max_workers=2) as workers:
                results = list(workers.map(lambda keys: _allocated_ids(store, keys), ({'b', 'c'}, {'c', 'b'})))
            self.assertEqual(results[0], results[1])
            reopened = Store(store.path)
            numbers = _allocated_ids(reopened, {'a', 'd'})
            self.assertEqual(numbers, {'a': 'CF-01', 'b': 'CF-02', 'c': 'CF-03', 'd': 'CF-04'})
            self.assertEqual(_allocated_ids(reopened, {'b'})['b'], 'CF-02')

    def test_contextual_id_and_bondek_are_public_only(self):
        record = {'id': 'tv-example', 'title': 'Trafalgar: 2590 — Bondeck floor',
                  'subtitle': '2590 — Bondeck floor', 'source_code': '2590',
                  'fields': [{'label': 'ID', 'value': 'tv-example'},
                             {'label': 'Barrier Construction', 'value': 'Bondeck slab, 2590 mm.',
                              'table': {'columns': ['ID', 'Construction'], 'rows': [['2590', 'Bondeck 65 mm']]}},
                             {'label': 'System Products', 'value': 'SNAP 63R and SNAP 100 Low-Top Stack'}],
                  'sources': [{'label': 'SNAP product filter, system 2590', 'url': 'https://www.snapcollars.com.au/product-filter'}]}
        before = deepcopy(record)
        result = public_item({'_technical_public_ids': {'tv-example': 'CF-01'}}, 'tv-example', record)
        self.assertEqual(record, before)
        self.assertEqual(result['title'], 'Trafalgar: CF-01 — Bondek floor')
        self.assertEqual(result['subtitle'], 'CF-01 — Bondek floor')
        self.assertEqual(result['fields'][0]['value'], 'CF-01')
        self.assertEqual(result['fields'][1], record['fields'][2])
        self.assertEqual(result['fields'][2], {'label': 'Barrier Type', 'value': 'Floors'})
        self.assertEqual(result['fields'][3]['value'], 'Bondek slab, 2590 mm.')
        self.assertEqual(result['fields'][3]['table'], {'columns': ['Construction'], 'rows': [['Bondek 65 mm']]})
        self.assertEqual(result['sources'][0]['url'], record['sources'][0]['url'])
        self.assertNotIn('2590', result['sources'][0]['label'])

    def test_public_layout_for_sparse_records_and_custom_fields(self):
        record = {'fields': [
            {'label': 'Report Number', 'value': 'Report A', 'url': 'https://example.org/report.pdf'},
            {'label': 'Diagrams & Figures', 'value': '', 'images': [{'id': 'drawing', 'caption': 'Detail A'}]},
            {'label': 'Custom B', 'value': 'first'},
            {'label': 'FRL', 'value': '-/60/60'},
            {'label': 'Custom A', 'value': 'unchanged'},
            {'label': 'ID', 'value': 'V1'},
            {'label': 'Custom B', 'value': 'second'},
        ]}
        original = deepcopy(record)
        for data in ({}, {'_technical_public_ids': {'test': 'V1'}}):
            result = public_item(data, 'test', record)
            self.assertEqual(result['fields'], [original['fields'][i] for i in (5, 3, 4, 2, 6, 1, 0)])
            self.assertEqual(record, original)

    def test_service_description_and_compact_classification_share_one_detail_row(self):
        source = 'Nitrile rubber lagged copper pipe'
        for raw, assignments, label, value in (
                (source, ['Lagged Copper Pipes'], 'Service', source),
                ('Cables on a tray', ['Cable Bundles', 'Power Cables'], 'Service', 'Cable Bundle'),
                ('Cables and pipes', ['Mixed Services', 'Cable Bundles', 'Copper Pipes'], 'Service', 'Mixed Services'),
                ('', ['Cable Bundles', 'Data Cables'], 'Services', 'Cable Bundle'),
                ('', ['Mixed Services', 'Copper Pipes'], 'Services', 'Mixed Services')):
            with self.subTest(service=raw, assignments=assignments):
                fields = [{'label': 'Services', 'value': 'Legacy selections'}, {'label': 'Service', 'value': raw},
                          {'label': 'Service Size / Configuration', 'value': 'Assessed configuration'}]
                data = {'_technical_discovery': {'test': {'services': assignments}}}
                detail = public_item(data, 'test', {'fields': fields})
                rows = {f['label']: f['value'] for f in detail['fields']}
                self.assertEqual(rows, {label: value, 'Service Size / Configuration': 'Assessed configuration'})
                editor = public_item(data, 'test', {'fields': fields}, for_editor=True)
                editable = {f['label']: f['value'] for f in editor['fields']}
                self.assertEqual(editable['Service'], raw)
                self.assertEqual(editable['Services'].splitlines(), assignments)

    def test_required_field_order_and_filter_values_on_detail(self):
        facets = {'manufacturer': ['Firefly'], 'category': ['Electrical & Communications'],
                  'services': ['Data Cables', 'Power Cables'], 'substrate': ['Concrete wall']}
        record = {'fields': [{'label': label, 'value': value} for label, value in (
            ('Installation Type', 'Service Penetration'), ('Services', 'Old service label'),
            ('ID', 'V1'), ('Barrier Construction', '100 mm concrete wall'),
            ('System Products', 'FIREFLYMastic HP'), ('Report Number', 'Sample report'))]}
        data = {'_technical_discovery': {'test': facets}, '_technical_public_ids': {'test':'V1'}}
        display = public_item(data, 'test', record)
        self.assertEqual([field['label'] for field in display['fields']], [
            'ID', 'Manufacturer', 'System Products', 'Barrier Type', 'Barrier Construction', 'Category',
            'Services', 'Report Number'])
        self.assertEqual(display['fields'][6]['value'].splitlines(), facets['services'])
        self.assertEqual(display['system_id_label'], 'CLASSIFIRE System ID')

    def test_global_cross_manufacturer_identity_roundtrip_and_native_ids(self):
        with TemporaryDirectory() as directory:
            folder = Path(directory)
            editable_library(folder / 'library')
            lib = ManualTechnicalLibrary(folder / 'library', Store(folder / 'state.sqlite3'))
            base = lib.technical_edit('report-a-v1', for_display=False)['record']
            def insert(key, manufacturer, system_id=None):
                record = deepcopy(base)
                record.update(id=key, title=f'{manufacturer} — collar', source_label='User-created Technical Library item')
                record['filter_values'].update(manufacturer=[manufacturer], report=['Sample report'],
                    category=['Plumbing & Hydraulic'], substrate=['Concrete/masonry wall'], orientation=['Vertical'],
                    type=['Core hole'], services=['Copper Pipes'], frl=['-/120/120'])
                record['fields'] = [f for f in record['fields'] if f['label'] != 'ID']
                if not any(field['label'] == 'Report Number' for field in record['fields']):
                    record['fields'].append({'label': 'Report Number', 'value': 'Sample report'})
                if system_id is not None:
                    record['fields'].append({'label': 'ID', 'value': system_id})
                lib.technical_edits.save(key, 0, 'c' * 64, record, created=True)
            for key, maker, source in [('supplier-z', 'Snap', 'SNAP 3100'), ('supplier-m', 'Allproof', None),
                                        ('supplier-b', 'Trafalgar', '7612'), ('supplier-a', 'Promat', 'sys_var_8811_au'),
                                        ('native-firefly', 'Firefly', 'V1'), ('native-boss', 'BOSS', 'BF-2001')]:
                insert(key, maker, source)
            before = dict(lib._load()['_technical_public_ids'])
            insert('existing-fendix', 'Fendix')
            choices = lib._load()['_technical_public_ids']
            self.assertEqual({key: choices[key] for key in before}, before)
            self.assertEqual([choices[k] for k in ('supplier-a', 'supplier-b', 'supplier-m', 'supplier-z')],
                             ['CF-01', 'CF-02', 'CF-03', 'CF-04'])
            self.assertEqual([choices[k] for k in ('native-firefly','native-boss','existing-fendix')],
                             ['V1','BF-2001','CF-05'])
            for key in ('supplier-a','supplier-b','supplier-m','supplier-z','existing-fendix'):
                self.assertEqual(lib.detail('technical',key)['classifire_system_id'],choices[key])
            for key in ('native-firefly', 'native-boss'):
                detail = lib.detail('technical', key)
                editor = lib.technical_edit(key)['record']
                export = prepare_technical_item({'id': key}, library=lib, include_diagrams=False)
                self.assertNotIn('classifire_system_id', detail)
                for view in (detail, editor, export['record']):
                    self.assertEqual(view['system_id_label'], 'CLASSIFIRE System ID')
                    self.assertEqual(view['source_code'], choices[key])
            key = 'supplier-z'
            edit = lib.technical_edit(key)
            rec = edit['record']
            self.assertEqual(next(f['value'] for f in rec['fields'] if f['label']=='ID'), 'CF-04')
            normalized = [{'label': f['label'], 'value': f.get('value','')} for f in rec['fields']]
            next(f for f in normalized if f['label']=='ID')['value'] = 'CF-01'
            report = next(f for f in rec['fields'] if f['label']=='Report Number')
            body = {'revision':edit['revision'], 'source_sha256':edit['source_sha256'], 'request_key':None,
                    'title':rec['title'], 'facets':{k:rec['filter_values'][k] for k,_ in FACETS},
                    'fields':normalized, 'report':{'number':report['value'], 'url':''}}
            invalid = deepcopy(body)
            next(f for f in invalid['fields'] if f['label'] == 'ID')['value'] = {'invalid': 'type'}
            with self.assertRaises(ValidationError):
                lib.technical_save(key, invalid)
            lib.technical_save(key, body)
            self.assertEqual(next(f['value'] for f in lib.technical_edit(key, for_display=False)['record']['fields']
                                  if f['label']=='ID'), 'SNAP 3100')
            checked = prepare_technical_item({'id':key},library=lib,include_diagrams=False)
            self.assertEqual(next(f['value'] for f in checked['fields'] if f['label']=='ID'), 'CF-04')
            self.assertEqual(lib.listing('technical',search='CF-04')['items'][0]['id'],key)
            self.assertEqual(lib.listing('technical',search='SNAP 3100')['total'],0)

