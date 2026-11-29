"""User-owned Technical Library records, outside supplier evidence and pricing.

Source and variant validation completes before these overlays are published.
Revisions prevent stale editors overwriting a newer save. Supplier files and
calculator inputs are never written by this module.
"""
from collections import OrderedDict
from copy import deepcopy
import hashlib
import json
import re

from .catalog import ValidationError
from .firestopping_library import (FirestoppingLibrary, LibraryConflict, MAX_DIAGRAM_BYTES,
                                   diagram_upload, encoded, timestamp, empty_library)
from .firefly_reference_review import fingerprint
from .reference_library import ReferenceNotFound, identifier, record_image_ids
from .illustration_contacts import present_illustration_contacts
from .technical_variant_presentation import variant_display
from .technical_discovery import ALLPROOF_MANUAL_SOURCE, BOSS_SELECTOR_SOURCE, SNAP_FILTER_SOURCE
from .technical_prose import public_prose_fields
from .technical_rating_fields import separate_rating_fields, split_rating
from .technical_installation_text import ryanfire_editor_fields
from .technical_manufacturers import discovery_manufacturers
from .technical_service_classification import NON_SERVICE_CATEGORIES, project_classifications
from .technical_physical_fields import canonical_barrier_type, compile_selector_constructions, technical_browse_substrates
from .technical_field_layout import order_technical_fields
from .technical_image_assignments import ASSIGNMENT_REVISION_INDEX, apply_image_assignments, assignment_stamp
from .technical_public_ids import PUBLIC_ID_TABLE, assign_public_ids, bondek, index_card_lines, index_public_records, public_item
from .trafalgar_remaining_early import project_narrowed_maxilite
from .trafalgar_beam_ratings import project_wrap_free_beams
from .library_opening_types import OPENING_TYPES, project_opening_types
from .library_report_links import valid_manual_report_url
from .library_facets import (canonical_services,
                             SERVICE_DISCOVERY_GENERALIZATIONS)
from .library_classifications import FACETS, classification_filters
from .library_filter_groups import discovery_categories, display_category, grouped_filter_options, technical_report_options
from .library_substrates import browse_substrates, substrate_options
from .scope_review_publication import apply_publication, publication_stamp, revised_fields
from .library_entry_fields import public_library_entry, retired_review_label
from .technical_frl_presentation import compact_frl_wording

PENETRATION_KEYS = {'type': 'penetration_type', 'services': 'service_type'}
FIELD_FACETS = {'Manufacturer': 'manufacturer', 'Substrate': 'substrate',
                'Orientation': 'orientation', 'Type': 'type', 'Category': 'category',
                'Services': 'services', 'FRL': 'frl', 'Report Number': 'report'}
NEW_FIELDS = ('Manufacturer', 'System Products', 'Barrier Type', 'Barrier Construction',
              'Category', 'Services', 'Service', 'Service Size / Configuration',
              'Installation Details')
REQUIRED_PHYSICAL_FIELDS = ('System Products', 'Barrier Type', 'Barrier Construction')
_EMPTY_DETAIL = {'', '-', '—', 'n/a', 'none', 'unknown', 'not specified', 'not recorded'}
UNASSESSED_FRL = 'Not assessed'
MAX_UPLOADED_DIAGRAMS = 16
SOURCE_IMAGE_PREFIX = 'technical-source-'

# A supplier drawing can appear in thousands of records. Its identity and
# lifetime are independent of any one editable record.
SOURCE_IMAGE_TABLE = '''CREATE TABLE IF NOT EXISTS technical_library_source_images (
    id TEXT PRIMARY KEY, image_data BLOB NOT NULL
)'''


def text(value, maximum, *, blank=True):
    if not isinstance(value, str) or len(value) > maximum or '\x00' in value or (not blank and not value.strip()):
        raise ValidationError('Enter valid Technical Library text within the field limit.')
    return value


def uploaded_diagram_id(owner, digest):
    return 'technical-upload-' + hashlib.sha256(f'{owner}:{digest}'.encode()).hexdigest()


def prepare_diagrams(owner, record, change):
    if not isinstance(change, dict) or set(change) != {'remove', 'uploads'}:
        raise ValidationError('Choose the Technical Library diagrams to save.')
    existing = record.get('images', [])
    uploaded = {image['id'] for image in existing if image.get('user_uploaded')}
    remove, uploads = change['remove'], change['uploads']
    if not isinstance(remove, list) or any(not isinstance(key, str) or key not in uploaded for key in remove):
        raise ValidationError('Only diagrams uploaded to this item can be removed.')
    if not isinstance(uploads, list) or len(uploads) + len(uploaded.difference(remove)) > MAX_UPLOADED_DIAGRAMS:
        raise ValidationError('Include at most 16 uploaded diagrams per Technical Library item.')
    if any(not isinstance(item, dict) or not isinstance(item.get('content_base64'), str) for item in uploads):
        raise ValidationError('Choose valid diagram image files.')
    encoded_files = [item['content_base64'] for item in uploads]
    total_bytes = sum((len(value) // 4) * 3 - int(value.endswith('=')) - int(value.endswith('=='))
                      for value in encoded_files)
    if total_bytes > MAX_DIAGRAM_BYTES:
        raise ValidationError('Choose at most 15 MB of diagram files per save.')
    images = [image for image in existing if image['id'] not in remove]
    retained = {image['id'] for image in images}
    blobs = {}
    for item in uploads:
        rendered = diagram_upload(item)
        key = uploaded_diagram_id(owner, rendered['sha256'])
        if key in retained:
            continue
        filename = re.split(r'[/\\]', item['filename'])[-1]
        if any(ord(char) < 32 for char in filename):
            raise ValidationError('Choose a diagram with a valid filename.')
        images.append({'id': key, 'caption': filename, 'user_uploaded': True})
        blobs[key] = rendered['image_data']
        retained.add(key)
    if existing or images:
        record['images'] = images
    return blobs


class TechnicalEdits:
    def __init__(self, store):
        self.store = store
        with store.connect() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS technical_library_items (
                    id TEXT PRIMARY KEY, revision INTEGER NOT NULL,
                    source_sha256 TEXT NOT NULL, created INTEGER NOT NULL,
                    deleted INTEGER NOT NULL DEFAULT 0, data TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS technical_library_item_revisions ON technical_library_items(revision);
                CREATE TABLE IF NOT EXISTS technical_library_diagrams (
                    id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES technical_library_items(id),
                    image_data BLOB NOT NULL
                );
                CREATE INDEX IF NOT EXISTS technical_library_diagrams_item ON technical_library_diagrams(item_id);
                CREATE TABLE IF NOT EXISTS technical_library_links (
                    penetration_id TEXT NOT NULL, technical_id TEXT NOT NULL,
                    penetration_source TEXT NOT NULL, technical_source TEXT NOT NULL,
                    linked INTEGER NOT NULL, updated_at TEXT NOT NULL,
                    revision INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY(penetration_id, technical_id)
                );
            ''')
            if 'revision' not in {row[1] for row in db.execute('PRAGMA table_info(technical_library_links)')}:
                db.execute('ALTER TABLE technical_library_links ADD COLUMN revision INTEGER NOT NULL DEFAULT 0')
            db.execute(SOURCE_IMAGE_TABLE)
            db.execute(PUBLIC_ID_TABLE)
            if db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='technical_library_image_assignments'").fetchone():
                db.execute(ASSIGNMENT_REVISION_INDEX)

    def read(self):
        with self.store.connect() as db:
            rows = {key: {'revision': rev, 'source_sha256': source, 'created': bool(created),
                          'deleted': bool(deleted), 'record': json.loads(data)}
                    for key, rev, source, created, deleted, data in db.execute(
                        'SELECT id,revision,source_sha256,created,deleted,data FROM technical_library_items')}
            links = list(db.execute('SELECT penetration_id,technical_id,penetration_source,technical_source,linked '
                                    'FROM technical_library_links ORDER BY penetration_id,technical_id'))
        return rows, links

    def stamp(self):
        with self.store.connect() as db:
            items = tuple(db.execute('SELECT count(*),COALESCE(sum(revision),0) FROM technical_library_items').fetchone())
            links = tuple(db.execute('SELECT count(*),COALESCE(sum(revision),0) FROM technical_library_links').fetchone())
            return items + links, assignment_stamp(db)

    def save(self, key, revision, source, record, *, created=False, deleted=False, diagrams=None,
             retain_image_from=()):
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            self.save_transaction(db, key, revision, source, record, created=created, deleted=deleted, diagrams=diagrams)
            if retain_image_from:
                sources = tuple(retain_image_from)
                placeholders = ','.join('?' for _ in sources)
                db.execute('UPDATE technical_library_image_assignments SET record_sha256=?, revision=revision+1 '
                           f'WHERE item_id=? AND record_sha256 IN ({placeholders})', (fingerprint(record), key, *sources))
        return revision + 1

    @staticmethod
    def save_transaction(db, key, revision, source, record, *, created=False, deleted=False, diagrams=None):
        """Write inside the caller's immediate transaction; revision checks also apply to batch imports."""
        current = db.execute('SELECT revision,source_sha256,created FROM technical_library_items WHERE id=?', (key,)).fetchone()
        if revision != (current[0] if current else 0) or (current and current[1] != source):
            raise LibraryConflict('This Technical Library item changed. Reopen it before saving.')
        if current:
            db.execute('UPDATE technical_library_items SET revision=?,deleted=?,data=?,updated_at=? WHERE id=?',
                       (revision + 1, int(deleted), encoded(record), timestamp(), key))
        else:
            db.execute('INSERT INTO technical_library_items VALUES (?,?,?,?,?,?,?)',
                       (key, 1, source, int(created), int(deleted), encoded(record), timestamp()))
        if deleted:
            db.execute('DELETE FROM technical_library_diagrams WHERE item_id=?', (key,))
        elif diagrams is not None:
            retained = {image['id'] for image in record.get('images', []) if image.get('user_uploaded')}
            old = db.execute('SELECT id FROM technical_library_diagrams WHERE item_id=?', (key,)).fetchall()
            db.executemany('DELETE FROM technical_library_diagrams WHERE id=?', [row for row in old if row[0] not in retained])
            db.executemany('INSERT OR IGNORE INTO technical_library_diagrams VALUES (?,?,?)',
                           [(image_id, key, payload) for image_id, payload in diagrams.items()])


class ManualTechnicalLibrary(FirestoppingLibrary):
    """Publish user overlays only after all installed source guards succeed."""
    def __init__(self, directory, store):
        super().__init__(directory, store)
        self.technical_edits = TechnicalEdits(store)
        self._manual_stamp = None
        self._manual_data = None
        self._manual_base = None

    @staticmethod
    def _canonical(data):
        return classification_filters(data['_filters']['technical'])

    @staticmethod
    def _technical_key(key, data):
        """Historical IDs address the one current editable record in a group."""
        identifier(key)
        if data is None:
            raise ReferenceNotFound()
        key = data['_aliases'].get(key, key)
        if key not in data['_technical_public_records']:
            raise ReferenceNotFound()
        return key

    def _identity(self, key, base, saved):
        if key in saved and saved[key]['created']:
            return saved[key]['source_sha256']
        item = base['_technical_public_records'].get(key)
        if item is None:
            raise ReferenceNotFound()
        return fingerprint({'source_record': self.technical_source_record(key, base), 'public_record': item})

    def _load(self):
        base = super()._load()
        edits_stamp, images_stamp = self.technical_edits.stamp()
        decision_stamp = publication_stamp(self.directory)
        stamp = id(base), edits_stamp, images_stamp, decision_stamp
        if stamp == self._manual_stamp:
            return self._manual_data
        saved, edges = self.technical_edits.read()
        if base is None:
            base = empty_library()
            self._validate(base)
        data = dict(base)
        data['_technical_card_lines'] = {}
        data['_listing_matches'] = OrderedDict()
        data['_listing_counts'] = {}
        for name in ('_records', '_searches', '_filters', '_links', '_visible'):
            data[name] = {kind: deepcopy(value) if name in ('_links', '_filters', '_visible') else dict(value)
                          for kind, value in base[name].items()}
        for name in ('_technical_public_records', '_technical_discovery', '_aliases', '_groups', '_technical_related_records'):
            data[name] = dict(base[name])
        data['_technical_discovery'] = {key: {**values, 'report': list(dict.fromkeys([
            *values.get('report', []), *values.get('document', [])]))}
            for key, values in data['_technical_discovery'].items()}
        data['_manual_technical_sources'] = {}
        former = {key: set(choices) for key, choices in base['_technical_former_classifications'].items()}
        data['_technical_former_classifications'] = former
        data['_manual_technical_images'] = set()
        # Preserve catalogue order while applying thousands of manual additions and removals.
        visible = dict.fromkeys(data['_visible']['technical'])
        for key, edit in saved.items():
            if edit['created']:
                if key in base['_technical_public_records']:
                    raise LibraryConflict('A source item conflicts with a user-created Technical Library ID.')
            elif key not in base['_technical_public_records'] or self._identity(key, base, saved) != edit['source_sha256']:
                # Retain the edit in storage and expose the current supplier
                # record. An edit cannot silently acquire another source.
                continue
            if edit['deleted']:
                members = set(data['_groups'].get(key, [key]))
                for member in members:
                    data['_technical_public_records'].pop(member, None)
                    visible.pop(member, None)
                continue
            record = deepcopy(edit['record'])
            data['_manual_technical_images'].update(image['id'] for image in record.get('images', [])
                if image.get('user_uploaded') or image.get('id', '').startswith(SOURCE_IMAGE_PREFIX))
            data['_manual_technical_sources'][key] = edit['source_sha256']
            data['_technical_public_records'][key] = record
            data['_records']['technical'][key] = record
            data['_technical_discovery'][key] = deepcopy(record['filter_values'])
            if 'frl' in record['filter_values']:
                data['_technical_discovery'][key]['frl'] = list(dict.fromkeys(
                    split_rating(value)[0] for value in record['filter_values']['frl']))
            for facet in ('category', 'services'):
                previous = record.get('former_inspection_choices', {}).get(facet)
                if previous:
                    former[key, facet] = set(previous)
                else:
                    former.pop((key, facet), None)
            display = variant_display(data, key)
            data['_searches']['technical'][key] = '\n'.join([
                *data['_groups'].get(key, [key]), record['title'],
                display.get('source_code', ''), display.get('configuration', ''),
                *(f.get('value', '') for f in public_prose_fields(record))]).casefold()
            # Preserve the source-reviewed group when its canonical record
            # is edited. Only a newly authored record starts its own group.
            if edit['created']:
                data['_aliases'][key] = key
                data['_groups'][key] = [key]
                parent = record.get('alternative_to')
                if parent and parent != key:
                    related = data['_technical_related_records']
                    for owner, target in ((parent, key), (key, parent)):
                        related[owner] = list(dict.fromkeys([*related.get(owner, []), target]))
            data['_links']['technical'].setdefault(key, [])
            visible[key] = None
        data['_visible']['technical'] = list(visible)
        assign_public_ids(data, self.technical_edits.store)
        project_narrowed_maxilite(data)
        original_beams = project_wrap_free_beams(data)
        present = set(data['_technical_public_records'])
        data['_technical_related_records'] = {key: [target for target in values if target in present]
            for key, values in data['_technical_related_records'].items() if key in present}
        data['_links']['technical'] = {key: values for key, values in data['_links']['technical'].items() if key in present}
        for values in data['_links']['penetration'].values():
            values[:] = [link for link in values if link['id'] in present]
            for link in values:
                link['title'] = data['_technical_public_records'][link['id']]['title']
        created_penetrations = self.edits.created()
        for left, right, left_source, right_source, linked in edges:
            if left not in data['_records']['penetration'] or right not in present:
                continue
            own = created_penetrations.get(left)
            current_left = own['source_sha256'] if own else self._source_hash(base)
            if current_left != left_source or self._identity(right, base, saved) != right_source:
                continue
            for kind, source, target in (('penetration', left, right), ('technical', right, left)):
                values = data['_links'][kind].setdefault(source, [])
                values[:] = [entry for entry in values if entry['id'] != target]
                if linked:
                    target_kind = 'technical' if kind == 'penetration' else 'penetration'
                    target_record = data['_technical_public_records'][target] if target_kind == 'technical' else data['_records']['penetration'][target]
                    values.append({'kind': target_kind, 'id': target, 'title': target_record['title'], 'relationship': 'Manually linked.', 'origin': 'user'})
        selector_constructions = compile_selector_constructions(data, data['_technical_public_records'],
                                                                data['_technical_variant_lineage'])
        data['_technical_selector_constructions'] = selector_constructions
        for key, values in data['_technical_discovery'].items():
            if key in data['_technical_public_records']:
                item = data['_technical_public_records'][key]
                values = data['_technical_discovery'][key] = project_classifications(item, values, former)
                if 'substrate' in values:
                    values['substrate'] = technical_browse_substrates(item, values['substrate'], selector_constructions.get(key, ()))
                values['type'] = project_opening_types(item, values.get('type', []))
                values['manufacturer'] = discovery_manufacturers(item, values.get('manufacturer', []))
        canonical = self._canonical(data)
        # New reports/manufacturers are user-authored metadata, not new
        # passive-fire classifications. Classification values stay canonical.
        visible_records = [data['_technical_public_records'][key] for key in data['_visible']['technical']]
        for definition in canonical:
            facet = definition['key']
            if facet == 'type':
                continue  # Opening Types always use the two editor choices.
            if facet == 'report':
                definition['options'] = technical_report_options(visible_records, data['_technical_discovery'])
                continue
            known = {option['value'] for option in definition['options']}
            keys = data['_visible']['technical'] if facet == 'manufacturer' else data['_manual_technical_sources']
            if facet == 'frl':
                keys = keys.keys() | original_beams.keys()
            for key in keys:
                record = data['_technical_public_records'][key]
                # These suppliers publish assessed values outside the original catalogue.
                source = record.get('source_label')
                values = data['_technical_discovery'][key].get(facet, [])
                snap_option = source == SNAP_FILTER_SOURCE and facet in ('substrate', 'frl', 'services')
                selector_option = source == BOSS_SELECTOR_SOURCE and facet in ('substrate', 'frl', 'services', 'category', 'orientation')
                for value in values:
                    exact_rating = facet == 'frl' and ('45' in value.split('/') or value == '-/300/300')
                    if (facet not in ('report', 'manufacturer') and source != ALLPROOF_MANUAL_SOURCE
                            and not (snap_option or selector_option or exact_rating)):
                        continue
                    if value not in known and value != UNASSESSED_FRL:
                        definition['options'].append({'value': value, 'label': value})
                        known.add(value)
            if facet == 'substrate':
                observed = {value for key in data['_visible']['technical']
                            for value in data['_technical_discovery'][key].get('substrate', ())}
                known.update(observed.intersection({'AAC block wall', 'WALSC Wall', 'FIREFLYBatt wall'}))
                if 'Not specified' not in observed:
                    known.discard('Not specified')
                definition['options'] = substrate_options(known)
            elif facet in ('services', 'frl'):
                definition['options'] = grouped_filter_options(facet, definition['options'])
        data['_canonical_library_filters'] = canonical
        data['_filters']['technical'] = deepcopy(canonical)
        data['_filters']['penetration'] = [{**deepcopy(entry), 'key': PENETRATION_KEYS.get(entry['key'], entry['key'])} for entry in canonical]
        facet_spellings = {}
        for entry in canonical:
            matches = {}
            for option in entry['options']:
                matches.setdefault(option['value'].casefold(), set()).add(option['value'])
            # An ambiguous case-fold match cannot select a different label.
            facet_spellings[PENETRATION_KEYS.get(entry['key'], entry['key'])] = {
                folded: next(iter(values)) for folded, values in matches.items() if len(values) == 1}
        for key, record in list(data['_records']['penetration'].items()):
            record = deepcopy(record)
            values = record.setdefault('filter_values', {})
            source_services = values.get('service_type', [])
            if source_services:
                # Existing discovery aliases/generalizations also apply to
                # Firestopping search. Keep historical tokens for old queries;
                # never replace the source field or calculator K value.
                values['service_type'] = list(dict.fromkeys([
                    *source_services, *canonical_services(source_services),
                    *(SERVICE_DISCOVERY_GENERALIZATIONS[value.strip().casefold()]
                      for value in source_services if value.strip().casefold() in SERVICE_DISCOVERY_GENERALIZATIONS)]))
            values['category'] = discovery_categories(values.get('category', []), values.get('service_type', []))
            values['report'] = list(dict.fromkeys(value for link in data['_links']['penetration'].get(key, [])
                for value in data['_technical_discovery'].get(link['id'], {}).get('report', data['_technical_discovery'].get(link['id'], {}).get('document', []))))
            # These are descriptive search facets, not workbook/pricing
            # inputs. Their spelling must match the shared dropdown values.
            for facet, spellings in facet_spellings.items():
                if facet in values:
                    values[facet] = list(dict.fromkeys(spellings.get(value.casefold(), value) for value in values[facet]))
            if 'substrate' in values:
                values['substrate'] = browse_substrates(record, values['substrate'])
            data['_records']['penetration'][key] = record
        index_public_records(data)
        if images_stamp[0]:
            with self.technical_edits.store.connect() as db:
                data['_original_technical_image_records'] = apply_image_assignments(data, db, original_beams)
        if decision_stamp is not None:
            apply_publication(data, self.directory)
        data['_technical_image_ids'] = record_image_ids(data['_technical_public_records'].values())
        index_card_lines(data)
        self._manual_stamp, self._manual_data, self._manual_base = stamp, data, base
        return data

    def overview(self):
        with self._lock:
            result = super().overview()
            data = self._load()
            for library in result['libraries']:
                library['filters'] = deepcopy(data['_filters'][library['id']]) if data else []
                if data and not data.get('_index_sha256'):
                    library['source_count'] = 0
            return result

    def calculator_classifications(self):
        # The composer reads the published listing before calculating. Reading
        # its last complete snapshot here avoids acquiring the library lock
        # while a pricing calculation holds the shared evaluation gate.
        data = self._manual_data
        fields = data['_filters']['technical'] if data is not None else classification_filters()
        return {field['key']: {option['value'].casefold() for option in field['options']}
                for field in fields if field['key'] in ('category', 'services', 'type', 'orientation', 'frl', 'substrate')}

    def listing(self, kind, **query):
        with self._lock:
            if kind == 'technical':
                query = {name: bondek(value) if isinstance(value, str) else value for name, value in query.items()}
            if 'category' in query:
                query['category'] = display_category(query['category'])
            if kind == 'technical' and 'document' in query:
                if query.get('report') and query['report'] != query['document']:
                    raise ValidationError('Choose one Report filter value.')
                query['report'] = query.pop('document')
            if kind == 'penetration' and isinstance(query.get('manufacturer'), str):
                requested = query['manufacturer']
                matches = {option['value'] for field in self._load()['_filters']['penetration']
                           if field['key'] == 'manufacturer' for option in field['options']
                           if option['value'].casefold() == requested.casefold()}
                if len(matches) == 1:
                    query['manufacturer'] = matches.pop()
            result = super().listing(kind, **query)
            if kind == 'technical':
                for record in result['items']:
                    record['editable'] = False
            return result

    def detail(self, kind, key):
        with self._lock:
            if kind == 'technical':
                key = self._technical_key(key, self._load())
            result = super().detail(kind, key)
            if kind == 'technical':
                result.pop('former_inspection_choices', None)
                result['editable'] = False
                result['user_authored'] = key in self._load().get('_manual_technical_sources', {})
            return result

    def asset(self, key, pdf=True):
        if not pdf and identifier(key).startswith(SOURCE_IMAGE_PREFIX):
            with self._lock:
                if key not in self._load().get('_manual_technical_images', ()):
                    raise ReferenceNotFound()
                with self.technical_edits.store.connect() as db:
                    row = db.execute('SELECT image_data FROM technical_library_source_images WHERE id=?', (key,)).fetchone()
                if row is None or SOURCE_IMAGE_PREFIX + hashlib.sha256(row[0]).hexdigest() != key:
                    raise ValidationError('The saved Technical Library source drawing could not be verified.')
                return row[0], 'image/png', key + '.png'
        if not pdf and identifier(key).startswith('technical-upload-'):
            with self._lock:
                data = self._load()
                if key in data.get('_manual_technical_images', ()):
                    with self.technical_edits.store.connect() as db:
                        row = db.execute('SELECT item_id, image_data FROM technical_library_diagrams WHERE id=?', (key,)).fetchone()
                    if row is None or uploaded_diagram_id(row[0], hashlib.sha256(row[1]).hexdigest()) != key:
                        raise ValidationError('The saved Technical Library diagram could not be verified.')
                    return row[1], 'image/jpeg', key + '.jpg'
        return super().asset(key, pdf)

    def technical_edit(self, key=None, *, for_display=True):
        with self._lock:
            data = self._load()
            saved, _ = self.technical_edits.read()
            if key is None:
                fields = order_technical_fields([{'label': label, 'value': ''} for label in NEW_FIELDS])
                record = {'title': '', 'fields': fields,
                          'filter_values': {key: [] for key, _ in FACETS}, 'sources': []}
                revision, source = 0, None
            else:
                key = self._technical_key(key, data)
                base = super()._load()
                source = self._identity(key, base, saved)
                if key in saved and saved[key]['source_sha256'] != source:
                    raise LibraryConflict('The supplier record changed. Review its source before editing the retained overlay.')
                # Saving a form must never bake an assigned drawing into its supplier record.
                originals = {} if for_display else data.get('_original_technical_image_records', {})
                record = deepcopy(originals.get(key, data['_technical_public_records'][key]))
                if (decision := data.get('_scope_decisions', {}).get(key)) and not for_display:
                    record['fields'] = revised_fields(record['fields'], decision)
                    record['scope_review_origin'] = decision['guard']
                    record.update(decision.get('caption', {}))
                record['fields'] = separate_rating_fields(record.get('fields', []))
                record['filter_values'] = deepcopy(data['_technical_discovery'][key])
                revision = saved.get(key, {}).get('revision', 0)
                if for_display:
                    record['fields'] = ryanfire_editor_fields(public_prose_fields(record))
                if for_display and (display := variant_display(data, key)):
                    record.update(display)
                    for field in record.get('fields', []):
                        if field['label'] == 'ID' and field.get('value') == key:
                            field['value'] = display['source_code']
                if for_display:
                    record = public_item(data, key, record, for_editor=True)
                    present_illustration_contacts(record, for_editor=True)
                    record = public_library_entry(record, technical=True)
                    record.pop('former_inspection_choices', None)
            # A technical reference can document a test outside an assessment's scope.
            # This editor choice is deliberately absent from rated system searches.
            filters = deepcopy(data['_canonical_library_filters'])
            ratings = next(entry['options'] for entry in filters if entry['key'] == 'frl')
            if not any(option['value'] == UNASSESSED_FRL for option in ratings):
                ratings.append({'value': UNASSESSED_FRL, 'label': UNASSESSED_FRL})
            return {'record': record, 'revision': revision, 'source_sha256': source, 'filters': filters,
                    'categories_allowing_na_services': sorted(NON_SERVICE_CATEGORIES)}

    def technical_save(self, key, body):
        with self._lock:
            if not isinstance(body, dict) or set(body) - {'diagrams'} != {'revision', 'source_sha256', 'title', 'fields', 'facets', 'report', 'request_key'}:
                raise ValidationError('Save the complete current Technical Library form.')
            if key is None and (not isinstance(body['request_key'], str) or not re.fullmatch(r'[a-f0-9]{32}', body['request_key'])):
                raise ValidationError('Start a new Technical Library form before saving.')
            if key is not None and body['request_key'] is not None:
                raise ValidationError('Existing item saves must retain their item identity.')
            context = self.technical_edit(key, for_display=False)
            if isinstance(body['revision'], bool) or body['revision'] != context['revision'] or body['source_sha256'] != context['source_sha256']:
                raise LibraryConflict('This Technical Library item changed. Reopen it before saving.')
            original = context['record']
            data = self._load()
            display = variant_display(data, original['id']) if key is not None else {}
            displayed = {**original, **display, 'fields': ryanfire_editor_fields(public_prose_fields(original))}
            if key is not None:
                displayed = public_item(data, original['id'], displayed, for_editor=True)
                displayed = public_library_entry(displayed, include_basis=False, technical=True)
            displayed_fields = {field['label']: field.get('value', '') for field in displayed['fields']}
            # An unchanged generated caption follows the selected configuration on
            # subsequent edits. Only a title explicitly changed in the form is stored.
            title = (original['title'] if key is not None and body['title'] == displayed['title']
                     else text(body['title'], 1000, blank=False).strip())
            fields = body['fields']
            if not isinstance(fields, list) or len(fields) > 80:
                raise ValidationError('Include at most 80 Technical Library fields.')
            old_fields = {field['label']: field for field in context['record'].get('fields', [])}
            wrap_pair = ('Service Wrap', 'Installation Details')
            submitted_pair = {f['label']: f.get('value') for f in fields
                              if isinstance(f, dict) and f.get('label') in wrap_pair}
            shown_pair = {label: displayed_fields[label] for label in wrap_pair if label in displayed_fields}
            # A source wrap field can supply both displayed fields. Editing either
            # side materializes the pair so the next read cannot undo that edit.
            save_wrap_pair = ('Service Wrap' in old_fields and submitted_pair != shown_pair
                              and old_fields['Service Wrap'].get('value', '') != shown_pair.get('Service Wrap'))
            # The editor uses the short RISF label while the imported field retains its source name.
            if 'RISF' in displayed_fields and 'RISF' not in old_fields and 'Source service RISF' in old_fields:
                old_fields['RISF'] = old_fields.pop('Source service RISF')
            normalized, labels = [], set()
            for field in fields:
                if not isinstance(field, dict) or set(field) != {'label', 'value'}:
                    raise ValidationError('Technical fields accept a label and text value only.')
                label = text(field['label'], 120, blank=False).strip()
                if retired_review_label(label):
                    if label not in old_fields:
                        raise ValidationError('This field has been removed from library entries.')
                    continue
                if label in labels:
                    raise ValidationError('Use each Technical Library field label once.')
                labels.add(label)
                value = text(field['value'], 40000)
                if (label in REQUIRED_PHYSICAL_FIELDS and value.strip().casefold() in _EMPTY_DETAIL
                        and (key is None or displayed_fields.get(label, '').strip().casefold() not in _EMPTY_DETAIL)):
                    raise ValidationError(f'Enter {label} before saving.')
                if label == 'Barrier Type' and (key is None or value != displayed_fields.get(label)):
                    value = canonical_barrier_type(value)
                    if not value:
                        raise ValidationError('Choose a Barrier Type from Walls, Floors, Ceilings or Shaft Walls, or a combination of these.')
                if label == 'Installation Type':
                    if label in old_fields:
                        normalized.append(deepcopy(old_fields[label]))
                    continue
                if label == 'ID' and key is not None:
                    code = data.get('_technical_public_ids', {}).get(original['id'], '')
                    if code and (code.startswith('CF-') or value == code):
                        if label in old_fields:
                            normalized.append(deepcopy(old_fields[label]))
                        continue
                paired_edit = save_wrap_pair and label in wrap_pair
                if key is not None and label not in old_fields and value == displayed_fields.get(label) and not paired_edit:
                    continue
                previous = deepcopy(old_fields.get(label, {'label': label, 'value': ''}))
                # An unchanged projected field must not rewrite the source text on an unrelated edit.
                if (paired_edit or value != displayed_fields.get(label)) and not (
                        display and label == 'ID' and previous.get('value') == original['id'] and value == display['source_code']):
                    previous['value'] = value
                normalized.append(previous)
            if key is None:
                for label in REQUIRED_PHYSICAL_FIELDS:
                    if label not in labels:
                        raise ValidationError(f'Enter {label} before saving.')
            # Keep hidden source evidence used to derive other fields and bind the artwork.
            # Older forms cannot change retired fields and new forms cannot add them.
            normalized.extend(deepcopy(field) for label, field in old_fields.items()
                              if label not in labels and (label not in displayed_fields or label == 'ID'
                                                          or label in REQUIRED_PHYSICAL_FIELDS))
            facets = body['facets']
            if not isinstance(facets, dict) or set(facets) != {key for key, _ in FACETS}:
                raise ValidationError('Choose all Technical Library classifications.')
            definitions = {entry['key']: entry for entry in context['filters']}
            chosen = {}
            for facet, _ in FACETS:
                values = facets[facet]
                if not isinstance(values, list) or len(values) > 100 or any(not isinstance(value, str) for value in values) or len(set(values)) != len(values):
                    raise ValidationError('Choose each classification once.')
                if facet == 'type' and (len(values) != 1 or values[0] not in OPENING_TYPES):
                    raise ValidationError('Choose exactly one Type: Core hole or Oversized core hole.')
                allowed = {option['value'] for option in definitions[facet]['options']}
                retained = context['record'].get('filter_values', {}).get(facet, [])
                for value in values:
                    text(value, 1000, blank=False)
                    if facet not in ('report', 'manufacturer') and value not in allowed and value not in retained:
                        raise ValidationError('Choose a listed Technical Library classification.')
                if facet not in ('report',) and not values:
                    raise ValidationError('Assign Manufacturer, Substrate, Orientation, Type, Category, Services and FRL before saving.')
                chosen[facet] = list(values)
            if 'N/A' in chosen['services'] and (len(chosen['services']) != 1
                    or not set(chosen['category']) <= NON_SERVICE_CATEGORIES):
                raise ValidationError('Choose a service for each service-bearing category. Use N/A alone only for an opening or structural category without a service.')
            if UNASSESSED_FRL in chosen['frl'] and len(chosen['frl']) > 1:
                raise ValidationError('An unassessed reference cannot also have an assessed FRL.')
            report = body['report']
            if not isinstance(report, dict) or set(report) != {'number', 'url'}:
                raise ValidationError('Enter the report number and its URL.')
            report_number = text(report['number'], 1000, blank=False).strip()
            report_url = text(report['url'], 4000).strip()
            if report_url and not valid_manual_report_url(report_url):
                raise ValidationError('Enter a complete http or https report URL.')
            old_report = next((field for field in context['record'].get('fields', []) if field['label'] == 'Report Number'), None)
            old_links = old_report.get('report_links', []) if old_report else []
            retain_reports = bool(old_report and report_number == old_report.get('value', '').strip()
                                  and (not report_url or old_links and report_url == old_links[0]['url']))
            if not retain_reports and ('\n' in report_number or '\r' in report_number):
                raise ValidationError('Enter one report number and URL, or retain the existing complete report set.')
            chosen['report'] = ([value.strip() for value in old_report['value'].splitlines() if value.strip()] if retain_reports else [report_number])
            old_rating = old_fields.get('FRL')
            decision = data.get('_scope_decisions', {}).get(key, {})
            reviewed_rating = 'FRL' in decision.get('set', {}) or 'FRL' in decision.get('tables', {})
            source_rating = old_rating.get('value', '') if old_rating else ''
            wording_compacted = compact_frl_wording(source_rating) != source_rating
            retain_rating = bool(old_rating and (old_rating.get('table_links') or reviewed_rating or wording_compacted)
                                 and chosen['frl'] == original.get('filter_values', {}).get('frl', [])
                                 and all(field['value'] == displayed_fields.get('FRL')
                                         for field in fields if field['label'] == 'FRL'))
            normalized = [field for field in normalized if field['label'] not in FIELD_FACETS]
            for label, facet in FIELD_FACETS.items():
                field = {'label': label, 'value': '\n'.join(chosen[facet])}
                if facet == 'report':
                    field = deepcopy(old_report) if retain_reports else ({**field, 'report_links': [{'label': report_number, 'url': report_url}]} if report_url else field)
                elif facet == 'frl' and retain_rating:
                    field = deepcopy(old_rating)
                normalized.append(field)
            record = deepcopy(context['record'])
            created = key is None
            if created:
                key = 'user-technical-' + body['request_key']
                source = hashlib.sha256(key.encode()).hexdigest()
                record.update(id=key, subtitle='', summary='', source_label='User-created Technical Library item')
            else:
                key = context['record']['id']
                source = context['source_sha256']
                # Retain saved inspection aliases only while their original selection still applies.
                former = data['_technical_former_classifications']
                previous = {facet: sorted(former[key, facet]) for facet in ('category', 'services')
                            if (key, facet) in former
                            and set(chosen[facet]) == set(original['filter_values'].get(facet, []))}
                if previous:
                    record['former_inspection_choices'] = previous
                else:
                    record.pop('former_inspection_choices', None)
            if created or set(chosen['category']) != set(original['filter_values'].get('category', [])):
                record['authored_categories'] = list(chosen['category'])
            record.update(title=title, fields=normalized, filter_values=chosen, editable=True)
            diagrams = prepare_diagrams(key, record, body['diagrams']) if 'diagrams' in body else None
            record['notice'] = ('User-created Technical Library item.' if created else
                                'User-edited Technical Library item. Original supplier evidence is retained separately.')
            if created:
                previous = self.technical_edits.read()[0].get(key)
                if previous:
                    if previous['created'] and not previous['deleted'] and previous['record'] == record:
                        return {'saved': True, 'id': key, 'revision': previous['revision']}
                    raise LibraryConflict('This new-item request was already used. Start a new form.')
            retained = data.get('_original_technical_image_records', {}).get(key)
            retain_image_from = None
            if retained and retain_reports:
                # The editor regenerates classification fields and stores them in its own order.
                # Keep a reviewed drawing for an unrelated edit only if the installation is identical.
                def technical_fields(item):
                    return {f['label']: f for f in item['fields'] if f['label'] not in FIELD_FACETS}
                same_facets = all(set(chosen[facet]) == set(original['filter_values'].get(facet, []))
                                  for facet in chosen if facet != 'report')
                if (same_facets and technical_fields(original) == technical_fields(record)
                        and original.get('images', []) == record.get('images', [])):
                    retain_image_from = data.get('_technical_image_source_hashes', {}).get(key, {fingerprint(retained)})
            revision = self.technical_edits.save(key, context['revision'], source, record, created=created,
                                                 diagrams=diagrams, retain_image_from=retain_image_from)
            return {'saved': True, 'id': key, 'revision': revision}

    def technical_delete(self, key, body):
        with self._lock:
            if not isinstance(body, dict) or set(body) != {'revision', 'source_sha256'}:
                raise ValidationError('Reopen the Technical Library item before removing it.')
            context = self.technical_edit(key, for_display=False)
            if isinstance(body['revision'], bool) or body['revision'] != context['revision'] or body['source_sha256'] != context['source_sha256']:
                raise LibraryConflict('This Technical Library item changed. Reopen it before removing it.')
            key = context['record']['id']
            self.technical_edits.save(key, context['revision'], context['source_sha256'], context['record'], deleted=True)
            return {'deleted': True, 'id': key}

    def technical_link(self, key, body):
        with self._lock:
            identifier(key)
            if not isinstance(body, dict) or set(body) != {'penetration_ids'} or not isinstance(body['penetration_ids'], list) or not 1 <= len(body['penetration_ids']) <= 100:
                raise ValidationError('Choose between 1 and 100 Firestopping Library items.')
            ids = [identifier(value) for value in body['penetration_ids']]
            if len(set(ids)) != len(ids):
                raise ValidationError('Choose each Firestopping Library item once.')
            data = self._load()
            key = self._technical_key(key, data)
            if not data or key not in data['_technical_public_records'] or any(value not in data['_records']['penetration'] for value in ids):
                raise ReferenceNotFound()
            saved, _ = self.technical_edits.read()
            right_source = self._identity(key, super()._load(), saved)
            created = self.edits.created()
            with self.technical_edits.store.connect() as db:
                for left in ids:
                    source = created[left]['source_sha256'] if left in created else self._source_hash(data)
                    db.execute('INSERT INTO technical_library_links VALUES (?,?,?,?,?,?,?) ON CONFLICT(penetration_id,technical_id) DO UPDATE SET penetration_source=excluded.penetration_source,technical_source=excluded.technical_source,linked=1,updated_at=excluded.updated_at,revision=technical_library_links.revision+1',
                               (left, key, source, right_source, 1, timestamp(), 1))
            return {'linked': True, 'technical_id': key, 'penetration_ids': ids}

    def add_link(self, key, body):
        values = ([body.get('technical_id')] if isinstance(body, dict) and set(body) == {'technical_id'} else
                  body.get('technical_ids') if isinstance(body, dict) and set(body) == {'technical_ids'} else None)
        if not isinstance(values, list):
            return super().add_link(key, body)
        with self._lock:
            identifier(key)
            if not 1 <= len(values) <= 100 or any(not isinstance(value, str) for value in values) or len(set(values)) != len(values):
                raise ValidationError('Choose each Technical Library item once.')
            data = self._load()
            rights = list(dict.fromkeys(self._technical_key(value, data) for value in values))
            canonical_body = {'technical_id': rights[0]} if 'technical_id' in body else {'technical_ids': rights}
            saved, edges = self.technical_edits.read()
            owned_edges = {right for left, right, *_ in edges if left == key}
            if not any(saved.get(value, {}).get('created') or value in owned_edges for value in rights):
                return super().add_link(key, canonical_body)
            if not data or key not in data['_records']['penetration'] or any(value not in data['_technical_public_records'] for value in rights):
                raise ReferenceNotFound()
            base = super()._load(); created = self.edits.created(); left_source = created[key]['source_sha256'] if key in created else self._source_hash(base)
            identities = [(right, self._identity(right, base, saved)) for right in rights]
            with self.technical_edits.store.connect() as db:
                for right, source in identities:
                    db.execute('INSERT INTO technical_library_links VALUES (?,?,?,?,?,?,?) ON CONFLICT(penetration_id,technical_id) DO UPDATE SET penetration_source=excluded.penetration_source,technical_source=excluded.technical_source,linked=1,updated_at=excluded.updated_at,revision=technical_library_links.revision+1',
                               (key, right, left_source, source, 1, timestamp(), 1))
            result = {'linked': True, 'penetration_id': key, 'technical_ids': rights, 'created_ids': rights, 'existing_ids': []}
            if 'technical_id' in body:
                result.update(technical_id=rights[0], created=True)
            return result

    def remove_link(self, key, body):
        if not isinstance(body, dict) or set(body) != {'technical_id'}:
            return super().remove_link(key, body)
        with self._lock:
            identifier(key)
            right = self._technical_key(body['technical_id'], self._load())
            _, links = self.technical_edits.read()
            if not any(left == key and target == right for left, target, *_ in links):
                return super().remove_link(key, {'technical_id': right})
            with self.technical_edits.store.connect() as db:
                db.execute('UPDATE technical_library_links SET linked=0,updated_at=?,revision=revision+1 WHERE penetration_id=? AND technical_id=?', (timestamp(), key, right))
            return {'unlinked': True, 'penetration_id': key, 'technical_id': right}

    def _response(self, *args, **kwargs):
        result = super()._response(*args, **kwargs)
        data = self._load()
        definitions = {entry['key']: entry for entry in data.get('_canonical_library_filters', [])} if data else {}
        columns = {'J': 'category', 'K': 'services', 'L': 'type', 'M': 'orientation', 'N': 'frl', 'P': 'substrate', 'V': 'manufacturer'}
        for field in result['definition']['row_fields']:
            key = columns.get(field['column'])
            if key in definitions and definitions[key]['options']:
                field['type'] = 'select'
                field['options'] = [option['value'] for option in definitions[key]['options']]
                field['library_option_groups'] = deepcopy(definitions[key]['options'])
                field['library_filter_key'] = key
        return result
