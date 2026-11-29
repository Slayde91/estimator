"""Order dashboard counts, money and links reconcile with the native register."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import Mock
from uuid import uuid4

from estimator.certification import CertificationService
from estimator.certification_projects import CertificationProjects
from estimator.commercial_documents import CommercialDocuments, STATUSES, default_fields
from estimator.commercial_http import CommercialHTTP
from estimator.dashboard_data import DashboardData
from estimator.project_file import export_project
from estimator.project_library import ProjectLibrary
from estimator.saved_commercial import SavedCommercial
from estimator.storage import Store
from tests.commercial_ready_fixtures import INK, complete_quote, complete_work_order
from tests.test_dashboard_data import ADMIN, TECH, eq, widget


class DashboardOrderTests(TestCase):
    def test_live_work_and_purchase_statuses_totals_and_record_links(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        store = Store(root / 'state' / 'app.sqlite3')
        folder = root / 'projects'
        folder.mkdir()
        store.set_project_folder(folder)
        certificates = CertificationProjects(CertificationService(store))
        projects = ProjectLibrary(store, certifications=certificates)
        self.addCleanup(projects.close)
        projects.commercial = commercial = CommercialDocuments(certificates)
        saved, http = SavedCommercial(projects), CommercialHTTP(commercial)

        workspace = certificates.new()['workspace_id']
        fields = complete_quote(default_fields('quote'))
        fields['lines'] = [{'estimate_id':'', 'description':'Installation', 'quantity':'1', 'unit_price':'125'}]
        quote = commercial.save(workspace, {'kind':'quote', 'status':'Presented', 'fields':fields})
        issued = commercial.issue(workspace, quote['id'], quote['version'], str(uuid4()))['document']
        fields = complete_work_order(default_fields('work_order'))
        fields['order'].update(quote_id=issued['id'], subject='Ground floor')
        work = commercial.save(workspace, {'kind':'work_order', 'status':'Draft', 'fields':fields})
        path = folder / 'works.cf.json'
        manifest = certificates.capture({'workspace_id':workspace, 'draft':None})
        certificates.publish(manifest, path)
        path.write_bytes(export_project(store, {'estimate':{'title':'Site A', 'project_no':'PN-01', 'client':'Site client'},
                                               'certifications':manifest, 'commercial_documents':commercial.capture(workspace)}))
        local = certificates.new()['workspace_id']
        fields = default_fields('purchase_order')
        fields['order']['supplier'] = 'Supply Co'
        fields['lines'] = [{'estimate_id':'', 'description':'Sealant', 'quantity':'2', 'unit_price':'30'}]
        purchase = commercial.save(local, {'kind':'purchase_order', 'status':'Draft', 'fields':fields}, unfiled_context={})

        watched = Mock(wraps=projects)
        data = DashboardData(None, watched, None)
        work_table = widget('wo','work_orders','table',columns=['reference','subject','client','status','amount'])
        work_table['drill'] = [eq('status','Draft')]
        purchase_table = widget('po','purchase_orders','table',columns=['reference','supplier','status','amount'],
                                filters=[eq('status','Draft')])
        widgets = [work_table, purchase_table, widget('stages','work_orders','bar',dimension='status'),
                   widget('purchase_status','purchase_orders','pie',dimension='status'),
                   widget('quote','quotes',measure='sum'), widget('cost','work_orders',measure='sum'),
                   widget('purchases','purchase_orders',measure='sum')]
        for _ in range(10):
            watched.reset_mock()
            results = data.query(ADMIN, {'widgets':widgets})['results']
            watched.commercial_register.assert_called_once_with()
            if results['po']['state'] != 'updating':
                break
        for key in results:
            self.assertEqual(results[key]['state'],'ready',key)
        work_row, = results['wo']['rows']
        po_row, = results['po']['rows']
        self.assertEqual((work_row['subject'],work_row['client'],work_row['amount']),('Ground floor','Site client','137.50'))
        self.assertEqual((po_row['supplier'],po_row['amount']),('Supply Co','66.00'))
        self.assertEqual((results['cost']['value'],results['purchases']['value']),('137.50','66.00'))
        self.assertFalse(work_row['link']['source_file'].startswith('local-'))
        self.assertTrue(po_row['link']['source_file'].startswith('local-'))
        self.assertNotIn(str(path),str(results))
        for row, original, key in [(work_row,work,'stages'),(po_row,purchase,'purchase_status')]:
            self.assertEqual(set(row['link']),{'id','project_id','source_file','source_revision'})
            self.assertEqual(row['link']['id'],original['id'])
            link = row['link']
            opened = saved.perform('open',{'id':link['id'], 'source':{'file_id':link['source_file'],
                                                                      'revision':link['source_revision']}},http.execute)
            self.assertEqual((opened['document']['id'],opened['document']['kind']), (original['id'],original['kind']))
            self.assertEqual(row['reference'], opened['document']['reference'])
            groups = results[key]['groups']
            self.assertEqual([g['key'] for g in groups],list(STATUSES[original['kind']]))
            self.assertEqual([(g['key'],g['value']) for g in groups if g['value']], [('Draft',1)])

        saved.perform('status', {'id':work['id'], 'version':work['version'], 'status':'On Hold',
                                 'source':{'file_id':work_row['link']['source_file'],
                                           'revision':work_row['link']['source_revision']}}, http.execute)
        fields = purchase['fields']
        fields['order'].update(requested_by='Purchasing',requested_date='2026-11-21')
        fields['signatures'] = {'requested_by':INK}
        commercial.save(local, {'id':purchase['id'],'version':purchase['version'],'kind':'purchase_order',
                                'status':'Draft','fields':fields,'signature_actions':[
                                    {'key':'requested_by','name':'Purchasing','date':'2026-11-21','signature':INK}]},
                        unfiled_context={})
        changed = data.query(ADMIN, {'widgets':widgets})['results']
        self.assertEqual((changed['wo']['count'],changed['po']['count']), (0,0))
        self.assertEqual([g['key'] for g in changed['stages']['groups'] if g['value']], ['On Hold'])
        self.assertEqual([g['key'] for g in changed['purchase_status']['groups'] if g['value']], ['Requested'])

    def test_coverage_privacy_and_kind_specific_filters(self):
        register = Mock()
        data = DashboardData(None, register, None)
        widgets = [widget('po','purchase_orders',measure='sum'),
                   widget('wo','work_orders','bar',dimension='status')]
        def query(user=ADMIN):
            return data.query(user, {'widgets':widgets})['results']

        self.assertTrue(all(value['state']=='restricted' for value in query(TECH).values()))
        register.commercial_register.assert_not_called()
        register.commercial_register.return_value = {'scan_pending':True}
        self.assertTrue(all(value['state']=='updating' and 'count' not in value for value in query().values()))
        register.commercial_register.assert_called_once_with()
        card = {'id':'one','kind':'purchase_order','project_id':'proj','source_file':'local-a','source_revision':'rev',
                'fields':{'details':{},'order':{'supplier':'Depot'}},'status':'Requested','grand_total':'50.00'}
        register.commercial_register.return_value = {'scan_pending':False,'documents':[card,card],
                                                     'error_count':1,'unavailable_sources':[]}
        result = query()
        self.assertEqual((result['po']['state'], result['po']['count'], result['po']['value']),('partial',1,'50.00'))
        self.assertEqual((result['wo']['state'],result['wo']['count']),('partial',None))
        widgets[:] = [widget('mismatch','work_orders',filters=[eq('status','Requested')]),
                      widget('mismatch2','purchase_orders',filters=[eq('status','OHS Docs')])]
        register.reset_mock()
        self.assertTrue(all(value['state']=='invalid' for value in query().values()))
        register.commercial_register.assert_not_called()
