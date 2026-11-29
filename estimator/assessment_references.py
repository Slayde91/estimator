"""Row-specific assessment captions, separate from calculation and source bytes.

Only reviewed assessment URLs are eligible. Product manuals are never promoted
to report authority. A missing report stays explicit instead of being guessed.
"""

from functools import lru_cache
import json
import math
import re

from .catalog import ROOT
from .library_report_links import report_href
from . import pyrocrete60


_PUBLIC = {
    'FC18580-01-01': ('steel_intumescent', 'Nullifire SC902 — FC18580-01-01, 20 March 2024'),
    'FAR4853 Issue 3': ('steel_vermiculite', 'MONOKOTE solid steel assessment FAR4853'),
    'FAR4856 Issue 2': ('steel_vermiculite', 'MONOKOTE hollow steel assessment FAR4856'),
    'FAS230196 RIR3.2': ('ductwork', 'CAFCO 300 horizontal and vertical duct assessment FAS230196 RIR3.2'),
    'FC17299-01-1': ('ductwork', 'FyreWrap external-fire duct assessment FC17299'),
    'FCO3226 Rev F': ('ductwork', 'FyreWrap internal-fire duct assessment FCO3226'),
    'FAS200445 R2.0': ('steel_board', 'COREX structural steel assessment FAS200445 R2.0'),
    'FC15555-01-03': ('steel_board', 'PROMATECT 100 and 250 — FC15555-01-03, 13 August 2025'),
    'FAS230021 RIR1.4': ('steel_board', 'PROMATECT-XS — FAS230021 RIR1.4, 20 February 2025'),
    'FC13107-01-05': ('steel_vermiculite', 'CAFCO 300 steel assessment FC13107-01-05, 8 July 2025'),
    'FC21286-01-01': ('steel_vermiculite', 'MANDOLITE CP2 steel assessment FC21286-01-01, 22 December 2025'),
    'FAR3541 Issue 7': ('steel_vermiculite', 'FENDOLITE MII steel assessment FAR3541 Issue 7, 7 October 2025'),
    'FC15909-01-03': ('ductwork', 'MONOKOTE duct assessment FC15909-01-03, 24 February 2026'),
}
_KINDS = {'Fire assessment', 'Assessment report', 'Fire assessment — thickness authority'}


@lru_cache(maxsize=1)
def _links():
    sections = json.loads((ROOT / 'data' / 'calculator_documents.json').read_text(encoding='utf-8-sig'))['sections']
    return {label: next((document.get('url') for document in sections[section]
                       if document.get('title') == title and document.get('kind') in _KINDS), None)
            for label, (section, title) in _PUBLIC.items()}


def _reference(label):
    # Exact editions stay distinct: only a source evaluated under the reviewed
    # current report gets its URL. Historic captions are never silently relabelled.
    return {'label': label, 'url': report_href(label, _links().get(label), user_authored=True)}


def _references(labels):
    return [_reference(label) for label in dict.fromkeys(labels)]


def saved_report_references(calculator_id, caption):
    """Resolve exact report numbers stored in an inspection row snapshot."""
    return [_reference(label) if _PUBLIC.get(label, (None,))[0] == calculator_id else {'label': label, 'url': None}
            for label in caption.split(' | ')]


UNAVAILABLE_RESULT = 'N / A'


def pyrocrete_schedule_result(engine, row):
    # Schedule Z is the evaluated line number used to address the calculation engine.
    return engine.pyrocrete_result(int(engine.value('SCHEDULE', f'Z{row}')) + 2)


def pyrocrete_estimate_label(result):
    labels = []
    if pyrocrete60.is_upper_factor(result):
        labels.append('next higher factor')
    if pyrocrete60.is_user_corrected(result):
        labels.append('user correction')
    return ' and '.join(labels)


def schedule_result_available(calculator_id, engine, row):
    """Check the applicable schedule result, independently of pooled orders."""
    def positive(value):
        return type(value) in (int, float) and math.isfinite(value) and value > 0

    if calculator_id in {'steel_vermiculite', 'steel_intumescent'}:
        if positive(engine.value('SCHEDULE', f'O{row}')):
            return True
        return (calculator_id == 'steel_vermiculite' and pyrocrete60.is_product(engine.value('SCHEDULE', f'B{row}'))
                and positive(engine.value('SCHEDULE', f'P{row}')))
    if calculator_id == 'steel_board':
        # The workbook returns a stack such as "20+15", or a review message.
        stack = str(engine.value('CALCULATOR', f'Z{row}')).strip()
        return (re.fullmatch(r'\d+(?:\.\d+)?(?:\s*\+\s*\d+(?:\.\d+)?)*', stack) is not None
                and all(positive(float(layer)) for layer in stack.split('+')))
    if calculator_id == 'ductwork':
        if engine.value('CALCULATOR', f'BD{row}') == 3:
            return (positive(engine.value('PRODUCT SETTINGS', 'B96'))
                    and positive(engine.value('CALCULATOR', f'O{row}')))
        return positive(engine.value('CALCULATOR', f'L{row}'))
    raise ValueError(f'Unknown schedule calculator: {calculator_id}')


def steel_calculation_note(calculator_id, engine, row, available):
    """Turn evaluated diagnostics into short input guidance, without exposing source citations."""
    board = calculator_id == 'steel_board'
    sheet = 'CALCULATOR' if board else 'SCHEDULE'
    cell = lambda col: str(engine.value(sheet, f'{col}{row}') or '').casefold()
    if calculator_id == 'steel_vermiculite' and pyrocrete60.is_product(cell('B')):
        result = pyrocrete_schedule_result(engine, row)
        if result.calculator_note or not available:
            return result.calculator_note
    state = cell('AR' if board else 'W')
    if available and (state.startswith('quantified') and 'held' not in state or state == 'cladding estimate'):
        return ''
    missing = getattr(engine, 'all_required_missing_by_row', {}).get(row, ())
    if missing:
        return 'Complete ' + ', '.join(missing[:3]) + (' and the remaining required fields.' if len(missing) > 3 else '.')
    if available:
        if 'area' in state or 'girth' in state or 'length' in state:
            return 'Enter the coating area, or check quantity, length and exposed perimeter.'
        if 'numeric range' in state:
            return 'Check the quantity, dimensions and units. The material quantity exceeds the supported range.'
        if any(word in state for word in ('kit', 'component', 'density', 'yield', 'quantity settings')):
            return 'Verify the selected product’s pack size, yield and component settings to calculate quantities.'
        return ''
    status = cell('AI' if board else 'V')
    # These detail columns may contain assessment numbers or page/table locations.
    # Use them only to identify the cause, never copy their text to the public note.
    detail = (cell('BR') or cell('AS') or status) if board else cell('Y').removeprefix(status + '. ')
    reason = detail.split('. ', 1)[0]
    if 'data unavailable' in status or any(term in reason for term in ('not installed','integrity validation','unavailable dataset','source file missing')):
        return 'Install or restore the reviewed assessment data for the selected product.'
    if board and reason == 'no source table for this temperature / duration':
        return 'The calculator has no reviewed thickness table for this member type, critical temperature and fire period.'
    if board and any(term in reason for term in ('layer','stock','stack')):
        return 'Check the layer preference and available board thicknesses for this member.'
    if 'input calculation' in status:
        return 'Check the Steel ID, exposed sides and input dimensions used to calculate the section factor.'
    if 'product' in status and 'unsupported' in status:
        return 'Select an assessed steel protection product.'
    if 'source review' in status or 'blocked' in status:
        return 'Obtain verified assessment data for this combination before selecting a thickness.'
    if 'exact factor' in status or 'lookup policy' in status:
        return 'Check the section factor against a published row and verify the selected lookup policy.'
    if 'factor out of range' in status or 'section factor is outside' in reason:
        return 'Verify the section factor and exposed perimeter against this product’s assessed range.'
    if 'positive factor' in status or 'positive section factor' in reason or 'positive a/v' in reason:
        return 'Enter a verified positive section factor in the units of the selected input method.'
    if 'temperature' in status or 'temperature' in reason and ('exact' in reason or 'outside' in reason):
        return 'Check the specified critical temperature against the assessed temperatures for this member.'
    if 'frl' in status or 'fire period' in reason and 'range' in reason:
        return 'Check that this product covers the specified fire period for this member and exposure.'
    if 'not published' in status or 'table cell' in reason:
        return 'No thickness is published for this combination. Verify an assessed alternative with the manufacturer.'
    if 'family' in reason or 'geometry' in reason or 'section id' in reason:
        return 'Check the Steel ID, section family and member dimensions against the actual steelwork.'
    if 'case' in status or 'exposure' in reason or 'sided' in reason:
        return 'Check the beam or column selection and the number of exposed sides against the assessed cases.'
    if 'excluded' in status and 'above' in status:
        return 'Check the required thickness against the assessed maximum for the selected steel member.'
    if 'thickness limit' in status:
        return 'Verify an assessed coating system for the required dry film thickness on this member.'
    if board:
        return 'Verify the Steel ID, member dimensions, fixing arrangement and board layer selection.'
    return 'Verify the selected product, member case and section factor for the specified fire period.'


def schedule_report_references(calculator_id, engine, row):
    """Read the evaluated row under its caller's existing evaluation lock."""
    sheet = 'SCHEDULE' if calculator_id in {'steel_vermiculite', 'steel_intumescent'} else 'CALCULATOR'
    value = lambda column: engine.value(sheet, f'{column}{row}')
    product = str(value('B' if sheet == 'SCHEDULE' else 'C') or '')
    if calculator_id == 'steel_intumescent':
        product = product or str(engine.value('SETTINGS', 'D6') or '')
    if calculator_id == 'steel_vermiculite' and pyrocrete60.is_product(product):
        return [{'label': pyrocrete60.REPORT, 'url': None}]
    source = str(value('X' if sheet == 'SCHEDULE' else 'AQ' if calculator_id == 'ductwork' else 'AT') or '')
    # Identify the current Perlifoc authority even when an unsupported lookup
    # leaves X blank. This caption never authorises a thickness or quantity.
    # The publisher lists FC21278-01-1 but offers no public report download;
    # retain plain text rather than linking an internal copy or another edition.
    if calculator_id == 'steel_vermiculite' and product.casefold() == 'perlifoc hp eco+':
        return _references(['FC21278-01-1'])
    if not product or not source:
        return []
    if calculator_id == 'ductwork' and product.casefold() == 'fyrewrap':
        direction = str(value('H') or '').casefold()
        if direction == 'internal':
            return _references(['FCO3226 Rev F'])
        if direction in {'external', 'stair pressurisation', 'other pressurisation'}:
            return _references(['FC17299-01-1'])
        if direction == 'both':
            return _references(['FC17299-01-1', 'FCO3226 Rev F'])
        return []
    # The MONOKOTE workbook's open-section tables were reviewed against FAR4853;
    # its closed-section route is replaced by the reviewed FAR4856 dataset.
    if calculator_id == 'steel_vermiculite' and product.casefold() in {'monokote mk-6 hy', 'monokote z106'}:
        return _references(['FAR4856 Issue 2' if str(value('C') or '').casefold() == 'hollow - 4 sides' else 'FAR4853 Issue 3'])
    if calculator_id == 'steel_board' and product.casefold() == 'trafalgar corex':
        # COREX section/general tables and stock rules share the explicitly
        # recorded assessment in SETTINGS D23:D31. AT retains the page locator.
        return _references(['FAS200445 R2.0'])
    if (calculator_id == 'steel_board' and product.casefold() == 'promatect-xs'
            and source.casefold().startswith('xs p')
            and str(engine.value('PRODUCTS', 'G9') or '').strip() == 'FAS230021'):
        # The public RIR identifies its underlying FAS230021 R1.4 assessment.
        # Keep the source-family guard; this link does not expand lookup scope.
        return _references(['FAS230021 RIR1.4'])
    compact = re.sub(r'[^a-z0-9]', '', source.casefold())
    candidates = [
        ('fc185800101', 'FC18580-01-01'), ('fc2057101c1', 'FC20571/01/C1'),
        ('fc21221011c1', 'FC21221-01-1-C1'), ('fc21278011', 'FC21278-01-1'),
        ('far3541i6', 'FAR3541 Issue 6'), ('far3541issue6', 'FAR3541 Issue 6'),
        ('far3541issue7', 'FAR3541 Issue 7'),
        ('fc131070105', 'FC13107-01-05'), ('fc212860101', 'FC21286-01-01'),
        ('fc159090103', 'FC15909-01-03'),
        ('fc15909012', 'FC15909-01-2'), ('fas230196rir32', 'FAS230196 RIR3.2'),
        ('fc155550103', 'FC15555-01-03'), ('fas200445r20', 'FAS200445 R2.0'),
    ]
    labels = [label for token, label in candidates if token in compact]
    return _references(labels or ['Assessment not identified in source'])


def report_reference_text(references, *, urls=False):
    return ' | '.join(reference['label'] + (f" ({reference['url']})" if urls and reference.get('url') else '')
                      for reference in references)
