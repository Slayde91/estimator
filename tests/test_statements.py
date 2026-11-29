"""Balances, cutoff dates and recipient identity for customer statements."""
import unittest

from estimator.catalog import ValidationError
from estimator.statements import company_statements, period


def invoice(ref='INV-1', amount='110.00', day='2026-11-01', status='Approved', due='2026-11-30', **edits):
    return {'kind':'invoice', 'id':ref, 'project_id':'project', 'reference':ref, 'last_number':ref,
            'version':1, 'created_at':day+'T00:00:00Z', 'updated_at':'2026-12-03T12:00:00Z',
            'status':status, 'grand_total':amount, 'fields':{'details':{'client':'Builder','date':day},
            'order':{'approval_date':'2026-10-01'}}, 'statement':{'due_date':due,'billing_address':'Depot',
            'email':'accounts@example.test'}, **edits}


def register(cards):
    return {'documents':cards,'unavailable_sources':[],'error_count':0,'scan_pending':False}


class StatementTests(unittest.TestCase):
    def statements(self, cards, mode='activity', start='2026-11-01', end='2026-11-30', accounts=()):
        directory = {'accounts':accounts, 'contacts':[], 'identity_aliases':{'accounts':{'old':'active'}}}
        return company_statements(register(cards),directory,mode=mode,start=start,end=end,
                                  timezone='Australia/Sydney',settled_at=lambda project, doc: None)

    def test_opening_payment_local_midnight_and_overdue_boundary(self):
        paid = invoice('INV-1','110','2026-10-20','Paid',paid_at='2026-10-31T15:00:00Z')
        unpaid = invoice('INV-2','55','2026-11-26','Sent',due='2026-11-29')
        due_today = invoice('INV-3','12.55',due='2026-11-30')
        draft = invoice('INV-4','1000',status='Overdue',workflow_status='Awaiting Approval')
        unissued = invoice('INV-5','1100',status='Overdue',workflow_status='Draft')
        unpaid.update(status='Overdue',workflow_status='Sent')
        cards = [paid,unpaid,due_today,draft,unissued]
        entry, = self.statements(cards)
        self.assertEqual((entry['balance'],entry['opening_balance'],entry['overdue']),('67.55','110.00','55.00'))
        self.assertEqual([(r['activity'],r['date'],r['balance']) for r in entry['rows']],
                         [('Invoice','2026-11-01','122.55'),('Payment','2026-11-01','12.55'),
                          ('Invoice','2026-11-26','67.55')])
        outstanding, = self.statements(cards,'outstanding',end='2026-10-31')
        self.assertEqual([(r['reference'],r['balance']) for r in outstanding['rows']],[('INV-1','110.00')])

    def test_credit_only_after_actual_cancellation_and_undated_legacy_payment(self):
        credit = invoice('INV-5',status='Void',released_at='2026-11-06T01:00:00Z')
        before, = self.statements([credit],'outstanding',end='2026-11-05')
        self.assertEqual(before['balance'],'110.00')
        after, = self.statements([credit])
        self.assertEqual([(r['activity'],r['invoice_amount']) for r in after['rows']],
                         [('Invoice','110.00'),('Void','-110.00')])
        self.assertEqual(self.statements([credit],'outstanding'),[])
        legacy = invoice(status='Paid')
        early, = self.statements([legacy])
        self.assertIn('cannot be confirmed',early['notice'])
        late, = self.statements([legacy],end='2026-12-31')
        self.assertEqual((late['rows'][1]['date'],late['rows'][1]['payments'],late['balance']),('','110.00','0.00'))

    def test_duplicates_aliases_and_directory_contact(self):
        accounts = [{'id':'active','company':'Builder','billing_address':'Registered address'},
                    {'id':'other','company':'Other','billing_address':''}]
        old = invoice(amount='8.88',version=1)
        updated = invoice(amount='22.20',version=2)
        updated['fields']['details']['account_id'] = 'old'
        legacy = invoice('INV-2',amount='15.25')
        builder, other = self.statements([old,updated,legacy],accounts=accounts)
        self.assertEqual((builder['id'],builder['address'],builder['balance']),('active','Registered address','37.45'))
        self.assertEqual(len(builder['rows']),2)
        self.assertEqual(other['balance'],'0.00')

    def test_recorded_payments_use_receipt_dates_and_references_including_opening_balance(self):
        card = invoice(status='Paid', day='2026-11-02', due='2026-11-20', paid_at='2026-12-03T04:00:00Z')
        card['statement']['payments'] = [
            {'date':'2026-10-30', 'amount':'12.50', 'reference':'Deposit'},
            {'date':'2026-11-20', 'amount':'37.50', 'reference':'Transfer 1'},
            {'date':'2026-12-01', 'amount':'60.00', 'reference':'Transfer 2'}]
        november, = self.statements([card])
        self.assertEqual((november['opening_balance'], november['balance'], november['overdue']),
                         ('-12.50', '60.00', '60.00'))
        self.assertEqual([(r['activity'], r['project_reference'], r['balance']) for r in november['rows']],
                         [('Invoice', '', '97.50'), ('Payment', 'Transfer 1', '60.00')])
        october, = self.statements([card], 'outstanding', end='2026-10-31')
        self.assertEqual((october['balance'], october['rows'][0]['activity']), ('-12.50', 'Payment'))
        outstanding, = self.statements([card], 'outstanding')
        row, = outstanding['rows']
        self.assertEqual((row['invoice_amount'], row['payments'], row['balance']), ('110.00', '50.00', '60.00'))
        self.assertEqual(self.statements([card], 'outstanding', end='2026-12-01'), [])
        december, = self.statements([card], start='2026-12-01', end='2026-12-31')
        self.assertEqual([(r['date'], r['payments'], r['balance']) for r in december['rows']],
                         [('2026-12-01', '60.00', '0.00')])

    def test_retention_overdue_changes_on_effective_day_and_cancellation_credits_only_the_balance(self):
        card = invoice(status='Retention', due='2027-11-05')
        card['statement'].update(retention_at='2026-11-20T18:00:00Z', retention_original_due_date='2026-11-05',
                                  payments=[{'date':'2026-11-10', 'amount':'25.00', 'reference':'EFT'}])
        before, = self.statements([card], 'outstanding', end='2026-11-20')
        after, = self.statements([card], 'outstanding', end='2026-11-21')
        self.assertEqual((before['rows'][0]['due_date'], before['overdue']), ('2026-11-05', '85.00'))
        self.assertEqual((after['rows'][0]['due_date'], after['overdue']), ('2027-11-05', '0.00'))
        canceled, = self.statements([{**card, 'status':'Canceled', 'released_at':'2026-11-26T00:00:00Z'}])
        self.assertEqual((canceled['rows'][-1]['invoice_amount'], canceled['balance']), ('-85.00', '0.00'))
        draft = {**card, 'status':'Draft'}
        draft_view, = self.statements([draft], 'outstanding')
        self.assertEqual(draft_view['balance'], '85.00')

    def test_period(self):
        with self.assertRaises(ValidationError):
            period({'statement_type':'activity','start_date':'2026-12-02','end_date':'2026-12-01'})
        self.assertEqual(period({'statement_type':'outstanding','end_date':'2028-02-29'}),
                         ('outstanding','2028-02-29','2028-02-29'))
