"""Retire review fields after manufacturer evidence has been interpreted."""
from functools import lru_cache

from .firefly_wrap_presentation import remove_reviewed_beam_note, separate_firefly_wrap
from .library_collar_fixings import move_collar_fixings
from .library_entry_tables import compact_entry_tables
from .service_wrap_installation import separate_wrap_installation
from .technical_fields import FIELD_LABELS, LEGACY_LABELS
from .technical_frl_presentation import compact_frl_wording
from .technical_product_names import product_display
from .technical_table_navigation import field_tables


_RETIRED = {'assessment scope', 'source issue', 'source issues', 'source option', 'source options'}
_RETIRED.update(label.casefold() for label, target in {**FIELD_LABELS, **LEGACY_LABELS}.items()
                if target in ('Assessment Scope', 'Source Issues', 'Source Options'))


@lru_cache(maxsize=512)
def retired_review_label(label):
    return ' '.join(label.casefold().split()) in _RETIRED


def public_library_fields(fields):
    """Drop review fields and columns, retaining links and captions of surviving tables."""
    result = []
    remaps = {}
    changed = False
    for field in fields:
        label = field['label']
        if retired_review_label(label):
            changed = True
            continue
        if label == 'Installation Details' and (value := field.get('value')):
            cleaned = remove_reviewed_beam_note(value)
            if cleaned != value:
                changed = True
                field = {**field, 'value': cleaned}
        tables = field_tables(field)
        if any(retired_review_label(column) for table in tables for column in table['columns']):
            changed = True
            field = dict(field)
            kept = []
            remap = {}
            for index, table in enumerate(tables):
                indices = [i for i, column in enumerate(table['columns']) if not retired_review_label(column)]
                if not indices:
                    continue
                remap[index] = len(kept)
                if len(indices) < len(table['columns']):
                    table = {**table, 'columns': [table['columns'][i] for i in indices],
                             'rows': [[row[i] for i in indices] for row in table['rows']]}
                kept.append(table)
            singular = 'table' in field and 0 in remap
            field.pop('table', None)
            multiple = field.pop('tables', None)
            if singular:
                field['table'] = kept[0]
            if multiple is not None and kept[int(singular):]:
                field['tables'] = kept[int(singular):]
            if len(remap) != len(tables):
                remaps[label] = remap
                for name in ('table_captions', 'table_row_ids'):
                    if name in field:
                        values = field.pop(name)
                        if remap:
                            field[name] = [values[i] for i in remap]
        result.append(field)
    if not changed and not any(retired_review_label(link['field'])
                               for field in fields for link in field.get('table_links', ())):
        return fields
    for index, field in enumerate(result):
        if 'table_links' not in field:
            continue
        links = []
        for link in field['table_links']:
            target = link['field']
            if retired_review_label(target):
                continue
            if target in remaps:
                new_index = remaps[target].get(link['table_index'])
                if new_index is None:
                    continue
                link = {**link, 'table_index': new_index}
            links.append(link)
        if links != field['table_links']:
            result[index] = dict(field)
            if links:
                result[index]['table_links'] = links
            else:
                result[index].pop('table_links')
    return result


def public_library_entry(record, *, include_basis=True, technical=False):
    """Return cleaned entry data without changing cached source or revision hashes."""
    original = record.get('fields', [])
    fields = public_library_fields(original)
    fields = compact_entry_tables(fields, evidence_fields=original, sources=record.get('sources', ()))
    fields = move_collar_fixings(fields)
    fields = separate_firefly_wrap(record, fields)
    fields = separate_wrap_installation(record, fields)
    for index, field in enumerate(fields):
        if field['label'].casefold() == 'frl':
            value = field.get('value', '')
            cleaned = compact_frl_wording(value)
            if cleaned != value:
                if fields is original:
                    fields = list(fields)
                fields[index] = {**field, 'value': cleaned}
    if fields is not original:
        record = {**record, 'fields': fields}
        kept_labels = {f['label'] for f in fields}
        extra = [image for field in original if field['label'] not in kept_labels for image in field.get('images', ())]
        if extra:
            images = list(record.get('images', []))
            seen = {image['id'] for container in [record, *fields] for image in container.get('images', [])}
            for image in extra:
                if image['id'] not in seen:
                    images.append(image)
                    seen.add(image['id'])
            if images:
                record['images'] = images
    if include_basis and (basis := record.get('technical_basis')):
        basis = dict(basis)
        if 'source_fields' in basis:
            basis['source_fields'] = public_library_fields(basis['source_fields'])
        if 'fields' in basis.get('review', {}):
            review = basis['review']
            basis['review'] = {**review, 'fields': public_library_fields(review['fields'])}
        record = {**record, 'technical_basis': basis}
    return product_display(record) if technical else record
