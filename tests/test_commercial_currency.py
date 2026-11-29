from decimal import Decimal
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from uuid import uuid4

from pypdf import PdfReader

from estimator import invoices
from estimator.commercial_documents import CommercialDocuments, commercial_cards, default_fields, totals
from estimator.commercial_pdf import render_commercial_pdf
from estimator.company_settings import DEFAULTS
from estimator.currency import use_currency
from estimator.dashboard_data import DashboardData, _evaluate
from estimator.invoice_pdf import PAYMENT_CLAIM, render_invoice_pdf
from estimator.statements import company_statements
from estimator.statement_pdf import render_statements_pdf
from tests.commercial_ready_fixtures import complete_quote, complete_work_order
from tests.test_commercial_documents import Projects
from tests.test_statements import invoice, register


def pdf_text(data):
    return ' '.join(' '.join(page.extract_text().split()) for page in PdfReader(BytesIO(data)).pages)


class CommercialCurrencyTests(TestCase):
    def test_existing_aud_quote_uses_nzbn_under_nzd_settings_without_repricing_or_editing_terms(self):
        with use_currency('AUD'):
            fields = complete_quote(default_fields('quote'))
        fields['lines'] = [{'description': 'Labour', 'quantity': '1', 'unit_price': '100'}]
        fields['terms'] += '<p>Contact ABN Partners.</p>'
        original_terms = fields['terms']
        quote = {'kind': 'quote', 'status': 'Draft', 'fields': fields}
        with use_currency('NZD'):
            text = pdf_text(render_commercial_pdf(quote, 'QU-01', company=DEFAULTS))
        self.assertIn('NZBN: ' + DEFAULTS['abn'], text)
        self.assertIn('(NZBN ' + DEFAULTS['abn'] + ')', text)
        self.assertIn('valid NZBN', text)
        self.assertIn('Contact ABN Partners.', text)
        self.assertIn('GST (10%) $10.00', text)
        self.assertNotIn('ABN:', text)
        self.assertEqual(fields['terms'], original_terms)

    def test_linked_documents_retain_issued_currency_across_setting_changes(self):
        with TemporaryDirectory() as directory:
            projects = Projects(Path(directory))
            workspace = projects.add()
            service = CommercialDocuments(projects)
            with use_currency('NZD'):
                fields = complete_quote(default_fields('quote'))
                fields['lines'] = [{'description': 'Labour', 'quantity':'1', 'unit_price':'100'}]
                quote = service.save(workspace, {'kind':'quote', 'fields':fields, 'status':'Draft'})
            with use_currency('AUD'):
                receipt = service.issue(workspace, quote['id'], quote['version'], str(uuid4()))
                quote = receipt['document']
                quote_text = pdf_text(receipt['pdf'])
                self.assertNotIn('Currency', quote_text)
                self.assertNotRegex(quote_text, r'\bABN\b')
                self.assertIn('NZBN:', quote_text)
                self.assertIn('valid NZBN', quote_text)
                self.assertIn('GST (15%) NZ$15.00', quote_text)
                work_fields = complete_work_order(default_fields('work_order'))
                work_fields['details']['project_no'] = 'PN-01'
                work_fields['order'].update(quote_id=quote['id'], quote_reference=quote['last_number'])
                work_fields['work_tracking'] = service.view(workspace, include_quote_totals=True)['quote_rows'][quote['id']][quote['last_number']]
                work_fields['work_tracking']['rows'][0]['completed_percent'] = '100'
                work = service.save(workspace, {'kind':'work_order', 'fields':work_fields, 'status':'Draft'})
                self.assertEqual((work['fields']['currency'], work['fields']['order']['estimated_cost']), ('NZD', '115.00'))
                work_text = pdf_text(render_commercial_pdf(work, work['reference'], company=DEFAULTS))
                self.assertIn('Estimated cost (including GST) NZ$115.00', work_text)
                self.assertNotIn('Currency', work_text)
                self.assertIn('NZBN:', work_text)
                purchase = service.purchase_order_defaults(workspace, work['id'], work['version'])
                self.assertEqual(purchase['currency'], 'NZD')
                purchase['lines'] = [{'description':'Supply', 'quantity':'2', 'unit_price':'50'}]
                purchase_doc = {'kind':'purchase_order', 'status':'Draft', 'fields':purchase}
                purchase_text = pdf_text(render_commercial_pdf(purchase_doc, 'PO-01', company=DEFAULTS))
                self.assertIn('GST (15%) NZ$15.00', purchase_text)
                self.assertNotIn('Currency', purchase_text)
                self.assertIn('NZBN:', purchase_text)
                claim = invoices.defaults(service, workspace, work['id'], work['version'])
                doc = service.save(workspace, {'kind':'invoice', 'fields':claim, 'status':'Draft'})
                self.assertEqual(invoices.amounts(doc['fields'])['grand_total'], Decimal('115.00'))
                index = commercial_cards(service.capture(workspace))
                self.assertEqual({c['fields']['currency'] for c in index}, {'NZD'})
                self.assertEqual({c['grand_total'] for c in index}, {'115.00'})
                text = pdf_text(render_invoice_pdf(doc, company=DEFAULTS, bank={}))
                for caption in ('15%', 'Total GST 15%', 'TOTAL NZD', '115.00', 'NZBN'):
                    self.assertIn(caption, text)
                self.assertNotIn(PAYMENT_CLAIM, text)
            with use_currency('NZD'):
                self.assertEqual(totals({'lines':fields['lines']})['grand_total'], '110.00')
                doc['fields']['currency'] = 'AUD'
                text = pdf_text(render_invoice_pdf(doc, company=DEFAULTS, bank={}))
                self.assertIn('TOTAL AUD', text)
                self.assertIn('PAYMENT OPTIONS', text)
                self.assertNotIn(PAYMENT_CLAIM, text)

    def test_statements_and_dashboard_measures_never_combine_denominations(self):
        aud = invoice('INV-1', amount='110.00')
        nzd = invoice('INV-2', amount='115.00')
        nzd['fields']['currency'] = 'NZD'
        source = register([aud, nzd])
        rows, _, _ = DashboardData._commercial('invoices', source)
        for code, expected, name in [('AUD','110.00','Australian Dollar'), ('NZD','115.00','New Zealand Dollar')]:
            with self.subTest(code=code), use_currency(code):
                entries = company_statements(source, {'accounts':[], 'contacts':[]}, mode='outstanding',
                    start='2026-11-01', end='2026-11-30', timezone='Australia/Sydney', settled_at=lambda *_: None)
                self.assertEqual([(s['currency'],s['balance']) for s in entries], [(code,expected)])
                entries[0]['abn'] = '1234567890123'
                text = pdf_text(render_statements_pdf(entries, company=DEFAULTS, bank={}, statement_type='outstanding',
                    start_date='2026-11-01', end_date='2026-11-30'))
                registration = 'NZBN' if code == 'NZD' else 'ABN'
                self.assertIn(registration + ': 1234567890123', text)
                self.assertIn(registration + ' ' + DEFAULTS['abn'], text)
                for phrase in (f'Balance due in {code}, {name}', f'Balance {code}', f'Total {code} Due'):
                    self.assertIn(phrase, text)
                config = {'source':'invoices', 'measure':'sum'}
                result = _evaluate(rows, 'aggregate', config, 'user', [])
                self.assertEqual((result['unit'], Decimal(str(result['value'])), result['count']), (code, Decimal(expected), 1))
                result = _evaluate(rows, 'aggregate', {**config, 'measure':'count'}, 'user', [])
                self.assertEqual(result['value'], 2)
