from copy import deepcopy
import hashlib
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from uuid import NAMESPACE_URL, uuid5
import sqlite3

from PIL import Image

from estimator.catalog import ValidationError
from estimator.reference_library import ReferenceNotFound
from estimator.storage import Store
from estimator.technical_discovery import SNAP_FILTER_SOURCE
from estimator.technical_item_exports import prepare_technical_item
from estimator.technical_library_edits import ManualTechnicalLibrary, SOURCE_IMAGE_PREFIX
from scripts.install_snap_library import install, variant_record_id
from test_firestopping_library import editable_library


class SnapLibraryInstallTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.source = self.root / 'library'
        editable_library(self.source)
        self.base_index = (self.source / 'library.json').read_bytes()
        self.store = Store(self.root / 'state.sqlite3')
        self.library = ManualTechnicalLibrary(self.source, self.store)
        image = BytesIO()
        Image.new('RGB', (60, 45), 'white').save(image, format='PNG')
        self.png = image.getvalue()
        (self.root / 'drawing.png').write_bytes(self.png)
        self.digest = hashlib.sha256(self.png).hexdigest()
        self.image_id = SOURCE_IMAGE_PREFIX + self.digest
        self.systems = []
        for number in (1, 2):
            key = 'user-technical-' + uuid5(NAMESPACE_URL, f'Snap Fire Systems AU/system/{number}').hex
            record = {'id': key, 'title': f'Example {number}', 'summary': '', 'subtitle': '',
                      'source_label': SNAP_FILTER_SOURCE, 'editable': True,
                      'sources': [{'label': 'Product', 'url': 'https://www.snapcollars.com.au/product/example'}],
                      'fields': [{'label': 'ID', 'value': f'SNAP {number}'},
                                 {'label': 'Manufacturer', 'value': 'Snap'},
                                 {'label': 'System Products', 'value': 'Example collar'},
                                 {'label': 'Installation Details', 'value': 'Install as shown in the drawing.'},
                                 {'label': 'FRL', 'value': '-/120/90'}],
                      'filter_values': {'manufacturer': ['Snap'], 'frl': ['-/120/90'], 'services': ['PEX-AL-PEX']}}
            self.systems.append({'record': record, 'drawings': [
                {'path': 'drawing.png', 'sha256': self.digest, 'caption': 'Drawing page 1'}]})

    def write_manifest(self, systems, apply):
        manifest = self.root / 'manifest.json'
        manifest.write_text(json.dumps({'systems': systems}), encoding='utf-8')
        return install(manifest, self.source, self.store.path, apply)

    def test_atomic_import_shared_png_search_export_and_idempotent_replay(self):
        baseline = self.library.listing('technical')['total']
        self.assertEqual(self.write_manifest(self.systems, False)['planned'], 2)
        self.assertEqual(self.library.listing('technical')['total'], baseline)
        result = self.write_manifest(self.systems, True)
        self.assertEqual((result['new'], result['new_drawings'], result['drawing_references']), (2, 1, 2))
        ids = [system['record']['id'] for system in self.systems]
        found = self.library.listing('technical', manufacturer='Snap', frl='-/120/90', inspection='1')
        self.assertEqual({row['id'] for row in found['items']}, set(ids))
        services = next(f['options'] for f in found['filters'] if f['key'] == 'services')
        self.assertEqual(next(s['group'] for s in services if s['value'] == 'PEX-AL-PEX'), 'Plastic pipes')
        self.assertEqual(self.library.detail('technical', ids[0])['images'][0]['id'], self.image_id)
        self.assertEqual(self.library.asset(self.image_id, pdf=False), (self.png, 'image/png', self.image_id + '.png'))
        self.assertTrue(self.library.image_thumbnail(self.image_id).startswith(b'\xff\xd8'))
        self.assertEqual(prepare_technical_item({'id': ids[0]}, library=self.library)['images'][0]['source_sha256'], self.digest)
        self.assertEqual(self.write_manifest(self.systems, True)['already_verified'], 2)
        self.assertEqual(self.library.listing('technical')['total'], baseline + 2)
        self.assertEqual((self.source / 'library.json').read_bytes(), self.base_index)
        # A shared source remains available until the last referring record is removed.
        for key in ids:
            edit = self.library.technical_edit(key)
            self.library.technical_delete(key, {'revision': edit['revision'], 'source_sha256': edit['source_sha256']})
            if key == ids[0]:
                self.assertEqual(self.library.asset(self.image_id, pdf=False)[0], self.png)
        with self.assertRaises(ReferenceNotFound):
            self.library.asset(self.image_id, pdf=False)

    def test_legacy_snap_cast_in_resolves_to_core_hole_in_filters_editor_and_exports(self):
        filters = {'manufacturer': 'Snap', 'frl': '-/120/90', 'services': 'PEX-AL-PEX',
                   'type': 'Core hole', 'orientation': 'Horizontal', 'substrate': 'Concrete/masonry floor',
                   'category': 'Plumbing & Hydraulic'}
        for system, opening in zip(self.systems, ('Cast-in', 'Core hole')):
            facets = {key: [value] for key, value in filters.items()}
            system['record']['filter_values'] = {**facets, 'type': [opening]}
        self.write_manifest(self.systems, True)
        listing = self.library.listing('technical', inspection='1', **filters)
        key = self.systems[0]['record']['id']
        self.assertEqual({row['id'] for row in listing['items']}, {system['record']['id'] for system in self.systems})
        types = next(f['options'] for f in listing['filters'] if f['key'] == 'type')
        self.assertNotIn('Cast-in', [option['value'] for option in types])
        self.assertEqual(self.library.detail('technical', key)['inspection_options']['type'], ['Core hole'])
        editor = self.library.technical_edit(key)
        self.assertEqual(editor['record']['filter_values']['type'], ['Core hole'])
        stored, _ = self.library.technical_edits.read()
        self.assertEqual(stored[key]['record']['filter_values']['type'], ['Cast-in'])
        item = prepare_technical_item({'id': key}, library=self.library, inspection_filters=filters)
        self.assertIn(('Type', 'Core hole'), [(field['label'], field['value']) for field in item['fields']])
        legacy = {**filters, 'type': 'Cast-in'}
        self.assertEqual(self.library.listing('technical', inspection='1', **legacy)['total'], 2)
        item = prepare_technical_item({'id': key}, library=self.library, inspection_filters=legacy)
        self.assertIn(('Type', 'Core hole'), [(field['label'], field['value']) for field in item['fields']])

    def test_legacy_conflicting_opening_types_resolve_from_each_record(self):
        core, oversized = 'Core hole', 'Oversized core hole'
        for system, values, product in zip(self.systems, ([oversized, core], [core, oversized]),
                                           ('Sealant', 'Example batt')):
            record = system['record']
            record['filter_values']['type'] = values
            record['fields'].append({'label': 'Type', 'value': '\n'.join(values)})
            next(f for f in record['fields'] if f['label'] == 'System Products')['value'] = product
        self.write_manifest(self.systems, True)
        stored, _ = self.library.technical_edits.read()
        for system, expected in zip(self.systems, (core, oversized)):
            key = system['record']['id']
            detail = self.library.detail('technical', key)
            self.assertEqual(detail['inspection_options']['type'], [expected])
            self.assertEqual(next(f['value'] for f in detail['fields'] if f['label'] == 'Type'), expected)
            self.assertEqual(self.library.technical_edit(key)['record']['filter_values']['type'], [expected])
            listing = self.library.listing('technical', manufacturer='Snap', type=expected)
            self.assertEqual([row['id'] for row in listing['items']], [key])
            self.assertEqual(stored[key]['record']['filter_values']['type'], system['record']['filter_values']['type'])

    def test_conflict_rolls_back_earlier_row_and_preserves_existing_record(self):
        self.write_manifest([self.systems[1]], True)
        conflicts = deepcopy(self.systems)
        conflicts[1]['record']['title'] = 'Conflicting import'
        with self.assertRaisesRegex(ValueError, 'Existing record differs'):
            self.write_manifest(conflicts, True)
        rows, _ = self.library.technical_edits.read()
        self.assertEqual(set(rows), {self.systems[1]['record']['id']})
        self.assertEqual(next(iter(rows.values()))['record']['title'], 'Example 2')
        self.assertEqual(next(iter(rows.values()))['revision'], 1)

    def test_tampered_drawing_and_unknown_fields_fail_closed(self):
        systems = deepcopy(self.systems)
        systems[0]['record']['fields'].append({'label': 'Invented attribute', 'value': 'No'})
        with self.assertRaisesRegex(ValueError, 'Unrecognised'):
            self.write_manifest(systems, True)
        self.assertEqual(self.library.technical_edits.read()[0], {})
        self.write_manifest(self.systems, True)
        with self.store.connect() as db:
            db.execute('UPDATE technical_library_source_images SET image_data=?', (b'corrupt',))
        with self.assertRaisesRegex(ValueError, 'Existing source drawing differs'):
            self.write_manifest(self.systems, True)
        with self.assertRaisesRegex(ValidationError, 'could not be verified'):
            self.library.asset(self.image_id, pdf=False)

    def test_unavailable_drawing_is_recorded_without_an_illustration(self):
        system = self.systems[0]
        system['drawings'] = []
        with self.assertRaisesRegex(ValueError, 'Missing drawing'):
            self.write_manifest([system], True)
        system['record']['fields'].append({'label': 'Source Issues', 'value': 'No matching published drawing.'})
        self.assertEqual(self.write_manifest([system], True)['new_drawings'], 0)
        item = self.library.detail('technical', system['record']['id'])
        self.assertFalse(item['images'])
        self.assertIsNone(item['thumbnail_url'])

    def correction(self):
        old = self.root / 'previous.json'
        old.write_text(json.dumps({'systems': self.systems}), encoding='utf-8')
        install(old, self.source, self.store.path, True)
        corrected = deepcopy(self.systems[:1])
        corrected[0]['record']['title'] = 'Reviewed installation'
        graphic = self.root / 'reviewed.png'
        Image.new('RGB', (50, 40), 'blue').save(graphic)
        digest = hashlib.sha256(graphic.read_bytes()).hexdigest()
        corrected[0]['drawings'][0].update(path=graphic.name, sha256=digest, caption='Verified revised drawing')
        new = self.root / 'corrected.json'
        new.write_text(json.dumps({'systems': corrected}), encoding='utf-8')
        return {'manifest': new, 'library': self.source, 'database': self.store.path, 'previous_manifest': old,
                'expected_manifest_sha256': hashlib.sha256(new.read_bytes()).hexdigest(),
                'expected_previous_manifest_sha256': hashlib.sha256(old.read_bytes()).hexdigest(),
                'withdraw_system_ids': [2]}

    def state(self):
        with self.store.connect() as db:
            tables = ('technical_library_items', 'technical_library_source_images', 'technical_library_links', 'snap_library_corrections')
            return {t: db.execute('SELECT * FROM ' + t + ' ORDER BY rowid').fetchall() for t in tables
                    if db.execute('SELECT 1 FROM sqlite_master WHERE name=?', (t,)).fetchone()}

    def variation(self):
        report = 'https://docs.snapcollars.com.au/FCO1234.pdf'
        page = report + '#page=24'
        parent = self.systems[0]['record']
        parent['sources'] = [
            {'label': 'SNAP selector', 'url': 'https://www.snapcollars.com.au/product-filter'},
            {'label': 'Product', 'url': 'https://www.snapcollars.com.au/products/fire-collar/EXAMPLE'},
            {'label': 'FCO1234', 'url': report}]
        parent['fields'].append({'label': 'Report Number', 'value': 'FCO1234',
                                 'report_links': [{'label': 'FCO1234', 'url': report}]})
        old = self.root / 'old.json'
        old.write_text(json.dumps({'systems': self.systems}), encoding='utf-8')
        install(old, self.source, self.store.path, True)
        systems = deepcopy(self.systems)
        systems[0]['record']['title'] = 'Example 1, concrete'
        child = deepcopy(self.systems[0])
        key = variant_record_id(1, 'masonry-130')
        child['record'].update(id=key, title='Example 1, masonry')
        child['record']['fields'][0]['value'] = 'SNAP 1 / masonry-130'
        child['record']['fields'].append({'label': 'Barrier Construction', 'value': '130 mm masonry wall'})
        child['record']['sources'].append({'label': 'FCO1234 Table 3, p24', 'url': page})
        drawing = self.root / 'masonry.png'
        Image.new('RGB', (30, 32), 'blue').save(drawing)
        child['drawings'].append({'path': drawing.name, 'sha256': hashlib.sha256(drawing.read_bytes()).hexdigest(),
                                  'caption': 'Masonry configuration, assessment p24'})
        systems.append(child)
        addition = {'parent_system_id': 1, 'variant_key': 'masonry-130', 'record_id': key, 'evidence_urls': [page]}
        after = {'systems': systems, 'variant_review': {'updated_record_ids': [parent['id']], 'additions': [addition]}}
        target = self.root / 'variants.json'
        args = {'manifest': target, 'library': self.source, 'database': self.store.path, 'previous_manifest': old,
                'expected_previous_manifest_sha256': hashlib.sha256(old.read_bytes()).hexdigest(), 'variants': True}
        return after, args

    def variation_args(self, snapshot, args):
        args['manifest'].write_text(json.dumps(snapshot), encoding='utf-8')
        return {**args, 'expected_manifest_sha256': hashlib.sha256(args['manifest'].read_bytes()).hexdigest()}

    def test_variant_release_preserves_parent_link_keeps_own_id_images_and_replays(self):
        after, args = self.variation()
        args = self.variation_args(after, args)
        parent, untouched, child = [s['record']['id'] for s in after['systems']]
        self.assertEqual(child, 'user-technical-' + uuid5(NAMESPACE_URL, 'Snap Fire Systems AU/system/1/variant/masonry-130').hex)
        initial, _ = self.library.technical_edits.read()
        with self.store.connect() as db:
            db.execute('INSERT INTO technical_library_links VALUES (?,?,?,?,?,?,?)',
                       ('penetration-example', parent, 'left', initial[parent]['source_sha256'], 1, 'before', 3))
        before = self.state()
        preview = install(**args)
        self.assertEqual((preview['planned_updates'], preview['planned_additions'], preview['planned_drawings']), (1, 1, 1))
        self.assertEqual((preview['reviewed_updated_ids'], preview['reviewed_added_ids']), ([parent], [child]))
        self.assertEqual(before, self.state())
        result = install(**args, apply=True)
        self.assertEqual((result['updated'], result['added'], result['withdrawn'], result['systems']), (1, 1, 0, 3))
        rows, _ = self.library.technical_edits.read()
        self.assertEqual(rows[untouched], initial[untouched])
        self.assertEqual(rows[parent]['revision'], initial[parent]['revision'] + 1)
        self.assertEqual(rows[child]['revision'], 1)
        self.assertEqual(len(rows[child]['record']['images']), 2)
        self.assertEqual(rows[child]['record']['images'][0], rows[parent]['record']['images'][0])
        final = self.state()
        link = final['technical_library_links'][0]
        self.assertEqual((link[1], link[3], link[6]), (parent, rows[parent]['source_sha256'], 4))
        self.assertEqual(rows[child]['record']['title'], 'Example 1, masonry')
        detail = self.library.detail('technical', child)
        self.assertEqual(detail['id'], child)
        self.assertIn('130 mm masonry wall', detail['subtitle'])
        replay = install(**args, apply=True)
        self.assertEqual((replay['replay'], replay['added'], replay['updated'], replay['already_verified']), (True, 0, 0, 3))
        self.assertEqual(final, self.state())

    def test_variant_release_rejects_unreviewed_changes_parentage_and_inexact_evidence(self):
        original, args = self.variation()
        before = self.state()
        for mistake in ('omitted update', 'undeclared addition', 'removed parent', 'invalid parent', 'unstable key',
                        'wrong display ID', 'missing source product', 'unlinked page', 'non-assessment page',
                        'same configuration', 'repeated descriptor'):
            with self.subTest(mistake=mistake):
                after = deepcopy(original)
                review = after['variant_review']
                descriptor = review['additions'][0]
                child = after['systems'][-1]['record']
                if mistake == 'omitted update':
                    review['updated_record_ids'].clear()
                elif mistake == 'undeclared addition':
                    extra = deepcopy(after['systems'][-1])
                    extra['record']['id'] = variant_record_id(1, 'extra')
                    after['systems'].append(extra)
                elif mistake == 'removed parent':
                    after['systems'].pop(1)
                elif mistake == 'invalid parent':
                    descriptor['parent_system_id'] = 3
                elif mistake == 'unstable key':
                    descriptor['variant_key'] = 'Masonry 130'
                elif mistake == 'wrong display ID':
                    child['fields'][0]['value'] = 'SNAP 2'
                elif mistake == 'missing source product':
                    child['sources'].pop(1)
                elif mistake == 'unlinked page':
                    descriptor['evidence_urls'][0] += '0'
                elif mistake == 'non-assessment page':
                    descriptor['evidence_urls'][0] = 'https://docs.snapcollars.com.au/Other.pdf#page=24'
                    child['sources'][-1]['url'] = descriptor['evidence_urls'][0]
                elif mistake == 'same configuration':
                    child['fields'].pop()  # Compared to the parent, only the variant ID now differs.
                else:
                    review['additions'] *= 2
                with self.assertRaises(ValueError):
                    install(**self.variation_args(after, args), apply=True)
                self.assertEqual(before, self.state())

    def test_variant_collision_and_mid_transaction_failure_preserve_all_existing_state(self):
        after, args = self.variation()
        args = self.variation_args(after, args)
        key = after['systems'][-1]['record']['id']
        with self.store.connect() as db:
            db.execute('INSERT INTO technical_library_links VALUES (?,?,?,?,?,?,?)',
                       ('penetration-example', key, 'left', 'historical', 0, 'before', 1))
        before = self.state()
        with self.assertRaisesRegex(ValueError, 'already owns'):
            install(**args, apply=True)
        self.assertEqual(before, self.state())
        with self.store.connect() as db:
            db.execute('DELETE FROM technical_library_links WHERE technical_id=?', (key,))
            db.execute("CREATE TRIGGER reject_variant BEFORE INSERT ON technical_library_items "
                       "BEGIN SELECT RAISE(ABORT, 'variant write failure'); END")
        before = self.state()
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'variant write failure'):
            install(**args, apply=True)
        self.assertEqual(before, self.state())
        with self.store.connect() as db:
            db.execute('DROP TRIGGER reject_variant')
        install(**args, apply=True)
        context = self.library.technical_edit(key)
        self.library.technical_delete(key, {'revision': context['revision'], 'source_sha256': context['source_sha256']})
        before = self.state()
        with self.assertRaisesRegex(ValueError, 'missing, edited, deleted'):
            install(**args, apply=True)
        self.assertEqual(before, self.state())

    def test_unpinned_or_ordinary_import_cannot_publish_assessed_variants(self):
        after, args = self.variation()
        before = self.state()
        pinned = self.variation_args(after, args)
        for change in ({'variants': False, 'withdraw_system_ids': []}, {'withdraw_system_ids': []},
                       {'previous_manifest': None}, {'expected_manifest_sha256': 'b' * 64},
                       {'expected_previous_manifest_sha256': None}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                install(**{**pinned, **change}, apply=True)
        with self.assertRaisesRegex(ValueError, 'explicit variant reconciliation'):
            install(args['manifest'], self.source, self.store.path, True)
        after.pop('variant_review')
        args = self.variation_args(after, args)
        with self.assertRaisesRegex(ValueError, 'explicit variant reconciliation'):
            install(args['manifest'], self.source, self.store.path, True)
        self.assertEqual(before, self.state())

    def test_correction_changes_hash_and_images_keeps_links_and_withdraws_once(self):
        args = self.correction()
        key, removed = [s['record']['id'] for s in self.systems]
        initial, _ = self.library.technical_edits.read()
        with self.store.connect() as db:
            db.execute('INSERT INTO technical_library_links VALUES (?,?,?,?,?,?,?)',
                       ('penetration-example', key, 'penetration-source', initial[key]['source_sha256'], 1, 'earlier', 3))
        before = self.state()
        (self.root / 'drawing.png').unlink()  # The published source bytes remain in the DB.
        preview = install(**args)
        self.assertEqual((preview['planned_updates'], preview['planned_withdrawals'], preview['planned_drawings']), (1, 1, 1))
        self.assertEqual(self.state(), before)
        result = install(**args, apply=True)
        self.assertEqual((result['updated'], result['withdrawn'], result['new_drawings']), (1, 1, 1))
        rows, _ = self.library.technical_edits.read()
        self.assertEqual(rows.keys(), initial.keys())
        self.assertEqual(rows[removed]['record'], initial[removed]['record'])
        self.assertEqual(rows[removed]['source_sha256'], initial[removed]['source_sha256'])
        self.assertTrue(rows[removed]['deleted'])
        self.assertEqual(rows[removed]['revision'], initial[removed]['revision'] + 1)
        self.assertEqual(rows[key]['revision'], initial[key]['revision'] + 1)
        self.assertNotEqual(rows[key]['source_sha256'], initial[key]['source_sha256'])
        self.assertNotEqual(rows[key]['record']['images'], initial[key]['record']['images'])
        self.assertEqual(rows[key]['record']['title'], 'Reviewed installation')
        self.assertEqual(self.library.detail('technical', key)['images'][0]['id'], rows[key]['record']['images'][0]['id'])
        with self.assertRaises(ReferenceNotFound):
            self.library.detail('technical', removed)
        final = self.state()
        link = final['technical_library_links'][0]
        self.assertEqual((link[1], link[3], link[4], link[6]), (key, rows[key]['source_sha256'], 1, 4))
        self.assertEqual(len(final['technical_library_source_images']), 2)
        self.assertTrue(install(**args, apply=True)['replay'])
        self.assertEqual(install(args['manifest'], self.source, self.store.path, True)['already_verified'], 1)
        self.assertEqual(self.state(), final)

    def test_correction_requires_verified_manifest_hashes_and_exact_authorized_stable_ids(self):
        args = self.correction()
        before = self.state()
        for change in ({'expected_manifest_sha256': '1'*64}, {'expected_previous_manifest_sha256': '2'*64},
                       {'expected_manifest_sha256': None}, {'expected_previous_manifest_sha256': None},
                       {'withdraw_system_ids': None}, {'withdraw_system_ids': []}, {'withdraw_system_ids': [1, 2]},
                       {'withdraw_system_ids': [2, 2]}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                install(**{**args, **change}, apply=True)
        obj = json.loads(args['manifest'].read_bytes())
        new = deepcopy(self.systems[0])
        new['record']['fields'][0]['value'] = 'SNAP 3'
        new['record']['id'] = 'user-technical-' + uuid5(NAMESPACE_URL, 'Snap Fire Systems AU/system/3').hex
        obj['systems'].append(new)
        args['manifest'].write_text(json.dumps(obj), encoding='utf-8')
        args['expected_manifest_sha256'] = hashlib.sha256(args['manifest'].read_bytes()).hexdigest()
        with self.assertRaisesRegex(ValueError, 'cannot add'):
            install(**args, apply=True)
        new['record']['id'] = self.systems[1]['record']['id']
        args['manifest'].write_text(json.dumps(obj), encoding='utf-8')
        args['expected_manifest_sha256'] = hashlib.sha256(args['manifest'].read_bytes()).hexdigest()
        with self.assertRaisesRegex(ValueError, 'stable identity'):
            install(**args, apply=True)
        self.assertEqual(self.state(), before)

    def test_correction_preserves_user_deletions_edits_and_active_withdrawal_links(self):
        args = self.correction()
        key, blocked = [s['record']['id'] for s in self.systems]
        rows, _ = self.library.technical_edits.read()
        with self.store.connect() as db:
            db.execute('INSERT INTO technical_library_links VALUES (?,?,?,?,?,?,?)',
                       ('penetration-example', blocked, 'penetration-source', rows[blocked]['source_sha256'], 1, 'old', 1))
        before = self.state()
        with self.assertRaisesRegex(ValueError, 'active link'):
            install(**args, apply=True)
        self.assertEqual(self.state(), before)
        with self.store.connect() as db:
            db.execute('UPDATE technical_library_links SET linked=0')
        edit = self.library.technical_edit(blocked)
        self.library.technical_delete(blocked, {'revision': edit['revision'], 'source_sha256': edit['source_sha256']})
        before = self.state()
        with self.assertRaisesRegex(ValueError, 'edited, deleted'):
            install(**args, apply=True)
        self.assertEqual(self.state(), before)
        with self.store.connect() as db:
            db.execute('UPDATE technical_library_items SET data=? WHERE id=?', (json.dumps({'title': 'Staff edit'}), key))
        before = self.state()
        with self.assertRaisesRegex(ValueError, 'SNAP 1 .*edited'):
            install(**args, apply=True)
        self.assertEqual(self.state(), before)

    def test_database_failure_rolls_back_changed_image_row_and_receipt(self):
        args = self.correction()
        with self.store.connect() as db:
            db.execute("CREATE TRIGGER block_withdrawal BEFORE UPDATE ON technical_library_items WHEN NEW.deleted=1 "
                       "BEGIN SELECT RAISE(ABORT, 'simulated storage failure'); END")
        before = self.state()
        with self.assertRaisesRegex(sqlite3.IntegrityError, 'simulated storage failure'):
            install(**args, apply=True)
        self.assertEqual(self.state(), before)

    def test_stale_active_link_and_post_migration_edit_are_not_repaired_by_replay(self):
        args = self.correction()
        key = self.systems[0]['record']['id']
        with self.store.connect() as db:
            db.execute('INSERT INTO technical_library_links VALUES (?,?,?,?,?,?,?)',
                       ('penetration-example', key, 'penetration-source', 'stale', 1, 'old', 1))
        before = self.state()
        with self.assertRaisesRegex(ValueError, 'active link'):
            install(**args, apply=True)
        self.assertEqual(self.state(), before)
        with self.store.connect() as db:
            db.execute('UPDATE technical_library_links SET linked=0')
        install(**args, apply=True)
        edit = self.library.technical_edit(key)
        self.library.technical_delete(key, {'revision': edit['revision'], 'source_sha256': edit['source_sha256']})
        before = self.state()
        with self.assertRaisesRegex(ValueError, 'edited, deleted'):
            install(**args, apply=True)
        self.assertEqual(self.state(), before)
