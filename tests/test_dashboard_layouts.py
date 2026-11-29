from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

from estimator.catalog import ValidationError
from estimator.dashboard_layouts import DashboardConflict, DashboardLayouts, DashboardNotFound
from estimator.storage import Store


class DashboardLayoutTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / 'application.sqlite3'
        self.store = Store(self.path)
        self.layouts = DashboardLayouts(self.store)
        self.alex = {'id': 'staff-alex'}
        self.ash = {'id': 'staff-ash'}
        self.layout = self.layouts.get('operations', self.alex['id'])

    def edit(self, layout=None):
        layout = self.layout if layout is None else layout
        return {field: deepcopy(layout[field]) for field in ('id', 'version', 'title', 'tabs')}

    def test_starter_configuration_measure_filters_and_types_are_persisted_without_records(self):
        pipeline, mine, registers = self.layout['tabs']
        self.assertEqual([tab['title'] for tab in self.layout['tabs']], ['Pipeline', 'My work', 'Projects and Orders'])
        total, quoted, due, stages = pipeline['widgets']
        self.assertEqual((total['config']['source'], total['config']['measure']), ('leads', 'count'))
        self.assertEqual((quoted['config']['source'], quoted['config']['measure']), ('quotes', 'sum'))
        self.assertIn({'field': 'status', 'op': 'eq', 'value': 'Presented'}, quoted['config']['filters'])
        self.assertIn({'field': 'open_followup', 'op': 'eq', 'value': True}, due['config']['filters'])
        self.assertEqual((stages['type'], stages['config']['dimension']), ('bar', 'stage'))
        requests, = mine['widgets']
        self.assertEqual(requests['type'], 'table')
        self.assertIn({'field': 'assignee', 'op': 'eq', 'value': '@me'}, requests['config']['filters'])
        self.assertIn({'field': 'status', 'op': 'eq', 'value': 'requested'}, requests['config']['filters'])
        self.assertEqual([w['title'] for w in registers['widgets']],
                         ['Projects by status', 'Work Orders by status', 'Purchase Orders by status'])
        self.assertEqual([w['config']['source'] for w in registers['widgets']],
                         ['projects', 'work_orders', 'purchase_orders'])
        for widget in registers['widgets']:
            self.assertEqual((widget['type'], widget['width'], widget['config']['measure'], widget['config']['dimension']),
                             ('bar', 1, 'count', 'status'))
            self.assertFalse(widget['config'].get('filters'))
        self.assertEqual(self.layout, DashboardLayouts(Store(self.path)).get('operations', self.alex['id']))

    def reopen_pre_upgrade_workspace(self):
        # The previous release persisted the dashboard and favourites, with no seed marker.
        with self.store.connect() as db:
            db.execute('DROP TABLE home_dashboard_seed_updates')
        return DashboardLayouts(self.store)

    def test_saved_client_approval_status_filter_follows_work_orders_to_in_progress(self):
        tabs = self.layout['tabs']
        work_order_chart = tabs[-1]['widgets'][1]
        work_order_chart['config']['filters'] = [
            {'field': 'status', 'op': 'eq', 'value': 'Client Approval'},
            {'field': 'subject', 'op': 'eq', 'value': 'Client Approval'},
        ]
        with self.store.connect() as db:
            db.execute("UPDATE home_dashboards SET tabs=? WHERE id='operations'", (json.dumps(tabs),))
        reopened = self.layouts.get('operations', self.alex['id'])
        filters = reopened['tabs'][-1]['widgets'][1]['config']['filters']
        self.assertEqual([f['value'] for f in filters], ['In progress', 'Client Approval'])
        self.assertEqual(self.layouts.save(self.alex, self.edit(reopened))['tabs'], reopened['tabs'])

    def test_resume_is_personal_scoped_and_late_writes_cannot_replace_a_newer_view(self):
        user = {**self.alex, 'role': 'admin', 'account_type': 'admin'}
        request = {'stamp': 20, 'view': {'active': True, 'dashboardId': 'operations', 'tabId': 'projects-and-orders',
                   'drill': {'widgetId': 'projects-by-status', 'signature': '0123456789abcdef', 'list': {
                       'group': {'key': 'Won', 'label': 'Won'}, 'series': None, 'search': ' north ',
                       'page': 2, 'pageSize': 10, 'expanded': False}}}}
        self.layouts.remember(user, request)
        reopened = DashboardLayouts(Store(self.path))
        reopened.remember(user, {'stamp': 10, 'view': {**request['view'], 'drill': None}})
        self.assertEqual(reopened.resume(user), {'resume': request})
        for other in ({**user, **self.ash}, {**user, 'role': 'editor'}, {**user, 'account_type': 'technician'}):
            self.assertEqual(reopened.resume(other), {'resume': None})
        for bad in ({'page': 0}, {'pageSize': 9}, {'search': 'a' * 201}, {'rows': [{'company': 'private'}]}):
            changed = deepcopy(request)
            changed['view']['drill']['list'].update(bad)
            with self.assertRaises(ValidationError):
                reopened.remember(user, changed)
        self.assertEqual(reopened.resume(user), {'resume': request})
        closed = {'stamp': 30, 'view': {**request['view'], 'active': False, 'drill': None}}
        reopened.remember(user, closed)
        self.assertEqual(reopened.resume(user), {'resume': closed})

    def test_tab_periods_survive_reopen_and_are_independent_of_layout_member_role_and_other_tabs(self):
        user = {**self.alex, 'role': 'editor', 'account_type': 'estimator'}
        custom = {'preset': 'custom', 'start': '2024-02-29', 'end': '2024-03-01'}
        def change(tab_id, period):
            return self.layouts.set_tab_period(user, {'dashboardId': 'operations', 'tabId': tab_id,
                                                      'period': period}, None)
        with ThreadPoolExecutor(max_workers=2) as pool:
            a = pool.submit(change, 'my-work', custom)
            b = pool.submit(change, 'pipeline', {'preset': 'last_month'})
            self.assertEqual(a.result(), {'tabId': 'my-work', 'period': custom})
            self.assertEqual(b.result()['period'], {'preset': 'last_month'})
        reopened = DashboardLayouts(Store(self.path))
        def read(who=user, allowed=None):
            return reopened.personal_layout(who, reopened.get('operations', who['id']), allowed)['tab_periods']
        self.assertEqual(read(), {'my-work': custom, 'pipeline': {'preset': 'last_month'}})
        self.assertEqual(read(allowed={'forms'}), {'my-work': custom})
        for other in ({**user, **self.ash}, {**user, 'role': 'viewer'}, {**user, 'account_type': 'technician'}):
            self.assertEqual(read(other), {})
        for invalid in (False, {'preset': 'unknown'}, {'preset': 'all', 'field': 'updated_at'},
                        {**custom, 'end': '2024-02-28'}, {**custom, 'start': '2024-02-30'}):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                change('my-work', invalid)
        self.assertEqual(read()['my-work'], custom)
        change('pipeline', {'preset': 'all'})
        self.assertEqual(read()['pipeline'], {'preset': 'all'})
        change('pipeline', None)
        self.assertEqual(read(), {'my-work': custom})
        self.assertEqual(self.layout, reopened.get('operations', user['id']))

    def test_new_tab_periods_save_atomically_and_removed_tabs_forget_preferences(self):
        user = {**self.alex, 'role': 'admin', 'account_type': 'admin'}
        body = self.edit()
        body['tabs'].append({'id': 'report', 'title': 'Monthly review', 'widgets': []})
        body['new_tab_periods'] = {'report': {'preset': 'last_month'}}
        for invalid in ({'other': {'preset': 'all'}}, {'report': {'preset': 'bad'}}, {'pipeline': {'preset': 'all'}}):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                self.layouts.save(user, {**body, 'new_tab_periods': invalid})
        self.assertEqual(self.layout, self.layouts.get('operations', user['id']))
        saved = self.layouts.save(user, body)
        self.assertEqual(self.layouts.personal_layout(user, saved)['tab_periods'], body['new_tab_periods'])
        override = {'dashboardId': 'operations', 'tabId': 'report', 'period': {'preset': 'this_year'}}
        self.layouts.set_tab_period(user, override, None)
        self.layouts.save(user, body)  # A retry must preserve subsequent personal choices.
        self.assertEqual(self.layouts.personal_layout(user, saved)['tab_periods'], {'report': {'preset': 'this_year'}})
        saved = self.layouts.save(user, {**self.edit(saved), 'tabs': self.layout['tabs']})
        with self.assertRaises(DashboardNotFound):
            self.layouts.set_tab_period(user, override, None)
        readded = self.layouts.save(user, {**self.edit(saved), 'tabs': body['tabs']})
        self.assertEqual(self.layouts.personal_layout(user, readded)['tab_periods'], {})

    def test_existing_operations_preserves_full_layout_and_only_upgrades_once(self):
        edit = self.edit()
        edit['title'] = 'Team dashboard'
        edit['tabs'].pop()
        edit['tabs'][0]['widgets'][0]['title'] = 'Our leads'
        edit['tabs'][0]['widgets'][0]['id'] = 'projects-by-status'
        edit['tabs'].extend({'id': f'tab-{i}', 'title': f'Custom {i}', 'widgets': []} for i in range(18))
        old = self.layouts.save(self.alex, edit)
        stale = self.edit(old)
        copy = self.layouts.duplicate(self.alex, {'id': 'operations', 'new_id': 'working-copy', 'version': old['version']})
        self.layouts.favourite(self.alex['id'], {'id': 'operations', 'favourite': True})

        reopened = self.reopen_pre_upgrade_workspace()
        migrated = reopened.get('operations', self.alex['id'])
        self.assertEqual(migrated['tabs'][:-1], old['tabs'])
        self.assertEqual((migrated['title'], migrated['favourite'], migrated['version'], migrated['updated_by']),
                         ('Team dashboard', True, old['version'] + 1, None))
        registers = migrated['tabs'][-1]
        self.assertEqual([w['config'] for w in registers['widgets']],
                         [w['config'] for w in self.layout['tabs'][-1]['widgets']])
        self.assertNotEqual(registers['widgets'][0]['id'], 'projects-by-status')
        self.assertEqual(reopened.get('working-copy', self.alex['id']), copy)
        with self.assertRaises(DashboardConflict):
            reopened.save(self.alex, stale)

        # At the old limit the upgraded layout can still be edited. A user can also
        # remove the new tab without a later launch putting it back.
        edit = self.edit(migrated)
        edit['tabs'][-1]['title'] = 'Production'
        edit['tabs'][-1]['widgets'].pop()
        saved = reopened.save(self.alex, edit)
        self.assertEqual(DashboardLayouts(self.store).get('operations', self.alex['id']), saved)
        edit = self.edit(saved)
        edit['tabs'].pop()
        saved = reopened.save(self.alex, edit)
        self.assertEqual(DashboardLayouts(self.store).get('operations', self.alex['id']), saved)

    def test_existing_named_tab_reuses_equivalent_charts_without_overwriting_widgets(self):
        edit = self.edit()
        tab = edit['tabs'][-1]
        tab['id'] = 'team-registers'
        tab['title'] = 'Projects and orders'
        existing = tab['widgets'][0]
        existing.update(id='team-pie', title='Project breakdown', type='pie', width=2)
        filtered = tab['widgets'][1]
        filtered.update(id='draft-work', title='Draft orders')
        filtered['config']['filters'] = [{'field': 'status', 'op': 'eq', 'value': 'Draft'}]
        tab['widgets'].pop()
        tab['widgets'].extend({**deepcopy(edit['tabs'][0]['widgets'][0]), 'id': f'custom-{i}'} for i in range(38))
        old = self.layouts.save(self.alex, edit)
        reopened = self.reopen_pre_upgrade_workspace()
        migrated = reopened.get('operations', self.alex['id'])
        self.assertEqual(len(migrated['tabs']), len(old['tabs']))
        saved_tab = migrated['tabs'][-1]
        self.assertEqual(saved_tab['id'], 'team-registers')
        self.assertEqual(saved_tab['widgets'][:40], old['tabs'][-1]['widgets'])
        self.assertEqual([w['config']['source'] for w in saved_tab['widgets'][40:]], ['work_orders', 'purchase_orders'])
        self.assertEqual(reopened.save(self.ash, self.edit(migrated))['tabs'], migrated['tabs'])

    def test_copies_have_independent_children_and_favourites_are_personal(self):
        cmd = {'id': 'operations', 'new_id': 'copy-a', 'version': 1}
        copy = self.layouts.duplicate(self.alex, cmd)
        self.assertEqual(self.layouts.duplicate(self.alex, cmd), copy)
        with self.assertRaises(DashboardConflict):
            self.layouts.duplicate(self.ash, cmd)
        for original, copied in zip(self.layout['tabs'], copy['tabs']):
            self.assertNotEqual(original['id'], copied['id'])
            for left, right in zip(original['widgets'], copied['widgets']):
                self.assertNotEqual(left['id'], right['id'])
                self.assertEqual(left['config'], right['config'])
        edit = self.edit(copy)
        edit['tabs'][0]['widgets'][0]['title'] = 'Local to copy'
        edit['tabs'][0]['widgets'][0]['width'] = 2
        saved = self.layouts.save(self.ash, edit)
        self.assertEqual((saved['created_by'], saved['updated_by'], saved['version']), ('staff-alex', 'staff-ash', 2))
        self.assertEqual(self.layouts.get('operations', self.ash['id']), self.layout)
        self.layouts.favourite(self.ash['id'], {'id': 'copy-a', 'favourite': True})
        reopened = DashboardLayouts(Store(self.path))
        self.assertEqual(reopened.list(self.ash['id'])['dashboards'][0]['id'], 'copy-a')
        self.assertTrue(reopened.get('copy-a', self.ash['id'])['favourite'])
        self.assertFalse(reopened.get('copy-a', self.alex['id'])['favourite'])
        self.assertEqual(reopened.get('copy-a', self.ash['id'])['version'], 2)
        self.assertEqual(reopened.get('copy-a', self.alex['id'])['tabs'], saved['tabs'])
        self.layouts.favourite(self.ash['id'], {'id': 'copy-a', 'favourite': False})
        self.assertFalse(reopened.get('copy-a', self.ash['id'])['favourite'])

    def test_whole_layout_is_atomic_and_client_ids_make_create_and_save_retriable(self):
        cmd = {'id': 'one', 'version': 0, 'title': 'First', 'tabs': [{'id': 'tab-a', 'title': 'First tab', 'widgets': []}]}
        created = self.layouts.save(self.alex, cmd)
        self.assertEqual(self.layouts.save(self.alex, cmd), created)
        with self.assertRaises(DashboardConflict):
            self.layouts.save(self.ash, cmd)
        for change in (
            lambda obj: obj['tabs'].append(deepcopy(obj['tabs'][0])),
            lambda obj: obj['tabs'][0]['widgets'][0].update(width=False),
            lambda obj: obj['tabs'][0]['widgets'][0]['config'].update(source='arbitrary-source'),
            lambda obj: obj.update(tabs=[]),
            lambda obj: obj.update(version=True),
        ):
            obj = self.edit()
            obj['title'] = 'Partial writes must be rolled back'
            change(obj)
            with self.assertRaises(ValidationError):
                self.layouts.save(self.alex, obj)
            self.assertEqual(self.layouts.get('operations', self.alex['id']), self.layout)
        cmd = self.edit(created)
        cmd['title'] = 'Second'
        updated = self.layouts.save(self.ash, cmd)
        self.assertEqual(self.layouts.save(self.ash, cmd), updated)

    def test_concurrent_edits_and_deletion_respect_the_viewed_version(self):
        def save(title):
            body = self.edit()
            body['title'] = title
            try:
                return self.layouts.save(self.alex, body)['title']
            except DashboardConflict:
                return None
        with ThreadPoolExecutor(max_workers=2) as pool:
            winners = [title for title in pool.map(save, ['First edit','Competing edit']) if title]
        self.assertEqual(len(winners), 1)
        self.assertEqual(self.layouts.get('operations', self.alex['id'])['title'], winners[0])
        with self.assertRaises(DashboardConflict):
            self.layouts.delete(self.alex, {'id': 'operations', 'version': 1})
        self.layouts.favourite(self.ash['id'], {'id': 'operations', 'favourite': True})
        deletion = {'id': 'operations', 'version': 2}
        self.assertEqual(self.layouts.delete(self.alex, deletion), self.layouts.delete(self.alex, deletion))
        self.assertEqual(self.reopen_pre_upgrade_workspace().list(self.ash['id']), {'dashboards': []})
        with self.assertRaises(DashboardNotFound):
            self.layouts.save(self.alex, {**self.edit(), 'version': 0})
        with self.assertRaises(DashboardNotFound):
            self.layouts.favourite(self.ash['id'], {'id': 'operations', 'favourite': True})


if __name__ == '__main__':
    unittest.main()
