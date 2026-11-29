from contextlib import closing
from copy import deepcopy
import sqlite3
import unittest

from estimator.firefly_reference_review import fingerprint
from estimator.reference_library import ReferenceLibrary
from estimator.technical_image_assignments import (INSTALLATION_DRAWING_SLOT, apply_image_assignments, assignment_stamp,
                                                  ensure_assignment_schema, substitute_images)


class TechnicalImageAssignmentTests(unittest.TestCase):
    def test_migration_retains_source_guards_and_rolls_back_with_publication(self):
        with closing(sqlite3.connect(':memory:')) as db:
            db.execute('''CREATE TABLE technical_library_image_assignments (
                item_id TEXT PRIMARY KEY, record_sha256 TEXT, original_id TEXT, image_id TEXT,
                caption TEXT, provenance TEXT, revision INTEGER)''')
            row = ('record', 'source', 'one', 'new', '', 'proof one', 3)
            db.execute('INSERT INTO technical_library_image_assignments VALUES (?,?,?,?,?,?,?)', row)
            db.commit()
            for commit in (False, True):
                db.execute('BEGIN IMMEDIATE')
                ensure_assignment_schema(db)
                ensure_assignment_schema(db)
                db.execute('INSERT INTO technical_library_image_assignments VALUES (?,?,?,?,?,?,?)',
                           ('record', 'source', 'two', 'other', '', 'proof two', 2))
                self.assertEqual(assignment_stamp(db), (2, 5))
                if commit:
                    db.commit()
                else:
                    db.rollback()
                    self.assertEqual(assignment_stamp(db), (1, 3))
            self.assertEqual(db.execute('SELECT * FROM technical_library_image_assignments '
                                        "WHERE original_id='one'").fetchone(), row)

    def test_first_image_order_deduplication_and_empty_gallery(self):
        a, b = 'technical-source-a', 'technical-source-b'
        record = {'fields': [{'label': 'Artistic Illustration', 'images': [
            {'id': 'photo', 'caption': 'photo', 'captions': ['photo']},
            {'id': 'secondary'}, {'id': 'drawing'}]}]}
        original = deepcopy(record)
        empty = {'fields': [], 'diagram_status': 'The selector does not publish a source diagram for these variants.'}
        records = {'two': record, 'fresh': empty}
        data = {'_technical_public_records': records, '_manual_technical_images': set()}
        with closing(sqlite3.connect(':memory:')) as db:
            db.execute('BEGIN')
            ensure_assignment_schema(db)
            db.executemany('INSERT INTO technical_library_image_assignments VALUES (?,?,?,?,?,?,1)', [
                ('two', fingerprint(record), 'drawing', a, '', 'A'),
                ('two', fingerprint(record), 'photo', a, '', 'A'),
                ('two', fingerprint(record), 'secondary', b, '', 'B'),
                ('two', fingerprint(record), '', 'technical-source-unused', '', 'stale empty slot'),
                ('fresh', fingerprint(empty), '', b, '', 'B'),
                ('fresh', 'stale', 'old', 'technical-source-stale', '', 'obsolete')])
            self.assertEqual(apply_image_assignments(data, db), {'two': original, 'fresh': empty})
        self.assertEqual(records['two']['fields'][0]['images'],
                         [{'id': a, 'caption': '', 'captions': []}, {'id': b, 'caption': ''}])
        self.assertEqual(records['fresh'], {'fields': [], 'images': [{'id': b, 'caption': ''}]})
        self.assertEqual(data['_manual_technical_images'], {a,b})
        self.assertEqual(record, original)
        self.assertEqual(ReferenceLibrary._technical_thumbnail(records['two']), f'/api/libraries/images/{a}/thumbnail')
        self.assertEqual(ReferenceLibrary._technical_thumbnail(records['fresh']), f'/api/libraries/images/{b}/thumbnail')
        self.assertIs(substitute_images(record, {'': (b, '')}), record)

    def test_excluded_attachment_is_removed_from_every_gallery_slot(self):
        scan = {'id': 'table-page', 'caption': 'Table'}
        drawing = {'id': 'drawing', 'caption': 'Construction detail'}
        record = {'images': [scan, drawing], 'fields': [{'images': [scan]}], 'sources': ['Report']}
        clean = substitute_images(record, {'table-page': ('', '')})
        self.assertEqual(clean, {'images': [drawing], 'fields': [{'images': []}], 'sources': ['Report']})
        self.assertEqual(record['images'], [scan, drawing])
        empty = {'fields': []}
        self.assertIs(substitute_images(empty, {'': ('', '')}), empty)

    def test_installation_detail_preserves_the_product_thumbnail_and_replaces_only_its_own_slot(self):
        product = {'id':'photo','caption':'Published product'}
        installed = 'technical-source-approved'
        reports = {'label':'Report Number','value':'FCO3426','report_links':[{'label':'FCO3426','url':'https://example.test/report.pdf'}]}
        for source in ({'images':[product],'fields':[reports]}, {'fields':[{'images':[product]},reports]}):
            products = {'photo':('technical-source-product','Published product')}
            first = substitute_images(source, {**products, INSTALLATION_DRAWING_SLOT:(installed,'FCO3426, Figure 14')})
            replacement = substitute_images(source, {**products, INSTALLATION_DRAWING_SLOT:('technical-source-new','Revised figure')})
            for item, expected in [(first,installed),(replacement,'technical-source-new')]:
                images = item.get('images') or item['fields'][0]['images']
                self.assertEqual([img['id'] for img in images], ['technical-source-product',expected])
                self.assertEqual(images[1]['installation_detail'],images[1]['caption'])
                self.assertEqual(ReferenceLibrary._technical_thumbnail(item),'/api/libraries/images/technical-source-product/thumbnail')
                self.assertEqual(item['fields'][-1],reports)
        self.assertIs(substitute_images(source,{INSTALLATION_DRAWING_SLOT:('photo','duplicate')}),source)

    def test_confirmed_figures_fill_empty_gallery_in_order_at_reviewed_fingerprint(self):
        empty = {'fields': []}
        records = {'entry': empty}
        data = {'_technical_public_records': records, '_manual_technical_images': set()}
        expected = [('technical-source-primary', 'Assembly'), ('technical-source-one', 'Wall'),
                    ('technical-source-two', 'Floor')]
        with closing(sqlite3.connect(':memory:')) as db:
            db.execute('BEGIN')
            ensure_assignment_schema(db)
            for slot, (image, caption), version in [
                ('additional-drawing:002', expected[2], fingerprint(empty)),
                ('additional-drawing:001', expected[1], fingerprint(empty)),
                ('additional-drawing:003', expected[1], fingerprint(empty)),
                ('additional-drawing:004', ('technical-source-stale', ''), 'outdated'),
                ('', expected[0], fingerprint(empty)),
            ]:
                db.execute('INSERT INTO technical_library_image_assignments VALUES (?,?,?,?,?,?,1)',
                           ('entry', version, slot, image, caption, 'reviewed'))
            self.assertEqual(apply_image_assignments(data, db), {'entry': empty})
        self.assertEqual([(i['id'], i['caption']) for i in records['entry']['images']], expected)
        self.assertEqual(data['_manual_technical_images'], {key for key, _ in expected})
        populated = {'images': [{'id': 'source'}]}
        self.assertIs(substitute_images(populated, {'': expected[0], 'additional-drawing:001': expected[1]}), populated)
