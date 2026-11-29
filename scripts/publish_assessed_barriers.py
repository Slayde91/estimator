"""Separate explicitly enumerated wall/floor hosts while preserving their common system detail."""
from collections import Counter
from copy import deepcopy
from hashlib import sha256
import re

from estimator.firefly_reference_review import fingerprint
from estimator.library_substrates import canonical_substrate
from estimator.technical_table_navigation import field_tables
from scripts.publish_boss_barriers import BarrierEdit


MATERIAL = (r'concrete block|solid gypsum block|solid masonry block|hollow masonry block|'
            r'solid concrete|solid masonry|hebel\s*\(aac\)|hebel block|aac block|aac panel|concrete|masonry|aac|hebel')
SEPARATOR = r'(?:\s*/\s*|\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)'
MATERIAL_LIST = re.compile(r'\b(?:' + MATERIAL + r')(?:(?:' + SEPARATOR + r')(?:' + MATERIAL + r'))+(?!\w)', re.I)
MATERIAL_NAME = re.compile(MATERIAL, re.I)
LEAD = re.compile(r'^(?:source diagram:\s*)?(?:(?:min(?:imum)?[.\'’]?\s*)?\d+(?:\.\d+)?\s*mm\s*(?:thick|tick)?\s*,?\s*)?$', re.I)
STANDARD = 'Concrete must comply with AS/NZS 3600:2018 and masonry with AS 3700:2018.'
MAXILITE = ('AS 3600 concrete at least 90 mm thick or AS 3700 solid masonry. The wall with the proposed '
            'opening and the 60 mm Maxilite seal must each achieve at least -/120/120.')


def host_options(text):
    value = ' '.join(text.split())
    timber = re.fullmatch(r'Min\.?\s*130\s*mm thick Timberlink NeXTimber (wall|floor)\s*[–—-]\s*bare or '
                          r'(encapsulated in|lined with) FR plasterboard(.*)', value, re.I)
    if timber:
        direction, covered, common = timber.groups()
        host = f'Timberlink NeXTimber {direction}, minimum 130 mm thick{common}'.rstrip('.')
        finish = 'encapsulated' if covered.lower().startswith('encapsulated') else 'lined'
        return {'bare': f'Bare {host}.',
                finish: f'{finish.capitalize()} {host}. Use fire-rated plasterboard for the {direction} lining.'}
    # V17 and V18 each state one complete plasterboard alternative followed by
    # a separate group of rigid barriers. Their lining and rating conditions
    # must travel only with the construction to which they were assigned.
    divider = re.fullmatch(r'(Min\. 116 mm thick fire rated plasterboard wall, .*?'
                           r'Capable of min\. FRL of -/120/120 \(Item 32\)),\s*Or,\s*'
                           r'(Min\. 100 mm thick masonry, concrete, concrete block or AAC block wall\..+)', value, re.I)
    if divider:
        return {'plasterboard': divider[1] + '.', **host_options(divider[2])}
    if value == MAXILITE:
        shared = value[value.index('. The wall'):]
        return {'concrete': 'AS 3600 concrete at least 90 mm thick' + shared,
                'solid masonry': 'AS 3700 solid masonry' + shared}
    value = re.sub(r'Hollow or solid masonry block or solid conccrete wall',
                   'Hollow masonry block, solid masonry block or solid concrete wall', value, flags=re.I)
    value = re.sub(r'\bsolid concrete\s*/\s*masonry\b', 'Solid concrete/solid masonry', value, flags=re.I)
    # Hebel is the supplier's AAC product, not another material alternative.
    if re.search(r'\b(?:hebel\s*/\s*aac|aac\s*/\s*hebel)\b', value, re.I):
        return {}
    matches = list(MATERIAL_LIST.finditer(value))
    if not matches or not LEAD.fullmatch(value[:matches[0].start()]):
        return {}
    if re.search(r'&|separating element|combined wall/floor|secondary support|non-penetrated', value, re.I):
        return {}
    tokens = [m[0].casefold() for m in MATERIAL_NAME.finditer(matches[0][0])]
    # Multiple layers at different positions, composite assemblies and code
    # alternatives inside a single wall remain part of the same construction.
    if len(set(tokens)) < 2 or any([m[0].casefold() for m in MATERIAL_NAME.finditer(other[0])] != tokens
                                   for other in matches[1:]):
        return {}
    tail = value[matches[0].end():]
    if tail and not re.match(r'^\s*(?:wall|floor|\(|[.,;]|$)', tail, re.I):
        return {}
    result = {}
    for token in tokens:
        def replace(m):
            name = token.capitalize() if m[0][0].isupper() else token
            return re.sub('aac', 'AAC', re.sub('hebel', 'Hebel', name, flags=re.I), flags=re.I)
        result[token] = MATERIAL_LIST.sub(replace, value)
        if STANDARD in result[token]:
            selected = ('Concrete must comply with AS/NZS 3600:2018.' if token == 'concrete'
                        else 'Masonry must comply with AS 3700:2018.')
            result[token] = result[token].replace(STANDARD, selected)
    return result


def substrate_facets(material, barrier, original):
    if material in {'bare', 'encapsulated', 'lined'}:
        return list(original)
    direction = {name.lower().rstrip('s') for name in re.findall(r'\b(walls?|floors?)\b', barrier, re.I)}
    if not direction:
        direction = {v.rsplit(' ', 1)[-1] for v in original if v.endswith((' wall', ' floor'))}
    if not direction:
        return list(original)
    kind = ('Plasterboard' if material == 'plasterboard' else
            'Hebel' if material.startswith(('aac', 'hebel')) else
            'Solid gypsum block' if material == 'solid gypsum block' else 'Concrete/masonry')
    return sorted({canonical_substrate(f'{kind} {d}') for d in direction})


def _scoped_fields(public_fields, material, barrier):
    fields = deepcopy(public_fields)
    for field in fields:
        for table in field_tables(field):
            for col, header in enumerate(table['columns']):
                if header.strip().casefold() not in {'barrier construction', 'substrate', 'separating element',
                                                     'wall construction', 'support construction'}:
                    continue
                for row in table['rows']:
                    choices = host_options(row[col])
                    if material not in choices:
                        return None
                    row[col] = choices[material]
        if field['label'] == 'Barrier Construction':
            field['value'] = barrier
    return fields


def _family(data, key, record):
    lineage = data.get('_technical_variant_lineage', {}).get(key)
    if lineage:
        return lineage['parent_id']
    # Drawings are sometimes legitimately reused across different supplier
    # systems. Keep their published family IDs separate.
    return record.get('assessed_barrier_variant', {}).get('parent_id', key)


def _signature(fields, record, facets):
    return fingerprint({
        'fields': [f for f in fields if f['label'] not in {'ID', 'Substrate', 'Barrier Construction'}],
        'barrier': next((f for f in fields if f['label'] == 'Barrier Construction'), {}),
        'images': record.get('images', []), 'sources': record.get('sources', []),
        'facets': {k: v for k, v in facets.items() if k != 'substrate'}})


def build_host_plan(library):
    """Return independently editable barrier records, protecting prior titles, links and revisions."""
    data = library._load()
    base = library._manual_base
    saved, _ = library.technical_edits.read()
    raw = {r['id']: r for r in base['libraries']['technical']['items']}
    raw.update(base.get('_technical_variant_sources', {}))
    # The catalogue filter groups concrete and masonry. Read the actual
    # construction from each linked item's workbook or its current saved edit.
    penetration_hosts = {r['id']: r.get('filter_values', {}).get('substrate', [])
                         for r in library._data['libraries']['penetration']['items']}
    for pkey, edit in library.edits.all().items():
        inputs = edit['draft']['rows'][0]['inputs']
        if 'P' in inputs:
            penetration_hosts[pkey] = [inputs['P']]
    candidates, related, changes = [], {}, []
    counts = Counter()
    for key in data['_visible']['technical']:
        if key.startswith('boss-bf-'):
            continue
        record = data['_technical_public_records'][key]
        if record.get('assessed_barrier_variant'):
            continue
        public = library.detail('technical', key)
        src = next((f['value'] for f in public['fields'] if f['label'] == 'Barrier Construction'), '')
        if host_options(src):
            candidates.append(key)
            related[_family(data, key, record)] = {}
    candidate_set = set(candidates)
    for key in data['_visible']['technical']:
        record = data['_technical_public_records'][key]
        group = related.get(_family(data, key, record))
        if group is not None and key not in candidate_set:
            public = library.detail('technical', key)
            group[_signature(public['fields'], record, data['_technical_discovery'][key])] = key
    for key in candidates:
        record = data['_technical_public_records'][key]
        if key in saved and key not in data['_manual_technical_sources']:
            counts['stale saved overlay'] += 1
            continue
        public = library.detail('technical', key)
        fields = public['fields']
        barrier_field = next(f for f in fields if f['label'] == 'Barrier Construction')
        choices = host_options(barrier_field['value'])
        if not choices:
            counts['unresolved projected construction'] += 1
            continue
        # Preserve the existing route for the actual host used by linked
        # firestopping records. The alternative hosts are independently browsable.
        links = data['_links']['technical'].get(key, [])
        retain_linked_parent = False
        if links:
            concrete_labels = {'Concrete wall', 'Concrete soffit/slab'}
            links_use_concrete = all(
                bool(labels := penetration_hosts.get(link['id']))
                and set(labels) <= concrete_labels for link in links)
            if 'concrete' not in choices or not links_use_concrete:
                retain_linked_parent = True
            else:
                choices = {'concrete': choices['concrete'], **choices}
        groups = related[_family(data, key, record)]
        original_facets = data['_technical_discovery'][key]
        staged = []
        for material, barrier in choices.items():
            selected_fields = _scoped_fields(fields, material, barrier)
            if selected_fields is None:
                break
            scoped = substrate_facets(material, barrier, original_facets.get('substrate', []))
            facets = {**original_facets, 'substrate': scoped}
            for f in selected_fields:
                if f['label'] == 'Substrate':
                    f['value'] = '\n'.join(scoped)
            signature = _signature(selected_fields, record, facets)
            if signature not in groups:
                staged.append((material, barrier, selected_fields, facets, signature))
        else:
            if not staged:
                counts['all alternatives already represented'] += 1
                continue
            if links and staged[0][0] != 'concrete':
                retain_linked_parent = True
            created_count = 0
            for index, (material, barrier, selected_fields, facets, signature) in enumerate(staged):
                child = index > 0 or retain_linked_parent
                child_key = 'host-' + fingerprint([key, material])[:40] if child else key
                tag = {'parent_id': key, 'material': material}
                if child and child_key in saved and saved[child_key]['record'].get('assessed_barrier_variant') == tag:
                    continue
                if child and (child_key in saved or child_key in base['_technical_public_records']):
                    raise ValueError('Existing assessed barrier identity: ' + child_key)
                edited = dict(record)
                edited.pop('technical_basis', None)
                if child:
                    for metadata in ('canonical_id', 'consolidated_ids'):
                        edited.pop(metadata, None)
                    edited['alternative_to'] = key
                code = public.get('source_code', '')
                title = public['title']
                if child and code.startswith('CF-'):
                    title = title.replace(code, child_key, 1)
                label = re.sub('aac', 'AAC', material.capitalize(), flags=re.I)
                if material in {'bare', 'encapsulated', 'lined'}:
                    title, count = re.subn(r'bare or (?:encapsulated in|lined with) FR plasterboard', label,
                                           title, flags=re.I)
                else:
                    title, count = MATERIAL_LIST.subn(label, title)
                if not count:
                    title += ' — ' + label
                edited.update(id=child_key, title=title, fields=selected_fields,
                              filter_values=facets, assessed_barrier_variant=tag)
                prior = saved.get(child_key)
                if prior:
                    source_hash = prior['source_sha256']
                elif child:
                    source_hash = sha256(child_key.encode()).hexdigest()
                else:
                    source_hash = fingerprint({'source_record': raw[key],
                                               'public_record': base['_technical_public_records'][key]})
                changes.append(BarrierEdit(edited, source_hash, prior['revision'] if prior else 0,
                                          prior['created'] if prior else child))
                groups[signature] = child_key
                created_count += int(child)
            counts['split source entries'] += 1
            counts['new entries'] += created_count
            if retain_linked_parent:
                counts['original reference retained for mixed Firestopping links'] += 1
            continue
        counts['table has additional host-specific conditions'] += 1
    return changes, counts
