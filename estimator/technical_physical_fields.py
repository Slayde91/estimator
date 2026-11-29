"""Complete the physical detail fields from the selected Technical Library record."""

import re

from .firefly_system_products import firefly_system_products
from .library_substrates import browse_substrates, selector_construction_labels, substrate_group
from .technical_orientation import prepare_selector_orientation_context
from .technical_table_navigation import field_tables


_EMPTY = {'', '-', '—', 'n/a', 'none', 'unknown', 'not specified', 'not recorded'}
_TYPES = {'wall': 'Walls', 'walls': 'Walls', 'floor': 'Floors', 'floors': 'Floors',
          'concrete floor': 'Floors', 'ceiling': 'Ceilings', 'ceilings': 'Ceilings',
          'shaft wall': 'Shaft Walls', 'shaft walls': 'Shaft Walls'}
_TYPE_ORDER = ('Walls', 'Shaft Walls', 'Floors', 'Ceilings')
_BATT_DIGEST = 'a61e53af7ad9d54fbec0302ddc90ee261248ac8e73d54504cef5319295722819'


def _usable(value):
    return isinstance(value, str) and value.strip().casefold() not in _EMPTY


def canonical_barrier_type(value):
    """Return the normalized single or combined type, or empty for an unknown type."""
    if not isinstance(value, str):
        return ''
    text = ' '.join(value.casefold().split())
    if text in _TYPES:
        return _TYPES[text]
    parts = re.split(r'\s*(?:[/,&+;]|\band\b|\bor\b)\s*', text)
    if any(part not in _TYPES for part in parts):
        return ''
    groups = {_TYPES[part] for part in parts}
    return ' / '.join(kind for kind in _TYPE_ORDER if kind in groups)


def compile_selector_constructions(data, records, lineages):
    """Recover row-bound alternatives omitted from some legacy selector exports."""
    result = {}
    capture = data.get('trafalgar_selector_import')
    if not capture:
        return result
    sources = {item['id']: item for item in data['libraries']['technical']['items']
               if item.get('selector_provenance')}
    context = None
    cached = {}
    for key, record in records.items():
        parent = lineages.get(key, {}).get('parent_id', key)
        if parent not in sources or any(f['label'] == 'Barrier Construction' and _usable(f.get('value'))
                                        for f in record.get('fields', ())):
            continue
        if context is None:
            context = prepare_selector_orientation_context(capture)
        if parent not in cached:
            cached[parent] = selector_construction_labels(sources[parent], context)
        result[key] = cached[parent]
    return result


def technical_browse_substrates(record, values, selector_construction=()):
    """Use the same construction alternatives and installation restrictions as the detail page."""
    if selector_construction:
        fields = complete_physical_fields(record.get('fields', ()), record,
                                          {'substrate': values}, selector_construction)
        record = {**record, 'fields': fields}
    return browse_substrates(record, values)


def _linked_construction(fields, barrier):
    """Carry the selected table's own rating with each distinct barrier option."""
    choices = []
    for link in barrier.get('table_links', ()):
        tables = field_tables(fields.get(link['field'], {}))
        index = link['table_index']
        if not 0 <= index < len(tables):
            continue
        table = tables[index]
        headings = table['columns']
        if 'Barrier Construction' not in headings:
            continue
        for row in table['rows']:
            construction = row[headings.index('Barrier Construction')]
            rating = row[headings.index('FRL')] if 'FRL' in headings else ''
            if _usable(construction):
                choices.append(f'{construction} ({rating})' if rating else construction)
    return '\n'.join(dict.fromkeys(choices))


def _batt_construction(record):
    for source in record.get('sources', ()):
        if source.get('document_id') != 'fas190235' or source.get('sha256') != _BATT_DIGEST:
            continue
        # Both assessed schedules describe the aperture seal by its orientation.
        # The particular supporting wall, floor or ceiling is separately assessed.
        label = source.get('label', '')
        if ', Table 1,' in label:
            return 'FIREFLYBatt aperture seal in a vertical barrier'
        if ', Table 6,' in label:
            return 'FIREFLYBatt aperture seal in a horizontal barrier'
    return ''


def _selector_construction(labels, installation, barrier_type):
    # Reviewed installation details sometimes narrow an older selector match to
    # a single construction. Only use the matching branch in those entries.
    if not labels:
        return ''
    if 'obtain the TPD56 installation detail for that wall' in installation:
        return 'FyreBATT 60 aperture seal in the supporting wall specified for TPD56'
    selections = (
        (barrier_type == 'Shaft Walls', 'shaftliner'),
        ('in a hebel wall' in installation.casefold(), 'hebel'),
        (bool(re.search(r'two-layer plasterboard|in 3 x 16mm plasterboard', installation, re.I)),
         'plasterboard'),
        (bool(re.search(r'oversized concrete[- ](?:floor|slab) opening|fyreset pad in concrete',
                        installation, re.I)), 'concrete'),
    )
    for selected, name in selections:
        matching = [label for label in labels if name in label.casefold()]
        if selected and matching:
            return '\n'.join(matching)
    return '\n'.join(labels)


def _barrier_type(value, construction, facets):
    canonical = canonical_barrier_type(value)
    if canonical or _usable(value):
        return canonical or value
    groups = {substrate_group(substrate) for substrate in facets.get('substrate', ())}
    groups.discard('Other')
    if len(groups) == 1:
        return groups.pop()
    # A single reviewed substrate can remain alongside discovery facets inherited
    # from a more general selector family. Read the actual displayed construction.
    direct = re.split(r'\b(?:vertical non-penetrated support|support construction\s*\([^)]*non-penetrated)',
                      construction, flags=re.I)[0]
    named = {kind for expression, kind in ((r'\bwalls?\b', 'Walls'), (r'\b(?:floors?|slabs?)\b', 'Floors'),
                                           (r'\bceilings?\b', 'Ceilings'))
             if re.search(expression, direct, re.I)}
    if not (groups or named) and direct.endswith('in a vertical barrier'):
        return 'Walls'
    return ' / '.join(kind for kind in ('Walls', 'Floors', 'Ceilings') if kind in (named or groups))


def complete_physical_fields(fields, record, facets, selector_construction=()):
    by_label = {field['label']: field for field in fields}
    values = {key: field.get('value', '') for key, field in by_label.items()}
    updates = {}
    barrier = values.get('Barrier Construction', '')
    if not _usable(barrier):
        barrier = (_linked_construction(by_label, by_label.get('Barrier Construction', {}))
                   or _batt_construction(record)
                   or _selector_construction(selector_construction, values.get('Installation Details', ''),
                                             values.get('Barrier Type', '')))
        if barrier:
            updates['Barrier Construction'] = barrier
    previous = values.get('Barrier Type', '')
    kind = _barrier_type(previous, barrier, facets)
    if kind and kind != previous:
        updates['Barrier Type'] = kind
    if not _usable(values.get('System Products', '')):
        products = firefly_system_products(fields, record)
        if products:
            updates['System Products'] = products
    if not updates:
        return fields
    result = [{**field, 'value': updates[field['label']]} if field['label'] in updates else field
              for field in fields]
    result.extend({'label': label, 'value': value} for label, value in updates.items() if label not in by_label)
    return result
