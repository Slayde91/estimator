"""Publish separate horizontal and vertical constructions for source-bound FIREFLY risers."""
from collections import Counter
from copy import deepcopy
from hashlib import sha256

from estimator.firefly_reference_review import REPORTS, fingerprint
from scripts.publish_boss_barriers import BarrierEdit


HORIZONTAL = {
    'Concrete/masonry floor': ('Concrete floor', 'Masonry floor'),
    'AAC floor': ('AAC floor',),
    'Fire-rated plasterboard ceiling': ('Fire-rated plasterboard ceiling',),
}
FLOOR_FACET = {'Concrete floor': 'Concrete/masonry floor', 'Masonry floor': 'Concrete/masonry floor',
               'AAC floor': 'Hebel floor', 'Fire-rated plasterboard ceiling': 'Plasterboard ceiling'}
RISERS = {f'V{number}{suffix}' for number in (137, 138, 139, 140) for suffix in 'AB'}
TWO_LAYER = {'V30', 'V31', 'V32', 'V33'}
PARENT = {f'fas190234-system-{code.lower()}': code for code in RISERS | TWO_LAYER}


def wall_constructions(minutes):
    """Keep each scheduled support wall with the scope of its assessed fixing."""
    full = f'{minutes}/{minutes}/{minutes}'
    blank = f'-/{minutes}/{minutes}'
    rigid = [
        ('concrete', 'Concrete wall', 'Concrete wall.', 'concrete'),
        ('masonry', 'Masonry wall', 'Masonry wall.', 'masonry'),
        ('aac-panel', '75 mm AAC wall', '75 mm AAC wall.' + (
            ' A 75 mm thick, 1 m single-mesh AAC panel wall is also covered at 60 minutes.'
            if minutes == 60 else ''), 'AAC'),
    ]
    for key, wall, fixing in [('solid-masonry', 'Solid masonry wall', 'masonry'),
                              ('concrete-block', 'Concrete block wall', 'masonry'),
                              ('aac-block', 'AAC block wall', 'AAC')]:
        condition = (f'Use a wall at least 100 mm thick. Confirm its rating in a NATA-accredited laboratory '
                     'report or by fire design in accordance with AS 3600 Section 5.')
        rigid.append((key, wall + ' (100 mm min.)', f'{wall}. {condition}', fixing))
    thickness = 90 if minutes == 60 else 96
    rigid.append(('hollow-block', f'Hollow block wall ({thickness} mm min.)',
                  f'Hollow block wall at least {thickness} mm thick, tested or assessed to {blank} or {full}.',
                  'hollow block'))
    board = 13 if minutes == 60 else 16
    framed = [('steel-110', 'Steel-stud plasterboard wall (110 mm min.)',
               f'Steel-stud wall at least 110 mm thick. Space studs at up to 525 mm centres and use at least '
               f'one layer of {board} mm fire-grade plasterboard. Use a wall tested or assessed to {blank}.',
               'plasterboard')]
    build_ups = [(90, 1, 13)] if minutes == 60 else [(108, 1, 16), (116, 2, 13)]
    for thickness, layers, depth in build_ups:
        for stud in ('Timber', 'Steel'):
            wall = f'{stud}-framed plasterboard wall ({thickness} mm min.)'
            description = (f'{stud}-framed single- or double-stud wall at least {thickness} mm thick. '
                           f'Line each face with at least {layers} × {depth} mm fire-grade plasterboard. '
                           f'Use a wall with a NATA-accredited laboratory report confirming {blank} or {full}.')
            framed.append((f'{stud.lower()}-{thickness}', wall, description, 'plasterboard'))
    for stud, bearing in [('Timber', 'non-loadbearing'), ('Timber', 'loadbearing'), ('Steel', 'non-loadbearing')]:
        depth = 90 if stud == 'Timber' else 92
        rate = full if bearing == 'loadbearing' else blank
        name = f'FIREFLYBatt {bearing} {stud.lower()}-framed wall'
        framed.append((f'batt-{stud.lower()}-{bearing}', name,
                       f'{name}, rated {rate}. Use the FAS200235 wall system with a {stud.lower()} frame at least '
                       f'{depth} mm deep and one layer of FIREFLYBatt on each face.', 'batt-faced'))
    return rigid + framed


def single_layer_cases(code, horizontal, fields):
    minutes = 90 if code.endswith('A') else 60
    full = f'{minutes}/{minutes}/{minutes}'
    blank = f'-/{minutes}/{minutes}'
    numbered = 141 - int(code[1:-1])
    # V139B explicitly prints the 90-minute exposure temperatures with a 60-minute FRL.
    exposure = 90 if minutes == 90 or code == 'V139B' else 60
    temperatures = (245, 927) if exposure == 90 else (143, 873)
    rating = (f'The riser supports its own weight only. The limiting temperatures for external and internal '
              f'fire exposure are {temperatures[0]}°C and {temperatures[1]}°C respectively for {exposure} minutes.')
    walls = wall_constructions(minutes) if numbered < 4 else [('', '', '', '')]
    for wall_key, wall, description, fixing in walls:
        barrier = f'Horizontal separating element — {horizontal}. Minimum FRL {full}.'
        if wall:
            barrier += f' Vertical non-penetrated support — {description} Minimum wall FRL {blank} or {full}.'
        barrier += ' ' + rating
        steps = [
            'Build the duct frame with 76 mm wide × 0.75 mm BMT steel studs up to 1200 mm long and '
            '50 × 50 × 1.5 mm steel angles. Alternative equal or unequal angles, including 100 × 100 × 0.75 mm, '
            'must have a moment of inertia at least equal to the 50 × 50 × 1.5 mm angle.'
        ]
        if wall:
            sides = {1: 'three supporting walls', 2: 'two supporting walls', 3: 'supporting wall'}[numbered]
            if fixing == 'batt-faced':
                steps.append(f'Obtain an assessed angle-to-wall fixing for the FIREFLYBatt-faced frame before '
                             f'fixing the steel angles to the {sides}.')
            else:
                hardware = {'masonry': 'masonry fixings', 'plasterboard': 'plasterboard screws',
                            'AAC': 'fixings suitable for the selected AAC wall',
                            'hollow block': 'masonry fixings suitable for the hollow block',
                            'concrete': 'fixings suitable for the concrete wall'}[fixing]
                steps.append(f'Fix the steel angles to the {sides} with {hardware}.')
        steps.extend([
            'Join the perimeter angles at each internal corner with two 8g × 16 mm button-head drill-point screws.',
            'Apply a 10 mm bead of FIREFLYMastic to the outer face of the frame. Fit one layer of 50 mm '
            'FIREFLYBatt perpendicular to the vertical direction of the riser.',
            'Fix the batt to the frame with 14g × 75 mm screws and penny washers at nominal 300 mm centres, '
            'nominally 25 mm from the batt edges.',
            'Coat all abutments and joints with FIREFLYMastic BG and fill all gaps between the batts with it.',
        ])
        if minutes == 90:
            steps.append('Coat one face of the batt with FIREFLYMastic BG over the full height of each riser face.')
        instructions = '\n'.join(f'{n}. {step}' for n, step in enumerate(steps, 1))
        yield horizontal, wall_key, wall, barrier, instructions


def build_riser_plan(library):
    data = library._load()
    base = library._manual_base
    saved, _ = library.technical_edits.read()
    raw = {r['id']: r for r in base['libraries']['technical']['items']}
    raw.update(base.get('_technical_variant_sources', {}))
    changes, counts = [], Counter()
    seen = set()
    for key, lineage in base.get('_technical_variant_lineage', {}).items():
        parent = lineage['parent_id']
        code = PARENT.get(parent)
        if not code or key not in data['_visible']['technical']:
            continue
        if key in saved and saved[key]['record'].get('firefly_riser_variant'):
            continue
        if key in saved and key not in data['_manual_technical_sources']:
            raise ValueError('Stale original riser record: ' + key)
        if data['_links']['technical'].get(key):
            raise ValueError('A linked riser record needs host selection: ' + key)
        report = base['_assets']['fas190234']
        if report['sha256'] != REPORTS['fas190234'][1]:
            raise ValueError('Riser assessment changed')
        record = data['_technical_public_records'][key]
        public = library.detail('technical', key)
        fields = {f['label']: f['value'] for f in public['fields']}
        original = fields['Barrier Construction']
        if fields['ID'].upper() != code or 'riser' not in fields['Installation Type'].lower():
            raise ValueError('Riser system mismatch: ' + key)
        selection = next((host for host in HORIZONTAL if original.startswith('Separating Element (Horizontal): ' + host)), '')
        if not selection:
            raise ValueError('Cannot establish current horizontal host: ' + key)
        if code in TWO_LAYER:
            from scripts.firefly_riser_120 import reviewed_120_cases
            builder = reviewed_120_cases
        else:
            builder = single_layer_cases
        prior_rows = 0
        for h in HORIZONTAL[selection]:
            for horizontal, wall_key, wall, barrier, instructions in builder(code, h, fields):
                signature = code, horizontal, wall_key
                if signature in seen:
                    raise ValueError('Duplicate construction for ' + str(signature))
                seen.add(signature)
                child = prior_rows > 0
                rid = 'riser-' + fingerprint([parent, horizontal, wall_key])[:40] if child else key
                tag = {'parent_id': parent, 'source_variant': key, 'horizontal': horizontal, 'wall': wall_key}
                if child and (rid in saved or rid in base['_technical_public_records']):
                    raise ValueError('Existing riser identity: ' + rid)
                edited = dict(record)
                edited.pop('technical_basis', None)
                if child:
                    for metadata in ('canonical_id', 'consolidated_ids'):
                        edited.pop(metadata, None)
                    edited['alternative_to'] = key
                selected = deepcopy(public['fields'])
                for f in selected:
                    if f['label'] == 'Barrier Construction':
                        if any(n in f for n in ('table', 'tables')):
                            raise ValueError('Additional riser data needs review: ' + key)
                        f['value'] = barrier
                    if f['label'] == 'Installation Details':
                        f['value'] = instructions
                # Distinguish the penetrated floor/ceiling from a secondary,
                # non-penetrated wall when filtering service hosts.
                facets = {**data['_technical_discovery'][key], 'substrate': [FLOOR_FACET[horizontal]]}
                title = f'FIREFLY {code} — {horizontal}' + (' — ' + wall if wall else '')
                title += ' — ' + fields['Blank Seal FRL']
                edited.update(id=rid, title=title, subtitle=fields['Installation Type'], fields=selected,
                              filter_values=facets, firefly_riser_variant=tag)
                prior = saved.get(rid)
                source_hash = (prior['source_sha256'] if prior else sha256(rid.encode()).hexdigest() if child else
                               fingerprint({'source_record': raw[key], 'public_record': base['_technical_public_records'][key]}))
                changes.append(BarrierEdit(edited, source_hash, prior['revision'] if prior else 0,
                                           prior['created'] if prior else child))
                counts[code] += 1
                prior_rows += 1
        if not prior_rows:
            counts['existing rows with unverified fixings retained'] += 1
    return changes, counts
