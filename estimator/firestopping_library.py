"""Editable library items with live shared prices and revision checks.

The supplier bundle remains the original source. User saves are separate SQLite
records; neither the shared pricing library nor a project's draft is changed.
Current prices are computed by the workbook calculator on the server. Original
workbook prices and pricing captured in projects remain separate.
"""

from collections import OrderedDict
from contextlib import nullcontext
from copy import deepcopy
from datetime import datetime, timezone
import base64
import binascii
import hashlib
from io import BytesIO
import json
import logging
import math
from pathlib import Path
import re
import sqlite3
from threading import Lock, Thread

from PIL import Image, ImageOps, UnidentifiedImageError

from .catalog import ValidationError, configuration_catalog, validate_configuration
from .currency import current_currency
from .calculation_work import CalculationBusy, calculation_work
from .penetration_entry import validate_item_for_add, validate_material_quantity
from .penetration_calculator import (CALCULATION_POLICY_VERSION, PRICE_COLUMNS, calculate, canonical_frl,
                                     canonical_service_type, canonical_substrate, definition,
                                     engine_for_draft, normalize_draft, source_model)
from .reference_library import ReferenceLibrary, ReferenceNotFound, identifier
from .service_dimensions import FIELD_LABEL, service_size_field
from .firestopping_taxonomy import canonical_opening_type, category_service, display_details, is_blank_seal
from .library_facets import CATEGORIES, SERVICES
from .library_filter_groups import grouped_filter_options
from .library_opening_types import OPENING_TYPES
from .illustration_contacts import CONTACT_CAPTION, manufacturer_contact_url


class LibraryConflict(ValidationError):
    pass


FILTER_COLUMNS = {'manufacturer': ('Manufacturer', 'V'), 'category': ('Category', 'J'),
                  'service_type': ('Services', 'K'),
                  'penetration_type': ('Type', 'L'), 'orientation': ('Orientation', 'M'),
                  'frl': ('FRL', 'N'), 'substrate': ('Substrate', 'P')}
MANUAL_RELATIONSHIP = 'Manually linked.'
# Supplier aliases retain their existing numbers. User aliases have a separate
# durable range so a later supplier installation cannot renumber saved entries.
USER_ID_START = 100001
MAX_USER_ID = 999999999
MAX_DIAGRAM_BYTES = 15 * 1_048_576
MAX_DIAGRAM_PIXELS = 40_000_000
DIAGRAM_SIZE = (2000, 2000)
THUMBNAIL_SIZE = (240, 160)
TECHNICAL_PREVIEW_SIZE = (900, 520)
DIAGRAM_EXTENSIONS = {'.png': 'PNG', '.jpg': 'JPEG', '.jpeg': 'JPEG', '.webp': 'WEBP'}
UNCHANGED = object()
LOGGER = logging.getLogger(__name__)


def empty_library():
    return {'schema_version': 1, 'documents': [], 'images': [], 'links': [],
            'libraries': {kind: {'items': [], 'filters': []} for kind in ('penetration', 'technical')}}


def encoded(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def timestamp():
    return datetime.now(timezone.utc).isoformat()


def price(amount, label):
    if isinstance(amount, bool) or not isinstance(amount, (int, float)) or not math.isfinite(amount):
        raise ValidationError('The library item does not have a finite calculated price.')
    return {'amount': amount, 'currency': current_currency(), 'label': label}


def _diagram_image(payload):
    try:
        with Image.open(BytesIO(payload)) as opened:
            if opened.format not in {'PNG', 'JPEG', 'WEBP'}:
                raise ValidationError('Choose a PNG, JPEG or WebP image.')
            width, height = opened.size
            if width < 1 or height < 1 or width * height > MAX_DIAGRAM_PIXELS:
                raise ValidationError('The source diagram dimensions are too large.')
            image = ImageOps.exif_transpose(opened)
            image.load()
    except ValidationError:
        raise
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError, ValueError) as exc:
        raise ValidationError('The source diagram is not a valid PNG, JPEG or WebP image.') from exc
    if image.mode in {'RGBA', 'LA'} or 'transparency' in image.info:
        rgba = image.convert('RGBA')
        background = Image.new('RGB', rgba.size, 'white')
        background.paste(rgba, mask=rgba.getchannel('A'))
        image = background
    else:
        image = image.convert('RGB')
    image.thumbnail(DIAGRAM_SIZE, Image.Resampling.LANCZOS)
    return image


def _thumbnail_bytes(image, size=THUMBNAIL_SIZE):
    image.thumbnail(size, Image.Resampling.LANCZOS)
    small = BytesIO()
    image.save(small, format='JPEG', quality=86, optimize=True, progressive=True)
    return small.getvalue()


def _render_diagram(payload):
    """Return bounded, browser-safe JPEG display and thumbnail versions."""
    image = _diagram_image(payload)
    full = BytesIO()
    image.save(full, format='JPEG', quality=90, optimize=True, progressive=True)
    content = full.getvalue()
    return {'sha256': hashlib.sha256(content).hexdigest(), 'mime_type': 'image/jpeg',
            'width': image.width, 'height': image.height, 'image_data': content,
            'thumbnail_data': _thumbnail_bytes(image)}


def diagram_upload(value):
    if value is None:
        return None
    if not isinstance(value, dict) or set(value) != {'filename', 'content_base64'}:
        raise ValidationError('Choose one source diagram image to save.')
    filename, content = value['filename'], value['content_base64']
    if not isinstance(filename, str) or not filename or len(filename) > 255:
        raise ValidationError('The source diagram filename is invalid.')
    extension = Path(filename).suffix.lower()
    if extension not in DIAGRAM_EXTENSIONS:
        raise ValidationError('Choose a PNG, JPEG or WebP source diagram.')
    if not isinstance(content, str) or not content or len(content) > ((MAX_DIAGRAM_BYTES + 2) // 3) * 4:
        raise ValidationError('The source diagram must be no larger than 15 MB.')
    try:
        payload = base64.b64decode(content, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValidationError('The source diagram contains invalid image data.') from exc
    if not 0 < len(payload) <= MAX_DIAGRAM_BYTES:
        raise ValidationError('The source diagram must be no larger than 15 MB.')
    rendered = _render_diagram(payload)
    # The filename suffix is an early usability check. Pillow determines the
    # actual format and rejects malformed or unsupported image content.
    return rendered


class LibraryEdits:
    def __init__(self, store):
        self.store = store
        with store.connect() as db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS firestopping_prices (
                    token TEXT PRIMARY KEY, data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS firestopping_items (
                    id TEXT PRIMARY KEY, revision INTEGER NOT NULL,
                    source_sha256 TEXT NOT NULL, updated_at TEXT NOT NULL,
                    data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS firestopping_created (
                    id TEXT PRIMARY KEY, library_number INTEGER NOT NULL UNIQUE,
                    request_key TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL,
                    created_at TEXT NOT NULL, data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS firestopping_links (
                    penetration_id TEXT NOT NULL, technical_id TEXT NOT NULL,
                    penetration_source TEXT NOT NULL, technical_source TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    PRIMARY KEY(penetration_id, technical_id)
                );
                CREATE TABLE IF NOT EXISTS firestopping_unlinks (
                    penetration_id TEXT NOT NULL, technical_id TEXT NOT NULL,
                    penetration_source TEXT NOT NULL, technical_source TEXT NOT NULL,
                    unlinked_at TEXT NOT NULL,
                    PRIMARY KEY(penetration_id, technical_id)
                );
                CREATE TABLE IF NOT EXISTS firestopping_images (
                    item_id TEXT PRIMARY KEY,
                    sha256 TEXT NOT NULL,
                    mime_type TEXT NOT NULL,
                    width INTEGER NOT NULL,
                    height INTEGER NOT NULL,
                    image_data BLOB NOT NULL,
                    thumbnail_data BLOB NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS firestopping_deleted (
                    id TEXT PRIMARY KEY,
                    source_sha256 TEXT NOT NULL,
                    deleted_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS firestopping_live_prices (
                    id TEXT PRIMARY KEY,
                    fingerprint TEXT NOT NULL,
                    amount REAL NOT NULL
                );
            ''')

    def stamp(self):
        with self.store.connect() as db:
            return db.execute('SELECT count(*),COALESCE(sum(revision),0) FROM firestopping_items').fetchone()

    def all(self):
        with self.store.connect() as db:
            return {key: {'revision': rev, 'source_sha256': source, 'updated_at': updated, **json.loads(data)}
                    for key, rev, source, updated, data in db.execute('SELECT id,revision,source_sha256,updated_at,data FROM firestopping_items')}

    def created(self):
        with self.store.connect() as db:
            return {key: json.loads(data) for key, data in db.execute('SELECT id,data FROM firestopping_created ORDER BY library_number')}

    def links(self):
        with self.store.connect() as db:
            return list(db.execute('SELECT penetration_id,technical_id,penetration_source,technical_source FROM firestopping_links ORDER BY rowid'))

    def unlinks(self):
        with self.store.connect() as db:
            return list(db.execute('SELECT penetration_id,technical_id,penetration_source,technical_source FROM firestopping_unlinks ORDER BY rowid'))

    def deleted(self):
        with self.store.connect() as db:
            return {key: {'source_sha256': source, 'deleted_at': deleted}
                    for key, source, deleted in db.execute(
                        'SELECT id,source_sha256,deleted_at FROM firestopping_deleted')}

    def image(self, key):
        with self.store.connect() as db:
            row = db.execute('SELECT sha256,mime_type,width,height,image_data,thumbnail_data,updated_at '
                             'FROM firestopping_images WHERE item_id=?', (key,)).fetchone()
        if row is None:
            return None
        return dict(zip(('sha256', 'mime_type', 'width', 'height', 'image_data',
                         'thumbnail_data', 'updated_at'), row))

    def overlay_stamp(self):
        with self.store.connect() as db:
            return tuple(db.execute('SELECT count(*),COALESCE(sum(revision),0) FROM firestopping_items').fetchone()) + tuple(
                db.execute('SELECT (SELECT count(*) FROM firestopping_created),'
                           '(SELECT count(*) FROM firestopping_links),'
                           '(SELECT count(*) FROM firestopping_unlinks),'
                           '(SELECT count(*) FROM firestopping_deleted)').fetchone())

    def create(self, request_key, request_hash, minimum, build, snapshot, diagram=UNCHANGED):
        """Allocate and insert in one write transaction, including retry identity."""
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            previous = db.execute('SELECT id,request_hash FROM firestopping_created WHERE request_key=?', (request_key,)).fetchone()
            if previous:
                if previous[1] != request_hash:
                    raise LibraryConflict('This Add to Library request was already used for different inputs. Start a new request to add another item.')
                return previous[0], False
            count, maximum = db.execute('SELECT count(*),COALESCE(max(library_number),0) FROM firestopping_created').fetchone()
            if count >= 50000:
                raise ValidationError('The Firestopping Library has reached its item capacity.')
            number = max(minimum, maximum) + 1
            if number > MAX_USER_ID:
                raise ValidationError('The user-created library identifier range is exhausted.')
            key, data = build(number, count)
            content = encoded(snapshot)
            token = hashlib.sha256(content.encode()).hexdigest()
            db.execute('INSERT OR IGNORE INTO firestopping_prices VALUES(?,?)', (token, content))
            db.execute('INSERT INTO firestopping_created VALUES(?,?,?,?,?,?)',
                       (key, number, request_key, request_hash, timestamp(), encoded(data)))
            if diagram is not UNCHANGED and diagram is not None:
                db.execute('INSERT INTO firestopping_images VALUES(?,?,?,?,?,?,?,?)',
                           (key, diagram['sha256'], diagram['mime_type'], diagram['width'], diagram['height'],
                            diagram['image_data'], diagram['thumbnail_data'], timestamp()))
            return key, True

    def link(self, left, right, left_source, right_source):
        return self.link_many(left, [(right, left_source, right_source)])[0]

    def link_many(self, left, relationships):
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            previous = {right: (penetration_source, technical_source) for right, penetration_source, technical_source in db.execute(
                'SELECT technical_id,penetration_source,technical_source FROM firestopping_links WHERE penetration_id=?', (left,))}
            for right, left_source, right_source in relationships:
                if right in previous and previous[right] != (left_source, right_source):
                    raise LibraryConflict('This manual reference belongs to another source version. Its original provenance has been retained for review.')
            additions = sum(right not in previous for right, _, _ in relationships)
            if db.execute('SELECT count(*) FROM firestopping_links').fetchone()[0] + additions > 500000:
                raise ValidationError('The library has reached its reference capacity.')
            results = []
            for right, left_source, right_source in relationships:
                db.execute('DELETE FROM firestopping_unlinks WHERE penetration_id=? AND technical_id=?', (left, right))
                if right in previous:
                    results.append(False)
                    continue
                db.execute('INSERT INTO firestopping_links VALUES(?,?,?,?,?)', (left, right, left_source, right_source, timestamp()))
                previous[right] = (left_source, right_source)
                results.append(True)
            return results

    def unlink(self, left, right, left_source, right_source):
        return self.unlink_many(left, [(right, left_source, right_source)])[0]

    def unlink_many(self, left, relationships):
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            previous = {right: (penetration_source, technical_source) for right, penetration_source, technical_source in db.execute(
                'SELECT technical_id,penetration_source,technical_source FROM firestopping_links WHERE penetration_id=?', (left,))}
            for right, left_source, right_source in relationships:
                if right in previous and previous[right] != (left_source, right_source):
                    raise LibraryConflict('This manual reference belongs to another source version. Its original provenance has been retained for review.')
            for right, left_source, right_source in relationships:
                db.execute('DELETE FROM firestopping_links WHERE penetration_id=? AND technical_id=?', (left, right))
                db.execute('INSERT INTO firestopping_unlinks VALUES(?,?,?,?,?) ON CONFLICT(penetration_id,technical_id) DO UPDATE SET '
                           'penetration_source=excluded.penetration_source,technical_source=excluded.technical_source,unlinked_at=excluded.unlinked_at',
                           (left, right, left_source, right_source, timestamp()))
            return [right in previous for right, _, _ in relationships]

    def snapshot(self, token):
        with self.store.connect() as db:
            row = db.execute('SELECT data FROM firestopping_prices WHERE token=?', (token,)).fetchone()
        if row is None:
            raise LibraryConflict('This pricing snapshot is unavailable. Reopen the item or refresh its prices; your inputs have not been saved.')
        return json.loads(row[0])

    def capture(self, snapshot):
        content = encoded(snapshot)
        token = hashlib.sha256(content.encode()).hexdigest()
        with self.store.connect() as db:
            db.execute('INSERT OR IGNORE INTO firestopping_prices VALUES(?,?)', (token, content))
        return token

    def live_prices(self, keys):
        prices = {}
        with self.store.connect() as db:
            for start in range(0, len(keys), 500):
                batch = keys[start:start + 500]
                placeholders = ','.join('?' for _ in batch)
                prices.update((key, (fingerprint, amount)) for key, fingerprint, amount in db.execute(
                    f'SELECT id,fingerprint,amount FROM firestopping_live_prices WHERE id IN ({placeholders})',
                    batch))
        return prices

    def save_live_prices(self, entries):
        if entries:
            with self.store.connect() as db:
                db.executemany('INSERT INTO firestopping_live_prices VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET '
                               'fingerprint=excluded.fingerprint,amount=excluded.amount', entries)

    def save(self, key, revision, source, data, snapshot, diagram=UNCHANGED):
        content = encoded(snapshot)
        token = hashlib.sha256(content.encode()).hexdigest()
        assert token == data['pricing_token']
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            previous = db.execute('SELECT revision,source_sha256 FROM firestopping_items WHERE id=?', (key,)).fetchone()
            if (previous[0] if previous else 0) != revision or (previous and previous[1] != source):
                raise LibraryConflict('This library item changed in another window. Your edits are retained; reopen the saved item before replacing it.')
            db.execute('INSERT OR IGNORE INTO firestopping_prices VALUES(?,?)', (token, content))
            db.execute('INSERT INTO firestopping_items VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET '
                       'revision=excluded.revision,source_sha256=excluded.source_sha256,updated_at=excluded.updated_at,data=excluded.data',
                       (key, revision + 1, source, timestamp(), encoded(data)))
            if diagram is None:
                db.execute('DELETE FROM firestopping_images WHERE item_id=?', (key,))
            elif diagram is not UNCHANGED:
                db.execute('INSERT INTO firestopping_images VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(item_id) DO UPDATE SET '
                           'sha256=excluded.sha256,mime_type=excluded.mime_type,width=excluded.width,height=excluded.height,'
                           'image_data=excluded.image_data,thumbnail_data=excluded.thumbnail_data,updated_at=excluded.updated_at',
                            (key, diagram['sha256'], diagram['mime_type'], diagram['width'], diagram['height'],
                             diagram['image_data'], diagram['thumbnail_data'], timestamp()))

    def delete(self, key, source):
        """Hide one library item and remove all mutable overlays atomically."""
        with self.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('INSERT INTO firestopping_deleted VALUES(?,?,?)',
                       (key, source, timestamp()))
            db.execute('DELETE FROM firestopping_items WHERE id=?', (key,))
            db.execute('DELETE FROM firestopping_live_prices WHERE id=?', (key,))
            db.execute('DELETE FROM firestopping_images WHERE item_id=?', (key,))
            db.execute('DELETE FROM firestopping_links WHERE penetration_id=?', (key,))
            db.execute('DELETE FROM firestopping_unlinks WHERE penetration_id=?', (key,))


class FirestoppingLibrary(ReferenceLibrary):
    def __init__(self, directory, store):
        super().__init__(directory)
        self.edits = LibraryEdits(store)
        self._effective_stamp = None
        self._effective = None
        self._price_cache = OrderedDict()
        self._diagram_cache = OrderedDict()
        self._thumbnail_lock = Lock()
        self._refresh_lock = Lock()
        self._refresh_running = False
        self._refresh_pending = False

    @staticmethod
    def _copy_for_overlay(source):
        # Technical records, assets and their reviews are immutable in an
        # overlay. Only copy the Firestopping records and reciprocal edges that
        # edits can change; public responses copy their own mutable values.
        data = {key: value for key, value in source.items() if not key.startswith('_')}
        data['libraries'] = {**source['libraries'],
                             'penetration': deepcopy(source['libraries']['penetration'])}
        data['links'] = deepcopy(source['links'])
        # Keep the Python-only validated sidecar capability through a full
        # overlay validation without permitting imported JSON to forge it.
        from .firefly_technical_review import REVIEW_KEY
        from .technical_service_review import REVIEW_KEY as SERVICES_REVIEW_KEY
        from .technical_variants import REVIEW_KEY as VARIANT_REVIEW_KEY
        data[REVIEW_KEY] = source.get(REVIEW_KEY)
        data[SERVICES_REVIEW_KEY] = source.get(SERVICES_REVIEW_KEY)
        data[VARIANT_REVIEW_KEY] = source.get(VARIANT_REVIEW_KEY)
        data['_technical_variant_sources'] = source.get('_technical_variant_sources', {})
        return data

    def _load(self):
        base = super()._load()
        stamp = id(base), self.edits.overlay_stamp()
        if stamp == self._effective_stamp:
            return self._effective
        created = self.edits.created()
        if base is None and not created:
            return None
        data = self._copy_for_overlay(base or empty_library())
        saved = self.edits.all()
        library = data['libraries']['penetration']
        deleted = set(self.edits.deleted())
        existing = {item['id'] for item in library['items']}
        if existing.intersection(created):
            raise ValidationError('A supplier item conflicts with a saved user-created library identifier.')
        library['items'].extend(deepcopy(value['item']) for value in created.values())
        library['items'] = [item for item in library['items'] if item['id'] not in deleted]
        data['links'] = [link for link in data['links']
                         if link['penetration_id'] not in deleted]
        library['filters'] = ([{'key': key, 'label': label} for key, (label, _) in FILTER_COLUMNS.items()]
                              + [entry for entry in library.get('filters', []) if entry['key'] not in FILTER_COLUMNS])
        aliases = set()
        for index, item in enumerate(data['libraries']['penetration']['items'], 1):
            alias = item.setdefault('library_id', f'FL-ID-{index:03d}')
            if not re.fullmatch(r'FL-ID-[0-9]{3,}', alias) or alias in aliases:
                raise ValidationError('Firestopping Library IDs must be unique stable identifiers.')
            if item['id'] not in created and int(alias[6:]) >= USER_ID_START:
                raise ValidationError('Supplier Firestopping Library IDs must be below FL-ID-100001; that range is reserved for user-created items. Correct the source bundle without renumbering saved items.')
            aliases.add(alias)
            old_title = item['title']
            item['title'] = alias + (' — ' + old_title.split(' — ', 1)[1] if ' — ' in old_title else ' — ' + old_title)
            item['fields'] = [field for field in item.get('fields', []) if field['label'] not in ('PKB Entry ID', 'Firestopping Library ID')]
            item['fields'].insert(0, {'label': 'Firestopping Library ID', 'value': alias})
            own = created.get(item['id'])
            source_hash = own['source_sha256'] if own else self._source_hash(base or {})
            item['editable'] = bool(item.get('estimate') and (own or data.get('firestopping')))
            if own and own['calculator_source_sha256'] != source_model()['source']['sha256']:
                item['editable'] = False
                item['notice'] = 'This saved item uses another calculator source version. Its original inputs and price are retained.'
            draft_rows = item.get('estimate', {}).get('draft', {}).get('rows', [])
            source_inputs = draft_rows[0].get('inputs', {}) if draft_rows else {}
            source_service = source_inputs.get('K')
            effective_service = canonical_service_type(source_service)
            if effective_service:
                source_inputs['K'] = effective_service
                for field in item['fields']:
                    if field.get('column') == 'K' or field.get('label') == 'Service Type':
                        field['value'] = effective_service
                if source_service not in (None, ''):
                    item['title'] = str(item.get('title', '')).replace(str(source_service), effective_service)
                    item['subtitle'] = str(item.get('subtitle', '')).replace(str(source_service), effective_service)
                if 'service_type' in item.get('filter_values', {}):
                    item['filter_values']['service_type'] = [
                        canonical_service_type(value)
                        for value in item['filter_values']['service_type']
                    ]
            source_frl = source_inputs.get('N')
            effective_frl = canonical_frl(source_frl)
            if effective_frl:
                for field in item['fields']:
                    if field.get('column') == 'N' or field.get('label') == 'FRL':
                        field['value'] = effective_frl
                if source_frl not in (None, ''):
                    item['subtitle'] = str(item.get('subtitle', '')).replace(str(source_frl), effective_frl)
                if 'frl' in item.get('filter_values', {}):
                    item['filter_values']['frl'] = [effective_frl]
            source_substrate = source_inputs.get('P')
            effective_substrate = canonical_substrate(source_substrate)
            if effective_substrate:
                source_inputs['P'] = effective_substrate
                for field in item['fields']:
                    if field.get('column') == 'P' or field.get('label') == 'Substrate':
                        field['value'] = effective_substrate
                if source_substrate not in (None, ''):
                    item['subtitle'] = str(item.get('subtitle', '')).replace(
                        str(source_substrate), effective_substrate)
                if 'substrate' in item.get('filter_values', {}):
                    item['filter_values']['substrate'] = [effective_substrate]
            self._service_size(item, source_inputs, source_sha256=source_hash if not own else None)
            edit = saved.get(item['id'])
            if edit:
                if edit['source_sha256'] != source_hash:
                    item['notice'] = 'A saved edit uses a different source workbook version. Its values are retained; review that version before editing this item.'
                    item['editable'] = False
                else:
                    self._apply_edit(item, edit, source_sha256=source_hash if not own else None)
            item['fields'] = [field for field in item['fields'] if field.get('column') not in ('Q', 'R')]
            self._taxonomy_projection(item, edit['draft']['rows'][0]['inputs']
                if edit and edit['source_sha256'] == source_hash else source_inputs)
        items = {item['id']: item for item in library['items']}
        technical = {item['id']: item for item in data['libraries']['technical']['items']}
        if base:
            technical.update(base.get('_technical_variant_sources', {}))
        link_edges = {(link['penetration_id'], link['technical_id']): link for link in data['links']}
        pairs = set(link_edges)
        for left, right, left_source, right_source in self.edits.links():
            if left not in items or right not in technical:
                continue
            current_left = created[left]['source_sha256'] if left in created else self._source_hash(base or {})
            if left_source != current_left or right_source != self._technical_source(technical[right], data):
                items[left]['notice'] = 'A saved manual reference uses another source version and is withheld. Its original provenance is retained for review.'
                continue
            manual = {'penetration_id': left, 'technical_id': right,
                      'relationship': MANUAL_RELATIONSHIP, 'origin': 'user'}
            if (left, right) not in pairs:
                data['links'].append(manual)
                pairs.add((left, right))
                link_edges[left, right] = manual
            else:
                # A new supplier review can select an already saved manual
                # pair. Keep its validated user provenance visible without
                # duplicating the edge or changing its database record.
                link_edges[left, right].update(relationship=MANUAL_RELATIONSHIP, origin='user')
        for left, right, left_source, right_source in self.edits.unlinks():
            if left not in items or right not in technical:
                continue
            current_left = created[left]['source_sha256'] if left in created else self._source_hash(base or {})
            if left_source != current_left or right_source != self._technical_source(technical[right], data):
                items[left]['notice'] = 'A saved removed reference uses another source version and was not applied. Review the current references before removing it again.'
                continue
            data['links'] = [link for link in data['links'] if (link['penetration_id'], link['technical_id']) != (left, right)]
            pairs.discard((left, right))
        self._validate(data, validated_source=base)
        preferred = {'category': CATEGORIES, 'service_type': SERVICES, 'penetration_type': OPENING_TYPES}
        for field in data['_filters']['penetration']:
            if field['key'] in preferred:
                field['options'] = grouped_filter_options(field['key'], [
                    {'value': value, 'label': value} for value in preferred[field['key']]])
        for related in data['_links']['technical'].values():
            for link in related:
                key = link['id']
                source_hash = created[key]['source_sha256'] if key in created else self._source_hash(base or {})
                if key in saved and saved[key]['source_sha256'] == source_hash:
                    link['notice'] = ('This library item has saved edits. Review its current inputs against this technical reference.' if link.get('origin') == 'user' else
                                      'The library item has saved edits. This reference describes its original workbook entry.')
        self._effective_stamp, self._effective = stamp, data
        return data

    @staticmethod
    def _library_draft(draft):
        """Normalize a copy without rewriting supplier or saved source bytes."""
        copied = deepcopy(draft)
        for row in copied.get('rows', []) if isinstance(copied, dict) else []:
            inputs = row.get('inputs', {}) if isinstance(row, dict) else {}
            if isinstance(inputs, dict) and inputs.get('P') not in (None, ''):
                inputs['P'] = canonical_substrate(inputs['P'])
        return normalize_draft(copied)

    @staticmethod
    def _service_size(item, inputs, *, source_sha256=None, field=None):
        field = field if field is not None else service_size_field(
            inputs, item=item, source_sha256=source_sha256)
        item['fields'] = [field for field in item['fields'] if field['label'] != FIELD_LABEL]
        position = next((i+1 for i, field in enumerate(item['fields']) if field.get('column') == 'K'), 1)
        item['fields'].insert(position, field)

    @staticmethod
    def _taxonomy_projection(item, inputs):
        """Display and match reviewed labels while keeping authoritative J/K/L."""
        values = dict(inputs)
        for column in ('J', 'K', 'L'):
            if column not in values:
                values[column] = next((field['value'] for field in item.get('fields', [])
                                       if field.get('column') == column), '')
        shown = display_details(values)
        for key, (label, column) in FILTER_COLUMNS.items():
            if column not in ('J', 'K', 'L'):
                continue
            value = shown.get(column) or ''
            fields = [field for field in item['fields'] if field.get('column') == column]
            for field in fields:
                field.update(label=label, value=str(value))
            if not fields and value:
                item['fields'].append({'label': label, 'column': column, 'value': str(value)})
            item.setdefault('filter_values', {})[key] = [str(value)] if value else []

    @staticmethod
    def _takeoff_display_fields(item, inputs=None):
        """Literal display projection; no title parsing or calculator changes."""
        columns = {'service_type': 'K', 'penetration_type': 'L', 'substrate': 'P',
                   'orientation': 'M', 'frl': 'N'}
        if inputs is not None:
            inputs = display_details(inputs)
            values = {key: inputs.get(column) for key, column in columns.items()}
            values['service_size'] = service_size_field(inputs)['value']
        else:
            fields = item.get('fields', [])
            values = {key: next((field.get('value') for field in fields
                                if field.get('column') == column), '')
                      for key, column in columns.items()}
            values['service_size'] = next((field.get('value') for field in fields
                                           if field.get('label') == FIELD_LABEL), '')
        return {key: '' if value is None else str(value) for key, value in values.items()}

    @staticmethod
    def _apply_edit(item, edit, *, source_sha256=None):
        inputs = edit['draft']['rows'][0]['inputs']
        presentation_inputs = dict(inputs)
        size_field = service_size_field(inputs, item=item, source_sha256=source_sha256)
        presentation_inputs['K'] = canonical_service_type(inputs.get('K'))
        presentation_inputs['N'] = canonical_frl(inputs.get('N'))
        presentation_inputs['P'] = canonical_substrate(inputs.get('P'))
        for field in item['fields']:
            # Source workbook W is its former ID, while the estimator W begins
            # calculation inputs. Only the common description columns map here.
            column = field.get('column')
            if column in {'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'T', 'U', 'V'}:
                value = presentation_inputs.get(column)
                field['value'] = '' if value is None else str(int(value)) if isinstance(value, float) and value.is_integer() else str(value)
        item['title'] = item['library_id'] + ' — ' + str(presentation_inputs.get('K') or presentation_inputs.get('T') or 'Firestopping item')
        item['subtitle'] = ' · '.join(str(presentation_inputs[col]) for col in ('V', 'N', 'P') if presentation_inputs.get(col))
        item['summary'] = str(presentation_inputs.get('U') or presentation_inputs.get('T') or '')
        item['price'] = price(edit['amount'], 'Saved item price')
        item['fields'].insert(1, {'label': 'Saved library edit', 'value': edit['updated_at']})
        item['notice'] = ('This user-created item has saved edits. Review linked technical details against the current inputs.' if item.get('user_created') else
                          'This item has saved edits. Source diagrams describe the original workbook item; review technical references against the current inputs.')
        FirestoppingLibrary._service_size(item, presentation_inputs, field=size_field)
        for key, col in {'manufacturer': 'V', 'service_type': 'K', 'penetration_type': 'L', 'orientation': 'M', 'frl': 'N', 'substrate': 'P'}.items():
            if key in item.get('filter_values', {}):
                item['filter_values'][key] = [str(presentation_inputs[col])] if presentation_inputs.get(col) else []

    @staticmethod
    def _source_hash(data):
        return data.get('firestopping', {}).get('source_sha256')

    def _context(self, key):
        identifier(key)
        if key in self.edits.deleted():
            raise ReferenceNotFound()
        own = self.edits.created().get(key)
        if own:
            if own['calculator_source_sha256'] != source_model()['source']['sha256']:
                raise LibraryConflict('This saved item uses another calculator source version. Its inputs and captured price are retained for review.')
            snapshot = self.edits.snapshot(own['pricing_token'])
            source = {'source_sha256': own['source_sha256'], 'configuration': snapshot['configuration']}
            return own['item'], source, self.edits.all().get(key), snapshot, own['pricing_token']
        base = super()._load()
        if base is None or key not in base['_records']['penetration']:
            raise ReferenceNotFound()
        source = base.get('firestopping')
        item = base['_records']['penetration'][key]
        if not source or not item.get('estimate'):
            raise ValidationError('This item does not contain its source calculation inputs. Install the complete Firestopping Library bundle.')
        if source.get('calculator_source_sha256') != source_model()['source']['sha256']:
            raise LibraryConflict('The library calculation source differs from this estimator version. Its inputs have been retained for review.')
        source_hash = source.get('source_sha256')
        if not isinstance(source_hash, str) or not re.fullmatch('[a-f0-9]{64}', source_hash):
            raise ValidationError('The library workbook fingerprint is missing.')
        saved = self.edits.all().get(key)
        if saved and saved['source_sha256'] != source_hash:
            raise LibraryConflict('This saved item belongs to another source workbook version. Its saved values have been retained.')
        snapshot = {'basis': 'workbook', 'label': 'Workbook rates', 'source_sha256': source_hash,
                    'configuration': validate_configuration(source['configuration'])}
        token = hashlib.sha256(encoded(snapshot).encode()).hexdigest()
        return item, source, saved, snapshot, token

    @calculation_work()
    def _effective_prices(self, items):
        """Calculate and persist current prices for the requested shared items."""
        base = super()._load()
        created, saved = self.edits.created(), self.edits.all()
        snapshots, groups = {}, {}
        shared = self._main_pricing()
        persisted = self.edits.live_prices([item['id'] for item in items]) if shared else {}
        product_options = {}
        if shared:
            snapshots['main'] = shared
            product_options = {field['column']: {name.casefold() for name in field['options']}
                               for field in definition(shared)['row_fields'] if field['column'] in PRICE_COLUMNS}
        updates = []
        for item in items:
            key = item['id']
            try:
                if not item.get('editable'):
                    raise LibraryConflict('This item has no compatible calculation inputs; its current price is unavailable.')
                own = created.get(key)
                original = own['item'] if own else base['_records']['penetration'][key]
                edit = saved.get(key)
                if shared:
                    token = 'main'
                elif edit or own:
                    token = (edit or own)['pricing_token']
                    if token not in snapshots:
                        snapshots[token] = self.edits.snapshot(token)['configuration']
                else:
                    source = base['firestopping']
                    if source['calculator_source_sha256'] != source_model()['source']['sha256']:
                        raise LibraryConflict('The library calculation source differs from this estimator version.')
                    token = 'source'
                    if token not in snapshots:
                        snapshots[token] = validate_configuration(source['configuration'])
                draft = self._library_draft(edit['draft'] if edit else original['estimate']['draft'])
                if len(draft['rows']) != 1:
                    raise ValidationError('A Firestopping Library item must contain exactly one calculation row.')
                inputs = draft['rows'][0]['inputs']
                for column, options in product_options.items():
                    selection = inputs.get(column)
                    if selection and selection.casefold() not in options:
                        raise ValidationError(f'{selection} is no longer available in this Main Library product group.')
                configuration = snapshots[token]
                # A source bundle may change its frozen pricing while retaining
                # item IDs. Hash actual configuration, not just an item alias.
                settings_hash = hashlib.sha256(encoded(draft['globals']).encode()).hexdigest()
                group_key = token, settings_hash
                if group_key not in groups:
                    groups[group_key] = {'configuration': configuration,
                        'configuration_hash': hashlib.sha256(encoded(configuration).encode()).hexdigest(),
                        'globals': draft['globals'], 'entries': []}
                group = groups[group_key]
                cache_key = (CALCULATION_POLICY_VERSION, source_model()['source']['sha256'],
                             group['configuration_hash'],
                             hashlib.sha256(encoded(draft).encode()).hexdigest())
                fingerprint = hashlib.sha256(encoded(cache_key).encode()).hexdigest()
                if shared and key in persisted and persisted[key][0] == fingerprint:
                    item['price'] = price(persisted[key][1], 'Library price')
                elif cache_key in self._price_cache:
                    self._price_cache.move_to_end(cache_key)
                    item['price'] = deepcopy(self._price_cache[cache_key])
                    if item['price'] is not None:
                        item['price']['currency'] = current_currency()
                    if item['price'] is None:
                        item['price_error'] = 'The current calculation does not have a finite item price.'
                    elif shared:
                        updates.append((key, fingerprint, item['price']['amount']))
                else:
                    group['entries'].append((item, inputs, cache_key, fingerprint))
            except (ValidationError, KeyError) as error:
                item['price'] = None
                item['price_error'] = str(error)
        for group in groups.values():
            entries = group['entries']
            # The same evaluator serves a page of results and a full refresh.
            for start in range(0, len(entries), 100):
                batch = entries[start:start + 100]
                draft = {'globals': group['globals'],
                         'rows': [{'id': f'price-{index}', 'inputs': inputs}
                                  for index, (_, inputs, _, _) in enumerate(batch)]}
                engine, _ = engine_for_draft(draft, group['configuration'])
                for index, (item, _, cache_key, fingerprint) in enumerate(batch, 4):
                    amount = engine.value('CALC', f'H{index}')
                    current = (price(amount, 'Library price') if isinstance(amount, (int, float))
                               and not isinstance(amount, bool) and math.isfinite(amount) else None)
                    item['price'] = current
                    if current is None:
                        item['price_error'] = 'The current calculation does not have a finite item price.'
                    elif shared:
                        updates.append((item['id'], fingerprint, amount))
                    self._price_cache[cache_key] = deepcopy(current)
                    self._price_cache.move_to_end(cache_key)
                    while len(self._price_cache) > 2048:
                        self._price_cache.popitem(last=False)
        self.edits.save_live_prices(updates)

    def _main_pricing(self, *, require_saved=True):
        config = self.edits.store.shared_configuration(require_saved=require_saved)
        if config is not None:
            config['catalog'] = configuration_catalog(config)
        return config

    def _main_snapshot(self, source, *, require_saved=True):
        config = self._main_pricing(require_saved=require_saved)
        if config is not None:
            snapshot = {'basis': 'shared', 'label': 'Shared Pricing Library',
                        'source_sha256': source['source_sha256'], 'configuration': config}
            return snapshot, hashlib.sha256(encoded(snapshot).encode()).hexdigest()
        return None

    def refresh_main_prices(self):
        """Persist all compatible shared prices with the saved Main Library rates."""
        with self._lock:
            data = self._load()
            if data is None or self.edits.store.configuration(require_saved=True) is None:
                return {'priced': 0, 'unavailable': []}
            items = [{'id': item['id'], 'editable': item['editable'], 'library_id': item['library_id']}
                     for item in data['_records']['penetration'].values()]
            self._effective_prices(items)
            unavailable = [{'library_id': item['library_id'], 'reason': item['price_error']}
                           for item in items if item['price'] is None]
            return {'priced': len(items) - len(unavailable), 'unavailable': unavailable}

    def queue_main_price_refresh(self):
        """Keep at most one background refresh, with a rerun for newer saves."""
        with self._refresh_lock:
            self._refresh_pending = True
            if self._refresh_running:
                return
            self._refresh_running = True
        Thread(target=self._refresh_main_prices_in_background, name='FirestoppingPriceRefresh', daemon=True).start()

    def _refresh_main_prices_in_background(self):
        while True:
            with self._refresh_lock:
                if not self._refresh_pending:
                    self._refresh_running = False
                    return
                self._refresh_pending = False
            try:
                result = self.refresh_main_prices()
                if result['priced']:
                    LOGGER.info('Saved current Main Library prices for %d Firestopping items.', result['priced'])
                if result['unavailable']:
                    LOGGER.warning('Firestopping: %d items need review before they can use the current Main Library.',
                                   len(result['unavailable']))
            except (OSError, ValidationError, sqlite3.Error, CalculationBusy):
                LOGGER.warning('Could not precompute current Firestopping prices.', exc_info=True)

    def listing(self, kind, **query):
        with self._lock:
            if kind == 'penetration':
                if query.get('penetration_type'):
                    query['penetration_type'] = canonical_opening_type(query['penetration_type'])
                if query.get('service_type'):
                    category, service = category_service(query.get('category'), query['service_type'])
                    if not query.get('category') or query['category'] == category:
                        if category:
                            query['category'] = category
                        query['service_type'] = service
            result = super().listing(kind, **query)
            if kind == 'penetration':
                data = self._load()
                manufacturers = {}
                for item in data['_records']['penetration'].values() if data else ():
                    values = item.get('filter_values', {}).get('manufacturer', [])
                    name = str(values[0]).strip() if values else ''
                    label = name or 'Not recorded'
                    manufacturers[label] = manufacturers.get(label, 0) + 1
                result['counts']['manufacturers'] = [
                    {'name': name, 'count': count}
                    for name, count in sorted(manufacturers.items(), key=lambda entry: (
                        entry[0] == 'Not recorded', entry[0].casefold()))
                ]
                base = super()._load()
                created, saved = self.edits.created(), self.edits.all()
                for item in result['items']:
                    own = created.get(item['id'])
                    original = own['item'] if own else base['_records']['penetration'][item['id']]
                    source = own['source_sha256'] if own else self._source_hash(base)
                    edit = saved.get(item['id'])
                    draft = (edit['draft'] if edit and edit['source_sha256'] == source else
                             original.get('estimate', {}).get('draft', {}))
                    rows = draft.get('rows', [])
                    item['display_fields'] = self._takeoff_display_fields(
                        original, rows[0].get('inputs', {}) if rows else None)
                self._effective_prices(result['items'])
            return result

    def detail(self, kind, key):
        with self._lock:
            result = super().detail(kind, key)
            if kind == 'penetration':
                self._effective_prices([result])
                result['diagram'] = self._diagram_info(key, result)
                if result['diagram']['custom']:
                    result['notice'] = ('This item has saved edits. The displayed source diagram is an editable item overlay; '
                                        'supplier evidence and technical references still describe the original workbook item.')
            result.pop('estimate', None)
            return result

    def _diagram_info(self, key, item):
        saved = self.edits.image(key)
        available = saved is not None or bool(item.get('images'))
        result = {'available': available, 'custom': saved is not None,
                  'caption': CONTACT_CAPTION, 'caption_url': item.get('illustration_contact_url'),
                  'url': f'/api/libraries/penetration/{key}/image' if available else None,
                  'thumbnail_url': f'/api/libraries/penetration/{key}/thumbnail' if available else None}
        if saved:
            result.update({name: saved[name] for name in ('sha256', 'mime_type', 'width', 'height', 'updated_at')})
        return result

    def diagram_contact(self, key):
        """Resolve the owning entry without recalculating prices for an export."""
        with self._lock:
            identifier(key)
            data = self._load()
            item = data['_records']['penetration'].get(key) if data else None
            if item is None:
                raise ReferenceNotFound()
            return manufacturer_contact_url(item)

    def diagram_asset(self, key, thumbnail=False, *, allow_technical=True):
        """Serve a saved diagram or the first current library illustration."""
        with self._lock:
            identifier(key)
            data = self._load()
            if not data or key not in data['_records']['penetration']:
                raise ReferenceNotFound()
            saved = self.edits.image(key)
            if saved:
                payload = saved['thumbnail_data'] if thumbnail else saved['image_data']
                return payload, saved['mime_type'], f'{key}{"-thumbnail" if thumbnail else ""}.jpg'
            images = data['_records']['penetration'][key].get('images', [])
            if not images:
                raise ReferenceNotFound()
            if not allow_technical and images[0]['id'] in data['_technical_image_ids']:
                raise ReferenceNotFound()
            payload, mime, filename = self.display_asset(images[0]['id'])
        if not thumbnail:
            return payload, mime, filename
        return self._source_thumbnail(images[0]['id'], payload), 'image/jpeg', f'{key}-thumbnail.jpg'

    def _source_thumbnail(self, image_id, payload, size=THUMBNAIL_SIZE):
        cache_key = (image_id, hashlib.sha256(payload).hexdigest(), size)
        # Serialize image decoding without blocking catalogue searches and edits.
        with self._thumbnail_lock:
            if cache_key not in self._diagram_cache:
                self._diagram_cache[cache_key] = _thumbnail_bytes(_diagram_image(payload), size)
                while len(self._diagram_cache) > 256:
                    self._diagram_cache.popitem(last=False)
            self._diagram_cache.move_to_end(cache_key)
            return self._diagram_cache[cache_key]

    def image_thumbnail(self, image_id):
        payload, _, _ = self.display_asset(image_id)
        return self._source_thumbnail(image_id, payload)

    def technical_image_preview(self, image_id):
        payload, _, _ = self.display_asset(image_id)
        return self._source_thumbnail(image_id, payload, TECHNICAL_PREVIEW_SIZE)

    def diagram_preview(self, key):
        payload, _, _ = self.diagram_asset(key)
        return self._source_thumbnail(key, payload, TECHNICAL_PREVIEW_SIZE)

    def _response(self, key, draft, revision, snapshot, token, result=None):
        draft = self._library_draft(draft)
        if len(draft['rows']) != 1:
            raise ValidationError('A Firestopping Library item must contain exactly one calculation row.')
        result = result if result is not None else calculate(draft, snapshot['configuration'])
        detail = self.detail('penetration', key)
        original = self._context(key)[0]
        result['definition'] = definition(snapshot['configuration'], service_types=self.service_types())
        row = result['rows'][0]
        unavailable = snapshot['basis'] == 'shared' and any(
            error['cell'].rstrip('0123456789') in PRICE_COLUMNS for error in row['errors'])
        amount = None if unavailable else row['outputs'].get('H')
        current_price = price(amount, 'Calculated item price') if isinstance(amount, (int, float)) and not isinstance(amount, bool) and math.isfinite(amount) else None
        return {'id': key, 'library_id': detail['library_id'], 'title': detail['title'], 'revision': revision,
                'source_price': deepcopy(original['price']), 'price': current_price, 'draft': draft,
                'definition': result['definition'], 'result': result, 'pricing_token': token,
                'pricing_basis': snapshot['basis'], 'pricing_label': snapshot['label'],
                'configuration': deepcopy(snapshot['configuration']), 'diagram': detail['diagram']}

    def service_types(self):
        with self._lock:
            try:
                # These choices come only from validated Technical Library
                # evidence. Saved Firestopping edits and links cannot alter them.
                data = super()._load()
            except ValidationError:
                # Optional descriptions must not disable the independent
                # estimator. Library endpoints still report the source error.
                return []
            if not data:
                return []
            # Keep calculator choices separate from added Technical Library descriptions.
            # Saved custom descriptions remain accepted in existing rows.
            services = next((entry for entry in data['_filters']['technical']
                             if entry['key'] == 'services'), None)
            # Optgroups organise library filters only. Keep the independent
            # calculator's existing ordered choices exactly as before.
            return list(SERVICES) if services else []

    @staticmethod
    def _technical_source(item, data):
        documents = {value['id']: value['sha256'] for value in data['documents']}
        payload = {'id': item['id'], 'sources': item.get('sources', []),
                   'documents': {s['document_id']: documents[s['document_id']] for s in item.get('sources', []) if 'document_id' in s}}
        if 'variant_source' in item:
            payload['variant_source'] = item['variant_source']
        return hashlib.sha256(encoded(payload).encode()).hexdigest()

    @classmethod
    def _original_technical_source(cls, key, data):
        # Display projection can rename source labels and filenames. Durable
        # edges must use the same immutable record checked during overlay load.
        source = cls.technical_source_record(key, data)
        return cls._technical_source(source, data)

    def add_link(self, key, body):
        with self._lock:
            identifier(key)
            legacy = isinstance(body, dict) and set(body) == {'technical_id'}
            multiple = isinstance(body, dict) and set(body) == {'technical_ids'}
            if not legacy and not multiple:
                raise ValidationError('Choose one or more Technical Library items to link.')
            values = [body['technical_id']] if legacy else body['technical_ids']
            if not isinstance(values, list) or not values or len(values) > 100:
                raise ValidationError('Choose between 1 and 100 Technical Library items to link.')
            rights = [identifier(value) for value in values]
            if len(set(rights)) != len(rights):
                raise ValidationError('Choose each Technical Library item only once.')
            data = self._load()
            if not data or key not in data['_records']['penetration'] or any(right not in data['_technical_public_records'] for right in rights):
                raise ReferenceNotFound()
            existing = {link['id'] for link in data['_links']['penetration'][key]}
            own = self.edits.created().get(key)
            left_source = own['source_sha256'] if own else self._source_hash(data)
            if not left_source:
                raise ValidationError('This item has no source identity for a durable manual reference.')
            # Keep receipt IDs stable for callers, but store at most one edge
            # per reviewed group. Existing historical edges need no migration.
            missing, targets = [], []
            for right in rights:
                target = data['_aliases'].get(right, right)
                if target not in existing:
                    missing.append(right)
                    targets.append(target)
                    existing.add(target)
            created = self.edits.link_many(key, [(right, left_source, self._original_technical_source(right, data)) for right in targets]) if targets else []
            created_ids = [right for right, added in zip(missing, created) if added]
            receipt = {'linked': True, 'penetration_id': key, 'technical_ids': rights,
                       'created_ids': created_ids, 'existing_ids': [right for right in rights if right not in created_ids]}
            if legacy:
                receipt.update({'technical_id': rights[0], 'created': rights[0] in created_ids})
            return receipt

    def remove_link(self, key, body):
        with self._lock:
            identifier(key)
            if not isinstance(body, dict) or set(body) != {'technical_id'}:
                raise ValidationError('Choose one Technical Library item to unlink.')
            right = identifier(body['technical_id'])
            data = self._load()
            if not data or key not in data['_records']['penetration'] or right not in data['_records']['technical']:
                raise ReferenceNotFound()
            own = self.edits.created().get(key)
            left_source = own['source_sha256'] if own else self._source_hash(data)
            if not left_source:
                raise ValidationError('This item has no source identity for a durable removed reference.')
            canonical = data['_aliases'].get(right, right)
            members = data['_groups'].get(canonical, [right])
            self.edits.unlink_many(key, [(member, left_source, self._original_technical_source(member, data))
                                        for member in members])
            return {'unlinked': True, 'penetration_id': key, 'technical_id': right}

    def create(self, body):
        # Acquire after the library lock, before writes, and retain admission
        # through the saved response so overload cannot masquerade as a failure.
        with self._lock, calculation_work():
            required = {'draft', 'configuration', 'idempotency_key'}
            if not isinstance(body, dict) or not required.issubset(body) or set(body) - (required | {'diagram'}):
                raise ValidationError('Include one item draft, its pricing configuration, an idempotency key and an optional source diagram only.')
            request_key = body['idempotency_key']
            if not isinstance(request_key, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{15,127}', request_key):
                raise ValidationError('Use a unique idempotency key of 16 to 128 letters, digits, underscores or hyphens.')
            draft = self._library_draft(body['draft'])
            if len(draft['rows']) != 1:
                raise ValidationError('Select exactly one calculation row to add to the library.')
            inputs = draft['rows'][0]['inputs']
            if not any(isinstance(inputs.get(col), str) and inputs[col].strip() for col in ('K', 'T', 'U')):
                raise ValidationError('Enter a service name, description or installation description before adding this item.')
            if not isinstance(inputs.get('O'), (int, float)) or inputs['O'] <= 0:
                raise ValidationError('The item quantity must be greater than zero before adding it to the library.')
            configuration = validate_configuration(body['configuration'])
            configuration['catalog'] = configuration_catalog(configuration)
            diagram = diagram_upload(body['diagram']) if 'diagram' in body else UNCHANGED
            source = source_model()['source']['sha256']
            snapshot = {'basis': 'captured', 'label': 'Captured estimator pricing', 'source_sha256': source, 'configuration': configuration}
            token = hashlib.sha256(encoded(snapshot).encode()).hexdigest()
            request_hash = hashlib.sha256(encoded({'draft': draft, 'configuration': configuration,
                                                   'diagram_sha256': None if diagram is UNCHANGED or diagram is None else diagram['sha256']}).encode()).hexdigest()
            current = self._load()
            items = current['_records']['penetration'].values() if current else []
            maximum = max(USER_ID_START - 1, max((int(item['library_id'][6:]) for item in items), default=0))
            base = super()._load()
            bundle_ids = set(base['_records']['penetration']) if base else set()

            def build(number, count):
                # An exact retry recovers its original record before this new
                # entry guard; it cannot allocate or rewrite another item.
                validate_item_for_add(draft)
                result = calculate(draft, configuration)
                if result['errors']:
                    raise ValidationError('Resolve the calculation errors before adding this item to the library.')
                amount = price(result['rows'][0]['outputs'].get('H'), 'Library price')
                if len(bundle_ids) + count >= 50000:
                    raise ValidationError('The Firestopping Library has reached its item capacity.')
                alias, key = f'FL-ID-{number:03d}', f'fl-user-{number:03d}'
                if key in bundle_ids:
                    raise LibraryConflict('The generated identifier conflicts with a supplier item. Nothing has been saved.')
                labels = {'J': 'Category', 'K': 'Service Type', 'L': 'Penetration Type', 'M': 'Substrate Orientation',
                          'N': 'FRL', 'O': 'Item QTY', 'P': 'Substrate', 'Q': 'Access', 'R': 'Complexity',
                          'T': 'Description', 'U': 'System/Install Details', 'V': 'Manufacturer'}
                item = {'id': key, 'library_id': alias, 'title': alias, 'subtitle': '', 'summary': '',
                        'source_label': 'User-created library item', 'sources': [], 'images': [], 'user_created': True,
                        'fields': [{'label': 'Firestopping Library ID', 'value': alias}] + [
                            {'label': label, 'value': '', 'column': col} for col, label in labels.items()],
                        'filter_values': {key: [] for key in FILTER_COLUMNS}, 'price': amount,
                        'estimate': {'draft': draft}}
                self._apply_edit(item, {'draft': draft, 'amount': amount['amount'], 'updated_at': timestamp()})
                item['fields'] = [field for field in item['fields'] if field['label'] != 'Saved library edit']
                item['price'] = amount
                item['notice'] = 'User-created item with captured estimator inputs and pricing.'
                probe = empty_library()
                probe['libraries']['penetration'] = {'items': [item], 'filters': [{'key': key, 'label': label} for key, (label, _) in FILTER_COLUMNS.items()]}
                try:
                    self._validate(probe)
                except (ValueError, KeyError, TypeError) as exc:
                    raise ValidationError('This item cannot be displayed in the library. Shorten its description or selection text; nothing has been saved.') from exc
                return key, {'item': item, 'pricing_token': token, 'source_sha256': source, 'calculator_source_sha256': source}

            key, added = self.edits.create(request_key, request_hash, maximum, build, snapshot, diagram)
            return {**self.edit(key), 'created': added}

    def project_draft(self, key, body):
        """Capture one editor draft for a project, without changing shared data."""
        from .project_library_drafts import normalize_library_drafts
        with self._lock:
            required = {'draft', 'revision', 'pricing_token'}
            if not isinstance(body, dict) or not required <= set(body) or set(body) - required - {'diagram'}:
                raise ValidationError('Include the library draft, revision, captured pricing token and optional diagram only.')
            # Reuse the ordinary revision/source/pricing checks, but never the
            # shared save action. Its calculated response supplies captured data.
            edit = self.action(key, 'calculate', {name: body[name] for name in required})
            source = self._context(key)[1]['source_sha256']
            diagram = None
            if 'diagram' in body:
                image = diagram_upload(body['diagram'])
                if image is not None:
                    diagram = {'filename': f'{key}.jpg',
                               'content_base64': base64.b64encode(image['image_data']).decode('ascii')}
            elif edit['diagram']['available']:
                payload, _, filename = self.diagram_asset(key)
                diagram = {'filename': Path(filename).name,
                           'content_base64': base64.b64encode(payload).decode('ascii')}
            portable = normalize_library_drafts({
                'version': 1, 'source_sha256': source_model()['source']['sha256'],
                'records': [{'id': key, 'title': edit['title'], 'library_id': edit['library_id'],
                             'source_sha256': source, 'draft': edit['draft'],
                             'configuration': edit['configuration'], 'diagram': diagram}],
            })
            return {'source_sha256': portable['source_sha256'], 'record': portable['records'][0]}

    def edit(self, key):
        with self._lock:
            item, source, saved, snapshot, token = self._context(key)
            shared = self._main_snapshot(source)
            if shared:
                snapshot, token = shared
            elif saved:
                token = saved['pricing_token']
                snapshot = self.edits.snapshot(token)
            return self._response(key, saved['draft'] if saved else item['estimate']['draft'],
                                  saved['revision'] if saved else 0, snapshot, token)

    def takeoff_record(self, key):
        """Literal selected-item context, without pricing/technical inference."""
        from .takeoff_model import digest
        from .service_dimensions import service_size_evidence
        with self._lock:
            item, source, saved, _, _ = self._context(key)
            draft_row = (saved['draft'] if saved else item['estimate']['draft'])['rows'][0]
            inputs = deepcopy(draft_row['inputs'])
            revision = saved['revision'] if saved else 0
            record = {'id': key, 'library_id': item['library_id'],
                      'title': str(inputs.get('T') or item['title']),
                      'source_sha256': source['source_sha256'], 'revision': revision,
                      'inputs': inputs}
            if 'report_reference' in draft_row:
                from .penetration_references import validate_report_reference
                record['report_reference'] = validate_report_reference(draft_row['report_reference'])
            record['metadata_sha256'] = digest(record)
            record['display_fields'] = self._takeoff_display_fields(item, inputs)
            clean = lambda value: str(value) if value is not None else ''
            labels = {'J': 'Category', 'K': 'Service type', 'L': 'Penetration type', 'M': 'Orientation',
                      'N': 'FRL', 'P': 'Substrate', 'Q': 'Application', 'R': 'Installation',
                      'T': 'Description', 'U': 'System/details', 'V': 'Manufacturer'}
            labels.update({field['column']: field['label'] for field in item['fields']
                           if field.get('column') in labels and field.get('label')})
            note = '\n'.join(f'{labels[column]}: {clean(inputs[column])}' for column in labels
                             if inputs.get(column) not in (None, ''))
            # Eleven calculator strings (at most 10,000 characters each), plus
            # their bounded literal source labels, fit within physical Notes.
            # Do not shorten supplier/saved text or change its fingerprint.
            if len(note) > 128000 or len(record['title']) > 10000:
                raise ValidationError('The selected library text exceeds the retained draft text limit. Its original data was preserved; no physical records were created.')
            fields = {'defect': {'label': record['library_id'], 'frl': clean(inputs.get('N')), 'notes': note},
                      'barrier': {'substrate': clean(inputs.get('P')), 'orientation': clean(inputs.get('M')), 'notes': note},
                      'service': None}
            if inputs.get('L') not in (None, ''):
                # Physical Barrier type is the retained penetration designation
                # (Core hole/Oversized/Empty Opening), not inferred construction.
                fields['barrier']['barrier_type'] = clean(inputs['L'])
            if inputs.get('K') and not is_blank_seal(inputs):
                size = service_size_evidence(inputs)
                fields['service'] = {'service_type': clean(inputs['K']), 'service': clean(inputs.get('J')), 'notes': note}
                if size['decision'] == 'calculator_only':
                    fields['service']['size'] = size['value']
                for column, name in (('AL', 'diameter_mm'), ('AQ', 'width_mm'), ('AR', 'height_mm')):
                    value = inputs.get(column)
                    if type(value) in (int, float) and math.isfinite(value) and 0 < value <= 1e12:
                        fields['service'][name] = value
            record['import_fields'] = fields
            return record

    def _validate_save(self, key, edit):
        # Validate the prospective overlay before any database write. Unchanged
        # technical evidence has already passed the source validation above.
        # Calculator text limits are wider than searchable library text limits.
        data = self._copy_for_overlay(self._load())
        item = next(item for item in data['libraries']['penetration']['items'] if item['id'] == key)
        item['fields'] = [field for field in item['fields'] if field['label'] != 'Saved library edit']
        self._apply_edit(item, {**edit, 'updated_at': timestamp()})
        try:
            self._validate(data, validated_source=self._data)
        except (ValueError, KeyError, TypeError) as exc:
            raise ValidationError('This item cannot be displayed in the library. Shorten its description or selection text before saving; nothing has been saved.') from exc

    def action(self, key, action, body):
        # A pricing capture/save and its response share one reservation. Delete
        # is lightweight and must remain available when calculations are busy.
        with self._lock, (nullcontext() if action == 'delete' else calculation_work()):
            if action not in {'calculate', 'refresh-pricing', 'save', 'delete'}:
                raise ReferenceNotFound()
            if action == 'delete':
                if not isinstance(body, dict) or body:
                    raise ValidationError('Delete this Firestopping Library item without additional fields.')
                _, source, _, _, _ = self._context(key)
                self.edits.delete(key, source['source_sha256'])
                return {'deleted': True, 'id': key}
            required = {'draft', 'revision', 'pricing_token'}
            allowed = required | ({'diagram'} if action == 'save' else set())
            if not isinstance(body, dict) or not required.issubset(body) or set(body) - allowed:
                raise ValidationError('Include the item draft, revision, captured pricing token and optional source diagram only.')
            revision = body['revision']
            if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
                raise ValidationError('Invalid library item revision.')
            item, source, saved, workbook, workbook_token = self._context(key)
            if revision != (saved['revision'] if saved else 0):
                raise LibraryConflict('This library item changed in another window. Your edits are retained; reopen the saved item before replacing it.')
            token = body['pricing_token']
            if not isinstance(token, str) or not re.fullmatch('[a-f0-9]{64}', token):
                raise ValidationError('Invalid captured pricing token.')
            shared = self._main_snapshot(source, require_saved=action != 'refresh-pricing')
            if action == 'refresh-pricing':
                snapshot, token = shared
            elif shared:
                snapshot, current_token = shared
                if token != current_token:
                    raise LibraryConflict('Main Library prices have changed. Refresh from Pricing Library before continuing.')
            else:
                snapshot = workbook if token == workbook_token else self.edits.snapshot(token)
            if snapshot['source_sha256'] != source['source_sha256']:
                raise LibraryConflict('The captured pricing belongs to another library version. Reopen the item before saving.')
            draft = self._library_draft(body['draft'])
            if len(draft['rows']) != 1:
                raise ValidationError('A Firestopping Library item must contain exactly one calculation row.')
            if action == 'save':
                validate_material_quantity(draft['rows'][0]['inputs'])
            diagram = diagram_upload(body['diagram']) if action == 'save' and 'diagram' in body else UNCHANGED
            if action == 'refresh-pricing':
                token = self.edits.capture(snapshot)
            result = calculate(draft, snapshot['configuration'])
            if action == 'save':
                if result['errors']:
                    raise ValidationError('Resolve the calculation errors before saving this library item.')
                amount = price(result['rows'][0]['outputs'].get('H'), 'Saved item price')['amount']
                edit = {'draft': draft, 'pricing_token': token, 'amount': amount}
                self._validate_save(key, edit)
                self.edits.save(key, revision, source['source_sha256'], edit, snapshot, diagram)
                revision += 1
            return self._response(key, draft, revision, snapshot, token, result)
