"""Publish marked BOSS matrix barriers and their verified manufacturer drawings together."""
from collections import defaultdict
from copy import deepcopy
from dataclasses import dataclass
from hashlib import sha256
from pathlib import Path
import re

from estimator.firefly_reference_review import fingerprint
from estimator.library_substrates import canonical_substrate, classification_evidence
from estimator.technical_fields import normalize_technical_item
from estimator.technical_library_edits import SOURCE_IMAGE_PREFIX, TechnicalEdits
from estimator.technical_record_corrections import reviewed_boss_construction
from scripts.install_snap_library import verified_images, verify_drawing, store_images
from scripts.import_boss_matrix import make_entry, read_matrix, report_catalog


# Drawing suffixes appear on the published workbook headers in this order.
MATRIX_HASH = '91f179aa3f8e48f1d734718758631981adc0a55003a39ab7831c919f59e727a9'
# The original assessment illustrations identify these exact systems.
ASSESSMENT_FIGURES = {
    'BF-3479-25': ('https://bossfire.com/documents/test-reports/WF-FAS-220105-R1.1.pdf', 15,
                   '85bfd8f56c6428663cc730e2b2b14fc5cbe1b1544061435d4b9ffb3cfe6c3971',
                   '697c3dec82027d64eff4e5273f99f2626c80831dc21879e26d06ef7f1e2cc6a2'),
    'BF-2626-4': ('https://bossfire.com/documents/test-reports/Jensen-Hughes-FAS190037-R2.0.pdf', 20,
                  'c1baac9d9191d67a6491e0e5b71b888de08d29547cd9cdb24e9b4d28834fa51e',
                  '3b83054a30d442b4479fa986f1fa79e9accc4995bb86a76c6cd24dfd0c96aaff'),
}
COLUMNS = tuple('KLMNOPQRSTUVWXYZ') + tuple('A' + letter for letter in 'ABCDEFGHIJKLMNOPQ')
SUFFIX = {column: n for n, column in enumerate(COLUMNS, 1)}
UNEXPOSED_BATT_REPORT = '148412.00 FTRR V3.0'
UNEXPOSED_BATT_URL = 'https://bossfire.com/documents/test-reports/148412.00%20FTRR%20V3.0.pdf'
UNEXPOSED_BATT_REPORT_HASH = 'f1095e912e91be24c5a1d09023249ebc74bc2cdf07b99687ef084625225380be'
UNEXPOSED_BATT_ROW_HASH = '36c5d070897872f0d42a65be95d96b3b803164e61ac5c1ef8945dfb8c85c1746'
UNEXPOSED_BATT_IMAGE = ('https://bossfire.com/wp-content/uploads/2026/03/BF-3342-23.jpg',
                        '655205ed741617239427dd9d6c3e1163e9e015790c69e73f4be2f2182eeded4f',
                        '90d6d4acdcf3247e21debde3a203716c43c4bb83d51498a77857b9827cff631f')


@dataclass
class BarrierEdit:
    record: dict
    source_hash: str
    revision: int
    created: bool


def approved_fixture_sources(index_metadata, workbook):
    """Recover previously excluded fixture rows from the same fingerprinted workbook."""
    matrix = read_matrix(workbook)
    if matrix['sha256'] != index_metadata['workbook_sha256'] or matrix['sha256'] != MATRIX_HASH:
        raise ValueError('Supplemental BOSS fixtures require the installed source workbook.')
    matrix['filename'] = index_metadata['source_filename']
    held = {(r['system'], r['row']) for r in index_metadata['held']}
    catalogue = report_catalog({'source_url': index_metadata['report_catalog_source'], 'pdf_links': index_metadata['report_catalog']})
    return [make_entry(matrix,row,catalogue) for row in matrix['rows'] if (row['cells']['A'],row['row']) in held]


def marked_barriers(source, original):
    """Use the exact matrix bullets accepted by the installed substrate classifier."""
    matrix = source['boss_matrix_source']
    columns = matrix['approved_substrate_columns']
    if not columns:
        reviewed = reviewed_boss_construction(source)
        if reviewed:
            evidence = classification_evidence(source, original)
            if matrix['workbook_sha256'] != MATRIX_HASH or evidence != [{
                'substrate': 'Plasterboard wall', 'source': 'User-reviewed BF-3391 construction', 'text': reviewed
            }]:
                raise ValueError('BF-3391 no longer matches the reviewed plasterboard construction.')
            return [('L', reviewed, ['Plasterboard wall'])]
        return []
    if matrix['workbook_sha256'] != MATRIX_HASH or list(columns) != [c for c in COLUMNS if c in columns]:
        raise ValueError(f"Unrecognised BOSS header layout for {source['id']}")
    by_clause = defaultdict(list)
    for entry in classification_evidence(source, original):
        by_clause[entry['text']].append(canonical_substrate(entry['substrate']))
    value = next(f['value'] for f in original['fields'] if f['label'] == 'Barrier Construction')
    clauses = value.splitlines()
    if len(clauses) != len(columns) or not all(c.startswith('• ') and c in by_clause for c in clauses):
        raise ValueError(f"Barrier fields no longer match the reviewed BOSS matrix for {source['id']}")
    return [(column, clause.removeprefix('• '), list(dict.fromkeys(by_clause[clause])))
            for column, clause in zip(columns, clauses)]


def barrier_record(parent, facets, key, code, column, clause, substrates):
    record = dict(parent)
    record['id'] = key
    if key != parent['id']:
        record.pop('canonical_id', None)
        record.pop('consolidated_ids', None)
    record['boss_barrier_variant'] = {'source_id': parent['id'], 'column': column}
    record['fields'] = [{**field, 'value': clause} if field['label'] == 'Barrier Construction' else field
                        for field in parent['fields']]
    record['filter_values'] = {**facets, 'substrate': substrates}
    name = ' '.join(clause.split(' — ', 1)[0].split())
    system = f'{code}-{SUFFIX[column]}'
    record['title'] = (parent['title'].replace(code, system, 1) if code in parent['title']
                       else f"{system} — {parent['title']}") + f' — {name}'
    # A saved record already points back to the immutable workbook row. Do not
    # embed the full, pre-split projection of every other barrier in each copy.
    record.pop('technical_basis', None)
    return record


def unexposed_batt_rating(source, record):
    """Apply the approved 120-minute classification to the unexposed-only specimen."""
    matrix = source['boss_matrix_source']
    if (source['id'] != 'boss-bf-3342' or matrix['workbook_sha256'] != MATRIX_HASH
            or matrix['source_row_sha256'] != UNEXPOSED_BATT_ROW_HASH or matrix['approved_substrate_columns'] != ['AG']):
        raise ValueError('The reviewed single-sided BOSS Batt source changed.')
    result = deepcopy(record)
    fields = {f['label']: f for f in result['fields']}
    steps = fields['Installation Details']['value'].lower()
    if (fields['Report Number']['value'] != UNEXPOSED_BATT_REPORT
            or fields['Barrier Construction']['value'] != 'Single layer BOSS Batt — Minimum substrate thickness: 50 mm'
            or 'unexposed side' not in steps or re.search(r'\bboth sides\b|\bexposed side\b', steps)
            or fields['FRL']['value'] not in ('-/120/120', '-/120/90')):
        raise ValueError('The current BF-3342-23 configuration differs from the reviewed unexposed-side specimen.')
    for f in fields.values():
        f['value'] = f['value'].replace('-/120/120', '-/120/90')
    for k in ('title', 'subtitle', 'summary'):
        if k in result:
            result[k] = result[k].replace('-/120/120', '-/120/90')
    result['filter_values']['frl'] = ['-/120/90']
    report = {'label': UNEXPOSED_BATT_REPORT, 'url': UNEXPOSED_BATT_URL}
    fields['Report Number']['report_links'] = [report]
    result['boss_rating_evidence'] = {'report': UNEXPOSED_BATT_REPORT, 'url': UNEXPOSED_BATT_URL,
                                      'sha256': UNEXPOSED_BATT_REPORT_HASH, 'specimen': 15,
                                      'tested_frl': '-/132/90', 'published_frl': '-/120/90'}
    issue = ('The matrix cites 148412.00 FTRR V3.0, which is not uniquely listed in section 6 of the captured '
             'BOSS resources page. No report PDF link has been assigned.')
    if 'Source Issues' in fields:
        fields['Source Issues']['value'] = fields['Source Issues']['value'].replace(issue, '').strip()
        if not fields['Source Issues']['value']:
            result['fields'].remove(fields['Source Issues'])
    # Withdraw this specific supplier sheet or page if an earlier edit linked it.
    # The JPEG of the installation has no conflicting rating caption.
    obsolete = {'https://bossfire.com/wp-content/uploads/2026/08/BF-3342-23.pdf',
                'https://bossfire.com/system/bf-3342/bf-3342-23/'}
    if 'images' in result:
        result['images'] = [img for img in result['images'] if img.get('boss_drawing_url') not in obsolete]
    result['sources'] = [s for s in result.get('sources', []) if s.get('url') not in obsolete]
    if report not in result['sources']:
        result['sources'].append(report)
    return result


def build_plan(library, drawings, drawing_root, *, fixture_sources=()):
    """Return record edits and PNG paths. The caller controls the single write transaction.

    Drawings are keyed by manufacturer variant code. Each mapping provides a verified
    local PNG path, SHA-256, caption and the source PDF URL for that exact variant.
    """
    data = library._load()
    base = library._manual_base
    edits, _ = library.technical_edits.read()
    paths, changes, found = {}, [], set()
    drawing_root = Path(drawing_root).resolve()
    extra_ids = {r['id'] for r in fixture_sources}
    if extra_ids & base['_technical_public_records'].keys():
        raise ValueError('A supplemental BOSS system already exists in the source catalogue.')
    for source in [*base['libraries']['technical']['items'], *fixture_sources]:
        parent_id = source['id']
        extra = parent_id in extra_ids
        if 'boss_matrix_source' not in source or not extra and parent_id not in data['_technical_public_records']:
            continue
        original = normalize_technical_item(source) if extra else base['_technical_public_records'][parent_id]
        rows = marked_barriers(source, original)
        if not rows:
            continue
        code = next(f['value'] for f in original['fields'] if f['label'] == 'ID')
        if parent_id != 'boss-' + code.lower() or not re.fullmatch(r'BF-\d+', code):
            raise ValueError(f'Unexpected BOSS matrix identity: {parent_id}')
        parent_hash = sha256(parent_id.encode()).hexdigest() if extra else fingerprint({'source_record': source, 'public_record': original})
        parent_edit = edits.get(parent_id)
        if parent_edit and (parent_edit['source_sha256'] != parent_hash or parent_edit['created'] != extra):
            raise ValueError(f'The BOSS parent identity changed: {parent_id}')
        parent = original
        if extra:
            values = {f['label']: f['value'] for f in original['fields']}
            services = source['filter_values']['services']
            category = 'Plumbing & Hydraulic' if services == ['Water Valves and Tap Sets'] else 'Electrical & Communications'
            if services not in (['Water Valves and Tap Sets'], ['Electrical Floorboxes']):
                raise ValueError(f'Unexpected supplemental BOSS service: {code}')
            facets = {**source['filter_values'], 'report': [values['Report Number']],
                      'category': [category], 'frl': [values['FRL']]}
        else:
            facets = data['_technical_discovery'][parent_id]
        if parent_edit and not parent_edit['record'].get('boss_barrier_variant'):
            parent = parent_edit['record']
            if marked_barriers(source, parent) != rows:
                raise ValueError(f'Saved barrier edits need reconciliation: {parent_id}')
        for i, (column, clause, substrates) in enumerate(rows):
            # Seven historic supplier IDs redirect to equivalent systems. Keep
            # these durable routes intact and address each drawing separately.
            retain_parent = i == 0 and base['_aliases'].get(parent_id, parent_id) == parent_id
            key = parent_id if retain_parent else f'{parent_id}-barrier-{column.lower()}'
            drawing_code = f'{code}-{SUFFIX[column]}'
            found.add(drawing_code)
            saved = edits.get(key)
            new = extra or key != parent_id
            if new and key in base['_technical_public_records']:
                raise ValueError(f'BOSS variant conflicts with an existing source: {key}')
            source_hash = sha256(key.encode()).hexdigest() if new else parent_hash
            if saved and (saved['source_sha256'] != source_hash or saved['created'] != new):
                raise ValueError(f'BOSS variant identity changed: {key}')
            if saved and saved['deleted']:
                continue
            marker = {'source_id': parent_id, 'column': column}
            if saved and saved['record'].get('boss_barrier_variant') == marker:
                record = dict(saved['record'])
                if drawing_code in drawings and next((f['value'] for f in record['fields']
                                                      if f['label'] == 'Barrier Construction'), '') != clause:
                    raise ValueError(f'Installation barrier was edited: {key}')
            else:
                if saved and (new or saved['record'].get('boss_barrier_variant')):
                    raise ValueError(f'BOSS variant route already in use: {key}')
                record = barrier_record(parent, facets, key, code, column, clause, substrates)
            if drawing_code == 'BF-3342-23':
                record = unexposed_batt_rating(source, record)
            if drawing_code in drawings:
                drawing = drawings[drawing_code]
                if drawing_code == 'BF-3342-23' and (drawing['url'], drawing.get('preview_sha256'),
                                                      drawing.get('sha256')) != UNEXPOSED_BATT_IMAGE:
                    raise ValueError('The corrected BF-3342-23 requires its verified unlabelled manufacturer illustration.')
                if drawing['record_id'] != key or drawing['column'] != column:
                    raise ValueError(f'Drawing binding differs from the reviewed barrier: {drawing_code}')
                system_page = f'https://bossfire.com/system/{code.lower()}/{drawing_code.lower()}/'
                direct_image = (drawing_code == 'BF-3342-23' and drawing['url'] ==
                                'https://bossfire.com/wp-content/uploads/2026/03/BF-3342-23.jpg'
                                and drawing.get('preview_sha256') == '655205ed741617239427dd9d6c3e1163e9e015790c69e73f4be2f2182eeded4f')
                if drawing['url'] == system_page or direct_image:
                    source_digest = drawing.get('preview_sha256', '')
                elif ASSESSMENT_FIGURES.get(drawing_code) == (drawing['url'], drawing.get('page'),
                                                              drawing.get('assessment_sha256'), drawing.get('sha256')):
                    source_digest = drawing['assessment_sha256']
                elif re.fullmatch(r'https://bossfire\.com/wp-content/uploads/\d{4}/\d{2}/'
                                  + re.escape(drawing_code) + r'\.pdf', drawing['url']):
                    source_digest = drawing.get('pdf_sha256', '')
                else:
                    raise ValueError(f'Wrong drawing URL for {drawing_code}')
                if not re.fullmatch('[a-f0-9]{64}', source_digest):
                    raise ValueError(f'Missing source drawing fingerprint: {drawing_code}')
                digest = drawing['sha256']
                path = (drawing_root / drawing['path']).resolve()
                if not re.fullmatch('[a-f0-9]{64}', digest) or not path.is_relative_to(drawing_root):
                    raise ValueError(f'Invalid drawing path or digest for {drawing_code}')
                image_id = SOURCE_IMAGE_PREFIX + digest
                if image_id not in paths:
                    verify_drawing(path, digest)
                    paths[image_id] = path
                image = {'id': image_id, 'caption': drawing['caption'], 'boss_drawing_url': drawing['url'],
                         'boss_drawing_source_sha256': source_digest}
                if drawing_code in ASSESSMENT_FIGURES and drawing.get('assessment_sha256'):
                    image['boss_assessment_page'] = drawing['page']
                current = [img for img in record.get('images', ()) if img.get('boss_drawing_url') != drawing['url']]
                record['images'] = [*current, image]
                source_link = {'label': drawing['caption'] if drawing.get('assessment_sha256') else 'BOSS Fire drawing ' + drawing_code,
                               'url': drawing['url']}
                if source_link not in record.get('sources', []):
                    record['sources'] = [*record.get('sources', []), source_link]
            if saved is None or record != saved['record']:
                changes.append(BarrierEdit(record, source_hash, saved['revision'] if saved else 0, new))
    if extra := drawings.keys() - found:
        raise ValueError(f'No marked BOSS variant for drawings: {sorted(extra)}')
    return changes, paths


def publish_plan(db, changes, paths):
    """Install record updates and validated shared image bytes in the caller's transaction."""
    if not db.in_transaction:
        raise ValueError('Publish the BOSS records and diagrams within one transaction.')
    store_images(db, verified_images(db, paths))
    for update in changes:
        TechnicalEdits.save_transaction(db, update.record['id'], update.revision, update.source_hash,
                                        update.record, created=update.created)
