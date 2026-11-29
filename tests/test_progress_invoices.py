from copy import deepcopy
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from datetime import date
from io import BytesIO
from pathlib import Path
import tempfile
import unittest
from uuid import uuid4

from pypdf import PdfReader
from estimator import invoices
from estimator.account_types import COORDINATOR, ESTIMATOR
from estimator.catalog import ValidationError
from estimator.commercial_documents import CommercialConflict, CommercialDocuments, commercial_cards, default_fields, validate_commercial_documents
from estimator.commercial_http import CommercialHTTP
from estimator.crm_access import AccessError
from tests.commercial_ready_fixtures import INK, complete_quote, complete_work_order
from tests.test_commercial_documents import Projects


class ProgressInvoices(unittest.TestCase):
    def invoice_for_payment(self):
        fields = default_fields('invoice')
        fields['invoice']['due_date'] = '2028-02-29'
        fields['invoice']['rows'] = [{'line_id': str(uuid4()), 'description': 'Install', 'quantity': '1',
            'unit_price': '100', 'claimed_percent': '100', 'completed_percent': '100', 'previous_percent': '0'}]
        return self.save(fields, 'invoice')

    def test_multiple_payments_settle_exactly_and_cannot_be_erased_or_duplicated(self):
        doc = self.invoice_for_payment()
        fields = deepcopy(doc['fields'])
        first = {'id': str(uuid4()), 'amount': '73.05', 'date': '2026-10-20', 'reference': 'EFT-1'}
        fields['invoice']['payments'] = [first]
        def attempt(_):
            try:
                return self.save(fields, 'invoice', doc)
            except CommercialConflict:
                return None
        with ThreadPoolExecutor(max_workers=2) as pool:
            paid_once, = [saved for saved in pool.map(attempt, range(2)) if saved]
        self.assertEqual(paid_once['status'], 'Draft')
        self.assertEqual(invoices.amounts(paid_once['fields'])['amount_due'], Decimal('36.95'))
        for replacements in ([], [dict(first, reference='edited')], [first,first],
                             [first,dict(first,id=str(uuid4()),amount='36.96')]):
            with self.subTest(replacements=replacements), self.assertRaises(ValidationError):
                changed = deepcopy(paid_once['fields'])
                changed['invoice']['payments'] = replacements
                self.save(changed, 'invoice', paid_once)
        old_client = deepcopy(paid_once['fields'])
        old_client['invoice'].pop('payments')
        retained = self.save(old_client, 'invoice', paid_once)
        last = {'id': str(uuid4()), 'amount': '36.95', 'date': '2026-11-01', 'reference': ''}
        fields['invoice']['payments'].append(last)
        settled = self.save(fields, 'invoice', retained)
        self.assertEqual(settled['status'], 'Paid')
        self.assertEqual(invoices.amounts(settled['fields'])['amount_due'], 0)
        self.assertEqual(commercial_cards(self.store.capture(self.ws))[0]['statement']['payments'], [first,last])

    def test_first_invoice_save_can_settle_and_retry(self):
        fields = self.invoice_for_payment()['fields']
        identity = str(uuid4())
        payment = {'id': str(uuid4()), 'date': '2026-11-26', 'amount': '110.00', 'reference': 'Full payment'}
        fields['invoice']['payments'] = [payment]
        settled = self.save(fields, 'invoice', id=identity)
        self.assertEqual(settled['status'], 'Paid')
        self.assertEqual(self.save(fields, 'invoice', id=identity), settled)
        reopened = self.save(settled['fields'], 'invoice', settled, remove_payment_id=payment['id'])
        self.assertEqual(reopened['status'], 'Draft')
        self.assertEqual(invoices.amounts(reopened['fields'])['amount_due'], Decimal('110.00'))

    def test_payment_removal_updates_ageing_and_keeps_saved_stages_portable(self):
        doc = self.invoice_for_payment()
        def visible_status():
            return self.store.view(self.ws)['documents'][0]['status']
        self.store.invoice_today = lambda: date(2028, 3, 1)
        for key, (day, _) in invoices.STEPS.items():
            aged, = self.store.view(self.ws)['documents']
            self.assertEqual((aged['status'], aged['workflow_status']), ('Overdue', doc['status']))
            fields = deepcopy(doc['fields'])
            fields.setdefault('signatures', {})[key] = INK
            fields['order'].update({key: 'Signer', day: '2026-11-26'})
            doc = self.save(fields, 'invoice', aged, signature_actions=[
                {'key': key, 'date': '2026-11-26', 'name': 'Signer', 'signature': INK}])
        self.store.invoice_today = lambda: date(2028, 2, 29)
        self.assertEqual(visible_status(), 'Sent')
        self.store.invoice_today = lambda: date(2028, 3, 1)
        self.assertEqual(visible_status(), 'Overdue')
        snapshot = self.store.capture(self.ws)
        self.assertEqual(snapshot['documents'][0]['status'], 'Sent')
        cards = commercial_cards(snapshot)
        self.store.apply_register_numbers(cards)
        self.assertEqual((cards[0]['status'], cards[0]['workflow_status']), ('Overdue', 'Sent'))
        doc = self.store.status(self.ws, doc['id'], doc['version'], 'Retention')
        self.assertEqual(visible_status(), 'Retention')
        self.store.invoice_today = lambda: date(2029, 3, 1)
        self.assertEqual(visible_status(), 'Overdue')
        fields = deepcopy(doc['fields'])
        first = {'id': str(uuid4()), 'date': '2029-02-24', 'amount': '35.45', 'reference': 'EFT'}
        fields['invoice']['payments'] = [first]
        doc = self.save(fields, 'invoice', doc, status='Overdue')
        self.assertEqual(visible_status(), 'Overdue')
        paid = self.store.status(self.ws, doc['id'], doc['version'], 'Paid')
        remaining_payment = paid['fields']['invoice']['payments'][1]
        self.assertEqual(visible_status(), 'Paid')
        corrected = self.save(paid['fields'], 'invoice', paid, remove_payment_id=first['id'])
        self.assertNotIn('paid_at', corrected)
        self.assertEqual(corrected['status'], 'Retention')
        self.assertEqual(visible_status(), 'Overdue')
        self.assertEqual(corrected['fields']['invoice']['due_date'], '2029-02-28')
        self.assertEqual(corrected['fields']['invoice']['payments'], [remaining_payment])
        self.assertEqual(invoices.amounts(corrected['fields'])['amount_due'], Decimal('35.45'))
        with self.assertRaises(CommercialConflict):
            self.save(paid['fields'], 'invoice', paid, remove_payment_id=remaining_payment['id'])
        with self.assertRaises(ValidationError):
            self.save(corrected['fields'], 'invoice', corrected, remove_payment_id=first['id'])
        self.assertEqual(self.store.capture(self.ws)['documents'][0], corrected)

    def test_retention_uses_existing_due_date_once_and_manual_settlement_covers_remaining_balance(self):
        doc = self.invoice_for_payment()
        for key,(day,status) in invoices.STEPS.items():
            fields = deepcopy(doc['fields'])
            fields.setdefault('signatures', {})[key] = INK
            fields['order'].update({key:'Signer',day:'2026-11-26'})
            doc = self.save(fields, 'invoice', doc, signature_actions=[
                {'key':key, 'date':'2026-11-26', 'name':'Signer', 'signature':INK}])
        self.assertEqual(doc['status'], 'Sent')
        retained = self.store.status(self.ws, doc['id'], doc['version'], 'Retention')
        reopened = self.save(retained['fields'], 'invoice', retained)
        self.assertEqual(reopened['fields']['invoice']['due_date'], '2029-02-28')
        self.assertEqual(reopened['fields']['invoice']['retention_original_due_date'], '2028-02-29')
        self.assertEqual(reopened['fields']['invoice']['retention_at'], retained['fields']['invoice']['retention_at'])
        fields = deepcopy(reopened['fields'])
        fields['invoice']['payments'] = [{'id': str(uuid4()), 'date':'2026-11-26', 'amount':'10.50', 'reference':'Part'}]
        partial = self.save(fields, 'invoice', reopened)
        self.assertEqual(partial['status'], 'Retention')
        self.store.invoice_today = lambda: date(2026, 12, 18)
        paid = self.store.status(self.ws, doc['id'], partial['version'], 'Paid')
        payments = paid['fields']['invoice']['payments']
        self.assertEqual([(p['amount'],p['date']) for p in payments], [('10.50','2026-11-26'),('99.50','2026-12-18')])
        card = commercial_cards(self.store.capture(self.ws))[0]
        self.assertEqual(card['statement']['retention_original_due_date'], '2028-02-29')
        self.assertEqual(card['statement']['payments'], payments)

    def test_due_date_defaults_and_manual_values(self):
        for issue, expected in ((date(2026,12,31),'2027-01-31'), (date(2027,1,15),'2027-02-28'),
                                (date(2028,1,31),'2028-02-29'), (date(2026,3,1),'2026-04-30')):
            self.assertEqual(invoices.default_due_date(issue),expected)
        work=self.work_order()
        for fields in (default_fields('invoice'),invoices.defaults(self.store,self.ws,work['id'],work['version'])):
            self.assertEqual(fields['invoice']['due_date'],invoices.default_due_date(date.fromisoformat(fields['details']['date'])))
        custom=default_fields('invoice')
        custom['invoice']['due_date']='2028-02-12'
        saved=self.save(custom,'invoice')
        self.assertEqual(saved['fields']['invoice']['due_date'],'2028-02-12')
        self.assertEqual(invoices.validate(invoices.empty())['due_date'],'')

    def test_required_due_date_and_legacy_signed_invoice(self):
        doc = self.invoice_for_payment()
        fields = deepcopy(doc['fields'])
        fields['invoice']['due_date'] = ''
        with self.assertRaisesRegex(ValidationError, 'Due date'):
            self.save(fields, 'invoice', doc)
        snapshot = self.store.capture(self.ws)
        legacy = snapshot['documents'][0]
        legacy.update(status='Sent', fields=fields)
        workspace = self.projects.add(snapshot['project_id'])
        self.store.restore(workspace, snapshot)
        with self.assertRaisesRegex(ValidationError, 'Due date'):
            self.store.issue(workspace, doc['id'], doc['version'], str(uuid4()))
        fields['invoice']['due_date'] = '2028-03-01'
        payload = {key:legacy[key] for key in ('id','kind','status','version','fields')}
        saved = self.store.save(workspace, payload)
        self.assertEqual(saved['fields']['invoice']['due_date'], '2028-03-01')
        fields['invoice']['due_date'] = '2028-03-02'
        with self.assertRaisesRegex(ValidationError, 'only be edited in Draft'):
            self.store.save(workspace, dict(payload, version=saved['version']))

    def test_legacy_settlement_date_requires_an_actual_matching_transition(self):
        fields=default_fields('invoice')
        fields['invoice']['rows']=[{'line_id':str(uuid4()),'description':'Item','quantity':'1','unit_price':'50',
            'completed_percent':'100','previous_percent':'0','claimed_percent':'100'}]
        initial=self.save(fields,'invoice')
        old_approved={**initial,'status':'Approved','version':2,'updated_at':'2026-03-04T08:00:00+00:00'}
        snapshot=self.store.capture(self.ws)
        project=snapshot['project_id']
        for stage in ('Paid','Canceled','Void'):
            settled={**old_approved,'status':stage,'version':3,'updated_at':'2026-03-15T08:00:00+00:00'}
            later_note={**settled,'version':4,'updated_at':'2026-04-06T08:00:00+00:00'}
            snapshot['documents']=[later_note]
            validated=validate_commercial_documents(snapshot)
            stamp='paid_at' if stage=='Paid' else 'released_at'
            self.assertNotIn(stamp,validated['documents'][0])
            card=commercial_cards(validated)[0]
            self.assertIsNone(self.store.invoice_settled_at(project,card))
            with self.store._connect() as db:
                self.store._audit(db,self.ws,settled['id'],'status',old_approved,settled)
                db.execute("UPDATE commercial_audit SET created_at=? WHERE sequence=last_insert_rowid()",
                           (settled['updated_at'],))
                self.store._audit(db,self.ws,later_note['id'],'save',settled,later_note)
            self.assertEqual(self.store.invoice_settled_at(project,card),settled['updated_at'])
            self.assertIsNone(self.store.invoice_settled_at(project,{**card,'updated_at':'2026-05-06T08:00:00+00:00'}))
            reopened=self.projects.add(project)
            self.store.restore(reopened,validated)
            if stage=='Paid':
                updated=self.store.issue(reopened,later_note['id'],later_note['version'],str(uuid4()))['document']
            else:
                updated=self.store.save(reopened,{k:later_note[k] for k in ('id','kind','status','version','fields')})
            self.assertEqual(updated[stamp],settled['updated_at'])
            self.assertEqual(self.store.capture(reopened)['documents'][0][stamp],settled['updated_at'])

    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.projects = Projects(Path(temporary.name))
        self.ws = self.projects.add()
        self.store = CommercialDocuments(self.projects, invoice_bank=lambda: {'bsb':'123456','account_number':'00123456'})
        self.api = CommercialHTTP(self.store)

    def save(self, fields, kind, previous=None, **changes):
        return self.store.save(self.ws, {'id':previous['id'] if previous else str(uuid4()),
            'version':previous['version'] if previous else 0, 'kind':kind,
            'status':previous['status'] if previous else 'Draft', 'fields':deepcopy(fields), **changes})

    def work_order(self, unit_price='10.00'):
        fields = complete_quote(default_fields('quote'))
        fields['lines'] = [{'description':'Spray', 'quantity':'1','unit_price':'0.05'},
                           {'description':'Spray', 'quantity':'2','unit_price':unit_price}]
        q = self.save(fields,'quote')
        q = self.store.issue(self.ws,q['id'],q['version'],str(uuid4()))['document']
        wf = complete_work_order(default_fields('work_order'))
        wf['details']['project_no']='PN-01'
        wf['order'].update(quote_id=q['id'],quote_reference=q['last_number'])
        tracking = self.store.view(self.ws,include_quote_totals=True)['quote_rows'][q['id']][q['last_number']]
        wf['work_tracking']=tracking
        for row in tracking['rows']:
            row['completed_percent']='50'
        return self.save(wf,'work_order')

    def test_incremental_claim_and_stable_rows_edit_cancel_retry_and_caps(self):
        work = self.work_order()
        linked = invoices.defaults(self.store,self.ws,work['id'],work['version'])
        rows = linked['invoice']['rows']
        self.assertNotEqual(rows[0]['line_id'],rows[1]['line_id'])
        self.assertEqual([r['claimed_percent'] for r in rows],['50','50'])
        rows[1].update(description='Service renamed',quantity='3',unit_price='4.50',claimed_percent='20')
        linked['invoice'].update(name='Accounts',email='accounts@example.test',phone='123',abn_acn='ABN 123',billing_address='10 Road')
        linked['order']['client_po_no']='Customer PO'
        i = self.save(linked,'invoice')
        self.assertEqual(i['reference'],'INV-01')
        self.assertEqual(self.save(linked,'invoice',id=i['id']),i)
        self.assertEqual(invoices.amounts(i['fields'])['lines'],[Decimal('0.03'),Decimal('2.70')])
        _, current=self.store.document_context(self.ws,work['id'])
        self.assertEqual(current['fields']['billing']['email'],'accounts@example.test')
        self.assertEqual(current['fields']['order']['client_po_no'],'Customer PO')
        self.assertEqual(current['fields']['claim_items'][1]['description'],'Service renamed')
        self.assertEqual(current['fields']['work_tracking']['rows'][1]['description'],'Spray')
        with self.assertRaises(CommercialConflict):
            self.save(linked,'invoice')
        wf = current['fields']
        wf['work_tracking']['rows'][0]['completed_percent']='100'
        wf['work_tracking']['rows'][1]['completed_percent']='40'
        current=self.save(wf,'work_order',current)
        next_fields=invoices.defaults(self.store,self.ws,work['id'],current['version'])
        self.assertEqual([r['claimed_percent'] for r in next_fields['invoice']['rows']],['50','20'])
        invalid=deepcopy(next_fields)
        invalid['invoice']['rows'][1]['claimed_percent']='21'
        with self.assertRaisesRegex(CommercialConflict,'exceeds'):
            self.save(invalid,'invoice')
        other=self.save(next_fields,'invoice')
        self.assertEqual(invoices.amounts(other['fields'])['lines'],[Decimal('0.02'),Decimal('2.70')])
        self.assertEqual(other['reference'],'INV-02')
        snap=self.store.capture(self.ws)
        self.assertEqual([r['grand_total'] for r in commercial_cards(snap) if r['id']==other['id']],['2.99'])
        active=self.store.view(self.ws)
        self.assertEqual(next(row['grand_total'] for row in active['documents'] if row['id']==other['id']),'2.99')
        self.assertNotIn('grand_total',next(row for row in active['snapshot']['documents'] if row['id']==other['id']))
        second_ws=self.projects.add(self.projects.project_id(self.ws))
        self.store.restore(second_ws,snap)
        _, restored=self.store.document_context(second_ws,work['id'])
        self.assertEqual(invoices.defaults(self.store,second_ws,work['id'],restored['version'])['invoice']['rows'],[])
        self.store.status(self.ws,other['id'],other['version'],'Void')
        _, current=self.store.document_context(self.ws,work['id'])
        self.assertEqual([r['claimed_percent'] for r in current['fields']['work_tracking']['rows']],['50','20'])
        self.store.delete(self.ws,i['id'],i['version'])
        _, current=self.store.document_context(self.ws,work['id'])
        self.assertEqual([r['claimed_percent'] for r in current['fields']['work_tracking']['rows']],['',''])

    def test_client_po_syncs_both_ways_across_linked_drafts_and_preserves_signed_invoices(self):
        work = self.work_order()
        def current(doc):
            return self.store.document_context(self.ws, doc['id'])[1]
        def new_invoice():
            fields = invoices.defaults(self.store,self.ws,work['id'],current(work)['version'])
            fields['invoice']['rows'] = []
            return self.save(fields,'invoice')
        def set_po(doc, value):
            fields = deepcopy(doc['fields'])
            fields['order']['client_po_no'] = value
            return self.save(fields,doc['kind'],doc)
        def po(doc):
            return current(doc)['fields']['order'].get('client_po_no','')

        first, second = new_invoice(), new_invoice()
        standalone = self.save(default_fields('invoice'),'invoice')
        set_po(current(work), 'PO-1')
        self.assertEqual((po(first),po(second),po(standalone)),('PO-1','PO-1',''))
        with self.assertRaises(CommercialConflict):
            set_po(first,'Stale')
        set_po(current(first),'PO-2')
        self.assertEqual((po(work),po(second),po(new_invoice())),('PO-2','PO-2','PO-2'))
        draft = current(second)
        key, (day, _) = next(iter(invoices.STEPS.items()))
        fields = deepcopy(draft['fields'])
        fields.setdefault('signatures',{})[key] = INK
        fields['order'].update({key:'Approver',day:'2026-11-26'})
        signed = self.save(fields,'invoice',draft,signature_actions=[
            {'key':key,'name':'Approver','date':'2026-11-26','signature':INK}])
        set_po(current(work),'')
        self.assertEqual((po(first),po(new_invoice())),('',''))
        self.assertEqual(current(second), signed)
        reopened = self.save(signed['fields'],'invoice',signed,signature_actions=[{'key':key,'clear':True}])
        self.assertEqual(reopened['status'],'Draft')
        self.assertEqual(po(reopened),'')

    def test_legacy_work_order_without_po_keeps_the_linked_invoice_value(self):
        work = self.work_order()
        fields = invoices.defaults(self.store,self.ws,work['id'],work['version'])
        fields['order']['client_po_no'] = 'LEGACY-42'
        invoice = self.save(fields,'invoice')
        snapshot = self.store.capture(self.ws)
        old_work = next(doc for doc in snapshot['documents'] if doc['id']==work['id'])
        del old_work['fields']['order']['client_po_no']
        self.ws = self.projects.add(snapshot['project_id'])
        self.store.restore(self.ws,snapshot)
        self.save(old_work['fields'],'work_order',old_work)
        invoice = self.store.document_context(self.ws,invoice['id'])[1]
        self.assertEqual(invoice['fields']['order']['client_po_no'],'LEGACY-42')
        self.save(invoice['fields'],'invoice',invoice)
        self.assertEqual(self.store.document_context(self.ws,work['id'])[1]['fields']['order']['client_po_no'],'LEGACY-42')

    def test_added_product_bills_separately_from_work_order_progress(self):
        work = self.work_order()
        fields = invoices.defaults(self.store, self.ws, work['id'], work['version'])
        fields['invoice']['rows'].append({'line_id':str(uuid4()), 'description':'Library board', 'quantity':'2',
            'unit_price':'125'})
        doc = self.save(fields, 'invoice')
        self.assertEqual(invoices.amounts(doc['fields'])['lines'], [Decimal('0.03'), Decimal('10.00'), Decimal('250.00')])
        _, current = self.store.document_context(self.ws, work['id'])
        self.assertEqual(len(current['fields']['claim_items']), 2)
        self.assertEqual([row['claimed_percent'] for row in current['fields']['work_tracking']['rows']], ['50','50'])
        current = self.save(current['fields'], 'work_order', current)
        self.assertEqual(invoices.defaults(self.store,self.ws,work['id'],current['version'])['invoice']['rows'], [])
        reopened = self.projects.add(self.projects.project_id(self.ws))
        self.store.restore(reopened, self.store.capture(self.ws))
        _, recovered = self.store.document_context(reopened, doc['id'])
        self.assertEqual(recovered['fields']['invoice']['rows'], doc['fields']['invoice']['rows'])
        receipt = self.store.issue(reopened, recovered['id'], recovered['version'], str(uuid4()))
        pdf = ' '.join(page.extract_text() for page in PdfReader(BytesIO(receipt['pdf'])).pages)
        for value in ('Library board', '250.00', '286.03'):
            self.assertIn(value, pdf)
        self.assertEqual(pdf.count('% claimed'), 2)

    def test_unit_prices_round_before_extending_new_lines_and_preserve_historical_charges(self):
        fields = default_fields('invoice')
        fields['invoice']['rows'] = [{'line_id':str(uuid4()), 'description':'Manual line',
                                      'quantity':'3', 'unit_price':'2229.285'}]
        invoice = self.save(fields, 'invoice')
        self.assertEqual(invoice['fields']['invoice']['rows'][0]['unit_price'], '2229.29')
        self.assertEqual(invoices.amounts(invoice['fields'])['lines'], [Decimal('6687.87')])
        snapshot = self.store.capture(self.ws)
        stored = snapshot['documents'][0]
        stored['fields']['invoice']['rows'][0]['unit_price'] = '2229.285'
        workspace = self.projects.add(snapshot['project_id'])
        self.store.restore(workspace, snapshot)
        receipt = self.store.issue(workspace, stored['id'], stored['version'], str(uuid4()))
        self.assertEqual(invoices.amounts(receipt['document']['fields'])['lines'], [Decimal('6687.86')])
        pdf = ' '.join(PdfReader(BytesIO(receipt['pdf'])).pages[0].extract_text().split())
        self.assertIn('2,229.29', pdf)
        self.assertIn('6,687.86', pdf)
        work = self.work_order(unit_price='2229.285')
        linked = invoices.defaults(self.store, self.ws, work['id'], work['version'])
        self.assertEqual(linked['invoice']['rows'][1]['unit_price'], '2229.29')

    def test_historical_partial_manual_charge_preserves_recorded_balance(self):
        historical = self.invoice_for_payment()
        snapshot = self.store.capture(self.ws)
        historical['fields']['invoice']['rows'][0].update(completed_percent='100', previous_percent='0', claimed_percent='25')
        snapshot['documents'] = [historical]
        workspace = self.projects.add(snapshot['project_id'])
        self.store.restore(workspace, snapshot)
        fields = historical['fields']
        fields['invoice']['payments'] = [{'id': str(uuid4()), 'amount':'27.50', 'date':'2026-11-26', 'reference':''}]
        doc = self.store.save(workspace, {**{key:historical[key] for key in ('id','kind','version','status')}, 'fields':fields})
        self.assertEqual(doc['status'], 'Paid')
        self.assertEqual(invoices.amounts(doc['fields'])['grand_total'], Decimal('27.50'))

    def test_extra_only_invoice_from_another_session_does_not_reserve_work(self):
        work = self.work_order()
        other = self.projects.add(self.projects.project_id(self.ws))
        self.store.restore(other, self.store.capture(self.ws))
        fields = invoices.defaults(self.store, self.ws, work['id'], work['version'])
        extra_only = deepcopy(fields)
        extra_only['invoice']['rows'] = [{'line_id':str(uuid4()), 'description':'Delivery', 'quantity':'1',
            'unit_price':'55', 'claimed_percent':'100', 'completed_percent':'100', 'previous_percent':'0'}]
        extra = self.save(extra_only, 'invoice')
        self.store.issue(self.ws, extra['id'], extra['version'], str(uuid4()))
        tracked = self.store.save(other, {'id':str(uuid4()), 'version':0, 'kind':'invoice',
                                          'status':'Draft', 'fields':fields})
        self.assertTrue(self.store.issue(other, tracked['id'], tracked['version'], str(uuid4()))['pdf'])

    def test_standalone_number_approval_and_frozen_pdf(self):
        fields=default_fields('invoice')
        fields['invoice']['rows']=[{'line_id':str(uuid4()),'description':'Service','quantity':'2','unit_price':'100',
            'claimed_percent':'100','previous_percent':'0','completed_percent':'100'}]
        doc=self.save(fields,'invoice')
        with self.assertRaises(ValidationError):
            self.store.status(self.ws,doc['id'],doc['version'],'Approved')
        for key,(day,status) in invoices.STEPS.items():
            fields=deepcopy(doc['fields'])
            fields.setdefault('signatures',{})[key]=INK
            fields['order'].update({key:'Operator',day:'2026-11-26'})
            action={'key':key,'date':'2026-11-26','name':'Operator','signature':INK}
            doc=self.save(fields,'invoice',doc,signature_actions=[action])
            self.assertEqual(doc['status'],status)
            for target in (status,'Canceled','Paid'):
                for field in ('price','recipient','PO'):
                    with self.subTest(stage=status,target=target,field=field):
                        changed=deepcopy(doc['fields'])
                        if field=='price':
                            changed['invoice']['rows'][0]['unit_price']='999'
                        elif field=='PO':
                            changed['order']['client_po_no']='other PO'
                        else:
                            changed['details']['client']='another customer'
                        with self.assertRaisesRegex(ValidationError,'only be edited in Draft'):
                            self.save(changed,'invoice',doc,status=target)
            note_fields=deepcopy(doc['fields'])
            note_fields['notes']=[{'id':str(uuid4()),'title':'Note','body':'<p>Checked</p>','author':'Operator','updated_at':''}]
            doc=self.save(note_fields,'invoice',doc)
        doc=self.store.status(self.ws,doc['id'],doc['version'],'Paid')
        paid=doc['paid_at']
        self.assertEqual(paid,doc['updated_at'])
        self.assertEqual(self.store.invoice_settled_at(self.projects.project_id(self.ws), doc),paid)
        doc=self.save(doc['fields'],'invoice',doc)
        self.assertEqual(doc['paid_at'],paid)
        with self.assertRaises(ValidationError):
            self.store.status(self.ws,doc['id'],doc['version'],'Void')
        receipt=self.store.issue(self.ws,doc['id'],doc['version'],str(uuid4()))
        contents=' '.join(p.extract_text() for p in PdfReader(BytesIO(receipt['pdf'])).pages)
        for value in ('INV-01','Service','220.00','00123456'):
            self.assertIn(value,contents)
        self.assertEqual(self.store.read_pdf(self.ws,receipt['id'])[1],receipt['pdf'])
        with self.assertRaises(AccessError):
            self.api.execute('save',{'workspace_id':self.ws,'id':doc['id'],'kind':'invoice'},account_type=ESTIMATOR)
        self.assertEqual(self.api.execute('defaults',{'workspace_id':self.ws,'kind':'invoice'},account_type=COORDINATOR)['fields']['title'],'Invoice')

    def test_parallel_claim_saves_and_stale_session_cannot_issue_the_same_work_twice(self):
        work=self.work_order()
        older=self.projects.add(self.projects.project_id(self.ws))
        self.store.restore(older,self.store.capture(self.ws))
        draft=invoices.defaults(self.store,self.ws,work['id'],work['version'])
        def attempt(_):
            try:
                return self.save(draft,'invoice')
            except CommercialConflict:
                return None
        with ThreadPoolExecutor(max_workers=2) as pool:
            results=list(pool.map(attempt,range(2)))
        a,=[doc for doc in results if doc]
        self.store.issue(self.ws,a['id'],a['version'],str(uuid4()))
        stale=self.store.save(older,{'id':str(uuid4()),'version':0,'kind':'invoice','status':'Draft','fields':draft})
        with self.assertRaisesRegex(CommercialConflict,'Another project session'):
            self.store.issue(older,stale['id'],stale['version'],str(uuid4()))
        _,issued=self.store.document_context(self.ws,a['id'])
        self.store.status(self.ws,a['id'],issued['version'],'Void')
        self.assertTrue(self.store.issue(older,stale['id'],stale['version'],str(uuid4()))['pdf'])

    def test_withdraw_latest_signature_only_and_preserve_the_approved_invoice_contents(self):
        doc=self.save(default_fields('invoice'),'invoice')
        for key,(day,status) in invoices.STEPS.items():
            fields=deepcopy(doc['fields'])
            fields.setdefault('signatures',{})[key]=INK
            fields['order'].update({key:'Operator',day:'2026-11-26'})
            action={'key':key,'date':'2026-11-26','name':'Operator','signature':INK}
            doc=self.save(fields,'invoice',doc,signature_actions=[action])
        def clear(document, key, fields=None):
            return self.save(fields or document['fields'],'invoice',document,signature_actions=[{'key':key,'clear':True}])
        with self.assertRaises(ValidationError):
            clear(doc,'requested_by')
        forged=deepcopy(doc['fields'])
        forged['order']['requested_by']='Another signer'
        with self.assertRaises(ValidationError):
            clear(doc,'sent_by',forged)
        with self.assertRaises(AccessError):
            self.api.execute('save',{'workspace_id':self.ws,'id':doc['id'],'version':doc['version'],'kind':'invoice',
                'status':doc['status'],'fields':doc['fields'],'signature_actions':[{'key':'approved_by','clear':True}]},account_type=ESTIMATOR)
        for status in ('Paid','Void','Canceled'):
            other=self.projects.add(self.projects.project_id(self.ws))
            self.store.restore(other,self.store.capture(self.ws))
            terminal=self.store.status(other,doc['id'],doc['version'],status)
            stamp = 'paid_at' if status == 'Paid' else 'released_at'
            self.assertEqual(terminal[stamp],terminal['updated_at'])
            with self.assertRaises(ValidationError):
                self.store.save(other,{'id':doc['id'],'version':terminal['version'],'kind':'invoice','status':status,
                    'fields':terminal['fields'],'signature_actions':[{'key':'sent_by','clear':True}]})
        doc=clear(doc,'sent_by')
        self.assertEqual(doc['status'],'Approved')
        self.assertEqual(doc['fields']['signatures'],{'requested_by':INK,'approved_by':INK})
        self.assertEqual(doc['fields']['order']['sent_by'],'')
        self.assertEqual(doc['fields']['order']['sent_date'],'')
        with self.assertRaises(ValidationError):
            self.store.status(self.ws,doc['id'],doc['version'],'Paid')
        pending=clear(doc,'approved_by')
        self.assertEqual(pending['status'],'Awaiting Approval')
        self.assertEqual(pending['fields']['signatures'],{'requested_by':INK})
        with self.assertRaises(CommercialConflict):
            clear(doc,'approved_by')
        draft=clear(pending,'requested_by')
        self.assertEqual(draft['status'],'Draft')
        self.assertNotIn('signatures',draft['fields'])
        self.assertEqual(draft['fields']['invoice'],doc['fields']['invoice'])
        for key in ('approved_by','approval_date','requested_by','requested_date'):
            self.assertEqual(draft['fields']['order'][key],'')
        self.assertEqual(self.store.document_context(self.ws,doc['id'])[1],draft)

    def test_later_bill_data_survives_signing_an_older_invoice(self):
        work=self.work_order()
        draft=invoices.defaults(self.store,self.ws,work['id'],work['version'])
        draft['invoice'].update(name='First',email='first@example.test')
        draft['invoice']['rows'][0]['claimed_percent']='10'
        first=self.save(draft,'invoice')
        _, work=self.store.document_context(self.ws,work['id'])
        newer=invoices.defaults(self.store,self.ws,work['id'],work['version'])
        newer['invoice'].update(name='Later',email='latest@example.test')
        newer['invoice']['rows'][0]['description']='Updated item'
        self.save(newer,'invoice')
        fields=deepcopy(first['fields'])
        fields['signatures']={'requested_by':INK}
        fields['order'].update(requested_by='Operator',requested_date='2026-11-26')
        self.save(fields,'invoice',first,signature_actions=[{'key':'requested_by','signature':INK,'name':'Operator','date':'2026-11-26'}])
        _, current=self.store.document_context(self.ws,work['id'])
        self.assertEqual(current['fields']['billing']['name'],'Later')
        self.assertEqual(current['fields']['claim_items'][0]['description'],'Updated item')

    def test_create_from_unfiled_work_order_keeps_both_documents_in_its_register(self):
        work=self.work_order()
        work=self.store.save(self.ws,{**{k:work[k] for k in ('id','version','kind','fields','status')}},unfiled_context={})
        source_card=self.store.unfiled.cards(None)[0]
        source={'file_id':source_card['source_file'],'revision':source_card['source_revision']}
        fields=self.store.unfiled.perform('invoice-defaults',source,{'work_order_id':work['id'],
            'work_order_version':work['version']},self.api.execute)['result']['fields']
        identity=str(uuid4())
        self.store.unfiled.perform('save',source,{'context_id':work['id'],'id':identity,'version':0,
            'status':'Draft','kind':'invoice','fields':fields},self.api.execute)
        self.assertEqual({card['id'] for card in self.store.unfiled.cards(None)},{identity,work['id']})

    def test_unfiled_register_keeps_settlement_timestamp_and_approval_after_save(self):
        for state in ('Paid','Canceled','Void'):
            with self.subTest(state=state):
                doc=self.store.save(self.ws,{'id':str(uuid4()),'kind':'invoice','status':'Draft','version':0,
                    'fields':default_fields('invoice')},unfiled_context={})
                ident=doc['id']
                card=next(item for item in self.store.unfiled.cards(None) if item['id']==ident)
                source={'file_id':card['source_file'],'revision':card['source_revision']}
                def action(method, **arguments):
                    response=self.store.unfiled.perform(method,source,{'id':ident,**arguments},self.api.execute)
                    source['revision']=response['revision']
                    return self.store.unfiled.perform('open',source,{'id':ident},self.api.execute)['document']
                for key,(day,next_status) in invoices.STEPS.items():
                    if key=='sent_by' and state!='Paid':
                        break
                    fields=doc['fields']
                    fields.setdefault('signatures',{})[key]=INK
                    fields['order'].update({key:'Signer',day:'2026-01-01'})
                    doc=action('save',kind='invoice',version=doc['version'],status=doc['status'],fields=fields,
                        signature_actions=[{'key':key,'name':'Signer','date':'2026-01-01','signature':INK}])
                doc=action('save',kind='invoice',version=doc['version'],status=state,fields=doc['fields'])
                key='paid_at' if state=='Paid' else 'released_at'
                stamp=doc[key]
                doc=action('save',kind='invoice',version=doc['version'],status=state,fields=doc['fields'])
                self.assertEqual(doc[key],stamp)
                card=next(item for item in self.store.unfiled.cards(None) if item['id']==ident)
                self.assertEqual(card[key],stamp)
                self.assertEqual(card['fields']['order']['approval_date'],'2026-01-01')
                with self.assertRaisesRegex(ValidationError,'Save this project before downloading'):
                    self.store.unfiled.perform('issue',source,{'id':ident,'version':doc['version']},self.api.execute)
