from copy import deepcopy
from io import BytesIO
from types import SimpleNamespace
import unittest
from uuid import uuid4

from pypdf import PdfReader
from estimator.catalog import ValidationError
from estimator.commercial_documents import CommercialConflict, validate_fields
from estimator.commercial_http import CommercialHTTP
from estimator.commercial_pdf import render_commercial_pdf
from estimator.company_settings import DEFAULTS
from estimator.contact_relations import ContactRelations
from estimator.contacts import ContactsStore
from estimator.crm_identity import DuplicateReview
from estimator.work_order_billing import BillingChoice, WorkOrderBilling
from tests import test_work_order_tracking as tracking


class WorkOrderBillingTests(unittest.TestCase):
    def setUp(self):
        self.fixture=tracking.WorkOrderTrackingTests()
        self.fixture.setUp();self.addCleanup(self.fixture.doCleanups)
        self.store=self.fixture.store
        self.directory=ContactsStore(self.fixture.root/'people.sqlite3')
        self.store.validate_purchase_parties=self.directory.validate_purchase_parties
        self.sources=SimpleNamespace(commercial=self.store,_commercial_sources=SimpleNamespace(ignored_owners=lambda:set()))
        self.billing=WorkOrderBilling(self.directory,self.sources)
        self.http=CommercialHTTP(self.store,billing=self.billing)
        self.account=self.directory.save('accounts',{'version':0,'fields':{'company':'Client Pty Ltd','billing_address':'Main office','abn_acn':'Company reference'}})['id']
        self.details={'project_no':'PN-01','client':'Client Pty Ltd','site_address':'10 Work Street','account_id':self.account,
                      'contact_name':'Project Manager','contact_email':'manager@example.test','contact_phone':'0400 111 333'}
        self.values={'address':'Accounts office','abn_acn':'Claim reference','name':'Alex Accounts','email':'alex@example.test',
                     'phone':'0400 111 222','account_id':self.account,'new_contact_key':str(uuid4())}

    def save(self, values=None, previous=None, **extra):
        fields=deepcopy(previous['fields']) if previous else self.fixture.fields()
        if values is not None:fields['billing']=values
        else:fields.pop('billing',None)
        return self.http.execute('save',{'workspace_id':self.fixture.workspace,'kind':'work_order',
            'id':previous['id'] if previous else str(uuid4()),'version':previous['version'] if previous else 0,'status':'Draft',
            'fields':fields,'project_details':self.details,'retain_unfiled':True,**extra})

    def source(self, doc):
        card=next(row for row in self.store.unfiled.cards(None) if row['id']==doc['id'])
        return {'source':{'file_id':card['source_file'],'revision':card['source_revision']},
                'id':doc['id'],'version':doc['version'],'new_contact_key':doc['fields']['billing']['new_contact_key']}

    def test_invoice_company_updates_use_committed_snapshot_and_check_concurrent_changes(self):
        request = {'workspace_id':self.fixture.workspace,'kind':'invoice','project_details':self.details}
        fields = self.http.execute('defaults',request)['fields']
        invoice = fields['invoice']
        self.assertEqual((invoice['billing_address'],invoice['abn_acn']),('Main office','Company reference'))
        key = str(uuid4())
        invoice.update(billing_address='Accounts office',abn_acn='Entered on invoice',
                       company_sync={'id':key,'account_id':self.account,'original_address':'Main office','fill_abn':True})
        doc = self.http.execute('save',{**request,'id':str(uuid4()),'version':0,'status':'Draft','fields':fields,'retain_unfiled':True})
        card = next(row for row in self.store.unfiled.cards(None) if row['id']==doc['id'])
        sync = {'source':{'file_id':card['source_file'],'revision':card['source_revision']},
                'id':doc['id'],'version':doc['version'],'sync_key':key}
        def set_company(address,abn):
            self.directory.save('accounts',{'id':self.account,'version':self.directory.list()['version'],'fields':{
                'company':'Client Pty Ltd','billing_address':address,'abn_acn':abn}})
        self.assertEqual(self.directory.list()['accounts'][0]['billing_address'],'Main office')
        set_company('Concurrent office','Company reference')
        with self.assertRaisesRegex(CommercialConflict,'billing address changed'):
            self.billing.complete_invoice(sync,None)
        set_company('Main office','Company reference')
        with self.assertRaises(CommercialConflict):
            self.billing.complete_invoice({**sync,'version':sync['version']+1},None)
        self.assertTrue(self.billing.complete_invoice(sync,None)['updated'])
        result = self.directory.list()
        self.assertEqual((result['accounts'][0]['billing_address'],result['accounts'][0]['abn_acn']),
                         ('Accounts office','Company reference'))
        self.assertFalse(self.billing.complete_invoice(sync,None)['updated'])
        self.assertEqual(self.directory.list(),result)
        set_company('Accounts office','')
        fields = deepcopy(doc['fields'])
        fields['invoice']['company_sync'] = {'id':str(uuid4()),'account_id':self.account,'fill_abn':True}
        saved = self.http.execute('save',{**request,'id':doc['id'],'version':doc['version'],'status':'Draft','fields':fields,'retain_unfiled':True})
        card = next(row for row in self.store.unfiled.cards(None) if row['id']==doc['id'])
        self.billing.complete_invoice({**sync,'version':saved['version'],'sync_key':fields['invoice']['company_sync']['id'],
                                       'source':{'file_id':card['source_file'],'revision':card['source_revision']}},None)
        self.assertEqual(self.directory.list()['accounts'][0]['abn_acn'],'Entered on invoice')

    def test_invoice_accounts_contact_must_belong_to_selected_company(self):
        directory = self.directory
        person = directory.save('contacts',{'version':directory.list()['version'],'fields':{
            'company':'Other company','name':'Accounts','email':'other@example.test','phone':'0400 123 456'}})['id']
        request = {'workspace_id':self.fixture.workspace,'kind':'invoice','project_details':self.details}
        fields = self.http.execute('defaults',request)['fields']
        fields['invoice'].update(accounts_contact_id=person,name='Accounts',email='other@example.test')
        with self.assertRaisesRegex(ValidationError,'linked to this Company'):
            self.http.execute('save',{**request,'id':str(uuid4()),'version':0,'status':'Draft','fields':fields})

    def test_claim_contact_selection_keeps_linked_work_order_in_sync(self):
        def person(name, phone):
            values = {'name':name,'phone':phone,'email':name+'@example.test','company':'Client Pty Ltd'}
            return self.directory.save('contacts',{'version':self.directory.list()['version'],'fields':values})['id'], values
        first, before = person('Eden','0400 111 101')
        second, after = person('Tess','0400 111 102')
        fields = self.fixture.fields()
        fields['details'].update(account_id=self.account,client='Client Pty Ltd')
        fields['billing'] = {'account_id':self.account,'contact_id':first,**{k:before[k] for k in ('name','phone','email')}}
        fields['work_tracking']['rows'][0]['completed_percent'] = '20'
        work = self.fixture.save('work_order',fields)
        claim = self.http.execute('invoice-defaults',{'workspace_id':self.fixture.workspace,
                                  'work_order_id':work['id'],'work_order_version':work['version']})['fields']
        self.assertEqual(claim['invoice']['accounts_contact_id'],first)
        self.assertEqual(claim['invoice']['billing_address'],'Main office')
        claim['invoice'].update(accounts_contact_id=second,**{k:after[k] for k in ('name','phone','email')})
        self.http.execute('save',{'workspace_id':self.fixture.workspace,'id':str(uuid4()),'version':0,
                                  'kind':'invoice','status':'Draft','project_details':self.details,'fields':claim})
        _,document = self.store.document_context(self.fixture.workspace,work['id'])
        self.assertEqual(document['fields']['billing']['contact_id'],second)
        self.assertEqual(document['fields']['billing']['email'],after['email'])

    def test_saved_unfiled_work_order_controls_creation_and_exact_retry(self):
        doc=self.save(self.values);first=self.source(doc); original=self.directory.list()
        self.directory.save('accounts',{'id':self.account,'version':original['version'],'fields':{'company':'Renamed client','billing_address':'Main office'}})
        self.assertFalse(self.directory.list()['contacts'])
        with self.assertRaises(ValidationError):self.billing.complete({**first,'new_contact_key':str(uuid4())})
        with self.assertRaises(CommercialConflict):self.billing.complete({**first,'source':{**first['source'],'revision':'0'*64}})
        self.assertFalse(self.directory.list()['contacts'])
        result=self.billing.complete(first)
        version=self.directory.list()['version']
        person=self.directory.list()['contacts'][0]
        self.assertEqual((result['created'],person['company'],person['account_id'],person['name'],person['email'],person['phone']),
                         (True,'Renamed client',self.account,self.values['name'],self.values['email'],self.values['phone']))
        self.assertEqual(self.directory.list()['accounts'][0]['billing_address'],'Main office')
        self.assertEqual(self.billing.complete(first),{'created':False,'contact_id':result['contact_id']})
        self.assertEqual(self.directory.list()['version'],version)
        changed=self.save(previous=doc)
        self.assertEqual(doc['fields']['billing'],changed['fields']['billing'],'An older client omitting billing retains its snapshot')
        with self.assertRaises(CommercialConflict):self.billing.complete(first)
        self.assertFalse(self.billing.complete(self.source(changed))['created'])
        with self.assertRaisesRegex(ValidationError,'request changed'):
            self.save({**self.values,'email':'other@example.test'},changed)
        cards=self.store.unfiled.cards(None)
        self.sources.commercial_register=lambda:{'documents':cards}
        self.sources.account_relation_projects=lambda:{'files':[]}
        group=ContactRelations(self.directory,self.sources).view(person['id'])['linked']['work_orders']
        self.assertEqual([(item['id'],item['roles']) for item in group],[(self.fixture.project+':'+doc['id'],['Billing contact'])])
        cleared=self.save({},changed)
        self.assertNotIn('billing',cleared['fields']);self.assertEqual(len(self.directory.list()['contacts']),1)

    def test_duplicate_requires_review_and_reselect_does_not_edit_contact(self):
        person=self.directory.save('contacts',{'version':self.directory.list()['version'],'fields':{
            'name':self.values['name'],'email':self.values['email'],'phone':self.values['phone'],'company':'Client Pty Ltd'}})['id']
        before=self.directory.list()
        with self.assertRaises(DuplicateReview) as found:self.save(self.values)
        self.assertEqual([item['id'] for item in found.exception.decision['matches'] if item['strong']],[person])
        with self.assertRaisesRegex(ValidationError,'name, email and phone'):self.save({**self.values,'email':''})
        for field in ('name','phone'):
            with self.subTest(invisible=field),self.assertRaisesRegex(ValidationError,'name, email and phone'):
                self.save({**self.values,field:'\u200b\u2060'})
        self.assertEqual(self.directory.list(),before)
        picked={**self.values,'contact_id':person,'phone':'Claim-only phone'};del picked['new_contact_key']
        doc=self.save(picked)
        self.assertEqual(doc['fields']['billing']['contact_id'],person);self.assertEqual(self.directory.list(),before)
        wrong=self.directory.save('accounts',{'version':before['version'],'fields':{'company':'Other Company'}})['id']
        with self.assertRaisesRegex(ValidationError,'linked to this Company'):
            self.save({**picked,'account_id':wrong},doc,project_details={**self.details,'account_id':wrong})
        with self.assertRaisesRegex(ValidationError,'Link this project'):self.save(self.values,project_details={**self.details,'account_id':''})
        self.assertEqual(len(self.directory.list()['contacts']),1)

    def test_client_po_number_is_optional_work_order_data_and_survives_old_client_saves(self):
        original = self.save()
        fields = deepcopy(original['fields'])
        fields['order']['client_po_no'] = 'ACCT-42/A'
        def save_fields(prior):
            return self.store.save(self.fixture.workspace, {
                'kind':'work_order', 'id':prior['id'], 'version':prior['version'], 'status':'Draft', 'fields':fields})
        saved = save_fields(original)
        del fields['order']['client_po_no']
        saved = save_fields(saved)
        self.assertEqual(saved['fields']['order']['client_po_no'], 'ACCT-42/A')
        self.assertNotIn('billing', saved['fields'])
        pages = PdfReader(BytesIO(render_commercial_pdf(saved, 'WO-01', company=DEFAULTS))).pages
        text = ' '.join(page.extract_text() for page in pages)
        self.assertLess(text.index('Client PO No.'), text.index('Estimated cost'))
        self.assertEqual(text.count('ACCT-42/A'), 1)
        fields['order']['client_po_no'] = ''
        self.assertEqual(save_fields(saved)['fields']['order']['client_po_no'], '')

    def test_invoice_billing_details_stay_in_the_record_and_out_of_the_work_order_claim_pdf(self):
        fields={**self.values,'address':'Level 2, Accounts <East> & West\n'+'Billing office, Science and Engineering Campus, '*7,
                'name':'Accounting and Administration Services, Eastern Region <EA>','email':'long.accounts.receivable.and.payable.department@example.test'}
        self.store.renderer=render_commercial_pdf
        doc=self.save(fields)
        issued=self.store.issue(self.fixture.workspace,doc['id'],doc['version'],str(uuid4()),company=DEFAULTS)
        text=' '.join(' '.join(page.extract_text().split()) for page in PdfReader(BytesIO(issued['pdf'])).pages)
        claim=text.split('WORK ORDER CLAIM',1)[1]
        for label in ('Billing address','ABN/ACN','Accounts name','Accounts email','Accounts phone','Product / Service'):
            self.assertNotIn(label,claim)
        self.assertIn('Claim signed by',claim)
        self.assertEqual(issued['document']['fields']['billing']['address'],fields['address'].strip())
        updated=self.save({**fields,'address':'New billing instructions'},issued['document'])
        self.assertEqual(self.store.read_pdf(self.fixture.workspace,issued['id'])[1],issued['pdf'])
        latest=render_commercial_pdf(updated,'WO-01',company=DEFAULTS)
        self.assertNotIn('New billing instructions',' '.join(page.extract_text() for page in PdfReader(BytesIO(latest)).pages))
        self.assertEqual(updated['fields']['billing']['address'],'New billing instructions')
        legacy=deepcopy(updated);del legacy['fields']['billing']
        self.assertNotIn('billing',validate_fields(legacy['fields'],kind='work_order'))
        self.assertNotIn('Accounts email',' '.join(page.extract_text() for page in PdfReader(BytesIO(render_commercial_pdf(legacy,'WO-01',company=DEFAULTS))).pages))

    def sync_source(self, doc):
        card=next(row for row in self.store.unfiled.cards(None) if row['id']==doc['id'])
        return {'source':{'file_id':card['source_file'],'revision':card['source_revision']},
                'id':doc['id'],'version':doc['version'],'sync_key':doc['fields']['billing']['sync_key']}

    def test_sync_requires_current_field_decisions_and_retries_once(self):
        values={**self.values,'sync_key':str(uuid4()),'sync_fields':['address','abn_acn','name','phone','email']}
        before=self.directory.list()
        document_id=str(uuid4())
        with self.assertRaises(BillingChoice) as first:self.save(values,id=document_id)
        pairs=first.exception.decision['conflicts']
        self.assertEqual(set(pairs),{'address','abn_acn'})
        choice={'replace':{'abn_acn':pairs['abn_acn']['token']}}
        doc=self.save({**values,'address':pairs['address']['saved']},id=document_id,billing_review=choice)
        request=self.sync_source(doc)
        self.assertEqual(self.directory.list(),before)
        self.directory.save('accounts',{'id':self.account,'version':before['version'],'fields':{
            'company':'Client Pty Ltd','billing_address':'Main office','abn_acn':'Concurrent change'}})
        with self.assertRaises(BillingChoice) as stale:self.billing.complete({**request,'review_token':choice})
        self.assertEqual(stale.exception.decision['conflicts']['abn_acn']['saved'],'Concurrent change')
        self.assertFalse(self.directory.list()['contacts'])
        current={'replace':{'abn_acn':stale.exception.decision['conflicts']['abn_acn']['token']}}
        self.assertTrue(self.billing.complete({**request,'review_token':current})['created'])
        saved=self.directory.list();company=saved['accounts'][0];person=saved['contacts'][0]
        self.assertEqual((company['billing_address'],company['abn_acn'],company['billing_contact_id']),
                         ('Main office','Claim reference',person['id']))
        self.assertFalse(self.billing.complete(request)['created'])
        self.assertEqual(self.directory.list(),saved)
        self.directory.save('contacts',{'id':person['id'],'version':saved['version'],'fields':{
            'company':'Client Pty Ltd','name':person['name'],'email':person['email'],'phone':'','title':'Treasurer'}})
        updated=self.save({**doc['fields']['billing'],'sync_key':str(uuid4()),'sync_fields':['phone'],'phone':'0400 222 111'},doc)
        self.billing.complete(self.sync_source(updated))
        person=self.directory.list()['contacts'][0]
        self.assertEqual((person['phone'],person['title']),('0400 222 111','Treasurer'))

    def test_conflict_can_create_a_separate_claim_company_without_changing_the_client(self):
        key=str(uuid4());doc_id=str(uuid4())
        def save(billing):
            return self.http.execute('save',{'workspace_id':self.fixture.workspace,'kind':'work_order','id':doc_id,
                'version':0,'status':'Draft','fields':{**self.fixture.fields(),'billing':billing},
                'project_details':self.details,'retain_unfiled':True})
        values={**self.values,'sync_key':key,'sync_fields':['address','abn_acn','name','phone','email']}
        with self.assertRaises(BillingChoice) as found:save(values)
        doc=save({**values,'sync_key':str(uuid4()),'account_id':found.exception.decision['new_account_id'],
                  'company_key':key,'company_name':'Separate claim account'})
        self.assertEqual(len(self.directory.list()['accounts']),1)
        self.billing.complete(self.sync_source(doc))
        accounts={x['company']:x for x in self.directory.list()['accounts']}
        self.assertEqual(accounts['Client Pty Ltd']['abn_acn'],'Company reference')
        self.assertEqual(accounts['Separate claim account']['abn_acn'],self.values['abn_acn'])
        self.assertEqual(self.directory.list()['contacts'][0]['account_id'],accounts['Separate claim account']['id'])

    def test_concurrent_first_billing_contact_and_switched_work_order_client(self):
        def person(name):
            return self.directory.save('contacts',{'version':self.directory.list()['version'],'fields':{
                'company':'Client Pty Ltd','name':name,'phone':'0400 111 333','email':name+'@example.test'}})['id']
        alan,bea=person('Alan'),person('Bea')
        def selection(pid,name):
            return {'account_id':self.account,'name':name,'contact_id':pid,'sync_key':str(uuid4()),'sync_fields':['name']}
        first=self.save(selection(alan,'Alan'));second=self.save(selection(bea,'Bea'))
        # Both orders were saved before either person became the default.
        self.billing.complete(self.sync_source(first))
        request=self.sync_source(second)
        with self.assertRaises(BillingChoice) as found:self.billing.complete(request)
        pair=found.exception.decision['conflicts']['billing_contact']
        self.assertEqual((pair['saved'],pair['entered'],pair['saved_contact']['id']),('Alan','Bea',alan))
        self.billing.complete({**request,'review_token':{'replace':{'billing_contact':pair['token']}}})
        self.assertEqual(self.directory.list()['accounts'][0]['billing_contact_id'],bea)
        other=self.directory.save('accounts',{'version':self.directory.list()['version'],'fields':{'company':'WO Client'}})['id']
        base={'workspace_id':self.fixture.workspace,'kind':'work_order','id':second['id'],'version':second['version'],
              'project_details':self.details,'status':'Draft','retain_unfiled':True}
        fields={**second['fields'],'details':{**second['fields']['details'],'client':'WO Client','account_id':other},
                'billing':{'account_id':self.account,'address':'WO client office','sync_key':str(uuid4()),'sync_fields':['address']}}
        with self.assertRaises(ValidationError):self.http.execute('save',{**base,'fields':fields})
        fields['billing']['account_id']=other
        switched=self.http.execute('save',{**base,'fields':fields})
        self.billing.complete(self.sync_source(switched))
        accounts={row['id']:row for row in self.directory.list()['accounts']}
        self.assertEqual(accounts[other]['billing_address'],'WO client office')
        self.assertEqual(accounts[self.account]['billing_address'],'Main office')
