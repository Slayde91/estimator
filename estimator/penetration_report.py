"""Penetration exports project one calculated snapshot, never recalculate totals."""

from io import BytesIO
from xml.sax.saxutils import escape, quoteattr
from .company_settings import company_logo
from .currency import current_currency

from openpyxl import Workbook
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.platypus import Image, SimpleDocTemplate, Spacer, TableStyle

from .calculator_register import _sheet, _table
from .date_display import pdf_download_date
from .document_theme import document_canvas, brand_accent
from .pricing_workbook import _serialize_exact
from .pdf_fonts import FONT_REGULAR
from .report import _Report, _company_header, _register_fonts, _number, _numeric, _LINE, _MUTED
from .reference_library import ReferenceNotFound
from .service_dimensions import service_size_evidence
from .penetration_references import resolve_schedule_references
from .library_report_links import valid_report_url, pdf_report_href
from .catalog import ValidationError
from .illustration_contacts import CONTACT_CAPTION, manufacturer_contact_url


SCHEDULE = (
    ('Service', 'K'), ('Quantity', 'O'), ('FRL', 'N'),
    ('Service size', 'service_size'), ('Orientation', 'M'), ('Substrate', 'P'),
)
SCHEDULE_HEADERS = ['Line', 'Illustration', *[label for label, _ in SCHEDULE], 'Report']
LABOUR_INPUTS = {'pipe_labour_hours': 'pipe_hours'}


def _visible_outputs(definition):
    return [field for field in definition['output_fields']
            if field.get('format') != 'currency' and field['column'] not in ('BI', 'BJ', 'BK')]


def _value(row, column):
    if column == 'service_size':
        return service_size_evidence(row['inputs'])['value']
    return row['outputs'].get(column, row['inputs'].get(column))


def _input_value(row, column):
    """Display the evaluated app allowance without filling its raw input."""
    raw = row['inputs'].get(column)
    if column not in LABOUR_INPUTS or raw not in (None, ''):
        return raw
    value = row.get('labour_policy', {}).get(LABOUR_INPUTS[column], row.get('input_defaults', {}).get(column))
    if value is None:
        if column == 'pipe_labour_hours' and row['inputs'].get('Y') in (None, ''):
            return 'Not applicable'
        return 'Unavailable'
    return value


def _input_basis(row, column):
    if column not in LABOUR_INPUTS:
        return ''
    manual = row['inputs'].get(column) not in (None, '')
    if column == 'pipe_labour_hours' and row['inputs'].get('Y') in (None, ''):
        return ('Manual' if manual else 'Automatic') + '; no collar selected'
    if not manual and _input_value(row, column) == 'Unavailable':
        return 'Manual value required'
    return 'Manual' if manual else 'Automatic'


def _input_records(row, fields):
    """Present paired dimensions once while preserving their source columns."""
    fields_by_column = {field['column']: field for field in fields}
    for field in fields:
        if field.get('paired_into'):
            continue
        column = field['column']
        paired_column = field.get('paired_column')
        if paired_column:
            paired = fields_by_column.get(paired_column, {})
            first, second = _input_value(row, column), _input_value(row, paired_column)
            if first in (None, '') and second in (None, ''):
                value = None
            else:
                value = f'{_display(first, field)} x {_display(second, paired)}'
            yield field, value, ''
        else:
            yield field, _input_value(row, column), _input_basis(row, column)


def _display(value, field=None):
    if value is None or value == '':
        return ''
    if _numeric(value):
        field = field or {}
        return _number(value, percent=field.get('format') == 'percent',
                       money=field.get('format') == 'currency')
    return str(value)


def _excel_format(field):
    money = '"NZ$"#,##0.00' if current_currency() == 'NZD' else '$#,##0.00'
    return {'percent': '0.00%', 'currency': money}.get(field.get('format'), '#,##0.00')


def _report_library(draft, library):
    # Manual rows have no assigned reports. Only the interactive picker uses
    # their material/FRL context to suggest filters, and exports have no picker.
    links = ('technical_reference_ids', 'takeoff_reference_ids', 'library_item_id', 'report_reference', 'takeoff_source')
    return library if any(any(row.get(key) for key in links) for row in draft['rows']) else None


def item_illustration_contact(library, library_id, inputs):
    if library_id and callable(getattr(library, 'diagram_contact', None)):
        try:
            return library.diagram_contact(library_id)
        except ReferenceNotFound:
            return None
    manufacturer = inputs.get('V')
    return manufacturer_contact_url({'filter_values': {'manufacturer': [manufacturer]}}) if manufacturer else None


def illustration_caption(report, url, style='cell'):
    return report.rich(f'<link href={quoteattr(url)}><font color="#0645ad"><u>{CONTACT_CAPTION}</u></font></link>', style)


def _schedule_records(result, definition, library):
    """One public technical projection for the PDF and the Quote editor."""
    fields = {field['column']: field for field in definition['row_fields'] + definition['output_fields']}
    source_rows = {row['id']: row for row in result.get('draft', {}).get('rows', [])}
    references = resolve_schedule_references(result['draft'], _report_library(result['draft'], library))['row_references']
    records = []
    for index, row in enumerate(result['rows'], 1):
        diagram = None
        library_id = source_rows.get(row['id'], {}).get('library_item_id')
        if library is not None and library_id:
            try:
                payload, _, _ = library.diagram_asset(library_id, True)
                image_width, image_height = ImageReader(BytesIO(payload)).getSize()
                if image_width <= 0 or image_height <= 0:
                    raise ValueError('Source image has no visible area.')
                scale = min(64 / image_width, 44 / image_height)
                diagram = Image(BytesIO(payload), width=image_width * scale, height=image_height * scale)
            except (ReferenceNotFound, OSError, ValueError):
                pass
        records.append({'line': str(index), 'diagram': diagram,
                        'values': [_display(_value(row, column), fields.get(column)) for _, column in SCHEDULE],
                        'reports': references[row['id']]['reports']})
    return records


def penetration_schedule_table(result, definition, *, library=None):
    """Use the exact schedule headings and display values in the Quote editor."""
    rows = [[record['line'], 'Included in PDF' if record['diagram'] is not None else '',
             *record['values'], ' | '.join(reference['label'] for reference in record['reports'])]
            for record in _schedule_records(result, definition, library)]
    return {'headers': list(SCHEDULE_HEADERS), 'rows': rows}


def render_penetration_pdf(result, definition, project_details, *, library=None, company=None, include_project_details=True, project_report_title=None, report_origin=None, report_footer=None, portrait=True, quote_scope=False, scope_intro=None, return_story=False):
    """Show the technical schedule without prices, using captured inputs."""
    _register_fonts()
    report = _Report({})
    from .quote_schedule import configure_quote_schedule
    configure_quote_schedule(report)
    if scope_intro:
        from .quote_schedule import append_scope_intro
        append_scope_intro(report, scope_intro)
    # Let long schedule tables split on the current page. Keeping an entire
    # table with its heading can otherwise strand the schedule heading alone.
    report.styles['subheading'].keepWithNext = False
    report.styles['section'].keepWithNext = True
    page_size = A4
    width, height = page_size
    margin = 36 if return_story else 32
    content = width - 2 * margin
    logo = company_logo(company)
    standalone = not (project_report_title or report_footer or quote_scope)
    if project_report_title and not quote_scope:
        from .quote_schedule import append_project_report_title
        append_project_report_title(report, project_report_title)
    elif quote_scope:
        from .quote_schedule import append_scope_schedule_heading
        append_scope_schedule_heading(report, 'penetration')
    elif not standalone:
        report.story.append(report.p('FIRESTOPPING SCHEDULE', 'title'))
    details = [('Project No.', project_details.get('project_no', '')),
               ('Client', project_details.get('client', '')),
               ('Site Address', project_details.get('site_address', ''))]
    if include_project_details and not quote_scope:
        if standalone:
            details.append(('Date', pdf_download_date()))
        report.story.append(report.table(['Project details', 'Value'],
            [[report.p(label, 'cell'), report.p(value, 'cell')] for label, value in details],
            [content * .25, content * .75]))
        report.story.append(Spacer(1, 12))
    if project_report_title and not quote_scope:
        report.story.append(report.p('Firestopping schedule', 'section'))
    if result.get('errors'):
        report.story.append(report.p('Some workbook results are unavailable. Review the calculation errors below.', 'alert'))
    if not quote_scope:
        report.story.append(report.p('Schedule', 'subheading'))
    widths = [content * part for part in (.04, .14, .16, .075, .09, .12, .10, .135, .14)]
    schedule_rows = []
    for record in _schedule_records(result, definition, library):
        captions = []
        for reference in record['reports']:
            label, url = escape(reference['label']), reference.get('url')
            href = pdf_report_href(url, report_origin)
            captions.append(f'<link href={quoteattr(href)}><font color="#0645ad"><u>{label}</u></font></link>' if href else label)
        schedule_rows.append([report.p(record['line'], 'cell'), record['diagram'] or ''] +
            [report.p(value, 'cell') for value in record['values']] +
            [report.rich(' | '.join(captions), 'cell')])
    groups = [list(range(len(SCHEDULE_HEADERS)))]
    for group_index, columns in enumerate(groups):
        if group_index:
            report.story.append(Spacer(1, 12))
        group_widths = [widths[index] for index in columns]
        rows = [[row[index] for index in columns] for row in schedule_rows]
        from .quote_schedule import quote_schedule_table
        report.story.append(quote_schedule_table(report, SCHEDULE_HEADERS, rows, group_widths, height))
    for index, row in enumerate(result['rows'], 1):
        if row.get('errors'):
            report.story.append(report.p(f'Line {index}: Check the entered values; a result is unavailable.', 'alert'))
    if any(not error.get('row_id') for error in result.get('errors', [])):
        report.story.append(report.p('Check the schedule; a summary result is unavailable.', 'alert'))

    if return_story:
        return report.story
    output = BytesIO()
    frame_margin = margin - 6 if quote_scope else margin
    document = SimpleDocTemplate(output, pagesize=page_size, leftMargin=frame_margin, rightMargin=frame_margin,
        topMargin=91, bottomMargin=43, pageCompression=1,
        title='CLASSIFIRE - Firestopping schedule', author='CLASSIFIRE')

    def decorate(canvas, doc):
        canvas.saveState()
        title = 'FIRESTOPPING SCHEDULE' if standalone and doc.page == 1 else ''
        _company_header(canvas, logo, width, height, margin, title, label_below_logo=True, company=company,
                        centered_title_color=brand_accent() if title else None)
        if quote_scope:
            canvas.restoreState()
            return
        canvas.setStrokeColor(_LINE)
        canvas.line(margin, 32, width - margin, 32)
        canvas.setFont(FONT_REGULAR, 7)
        canvas.setFillColor(_MUTED)
        canvas.drawString(margin, 20, report_footer or 'Firestopping schedule')
        canvas.drawRightString(width - margin, 20, f'Page {doc.page}')
        canvas.restoreState()

    document.build(report.story, onFirstPage=decorate, onLaterPages=decorate, canvasmaker=document_canvas)
    return output.getvalue()


def render_penetration_summary_pdf(result, definition, project_details, *, library=None, company=None, include_project_details=True, project_report_title=None, include_prices=True, report_footer=None):
    """Use the canonical product totals, preserving captured rates and units."""
    _register_fonts()
    report = _Report({})
    width, height = A4
    margin, content = 32, width - 64
    logo = company_logo(company)
    report.story.append(report.p(project_report_title or 'FIRESTOPPING PRODUCT SUMMARY', 'title'))
    if include_project_details:
        report.story.append(report.table(['Project details', 'Value'], [
            [report.p(label, 'cell'), report.p(project_details.get(key, ''), 'cell')]
            for label, key in [('Project No.', 'project_no'), ('Client', 'client'), ('Site Address', 'site_address')]
        ], [content * .25, content * .75]))
        report.story.append(Spacer(1, 12))
    if project_report_title:
        report.story.append(report.p('FIRESTOPPING PRODUCT SUMMARY', 'section'))
    rows = []
    for item in result['material_breakdown']:
        def show(value, currency=False):
            return 'Check schedule' if isinstance(value, str) and value.startswith('#') else _display(value, {'format': 'currency' if currency else 'number'})
        row = [report.p(str(item['name']), 'cell'), report.p(item.get('context', ''), 'cell'),
               report.p(show(item['quantity']), 'numeric')]
        if include_prices:
            row.extend([report.p(item.get('units', ''), 'cell'), report.p(show(item['price'], True), 'numeric'),
                        report.p(show(item['total'], True), 'numeric')])
        rows.append(row)
    headers = ['Product', 'Use', 'Quantity']
    widths = (.45, .35, .20)
    if include_prices:
        headers += ['Unit', 'Unit price', 'Material total']
        widths = (.26, .20, .12, .12, .15, .15)
    report.story.append(report.table(headers, rows, [content * part for part in widths], compact=True))
    if result.get('errors'):
        report.story.append(report.p('Some quantities are unavailable. Correct the affected schedule inputs before ordering.', 'alert'))
    output = BytesIO()
    document = SimpleDocTemplate(output, pagesize=A4, leftMargin=margin, rightMargin=margin,
        topMargin=91, bottomMargin=43, title='CLASSIFIRE - Firestopping product summary', author='CLASSIFIRE')

    def decorate(canvas, doc):
        canvas.saveState()
        _company_header(canvas, logo, width, height, margin, '', label_below_logo=True, company=company)
        canvas.setStrokeColor(_LINE)
        canvas.line(margin, 32, width - margin, 32)
        canvas.setFont(FONT_REGULAR, 7)
        canvas.setFillColor(_MUTED)
        canvas.drawString(margin, 20, report_footer or 'FIRESTOPPING PRODUCT SUMMARY')
        canvas.drawRightString(width - margin, 20, f'Page {doc.page}')
        canvas.restoreState()

    document.build(report.story, onFirstPage=decorate, onLaterPages=decorate, canvasmaker=document_canvas)
    return output.getvalue()


def build_penetration_register(result, definition, project_details, *, library=None):
    """Values-only Excel export; user text cannot become formulas or links."""
    workbook = Workbook()
    workbook.remove(workbook.active)
    workbook.properties.creator = 'CLASSIFIRE'
    workbook.properties.title = 'Firestopping schedule'
    summary = _sheet(workbook, 'Summary', 'FIRESTOPPING SCHEDULE', [36, 64])
    row = _table(summary, 4, ['Project details', 'Value'],
                 [[label, project_details.get(key, '')] for label, key in
                  [('Project No.', 'project_no'), ('Client', 'client'), ('Site Address', 'site_address')]], [36, 64])
    references = resolve_schedule_references(result['draft'], _report_library(result['draft'], library))['row_references']
    widths = [9, 35, 14, 22, 36, 24, 28, 45]
    if any(len(' | '.join(reference['label'] for reference in value['reports'])) > 32767 for value in references.values()):
        raise ValidationError('This report list is too long for an Excel cell. Choose fewer references or use PDF.')
    schedule = _sheet(workbook, 'Schedule', 'PENETRATION SCHEDULE', widths)
    fields_by_column = {field['column']: field for field in definition['row_fields'] + definition['output_fields']}
    _table(schedule, 4, ['Line'] + [label for label, _ in SCHEDULE] + ['Report'],
           [[index] + [_value(row, column) for _, column in SCHEDULE] +
            [' | '.join(reference['label'] for reference in references[row['id']]['reports'])]
            for index, row in enumerate(result['rows'], 1)], widths,
           formats={index: _excel_format(fields_by_column.get(column, {})) for index, (_, column) in enumerate(SCHEDULE, 2)}, filtered=True)
    report_rows = [(index, reference) for index, row in enumerate(result['rows'], 1)
                   for reference in references[row['id']]['reports']]
    if report_rows:
        report_sheet = _sheet(workbook, 'Reports', 'REPORT REFERENCES', [12, 65])
        _table(report_sheet, 4, ['Line', 'Report'], [[index, reference['label']] for index, reference in report_rows], [12, 65])
        for offset, (_, reference) in enumerate(report_rows, 5):
            if valid_report_url(reference.get('url')):
                report_sheet.cell(offset, 2).hyperlink = reference['url']
        for offset, row in enumerate(result['rows'], 5):
            values = references[row['id']]['reports']
            if len(values) == 1 and valid_report_url(values[0].get('url')):
                schedule.cell(offset, 8).hyperlink = values[0]['url']
    settings_fields, settings_schema = definition.get('global_fields', []), definition.get('settings', {})
    if settings_fields or settings_schema:
        settings = _sheet(workbook, 'Settings', 'FIRESTOPPING SETTINGS', [36, 70, 18, 18])
        row = _table(settings, 4, ['Setting', 'Value', 'Units'],
                     [[field['label'], result['draft']['globals'].get(field['column']), field.get('units', '')]
                      for field in settings_fields], [36, 70, 18])
        for offset, field in enumerate(settings_fields, 5):
            settings.cell(offset, 2).number_format = _excel_format(field)
        routes = result['draft']['globals'].get('service_routes', {})
        if settings_schema.get('service_routes'):
            row = _table(settings, row + 1, ['Service-tab routing', 'Service types separated by semicolons'],
                         [[route['label'], '; '.join(routes.get(route['key'], []))]
                          for route in settings_schema['service_routes']], [36, 106])
        bands = result['draft']['globals'].get('labour_bands', {})
        band_rows = [[band['label'], item['maximum'], band['units'], item['hours']]
                     for band in settings_schema.get('labour_bands', [])
                     for item in bands.get(band['key'], [])]
        if band_rows:
            first_band = row + 2
            _table(settings, row + 1, ['Task-hour band', 'Up to', 'Unit', 'Hours'],
                   band_rows, [36, 28, 18, 18])
            for offset in range(first_band, first_band + len(band_rows)):
                settings.cell(offset, 2).number_format = '#,##0.###############'
                settings.cell(offset, 4).number_format = '#,##0.###############'
    for title, fields, key in [('Inputs', [field for field in definition['row_fields'] if field.get('format') != 'currency'], 'inputs'),
                               ('Calculated detail', _visible_outputs(definition), 'outputs')]:
        widths = [9, 42, 85, 20] + ([36] if key == 'inputs' else [])
        sheet = _sheet(workbook, title, title.upper(), widths)
        records = [
            (index, field, value, basis)
            for index, row in enumerate(result['rows'], 1)
            for field, value, basis in (
                _input_records(row, fields) if key == 'inputs' else
                ((item, row[key].get(item['column']), '') for item in fields))
        ]
        _table(sheet, 4, ['Line', 'Parameter', 'Value', 'Units'] + (['Entry mode'] if key == 'inputs' else []),
               [[index, field['label'], value, field.get('units', '')] + ([basis] if key == 'inputs' else [])
                for index, field, value, basis in records], widths, filtered=True)
        for offset, (_, field, _, _) in enumerate(records, 5):
            sheet.cell(offset, 3).number_format = _excel_format(field)
    if result.get('errors'):
        widths = [24, 85]
        sheet = _sheet(workbook, 'Calculation errors', 'CALCULATION ERRORS', widths)
        _table(sheet, 4, ['Line', 'Review'],
               [[index, 'Check the entered values; a result is unavailable.']
                for index, row in enumerate(result['rows'], 1) if row.get('errors')] +
               ([['Summary', 'A result is unavailable.']] if any(not error.get('row_id') for error in result['errors']) else []), widths)
    for sheet in workbook:
        sheet.print_area = sheet.dimensions
    return _serialize_exact(workbook)
