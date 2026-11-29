"""Reconcile dashboard figures, coverage and visibility against the source registers."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from uuid import uuid4

from estimator.catalog import ValidationError
from estimator.certification import CertificationService
from estimator.certification_projects import CertificationProjects
from estimator.commercial_documents import CommercialDocuments, default_fields
from estimator.contacts import ContactsStore
from estimator.dashboard_data import DashboardData, _categories, validate_config
from estimator.forms import Forms
from estimator.project_file import export_project
from estimator.project_library import ProjectLibrary
from estimator.storage import Store
from tests.commercial_ready_fixtures import complete_quote


ADMIN = {'id': 'admin1', 'role': 'admin', 'name': 'Manager', 'account_type': 'admin'}
TECH = {'id': 'tech1', 'role': 'none', 'name': 'Field staff', 'account_type': 'technician'}
OTHER = {**TECH, 'id': 'tech2'}


def widget(identity, source='leads', kind='aggregate', **config):
    return {'id': identity, 'type': kind, 'config': {'source': source, **config}}


def eq(field, value):
    return {'field': field, 'op': 'eq', 'value': value}


class DashboardDataTests(unittest.TestCase):
    def setUp(self):
        self.contacts, self.projects, self.forms = Mock(), Mock(), Mock()
        self.data = DashboardData(self.contacts, self.projects, self.forms)

    def query(self, *widgets, user=ADMIN, zone='Australia/Sydney'):
        return self.data.query(user, {'widgets': list(widgets), 'timezone': zone})['results']

    def test_active_and_converted_leads_reconcile_with_board_and_multiple_actions(self):
        with TemporaryDirectory() as tmp:
            contacts = ContactsStore(Path(tmp) / 'contacts.sqlite3')
            self.data.contacts = contacts
            fields = {'name': 'First', 'company': 'First Pty', 'email': 'first@example.test',
                      'phone': '123', 'site_address': 'Site 1'}
            converted = contacts.save('leads', {'version': 0, 'fields': fields}, actor=ADMIN)
            contacts.convert({'id': converted['id'], 'version': converted['version']},
                             lambda lead: {'project_no': 'CF-1', 'path': str(Path(tmp) / 'site.cf')}, actor=ADMIN)
            actions = [{'id': str(uuid4()), 'next_action': item, 'follow_up_date': '2027-04-01', 'status': ''}
                       for item in ('Call', 'Visit')]
            active = contacts.save('leads', {'version': contacts.list()['version'], 'fields':
                                   {'name': 'Next', 'company': 'Other Co', 'follow_up_actions': actions}}, actor=ADMIN)
            self.data.contacts = Mock(wraps=contacts)
            results = self.query(widget('total'), widget('open', filters=[eq('open_followup', True)]),
                                 widget('stage', kind='bar', dimension='stage'),
                                 widget('rows', kind='table', columns=['stage', 'name']))
            self.data.contacts.list.assert_called_once_with(lead_board=True)
            self.assertEqual((results['total']['value'], results['open']['value']), (2, 1))
            self.assertEqual([(g['key'], g['value']) for g in results['stage']['groups']],
                             [('New', 1), ('Qualified', 0), ('Converted', 1), ('Disqualified', 0)])
            self.assertEqual({r['id']: r['link']['converted'] for r in results['rows']['rows']},
                             {active['id']: False, converted['id']: True})

    def test_quote_totals_identity_empty_missing_and_scan_coverage(self):
        def quote(identity, amount, **changes):
            return {'id': identity, 'status': 'Presented', 'kind': 'quote', 'grand_total': amount,
                    'source_file': 'file-a', 'project_id': 'saved-owner', 'source_revision': 'rev-a',
                    'source_path': 'private-folder', 'fields': {'details': {'client': 'ACME'}}, **changes}
        cards = [quote('one','110.10'), quote('two','220.20'), quote('one','110.10'),
                 quote('three','60', kind='purchase_order'), quote('four','40',status='Accepted')]
        snapshot = {'documents': cards, 'scan_pending': False, 'error_count': 0, 'unavailable_sources': []}
        self.projects.commercial_register.return_value = snapshot
        metric = widget('sum', 'quotes', measure='sum', filters=[eq('status','Presented')])
        results = self.query(metric, widget('rows','quotes','table',columns=['client','amount']))
        self.projects.commercial_register.assert_called_once_with()
        self.assertEqual((results['sum']['count'], results['sum']['value'], results['sum']['unit']), (2,'330.30','AUD'))
        self.assertNotIn('private-folder', str(results))
        row = results['rows']['rows'][0]
        self.assertEqual((row['amount'], row['link']['id'], row['link']['source_file']), ('110.10','one','file-a'))
        snapshot.update(scan_pending=True)
        pending = self.query(metric)['sum']
        self.assertEqual(pending['state'], 'updating')
        self.assertNotIn('value', pending)
        snapshot.update(scan_pending=False, unavailable_sources=[{'path':'private-folder'}], documents=[])
        partial = self.query(metric)['sum']
        self.assertEqual((partial['state'], partial['value'], partial['count']), ('partial', None, None))
        snapshot.update(unavailable_sources=[])
        self.assertEqual(self.query(metric)['sum']['value'], '0.00')
        snapshot.update(documents=[quote('one',None)])
        unknown = self.query(metric)['sum']
        self.assertEqual((unknown['value'], unknown['state'], unknown['missing_amounts']), (None,'partial',1))
        snapshot.update(documents=[quote('one','0.00')])
        zero = self.query(metric)['sum']
        self.assertEqual((zero['value'], zero['state']), ('0.00','ready'))

    def test_work_order_cost_buckets_reconcile_with_exact_drill_filters(self):
        costs = ['12.005', '12.005000', '12.004', '12.00', '12']
        self.projects.commercial_register.return_value = {
            'documents': [{'id': str(i), 'project_id': 'owner', 'kind': 'work_order', 'status': 'Draft',
                           'grand_total': cost, 'fields': {'details': {}, 'order': {}}}
                          for i, cost in enumerate(costs)],
            'scan_pending': False, 'error_count': 0, 'unavailable_sources': []}
        chart = widget('costs', 'work_orders', 'bar', dimension='amount')
        groups = self.query(chart)['costs']['groups']
        self.assertEqual([(group['key'], group['value']) for group in groups],
                         [('12.00', 2), ('12.004', 1), ('12.005', 2)])
        for group in groups:
            table = widget('orders', 'work_orders', 'table', columns=['amount'])
            result = self.query({**table, 'drill': [eq('amount', group['key'])]})['orders']
            self.assertEqual(result['count'], group['value'])

    def test_real_saved_and_unfiled_quotes_match_commercial_register(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        store = Store(root / 'runtime' / 'store.sqlite3')
        folder = root / 'projects'
        folder.mkdir()
        store.set_project_folder(folder)
        certificates = CertificationProjects(CertificationService(store))
        self.data.projects = projects = ProjectLibrary(store, certifications=certificates)
        self.addCleanup(projects.close)
        projects.commercial = commercial = CommercialDocuments(certificates)

        def add_quote(workspace, amount, status, **options):
            fields = complete_quote(default_fields('quote'))
            fields['lines'] = [{'estimate_id':'', 'description':'Installation', 'quantity':'1', 'unit_price':amount}]
            return commercial.save(workspace, {'kind':'quote', 'status':status, 'fields':fields}, **options)

        workspace = certificates.new()['workspace_id']
        filed = add_quote(workspace, '100.00', 'Presented')
        add_quote(workspace, '500.00', 'Draft')
        certs = certificates.capture({'workspace_id':workspace, 'draft':None})
        path = folder / 'filed.cf.json'
        certificates.publish(certs, path)
        documents = commercial.capture(workspace)
        # A saved historical timestamp straddles the Sydney date boundary during daylight saving.
        for doc in documents['documents']:
            doc['created_at'] = '2026-04-04T13:30:00Z'
        path.write_bytes(export_project(store, {'estimate':{'title':'Site', 'client':'Filed customer'},
                                                 'certifications':certs, 'commercial_documents':documents}))
        local_workspace = certificates.new()['workspace_id']
        local = add_quote(local_workspace, '200.00', 'Presented', unfiled_context={})
        native = projects.commercial_register()
        while native['scan_pending']:
            native = projects.commercial_register()
        cards = [d for d in native['documents'] if d['status']=='Presented']
        self.assertEqual({d['id'] for d in cards}, {filed['id'], local['id']})
        args = {'filters':[eq('status','Presented')]}
        results = self.query(widget('sum', 'quotes', measure='sum', **args),
                             widget('rows', 'quotes', 'table', columns=['client','amount','created_at'], **args))
        self.assertEqual((results['sum']['value'],results['sum']['count']), ('330.00',2))
        rows = {r['link']['id']:r for r in results['rows']['rows']}
        self.assertEqual({(r['link']['source_file'], r['amount']) for r in rows.values()},
                         {(d['source_file'], d['grand_total']) for d in cards})
        self.assertEqual((rows[filed['id']]['client'], rows[filed['id']]['created_at']), ('Filed customer','2026-04-05'))
        self.assertNotIn(str(path),str(results))

    def test_real_forms_apply_user_visibility_before_counts_labels_and_table_columns(self):
        with TemporaryDirectory() as tmp:
            forms = Forms(Path(tmp)/'forms.sqlite3', lambda:[ADMIN,TECH,OTHER], lambda:{'name':'Test'})
            self.data.forms = forms
            t = forms.save_template(ADMIN, {'id': str(uuid4()), 'version': 0, 'name': 'Inspection',
                'description':'', 'status': 'published', 'roles': ['editor'], 'mode':'timeline',
                'fields': [{'id':'site','type':'text','label':'Site'}], 'settings': {}})
            mine, theirs = str(uuid4()), str(uuid4())
            for identity, member in [(mine,TECH),(theirs,OTHER)]:
                forms.assign_entry(ADMIN, {'id':identity, 'template_id':t['id'],
                                   'template_version':t['version'], 'member_id':member['id']})
            results = self.query(widget('table','forms','table',columns=['name','creator','assignee'],
                                        filters=[eq('status','requested'),eq('assignee','@me')]),
                                 widget('groups','forms','pie',dimension='assignee'),
                                 widget('private','quotes',measure='sum'), user=TECH)
            self.assertEqual(results['table']['rows'], [{'id':mine, 'link':{'id':mine}, 'name':'Inspection',
                             'creator':ADMIN['name'], 'assignee':TECH['name']}])
            self.assertEqual([g['key'] for g in results['groups']['groups']], [TECH['id']])
            self.assertEqual(set(results['private']), {'state','message'})
            self.assertEqual(results['private']['state'], 'restricted')
            self.assertNotIn(theirs, str(results))
            self.projects.commercial_register.assert_not_called()
            self.assertEqual([s['id'] for s in self.data.catalogue(TECH)['sources']], ['forms', 'time_entries'])
            self.assertEqual(self.query(widget('my-request','forms',filters=[eq('assignee','@me')]))['my-request']['value'],0)

    def test_viewer_dates_stable_keys_and_limits(self):
        rows = [{'id': str(i), 'status':'New', 'company': f'Co {i:03d}', 'created_at':'2026-03-31T14:00:00Z',
                 'follow_up_date': '2026-03-31'} for i in range(101)]
        self.contacts.list.return_value = {'leads':rows, 'converted_leads':[{'lead_id':'old','snapshot':None}]}
        widgets = [widget('quarter',kind='line',dimension='created_at',granularity='quarter'),
                   widget('due',kind='pie',dimension='follow_up_date'),
                   widget('companies',kind='bar',dimension='company',group='stage',omit_zero=True),
                   widget('page',kind='table',columns=['company'],limit=10)]
        sydney = self.query(*widgets)
        utc = self.query(*widgets,zone='UTC')
        self.assertEqual([g['key'] for g in sydney['quarter']['groups']], ['2026-04-01',None])
        self.assertEqual([g['key'] for g in utc['quarter']['groups']], ['2026-01-01',None])
        self.assertEqual(sydney['due']['groups'], utc['due']['groups'])
        self.assertEqual((len(sydney['companies']['groups']), sydney['companies']['truncated']), (100,True))
        self.assertEqual((len(sydney['page']['rows']), sydney['page']['count']), (10,102))

    def test_hidden_chart_categories_do_not_displace_visible_series(self):
        leads = [{'id': str(i), 'name': f'Lead {i:03}', 'status': 'New',
                  'company': 'Visible company' if i < 100 else f'Hidden {i}'}
                 for i in range(180)]
        self.contacts.list.return_value = {'leads': leads, 'converted_leads': []}
        chart = widget('companies', kind='bar', dimension='name', group='company')
        with patch('estimator.dashboard_data._categories', wraps=_categories) as categories:
            result = self.query(chart)['companies']
        self.assertTrue(result['truncated'])
        self.assertEqual((result['count'], len(result['groups'])), (180, 100))
        for group in result['groups']:
            self.assertEqual(group['series'], [{'key': 'Visible company', 'label': 'Visible company', 'value': 1}])
        self.assertEqual(categories.call_count, 101, 'Split secondary series only for the displayed categories')

    def test_drill_intersects_an_or_filter_with_both_chart_dimensions(self):
        def lead(identity, name, company, created, due):
            return {'id':identity, 'name':name, 'company':company, 'status':'New',
                    'created_at':created, 'follow_up_date':due}
        rows = [
            lead('primary-match','A','Other','2026-03-31T14:00:00Z','2026-04-01'),
            lead('secondary-match','B','Co','2026-04-30T13:30:00Z','2026-04-30'),
            lead('base-excluded','B','Other','2026-04-15','2026-04-15'),
            lead('outside-creation','A','Co','2026-04-30T14:00:00Z','2026-04-30'),
            lead('outside-due','A','Co','2026-04-15','2026-05-01'),
        ]
        self.contacts.list.return_value = {'leads':rows, 'converted_leads':[]}
        base = {'filters':[eq('name','A'),eq('company','Co')], 'filter_mode':'or'}
        chart = widget('chart',kind='bar',dimension='created_at',group='follow_up_date',granularity='month',**base)
        table = widget('details',kind='table',columns=['name','company'],**base)
        table['drill'] = [{'field':field, 'op':op, 'value':value}
                          for field in ('created_at','follow_up_date')
                          for op,value in [('gte','2026-04-01'),('lt','2026-05-01')]]
        result = self.query(chart, table)
        april, = [g for g in result['chart']['groups'] if g['key']=='2026-04-01']
        point, = [g for g in april['series'] if g['key']=='2026-04-01']
        self.assertEqual(point['value'], result['details']['count'])
        self.assertEqual({r['id'] for r in result['details']['rows']}, {'primary-match','secondary-match'})

    def test_drill_validation_and_source_privacy(self):
        target = widget('table','leads','table',columns=['name'])
        for criteria in ([eq('name','A')]*5, [eq('no_such_field',0)],
                         [{'field':'name','op':'gte','value':'B'}],
                         [{'field':'created_at','op':'gte','value':'2026-04-31'}]):
            with self.subTest(criteria=criteria):
                self.assertEqual(self.query({**target, 'drill':criteria})['table']['state'],'invalid')
        self.assertEqual(self.query({**widget('aggregate'), 'drill':[]})['aggregate']['state'],'invalid')
        self.assertEqual(self.query({**target, 'drill':[eq('invalid','x')]},user=TECH)['table']['state'],'restricted')
        with self.assertRaises(ValidationError):
            validate_config('table', {**target['config'],'drill':[eq('name','keep out of layout')]})
        self.contacts.list.assert_not_called()

    def test_search_uses_matching_display_columns_before_count_and_page(self):
        self.contacts.list.return_value = {'leads':[
            {'id':'first-id','status':'New','name':'First','company':'Müller'},
            {'id':'second-id','status':'New','name':'Second','company':'MÜLLER Services'},
            {'id':'hidden-id','status':'New','name':'Müller','company':'Other'},
        ], 'converted_leads':[]}
        table = widget('matches',kind='table',columns=['company'],limit=1)
        request = {**table,'drill':[eq('stage','New')], 'search':'  MüLLeR ', 'page':2}
        found = self.query(request)['matches']
        self.assertEqual(found['count'],2)
        self.assertEqual(found['rows'][0]['id'],'second-id')
        self.assertEqual(self.query({**request,'search':'first-id'})['matches']['count'],0)
        self.assertEqual(self.query({**request,'drill':[eq('company','Other')]})['matches']['count'],0)
        for unsupported in (None, 'x'*201):
            self.assertEqual(self.query({**request,'search':unsupported})['matches']['state'],'invalid')
        self.assertEqual(self.query(request,user=TECH)['matches']['state'],'restricted')

    def test_invalid_configs_and_batch_ids(self):
        for kind, config in [('table',{'columns':['source_path']}), ('bar',{'dimension':[]}),
                             ('aggregate',{'filters':[eq('open_followup','false')]}),
                             ('aggregate',{'filters':[eq('created_at','yesterday')]}),
                             ('aggregate',{'filters':[eq('invented','hello')]}),
                             ('aggregate', {'show_labels':'false'}), ('aggregate', {'member':'other'})]:
            with self.subTest(kind=kind,config=config), self.assertRaises(ValidationError):
                validate_config(kind, {'source':'leads', **config})
        identity = widget('one')
        with self.assertRaises(ValidationError):
            self.query(identity, identity)
        with self.assertRaises(ValidationError):
            self.query(identity, zone='not-a-time-zone')
