"""Invoice publication and private, organization-wide payment instructions."""
from io import BytesIO
from pathlib import Path
import tempfile
import unittest

from pypdf import PdfReader

from estimator.catalog import ValidationError
from estimator.company_settings import DEFAULTS
from estimator.document_theme import document_theme
from estimator.invoice_pdf import PAYMENT_CLAIM, render_invoice_pdf
from estimator.storage import Store


def painted_text(page):
    """Read the actual PDF painting instructions, including nested graphics state."""
    fonts = page['/Resources']['/Font'].get_object()
    runs = []
    state = []
    font, rgb = None, (0, 0, 0)
    for args, command in page.get_contents().operations:
        if command == b'q':
            state.append((font, rgb))
        elif command == b'Q':
            font, rgb = state.pop()
        elif command == b'Tf':
            font = fonts[args[0]]['/BaseFont']
        elif command == b'rg':
            rgb = tuple(round(float(component) * 255) for component in args)
        elif command == b'g':
            rgb = (round(float(args[0]) * 255),) * 3
        elif command in (b'Tj', b'TJ') and args[0]:
            runs.append((str(args[0]), 'bold' if 'Bold' in font else 'regular', rgb))
    return runs


class InvoicePDFTests(unittest.TestCase):
    def test_template_repeats_payment_instructions_and_uses_incremental_claim_totals(self):
        line = {'description': 'Steel protection', 'quantity': '10', 'unit_price': '14.35',
                'completed_percent': '60', 'previous_percent': '25', 'claimed_percent': '35'}
        count = 62
        invoice = {'reference': 'INV-SAMPLE', 'fields': {
            'details': {'date': '2026-11-26', 'client': 'Client Example', 'project_no': 'PN-TEST',
                        'site_address': 'Site Example'},
            'invoice': {'billing_address': 'Billing Example', 'name': 'Accounts Team', 'abn_acn': 'ABN sample',
                        'email': 'client@example.test', 'phone': 'Sample phone', 'due_date': '2026-12-26',
                        'rows': [{**line, 'line_id': f'{i:064x}', 'description': f'Service {i:03}.'} for i in range(count)]},
            'order': {'client_po_no': 'PO-SAMPLE'}}}
        company = {**DEFAULTS, 'name': 'Issuer Example', 'business_address': 'Business Example',
                   'postal_address': 'Postal Example', 'abn': 'Issuer ABN'}
        bank = {'bsb': '000-000', 'account_number': '00000000'}
        with document_theme('forest', custom_pdf_palette=True):
            themed = PdfReader(BytesIO(render_invoice_pdf(invoice, company=company, bank=bank))).pages[0]
        accents = {text: rgb for text, _, rgb in painted_text(themed)}
        self.assertEqual(accents['TAX INVOICE'], (22, 101, 52))
        self.assertEqual(accents['PAYMENT OPTIONS'], (22, 101, 52))
        pages = PdfReader(BytesIO(render_invoice_pdf(invoice, company=company, bank=bank))).pages
        self.assertGreater(len(pages), 1)
        text = [' '.join(page.extract_text().split()) for page in pages]
        self.assertIn('Issuer ABN', text[0])
        self.assertIn('Business Example', text[0])
        self.assertIn('26/11/2026', text[0])
        self.assertLess(text[0].index('Purchase Order: PO-SAMPLE'), text[0].index('Service 000.'))
        paint = []
        for page, content in zip(pages, text):
            for expected in ('PAYMENT OPTIONS', 'CASH / CHEQUE', 'Postal Example', PAYMENT_CLAIM,
                             'BSB: 000-000 Account No: 00000000 Reference: INV-SAMPLE Issuer Example'):
                self.assertIn(expected, content)
            paint.extend(painted_text(page))
        summary_index = next(i for i, run in enumerate(paint) if run[0] == 'Subtotal')
        for _, weight, rgb in paint[:summary_index]:
            self.assertEqual(rgb, (189, 0, 24) if weight == 'bold' else (0, 0, 0))
        black = (0, 0, 0)
        self.assertEqual(paint[summary_index:], [
            ('Subtotal', 'regular', black), ('3,113.64', 'regular', black),
            ('Total GST 10%', 'regular', black), ('311.36', 'regular', black),
            ('TOTAL AUD', 'bold', black), ('3,425.00', 'bold', black),
            ('Amount due', 'bold', black), ('3,425.00', 'regular', black),
            ('Due Date', 'bold', black), ('26/12/2026', 'regular', black)])
        joined = ' '.join(text)
        self.assertNotIn('creditorwatch', joined.lower())
        self.assertEqual(joined.count('35% claimed'), count)
        self.assertEqual(joined.count('50.22'), count)
        self.assertIn('3,113.64', text[-1])
        self.assertIn('311.36', text[-1])
        self.assertIn('3,425.00', text[-1])
        self.assertIn('Due Date 26/12/2026', text[0])
        self.assertIn('Due Date 26/12/2026', text[-1])
        self.assertEqual(joined.count('Due Date'), 2)
        for page in (pages[0], pages[-1]):
            due_fonts = []
            def capture_due_font(value, _cm, _tm, font, _size):
                if value.strip() in ('Due Date', '26/12/2026'):
                    due_fonts.append(font['/BaseFont'])
            page.extract_text(visitor_text=capture_due_font)
            self.assertEqual(len(due_fonts), 2)
            self.assertIn('Bold', due_fonts[0])
            self.assertNotIn('Bold', due_fonts[1])

    def test_receipts_print_once_and_reduce_the_invoice_balance_across_pages(self):
        line = {'description':'Testing', 'quantity':'1', 'unit_price':'100', 'previous_percent':'0', 'claimed_percent':'100'}
        billing = {'billing_address':'', 'name':'', 'abn_acn':'', 'email':'', 'phone':'', 'due_date':'2026-12-31',
                   'rows':[line]}
        invoice = {'reference':'INV-RECEIPTS', 'status':'Sent', 'fields':{'invoice':billing,
                   'details':{'date':'2026-10-27', 'client':'Customer', 'project_no':'', 'site_address':''},
                   'order':{'client_po_no':''}}}
        billing['payments'] = [{'date':'2026-11-08', 'amount':'1.75', 'reference':'Second'}] + [
            {'date':'2026-11-01', 'amount':'1.00', 'reference':''} for _ in range(40)]
        pages = PdfReader(BytesIO(render_invoice_pdf(invoice, company=DEFAULTS, bank={}))).pages
        self.assertGreater(len(pages), 1)
        texts = [' '.join(p.extract_text().split()) for p in pages]
        combined = ' '.join(texts)
        self.assertIn('TOTAL AUD 110.00', combined)
        self.assertEqual(combined.count('Less: Payment (01/11/2026) 1.00'), 40)
        self.assertIn('Less: Payment (08/11/2026) 1.75 Amount due 68.25 Due Date 31/12/2026', texts[-1])
        self.assertTrue(all('PAYMENT OPTIONS' in t for t in texts))

        billing['payments'] = billing['payments'][:1]
        for status in ('Void', 'Canceled'):
            with self.subTest(status=status):
                invoice['status'] = status
                released = PdfReader(BytesIO(render_invoice_pdf(invoice, company=DEFAULTS, bank={}))).pages[0]
                self.assertIn(f'Less: Payment (08/11/2026) 1.75 {status} 108.25 Amount due 0.00',
                              ' '.join(released.extract_text().split()))
        billing.pop('payments')
        invoice['status'] = 'Paid'
        legacy = PdfReader(BytesIO(render_invoice_pdf(invoice, company=DEFAULTS, bank={}))).pages[0]
        self.assertIn('Previously marked Paid 110.00 Amount due 0.00', ' '.join(legacy.extract_text().split()))

    def test_bank_settings_are_independent_of_company_details_and_preserve_leading_zeroes(self):
        with tempfile.TemporaryDirectory() as folder:
            database = Path(folder) / 'private.sqlite3'
            store = Store(database)
            self.assertEqual(store.invoice_bank_settings(), {'bsb': '', 'account_number': ''})
            saved = {'bsb': '000-000', 'account_number': '00012345'}
            self.assertEqual(store.save_invoice_bank_settings(saved), saved)
            company = store.company_settings()
            self.assertNotIn('bsb', company)
            self.assertNotIn('account_number', company)
            store.save_company_settings(company)
            for invalid in ({**saved, 'bsb': 'AA0-000'}, {**saved, 'account_number': 12345}):
                with self.assertRaises(ValidationError):
                    store.save_invoice_bank_settings(invalid)
            self.assertEqual(Store(database).invoice_bank_settings(), saved)
