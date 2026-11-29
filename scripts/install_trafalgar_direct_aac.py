"""Preview or atomically install the 48 direct-fit alternatives to reviewed AAC flat seals."""
import argparse
from contextlib import closing
from copy import deepcopy
from hashlib import file_digest
import json
from pathlib import Path
import re
import sqlite3
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from estimator.firefly_reference_review import fingerprint
from estimator.library_report_links import validate_report_links
from estimator.storage import Store
from estimator.technical_library_edits import ManualTechnicalLibrary, TechnicalEdits
from estimator.trafalgar_direct_aac import direct_alternative_key, direct_alternative_record
from estimator.trafalgar_remaining_early import _REVIEWED


def reviewed_children(data, supplier_records):
    selectors = [s for s in _REVIEWED if 4668 <= int(s) <= 4697 or 4742 <= int(s) <= 4771]
    if len(selectors) != 48:
        raise ValueError('Expected the 48 reviewed Hebel and WALSC source selectors.')
    children, combinations = {}, set()
    for selector in selectors:
        parent_id = f'trafalgar-selector-{selector}'
        raw = supplier_records[parent_id]
        parent = data['_technical_public_records'][parent_id]
        source_fields = [f for f in raw['fields'] if f['label'] != 'ID']
        fields = {f['label']: f.get('value') for f in parent['fields']}
        code = data['_technical_public_ids'][parent_id]
        key = direct_alternative_key(parent_id)
        if (raw.get('source_label') != 'Trafalgar selector · Service Penetrations'
                or fingerprint(source_fields) != _REVIEWED[selector]
                or parent_id in data['_manual_technical_sources']
                or data['_technical_id_lookup'].get(code) != parent_id):
            raise ValueError(f'Expected the original, visible, reviewed supplier record for {parent_id}.')
        assembly = (fields['Barrier Construction'], fields['System Products'], fields['Service'])
        if (assembly[0] not in ('75 mm single-mesh Hebel AAC wall', '75 mm single-mesh WALSC AAC wall')
                or assembly[1] not in ('FyreBOARD Maxilite, SuperSTOPPER Maxi', 'FyreBOARD Maxilite, SuperSTOPPER Mini')
                or 'pex' in assembly[2].casefold() or assembly in combinations
                or fields['FRL'] != '-/90/30'):
            raise ValueError(f'Unexpected source configuration or ratings on {code}.')
        combinations.add(assembly)
        child = direct_alternative_record(deepcopy(parent), key, code)
        cf = {field['label']: field.get('value') for field in child['fields']}
        if (child['id'] != key or child.get('alternative_to') != parent_id or key in children
                or child.get('alternative_parent_code') != code
                or child['filter_values'].get('frl') != ['-/90/90'] or cf.get('FRL') != '-/90/90'
                or any(cf.get(label) != fields[label] for label in
                       ('Manufacturer', 'Barrier Construction', 'Service', 'Service Size / Configuration'))
                or not cf.get('Installation Details') or 'Maxilite flat seal FRL' in cf):
            raise ValueError(f'Invalid direct-fit alternative to {code}.')
        for field in child['fields']:
            validate_report_links(field, user_authored=True)
        if key in data['_technical_public_records'] and key not in data['_manual_technical_sources']:
            raise ValueError(f'The proposed alternative ID is already a supplier record: {key}')
        children[key] = (code, child)
    return children


def write_children(db, children, allocations=None):
    """Caller owns the transaction. Matching replays never update a row or a revision."""
    added = 0
    for key, (parent_code, child) in children.items():
        parent_id = child['alternative_to']
        parent_number = int(parent_code.removeprefix('CF-'))
        if (db.execute('SELECT 1 FROM technical_library_items WHERE id=?', (parent_id,)).fetchone()
                or db.execute('SELECT number FROM technical_library_public_ids WHERE item_id=?',
                              (parent_id,)).fetchone() != (parent_number,)):
            raise ValueError(f'The source record changed during review: {parent_code}')
        digest = fingerprint(child)
        state = db.execute('SELECT created,deleted,source_sha256,data FROM technical_library_items WHERE id=?',
                           (key,)).fetchone()
        existing_id = db.execute('SELECT number FROM technical_library_public_ids WHERE item_id=?', (key,)).fetchone()
        if state:
            if state[:3] != (1, 0, digest) or json.loads(state[3]) != child:
                raise ValueError(f'The alternative to {parent_code} was edited, removed or conflicts with this release.')
        else:
            if existing_id or db.execute('SELECT 1 FROM technical_library_links WHERE technical_id=?', (key,)).fetchone():
                raise ValueError(f'The alternative to {parent_code} would reuse a reserved record or link.')
            TechnicalEdits.save_transaction(db, key, 0, digest, child, created=True)
            added += 1
        if allocations is not None:
            number = int(allocations[key].removeprefix('CF-'))
            if existing_id and existing_id != (number,):
                raise ValueError(f'The reserved public ID changed during review: {key}')
            if not existing_id:
                # Carry the app allocator's staged result into the same transaction as the new item.
                # The UNIQUE constraints also protect concurrent number allocations.
                db.execute('INSERT INTO technical_library_public_ids(number,item_id) VALUES (?,?)', (number, key))
    return added


def install(runtime, *, library=None, apply=False):
    database = (Path(runtime) / 'estimator.sqlite3').resolve()
    supplier = (Path(library) if library else Path(runtime) / 'reference-library').resolve()
    index = supplier / 'library.json'
    if not database.is_file() or not index.is_file():
        raise ValueError('Choose a CLASSIFIRE runtime with its existing database and installed supplier library.')
    # Store initialization and catalogue loading may allocate IDs. Always preview in a consistent
    # SQLite backup so a dry run performs no writes to the installed database.
    with TemporaryDirectory(prefix='classifire-direct-aac-') as scratch:
        stage = Path(scratch) / 'catalogue.sqlite3'
        with closing(sqlite3.connect(database.as_uri() + '?mode=ro', uri=True)) as source:
            with closing(sqlite3.connect(stage)) as target:
                source.backup(target)
        catalogue = ManualTechnicalLibrary(supplier, Store(stage))
        before = catalogue._load()
        children = reviewed_children(before, catalogue._manual_base['_technical_public_records'])
        supplier_digest = catalogue._data['_index_sha256']
        with catalogue.technical_edits.store.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            added = write_children(db, children)
        after = catalogue._load()
        codes = {key: after['_technical_public_ids'][key] for key in children}
        for key, code in codes.items():
            item = catalogue.detail('technical', key)
            fields = {f['label']: f.get('value') for f in item['fields']}
            parent_id = children[key][1]['alternative_to']
            if (parent_id not in {link['id'] for link in item.get('related_technical_records', [])}
                    or key not in after['_technical_related_records'].get(parent_id, [])):
                raise ValueError(f'The alternative {code} and its original are missing their reciprocal link.')
            if (not re.fullmatch(r'CF-\d+', code) or after['_technical_id_lookup'].get(code) != key
                    or fields.get('ID') != code or fields.get('FRL') != '-/90/90'
                    or fields.get('Installation Details') != next(f['value'] for f in children[key][1]['fields']
                                                                  if f['label'] == 'Installation Details')):
                raise ValueError(f'The installed projection failed verification for {key}.')
        if set(after['_visible']['technical']) != set(before['_visible']['technical']) | children.keys():
            raise ValueError('The staged installation changed unrelated visible record IDs.')
        if apply:
            with closing(sqlite3.connect(database.as_uri() + '?mode=rw', uri=True, timeout=30)) as db, db:
                db.execute('BEGIN IMMEDIATE')
                added = write_children(db, children, codes)
                with index.open('rb') as stream:
                    if file_digest(stream, 'sha256').hexdigest() != supplier_digest:
                        raise ValueError('The supplier index changed during the installation. Run the review again.')
        return {'parents': len(children), 'added' if apply else 'planned_additions': added,
                'already_verified': len(children) - added,
                'alternatives': {parent_code: codes[key] for key, (parent_code, _) in children.items()}}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime', required=True, type=Path, help='Directory containing estimator.sqlite3.')
    parser.add_argument('--library', type=Path, help='Supplier library directory when separate from the runtime.')
    parser.add_argument('--apply', action='store_true', help='Commit the verified alternatives to this runtime.')
    print(json.dumps(install(**vars(parser.parse_args())), indent=2))
