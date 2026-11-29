"""Reviewed drawings bound to a single Technical Library installation."""
from itertools import groupby

from .firefly_reference_review import fingerprint


ASSIGNMENT_TABLE = '''CREATE TABLE IF NOT EXISTS technical_library_image_assignments (
    item_id TEXT NOT NULL, record_sha256 TEXT NOT NULL, original_id TEXT NOT NULL,
    image_id TEXT NOT NULL, caption TEXT NOT NULL, provenance TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (item_id, original_id)
)'''

# A colon cannot occur in a source asset ID. Numbered slots belong only to
# installations whose manufacturer gallery was empty at the reviewed fingerprint.
ADDITIONAL_DRAWING_PREFIX = 'additional-drawing:'
# A separate slot pairs a reviewed installation detail with an existing product gallery.
INSTALLATION_DRAWING_SLOT = 'installation-drawing:001'
ASSIGNMENT_REVISION_INDEX = ('CREATE INDEX IF NOT EXISTS technical_library_image_revisions '
                             'ON technical_library_image_assignments(revision)')


def ensure_assignment_schema(db):
    """Create or upgrade the drawing assignments inside the publisher's transaction."""
    if not db.in_transaction:
        raise RuntimeError('Drawing schema changes require an active write transaction.')
    db.execute(ASSIGNMENT_TABLE)
    primary_key = [name for _, name, _, _, _, position in
                   sorted(db.execute('PRAGMA table_info(technical_library_image_assignments)'), key=lambda col: col[5])
                   if position]
    if primary_key == ['item_id', 'original_id']:
        db.execute(ASSIGNMENT_REVISION_INDEX)
        return
    if primary_key != ['item_id']:
        raise ValueError('Unexpected Technical Library drawing assignment schema.')
    db.execute('ALTER TABLE technical_library_image_assignments RENAME TO technical_library_image_assignments_legacy')
    db.execute(ASSIGNMENT_TABLE)
    columns = 'item_id, record_sha256, original_id, image_id, caption, provenance, revision'
    db.execute(f'INSERT INTO technical_library_image_assignments ({columns}) '
               f'SELECT {columns} FROM technical_library_image_assignments_legacy')
    db.execute('DROP TABLE technical_library_image_assignments_legacy')
    db.execute(ASSIGNMENT_REVISION_INDEX)


def assignment_stamp(db):
    # This optional table is created by the publisher, including on older installations.
    if not db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='technical_library_image_assignments'").fetchone():
        return (0, 0)
    return tuple(db.execute('SELECT count(*), COALESCE(sum(revision), 0) FROM technical_library_image_assignments').fetchone())


def substitute_image(record, original_id, image_id, caption):
    return substitute_images(record, {original_id: (image_id, caption)})


def substitute_images(record, replacements):
    """Resolve all slots against the unmodified record. An empty target removes a source attachment."""
    owners = (record, *record.get('fields', ()))
    existing = {image['id'] for owner in owners for image in owner.get('images', ())}
    if not existing and '' in replacements:
        supplemental = sorted(slot for slot in replacements if slot.startswith(ADDITIONAL_DRAWING_PREFIX))
        images = {}
        for slot in ('', *supplemental):
            image_id, caption = replacements[slot]
            if image_id:
                images.setdefault(image_id, {'id': image_id, 'caption': caption})
        if not images:
            return record
        result = {**record, 'images': list(images.values())}
        if result.get('diagram_status') == 'The selector does not publish a source diagram for these variants.':
            del result['diagram_status']
        return result
    targets = {replacements[original][0] for original in existing.intersection(replacements)}
    installation = replacements.get(INSTALLATION_DRAWING_SLOT) if existing else None
    if not targets and not installation:
        return record
    seen = set()

    def gallery(owner):
        images = []
        for image in owner.get('images', ()):
            if image['id'] in replacements:
                image_id, caption = replacements[image['id']]
                if not image_id:
                    continue
                image = {**image, 'id': image_id, 'caption': caption}
                if 'captions' in image:
                    image['captions'] = [caption] if caption else []
            if image['id'] in targets:
                if image['id'] in seen:
                    continue
                seen.add(image['id'])
            images.append(image)
        return {**owner, 'images': images} if images != owner.get('images', []) else owner

    result = gallery(record)
    fields = [gallery(field) for field in record.get('fields', ())]
    if any(original is not new for original, new in zip(record.get('fields', ()), fields)):
        result = {**result, 'fields': fields}
    if installation:
        image_id, caption = installation
        displayed = {image['id'] for owner in (result, *fields) for image in owner.get('images', ())}
        if displayed and image_id and image_id not in displayed:
            detail = {'id': image_id, 'caption': caption, 'installation_detail': caption}
            if result.get('images'):
                result = {**result, 'images': [*result['images'], detail]}
            else:
                # Keep field-only product galleries and their catalogue thumbnail in place.
                index = next(i for i, field in enumerate(fields) if field.get('images'))
                fields[index] = {**fields[index], 'images': [*fields[index]['images'], detail]}
                result = {**result, 'fields': fields}
    return result


def apply_image_assignments(data, db, prior_rating_records=None):
    records = data['_technical_public_records']
    originals = {}
    rows = db.execute('SELECT item_id,record_sha256,original_id,image_id,caption '
                      'FROM technical_library_image_assignments ORDER BY item_id, original_id')
    for key, assignments in groupby(rows, key=lambda row: row[0]):
        record = records.get(key)
        if not record:
            continue
        expected = {fingerprint(record)}
        if prior_rating_records and key in prior_rating_records:
            # The same physical assembly can have a corrected catalogue FRL.
            expected.update(fingerprint(previous) for previous in prior_rating_records[key])
        replacements = {old: (new, caption) for _, source_hash, old, new, caption in assignments
                        if source_hash in expected}
        updated = substitute_images(record, replacements)
        if updated is not record:
            if len(expected) > 1:
                data.setdefault('_technical_image_source_hashes', {})[key] = expected
            originals[key] = record
            records[key] = updated
            for owner in (updated, *updated.get('fields', ())):
                data['_manual_technical_images'].update(image['id'] for image in owner.get('images', ())
                                                       if image['id'].startswith('technical-source-'))
    return originals
