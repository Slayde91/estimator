import base64
from io import BytesIO
import unittest

from PIL import Image
from pypdf import PdfReader

from estimator.document_theme import document_theme
from estimator.statement_pdf import render_statements_pdf


def issuer():
    logo = BytesIO()
    Image.new('RGB', (100, 30), '#99001a').save(logo, format='PNG')
    return {'name': 'Example Fire Services', 'abn': 'Sample ABN', 'business_address': '10 Example Street',
            'postal_address': 'PO Box 24', 'website': 'company.example.test', 'phone': 'Sample phone',
            'email': 'accounts@example.test', 'logo': 'data:image/png;base64,' + base64.b64encode(logo.getvalue()).decode()}


BANK = {'bsb': '000-000', 'account_number': '00012345'}


def recipient(name, rows):
    return {'company': name, 'address': 'Sample billing address', 'email': 'client@example.test',
            'opening_balance': '0.00', 'balance': str(110 * rows), 'overdue': '0', 'rows': [
                {'date': '2026-11-01', 'activity': 'Invoice', 'reference': f'INV-{i:04}', 'due_date': '2026-12-01',
                 'invoice_amount': '110.00', 'payments': '', 'balance': str(110 * i)}
                for i in range(1, rows + 1)]}


def print_statements(statements, kind):
    return render_statements_pdf(statements, company=issuer(), bank=BANK, statement_type=kind,
                                 start_date='2026-11-01', end_date='2026-11-30')


def text_colours(page):
    """Collect the PDF fill colours used to paint each text run."""
    result, saved = {}, []
    colour = (0, 0, 0)
    for args, operation in page.get_contents().operations:
        if operation == b'q':
            saved.append(colour)
        elif operation == b'Q':
            colour = saved.pop()
        elif operation == b'rg':
            colour = tuple(round(float(component) * 255) for component in args)
        elif operation == b'g':
            colour = (round(float(args[0]) * 255),) * 3
        elif operation == b'Tj':
            result.setdefault(str(args[0]), set()).add(colour)
    return result


class StatementPdfTests(unittest.TestCase):
    def test_headings_and_closing_balance_use_invoice_red(self):
        account = recipient('Sample Customer', 1)
        for kind, period, heading, total in (
            ('activity', 'Statement period', 'Account activity in AUD, Australian Dollar', 'CLOSING BALANCE'),
            ('outstanding', 'Statement date', 'Balance due in AUD, Australian Dollar', 'BALANCE DUE'),
        ):
            with self.subTest(kind=kind):
                page = PdfReader(BytesIO(print_statements([account], kind))).pages[0]
                colours = text_colours(page)
                for label in ('STATEMENT', period, 'ABN', heading, 'Date', 'Activity', 'Reference',
                              'Due Date', 'Invoice Amount', 'Payments', 'Balance AUD', total + ' 110.00',
                              'PAYMENT ADVICE', 'Customer', 'Overdue', 'Current', 'Total AUD Due'):
                    self.assertEqual(colours.get(label), {(189, 0, 24)}, label)
                for value in ('Sample Customer', 'Sample ABN', '30/11/2026', 'BSB: 000-000',
                              'Account: 00012345', 'Invoice INV-0001', '0.00', '110.00'):
                    self.assertEqual(colours.get(value), {(0, 0, 0)}, value)

    def test_explicit_palette_isolated_to_newly_rendered_statement(self):
        account = recipient('Sample', 1)
        for explicit, expected in ((True, (22, 101, 52)), (False, (189, 0, 24))):
            with document_theme('forest', custom_pdf_palette=explicit):
                page = PdfReader(BytesIO(print_statements([account], 'outstanding'))).pages[0]
            colours = text_colours(page)
            for label in ('STATEMENT', 'PAYMENT ADVICE', 'Total AUD Due'):
                self.assertEqual(colours[label], {expected})
            self.assertEqual(colours['Sample'], {(0, 0, 0)})

    def test_multiple_company_ledgers_and_repeated_advice_are_isolated(self):
        first, second = recipient('First Sample Client', 60), recipient('Second Sample Client', 1)
        second['notice'] = 'A payment date is unrecorded.'
        pdf = PdfReader(BytesIO(print_statements([first, second], 'outstanding')))
        self.assertGreater(len(pdf.pages), 2)
        pages = [' '.join(p.extract_text().split()) for p in pdf.pages]
        for i, page in enumerate(pages):
            self.assertIn('Balance due in AUD, Australian Dollar', pages[0])
            for phrase in ('Statement date 30/11/2026', 'Sample ABN', '10 Example Street', 'PO Box 24',
                           'PAYMENT ADVICE', 'BSB: 000-000', 'Account: 00012345',
                           'accounts@example.test', 'Overdue Current Total AUD Due', 'Balance AUD'):
                self.assertIn(phrase, page)
            self.assertIn(first['company'] if i < len(pages)-1 else second['company'], page)
            self.assertNotIn(second['company'] if i < len(pages)-1 else first['company'], page)
            self.assertEqual(second['notice'] in page, i == len(pages) - 1)
            self.assertNotIn('creditorwatch', page.lower())
            self.assertEqual(len(pdf.pages[i].images), 1)
        self.assertIn('INV-0060', pages[-2])
        self.assertIn('BALANCE DUE 6,600.00', pages[-2])
        self.assertIn('BALANCE DUE 110.00', pages[-1])

    def test_activity_shows_date_range_payments_and_credit_balance(self):
        account = recipient('Credit Sample', 0)
        account.update(opening_balance='25.00', balance='-5.00', rows=[
            {'date': '2026-11-02', 'activity': 'Payment', 'reference': 'INV-A', 'due_date': '',
             'invoice_amount': '', 'payments': '30.00', 'balance': '-5.00'}])
        page = PdfReader(BytesIO(print_statements([account], 'activity'))).pages[0]
        text = ' '.join(page.extract_text().split())
        for phrase in ('Statement period 01/11/2026 to 30/11/2026', 'Account activity in AUD',
                       'Opening balance 25.00', '02/11/2026 Payment INV-A 30.00 -5.00',
                       'CLOSING BALANCE -5.00', 'Overdue Current Total AUD Due 0.00 -5.00 -5.00'):
            self.assertIn(phrase, text)
