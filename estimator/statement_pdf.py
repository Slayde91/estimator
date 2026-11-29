"""Print customer statements with a ledger and detachable payment advice."""
from decimal import Decimal
from html import escape
from io import BytesIO

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import (BaseDocTemplate, Frame, KeepInFrame, LongTable,
                               NextPageTemplate, PageBreak, PageTemplate, Paragraph, Spacer, Table)

from .company_settings import DEFAULTS, company_logo
from .currency import CURRENCY_NAMES, business_number_label, document_currency
from .date_display import display_date
from .document_theme import document_canvas, CLASSIFIRE_RED, brand_accent, themed_label
from .pdf_fonts import FONT_BOLD, FONT_REGULAR, register_pdf_fonts


PAGE_WIDTH, PAGE_HEIGHT = letter
LEFT = 36
WIDTH = PAGE_WIDTH - 2 * LEFT
BODY = ParagraphStyle('Statement body', fontName=FONT_REGULAR, fontSize=8.5, leading=11.5)
LABEL = BODY.clone('Statement label', fontName=FONT_BOLD, textColor=CLASSIFIRE_RED)
TITLE = BODY.clone('Statement title', fontSize=19, leading=24, textColor=CLASSIFIRE_RED)
SUBTITLE = LABEL.clone('Statement subtitle', fontSize=11, leading=14)
AMOUNT = BODY.clone('Statement value', alignment=TA_RIGHT)
AMOUNT_LABEL = LABEL.clone('Statement value label', alignment=TA_RIGHT)
GRID_STYLE = [('VALIGN', (0, 0), (-1, -1), 'TOP'), ('LEFTPADDING', (0, 0), (-1, -1), 0),
              ('RIGHTPADDING', (0, 0), (-1, -1), 6), ('TOPPADDING', (0, 0), (-1, -1), 3),
              ('BOTTOMPADDING', (0, 0), (-1, -1), 3)]


def _text(value, style=BODY):
    return Paragraph(escape(str(value or ''), quote=False).replace('\n', '<br/>'), themed_label(style))


def _money(value):
    return f'{Decimal(value):,.2f}' if value not in (None, '') else ''


def _lines(*values):
    return [_text(value) for value in values if value]


def _header(statement, company, activity, start_date, end_date):
    registration = business_number_label(currency=document_currency(statement))
    recipient = [_text('STATEMENT', TITLE), Spacer(1, 5),
                 *_lines(statement['company'], statement.get('address'), statement.get('email'))]
    if statement.get('abn'):
        recipient.append(_text(registration + ': ' + statement['abn']))
    dates = [_text('Statement period' if activity else 'Statement date', LABEL)]
    if activity:
        dates.extend(_lines(f'{display_date(start_date)} to', display_date(end_date)))
    else:
        dates.append(_text(display_date(end_date)))
    if company.get('abn'):
        dates.extend([Spacer(1, 8), _text(registration, LABEL), _text(company['abn'])])
    sender = _lines(company.get('name'), company.get('business_address'))
    postal = company.get('postal_address')
    if postal and postal != company.get('business_address'):
        sender.extend([Spacer(1, 4), _text('Postal address', LABEL), _text(postal)])
    sender.extend(_lines(company.get('phone'), company.get('email'), company.get('website')))
    widths = [WIDTH * part for part in (.49, .25, .26)]
    return Table([[KeepInFrame(width - 6, 138, items, mode='shrink')
                   for width, items in zip(widths, (recipient, dates, sender))]],
                 colWidths=widths, style=GRID_STYLE)


def _advice(statement, company, bank):
    bank_lines = _lines(company.get('name'), 'BSB: ' + (bank.get('bsb') or '—'),
                        'Account: ' + (bank.get('account_number') or '—'))
    if company.get('email'):
        bank_lines.extend([Spacer(1, 5), _text('Email all remittance to ' + company['email'])])
    totals = Table([
        [_text('Customer', LABEL), _text(statement['company']), ''],
        [_text('Overdue', LABEL), _text('Current', LABEL), _text(f"Total {document_currency(statement)} Due", AMOUNT_LABEL)],
        [_text(_money(statement['overdue'])),
         _text(_money(Decimal(statement['balance']) - Decimal(statement['overdue']))),
         _text(_money(statement['balance']), AMOUNT)]],
        colWidths=[WIDTH * part for part in (.16, .16, .17)], style=[
            *GRID_STYLE, ('SPAN', (1, 0), (2, 0)), ('LINEABOVE', (0, 0), (-1, 0), .4, colors.grey),
            ('LINEBELOW', (0, 0), (-1, 0), .4, colors.grey),
            ('LINEBELOW', (0, -1), (-1, -1), .6, colors.black)])
    return Table([[bank_lines, totals]], colWidths=[WIDTH * .51, WIDTH * .49], style=[
        *GRID_STYLE, ('RIGHTPADDING', (1, 0), (1, 0), 0)])


def _page_template(index, statement, company, bank, logo, activity, start_date, end_date):
    header = _header(statement, company, activity, start_date, end_date)
    header_top = PAGE_HEIGHT - (93 if logo else 38)
    header_base = header_top - header.wrap(WIDTH, PAGE_HEIGHT)[1]
    advice = _advice(statement, company, bank)
    advice_base = 44
    advice_top = advice_base + advice.wrap(WIDTH, PAGE_HEIGHT)[1]
    divider = advice_top + 39
    frame_base = divider + 20
    frame_top = header_base - 14

    def decorate(canvas, doc):
        canvas.saveState()
        if logo:
            canvas.drawImage(logo, LEFT, header_top + 5, width=180, height=55,
                             preserveAspectRatio=True, anchor='w', mask='auto')
        header.drawOn(canvas, LEFT, header_base)
        canvas.setDash(4, 3)
        canvas.line(LEFT, divider, LEFT + WIDTH, divider)
        canvas.setDash()
        canvas.setFont(FONT_REGULAR, 17)
        canvas.setFillColor(brand_accent())
        canvas.drawString(LEFT, advice_top + 10, 'PAYMENT ADVICE')
        advice.drawOn(canvas, LEFT, advice_base)
        canvas.restoreState()

    frame = Frame(LEFT, frame_base, WIDTH, frame_top - frame_base, leftPadding=0,
                  rightPadding=0, topPadding=0, bottomPadding=0)
    return PageTemplate(f'statement-{index}', frames=[frame], onPage=decorate)


def _ledger(statement, activity):
    titles = ('Date', 'Activity', 'Reference', 'Due Date', 'Invoice Amount', 'Payments', f"Balance {document_currency(statement)}")
    cells = [[_text(title, AMOUNT_LABEL if i >= 4 else LABEL) for i, title in enumerate(titles)]]
    if activity:
        cells.append(['', _text('Opening balance'), '', '', '', '', _text(_money(statement['opening_balance']), AMOUNT)])
    for row in statement['rows']:
        activity_label = ' '.join(part for part in (row['activity'], row.get('reference')) if part)
        cells.append([_text(display_date(row.get('date'))), _text(activity_label), _text(row.get('project_reference')),
                      _text(display_date(row.get('due_date'))), *[_text(_money(row.get(key)), AMOUNT)
                      for key in ('invoice_amount', 'payments', 'balance')]])
    total = ('CLOSING BALANCE' if activity else 'BALANCE DUE') + '   ' + _money(statement['balance'])
    cells.append([_text(total, AMOUNT_LABEL), '', '', '', '', '', ''])
    widths = [54, 92, 86, 55, 89, 72, WIDTH - 448]
    return LongTable(cells, colWidths=widths, repeatRows=1, splitInRow=1, hAlign='LEFT',
                     style=[*GRID_STYLE, ('LINEBELOW', (0, 0), (-1, 0), .8, colors.black),
                            ('LINEABOVE', (0, -1), (-1, -1), .5, colors.grey), ('SPAN', (0, -1), (-1, -1)),
                            ('TOPPADDING', (0, -1), (-1, -1), 6), ('NOSPLIT', (0, -2), (-1, -1)),
                            *([('LINEBELOW', (0, 1), (-1, -2), .3, colors.lightgrey)] if len(cells) > 2 else [])])


def render_statements_pdf(statements, *, company, bank, statement_type, start_date, end_date):
    """Render each selected company on its own pages using the supplied ledger balances."""
    if statement_type not in ('activity', 'outstanding') or not statements:
        raise ValueError('Select a statement type and at least one company.')
    register_pdf_fonts()
    company = DEFAULTS if company is None else company
    logo = company_logo(company) if company.get('logo') else None
    activity = statement_type == 'activity'
    output = BytesIO()
    doc = BaseDocTemplate(output, pagesize=letter, title='Activity Statement' if activity else 'Outstanding Statement',
                          author=company.get('name', ''))
    story = []
    for index, statement in enumerate(statements):
        currency = document_currency(statement)
        heading = f"{'Account activity' if activity else 'Balance due'} in {currency}, {CURRENCY_NAMES[currency]}"
        template = _page_template(index, statement, company, bank, logo, activity, start_date, end_date)
        doc.addPageTemplates([template])
        if index:
            story.extend([NextPageTemplate(template.id), PageBreak()])
        story.extend([_text(heading, SUBTITLE), Spacer(1, 7)])
        if statement.get('notice'):
            story.extend([_text(statement['notice']), Spacer(1, 7)])
        story.append(_ledger(statement, activity))
    doc.build(story, canvasmaker=document_canvas)
    return output.getvalue()
