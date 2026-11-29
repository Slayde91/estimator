from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock

from estimator.dashboard_data import DashboardData
from estimator.scheduler import SchedulerStore
from tests.test_dashboard_data import ADMIN, TECH, eq, widget


class DashboardInvoicesTimeTests(unittest.TestCase):
    def test_invoice_filter_search_amount_and_link_use_register(self):
        register = Mock()
        register.commercial_register.return_value = {
            'documents': [{'kind': 'invoice', 'reference': 'INV-14', 'project_id': 'project', 'id': 'record',
                           'source_file': 'source', 'source_revision': 'rev', 'grand_total': '110.00', 'status': 'Paid',
                           'paid_at': '2026-11-02', 'fields': {'details': {'client': 'Sample Co', 'date': '2026-10-20'}},
                           'statement': {'due_date': '2026-11-15', 'email': 'excluded@example.test'}}],
            'scan_pending': False, 'error_count': 0, 'unavailable_sources': []}
        dash = DashboardData(None, register, None)
        config = {'filters': [eq('status', 'Paid')]}
        widgets = [widget('total', 'invoices', measure='sum', **config), {
            **widget('rows', 'invoices', 'table', columns=['reference','due_date','paid_at'], **config),
            'drill': [], 'search': 'INV-14'}]
        denied = dash.query(TECH, {'widgets': widgets})['results']
        self.assertTrue(all(r['state']=='restricted' for r in denied.values()))
        register.commercial_register.assert_not_called()
        result = dash.query(ADMIN, {'widgets': widgets})['results']
        self.assertEqual((result['total']['unit'], result['total']['value']), ('AUD', '110.00'))
        row, = result['rows']['rows']
        self.assertEqual((row['due_date'], row['paid_at'], row['link']['source_revision']), ('2026-11-15','2026-11-02','rev'))
        self.assertNotIn('excluded@example.test', str(result))
        register.commercial_register.return_value['documents'][0]['statement']['payments'] = [
            {'amount': '70.00', 'date': '2026-11-01'}, {'amount': '40.00', 'date': '2026-10-30'}]
        result = dash.query(ADMIN, {'widgets': widgets})['results']
        self.assertEqual(result['rows']['rows'][0]['paid_at'], '2026-11-01')
        self.assertEqual(result['total']['value'], '110.00')

    def test_scheduler_hours_filters_and_links_follow_native_member_scope(self):
        with TemporaryDirectory() as directory:
            store = SchedulerStore(Path(directory) / 'scheduler.sqlite3')
            setup = store.write('setup', {'name':'Manager','email':'manager@example.test','password':'Long-password-test'})
            token = setup['token']
            def person(name, kind):
                return store.write('members/save', {'name':name, 'account_type':kind,'password':'Long-password-test',
                                                    'email':name+'@example.test'}, token)
            first, other, planner = person('First','technician'), person('Other','estimator'), person('Planner','coordinator')
            def entry(member, start, end, breaks):
                return store.write('entries/save', {'member_id':member['id'],'start':start,'end':end,'breaks':breaks,
                                                   'notes':'PRIVATE NOTES'}, token)
            saved = entry(first,'2021-01-04T08:00','2021-01-04T12:00',
                          [{'start':'2021-01-04T09:00','end':'2021-01-04T09:30','paid':False}])
            entry(other,'2021-01-04T13:00','2021-01-04T15:00',[])
            dash = DashboardData(None, None, None, store)
            widgets = [widget('hours','time_entries',measure='sum'),widget('table','time_entries','table',
                          columns=['member','status','start','amount'], filters=[{'field':'amount','op':'gte','value':'3'}])]
            def query(user):
                return dash.query(user, {'widgets':widgets})['results']
            for user, expected in ((setup['user'],'5.50'), (planner,'5.50'), (first,'3.50'), (other,'2.00')):
                result = query(user)
                self.assertEqual((result['hours']['value'], result['hours']['unit']), (expected,'hours'))
                self.assertNotIn('PRIVATE NOTES',str(result))
                self.assertNotIn('location',str(result))
                if user is other:
                    self.assertEqual(result['table']['count'],0)
                else:
                    row, = result['table']['rows']
                    self.assertEqual(row['link'], {'id':saved['id'], 'day':'2021-01-04'})
                    self.assertEqual((row['member'], row['status']), ('First','Completed'))
            worker_token = store.write('login', {'email':'First@example.test','password':'Long-password-test'})['token']
            store.write('clock/in', {'location_consent': True, 'location': {'latitude': 12.3456, 'longitude': 78.9123,
                        'accuracy': 8, 'captured_at': store.now().isoformat()}}, worker_token)
            result = query(first)['hours']
            self.assertEqual((result['state'], result['count'], result['missing_amounts'], result['value']),
                             ('partial', 2, 1, '3.50'))
            self.assertNotIn('12.3456', str(result))
            self.assertEqual(query({'id':'stale', 'role':'admin'})['hours']['state'], 'restricted')
