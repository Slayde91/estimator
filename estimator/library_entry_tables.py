"""Remove selected rows when the entry already states their complete installation conditions."""
import re

from .installation_step_references import firewall_fixing_instruction
from .substrate_fixing_steps import substrate_fixing_steps
from .technical_configuration_text import BARRIER, SERVICE_SIZE, same_words
from .technical_field_layout import order_technical_fields
from .technical_table_navigation import field_tables
from .technical_table_presentation import _remove_table


_FIELD_COLUMNS = {
    'type of wall': BARRIER, 'approved walls': BARRIER, 'reviewed wall construction': BARRIER,
    'ceiling construction': BARRIER, 'supporting floor construction': BARRIER,
    'supporting wall construction': BARRIER, 'min. fyreflex depth': 'Seal Depth / Fillet Size',
    'frl': 'FRL', 'source frl': 'FRL', 'max opening size': 'Maximum Opening Size',
    'base aperture limit': 'Maximum Opening Size', 'service type': 'Service',
    'service configuration': SERVICE_SIZE, 'service detail': SERVICE_SIZE, 'service wrap': 'Service Wrap',
    'twrap length': 'Service Wrap', 'twrap/servowrap length': 'Service Wrap', 'twrap': 'Service Wrap',
    'local protection': 'Local Protection', 'maxilite': 'Local Protection', 'board': 'Local Protection',
}
_LAYER_PAIRS = (
    ('1st layer twrap length', '2nd layer twrap length'),
    ('twrap / first layer', 'second twrap layer'),
    ('1st layer twrap', '2nd layer twrap'),
)


def _other_host_table(owner, index, table, values, evidence):
    host = values.get(BARRIER, '').casefold()
    columns = [c.casefold() for c in table['columns']]
    rows = table['rows']
    if not rows:
        return False
    if (owner['label'] == BARRIER and host == 'concrete floor slabs' and 'floor scope' in columns):
        return all(row[columns.index('floor scope')].strip().casefold() == 'clt floors' for row in rows)
    if (owner['label'] == BARRIER and columns[0] in {'substrate to substrate', 'substrate to substate'}
            and evidence.get('Assessment Status', '').casefold().startswith('assessment pending.')
            and 'linked drawings are historical evidence only' in values.get('Installation Details', '').casefold()):
        # These held entries' source schedules cover other named substrates.
        # A generic concrete fixing is not an assessment for 75 mm AAC, the
        # proprietary Rediwall system, or a Kingspan sandwich panel.
        named = next((name for name in ('hebel', 'rediwa', 'kingspan') if name in host), '')
        return bool(named and not any(re.search(r'hebel|aac|rediwall|rw156|kingspan|k.roc', row[0], re.I)
                                      for row in rows))
    if owner['label'] != SERVICE_SIZE or not re.fullmatch(r'clt floor \d+\s*mm|steel deck floor slabs', host):
        return False
    if 'barrier' in columns:
        barriers = [r[columns.index('barrier')].casefold() for r in rows]
        if all('concrete slab' in value and not re.search(r'\bclt\b|steel.deck', value) for value in barriers):
            return True
    captions = owner.get('table_captions', [])
    if index >= len(captions) or not captions[index].casefold().startswith('source table:'):
        return False
    if host == 'steel deck floor slabs':
        return (columns == ['service type', 'service detail', 'twrap length', 'frl']
                and 'concrete floor slab without establishing the steel-deck construction'
                in evidence.get('Source Issues', '').casefold())
    # The reviewed summary explicitly identifies the non-applicable numbered
    # concrete table. Keep the separate CLT floor-scope table and its rating.
    return bool(re.search(r'observed concrete.slab service ratings \(service size / configuration table '
                          + str(index + 1) + r'; applicability to the clt entry is not established\)',
                          evidence.get('FRL', ''), re.I))


def _remove_wrap_pointer(fields):
    # Publication text sometimes names the field directly rather than using a
    # numbered table link. Remove only the withdrawn reference, retaining the
    # rest of that installation step, including its independent fixing detail.
    instructions = next((f for f in fields if f['label'] == 'Installation Details'), None)
    if not instructions:
        return
    pointer = re.compile(r'(?:select the tie count for the pipe size and wrap lengths in|see) '
                         r'service size / configuration(?: table 1)?\.?$', re.I)
    lines = instructions['value'].splitlines()
    removed_steps = 0
    revised = []
    for line in lines:
        step = re.match(r'^(\d+)(\.\s+)(.*)', line)
        body = step[3] if step else line
        if pointer.fullmatch(body.strip()):
            removed_steps += int(bool(step))
            continue
        if match := re.search(r'(?<=\.)\s+(?=(?:select the tie count|see service size))', body, re.I):
            if pointer.fullmatch(body[match.end():].strip()):
                body = body[:match.start()]
        revised.append(str(int(step[1]) - removed_steps) + step[2] + body if step else body)
    if revised != lines:
        instructions['value'] = '\n'.join(revised)


def _refer_to_original_rating_table(fields, owner, index, sources):
    """Keep the original FRL qualification when its table is only available in the drawing."""
    target = {'field': owner['label'], 'table_index': index}
    rating = next((f for f in fields if f['label'] == 'FRL' and target in f.get('table_links', [])), None)
    captions = owner.get('table_captions', [])
    if rating is None or index >= len(captions):
        return
    citation = re.search(r'([^\s:/\\,]+\.pdf), page (\d+)\b', captions[index], re.I)
    if not citation:
        return
    filename, page = citation.groups()
    pages = [source for source in sources if source.get('page') == int(page)]
    drawings = {source.get('filename', '') for source in pages}
    if len(drawings) == 1:
        match = re.fullmatch(r'(T\d+)(?:\s+-\s+page\s+\d+)?\.(?:jpg|png|pdf)', drawings.pop(), re.I)
        if match:
            filename = 'drawing ' + match[1]
    reference = re.escape(owner['label']) + rf'\s+table\s+{index + 1}\b'
    rating['value'] = re.sub(reference, lambda _: f'{filename}, page {page}', rating['value'], flags=re.I)


def _selected_construction(cell, selected):
    if same_words(cell, selected):
        return True
    # A shared masonry/concrete row can be expanded into two library entries.
    # Keep every other construction term, including dimensions and wall/floor.
    return any(same_words(re.sub(r'\bconcrete\s*/\s*masonry\b', material, cell, flags=re.I), selected)
               for material in ('concrete', 'masonry'))


def _installation_repeats(cell, instructions):
    # One source paragraph can appear as consecutive numbered steps. Require a
    # full sentence boundary at each end so a negated instruction cannot match.
    steps = ' '.join(re.sub(r'^\s*\d+\.\s*', '', line) for line in instructions.splitlines())
    return ('. ' + cell.rstrip('. ').casefold() + '.') in ('. ' + steps.rstrip('. ').casefold() + '.')


_SELECTED_WALL_LIST = re.compile(
    r'Selected reviewed substrate configuration; the stated rating and limits apply to this row and its '
    r'installation conditions\. Source: [^\r\n]+\.pdf, pages? \d+(?:, \d+)*\. Approved wall systems for '
    r'[^.\r\n]+\. Wall alternatives for the indicated source drawing details only\. '
    r'The table states no FRL; no rating or broader entry applicability is inferred\.', re.I)


def _repeated_row(owner, table, fields, caption):
    rows, columns = table['rows'], table['columns']
    if len(rows) != 1 or not columns or len(rows[0]) != len(columns) or not all(cell.strip() for cell in rows[0]):
        return False
    row = {column.casefold(): cell for column, cell in zip(columns, rows[0])}
    if len(row) != len(columns):
        return False
    if (owner['label'] == BARRIER and row.keys() == {'*', 'approved wall systems'}
            and re.fullmatch(r'[1-9]\d*', row['*'])):
        # The first column numbers the wall alternatives in the source drawing.
        return ((caption in ('', 'Reviewed source configuration') or _SELECTED_WALL_LIST.fullmatch(caption))
                and same_words(row['approved wall systems'], fields[BARRIER]))
    if row.keys() == {'substrate', 'fixings at max. 200mm centres'} and owner['label'] == BARRIER:
        instruction = firewall_fixing_instruction(dict(zip(columns, rows[0])))
        return bool(instruction) and any(
            'steel angle' in line.casefold() and instruction in line
            for line in fields.get('Installation Details', '').splitlines())

    size = fields.get(SERVICE_SIZE, '')
    wrap = fields.get('Service Wrap', '')
    if 'pipe size' in row:
        pipe = row.pop('pipe size')
        if not (same_words(pipe, size) or re.fullmatch(
                re.escape(pipe) + r' (?:stainless[ -]steel|steel|copper) pipe', size, re.I)):
            return False
    for first, second in _LAYER_PAIRS:
        if first not in row or second not in row:
            continue
        layers = [row.pop(first), row.pop(second)]
        descriptions = [f'{layers[0]} first layer; {layers[1]} second layer',
                        f'{first}: {layers[0]}; {second}: {layers[1]}']
        if layers[1].casefold() == 'not separately specified':
            descriptions.append(f'{layers[0]} first layer; single layer shown in source')
        if not any(same_words(wrap, value) for value in descriptions):
            return False

    field_names = {}
    if caption in ('', 'Reviewed source configuration'):
        field_names = {label.casefold(): label for label in fields}
        field_names.update({'substrate': BARRIER, 'approved wall systems': BARRIER})
    for column, cell in row.items():
        target = field_names.get(column) or _FIELD_COLUMNS.get(column)
        # These printed FRL headings qualify a rating by wall thickness.
        scoped = re.fullmatch(r'frl - min\. (\d+mm) walls', column)
        if scoped and any(same_words(fields.get(BARRIER, ''), construction) for construction in (
                scoped[1] + ' plasterboard-lined stud wall', 'Concrete wall, minimum ' + scoped[1],
                'Masonry wall, minimum ' + scoped[1])):
            target = 'FRL'
        if not target:
            return False
        if same_words(cell, fields.get(target, '')):
            continue
        if target == BARRIER and _selected_construction(cell, fields.get(target, '')):
            continue
        if target in ('Service Wrap', SERVICE_SIZE, 'Service') and any(
                same_words(part, f'{column}: {cell}') or
                (target == SERVICE_SIZE and same_words(part, cell))
                for part in fields.get(target, '').split(';')):
            continue
        if target == 'Local Protection' and _installation_repeats(cell, fields.get('Installation Details', '')):
            continue
        return False
    return True


def compact_entry_tables(fields, *, evidence_fields=None, sources=()):
    """Compare projected scalar fields after selection. Keep source data and table indices intact."""
    owners = [f for f in fields if f['label'] in (BARRIER, SERVICE_SIZE) and ('table' in f or f.get('tables'))]
    if not owners:
        return fields
    values = {f['label']: f.get('value', '') for f in fields}
    if len(values) != len(fields):
        return fields
    result = fields
    changed = False
    evidence = {f['label']: f.get('value', '') for f in evidence_fields} if evidence_fields is not None else values
    for owner in owners:
        tables = field_tables(owner)
        for index in reversed(range(len(tables))):
            other_host = _other_host_table(owner, index, tables[index], values, evidence)
            fixing_steps = None
            captions = owner.get('table_captions', [])
            caption = captions[index] if index < len(captions) else ''
            if owner['label'] == BARRIER and not other_host:
                current = next((f['value'] for f in result if f['label'] == 'Installation Details'), '')
                fixing_steps = substrate_fixing_steps(tables[index], caption, values, current)
            if other_host or fixing_steps is not None or _repeated_row(owner, tables[index], values, caption):
                candidate = [dict(f) for f in result]
                changed_owner = next(f for f in candidate if f['label'] == owner['label'])
                if other_host:
                    _refer_to_original_rating_table(candidate, changed_owner, index, sources)
                    if owner['label'] == SERVICE_SIZE and len(field_tables(changed_owner)) == 1:
                        _remove_wrap_pointer(candidate)
                represented = {'Installation Details'} if fixing_steps is not None else values
                if _remove_table(candidate, changed_owner, index, represented):
                    if fixing_steps is not None:
                        install = next((f for f in candidate if f['label'] == 'Installation Details'), None)
                        if install is None:
                            candidate = order_technical_fields([*candidate, {'label': 'Installation Details', 'value': fixing_steps}])
                        else:
                            install['value'] = fixing_steps
                    result = candidate
                    changed = True
    return result if changed else fields
