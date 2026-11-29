"""Public Technical Library wording; source documents and record identities retain their text."""
import re

from .technical_brand_presentation import manufacturer_names, order_boss_configuration_fields, public_promat_wrap_fields
from .firefly_steel_presentation import firefly_structural_fields
from .firefly_wrap_presentation import firefly_wrap_fields
from .technical_discovery import SNAP_FILTER_SOURCE
from .technical_rating_fields import separate_rating_fields
from .library_opening_types import project_opening_types
from .technical_service_instructions import present_service_instructions


_PVC_CAVEAT = re.compile(
    r'Confirm pipe wall thickness against FCO3520 Table \d+; the printed 50 mm PVC range is unclear\.[ \t]*')
_REPORT_REFERENCE = re.compile(r'\bTable 3 of ([A-Z]{2,}[- ]?\d+[A-Z0-9-]*)\b')
_FLOOR_SUPPORT = re.compile(
    r'Keep the stack straight below the floor\. Support the pipe above it within 500 mm along the service, '
    r'with a second support about 1,000 mm from the first where required\.'
    r'(?: See FCO3520 Rev D, Table (?:[6-9]|10)\.)?[ \t]*')
_SNAP_SENTENCES = (
    'Apply the specified annular seal at the top of the slab in accordance with FCO3520.',
    'Apply the specified annular seal at both wall faces in accordance with FCO3520.',
    'Refer to Table 4 of FCO3520 for the general fixing requirements (excl. HDPE pipes).',
    'Refer to Table 5 of FCO3520 for the general fixing requirements with HDPE pipes.',
    'Support the pipe above the slab and keep the stack straight beneath the slab in the assessed configuration.',
    'Support the stack above the slab.',
)
_SNAP_SENTENCE = re.compile(r'(?:' + '|'.join(map(re.escape, _SNAP_SENTENCES)) + r')[ \t]*')
_GULLY_INSTRUCTION = 'Use a P-trap, 4-way gully or gully trap on the exposed side'
_STANDALONE_REPORT_PAGE = {'report page', 'report pages', 'pdf page', 'pdf pages'}
_BOSS_2212_SPECIMEN_NOTE = 'The specimen also achieved RSIF of 24 minutes.'
_ALLPROOF_PIPE_ENDS = re.compile(
    r"(?:Allproof describes the manual[’']s pipe testing as capped on the fire side and open on the non-fire side\. "
    r"Use the row-specific construction, dimensions and fixing detail with the cited report\."
    r"|The manual describes the test end conditions as capped on the fire side and open on the non-fire side\.)"
    r"(?=\s|$)")
_SELECTED_REPORT_PAGES = re.compile(
    r'^Selected configuration: [A-Z]{2,}\s*\d[\w.-]*'
    r'(?:\s+(?:Rev|Issue|R)\s*\d?[\w.-]+)?\s+pp?\.?\s*'
    r'\d+(?:\s*[-–]\s*\d+)?(?:\s*,\s*\d+(?:\s*[-–]\s*\d+)?)*'
    r'\.(?=\s|$)[ \t]*', re.M | re.I)


def _value(value, snap, reports):
    # A relative reference ("Table 3 of this report") can be the sole identifier
    # of a tested condition. Only shorten a reference with an actual report ID.
    result = value
    if 'Table 3 of ' in value:
        result = _REPORT_REFERENCE.sub(
            lambda match: match[1] if any(re.match(re.escape(match[1]) + r'\b', report) for report in reports)
            else match[0], result)
    if 'the printed 50 mm PVC range is unclear.' in result:
        result = _PVC_CAVEAT.sub('', result)
    if snap:
        result = _FLOOR_SUPPORT.sub('', result)
        result = _SNAP_SENTENCE.sub('', result)
        result = result.replace(_GULLY_INSTRUCTION + ', with the pipe supported above the slab.', _GULLY_INSTRUCTION + '.')
    if result == value:
        return value
    result = re.sub(r'[ \t]+(?=\r?$)', '', result, flags=re.M)
    return re.sub(r'(\r?\n)(?:[ \t]*\r?\n){2,}', r'\1\1', result).strip()


def public_prose_fields(record):
    """Return public field values without mutating fields, tables, links or captions."""
    manufacturers = manufacturer_names(record)
    snap = (record.get('source_label') == SNAP_FILTER_SOURCE
            or bool(manufacturers & {'snap', 'snap fire systems'}))
    original = record.get('fields', [])
    boss_2212_27 = manufacturers == {'boss'} and any(
        field['label'] == 'ID' and field.get('value', '').strip() == 'BF-2212-27' for field in original)
    reports = [line.strip() for field in original if field['label'] == 'Report Number'
               for line in field.get('value', '').splitlines()]
    reports.extend(record.get('filter_values', {}).get('report', []))
    fields = []
    for field in original:
        if (field['label'].strip().casefold() in _STANDALONE_REPORT_PAGE
                and not any(field.get(key) for key in ('table', 'tables', 'table_links', 'images'))):
            continue
        if field['label'] in {'ID', 'Report Number', 'Diagrams & Figures'}:
            fields.append(field)
            continue
        value = field.get('value', '')
        public = ('\n'.join(project_opening_types(record, value.splitlines()))
                  if field['label'] == 'Type' else _value(value, snap, reports))
        if boss_2212_27 and field['label'] == 'Service Size / Configuration' and _BOSS_2212_SPECIMEN_NOTE in public:
            # The selected system rating is 15 minutes. Keep the conflicting specimen note in the source.
            public = '\n'.join(line for line in public.splitlines() if line.strip() != _BOSS_2212_SPECIMEN_NOTE)
        if field['label'] == 'Install Notes' and 'allproof' in manufacturers:
            public = _ALLPROOF_PIPE_ENDS.sub('', public).strip()
            if not public and not any(field.get(key) for key in ('table', 'tables', 'table_links', 'report_links', 'images')):
                continue
        if field['label'] == 'Source Options':
            public = _SELECTED_REPORT_PAGES.sub('', public).strip()
            if not public and not any(field.get(key) for key in ('table', 'tables', 'table_links', 'images')):
                continue
        fields.append(field if public == value else {**field, 'value': public})
    if manufacturers == {'boss'}:
        if boss_2212_27:
            fields = separate_rating_fields(fields)
        return order_boss_configuration_fields(fields)
    if manufacturers == {'promat'}:
        return public_promat_wrap_fields(fields)
    if 'trafalgar' in manufacturers:
        return present_service_instructions(fields)
    return firefly_wrap_fields(record, firefly_structural_fields(record, fields))
