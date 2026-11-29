"""Suppress single configuration rows already represented by the detail fields."""
import re

from .technical_configuration_text import (BARRIER, SERVICE_SIZE, SIZE_COLUMNS, WRAP_COLUMNS,
                                           clean_configuration_text, same_words, size_value, wrap_value)
from .technical_fields import FIELD_ORDER
from .technical_table_navigation import TABLE_TARGET_FIELDS, field_tables


_RATING = re.compile(r'(?<![\w/])(?:-|[0-9]+)\s*/\s*(?:-|[0-9]+)\s*/\s*(?:-|[0-9]+)(?![\w/])')
_BLANK_SEAL_COLUMNS = {'Max Aperture Size', 'Separating Element', 'FRL'}
_SELECTED_SERVICE_COLUMNS = {BARRIER, 'Service', SERVICE_SIZE, 'Service Wrap', 'FRL'}
_OPENING_SIZE_LABELS = {'Maximum Opening Size', 'Max. Opening Size', 'Max Opening Size'}
# Report and diagram fields have specialised rendering. Other canonical text
# fields expose their scalar value, or in the case of selector IDs both
# renderers already hide their table column.
_SCALAR_FIELDS = (set(FIELD_ORDER) - {'Diagrams & Figures', 'Report Number'}) | _OPENING_SIZE_LABELS
_TABLE_POINTERS = {
    label: re.compile(re.escape(label) + r'\s+table\s+1\b', re.I) for label in TABLE_TARGET_FIELDS
}
_REFERENCED_TABLE = {
    label: re.compile(re.escape(label) + r'\s+table\s+[1-9]\d*\b', re.I) for label in TABLE_TARGET_FIELDS | {'Collar'}
}
_SIZE_CAPTIONS = re.compile(
    r'Source table: [^\r\n]+\.pdf, page \d+\. Pipe size and TWrap length\.', re.I)
_SELECTED_BARRIER = re.compile(
    r'Selected reviewed substrate configuration; the stated rating and limits apply to this row and its '
    r'installation conditions\. Source: [^\r\n]+\.pdf, page \d+\. Source substrate and rating alternatives\.', re.I)
_RATED_WALL = re.compile(
    r'Selected reviewed substrate configuration; the stated rating and limits apply to this row and its '
    r'installation conditions\. Source: [^\r\n]+\.pdf, pages? \d+(?:, \d+)*\. '
    r'Source substrate and rating alternatives\.(?: (?P<speedpanel>Speedpanel appears in the fixing '
    r'alternatives but has no row in this wall-rating table\.)(?: (?P<condition>The source plasterboard '
    r'row combines Single layer with 2x13mm; supplier confirmation is required\.))?)?', re.I)
_WALL_OPENING = re.compile(
    r'Selected reviewed substrate configuration; the stated rating and limits apply to this row and its '
    r'installation conditions\. Source: [^\r\n]+\.pdf, pages? \d+(?:, \d+)*\. '
    r'Approved walls, ratings and maximum opening sizes\.', re.I)
_RISF = re.compile(r'(?P<base>(?:-|\d+)/(?:-|\d+)/(?:-|\d+))\s*\+\s*(?P<risf>\d+)\s+RISF', re.I)
_PIPE_CEILING_REFERENCE = ('Use the pipe/wrap options together with the ceiling-substrate rating table and '
                           'the applicable wall-fixing conditions.')


def _value(text):
    """Ignore line wrapping, including around slashes inside a complete FRL."""
    return ' '.join(_RATING.sub(lambda match: ''.join(match[0].split()), text).split())


def _repeats(field, cell, owner):
    if field is None or (field is not owner and field_tables(field)):
        return False
    if not cell.strip():
        # An unspecified optional attribute contributes no extra detail when
        # the same field is also empty. The service size and ID must match.
        return field is not owner and field['label'] != 'ID' and not field['value'].strip()
    scalar, cell = _value(field['value']), _value(cell)
    if field['label'] in {'Installation Details', SERVICE_SIZE}:
        # A selector row can repeat one complete, separately labelled insulation
        # or fixing paragraph under a fuller service/installation description.
        return scalar == cell or any(_value(paragraph) == cell for paragraph in re.split(r'\n\s*\n', field['value']))
    return scalar == cell


def _blank_seal_values(by_label, owner, values):
    openings = _OPENING_SIZE_LABELS.intersection(by_label)
    if len(openings) != 1 or 'Blank Seal FRL' not in by_label:
        return None
    opening_label = openings.pop()
    opening = by_label[opening_label]
    rating = by_label['Blank Seal FRL']
    if field_tables(opening) or field_tables(rating):
        return None
    construction = values['Separating Element'].strip()
    if not construction or (owner['value'].strip() and not _repeats(owner, construction, owner)):
        return None
    aperture = values['Max Aperture Size'].strip()
    # Some scalar sizes omit an equivalent area or a source condition that
    # follows the identical dimensions. Transfer the complete source cell.
    scalar_size, row_size = (_value(text).replace(' × ', ' x ').replace(' ✕ ', ' x ')
                             for text in (opening['value'], aperture))
    if not scalar_size or not row_size.startswith(scalar_size):
        return None
    qualification = row_size[len(scalar_size):]
    if qualification and not re.fullmatch(r'[.,;](?:\s.*)?| (?:or|subject to)\b.*', qualification, re.I):
        return None
    row_rating = _value(values['FRL'])
    ratings = list(_RATING.finditer(row_rating))
    if len(ratings) != 1 or ratings[0].start() or ratings[0][0] != _value(rating['value']):
        return None
    if ratings[0].end() < len(row_rating):
        construction = f'{construction} ({row_rating})'
    return {opening_label: aperture, owner['label']: construction, 'Blank Seal FRL': rating['value']}


def _remove_table(fields, owner, index, represented_labels):
    label = owner['label']
    # Numeric prose references and links can carry a condition absent from
    # the scalar fields. Preserve the whole table sequence in that case.
    if any(_REFERENCED_TABLE[label].search(field['value']) for field in fields):
        return False
    target = {'field': label, 'table_index': index}
    if any(target in field.get('table_links', []) and field['label'] not in represented_labels
           for field in fields):
        return False
    tables = field_tables(owner)
    tables.pop(index)
    owner.pop('table', None)
    owner.pop('tables', None)
    if tables:
        owner['table'] = tables[0]
    if len(tables) > 1:
        owner['tables'] = tables[1:]
    for key in ('table_row_ids', 'table_captions'):
        if key in owner:
            remaining = owner[key][:index] + owner[key][index + 1:]
            if remaining:
                owner[key] = remaining
            else:
                del owner[key]
    for field in fields:
        if 'table_links' not in field:
            continue
        links = [{**link, 'table_index': link['table_index'] - 1}
                 if link['field'] == label and link['table_index'] > index else link
                 for link in field['table_links'] if link != target]
        if links:
            field['table_links'] = links
        else:
            del field['table_links']
    return True


def _service_size_matches(table, size, wrap):
    if len(table['rows']) != 1:
        return False
    columns = [column.casefold() for column in table['columns']]
    cells = dict(zip(columns, table['rows'][0]))
    if len(cells) != len(columns):
        return False
    configuration = cells.pop('configuration', None)
    if configuration is not None and not re.fullmatch(r'Wrap configuration [1-9]\d*', configuration):
        return False
    sizes, wraps = cells.keys() & SIZE_COLUMNS, cells.keys() & WRAP_COLUMNS
    if len(cells) != 2 or len(sizes) != 1 or len(wraps) != 1:
        return False
    return (same_words(size_value(cells[sizes.pop()]), size_value(size))
            and same_words(wrap_value(cells[wraps.pop()]), wrap_value(wrap)))


def _barrier_value(value):
    value = re.sub(r'(?<=\d)\s*[×x]\s*(?=\d)', 'x', value, flags=re.I)
    return re.sub(r'(?<=\d)\s+(?=mm\b)', '', value, flags=re.I)


def _selected_construction_rating(table, construction):
    columns = [column.casefold() for column in table['columns']]
    if columns not in (['substrate', 'frl'], ['barrier construction', 'frl']):
        return ()
    return tuple(_value(row[1]) for row in table['rows']
                 if same_words(_barrier_value(row[0]), _barrier_value(construction)))


def _present_selected_configurations(fields, by_label):
    values = clean_configuration_text({label: field['value'] for label, field in by_label.items()})
    for label in (BARRIER, SERVICE_SIZE):
        if label in values:
            by_label[label]['value'] = values[label]

    size = by_label.get(SERVICE_SIZE, {})
    wrap = by_label.get('Service Wrap', {})
    size_tables = field_tables(size)
    size_captions = size.get('table_captions', [''] * len(size_tables))
    removed_size = False
    if size.get('value') and wrap.get('value') and not field_tables(wrap):
        for index in reversed(range(len(size_tables))):
            caption = size_captions[index]
            if (caption in ('', 'Reviewed source configuration', 'Selector summary; not a verified diagram configuration table.')
                    or _SIZE_CAPTIONS.fullmatch(caption)) and _service_size_matches(
                        size_tables[index], size['value'], wrap['value']):
                removed_size |= _remove_table(fields, size, index, {SERVICE_SIZE, 'Service Wrap'})

    barrier = by_label.get(BARRIER, {})
    frl = by_label.get('FRL', {})
    if not barrier.get('value') or not frl.get('value') or field_tables(frl):
        return
    barrier_tables = field_tables(barrier)
    candidates = [_selected_construction_rating(table, barrier['value']) for table in barrier_tables]
    distinct_ratings = {value for values in candidates for value in values}
    if len(distinct_ratings) != 1:
        return
    captions = barrier.get('table_captions', [''] * len(barrier_tables))
    for index in reversed(range(len(barrier_tables))):
        table, caption = barrier_tables[index], captions[index]
        if len(table['rows']) != 1 or not candidates[index]:
            continue
        selected = candidates[index][0]
        scoped = _SELECTED_BARRIER.fullmatch(caption)
        risf = _RISF.fullmatch(selected) if scoped else None
        previous = _value(frl['value'])
        if not scoped:
            continue
        if selected != previous and not (risf and risf['base'] == previous):
            continue
        if _remove_table(fields, barrier, index, {BARRIER, 'FRL'}):
            frl['value'] = selected
            if removed_size and 'Source Options' in by_label:
                options = by_label['Source Options']
                options['value'] = '\n\n'.join(part for part in options['value'].split('\n\n')
                                             if part != _PIPE_CEILING_REFERENCE)


def _construction_qualification(values, construction, rating, fire_exposure):
    """Carry the selected row's unique qualifications into the scalar barrier description."""
    if not rating or not same_words(values.get('FRL', ''), rating):
        return None
    keys = values.keys()
    if keys == {BARRIER, 'Minimum Wall Thickness', 'FRL'}:
        complete = f"{values[BARRIER]}, minimum {values['Minimum Wall Thickness']}"
        return construction if same_words(_barrier_value(complete), _barrier_value(construction)) else None
    if not same_words(values.get(BARRIER, ''), construction):
        return None
    if keys == {BARRIER, 'Source qualification', 'FRL'}:
        qualification = _value(values['Source qualification'])
        if qualification == rating or not qualification:
            return construction
        return construction.rstrip('. ') + '. Source qualification: ' + qualification
    if keys == {BARRIER, 'Construction ID', 'Separating element rating', 'Permitted fire direction', 'FRL'}:
        if (not re.search(r'\bID\s+' + re.escape(values['Construction ID']) + r'(?!\w)', construction)
                or not values['Separating element rating']
                or values['Separating element rating'] not in _RATING.findall(construction)):
            return None
        direction = values['Permitted fire direction'].strip()
        if direction and direction.casefold() not in construction.casefold() and not same_words(direction, fire_exposure):
            return construction.rstrip('. ') + '. ' + direction.rstrip('. ') + '.'
        return construction
    return None


def compact_barrier_rows(fields):
    """Condense verified one-row tables after any installation evidence has been resolved."""
    by_label = {field['label']: field for field in fields}
    owner = by_label.get(BARRIER, {})
    rating = by_label.get('FRL', {}).get('value')
    if not owner.get('value') or not rating or field_tables(by_label['FRL']) or len(by_label) != len(fields):
        return
    tables = field_tables(owner)
    captions = owner.get('table_captions', [''] * len(tables))
    for index in reversed(range(len(tables))):
        table, caption = tables[index], captions[index]
        columns, rows = table['columns'], table['rows']
        if len(rows) != 1 or len(columns) != len(set(columns)) or len(columns) != len(rows[0]):
            continue
        values = dict(zip(columns, rows[0]))
        construction = None
        scope = _RATED_WALL.fullmatch(caption)
        if not caption or caption == 'Reviewed source configuration':
            construction = _construction_qualification(values, owner['value'], rating, by_label.get('Fire exposure', {}).get('value', ''))
        elif (_WALL_OPENING.fullmatch(caption) and [c.casefold() for c in columns] == ['approved walls', 'frl', 'max opening size']
              and same_words(rows[0][1], rating) and same_words(_barrier_value(owner['value']), _barrier_value(rows[0][0]))):
            if any(_repeats(by_label.get(label), rows[0][2], owner) for label in _OPENING_SIZE_LABELS):
                construction = owner['value']
        elif (scope and len(columns) == 2 and columns[0].casefold() in {'wall thickness', 'type of wall'}
              and columns[1] == 'FRL' and same_words(values['FRL'], rating)
              and same_words(_barrier_value(owner['value']), _barrier_value(rows[0][0]))):
            construction = owner['value']
            if scope['speedpanel']:
                construction = construction.rstrip('. ') + '. Speedpanel is listed for fixing details only.'
                if scope['condition']:
                    construction += ' ' + scope['condition']
        # These rows' complete meaning is displayed on this entry, including any
        # unique qualification. Remove incoming links and remap remaining fixings.
        # Explicit numeric text pointers still protect their corresponding tables.
        if construction is not None and _remove_table(fields, owner, index, by_label):
            owner['value'] = construction


_SELECTOR_COLUMN_FIELDS = {
    'selected service': SERVICE_SIZE, 'concrete/maxilite build-up': BARRIER,
    'panel-edge configuration': 'Installation Configuration', 'frl': 'FRL',
    'service type': 'Service', 'service detail': SERVICE_SIZE, 'twrap length': 'Service Wrap',
    'servowrap length': 'Service Wrap', 'maximum opening': 'Maximum Opening Size',
}
_SELECTOR_CLAUSES = {
    'copper pipe size': {'copper pipe', 'copper pipe size'}, 'steel pipe size': {'steel pipe', 'steel pipe size'},
    'steel ties on wrap (per side)': {'steel ties per side'}, 'steel ties on wrap (each side)': {'steel ties per side'},
}
_ROW_SUMMARY_CAPTION = re.compile(
    r'Source table: [^\r\n]+\.pdf, page \d+\.(?: (?:Pipe, Servowrap, tie count and FRL options|'
    r'Service configurations and ratings|Approved services, TWrap length and FRL)\.)?', re.I)


def _represented_selector_row(owner, table, by_label):
    """Match each named value on a selected configuration to its visible detail."""
    columns = [column.casefold() for column in table['columns']]
    if len(table['rows']) != 1 or not columns or len(columns) != len(set(columns)):
        return None
    values = table['rows'][0]
    if len(values) != len(columns) or not all(value.strip() for value in values):
        return None
    # The supplier sometimes repeats the entire row as "label: value; label: value".
    clauses = set()
    for part in owner['value'].split(';'):
        label, separator, value = part.partition(':')
        if separator:
            clauses.add((_value(label).casefold(), _value(value)))
    represented = {owner['label']}
    for column, value in zip(columns, values):
        cell = _value(value)
        if (column == '#' and cell.isdecimal()
                or column == 'configuration' and re.fullmatch(r'Opening configuration [1-9]\d*', cell)):
            continue
        target = _SELECTOR_COLUMN_FIELDS.get(column)
        labels = _SELECTOR_CLAUSES.get(column, {column})
        matches_clause = any((label, cell) in clauses for label in labels)
        if target:
            field = by_label.get(target)
            if _repeats(field, value, owner) or (field is owner and matches_clause):
                represented.add(target)
                continue
        elif matches_clause:
            continue
        if column in {'pipe size', 'pvc pipe size'}:
            size = by_label.get(SERVICE_SIZE, {}).get('value', '')
            if re.fullmatch(re.escape(cell) + r' PVC (?:DWV )?pipe(?: without elbow or socket)?', size, re.I):
                represented.add(SERVICE_SIZE)
                continue
        if column in {'no. of tabs', 'number of fixing tabs'} and cell.isdecimal():
            collar = by_label.get('Collar', {}).get('value', '')
            if re.match(re.escape(cell) + r' (?:fixing )?tabs\b', collar, re.I):
                represented.add('Collar')
                continue
        return None
    return represented if set(columns) - {'#', 'configuration'} else None


def _compact_selector_rows(fields, by_label):
    for label in (SERVICE_SIZE, 'Collar'):
        owner = by_label.get(label, {})
        tables = field_tables(owner)
        captions = owner.get('table_captions', [''] * len(tables))
        for index in reversed(range(len(tables))):
            caption = captions[index]
            source_summary = _ROW_SUMMARY_CAPTION.fullmatch(caption)
            if not source_summary and caption not in ('', 'Reviewed source configuration',
                                                       'Selector summary; not a verified diagram configuration table.'):
                continue
            represented = _represented_selector_row(owner, tables[index], by_label)
            if represented and (len(tables) == 1 or source_summary):
                _remove_table(fields, owner, index, represented)


def present_redundant_tables(fields):
    """Modify the detail copy only, after variant selection and evidence checks.

    Compare the complete row to uniquely named scalar fields on this record.
    A multi-row table or a table alongside another table can represent separate
    options. A source caption or a link from an unrelated field can scope the
    row. Keep those intact, including their original indices.
    """
    by_label = {field['label']: field for field in fields}
    if len(by_label) != len(fields):
        return
    _present_selected_configurations(fields, by_label)
    _compact_selector_rows(fields, by_label)
    for owner in fields:
        label = owner['label']
        tables = field_tables(owner)
        if label not in TABLE_TARGET_FIELDS or len(tables) != 1:
            continue
        table = tables[0]
        columns = table['columns']
        rows = table['rows']
        if (len(rows) != 1 or not columns or len(rows[0]) != len(columns)
                or len(set(columns)) != len(columns)
                or owner.get('table_captions', []) not in ([], ['Reviewed source configuration'])):
            continue
        values = dict(zip(columns, rows[0]))
        if label == SERVICE_SIZE and values.keys() == _SELECTED_SERVICE_COLUMNS:
            # Compare this generated row using the same repeat-only cleanup as
            # its scalar fields. The source table and any differing cell stay intact.
            values = clean_configuration_text(values)
        blank_seal = label == 'Barrier Construction' and set(columns) == _BLANK_SEAL_COLUMNS
        if blank_seal:
            values = _blank_seal_values(by_label, owner, values)
            if values is None:
                continue
        elif not values.keys() <= _SCALAR_FIELDS or not all(
                _repeats(by_label.get(name), cell, owner) for name, cell in values.items()):
            continue
        target = {'field': label, 'table_index': 0}
        linked = [field for field in fields if target in field.get('table_links', [])]
        if (any(field['label'] not in values for field in linked)
                or any(_TABLE_POINTERS[label].search(field['value']) for field in fields)):
            continue
        if blank_seal:
            for name, value in values.items():
                by_label[name]['value'] = value
        for key in ('table', 'tables', 'table_captions', 'table_row_ids'):
            owner.pop(key, None)
        for field in linked:
            field['table_links'].remove(target)
            if not field['table_links']:
                del field['table_links']
