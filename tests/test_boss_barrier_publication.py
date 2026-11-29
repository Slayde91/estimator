import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image

from estimator.storage import Store
from estimator.technical_item_exports import prepare_technical_item
from estimator.technical_library_edits import ManualTechnicalLibrary
from estimator.technical_record_corrections import BOSS_3391_CONSTRUCTION, fingerprint
from scripts.import_boss_matrix import make_entry
from scripts.publish_boss_barriers import (MATRIX_HASH, UNEXPOSED_BATT_REPORT, UNEXPOSED_BATT_URL,
                                          UNEXPOSED_BATT_ROW_HASH, build_plan, marked_barriers, publish_plan,
                                          unexposed_batt_rating)
from test_boss_matrix_import import CATALOG, SOURCE, sample


class BossBarrierPublicationTests(unittest.TestCase):
    def test_unexposed_batt_rating_keeps_the_reviewed_service_and_rejects_other_arrangements(self):
        source = {'id': 'boss-bf-3342', 'boss_matrix_source': {'workbook_sha256': MATRIX_HASH,
                  'source_row_sha256': UNEXPOSED_BATT_ROW_HASH, 'approved_substrate_columns': ['AG']}}
        original = {'fields': [{'label': 'FRL', 'value': '-/120/120'},
                               {'label': 'Barrier Construction', 'value': 'Single layer BOSS Batt — Minimum substrate thickness: 50 mm'},
                               {'label': 'Installation Details', 'value': 'Fix one strip to the unexposed side for -/120/120.'},
                               {'label': 'Report Number', 'value': UNEXPOSED_BATT_REPORT}],
                    'title': 'BF-3342-23 · -/120/120', 'summary': 'This arrangement achieves -/120/120.',
                    'filter_values': {'frl': ['-/120/120']}}
        corrected = unexposed_batt_rating(source, original)
        self.assertEqual(corrected['filter_values']['frl'], ['-/120/90'])
        self.assertIn('Fix one strip to the unexposed side for -/120/90', corrected['fields'][2]['value'])
        self.assertIn('-/120/90', corrected['title'])
        self.assertIn('-/120/90', corrected['summary'])
        self.assertIn({'label': UNEXPOSED_BATT_REPORT, 'url': UNEXPOSED_BATT_URL}, corrected['sources'])
        self.assertEqual(unexposed_batt_rating(source, corrected), corrected)
        self.assertEqual(original['filter_values']['frl'], ['-/120/120'])
        original['fields'][2]['value'] = 'Fix strips to both sides.'
        with self.assertRaises(ValueError):
            unexposed_batt_rating(source, original)

    def test_unmarked_bf3391_requires_its_exact_reviewed_construction(self):
        source = {'id': 'boss-bf-3391', 'filter_values': {'manufacturer': ['BOSS']},
                  'boss_matrix_source': {'workbook_sha256': MATRIX_HASH, 'approved_substrate_columns': []},
                  'fields': [{'label': 'Barrier Construction', 'value': 'No approved substrate is marked.'}]}
        public = {'fields': [{'label': 'Barrier Construction', 'value': BOSS_3391_CONSTRUCTION},
                             {'label': 'Barrier Type', 'value': 'Wall'}]}
        with patch('estimator.technical_record_corrections._BOSS_3391_SOURCE', fingerprint(source['fields'])):
            self.assertEqual(marked_barriers(source, public), [('L', BOSS_3391_CONSTRUCTION, ['Plasterboard wall'])])
            self.assertEqual(marked_barriers({**source, 'id': 'boss-bf-9999'}, public), [])
            source['fields'][0]['value'] = 'Updated source'
            self.assertEqual(marked_barriers(source, public), [])

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        item = make_entry({**SOURCE, 'sha256': MATRIX_HASH}, sample(), CATALOG)
        bundle = {'schema_version': 1, 'documents': [], 'links': [], 'libraries': {
            'technical': {'items': [item], 'filters': [{'key': k, 'label': k} for k in item['filter_values']]},
            'penetration': {'items': [], 'filters': []}}}
        (self.root / 'library.json').write_text(json.dumps(bundle), encoding='utf-8')
        self.store = Store(self.root / 'data.sqlite3')
        self.library = ManualTechnicalLibrary(self.root, self.store)
        path = self.root / 'concrete.png'
        Image.new('RGB', (20, 20)).save(path)
        self.url = 'https://bossfire.com/wp-content/uploads/2026/08/BF-9001-4.pdf'
        self.code = 'BF-9001-4'
        self.drawing = {'column': 'N', 'record_id': 'boss-bf-9001-barrier-n',
                        'path': 'concrete.png', 'caption': 'BOSS Fire drawing BF-9001-4 — Concrete wall',
                        'url': self.url, 'pdf_sha256': '1' * 64,
                        'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}

    def test_matched_variants_filter_edit_export_and_republish(self):
        draws = {self.code: self.drawing}
        changes, paths = build_plan(self.library, draws, self.root)
        self.assertEqual(len(changes), 2)
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            publish_plan(db, changes, paths)
        result = self.library.listing('technical', search='BF-9001', substrate='Concrete/masonry wall')
        self.assertEqual([r['id'] for r in result['items']], [self.drawing['record_id']])
        parent = self.library.detail('technical', 'boss-bf-9001')
        child = self.library.detail('technical', self.drawing['record_id'])
        self.assertNotIn(self.url, str(parent))
        self.assertIn({'label': 'BOSS Fire drawing ' + self.code, 'url': self.url}, child['sources'])
        self.assertEqual(child['images'][0]['boss_drawing_url'], self.url)
        self.assertEqual(child['inspection_options']['substrate'], ['Concrete/masonry wall'])
        self.assertEqual(parent['inspection_options']['substrate'], ['Plasterboard wall'])
        edit = self.library.technical_edit(child['id'])
        self.assertEqual(edit['revision'], 1)
        self.assertIn('Concrete wall', next(f['value'] for f in edit['record']['fields'] if f['label'] == 'Barrier Construction'))
        snapshot = prepare_technical_item({'id': child['id']}, library=self.library)
        self.assertEqual(len(snapshot['images']), 1)
        self.assertEqual(build_plan(self.library, draws, self.root)[0], [])

    def test_public_detail_retains_the_full_report_diagram_without_a_local_image(self):
        report = {'url': 'https://bossfire.com/documents/test-reports/CSIRO-FSP-2084.pdf',
                  'page': 34, 'caption': 'Synthetic specimen drawing'}
        changes, paths = build_plan(self.library, {}, self.root)
        child = next(change.record for change in changes if change.created)
        child['boss_report_diagram'] = report
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            publish_plan(db, changes, paths)
        detail = self.library.detail('technical', child['id'])
        self.assertEqual(detail['boss_report_diagram'], report)
        self.assertFalse(detail.get('images'))

    def test_wrong_column_url_or_route_never_attaches_a_drawing(self):
        for change in ({'column': 'K'}, {'url': self.url.replace('9001-4', '9001-1')},
                       {'record_id': 'boss-bf-9001'}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                build_plan(self.library, {self.code: {**self.drawing, **change}}, self.root)
        self.assertEqual(self.library.listing('technical')['total'], 1)

    def test_official_jpg_page_uses_its_source_image_hash(self):
        preview = dict(self.drawing)
        del preview['pdf_sha256']
        preview.update(url='https://bossfire.com/system/bf-9001/bf-9001-4/', preview_sha256='2' * 64)
        changes, _ = build_plan(self.library, {self.code: preview}, self.root)
        child = next(change.record for change in changes if change.created)
        self.assertEqual(child['images'][0]['boss_drawing_source_sha256'], preview['preview_sha256'])
        self.assertEqual(child['sources'][-1]['url'], preview['url'])
        with self.assertRaises(ValueError):
            build_plan(self.library, {self.code: {**preview, 'url': preview['url'].replace('9001-4', '9001-3')}}, self.root)
