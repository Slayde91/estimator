"""Print a progress invoice with its payment instructions on every page."""
from decimal import Decimal
from html import escape
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (BaseDocTemplate, Frame, KeepInFrame, LongTable,
                               PageTemplate, Paragraph, Spacer, Table, TableStyle)

from .company_settings import DEFAULTS, company_logo
from .currency import GST_RATES, business_number_label, document_currency, uses_nz_business_details
from .date_display import display_date
from .document_theme import document_canvas, CLASSIFIRE_RED, brand_accent, themed_label
from .invoices import RELEASED, amounts, is_work_line, rounded_unit_price
from .pdf_fonts import FONT_BOLD, FONT_REGULAR, register_pdf_fonts


PAYMENT_CLAIM = (
    'This is a payment claim made under the Building and Construction Industry Security of Payment Act '
    '1999 (NSW); 2009 (ACT); 2004 (WA); 2002 (VIC); 2009 (TAS); 2009 (SA); 2004 (QLD).')
PAGE_W, PAGE_H = letter
LEFT, RIGHT = 40, 30
WIDTH = PAGE_W - LEFT - RIGHT
BODY = ParagraphStyle('Invoice Body', fontName=FONT_REGULAR, fontSize=9, leading=12)
BOLD = BODY.clone('Invoice Label', fontName=FONT_BOLD, textColor=CLASSIFIRE_RED)
SMALL = BODY.clone('Invoice Contact', fontSize=8, leading=10.5)
TITLE = BOLD.clone('Invoice Title', fontSize=13, leading=17)
RIGHT_BODY = BODY.clone('Invoice Amount', alignment=TA_RIGHT)
RIGHT_BOLD = BOLD.clone('Invoice Total', alignment=TA_RIGHT)
SUMMARY_BOLD = RIGHT_BODY.clone('Invoice Summary Bold', fontName=FONT_BOLD)


def _p(text, style=BODY):
    return Paragraph(escape(str(text or ''), quote=False).replace('\n', '<br/>'), themed_label(style))


def _stack(*values, style=BODY):
    return [_p(value, style) for value in values if value]


def _decimal(value, places=0):
    text = format(Decimal(value), ',f')
    whole, _, fraction = text.partition('.')
    fraction = fraction.rstrip('0').ljust(places, '0')
    return whole + ('.' + fraction if fraction else '')


def _table(data, widths, commands=(), **options):
    table = LongTable(data, colWidths=widths, hAlign='LEFT', splitInRow=1, **options)
    table.setStyle(TableStyle([
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 3),
        ('RIGHTPADDING', (0, 0), (-1, -1), 3),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
        *commands,
    ]))
    return table


def _heading(invoice, company):
    fields = invoice['fields']
    details, billing = fields['details'], fields['invoice']
    currency = document_currency(fields)
    recipient = [_p('TAX INVOICE', TITLE), Spacer(1, 13)]
    recipient.extend(_stack(details['client'], billing['billing_address'], billing['name'], billing['email'],
                            billing['phone'], (business_number_label('ABN/ACN', currency) + ' ' + billing['abn_acn']) if billing['abn_acn'] else ''))
    labels = []
    for label, value in [('Invoice Date', display_date(details['date'])), ('Invoice Number', invoice['reference']),
                         ('Reference', '\n'.join(filter(None, (details['project_no'], details['site_address']))))]:
        labels.extend((_p(label, BOLD), _p(value), Spacer(1, 5)))
    sender = _stack(company.get('name'), company.get('business_address'), company.get('phone'),
                    company.get('email'), company.get('website'))
    abn = [_p(business_number_label(currency=currency), BOLD), _p(company.get('abn'))]
    due = [_p('Due Date', BOLD), _p(display_date(billing['due_date']))]
    return _table([[recipient, labels, sender], ['', abn, due]], [WIDTH * .50, WIDTH * .23, WIDTH * .27], [
        ('SPAN', (0, 0), (0, 1)), ('BOTTOMPADDING', (1, 0), (2, 0), 0),
        ('TOPPADDING', (1, 1), (2, 1), 0),
    ])


def _payment_footer(company, bank, invoice_number):
    account = _stack('BSB: ' + (bank.get('bsb') or '—'), 'Account No: ' + (bank.get('account_number') or '—'),
                     'Reference: ' + invoice_number, company.get('name'), style=SMALL)
    cheque = _stack(company.get('name'), company.get('postal_address') or company.get('business_address'), style=SMALL)
    # Allow full postal addresses to wrap, while reserving space for the claim on every page.
    return Table([[_p('EFT', BOLD), account, [_p('CASH / CHEQUE', BOLD),
                  KeepInFrame(WIDTH * .38 - 10, 63, cheque, mode='shrink')]]],
                 colWidths=[WIDTH * .12, WIDTH * .50, WIDTH * .38], style=[
                     ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                     ('LEFTPADDING', (0, 0), (-1, -1), 0),
                     ('RIGHTPADDING', (0, 0), (-1, -1), 8),
                     ('TOPPADDING', (0, 0), (-1, -1), 0),
                     ('BOTTOMPADDING', (0, 0), (-1, -1), 0)])


def render_invoice_pdf(invoice, *, company, bank):
    register_pdf_fonts()
    if company is None:
        company = DEFAULTS
    output = BytesIO()
    doc = BaseDocTemplate(output, pagesize=letter, title='Tax Invoice ' + invoice['reference'],
                          author=company.get('name', ''), allowSplitting=True)
    footer = _payment_footer(company, bank, invoice['reference'])
    footer_height = footer.wrap(WIDTH, PAGE_H)[1]
    fields = invoice['fields']
    currency = document_currency(fields)
    claim = None if uses_nz_business_details(currency) else _p(PAYMENT_CLAIM, SMALL)
    footer_bottom = 38
    if claim is not None:
        footer_bottom += claim.wrap(WIDTH, PAGE_H)[1] + 10
    footer_top = footer_bottom + footer_height + 24
    content_bottom = footer_top + 15
    logo = company_logo(company) if company.get('logo') else None

    def decorate(page, document):
        page.saveState()
        page.setFillColor(brand_accent())
        if document.page == 1:
            if logo:
                page.drawImage(logo, LEFT, PAGE_H - 81, width=180, height=60,
                               preserveAspectRatio=True, anchor='w', mask='auto')
        else:
            page.setFont(FONT_BOLD, 10)
            page.drawString(LEFT, PAGE_H - 42, 'TAX INVOICE')
            page.drawRightString(PAGE_W - RIGHT, PAGE_H - 42, invoice['reference'])
        page.setStrokeColor(colors.HexColor('#777777'))
        page.setLineWidth(.6)
        page.setDash(3, 2)
        page.line(LEFT, footer_top, PAGE_W - RIGHT, footer_top)
        page.setFont(FONT_BOLD, 11)
        page.drawString(LEFT, footer_top - 15, 'PAYMENT OPTIONS')
        page.setFillColor(colors.black)
        footer.drawOn(page, LEFT, footer_bottom)
        if claim is not None:
            claim.drawOn(page, LEFT, 38)
        page.restoreState()

    def frame(top):
        return Frame(LEFT, content_bottom, WIDTH, top - content_bottom, leftPadding=0,
                     rightPadding=0, topPadding=0, bottomPadding=0)

    doc.addPageTemplates([
        PageTemplate('first', frames=[frame(PAGE_H - 98)], onPage=decorate, autoNextPageTemplate='continuation'),
        PageTemplate('continuation', frames=[frame(PAGE_H - 60)], onPage=decorate),
    ])
    totals = amounts(fields)
    rate = f"{GST_RATES[currency]:.0%}"
    lines = [[_p(label, BOLD if i == 0 else RIGHT_BOLD)
              for i, label in enumerate(('Description', 'Quantity', 'Unit Price', 'GST', 'Amount'))],
             [_p('Purchase Order: ' + fields['order']['client_po_no']), '', '', '', '']]
    for item, amount in zip(fields['invoice']['rows'], totals['lines']):
        description = [_p(item['description'])]
        if is_work_line(item.get('line_id', '')):
            description.append(_p(_decimal(item['claimed_percent']) + '% claimed', SMALL))
        lines.append([description,
                      _p(_decimal(item['quantity']), RIGHT_BODY), _p(_decimal(rounded_unit_price(item['unit_price']), 2), RIGHT_BODY),
                      _p(rate, RIGHT_BODY), _p(f'{amount:,.2f}', RIGHT_BODY)])
    schedule = _table(lines, [WIDTH * part for part in (.455, .105, .155, .085, .20)], [
        ('LINEBELOW', (0, 0), (-1, 0), 1, colors.black),
        ('SPAN', (0, 1), (-1, 1)), ('LINEBELOW', (0, 1), (-1, -1), .35, colors.HexColor('#b0b0b0')),
    ], repeatRows=1)
    def summary_row(label, value, style=RIGHT_BODY, value_style=None):
        return ['', _p(label, style), _p(value, value_style or style)]

    summary = [summary_row('Subtotal', f"{totals['subtotal']:,.2f}"),
               summary_row(f'Total GST {rate}', f"{totals['gst']:,.2f}"),
               summary_row(f'TOTAL {currency}', f"{totals['grand_total']:,.2f}", SUMMARY_BOLD)]
    payments = fields['invoice'].get('payments', [])
    for payment in sorted(payments, key=lambda item: item['date']):
        summary.append(summary_row(f"Less: Payment ({display_date(payment['date'])})",
                                   f"{Decimal(payment['amount']):,.2f}"))
    due = totals['amount_due']
    if invoice.get('status') == 'Paid' and not payments:
        # Legacy Paid invoices have no dated receipts.
        summary.append(summary_row('Less: Previously marked Paid', f"{totals['grand_total']:,.2f}"))
        due = Decimal('0.00')
    elif invoice.get('status') in RELEASED:
        summary.append(summary_row(invoice['status'], f'{due:,.2f}'))
        due = Decimal('0.00')
    summary.extend([summary_row('Amount due', f'{due:,.2f}', SUMMARY_BOLD, RIGHT_BODY),
                    summary_row('Due Date', display_date(fields['invoice']['due_date']), SUMMARY_BOLD, RIGHT_BODY)])
    total_block = _table(summary, [WIDTH * .50, WIDTH * .30, WIDTH * .20],
                         [('LINEABOVE', (1, 2), (-1, 2), 1, colors.black),
                          ('LINEABOVE', (1, -2), (-1, -2), .6, colors.black),
                          ('NOSPLIT', (0, 0), (-1, 2)), ('NOSPLIT', (0, -3), (-1, -1))])
    doc.build([_heading(invoice, company), Spacer(1, 12), schedule, Spacer(1, 4), total_block], canvasmaker=document_canvas)
    return output.getvalue()
