"""Projects dashboard rows reconcile with the linked-folder register."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from estimator.dashboard_data import DashboardData
from estimator.dashboard_projects import project_rows
from estimator.project_file import PROJECT_STATUSES, export_project
from estimator.project_library import ProjectLibrary
from estimator.storage import Store


class DashboardProjectsTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.folder = root / 'jobs'
        self.folder.mkdir()
        self.store = Store(root / 'state.sqlite3')
        self.projects = ProjectLibrary(self.store)
        self.addCleanup(self.projects.close)
        self.data = DashboardData(None, self.projects, None)
        self.member = {'id': 'coordinator1', 'role': 'editor', 'account_type': 'coordinator'}

    def query(self, widgets):
        for _ in range(100):
            results = self.data.query(self.member, {'widgets': widgets})['results']
            if all(result['state'] != 'updating' for result in results.values()):
                return results
        self.fail('Project scan did not finish.')

    def test_native_updates_filters_groups_and_links(self):
        self.store.set_project_folder(self.folder)
        snapshot = json.loads(export_project(self.store, {'estimate': {
            'title': 'Inspection', 'client': 'Builder', 'site_address': 'Depot', 'project_no': 'P-8'}}))
        snapshot['project_status'] = 'Presented'  # Historical spelling displayed as Engage in Projects.
        (self.folder / 'inspection.cf.json').write_text(json.dumps(snapshot), encoding='utf-8')
        snapshot['project_status'] = 'Won'
        (self.folder / 'second.cf.json').write_text(json.dumps(snapshot), encoding='utf-8')
        widgets = [
            {'id': 'stages', 'type': 'bar', 'config': {'source': 'projects', 'dimension': 'status'}},
            {'id': 'table', 'type': 'table', 'config': {'source': 'projects',
             'columns': ['project_no', 'name', 'site_address', 'client', 'status'],
             'filters': [{'field': 'status', 'op': 'eq', 'value': 'Engage'}]}},
        ]
        result = self.query(widgets)
        self.assertEqual(result['stages']['count'], 2)
        self.assertEqual([g['key'] for g in result['stages']['groups']], list(PROJECT_STATUSES))
        self.assertEqual([g['value'] for g in result['stages']['groups']], [0, 0, 1, 1, 0])
        row, = result['table']['rows']
        detail = self.projects.read_details({'id': row['id']})
        self.assertEqual((row['name'], row['client'], row['site_address'], row['project_no']),
                         (detail['file']['title'], 'Builder', 'Depot', 'P-8'))
        self.assertEqual(set(row['link']), {'id', 'revision'})
        self.assertEqual(detail['file']['name'], 'inspection.cf.json')
        self.assertEqual(row['link'], {'id': detail['id'], 'revision': detail['revision']})
        self.assertNotIn(str(self.folder), str(result))
        self.projects.update_status({**row['link'], 'project_status': 'Won'})
        updated = self.query(widgets)
        self.assertEqual([g['value'] for g in updated['stages']['groups']], [0, 0, 0, 2, 0])
        self.assertEqual(updated['table']['rows'], [])
        self.assertNotEqual(detail['revision'], self.projects.read_details({'id': row['id']})['revision'])

    def test_all_files_counted_across_pages_and_scan_batches(self):
        self.store.set_project_folder(self.folder)
        for index in range(205):
            # Lightweight native metadata avoids duplicating full pricing snapshots in a pagination test.
            project = {'format': 'ceasefire-project', 'version': 1, 'calculators': {},
                       'estimate': {'title': f'Site {index}'}, 'project_status': 'Lost'}
            (self.folder / f'{index}.cf.json').write_text(json.dumps(project), encoding='utf-8')
        with patch('estimator.project_library.MAX_PROJECT_FILES', 20):
            rows, state, _ = project_rows(self.projects)
            self.assertEqual((rows, state), ([], 'updating'))
            result = self.query([{'id':'all', 'type':'bar', 'config':{'source':'projects', 'dimension':'status'}}])['all']
        self.assertEqual(len(self.projects.listing(limit=200)['files']), 200)
        self.assertEqual((result['state'], result['count'], result['groups'][-1]['value']), ('ready',205,205))
        records = {'type':'table', 'config':{'source':'projects', 'columns':['name','status'], 'limit':200},
                   'drill':[{'field':'status', 'op':'eq', 'value':'Lost'}]}
        pages = self.query([{**records, 'id':str(page), 'page':page} for page in (1,2,3,0)])
        self.assertEqual([len(pages[p]['rows']) for p in ('1','2')], [200,5])
        links = {row['link']['id'] for p in ('1','2') for row in pages[p]['rows']}
        self.assertEqual(len(links), 205)
        self.assertEqual(pages['3']['rows'], pages['2']['rows'])
        self.assertEqual(pages['0']['state'], 'invalid')

    def test_unlinked_partial_empty_and_forbidden(self):
        self.assertEqual(project_rows(self.projects)[1], 'unavailable')
        self.store.set_project_folder(self.folder)
        self.assertEqual(project_rows(self.projects), ([], 'ready', ''))
        (self.folder / 'broken.cf.json').write_text('{"format":"ceasefire-project","version":1}', encoding='utf-8')
        self.projects.listing(refresh=True)
        partial = self.query([{'id':'all','type':'aggregate','config':{'source':'projects'}}])['all']
        self.assertEqual((partial['state'], partial['value']), ('partial', None))
        self.data.projects = Mock()
        self.member = {'id':'technician1', 'role':'none', 'account_type':'technician'}
        self.assertNotIn('projects', [s['id'] for s in self.data.catalogue(self.member)['sources']])
        restricted = self.query([{'id':'all','type':'aggregate','config':{'source':'projects'}}])['all']
        self.assertEqual(restricted['state'], 'restricted')
        self.data.projects.project_register.assert_not_called()
