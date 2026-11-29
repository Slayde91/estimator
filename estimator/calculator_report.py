"""Full calculator schedule PDFs from one immutable input snapshot.

The projection retains original output cells and never derives thicknesses,
changes source orders, or saves calculator state. Incomplete material summaries
may display known partial whole-unit quantities using the existing pooled rule;
these are explicitly marked INCOMPLETE and never replace retained orders.
"""

from copy import deepcopy
from .calculation_work import calculation_work
from decimal import Decimal, ROUND_HALF_UP, localcontext
from io import BytesIO
from html import unescape
from .company_settings import company_logo
import re
from xml.sax.saxutils import escape

from reportlab.lib.pagesizes import A4
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.platypus import CondPageBreak, PageBreak, SimpleDocTemplate, Spacer, TableStyle, Paragraph
from .assessment_references import (UNAVAILABLE_RESULT, pyrocrete_estimate_label, pyrocrete_schedule_result, schedule_report_references,
                                    schedule_result_available, steel_calculation_note)

from .excel_engine import column_name
from .pdf_fonts import FONT_REGULAR
from .report import _Report, _company_header, _register_fonts, _number, _numeric, _text, _LINE, _MUTED
from .workbook_calculators import FYREWRAP_DIRECTION_NOTE, calculator_session, source_model
from .date_display import display_source_dates, pdf_download_date
from .board_steel_area import board_net_steel_areas, steel_area_display
from .download_disclosure import calculator_download_data, duct_schedule_outputs
from .document_theme import document_canvas, brand_accent
from .summary_quantities import mark_incomplete_quantities, QUANTITY_COLUMNS
from . import pyrocrete60


REPORT_SCOPES = {
    'steel_vermiculite': 'STRUCTURAL STEEL | SPRAY',
    'steel_intumescent': 'STRUCTURAL STEEL | INTUMESCENT PAINT',
    'steel_board': 'STRUCTURAL STEEL | BOARD',
    'ductwork': 'DUCTWORK | WRAP / SPRAY',
}


def report_label(calculator_id, materials=False):
    scope = 'DUCT | SPRAY / WRAP' if materials and calculator_id == 'ductwork' else REPORT_SCOPES[calculator_id]
    return scope + (' | PRODUCT SUMMARY' if materials else ' | FULL SCHEDULE')


_WIDTH, _HEIGHT = A4
_MARGIN = 32
_CONTENT = _WIDTH - 2 * _MARGIN
_OUTPUT_LAST = {'ductwork': 43, 'steel_vermiculite': 27, 'steel_board': 48, 'steel_intumescent': 27}
_BOARD_DIRECTIONS = (
    ('Family (K)', 'Family (ESA input)'), ('Clear K to use', 'Clear Family (ESA input) to use'),
    ('Thickness lookup (P)', 'Thickness lookup'),
    ('An exposed depth is entered in N.', 'An exposed depth is entered in Partial depth.'),
    ('Exposure layout (M)', 'Exposure layout'), ('or clear N.', 'or clear Partial depth.'),
    ('inside-box girth in V', 'inside-box girth in Box girth override'),
    ('board product in C', 'board product in Product'), ('Steel ID (D) or ESA/M (E)', 'Steel ID or ESA/M input'),
    ('exposed sides in G', 'exposed sides in Sides'), ('period in H, in minutes', 'period in FRL required, in minutes'),
    ('Beam or Column in I', 'Beam or Column in the member-type input'), ('temperature in J', 'temperature in Critical temp'),
    ('Check E and R:V', 'Check ESA/M input and dimension, area, mass and box-girth overrides'),
    ('Layer preference (O)', 'Layer preference'), ('Exposure layout in M', 'Exposure layout'),
    ('a depth in N', 'a Partial depth'), ('ESA/M in E', 'ESA/M input'),
    ('Installation detail in Q', 'Installation detail'), ('steel depth in R', 'steel depth in Depth or OD'),
    ('Auto or Double in O', 'Auto or Double in Layer preference'), ('Added girth (W)', 'Added girth'),
    ('a total length greater than zero in F, in metres', 'Lineal metres greater than zero'),
    ('depth/width (R/S) or inside-box girth (V)', 'depth/width or Box girth override'),
    ('depth/width in R/S', 'Depth or OD and Width B'),
    ('Check L, or the default on SETTINGS when L is blank.', 'Check Waste (%), or Default wastage on SETTINGS when Waste (%) is blank.'),
    ('Check V is the INSIDE box girth', 'Check Box girth override is the INSIDE box girth'),
    ('library X:Z', 'the retained geometry source records'), ('STEEL LIBRARY X:Z', 'the retained geometry source records'),
)


def _source_text(identity, sheet, address, value):
    """Replace only known workbook directions, never user text or identifiers."""
    if not isinstance(value, str):
        return value
    replacements = ()
    column = re.sub(r'\d+', '', address)
    if identity == 'steel_board' and sheet == 'CALCULATOR' and column in ('AI', 'AR', 'AS', 'AU', 'AV'):
        replacements = _BOARD_DIRECTIONS
    if identity == 'steel_board' and sheet == 'BOARD SUMMARY':
        replacements = (('CALCULATOR column AI', 'schedule Row status'),
                        ('CALCULATOR column AD', 'the schedule Box reference area'),
                        ('on hidden EXTRA BOARDS', 'in EXTRA BOARDS'),
                        ('unhide EXTRA BOARDS', 'review EXTRA BOARDS'))
    if identity == 'ductwork' and sheet == 'SUMMARY' and address in ('F31', 'F32'):
        replacements = (('0.600 m³', '0.60 m³'), ('0.610 m³', '0.61 m³'))
    if identity == 'ductwork' and sheet == 'CALCULATOR' and column in ('AL', 'AM', 'AP'):
        replacements = (
            (' Use the pin and mesh details in the header comment.', ''),
            ('See the header comment for steel and stress limits.', 'Refer to the product report for steel and stress limits.'),
            ('See the header comment.', 'Refer to the product installation documentation.'),
            ('See the comments on the angle settings.', 'Refer to the product report for the different top and underside angle details.'),
        )
    for old, new in replacements:
        value = value.replace(old, new)
    return value


def _has_value(value):
    return value is not None and value != ''


def summary_display_columns(data, summary):
    columns, labels = list(summary['columns']), dict(summary['labels'])
    if data.get('board_net_steel_areas'):
        columns.insert(columns.index('J'), 'NET_STEEL')
        labels['NET_STEEL'] = 'Net Steel sqm'
    return columns, labels


def summary_display_value(data, summary, item, column):
    if column == 'NET_STEEL':
        area = next(row for row in data['board_net_steel_areas']['rows'] if row['row'] == item['row'])
        return steel_area_display(area)
    return _source_text(data['id'], summary['sheet'], column + str(item['row']), item['values'][column])


def _sum_values(values):
    # Excel SUM ignores unavailable text. Labels explicitly describe these as
    # available totals; source product-order error/status text is kept intact.
    return sum(value for value in values if _numeric(value))


def _zero_quantities(values, columns):
    """Only confirmed raw numeric zero is empty; unknown and tiny values remain."""
    return all(_numeric(values.get(column)) and values[column] == 0 for column in columns)


def _material_rows(identity, summary):
    """Filter PDF stock rows using demand, never stock sizes or display rounding.

    This is deliberately separate from the source projection shared with Excel.
    Withheld quantities remain in product totals; unresolved schedule products
    are also named separately, without suggesting a stock thickness or quantity.
    """
    retained = []
    for item in summary['rows']:
        values = item['values']
        unused = False
        if identity == 'steel_vermiculite':
            status = values.get('I')
            # The source leaves whole bags blank when there are no lines.
            empty_order = (status == 'NO SCHEDULE LINES' and
                           _zero_quantities(values, 'B') and values.get('G') == '')
            unused = (_zero_quantities(values, 'CDEH') and
                      (empty_order or (status == 'ESTIMATING QUANTITY COMPLETE' and
                                       _zero_quantities(values, 'G'))))
        elif identity == 'steel_board':
            area = summary.get('net_steel_areas', {}).get(item['row'])
            unused = (_zero_quantities(values, 'EFGHIJ') and
                      (area is None or (area['net_steel_sqm'] == 0 and not area['issues'])))
        elif summary['title'] == 'Product totals':
            # Spray E:G and wrap D are intentionally not applicable, not errors.
            demand = 'CDH' if item['row'] < 11 else 'CEFGH'
            unused = (_zero_quantities(values, demand + 'IJ') and
                      _numeric(values.get('B')))
        elif summary['title'] == 'Penetration angles by size and location':
            # Withheld steel counts remain in the product totals above.
            unused = _zero_quantities(values, 'D')
        elif summary['title'] == 'Maxilite 60 mm boards and cut strips':
            unused = _zero_quantities(values, 'BCDEFG') and values.get('H') == 'Matches'
        if not unused:
            retained.append(item)
    return retained


@calculation_work()
def project_calculator_report(calculator_id, inputs=None):
    """Prepare testable raw report data without display rounding or persistence."""
    normalized, engine, lock = calculator_session(calculator_id, inputs)
    with lock:
        return _project_calculator_report(calculator_id, normalized, engine)


@calculation_work()
def quote_calculator_schedule(calculator_id, inputs):
    """Reuse a verified schedule for the lifetime of its exact calculator session."""
    normalized, engine, lock = calculator_session(calculator_id, inputs)
    with lock:
        # Sessions are bounded and keyed by the validated inputs and assessment
        # versions. A report built for another input or assessment cannot match.
        table = getattr(engine, 'quote_schedule_table', None)
        if table is None:
            table = calculator_schedule_table(_project_calculator_report(calculator_id, normalized, engine))
            engine.quote_schedule_table = table
        return deepcopy(table)


def _project_calculator_report(calculator_id, normalized, engine):
    model = source_model(calculator_id)
    sheets = {sheet['name']: sheet for sheet in model['sheets']}
    schedule = model['schedule']
    sheet_name = schedule['sheet']
    sheet = sheets[sheet_name]
    input_columns = [field['column'] for field in schedule['columns'] if field['editable']]
    labels = {column_name(column): sheet['cells'].get(column_name(column) + str(schedule['header_row']), {}).get('value', '')
              for column in range(1, _OUTPUT_LAST[calculator_id] + 1)}
    rows = []
    quantity_column = schedule.get('quantity_column')
    location_column = schedule.get('location_column')
    for row in range(schedule['first_row'], schedule['last_row'] + 1):
        supplied = {column: engine.value(sheet_name, column + str(row)) for column in input_columns}
        # A private legacy fallback of one is not an entered schedule item.
        # An explicitly entered quantity still activates its own incomplete row.
        entered = dict(supplied)
        if quantity_column and f'{quantity_column}{row}' not in normalized.get(sheet_name, {}):
            entered.pop(quantity_column, None)
        if not any(_has_value(value) for value in entered.values()):
            continue
        values = {column_name(column): engine.value(sheet_name, column_name(column) + str(row))
                  for column in range(1, _OUTPUT_LAST[calculator_id] + 1)}
        if quantity_column:
            values[quantity_column] = supplied[quantity_column]
        if location_column:
            values[location_column] = supplied[location_column]
        record = {'row': row, 'line': row - schedule['first_row'] + 1, 'values': values,
                  'input_columns': input_columns, 'labels': labels}
        if calculator_id == 'ductwork':
            record['product_code'] = engine.value(sheet_name, f'BD{row}')
            record['wrap'] = record['product_code'] == 3
            layer_metres = engine.value('PRODUCT SETTINGS', 'B96') if record['wrap'] else None
            record['wrap_layer_mm'] = layer_metres * 1000 if _numeric(layer_metres) else None
            record['complete'] = _numeric(values['N'] if record['wrap'] else values['M'])
        elif calculator_id == 'steel_vermiculite':
            record['complete'] = isinstance(values['W'], str) and values['W'].startswith('QUANTIFIED')
            if pyrocrete60.is_product(values['B']):
                lookup = pyrocrete_schedule_result(engine, row)
                record['estimating_thickness_basis'] = pyrocrete_estimate_label(lookup)
                if pyrocrete60.is_user_corrected(lookup):
                    record['user_correction_table'] = lookup.table
                if pyrocrete60.is_upper_factor(lookup):
                    record['factor_selection'] = (lookup.actual_factor, lookup.table_factor)
            if ((str(values['B']).casefold() in ('monokote mk-6 hy', 'monokote z106')
                    and str(values['C']).casefold() == 'hollow - 4 sides')
                    or str(values['B']).casefold() == 'perlifoc hp eco+'):
                record['assessment_id'] = ('perlifoc-fc21278-01-1' if str(values['B']).casefold() == 'perlifoc hp eco+'
                                           else 'monokote-far4856-issue2')
                record['assessment_reference'] = values['X']
                # Y binds the retained input factor to the new thickness basis.
                # Blocked results can have a separate X source locator.
                record['assessment_source'] = '\n'.join(str(value) for value in (
                    values['X'] if values['X'] and str(values['X']) not in str(values['Y']) else '',
                    values['Y']) if value not in (None, ''))
            elif (str(values['B']).casefold() in ('monokote mk-6 hy', 'monokote z106')
                    and str(values['C']).casefold() == 'pfc web to slab - 3 sides'):
                record['source_reference'] = values['X']
            elif pyrocrete60.is_product(values['B']) or str(values['B']).casefold() in ('cafco 300', 'mandolite cp2', 'fendolite mii'):
                record['assessment_id'] = (pyrocrete60.DATASET_ID if pyrocrete60.is_product(values['B'])
                                           else 'promat-steel-spray-reports-v1')
                record['assessment_reference'] = values['X']
                record['assessment_source'] = '\n'.join(str(value) for value in (values['X'], values['Y'])
                                                       if value not in (None, ''))
        elif calculator_id == 'steel_intumescent':
            values['B'] = values['B'] or engine.value('SETTINGS', 'D6')
            record['complete'] = str(values['W']).startswith('QUANTIFIED')
            record['assessment_reference'] = values['X']
            record['assessment_source'] = values['Y']
        else:
            record['complete'] = values['AR'] == 'CLADDING ESTIMATE'
        record['result_unavailable'] = not schedule_result_available(calculator_id, engine, row)
        if calculator_id.startswith('steel_'):
            record['calculation_notes'] = steel_calculation_note(calculator_id, engine, row, not record['result_unavailable'])
        record['complete'] = record['complete'] and not record['result_unavailable']
        record['report_references'] = schedule_report_references(calculator_id, engine, row) if not record['result_unavailable'] else []
        rows.append(record)

    def table(title, name, header, first, last, columns, *, note=''):
        source = sheets[name]
        return {'title': title, 'sheet': name, 'columns': list(columns), 'note': note,
                'labels': {column: source['cells'].get(column + str(header), {}).get('value', column) for column in columns},
                'rows': [{'row': row, 'values': {column: engine.value(name, column + str(row)) for column in columns}}
                         for row in range(first, last + 1)]}

    data = {'id': calculator_id, 'title': model['title'], 'source': deepcopy(model['source']),
            'inputs': normalized, 'sheet': sheet_name, 'rows': rows, 'summaries': [],
            'extra_rows': [], 'incomplete_rows': sum(not row['complete'] for row in rows)}
    if calculator_id == 'steel_intumescent':
        from .intumescent import PRODUCTS
        from .firetex_assessment import authority_for
        pools = engine.product_totals()
        summary = table('Product orders', 'SUMMARY', 6, 7, 7, 'ABCDEFGHI',
            note='Kits are pooled separately by product; waste and rounding apply once. Unresolved items withhold that product order.')
        summary['labels'].update(C='Required coating (kg)', D='Required coating (L)',
                                 E='Net packs', G='Whole packs')
        summary['rows'], summary['qualifications'] = [], []
        for index, (name, total) in enumerate(pools.items(), 7):
            summary['rows'].append({'row': index, 'values': dict(zip('ABCDEFGHI',
                [name, total['area'], total['kg'], total['litres'], total['net'], total['waste'],
                 total['whole'], total['order_litres'], total['status']])),
                 'quantity_pack_litres': total['kit_litres']})
            estimate_label = 'Estimated ' if name == 'FIRETEX FX6010' else ''
            components = '; '.join(estimate_label + 'Part ' + part.upper() + ': ' + _number(total.get('part_' + part), blank='Unavailable') + ' kg'
                                   for part in ('a', 'b', 'c') if total.get('part_' + part) not in (None, ''))
            summary['qualifications'].append((name, components,
                ('Estimated pack mass: ' if estimate_label else 'Pack: ') + _number(total['pack_kg'], blank='Unavailable') + ' kg / '
                + _number(total['kit_litres'], blank='Unavailable') + ' L.'))
        data['summaries'] = [summary]
        data['totals'] = [('Available coating area (m²)', _sum_values(t['area'] for t in pools.values())),
                          ('Available mixed coating (L)', _sum_values(t['litres'] for t in pools.values()))]
        data['basis'] = ('DFT is in microns (µm), converted exactly from the selected product certificate/assessment millimetre tables. '
                         'FIRETEX requires an exact printed temperature and uses the next higher section-factor row; no interpolation. '
                         'SC902 retains its next lower printed temperature and minimum-factor rules. '
                         'FIRETEX factors below the first or above the last row are withheld; blanks and case-specific fire periods are retained. '
                         'Four-sided FIRETEX beams have separate thickness and section-factor limits. '
                         'Wet film = DFT / volume solids. Quantities follow independent editable product settings. '
                         'Blank FX6010 kit settings automatically use Australian 18 L / 92% defaults. Nominal Part A / B mass estimates are 25.915 / 0.300 kg; '
                         'the mixed density estimate is 26.215 / 18 kg/L, derived from nominal AU component volumes and typical SDS specific gravities. '
                         'These are editable estimates; saved custom values and raw saved inputs are retained. '
                         'Conflicting pack volume, density and component mass settings withhold Part A/B orders; check the quantity review notes. '
                         'SC902 RHS/SHS columns require mesh. Primers, topcoats and other system allowances are separate.')
        evidence, receipts = [], []
        used_products = {item['values']['B'] for item in rows}
        for name in PRODUCTS:
            if name not in used_products:
                continue
            assessment = engine.product_assessment(name)
            authority = authority_for(name)
            identity = authority.DATASET_ID if authority else 'nullifire-sc902-fc18580-01-01'
            evidence.append({'id': identity, 'product': name, 'dataset_sha256': assessment.digest,
                'source_report_sha256': assessment.report_sha256, 'available': not bool(assessment.error)})
            receipts.append(name + ' dataset SHA-256: ' + assessment.digest
                            + '; source report SHA-256: ' + assessment.report_sha256)
        data['assessment_evidences'] = evidence
        if evidence:
            data['assessment_evidence'] = evidence[0]
        data['assessment_receipt'] = '\n'.join(receipts)
        data['assessment_notes'] = ['Schedule line ' + str(item['line']) + ': '
                                   + str(item['values']['X'] or '') + ' ' + str(item['values']['Y'] or '')
                                   for item in rows]
    elif calculator_id == 'ductwork':
        data['application_summary_note'] = FYREWRAP_DIRECTION_NOTE if any(row['wrap'] for row in rows) else ''
        data['application_notes'] = list(dict.fromkeys(
            row['values']['AP'] for row in rows
            if (row['wrap'] or row['product_code'] == 2)
            and isinstance(row['values']['AP'], str) and row['values']['AP'].strip()))
        data['summaries'] = [
            table('Product totals', 'SUMMARY', 8, 9, 11, 'ABCDEFGHIJ', note='Net spray bags and wrap roll equivalents remain fractional. The source has no whole-bag or whole-roll purchasing rule.'),
            table('Penetration angles by size and location', 'SUMMARY', 18, 19, 26, 'ABCDEF'),
            table('Working spray yields', 'SUMMARY', 30, 31, 32, 'ABCDEF'),
            table('Maxilite 60 mm boards and cut strips', 'SUMMARY', 39, 40, 41, 'ABCDEFGHI'),
        ]
        data['summaries'][0]['qualifications'] = [(engine.value('SUMMARY', f'A{row}'), engine.value('SUMMARY', f'K{row}'), engine.value('SUMMARY', f'L{row}')) for row in range(9, 12)]
        data['totals'] = [('Available duct surface (m²)', _sum_values(r['values']['K'] for r in rows)),
                          ('Available net spray bags', _sum_values(r['values']['M'] for r in rows) if any(r['product_code'] in (1, 2) for r in rows) else 'N/A'),
                          ('Available wrap material, all layers (m²)', _sum_values(r['values']['N'] for r in rows) if any(r['wrap'] for r in rows) else 'N/A'),
                          ('Available wrap roll equivalents', _sum_values(r['values']['O'] for r in rows) if any(r['wrap'] for r in rows) else 'N/A'),
                          ('Available Maxilite net area at 60 mm (m²)', _sum_values(r['values']['P'] for r in rows) if any(r['wrap'] for r in rows) else 'N/A')]
        data['basis'] = 'Duct surface is the measured duct area. Wrap material includes the calculated layers and overlaps. Spray bags cover the duct body only. Bags do not apply to FyreWrap or Maxilite.'
        data['basis'] += ' Quantity repeats the complete run, including its length, wall penetrations and floor penetrations; overlaps are calculated for each run.'
        if any(row['product_code'] == 2 for row in rows):
            from .monokote_duct_assessment import REPORT, ISSUED, REPORT_SHA256, THICKNESS_BASIS
            data['basis'] += ' ' + THICKNESS_BASIS
            data['assessment_receipt'] = f'{REPORT}, {ISSUED}; source report SHA-256: {REPORT_SHA256}'
    elif calculator_id == 'steel_vermiculite':
        has_pyrocrete = any(row.get('assessment_id') == pyrocrete60.DATASET_ID for row in rows)
        data['summaries'] = [table('Product order totals', 'BAGS', 19, 20, 26 if has_pyrocrete else 25, 'ABCDEFGHI',
            note='Whole bags per product are pooled from net bags, then the product waste allowance and rounding are applied once. They are not the sum of the schedule line bag counts.')]
        data['totals'] = [('Available spray surface (m²)', engine.value('SCHEDULE', 'A5')),
                          ('Quantified coating volume (m³)', engine.value('SCHEDULE', 'G5')),
                          ('Available net bags', _sum_values(item['values']['E'] for item in data['summaries'][0]['rows'])),
                          ('Available pooled whole bags (incomplete products excluded)', _sum_values(item['values']['G'] for item in data['summaries'][0]['rows']))]
        data['basis'] = 'Spray surface follows the selected exposure, member quantity, length, girth and any area override. Published thickness and usable estimating thickness are reported separately. Unresolved rows remain listed.'
        if any('assessment_source' in row for row in rows):
            from .monokote_hollow import SCOPE
            evidence, scopes, receipts = [], [], []
            for identity, assessment, title, scope in (
                    ('monokote-far4856-issue2', engine.assessment, 'FAR4856 Issue2', SCOPE),
                    ('perlifoc-fc21278-01-1', engine.perlifoc_assessment, 'FC21278-01-1',
                     'PERLIFOC HP ECO+ only. Match member type, exposed sides and slab contact to FC21278-01-1; report blanks remain unavailable.')):
                if not any(row.get('assessment_id') == identity for row in rows):
                    continue
                evidence.append({'id': identity, 'dataset_sha256': assessment.digest,
                                 'source_report_sha256': assessment.report_sha256,
                                 'available': not bool(assessment.error)})
                scopes.append(scope)
                receipts.append(title + ' dataset SHA-256: ' + assessment.digest
                                + '; source report SHA-256: ' + assessment.report_sha256
                                if not assessment.error else assessment.error)
            if any(row.get('assessment_id') == 'promat-steel-spray-reports-v1' for row in rows):
                assessment = engine.promat_assessment
                evidence.append({'id': 'promat-steel-spray-reports-v1', 'dataset_sha256': assessment.digest,
                                 'source_report_sha256s': list(assessment.report_sha256s),
                                 'available': not bool(assessment.error)})
                scopes.append('CAFCO 300, MANDOLITE CP2 and FENDOLITE MII use the reviewed report tables. '
                              'Member cases, fire periods and report temperature rules apply. CAFCO and CP2 may conservatively use a lower printed temperature; '
                              'FENDOLITE requires an exact printed temperature. Unavailable cells withhold quantities.')
                receipts.append('Promat steel spray dataset SHA-256: ' + assessment.digest
                                + '; source report SHA-256s: ' + ', '.join(assessment.report_sha256s)
                                if not assessment.error else assessment.error)
            if has_pyrocrete:
                assessment = engine.pyrocrete_assessment
                data['pyrocrete_material_basis'] = pyrocrete60.material_basis(
                    engine.value('SETTINGS', 'D573'), engine.value('SETTINGS', 'D577'))
                evidence.append({'id': pyrocrete60.DATASET_ID, 'dataset_sha256': assessment.digest,
                                 'source_report_sha256': assessment.source_sha256,
                                 'available': not bool(assessment.error)})
                scopes.append('PYROCRETE 60 uses the section factor for the selected member and exposed faces, '
                              'the critical steel temperature and the structural fire-resistance period (FRL/FRR). '
                              + data['pyrocrete_material_basis'])
                receipts.append(f'{pyrocrete60.REPORT_CAPTION}, 24 February 2026. Dataset SHA-256: {assessment.digest}. '
                                f'Source report SHA-256: {assessment.source_sha256}.' if not assessment.error else assessment.error)
            data['assessment_scope'] = ' '.join(scopes)
            data['basis'] += ' ' + data['assessment_scope']
            # Retain the legacy single-assessment object for existing consumers.
            data['assessment_evidence'] = evidence[0]
            data['assessment_evidences'] = evidence
            data['assessment_receipt'] = '\n'.join(receipts)
            assessment_bases = {}
            for row in rows:
                if 'assessment_source' in row:
                    assessment_bases.setdefault(row['assessment_source'], []).append(str(row['line']))
            data['assessment_notes'] = ['Schedule lines ' + ', '.join(lines) + ': ' + basis
                                        for basis, lines in assessment_bases.items()]
    else:
        summary = table('Board stock totals by product and thickness', 'BOARD SUMMARY', 11, 12, 29, 'ABCDEFGHIJK',
            note='Stock is pooled by product and actual board thickness. Waste is applied before each stock-line sheet count is rounded. Per-line sheet counts are not pooled order quantities.')
        data['summaries'] = [summary]
        data['board_net_steel_areas'] = board_net_steel_areas(engine)
        summary['net_steel_areas'] = {row['row']: row for row in data['board_net_steel_areas']['rows']}
        data['summary_notes'] = [engine.value('BOARD SUMMARY', f'A{row}') for row in (8, 31, 35)]
        data['totals'] = [('Reference box area (m²)', engine.value('CALCULATOR', 'AA4')),
                          ('Required net board including extras (m²)', engine.value('BOARD SUMMARY', 'A6')),
                          ('Pooled whole sheets', engine.value('BOARD SUMMARY', 'E6')),
                          ('Pooled purchase area (m²)', engine.value('BOARD SUMMARY', 'I6'))]
        data['basis'] = 'Reference box area is not steel profile area or board purchasing area. Required board area includes all calculated board layers; valid EXTRA BOARDS are included in pooled stock totals. Bags are not applicable to board products.'
        data['basis'] += ' Quantity multiplies the entered lineal metres for each row. Existing saved rows without Quantity retain one.'
        from .promat_board_assessment import canonical_product
        if any(canonical_product(item['values']['C']) for item in rows):
            from .promat_board_assessment import DATASET_SHA256, REPORT, REPORT_DATE, REPORT_SHA256
            data['assessment_receipt'] = (f'{REPORT}, {REPORT_DATE}; dataset SHA-256: {DATASET_SHA256}; '
                                          f'source report SHA-256: {REPORT_SHA256}')
            data['assessment_notes'] = [f"Schedule line {item['line']}: {engine.promat_result(item['row'])['source']}"
                                        for item in rows if canonical_product(item['values']['C'])]
        extras = sheets['EXTRA BOARDS']
        extra_columns = list('ABCDEFGHI') + ['N']
        for row in range(6, 46):
            if any(_has_value(engine.value('EXTRA BOARDS', column + str(row))) for column in extra_columns):
                data['extra_rows'].append({'row': row, 'line': row - 5,
                    'values': {column_name(column): engine.value('EXTRA BOARDS', column_name(column) + str(row)) for column in range(1, 15)},
                    'labels': {column_name(column): extras['cells'][column_name(column) + '5']['value'] for column in range(1, 15)}})

    for key in ('assessment_receipt','assessment_scope'):
        if data.get(key):
            data[key] = display_source_dates(data[key])
    if data.get('assessment_notes'):
        data['assessment_notes'] = [display_source_dates(note) for note in data['assessment_notes']]
    return data


class _ScheduleReport(_Report):
    def __init__(self, data, project_details=None, page_size=A4, margin=_MARGIN):
        super().__init__({})
        self.data = calculator_download_data(data)
        mark_incomplete_quantities(self.data)
        self.project_details = project_details or {}
        self.width, self.height = page_size
        self.content_width = self.width - 2 * margin

    def p(self, text, style='body'):
        text = _text(text).translate({ord(character): '-' for character in '\u2010\u2011\u2012\u2013\u2014'})
        return super().p(text, style)

    def display(self, value, *, blank='Not available', percent=False):
        if isinstance(value, bool):
            return 'Yes' if value else 'No'
        if isinstance(value, str) and value in {'#N/A', '#VALUE!', '#DIV/0!', '#REF!', '#NUM!', '#NAME?', '#NULL!'}:
            return 'Unavailable: ' + value
        if _numeric(value) and not percent and 0 < abs(value) < .01:
            # Keep small tolerances and joint gaps visible without more than
            # two decimal places in the mantissa or a misleading rounded zero.
            with localcontext() as context:
                context.rounding = ROUND_HALF_UP
                return format(Decimal(str(value)), '.2E')
        return _number(value, blank=blank, percent=percent) if _numeric(value) or value is None or value == '' else _text(value)

    def numeric(self, value, **formatting):
        return self.p(self.display(value, **formatting), 'numeric')

    def pairs(self, values):
        # Paragraphs split safely even for 2,000-character notes or identifiers.
        return self.p(' | '.join(f'{label}: {self.display(value, blank="Blank")}' for label, value in values), 'small')

    def overview(self, *, materials=False, include_project_details=True, project_report_title=None,
                 include_references=True, quote_scope=False, download_date=None):
        data = self.data
        if quote_scope:
            from .quote_schedule import append_scope_schedule_heading
            # Each quoted schedule already starts in its own PDF/page. A
            # conditional break here separates the estimate's keep-with-next
            # chain from the schedule heading. For a multi-page table that
            # strands the scope/estimate intro on an otherwise empty page.
            append_scope_schedule_heading(self, data['id'])
            return
        elif project_report_title:
            from .quote_schedule import append_project_report_title
            append_project_report_title(self, project_report_title)
        else:
            title = report_label(data['id'], True) if materials else data['title']
            style = self.styles['title']
            # Fit the uppercase scope inside the document frame, including its
            # standard six-point padding on each side.
            if materials:
                size = min(style.fontSize, (self.content_width - 12.1) / max(1, stringWidth(title, style.fontName, 1)))
                style = style.clone('scope-title', fontSize=size, leading=size * 1.2)
            self.story += [self.p('Current calculator snapshot', 'small'),
                           Paragraph(escape(title), style)]
        details = [[self.p(label, 'cell'), self.p(self.project_details.get(key) or 'Not recorded', 'cell')]
                   for key, label in (('project_no', 'Project No.'), ('client', 'Client'),
                                      ('site_address', 'Site Address'))]
        if include_project_details and not quote_scope:
            if download_date:
                details.append([self.p('Date', 'cell'), self.p(download_date, 'cell')])
            self.story.append(self.table(['Project details', 'Recorded value'], details,
                                         [self.content_width * .20, self.content_width * .80]))
            self.story.append(Spacer(1, 10))
        if project_report_title and not quote_scope:
            self.story.append(self.p(REPORT_SCOPES[data['id']] if materials else data['title'], 'section'))
        if materials and data['id'] != 'ductwork':
            basis = data['basis']
            if data['id'] == 'steel_vermiculite':
                basis = basis.replace('Published thickness and usable estimating thickness are reported separately.',
                                      'Material quantities retain the source estimating thickness.')
            self.story.append(self.p('Material quantities and summary', 'section'))
            if data['id'] != 'steel_vermiculite':
                self.story.append(self.p(basis))
        if data.get('assessment_scope') and not materials:
            self.story.append(self.p(data['assessment_scope'], 'small'))
        if data.get('assessment_receipt'):
            self.story.append(self.p(data['assessment_receipt'], 'small'))
        if data.get('assessment_notes') and not (materials and data['id'] == 'steel_intumescent'):
            self.story.append(self.p('Steel protection assessment basis', 'subheading'))
            # The embedded PDF font has no superscript minus glyph. Keep source
            # text intact and spell its reciprocal-metre unit legibly in PDFs.
            self.story.extend(self.p(note.replace('m⁻¹', '1/m'), 'small') for note in data['assessment_notes'])
        if data.get('application_notes') and not materials:
            heading = self.p('FyreWrap application notes', 'subheading')
            heading.keepWithNext = True
            self.story.append(heading)
            if data.get('application_summary_note'):
                self.story.append(self.p(data['application_summary_note'], 'small'))
            self.story.extend(self.p(note, 'small') for note in data['application_notes'])
        if materials and data['id'] not in {'steel_vermiculite', 'ductwork'}:
            self.story.append(self.p('Totals use available source results and can exclude unresolved quantities. Read each item status and the product order summary before ordering.', 'small'))
        if materials and include_references:
            references = []
            for item in data['rows']:
                for reference in item['report_references']:
                    if reference not in references:
                        references.append(reference)
            if references:
                self.story.append(self.p('Report', 'subheading'))
                self.story.append(self.report_links(references))

    def schedule_cells(self):
        """The public schedule columns and cells shared by PDF and Quote scope."""
        data = self.data
        rows = []
        for item in data['rows']:
            v = item['values']
            identity = str(item['line'])
            if data['id'] == 'ductwork':
                thickness, basis, area, bags, wrap, rolls = duct_schedule_outputs(item)
                thickness = self.display(thickness) + (' per layer' if basis == 'Per layer' else '')
                rows.append([self.p(identity, 'cell'), self.detail(v['C'] or 'Product missing', v['B']),
                    self.p(self.display(v['D']) + ' × ' + self.display(v['CM']), 'numeric'),
                    self.p(self.display(v['E']), 'cell'), self.p(thickness, 'numeric'), self.numeric(area),
                    self.numeric(bags), self.numeric(wrap), self.numeric(rolls), self.p(v['J'], 'cell')])
            elif data['id'] == 'steel_intumescent':
                rows.append([self.p(identity, 'cell'), self.p(v['AA'], 'cell'), self.p(v['A'], 'cell'),
                    self.detail(v['B'] or 'Product missing', v['C']), self.numeric(v['H']), self.numeric(v['D']),
                    self.numeric(v['O']), self.numeric(v['R']),
                    self.p(str(v['V']) + '; ' + str(v['W']), 'cell')])
            elif data['id'] == 'steel_vermiculite':
                section = self.p(v['F'], 'cell')
                if item.get('factor_selection'):
                    actual, selected = item['factor_selection']
                    section = self.detail(v['F'], f'Hp/A {actual} m⁻¹, table {selected:g} m⁻¹')
                if item.get('estimating_thickness_basis'):
                    dft = self.p(f"{v['P']:.1f}", 'numeric')
                elif pyrocrete60.is_product(v['B']) and _numeric(v['O']):
                    dft = self.p(f"{v['O']:.1f}", 'numeric')
                else:
                    dft = self.numeric(v['O'])
                rows.append([self.p(identity, 'cell'), self.p(v['AA'], 'cell'), self.p(v['A'], 'cell'),
                    self.p(v['B'] or 'Product missing', 'cell'), section,
                    self.numeric(v['I']), self.numeric(v['J']), dft])
            else:
                rows.append([self.p(identity, 'cell'), self.p(v['A'], 'cell'), self.p(v['B'], 'cell'),
                    self.p(v['C'] or 'Product missing', 'cell'), self.detail(v['D'],
                        'Length ' + self.display(v['F']) + ' m × Quantity ' + self.display(v['CJ'])),
                    self.p(UNAVAILABLE_RESULT if item.get('result_unavailable') else self.display(v['AN']) + ' / ' + self.display(v['AO']), 'numeric'), self.p(self.display(v['Z']), 'cell'),
                    self.numeric(v['AB']), self.numeric(v['AD']), self.numeric(v['AE']), self.numeric(v['AF']), self.numeric(v['AG']),
                    self.p('\n'.join(str(value) for value in (v['AR'], v['AS']) if _has_value(value)) or 'No calculated status returned', 'cell')])
        if data['id'] == 'ductwork':
            heads = ['Line', 'Product / duct mm', 'Length m × qty', 'FRL', 'Thickness mm', 'Duct m²', 'Net spray bags', 'Wrap m²', 'Roll eq.', 'Status / estimating basis']
            fractions = [.05, .16, .065, .085, .08, .085, .085, .085, .075, .23]
        elif data['id'] == 'steel_intumescent':
            heads = ['Line', 'Location', 'Item / mark', 'Product / member case', 'Period (min)', 'Critical °C', 'DFT (µm)', 'Area (m²)', 'Status']
            fractions = [.05, .12, .11, .16, .08, .08, .08, .08, .24]
        elif data['id'] == 'steel_vermiculite':
            heads = ['Line', 'Location', 'Item / mark', 'Product', 'Section', 'Quantity', 'Length (m)', 'Thickness (mm)']
            fractions = [.06, .15, .13, .17, .18, .08, .10, .13]
        else:
            heads = ['Line', 'Item / mark', 'Location', 'Product', 'Section', 'Design min / °C', 'Board stack mm', 'Total thickness mm', 'Box ref. m²', 'Net board m²', 'With waste m²', 'Sheets / line', 'Status']
            fractions = [.055, .075, .08, .10, .07, .07, .075, .08, .065, .07, .07, .065, .125]
        if heads[-1] in {'Status', 'Status / estimating basis'}:
            heads.pop()
            fractions.pop()
            for cells in rows:
                cells.pop()
        position = len(heads)
        heads.insert(position, 'Report')
        fractions.append(.15 if data['id'].startswith('steel_') else .12)
        fractions = [size / sum(fractions) for size in fractions]
        for cells, item in zip(rows, data['rows']):
            report = self.p(UNAVAILABLE_RESULT, 'cell') if item.get('result_unavailable') else self.report_links(item['report_references'])
            cells.insert(position, report)
        return heads, rows, fractions

    def schedule(self, *, portrait=False, quote_scope=False):
        if not quote_scope:
            for notice in self.data['quantity_notices']:
                self.story.append(self.p(notice, 'alert'))
            self.story.append(CondPageBreak(90))
            self.story.append(self.p('Full schedule', 'section'))
        if not self.data['rows']:
            self.story.append(self.p('No schedule inputs are entered.'))
            return
        heads, rows, fractions = self.schedule_cells()
        if portrait or quote_scope:
            # One table keeps every column alongside its item. Only rows flow
            # onto later portrait pages; no item is repeated in column bands.
            from .quote_schedule import quote_schedule_table
            self.story.append(quote_schedule_table(self, heads, rows,
                [self.content_width * size for size in fractions], self.height))
            return
        self.append_schedule_table(heads, rows, [self.content_width * size for size in fractions])

    def append_schedule_table(self, heads, rows, widths, *, portrait=False):
        table = self.table(heads, rows, widths, compact=True)
        # Allow long cells to split, but require space for a body line with its
        # padding. A one-point fragment can otherwise leave a header alone at
        # the bottom of the previous page before the row continues.
        table.splitInRow = 60 if self.data['id'] == 'steel_board' and not portrait else 20
        # Centre ordinary cells. For a cell taller than a complete page, start
        # at the top so ReportLab does not carry centring padding into otherwise
        # empty continuation pages. Horizontal alignment remains centred.
        for row_index, row in enumerate(rows, 1):
            if any(cell.wrap(widths[index] - 12, self.height)[1] > self.height - 180
                   for index, cell in enumerate(row)):
                table.setStyle(TableStyle([('VALIGN', (0, row_index), (-1, row_index), 'TOP')]))
        self.story.append(table)

    def extras(self):
        data = self.data
        if data['id'] == 'steel_board' and data['extra_rows']:
            self.story.append(PageBreak())
            for item in data['extra_rows']:
                self.story.append(self.p(f"Extra-board item {item['line']}", 'subheading'))
                self.story.append(self.pairs([(item['labels'][column], self.display(value, blank='Blank', percent=column == 'H'))
                                              for column, value in item['values'].items() if column != 'L']))

    def product_totals(self):
        data = self.data
        for notice in data['quantity_notices']:
            self.story.append(self.p(notice, 'alert'))
        summaries = [(summary, _material_rows(data['id'], summary)) for summary in data['summaries']
                     if not (data['id'] == 'ductwork' and summary['title'] in {
                         'Working spray yields', 'Penetration angles by size and location',
                         'Maxilite 60 mm boards and cut strips'})]
        summaries = [(summary, rows) for summary, rows in summaries if rows]
        if summaries and data['id'] != 'steel_vermiculite':
            heading = self.p('Final product and material summary', 'section')
            heading.keepWithNext = True
            self.story.append(heading)
        for index, value in enumerate(data.get('summary_notes', [])):
            # Only the pictured A8 note is omitted; A31/A35 guidance remains.
            if data['id'] == 'steel_board' and index == 0:
                continue
            self.note_block(_source_text(data['id'], 'BOARD SUMMARY', 'A8', value))
        unresolved = {}
        product_column = 'B' if data['id'] in {'steel_vermiculite', 'steel_intumescent'} else 'C'
        for item in data['rows']:
            if not item['complete']:
                product = _text(item['values'].get(product_column) or 'Product missing')
                unresolved[product] = unresolved.get(product, 0) + 1
        if unresolved:
            products = '; '.join(f'{product} ({count} schedule item(s))' for product, count in unresolved.items())
            self.story.append(self.p('Unresolved material requirements: ' + products +
                                     '. Review the schedule statuses for the missing quantities.', 'alert'))
        if any(item.get('quantity_incomplete') for summary, items in summaries for item in items):
            self.story.append(self.p('Quantities marked INCOMPLETE include only quantified requirements; unresolved items may increase them.', 'small'))
        if not summaries:
            self.story.append(self.p('No quantified material requirements are available.' if unresolved or data['extra_rows'] else
                                     'No materials are required by the current inputs.'))
            if data.get('board_net_steel_areas'):
                for note in [data['board_net_steel_areas']['basis'], *data['board_net_steel_areas']['notes']]:
                    self.story.append(self.p(note, 'small'))
        for summary, material_rows in summaries:
            if not (data['id'] == 'steel_vermiculite' and summary['title'] == 'Product order totals'):
                self.story.append(self.p(summary['title'], 'subheading'))
            if summary['note'] and data['id'] != 'steel_vermiculite':
                note = self.p(summary['note'], 'small')
                note.keepWithNext = True
                self.story.append(note)
            columns, labels = summary_display_columns(data, summary)
            if data['id'] == 'steel_vermiculite':
                # PDF presentation only: the raw projection and the shared
                # Excel export retain every source quantity and order field.
                columns = ['A', 'C', 'D', 'G']
                labels['G'] = 'Whole bags'
            fractions = [.40, .20, .20, .20] if data['id'] == 'steel_vermiculite' else [.22] + [.10] * (len(columns) - 1)
            # Normalize explicit width weights to avoid accumulated layout drift.
            widths = [self.content_width * value / sum(fractions) for value in fractions]
            rows = []
            for item in material_rows:
                formatted = []
                for column in columns:
                    value = summary_display_value(data, summary, item, column)
                    if data['id'] == 'ductwork' and summary['title'] == 'Product totals' and ((item['row'] < 11 and column in 'EFG') or (item['row'] == 11 and column == 'D')):
                        value = 'N/A'
                    incomplete = item.get('quantity_incomplete') and column in QUANTITY_COLUMNS[data['id']] and value != 'N/A'
                    if incomplete:
                        value = item['available_quantities'].get(column, value)
                        if isinstance(value, str) and value.upper().startswith('INCOMPLETE'):
                            value = None
                        formatted.append(self.rich(escape(self.display(value, blank='-')) + ' <font size="5.5">INCOMPLETE</font>', 'numeric'))
                    else:
                        formatted.append(self.numeric(value, blank='-', percent=data['id'] in {'steel_vermiculite', 'steel_intumescent'} and column == 'F') if _numeric(value) else self.p(self.display(value, blank='-'), 'cell'))
                rows.append(formatted)
            from .quote_schedule import fitted_column_widths
            headings = [labels[column] for column in columns]
            widths = fitted_column_widths([self.p(heading, 'head') for heading in headings], rows, widths)
            material_table = self.table(headings, rows, widths, compact=True)
            material_table.setStyle(TableStyle([('LEFTPADDING', (0, 0), (-1, -1), 2),
                                               ('RIGHTPADDING', (0, 0), (-1, -1), 2)]))
            # Keep the steel counting basis with its table instead of orphaning
            # the explanation on a nearly empty continuation page.
            if data.get('board_net_steel_areas'):
                material_table.keepWithNext = True
            self.story.append(material_table)
            if data.get('board_net_steel_areas'):
                areas = data['board_net_steel_areas']
                for note in [areas['basis'], *areas['notes']]:
                    self.story.append(self.p(note, 'small'))
            if data['id'] != 'ductwork':
                for product, basis, interpretation in summary.get('qualifications', []):
                    self.story.append(self.pairs([(str(product), value) for value in (basis, interpretation) if _has_value(value)]))
            self.story.append(Spacer(1, 9))

def calculator_schedule_table(data):
    """Expose the actual PDF headings and visible text to the Quote editor."""
    _register_fonts()
    heads, rows, _ = _ScheduleReport(data).schedule_cells()
    # Markup here is authored by the renderer; user values are already escaped.
    # Decode entities only after removing tags so literal user <...> survives.
    def visible_text(cell):
        markup = re.sub(r'<br\s*/?>', '\n', cell.text)
        return unescape(re.sub(r'<[^>]*>', '', markup))
    return {'headers': heads, 'rows': [[visible_text(cell) for cell in row] for row in rows]}


def build_calculator_report(calculator_id, inputs=None, *, project_details=None, company=None, include_project_details=True, project_report_title=None, report_footer=None, portrait=True, quote_scope=False, scope_intro=None, return_story=False):
    """Return the full schedule only; reading a draft never saves it."""
    return _build_calculator_pdf(calculator_id, inputs, materials=False, project_details=project_details, company=company,
                                 include_project_details=include_project_details, project_report_title=project_report_title, report_footer=report_footer,
                                 portrait=portrait, quote_scope=quote_scope, scope_intro=scope_intro, return_story=return_story)


def build_calculator_summary_report(calculator_id, inputs=None, *, project_details=None, company=None, include_project_details=True, project_report_title=None, include_references=True, report_footer=None):
    """Return material quantities, pooled summaries and extra-board allowances."""
    return _build_calculator_pdf(calculator_id, inputs, materials=True, project_details=project_details, company=company,
                                 include_project_details=include_project_details, project_report_title=project_report_title,
                                 include_references=include_references, report_footer=report_footer)


def _build_calculator_pdf(calculator_id, inputs, *, materials, project_details=None, company=None, include_project_details=True, project_report_title=None, include_references=True, report_footer=None, portrait=True, quote_scope=False, scope_intro=None, return_story=False):
    data = project_calculator_report(calculator_id, inputs)
    _register_fonts()
    logo = company_logo(company)
    # All generated schedules and product summaries use portrait A4. The
    # legacy portrait argument remains accepted for saved callers.
    page_size = A4
    width, height = page_size
    report = _ScheduleReport(data, project_details, page_size, margin=36 if return_story else _MARGIN)
    from .quote_schedule import configure_quote_schedule
    configure_quote_schedule(report)
    if scope_intro:
        from .quote_schedule import append_scope_intro
        append_scope_intro(report, scope_intro)
    data = report.data
    schedule_header = ''
    if not (materials or quote_scope or project_report_title or report_footer):
        schedule_header = 'DUCT SCHEDULE' if calculator_id == 'ductwork' else 'STEEL SCHEDULE'
    download_date = pdf_download_date() if schedule_header and include_project_details else None
    report.overview(materials=materials, include_project_details=include_project_details, project_report_title=project_report_title,
                    include_references=include_references, quote_scope=quote_scope, download_date=download_date)
    if data.get('assessment_notes') and not quote_scope:
        # Assessment evidence can occupy several pages. Start its quantities
        # on a fresh page so neither a section title nor table header is left
        # alone beneath the basis. Unaffected report pagination stays intact.
        report.story.append(PageBreak())
    if materials:
        report.product_totals()
        report.extras()
    else:
        report.schedule(portrait=True, quote_scope=quote_scope)
    # A final spacer can overflow an otherwise complete summary onto a page
    # containing only its header and footer. It carries no report content.
    while report.story and isinstance(report.story[-1], Spacer):
        report.story.pop()
    if return_story:
        return report.story
    report_title = 'Material quantities and summary' if materials else 'Full schedule'
    output = BytesIO()
    # SimpleDocTemplate's frame adds 6 pt padding. Embedded tables use the
    # visible margin as their full width, so reserve that padding outside it.
    frame_margin = _MARGIN - 6 if quote_scope else _MARGIN
    document = SimpleDocTemplate(output, pagesize=page_size, leftMargin=frame_margin, rightMargin=frame_margin,
        topMargin=91, bottomMargin=43, pageCompression=1, title='CLASSIFIRE - ' + data['title'] + ' - ' + report_title,
        author='CLASSIFIRE', subject=report_title)

    def decorate(canvas, doc):
        canvas.saveState()
        title = schedule_header if doc.page == 1 else ''
        _company_header(canvas, logo, width, height, _MARGIN,
                        title, label_below_logo=True, company=company,
                        centered_title_color=brand_accent() if title else None)
        if quote_scope:
            # The assembled quotation supplies the only page-number sequence.
            canvas.restoreState()
            return
        canvas.setStrokeColor(_LINE)
        canvas.line(_MARGIN, 32, width - _MARGIN, 32)
        canvas.setFont(FONT_REGULAR, 7)
        canvas.setFillColor(_MUTED)
        canvas.drawString(_MARGIN, 20, report_footer or report_label(calculator_id, materials))
        canvas.drawRightString(width - _MARGIN, 20, f'Page {doc.page}')
        canvas.restoreState()

    document.build(report.story, onFirstPage=decorate, onLaterPages=decorate, canvasmaker=document_canvas)
    return output.getvalue()
