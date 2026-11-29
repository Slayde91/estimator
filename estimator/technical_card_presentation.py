"""The three public card lines, built from the selected Technical Library item."""

import re

from .firefly_floor_presentation import selected_floor
from .technical_configuration_text import clean_configuration_text, concise_ceiling_description
from .technical_description_text import flow_description
from .technical_discovery import present_frl_text
from .technical_display import readable_technical_text
from .technical_field_layout import classified_fields
from .technical_frl_presentation import compact_frl_wording
from .technical_physical_fields import complete_physical_fields
from .technical_prose import public_prose_fields
from .technical_rating_fields import split_rating
from .technical_report_items import without_report_items
from .technical_table_navigation import field_tables


_EMPTY = {'', '-', '—', 'n/a', 'none', 'unknown', 'not specified', 'not recorded'}
_SIZE_FIELD = 'Service Size / Configuration'
_NUMBER = r'\d+(?:\.\d+)?'
_DIAMETER = re.compile(rf'^Diameter\s+(.+?)(?:\.\s*Min(?:imum|\.) diameter\s+({_NUMBER})\s*mm\.?\s*'
                       rf'Max(?:imum|\.) diameter\s+({_NUMBER})\s*mm\.?)?$', re.I)
_SIZE_LABEL = re.compile(r'^(?:pipe size|service size\s*/\s*condition)\s*:\s*', re.I)
_ANCILLARY = re.compile(r'(?:;\s*|\.\s+)(?:fitting allowed|assessed pipe wall thickness|'
                        r'nominal pipe wall|penetration hole|opening(?=\s+\d)|(?:twrap|servowrap) length|'
                        r'wrap requirement|steel ties on wrap)\b', re.I)
_SCHEDULE = re.compile(r'\n\s*[•●▪]')
_PIPE_SIZE = re.compile(rf'^(?P<size>{_NUMBER}\s*mm nominal) pipe\. Stack or floor waste\b', re.I)
_ANNULAR_GAP_STEP = re.compile(rf'^(?:1\.\s*)?Annular gap\s*[-–]\s*min\.\s*({_NUMBER})\s*mm,\s*'
                              rf'max\.\s*({_NUMBER})\s*mm\.(?:\s|$)', re.I)
_BONDECK = re.compile(r'\bbondeck\b', re.I)


def bondek(value):
    return _BONDECK.sub('Bondek', value) if 'bondeck' in value.casefold() else value


def _parts(values, separator=', ', *, keep_unknown=False):
    if isinstance(values, str):
        values = values.splitlines()
    result = []
    for value in values or ():
        text = ' '.join(value.lstrip(' \t•').split())
        if text and (keep_unknown or text.casefold() not in _EMPTY) and text not in result:
            result.append(text)
    return separator.join(result)


def _size(value):
    """Read the service's own size. Opening, wrap and fitting measurements have separate fields."""
    lines = [line.strip() for line in value.splitlines() if line.strip()]
    if not lines:
        return ''
    match = _DIAMETER.fullmatch(lines[0])
    if match:
        size, minimum, maximum = match.groups()
        if minimum and float(minimum) and re.match(r'up to\b', size, re.I):
            size = f'{minimum} mm' if float(minimum) == float(maximum) else f'{minimum}–{maximum} mm'
        return size.rstrip('.')
    size = _SIZE_LABEL.sub('', _ANCILLARY.split(value, maxsplit=1)[0])
    if match := _PIPE_SIZE.match(size):
        return match['size']
    # A schedule may specify different pipe gauges or a separate maximum for each
    # cable in a bundle. Only use its heading when it states an overall bound.
    schedule = _SCHEDULE.split(size, maxsplit=1)
    if len(schedule) == 2:
        heading = ' '.join(schedule[0].split()).rstrip(':.')
        if re.search(r'\bup to\s+(?:DN|NB|\d)', heading, re.I):
            return re.sub(r',?\s+with min\. wall thickness$', '', heading, flags=re.I)
    size = _parts(flow_description(size, service_configuration=True), ' ').rstrip('.')
    # Long descriptions are typically whole assessed configurations. A fragment
    # or one member's diameter would misidentify the rest of the assembly.
    return size if len(size) <= 160 else 'See service configuration'


def _service_with_size(service, size):
    # A beam designation or a complete pipe description can already contain the entire other field.
    if not size:
        return service
    if not service:
        return size
    def contains(text, phrase):
        return bool(re.search(r'(?<!\w)' + re.escape(phrase) + r'(?!\w)', text, re.I))
    if contains(service, size):
        return service
    if contains(size, service):
        return size
    return f'{service} · {size}'


def _service(values):
    raw = values.get('Service') or values.get('Services', '')
    if '\nSize (NB) nom. outer diameter' in raw:
        # Older records embed a gauge schedule in the service field itself.
        name, schedule = raw.split('\n', 1)
        sizes = re.findall(r'^(\d+)\s*NB\s+OD\b', schedule, re.I | re.M)
        if sizes:
            return f'{name} · NB ' + ', '.join(sizes)
    if '\nNOTE:\n' in raw:
        raw = ' '.join(raw.partition('\nNOTE:\n')[0].split())
    return _parts(raw) or _parts(values.get('Category'))


def _variant_qualifiers(data, key, fields):
    """Carry the discriminating, source-row-specific facts through to the standard card."""
    entry = data.get('_technical_variant_display', {}).get(key)
    if not entry or not entry[1]:
        return []
    by_label = {field['label']: field for field in fields}
    result = []
    for label, index, column in entry[1]:
        tables = field_tables(by_label.get(label, {}))
        if index >= len(tables) or column not in tables[index]['columns']:
            continue
        table = tables[index]
        position = table['columns'].index(column)
        value = _parts([row[position] for row in table['rows'] if len(row) > position], ' / ')
        if value:
            result.append(f'{column}: {value}')
    return result


def technical_card_lines(data, key):
    """Project the identity, barrier/rating and products/reports from the public record."""
    record = data['_technical_public_records'][key]
    facets = {**record.get('filter_values', {}), **data.get('_technical_discovery', {}).get(key, {})}
    fields = public_prose_fields(record)
    variant = data.get('_technical_variant_display', {}).get(key)
    code = (data.get('_technical_public_ids', {}).get(key) or (variant[2].get('source_code') if variant else '')
            or record.get('source_code', ''))
    fields = complete_physical_fields(fields, {**record, 'source_code': code}, facets,
                                      data.get('_technical_selector_constructions', {}).get(key, ()))
    values = clean_configuration_text({field['label']: field.get('value', '').strip()
                                       for field in classified_fields(fields, facets)})
    code = code or values.get('ID') or values.get('System')
    manufacturer = _parts(facets.get('manufacturer'), ' / ') or _parts(values.get('Manufacturer'))
    service = _service(values)
    size = readable_technical_text(_size(values.get(_SIZE_FIELD, '')))
    description = _service_with_size(service, size)
    if not code and not description and not manufacturer:
        return {name: record.get(name, '') for name in ('title', 'subtitle', 'summary')}
    title = _parts([code or '', manufacturer, description], ' — ')

    floor = selected_floor(record)
    barrier = (floor.heading if floor else _parts(values.get('Barrier Construction'), ' ')
               or _parts(facets.get('substrate'), ' / ') or _parts(values.get('Barrier Type')))
    barrier = readable_technical_text(concise_ceiling_description(without_report_items(barrier)))
    orientation = _parts(facets.get('orientation'), ' / ') or _parts(values.get('Orientation'), ' / ')
    rating = values.get('FRL') or values.get('Blank Seal FRL') or _parts(facets.get('frl'), ' / ')
    rating = present_frl_text(compact_frl_wording(split_rating(rating)[0]), rating=True,
                              source_label=record.get('source_label'))
    rating = _parts(rating, ' · ', keep_unknown=True)
    qualifiers = _variant_qualifiers(data, key, fields)
    if values.get('Installation Configuration'):
        qualifiers.insert(0, readable_technical_text(_parts(values['Installation Configuration'])))
    # FAS190236 V17 has two installation options with the same service, barrier
    # and rating. Their opening limits are recorded in the installation steps.
    if code == 'V17' and 'FAS190236' in facets.get('report', ()):
        gap = _ANNULAR_GAP_STEP.match(values.get('Installation Details', ''))
        if gap:
            qualifiers.append(f'Annular gap {gap[1]}–{gap[2]} mm')
    subtitle = _parts([barrier, *qualifiers, orientation, ('FRL ' + rating) if rating else ''], ' · ')
    products = readable_technical_text(_parts(values.get('System Products')))
    reports = _parts(values.get('Report Number')) or _parts(facets.get('report'))
    summary = _parts([products, reports], ' · ')
    return {'title': bondek(title), 'subtitle': bondek(subtitle), 'summary': bondek(summary)}
