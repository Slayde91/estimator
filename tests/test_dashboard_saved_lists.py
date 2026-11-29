from copy import deepcopy
from pathlib import Path
import tempfile
import unittest

from estimator.catalog import ValidationError
from estimator.dashboard_layouts import DashboardConflict, DashboardLayouts, DashboardNotFound
from estimator.dashboard_saved_lists import DashboardSavedLists
from estimator.storage import Store


class DashboardSavedListTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.layouts = DashboardLayouts(Store(Path(temp.name) / 'workspace.sqlite3'))
        self.shortcuts = DashboardSavedLists(self.layouts)
        self.user = {'id': 'staff-one', 'role': 'admin', 'account_type': 'administrator'}
        self.layout = self.layouts.get('operations', self.user['id'])
        self.body = {'operation': 'save', 'dashboardId': 'operations', 'id': 'shortcut-one',
                     'tabId': 'projects-and-orders', 'title': 'Won projects', 'version': self.layout['version'],
                     'target': {'widgetId': 'projects-by-status', 'signature': 'a' * 16,
                                'list': {'group': {'key': 'Won', 'label': 'Won'}, 'series': None,
                                         'search': 'customer', 'page': 2, 'pageSize': 10, 'expanded': False}}}

    def test_live_personal_shortcuts_and_retry(self):
        for _ in range(2):
            self.shortcuts.change(self.user, self.layout, self.body)
        reopened = DashboardSavedLists(self.layouts)
        saved, = reopened.read(self.user, self.layout)['lists']
        self.assertEqual(saved['list'], self.body['target']['list'])
        self.assertEqual(saved['title'], 'Won projects')
        for other in ({**self.user, 'id': 'staff-two'}, {**self.user, 'account_type': 'technician'}):
            self.assertEqual(reopened.read(other, self.layout)['lists'], [])
            reopened.change(other, self.layout, {'operation': 'remove', 'dashboardId': 'operations', 'id': saved['id']})
        layout = deepcopy(self.layout)
        chart = layout['tabs'][-1]['widgets'][0]
        chart['title'] = 'Orders and jobs'
        chart['config']['show_labels'] = False
        self.assertEqual(reopened.read(self.user, layout)['lists'], [saved])
        chart['config']['date_period'] = {'field': 'updated_at', 'preset': 'last_month'}
        self.assertEqual(reopened.read(self.user, layout)['lists'], [])
        del chart['config']['date_period']
        chart['config']['filters'] = [{'field': 'status', 'op': 'eq', 'value': 'Lost'}]
        self.assertEqual(reopened.read(self.user, layout)['lists'], [])
        reopened.change(self.user, self.layout, {'operation': 'remove', 'dashboardId': 'operations', 'id': saved['id']})
        self.assertEqual(reopened.read(self.user, self.layout)['lists'], [])

    def test_rejects_missing_widgets_stale_layouts_and_rows(self):
        with self.assertRaises(DashboardConflict):
            self.shortcuts.change(self.user, self.layout, {**self.body, 'version': 0})
        with self.assertRaises(DashboardNotFound):
            self.shortcuts.change(self.user, {**self.layout, 'tabs': []}, self.body)
        target = deepcopy(self.body['target'])
        target['list']['rows'] = ['private row']
        with self.assertRaises(ValidationError):
            self.shortcuts.change(self.user, self.layout, {**self.body, 'target': target})
        self.assertEqual(self.shortcuts.read(self.user, self.layout)['lists'], [])
