"""Read-only Technical Library item exports from canonical, refetched evidence.

Only a library ID is accepted. Images use the library's current, hash-checked
display reader; report links use the shared whitelist. No caller text, paths,
URLs, calculator inputs or library mutations enter these downloads.
"""

from copy import deepcopy
from hashlib import sha256
from html import escape
from io import BytesIO
from .document_theme import document_canvas, THEMES, accent_hex, pdf_accent
from .company_settings import classifire_logo
import json
import re

from openpyxl import Workbook
from openpyxl.drawing.image import Image as ExcelImage
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from PIL import Image as PillowImage
from reportlab.lib.pagesizes import A4
from reportlab.platypus import Image, KeepTogether, SimpleDocTemplate, Spacer

from .calculator_register import _cell, _height, _sheet
from .catalog import ValidationError
from .firestopping_library import MAX_DIAGRAM_BYTES, _render_diagram
from .illustration_contacts import CONTACT_CAPTION, manufacturer_contact_url
from .library_report_links import validate_report_links, report_href
from .pricing_workbook import _serialize_exact
from .reference_library import INSPECTION_FILTERS, identifier
from .pdf_fonts import FONT_REGULAR
from .report import _Report, _company_header, _escaped, _register_fonts, _MUTED
from .technical_fields import is_hidden_technical_label
from .technical_field_layout import order_technical_fields
from .technical_discovery import ALLPROOF_MANUAL_SOURCE, LEGACY_ALLPROOF_TYPE
from .library_opening_types import OPENING_TYPES, project_opening_types
from .firestopping_taxonomy import canonical_opening_type
from .technical_display import compact_technical_text, display_technical_title, technical_field_text

_NOTE = 'Technical Library item details.'
_HIDDEN = {'diagram captions (visually checked)', 'workbook report revision', 'reference review',
           'reference qualification', 'workbook / source differences', 'workbook / source difference',
           'source issues', 'assessment basis', 'basis / review note', 'thickness source',
           'source information', 'source references', 'technical basis', 'published rating qualification'}
_HIDDEN_COLUMNS = {'id', 'configuration', 'source configuration'}
_DIAGRAM_FIELDS = {'diagrams & figures', 'artistic illustration', 'illustration', 'source diagram', 'source diagrams'}
_RED = THEMES['ceasefire'][1:].upper()
_RED_FILL = PatternFill('solid', fgColor=_RED)
_RED_SIDE = Side(style='thin', color=_RED)
_RED_BORDER = Border(top=_RED_SIDE, bottom=_RED_SIDE, left=_RED_SIDE, right=_RED_SIDE)
MAX_IMAGES = 64
MAX_IMAGE_BYTES = 60 * 1_048_576
MAX_IMAGE_PIXELS = 80_000_000
MAX_CELLS = 20_000
MAX_TEXT_BYTES = 2 * 1_048_576
_SELECTOR_ID = re.compile(r'^(?:\d+|sys_var_\d+_au)(?:\s*\(\+\d+ variants listed below\))?$', re.I)
_FULL_DIAGRAM_REPORTS = (
    'https://bossfire.com/documents/test-reports/148817%20FTR%20V2.1.pdf',
    'https://bossfire.com/documents/test-reports/CSIRO-FSP-2084.pdf',
    'https://media.promat.com/cert_372004_gb/original/-1398617563/ul-eu-00924-cpr---silverseal-hs-compound.pdf?brand=promatconstruction&market=gb',
)


def _full_report_diagram(value):
    """Return the display caption and page link for an approved complete report."""
    if not isinstance(value, dict) or value.get('url') not in _FULL_DIAGRAM_REPORTS:
        return None
    page, caption = value.get('page'), value.get('caption')
    if type(page) is not int or not 1 <= page <= 2**53 - 1 or not isinstance(caption, str) or not caption.strip():
        return None
    return {'caption': f'{caption.strip()} (full PDF)', 'url': f'{value["url"]}#page={page}'}


def _text(value):
    if value is None:
        return ''
    return json.dumps(value, ensure_ascii=False) if isinstance(value, (list, dict)) else str(value)


def _hidden_field(record, field):
    label = field['label'].strip().casefold()
    return (is_hidden_technical_label(label) or label in _HIDDEN
            or (label == 'id' and record.get('id', '').lower().startswith(('promat-', 'trafalgar-selector-'))
                and _SELECTOR_ID.fullmatch(_text(field.get('value')).strip())))


def prepare_technical_item(body, *, library, include_diagrams=True, inspection_filters=None):
    if not isinstance(body, dict) or set(body) - {'id', 'download'} or 'id' not in body:
        raise ValidationError('Include only one Technical Library item ID and an optional download destination.')
    key = identifier(body['id'])
    record = library.detail('technical', key)
    fields, tables, image_refs = [], [], {}
    cells = text_bytes = 0

    def account(values):
        nonlocal cells, text_bytes
        cells += len(values)
        text_bytes += sum(len(_text(value).encode('utf-8')) for value in values)
        if cells > MAX_CELLS or text_bytes > MAX_TEXT_BYTES:
            raise ValidationError('This technical item exceeds the bounded item download size.')

    metadata = {name: _text(record.get(name)) for name in ('id', 'title', 'subtitle', 'notice', 'diagram_status')}
    report_diagram = _full_report_diagram(record.get('boss_report_diagram')) if include_diagrams else None
    if report_diagram:
        account([report_diagram['caption'], report_diagram['url']])
    for name in ('source_code', 'configuration', 'classifire_system_id', 'system_id_label'):
        if name in record:
            metadata[name] = _text(record[name])
    account(list(metadata.values()))
    inspection_rows = set()
    if inspection_filters is not None:
        for facet in INSPECTION_FILTERS:
            label = {'frl': 'FRL'}.get(facet, facet.capitalize())
            choices = record['inspection_options'][facet]
            selected = inspection_filters.get(facet)
            if facet == 'type' and selected:
                selected = project_opening_types(record, [canonical_opening_type(selected)])[0]
            if (facet == 'type' and selected == LEGACY_ALLPROOF_TYPE and record.get('source_label') == ALLPROOF_MANUAL_SOURCE
                    and len(choices) == 1 and choices[0] in OPENING_TYPES):
                selected = choices[0]
            if selected and selected not in choices:
                previously_selected = getattr(library, 'was_technical_classification', None)
                if facet in ('category', 'services', 'frl') and previously_selected and previously_selected(record['id'], facet, selected):
                    selected = None
                else:
                    raise ValidationError(f'The selected {label} no longer matches this Technical Library item. Select the item again before downloading.')
            labels = ('service', 'services') if facet == 'services' else (label.casefold(),)
            source_values = [f['value'] for f in record.get('fields', []) if f['label'].casefold() in labels and f.get('value')]
            if facet in ('services', 'category') and source_values:
                if selected and selected not in source_values:
                    fields.append({'label': f'Selected {label}', 'value': selected, 'report_links': []})
                    account([label, selected])
                continue
            if facet in ('services', 'frl') and (source_values or len(choices) != 1):
                continue  # Keep full source descriptions; only fill genuinely missing, unambiguous values.
            if selected:
                value = selected
            elif len(choices) == 1:
                value = choices[0]
            elif choices:
                value = 'Not selected (library options: ' + ', '.join(choices) + ')'
            elif source_values:
                continue  # The source field will be included below.
            else:
                value = 'Not recorded'
            fields.append({'label': label, 'value': value, 'report_links': []})
            inspection_rows.add((label, value))
            account([label, value])
    for field in record.get('fields', []):
        label = field['label']
        diagram_field = label.strip().casefold() in _DIAGRAM_FIELDS
        if _hidden_field(record, field) or (not include_diagrams and diagram_field):
            continue
        if report_diagram and diagram_field and field.get('value') == metadata['diagram_status']:
            field = {**field, 'value': ''}
        has_content = any(field.get(name) for name in ('table', 'tables', 'table_links')) or (include_diagrams and field.get('images'))
        if not _text(field.get('value')).strip() and not has_content:
            continue
        try:
            validate_report_links(field, user_authored=record.get('user_authored') is True)
        except (ValueError, TypeError, KeyError) as exc:
            raise ValidationError('The technical item contains an invalid report reference.') from exc
        captured = {'label': label, 'value': _text(field.get('value')), 'report_links': deepcopy(field.get('report_links', []))}
        if captured['report_links'] or (label, captured['value']) not in inspection_rows:
            fields.append(captured)
        account([label, captured['value']])
        for ordinal, table in enumerate(([field['table']] if field.get('table') else []) + field.get('tables', [])):
            visible = [i for i, name in enumerate(table['columns']) if ' '.join(name.strip().casefold().split()) not in _HIDDEN_COLUMNS]
            if not visible:
                continue
            columns = [table['columns'][i] for i in visible]
            rows = [[_text(row[i]) for i in visible] for row in table['rows']]
            account(columns)
            for row in rows:
                account(row)
            captions = field.get('table_captions', [])
            caption = _text(captions[ordinal]) if ordinal < len(captions) else ''
            account([caption])
            tables.append({'label': label, 'caption': caption, 'columns': columns, 'rows': rows})
        if include_diagrams:
            for image in field.get('images', []):
                image_refs.setdefault(identifier(image['id']), image)
    if include_diagrams:
        for image in record.get('images', []):
            image_refs.setdefault(identifier(image['id']), image)
    if len(image_refs) > MAX_IMAGES:
        raise ValidationError('This technical item has too many source diagrams for one download.')
    images, image_bytes, pixels = [], 0, 0
    contact_url = manufacturer_contact_url(record) if image_refs else None
    for image_id in image_refs:
        payload, mime, filename = library.display_asset(image_id)
        image_bytes += len(payload)
        if mime not in {'image/png', 'image/jpeg'} or not 0 < len(payload) <= MAX_DIAGRAM_BYTES or image_bytes > MAX_IMAGE_BYTES:
            raise ValidationError('Technical source diagrams must be bounded registered PNG or JPEG images.')
        try:
            with PillowImage.open(BytesIO(payload)) as header:
                pixels += header.width * header.height
        except Exception as exc:
            raise ValidationError('The technical source diagram cannot be read.') from exc
        if pixels > MAX_IMAGE_PIXELS:
            raise ValidationError('This technical item exceeds the source diagram pixel budget.')
        rendered = _render_diagram(payload)
        account([CONTACT_CAPTION, contact_url, filename])
        images.append({'id': image_id, 'filename': filename, 'caption': CONTACT_CAPTION if contact_url else '',
                       'caption_url': contact_url,
                       'source_sha256': sha256(payload).hexdigest(), **rendered})
    sources = []
    for source in record.get('sources', []):
        # Public provenance only; never serialize storage paths or private audit metadata.
        row = [_text(source.get(name)) for name in ('label', 'filename', 'document_id', 'page', 'sheet', 'row')]
        account(row)
        sources.append(row)
    related = [[_text(link.get(name)) for name in ('title', 'id', 'relationship', 'notice')] for link in record.get('links', [])]
    for row in related:
        account(row)
    return {'record': metadata, 'include_diagrams': include_diagrams, 'report_diagram': report_diagram,
            'fields': order_technical_fields(fields) if inspection_filters is not None else fields,
            'tables': tables, 'images': images, 'sources': sources, 'related': related}


def technical_export_rows(snapshot):
    for field in snapshot['fields']:
        if _hidden_field(snapshot['record'], field):
            continue
        links = {link['label']: report_href(link['label'], link['url'], user_authored=True)
                 for link in field['report_links']}
        if links:
            for label in field['value'].splitlines():
                if label.strip():
                    yield compact_technical_text(field['label']), compact_technical_text(label.strip()), links.get(label.strip())
        elif field['label'] == 'ID' and field['value'] == snapshot['record'].get('source_code'):
            yield snapshot['record'].get('system_id_label', field['label']), field['value'], None
        else:
            yield compact_technical_text(field['label']), technical_field_text(field['label'], field['value']), None


def _display_rows(table):
    return [[technical_field_text(label, value) for label, value in zip(table['columns'], row, strict=True)]
            for row in table['rows']]


def _item_detail_rows(snapshot):
    for label, value, url in technical_export_rows(snapshot):
        if label.strip().casefold() in _DIAGRAM_FIELDS:
            continue  # Both file formats present the captured diagrams after the details.
        if label == 'ID' and value and value == snapshot['record'].get('classifire_system_id'):
            label = 'CLASSIFIRE System ID'
        yield label, value, url


def _new_sheet(workbook, name, title, widths):
    _xlsx_cells([title, _NOTE])
    sheet = _sheet(workbook, name, title, widths)
    sheet.cell(2, 1).value = _NOTE
    return sheet


def _xlsx_cells(values):
    for value in values:
        if isinstance(value, str) and len(value.encode('utf-16-le')) // 2 > 32767:
            raise ValidationError('A technical item cell exceeds Excel\'s 32,767-character limit. Download the PDF or consult the original source instead; no source text was shortened.')


def _xlsx_table(sheet, row, columns, records, widths):
    if columns:
        _xlsx_cells(columns)
        for index, label in enumerate(columns, 1):
            cell = _cell(sheet, row, index, label, heading=True)
            cell.fill, cell.border = _RED_FILL, _RED_BORDER
        _height(sheet, row, columns, widths, minimum=42)
        row += 1
    for values in records:
        _xlsx_cells(values)
        for index, value in enumerate(values, 1):
            row_label = not columns and index == 1
            cell = _cell(sheet, row, index, value, heading=row_label)
            cell.border = _RED_BORDER
            if row_label:
                cell.fill = _RED_FILL
        _height(sheet, row, values, widths)
        row += 1
    return row + 1


def _xlsx_link(cell, url):
    cell.hyperlink = url
    cell.font = Font(name='Arial', size=10, color='0563C1', underline='single')


def build_technical_item_xlsx(snapshot):
    record = snapshot['record']
    intro = [['Selected configuration', record['configuration']]] if record.get('configuration') else []
    rows = list(_item_detail_rows(snapshot))
    # Preflight the actual emitted cell text before constructing any workbook.
    # Report-number fields may split into several cells; the PDF snapshot keeps
    # its existing capacity and is never restricted by Excel's per-cell bound.
    for values in intro + [[label, value] for label, value, _ in rows] + snapshot['sources'] + snapshot['related']:
        _xlsx_cells(values)
    for table in snapshot['tables']:
        _xlsx_cells([table['label'], table['caption'], *table['columns']])
        for values in table['rows']:
            _xlsx_cells(values)
    for image in snapshot['images']:
        _xlsx_cells([image['caption'], image['filename'], image['source_sha256']])
    report_diagram = snapshot.get('report_diagram')
    if report_diagram:
        _xlsx_cells([report_diagram['caption']])
    workbook = Workbook()
    workbook.remove(workbook.active)
    workbook.properties.creator = 'CLASSIFIRE'
    workbook.properties.title = 'Technical Library Item Details'
    sheet = _new_sheet(workbook, 'Item Details', 'TECHNICAL LIBRARY ITEM DETAILS', [32, 82])
    _xlsx_table(sheet, 4, [], intro + [[label, value] for label, value, _ in rows], [32, 82])
    for index, (_, _, url) in enumerate(rows, 4 + len(intro)):
        if url:
            _xlsx_link(sheet.cell(index, 2), url)
    sheet.freeze_panes = 'A4'
    for ordinal, table in enumerate(snapshot['tables'], 1):
        widths = [max(16, 114 / len(table['columns']))] * len(table['columns'])
        target = _new_sheet(workbook, f'Installation Table {ordinal}', compact_technical_text(table['label']), widths)
        _xlsx_table(target, 4,
                    [compact_technical_text(value) for value in table['columns']],
                    _display_rows(table), widths)
    if snapshot.get('include_diagrams', True):
        _xlsx_diagrams(workbook, snapshot['images'], report_diagram)
    for target in workbook:
        for cells in target:
            for cell in cells:
                if cell.row > 2:
                    cell.alignment = Alignment(horizontal='left', vertical='center', wrap_text=True)
    return _serialize_exact(workbook)


def _xlsx_diagrams(workbook, images, report_diagram):
    diagrams = _new_sheet(workbook, 'Source Diagrams', 'ILLUSTRATION', [32, 82])
    row = 4
    if report_diagram:
        row = _xlsx_table(diagrams, row, ['Source report'], [[report_diagram['caption']]], [114])
        diagrams.merge_cells('A5:B5')
        _xlsx_link(diagrams['A5'], report_diagram['url'])
    elif not images:
        _xlsx_table(diagrams, row, ['Diagram'], [['No diagram is recorded.']], [114])
    for image in images:
        drawing = ExcelImage(BytesIO(image['image_data']))
        ratio = min(760 / drawing.width, 320 / drawing.height, 1)
        drawing.width *= ratio
        drawing.height *= ratio
        diagrams.add_image(drawing, f'A{row}')
        # Each reserved row stays below Excel's height limit, keeping images clear of text.
        height_rows = max(1, int(drawing.height / 20) + 1)
        for offset in range(height_rows):
            diagrams.row_dimensions[row + offset].height = 15
        row += height_rows
        if image.get('caption_url'):
            cell = _cell(diagrams, row, 1, CONTACT_CAPTION)
            diagrams.merge_cells(start_row=row, start_column=1, end_row=row, end_column=2)
            _xlsx_link(cell, image['caption_url'])
            row += 1
        row += 2


def append_technical_heading(report, snapshot):
    record = snapshot['record']
    title = display_technical_title(record)
    if record.get('configuration'):
        title = title or record.get('source_code')
    else:
        title = compact_technical_text(title)
    report.story.append(report.p(title or 'Technical Library item', 'subheading'))
    if record.get('configuration') and record['configuration'] not in (title or ''):
        report.story.append(report.p(record['configuration']))


def technical_pdf_rows(report, snapshot):
    for label, value, url in technical_export_rows(snapshot):
        yield label, technical_pdf_cell(report, value, url)


def technical_pdf_cell(report, value, url):
    if url:
        return report.rich(f'<link href="{escape(url, quote=True)}" color="#{accent_hex()}"><u>{_escaped(value)}</u></link>')
    return report.p(value, 'cell')


def append_technical_tables(report, tables, content, *, row_header_color=None, grid_color=None):
    def append_table(columns, records, widths):
        cells = [[report.p(value, 'head' if index == 0 and row_header_color is not None else 'cell')
                  for index, value in enumerate(record)] for record in records]
        report.story.append(report.table(columns, cells, widths, compact=True,
                                         row_header_color=row_header_color, grid_color=grid_color))

    for table in tables:
        report.story.append(report.p(compact_technical_text(table['label']), 'subheading'))
        display_rows = _display_rows(table)
        if len(table['columns']) <= 4:
            columns = [compact_technical_text(value) for value in table['columns']]
            append_table(columns, display_rows, [content / len(columns)] * len(columns))
        else:
            # Keep source columns readable rather than shrinking 20 columns into
            # an A4 page. The explicit source row links each horizontal part.
            for start in range(0, len(table['columns']), 3):
                columns = [compact_technical_text(value) for value in table['columns'][start:start + 3]]
                report.story.append(report.p(f'Columns {start + 1}-{start + len(columns)} of {len(table["columns"])}; row numbers align these parts.', 'small'))
                values = [[str(index), *row[start:start + 3]] for index, row in enumerate(display_rows, 1)]
                append_table(['Row', *columns], values, [55] + [(content - 55) / len(columns)] * len(columns))


def render_technical_item_pdf(snapshot, *, company=None):
    _register_fonts()
    report = _Report({})
    width, height = A4
    margin, content = 32, width - 64
    accent = pdf_accent()
    append_technical_heading(report, snapshot)
    rows = [[report.p(label, 'head'), technical_pdf_cell(report, value, url)]
            for label, value, url in _item_detail_rows(snapshot)]
    if rows:
        report.story.append(report.table([], rows, [content * .3, content * .7],
                                         row_header_color=accent, grid_color=accent))
    append_technical_tables(report, snapshot['tables'], content, grid_color=accent)
    report_diagram = snapshot.get('report_diagram')
    if report_diagram:
        report.story.append(KeepTogether([report.p('Source report', 'subheading'),
                                          technical_pdf_cell(report, report_diagram['caption'], report_diagram['url'])]))
    elif snapshot.get('include_diagrams', True) and not snapshot['images']:
        report.story.extend([report.p('Illustration', 'subheading'), report.p('No diagram is recorded.')])
    for index, image in enumerate(snapshot['images']):
        scale = min(content / image['width'], 330 / image['height']) * (2 / 3)
        diagram = ([report.p('Illustration', 'subheading')] if index == 0 else []) + [
            Image(BytesIO(image['image_data']), width=image['width'] * scale, height=image['height'] * scale)]
        if image.get('caption_url'):
            diagram.append(technical_pdf_cell(report, CONTACT_CAPTION, image['caption_url']))
        diagram.append(Spacer(1, 10))
        report.story.append(KeepTogether(diagram))
    logo = classifire_logo()
    output = BytesIO()
    document = SimpleDocTemplate(output, pagesize=A4, leftMargin=margin, rightMargin=margin, topMargin=91, bottomMargin=43,
                                 pageCompression=1, title='CLASSIFIRE - Technical Library Item Details', author='CLASSIFIRE')

    def decorate(canvas, doc):
        canvas.saveState()
        _company_header(canvas, logo, width, height, margin, '', show_company_details=False)
        canvas.setStrokeColor(accent)
        canvas.line(margin, 32, width - margin, 32)
        canvas.setFont(FONT_REGULAR, 7)
        canvas.setFillColor(_MUTED)
        canvas.drawString(margin, 20, 'TECHNICAL ITEM')
        canvas.drawRightString(width - margin, 20, f'Page {doc.page}')
        canvas.restoreState()

    document.build(report.story, onFirstPage=decorate, onLaterPages=decorate, canvasmaker=document_canvas)
    return output.getvalue()
