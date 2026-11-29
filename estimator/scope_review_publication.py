"""Publish reviewed Technical Library fields without rewriting manufacturer evidence."""
from hashlib import sha256
import gzip
import json
import logging

from .library_opening_types import OPENING_TYPES
from .technical_physical_fields import technical_browse_substrates
from .technical_field_layout import order_technical_fields
from .technical_relevance import primary_fields
from .scope_review_filters import refresh_publication_filters


PUBLICATION = 'approved-scope-decisions.json.gz'


def publication_stamp(directory):
    try:
        stat = (directory / 'reviews' / PUBLICATION).stat()
    except FileNotFoundError:
        return None
    return stat.st_mtime_ns, stat.st_size


def evidence_key(record):
    """Bind each decision to the technical evidence, independently of thumbnail assignments."""
    fields = [{key: value for key, value in field.items() if key != 'images'}
              for field in record.get('fields', []) if field.get('label') not in
              ('Diagrams & Figures', 'Artistic Illustration', 'Illustration')]
    evidence = [record['id'], record.get('title'), record.get('filter_values'), fields,
                record.get('sources', [])]
    return sha256(json.dumps(evidence, ensure_ascii=False, sort_keys=True,
                            separators=(',', ':')).encode('utf-8')).hexdigest()


def revised_fields(fields, change):
    """Preserve other values, sources and artwork. Retire links to superseded tables."""
    remove = change.get('remove', ())
    replacements = change.get('tables', {})
    new_text = change.get('set', {})
    result, seen = [], set()
    for previous in [*fields, *({'label': label, 'value': ''} for label in
            dict.fromkeys([*new_text, *replacements]) if not any(f['label'] == label for f in fields))]:
        label = previous['label']
        if label in remove:
            continue
        changed = label in replacements or label in new_text or (label == 'Report Number' and 'report_links' in change)
        links = [v for v in previous.get('table_links', ()) if v.get('field') not in replacements]
        if not changed and len(links) == len(previous.get('table_links', ())):
            result.append(previous)
            continue
        if label in seen:
            continue
        seen.add(label)
        field = dict(previous)
        if label in new_text:
            field['value'] = new_text[label]
        if label in replacements:
            for name in ('table','tables','table_captions','table_links'):
                field.pop(name, None)
            if replacements[label]:
                field['tables'] = replacements[label]
        elif 'table_links' in field:
            field['table_links'] = links
        if label == 'Report Number' and 'report_links' in change:
            if change['report_links']:
                field['report_links'] = change['report_links']
            else:
                field.pop('report_links', None)
        result.append(field)
    return order_technical_fields(result)


def reviewed_presentation(data, key, item):
    change = data.get('_scope_decisions', {}).get(key)
    if not change:
        return item
    return {**item, 'fields': revised_fields(item['fields'], change)}


def apply_publication(data, directory):
    """Apply the release after source, variant and illustration integrity checks."""
    with gzip.open(directory / 'reviews' / PUBLICATION, 'rt', encoding='utf-8') as f:
        release = json.load(f)
    if release.get('version') != 1:
        raise ValueError('Unsupported Technical Library decision release.')
    for key, decision in release['entries'].items():
        facets = decision.get('facets', {})
        if 'type' in facets and facets['type'] not in ([OPENING_TYPES[0]], [OPENING_TYPES[1]]):
            raise ValueError(f'Technical Library decision for {key} must assign exactly one opening Type.')
    if not release['entries']:
        # A withdrawal publishes the unmodified catalogue, including its original
        # search filters, register links and selectable options.
        data['_scope_review_status'] = dict(reviewed=0, pending=0, held=0, drifted=0, release=release['digest'])
        logging.getLogger(__name__).info('Technical Library review withdrawn %s', release['digest'])
        return
    changes = data['_scope_decisions'] = {}
    input_records = data['_scope_input_records'] = {}
    held, drifted = set(), set()
    source_records = data['_technical_public_records']
    visible = set(data['_visible']['technical'])
    for key, change in release['entries'].items():
        if key not in visible:
            continue
        record = source_records[key]
        authored = record.get('scope_review_origin') == change['guard']
        if not authored and evidence_key(record) != change['guard']:
            held.add(key)
            drifted.add(key)
            continue
        if change['hold']:
            held.add(key)
            continue
        if authored:
            # Keep automatically generated legacy fields retired on subsequent editor saves.
            named = {f['label']: f for f in record['fields']}
            changes[key] = {'guard':change['guard'], 'remove':[n for n in change['remove'] if n not in named],
                            'set':{n:named[n].get('value','') for n in change['set'] if n in named},
                            'tables':{n:([named[n]['table']] if named[n].get('table') else []) + named[n].get('tables',[])
                                      for n in change['tables'] if n in named}}
            continue
        changes[key] = change
        input_records[key] = record
        facets = {**data['_technical_discovery'][key], **change.get('facets', {})}
        if 'report' in change.get('facets', {}) and 'document' in facets:
            facets['document'] = facets['report']
        data['_technical_discovery'][key] = facets
        updated = {**record, **change.get('caption', {}), 'fields': revised_fields(record['fields'], change),
                   'filter_values': {**record.get('filter_values', {}), **change.get('facets', {})}}
        if 'substrate' in change.get('facets', {}):
            facets['substrate'] = technical_browse_substrates(
                updated, facets['substrate'], data.get('_technical_selector_constructions', {}).get(key, ()))
        if 'document' in facets and 'report' in change.get('facets', {}):
            updated['filter_values']['document'] = facets['report']
        source_records[key] = updated
        data.get('_technical_card_lines', {}).pop(key, None)
        if change.get('search') is not None:
            data['_searches']['technical'][key] = change['search'].casefold()
        data['_technical_relevance_fields'][key] = primary_fields(updated['fields'])
    # Withheld configurations retain their allocated identifiers and original source records.
    # Removing them from the public view also enforces direct-ID lookups and new picker selections.
    for key in held:
        source_records.pop(key, None)
    data['_visible']['technical'] = [key for key in data['_visible']['technical'] if key not in held]
    data['_technical_id_lookup'] = {code:key for code,key in data['_technical_id_lookup'].items() if key not in held}
    data['_technical_related_records'] = {key:[x for x in matches if x not in held]
                                         for key,matches in data['_technical_related_records'].items() if key not in held}
    for key, links in data['_links']['penetration'].items():
        data['_links']['penetration'][key] = [link for link in links if link['id'] not in held]
    refresh_publication_filters(data, release['entries'])
    pending = sum(bool(r['pending']) for k,r in release['entries'].items() if k in visible and k not in drifted) + len(drifted)
    data['_scope_review_status'] = {'reviewed':len(visible.intersection(release['entries'])), 'pending':pending,
                                   'held':len(held), 'drifted':len(drifted), 'release':release['digest']}
    logging.getLogger(__name__).warning('Technical Library field decisions applied %s', json.dumps(data['_scope_review_status'], sort_keys=True))
