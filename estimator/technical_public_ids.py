"""Stable public Technical Library identifiers, applied after supplier evidence validation."""
import re

from .technical_card_presentation import bondek, technical_card_lines
from .technical_brand_presentation import manufacturer_names
from .technical_product_names import product_caption, product_text
from .technical_manufacturers import manufacturer_fields
from .technical_fields import is_hidden_technical_label
from .library_entry_fields import public_library_fields
from .technical_field_layout import classified_fields, order_technical_fields
from .technical_physical_fields import complete_physical_fields
from .technical_prose import public_prose_fields
from .technical_installation_options import present_installation_options
from .technical_report_items import without_report_items
from .technical_rating_fields import present_rating_fields, rating_caption
from .technical_relevance import primary_fields
from .technical_table_navigation import field_tables
from .technical_variant_presentation import variant_display
from .installation_step_format import format_installation_steps
from .installation_step_references import resolve_installation_references
from .installation_wording import installation_wording
from .technical_description_text import DESCRIPTION_FIELDS, flow_description
from .technical_configuration_text import concise_ceiling_description
from .technical_table_presentation import compact_barrier_rows
from .ryanfire_installation_fields import present_ryanfire_fields
from .firefly_floor_presentation import floor_caption, floor_fields, selected_floor
from .scope_review_publication import reviewed_presentation
from .firefly_source_continuations import complete_firefly_source_continuations
from .firefly_substrate_instructions import apply_firefly_substrate_instructions
from .snap_slimdek_installation import snap_slimdek_installation
from .selector_installation_continuations import complete_selector_installations
from .promat_installation_evidence import review_promat_installation


_CF_MANUFACTURERS = {'promat', 'promat australia', 'trafalgar', 'trafalgar fire', 'snap', 'snap fire systems', 'allproof', 'fendix'}
_SNAP_SYSTEM = re.compile(r'\bSNAP system \d+\b', re.I)
_SNAP_SOURCE = re.compile(r'\bSNAP product filter, system \d+\b', re.I)
_SELECTOR_HEADING = re.compile(r'^(Promat(?: Australia)?|Trafalgar(?: Fire)?)\s*(?::|\s)\s*(?:sys_var_\d+_au|\d+)(?:\s*\(\+\d+ variants listed below\))?\s*(?=[—–]|$)', re.I)
_HIDDEN_SEARCH_COLUMNS = {'id', 'configuration', 'source configuration'}
_CF_SEARCH = re.compile(r'cf[ \t-]*([0-9]+)\Z', re.I)
PUBLIC_ID_TABLE = '''CREATE TABLE IF NOT EXISTS technical_library_public_ids (
    number INTEGER PRIMARY KEY, item_id TEXT NOT NULL UNIQUE)'''


def _allocated_ids(store, keys):
    # The table is append-only. Removing a library record reserves its number.
    with store.connect() as db:
        db.execute('BEGIN IMMEDIATE')
        db.execute(PUBLIC_ID_TABLE)
        numbers = {key: number for number, key in db.execute('SELECT number, item_id FROM technical_library_public_ids')}
        missing = sorted(keys - numbers.keys())
        if missing:
            db.executemany('INSERT INTO technical_library_public_ids(item_id) VALUES (?)',
                           [(key,) for key in missing])
            numbers = {key: number for number, key in db.execute('SELECT number, item_id FROM technical_library_public_ids')}
    return {key: f'CF-{number:02d}' for key, number in numbers.items()}


def exact_classifire_match(data, search):
    """Resolve a standalone current or previously allocated Classifire code."""
    match = _CF_SEARCH.fullmatch(search)
    if match:
        return data.get('_technical_id_lookup', {}).get(f'CF-{match[1].lstrip("0").zfill(2)}')
    return None


def _caption_text(text, key, code):
    value = bondek(text)
    if code.startswith('CF-'):
        if key in value:
            value = value.replace(key, code)
        value = _SNAP_SYSTEM.sub(code, value)
        value = _SNAP_SOURCE.sub('SNAP product filter', value)
    return value


def _source_caption(data, key, record):
    """Use the existing source_code response value and preserve the opaque route ID."""
    record = {**record, **{name: rating_caption(record[name]) for name in ('title', 'subtitle', 'configuration')
                            if record.get(name)}}
    public_id = data.get('_technical_public_ids', {}).get(key)
    if not public_id:
        return record
    result = dict(record)
    result['source_code'] = public_id
    floor = selected_floor(data.get('_technical_public_records', {}).get(key, {})) if public_id.startswith('H') else None
    for name in ('title', 'subtitle', 'summary', 'configuration'):
        if result.get(name):
            result[name] = concise_ceiling_description(without_report_items(_caption_text(result[name], key, public_id)))
            if name == 'summary' and '\n' in result[name]:
                result[name] = flow_description(result[name], service_configuration=True)
            elif name == 'subtitle' and 'Aircon Bundle.' in result[name]:
                result[name] = ' · '.join(flow_description(part, service_configuration=True)
                                          for part in result[name].split(' · '))
            if name == 'summary' and '\n' in result[name]:
                result[name] = flow_description(result[name], service_configuration=True)
            if floor and 'Floor lining (topside)' in result[name]:
                result[name] = floor_caption(result[name], floor)
    old_code = record.get('source_code', '')
    if public_id.startswith('CF-') and old_code and old_code != public_id:
        for name in ('subtitle', 'configuration'):
            prefix = old_code + ' — '
            if result.get(name, '').startswith(prefix):
                result[name] = public_id + result[name][len(old_code):]
    if result.get('title'):
        title = result['title']
        if public_id.startswith('CF-'):
            title = _SELECTOR_HEADING.sub(lambda m: m[1] + ': ' + public_id + ' ', title).rstrip()
        result['title'] = title
    override = data.get('_scope_decisions', {}).get(key, {}).get('caption', {})
    result.update({name: value for name, value in override.items() if name in result})
    return result


def public_caption(data, key, record):
    if key not in data.get('_technical_public_records', {}):
        return product_caption(_source_caption(data, key, record))
    cache = data.setdefault('_technical_card_lines', {})
    if key not in cache:
        cache[key] = technical_card_lines(data, key)
    lines = cache[key]
    metadata = _source_caption(data, key, {name: value for name, value in record.items() if name not in lines})
    if 'fields' in record:
        return product_caption({**metadata, **lines})
    return product_caption({**metadata, **{name: value for name, value in lines.items() if name in record}})


def public_fields(fields, key, code):
    if not code:
        return fields
    projected = []
    found = False
    for field in fields:
        if field['label'] == 'ID':
            projected.append({**field, 'value': code})
            found = True
            continue
        updated = dict(field)
        updated['value'] = _caption_text(field.get('value', ''), key, code)
        for name in ('table', 'tables'):
            if name not in field:
                continue
            tables = [field[name]] if name == 'table' else field[name]
            cleaned = [_public_table(table, code) for table in tables]
            updated[name] = cleaned[0] if name == 'table' else cleaned
        if 'table_captions' in field:
            updated['table_captions'] = [_caption_text(c, key, code) for c in field['table_captions']]
        if 'images' in field:
            updated['images'] = [_image(image, key, code) for image in field['images']]
        projected.append(updated)
    if not found:
        projected.insert(0, {'label': 'ID', 'value': code})
    return projected


def _public_table(table, code):
    columns = table['columns']
    indices = list(range(len(columns)))
    if code.startswith('CF-') and len(columns) > 1:
        public = [i for i in indices if columns[i].strip().casefold() != 'id']
        if public:
            indices = public
    return {**table, 'columns': [bondek(columns[i]) for i in indices],
            'rows': [[without_report_items(bondek(row[i])) if columns[i] == 'Fixings & Centres'
                      else bondek(row[i]) for i in indices] for row in table['rows']]}


def _image(image, key, code):
    return {**image, 'caption': _caption_text(image['caption'], key, code)} if image.get('caption') else image


def public_item(data, key, record, *, for_editor=False):
    result = _source_caption(data, key, record) if for_editor else public_caption(data, key, record)
    code = data.get('_technical_public_ids', {}).get(key)
    if 'fields' in record:
        fields = record['fields']
        manufacturer = next((f.get('value', '') for f in fields if f['label'] == 'Manufacturer'), '')
        presented = []
        for field in fields:
            if field['label'] in {'Barrier Construction', 'Service Size / Configuration', 'Service',
                                   'Installation Details', 'Local Protection', 'Assessment Scope', 'Source Options'}:
                value = field.get('value', '')
                cleaned = without_report_items(value)
                if value != cleaned:
                    field = {**field, 'value': cleaned}
            if field['label'] == 'Installation Details' and field.get('value'):
                instructions = resolve_installation_references(field['value'], fields)
                instructions = installation_wording(instructions, manufacturer)
                field = {**field, 'value': format_installation_steps(instructions)}
            elif field['label'] in DESCRIPTION_FIELDS and '\n' in field.get('value', ''):
                field = {**field, 'value': flow_description(
                    field['value'], service_configuration=field['label'] == 'Service Size / Configuration')}
            presented.append(field)
        if any(f['label'] == 'Barrier Construction' and field_tables(f) for f in presented):
            presented = [dict(f) for f in presented]
            compact_barrier_rows(presented)
        floor = selected_floor(record)
        if floor:
            presented = floor_fields(presented, floor)
        presented = present_ryanfire_fields(presented)
        presented = present_installation_options(presented)
        facets = data.get('_technical_discovery', {}).get(key, {})
        if code:
            presented = public_fields(presented, key, code)
            presented = manufacturer_fields(presented, facets.get('manufacturer', []))
        if facets.get('manufacturer') and not any(f['label'] == 'Manufacturer' for f in presented):
            presented.append({'label': 'Manufacturer', 'value': '\n'.join(facets['manufacturer'])})
        presented = complete_physical_fields(presented, record, facets,
            selector_construction=data.get('_technical_selector_constructions', {}).get(key, ()))
        presented = classified_fields(presented, facets, for_editor=for_editor)
        selected_tables = data.get('_technical_variant_table_scopes', {}).get(key, {})
        presented = present_rating_fields(presented, selected_ceiling_tables=selected_tables.get('Barrier Construction', ()))
        result = {**result, 'fields': order_technical_fields(presented)}
    allocated = data.get('_technical_allocated_ids', {}).get(key)
    manufacturers = data.get('_technical_discovery', {}).get(key, {}).get('manufacturer', [])
    if allocated or any(name.casefold() in {'boss', 'firefly'} for name in manufacturers):
        result = {**result, 'system_id_label': 'CLASSIFIRE System ID'}
    if not code:
        return result
    if allocated:
        result['classifire_system_id'] = allocated
    if 'images' in record:
        result['images'] = [_image(image, key, code) for image in record['images']]
    if 'sources' in record:
        result['sources'] = [{**s, 'label': _caption_text(s['label'], key, code)} if s.get('label') else s
                             for s in record['sources']]
    if 'fields' in result:
        result = reviewed_presentation(data, key, result)
        result = apply_firefly_substrate_instructions(data, key, result)
        result = complete_firefly_source_continuations(result)
        result = snap_slimdek_installation(result)
        result = complete_selector_installations(result)
        result = review_promat_installation(data, key, result)
    return result


def _search_evidence(data, key, item, display):
    code = data['_technical_public_ids'][key]
    names = ('title', 'subtitle', 'summary', 'configuration')
    caption = _source_caption(data, key, {name: display.get(name, item.get(name, ''))
                                         for name in (*names, 'source_code')})
    text = [code, *(caption.get(name, '') for name in names)]
    fields = complete_physical_fields(public_prose_fields(item), {**item, 'source_code': code},
                                      data['_technical_discovery'][key],
                                      selector_construction=data['_technical_selector_constructions'].get(key, ()))
    fields = public_library_fields(fields)
    data['_technical_relevance_fields'][key] = tuple(_caption_text(value, key, code) for value in primary_fields(fields))
    for field in fields:
        if field['label'] in ('ID', 'Installation Type') or is_hidden_technical_label(field['label']):
            continue
        value = field.get('value', '')
        text.append('RISF ' + value if field['label'] == 'RISF' else value)
        text.extend(field.get('table_captions', ()))
        text.extend(image.get('caption', '') for image in field.get('images', ()))
        for table in field_tables(field):
            cols = [i for i, col in enumerate(table['columns']) if col.strip().casefold() not in _HIDDEN_SEARCH_COLUMNS]
            text.extend(table['columns'][i] for i in cols)
            text.extend(row[i] for row in table['rows'] for i in cols)
    text.extend(image.get('caption', '') for image in item.get('images', ()))
    text.extend(source.get('label', '') for source in item.get('sources', ()))
    text.extend(value for values in data['_technical_discovery'][key].values() for value in values)
    return _caption_text('\n'.join(text), key, code).casefold()


def assign_public_ids(data, store):
    """Assign canonical items once from the whole reviewed snapshot, independent of browsing."""
    records = data['_technical_public_records']
    visible = data['_visible']['technical']
    managed = {key for key in visible if manufacturer_names(records[key]) & _CF_MANUFACTURERS}
    retained = _allocated_ids(store, managed)
    ids = {key: retained[key] for key in visible if key in retained}
    for key in visible:
        if key not in ids:
            fields = {f['label']: f.get('value', '').strip() for f in records[key].get('fields', ())
                      if f['label'] in {'ID', 'System'}}
            ids[key] = (variant_display(data, key).get('source_code') or fields.get('ID')
                        or records[key].get('source_code') or fields.get('System') or key)
    ids.update({alias: ids[target] for alias, target in data['_aliases'].items() if target in ids})
    visible_ids = set(visible)
    lookup = {retained[key]: key for key in visible if key in retained}
    for alias, target in data['_aliases'].items():
        if alias in retained and target in visible_ids:
            # Preserve the search value of a formerly visible record's own
            # code. The canonical record still displays its own number only.
            lookup[retained[alias]] = target
    data['_technical_id_lookup'] = lookup
    data['_technical_allocated_ids'] = {key: code for key, code in ids.items()
                                       if data['_aliases'].get(key, key) in retained}
    data['_technical_public_ids'] = ids


def index_public_records(data):
    """Index the final public captions, classifications and reviewed fields."""
    data['_technical_relevance_fields'] = {}
    for facets in data['_technical_discovery'].values():
        for name, values in facets.items():
            if any('bondeck' in value.casefold() for value in values):
                facets[name] = list(dict.fromkeys(bondek(value) for value in values))
    for definitions in (data['_filters']['technical'], data['_canonical_library_filters']):
        for definition in definitions:
            seen = set()
            options = []
            for option in definition.get('options', ()):
                value = bondek(option['value'])
                if value not in seen:
                    options.append({**option, 'value': value, 'label': bondek(option['label'])})
                    seen.add(value)
            definition['options'] = options
    for key in data['_visible']['technical']:
        item = data['_technical_public_records'][key]
        data['_searches']['technical'][key] = _search_evidence(data, key, item, variant_display(data, key))


def index_card_lines(data):
    """Index the displayed names after all record, classification and field reviews."""
    cards = data['_technical_card_lines']
    searches = data['_searches']['technical']
    for key in data['_visible']['technical']:
        card = cards[key] = technical_card_lines(data, key)
        searches[key] = product_text(searches[key] + '\n' + '\n'.join(card.values())).casefold()
        relevance = data['_technical_relevance_fields']
        relevance[key] = tuple(product_text(value) for value in relevance[key])

