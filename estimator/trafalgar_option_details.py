"""Separate installation directions from the qualifications in compound selector notes."""
import re


def _normal(text):
    return re.sub(r'[\s-]+', '', text.casefold()).replace('×', 'x')


def _append(steps, index, text):
    if _normal(text).rstrip('.') not in _normal(' '.join(steps)):
        steps[index] = steps[index].rstrip('. ') + '. ' + text


def _wall_collar(note, steps):
    measure = next((i for i, s in enumerate(steps) if 'Measure and cut the collar' in s), None)
    brackets = next((i for i, s in enumerate(steps) if 'Install the remaining mounting brackets' in s), None)
    if measure is None or brackets is None:
        return note
    projection = 'Maximum 115mm opening; minimum 25mm collar overlap on both wall faces; full-depth wall and collar seal.'
    reversed_order = 'Collar overlaps the opening by minimum 25mm on both wall faces; maximum 115mm opening; full-depth wall and collar seal;'
    if projection not in note and reversed_order not in note:
        return note
    _append(steps, measure, 'Limit the opening to 115 mm.')
    if not ('25 - 30mm' in steps[measure] and any('both sides' in s for s in steps)):
        _append(steps, measure, 'Overlap the opening by at least 25 mm on both wall faces.')
    if not any('full depth of the wall' in s for s in steps):
        _append(steps, 0, 'Seal through the full depth of the wall.')
    if not any('full depth of each collar' in s for s in steps):
        steps.append('Seal through the full depth of each collar.')
    note = note.replace(projection, '').replace(reversed_order, '')
    for source, fixing in (('M6 x 50mm masonry anchors', 'M6 × 50 mm masonry anchors'),
                           ('8g x 65mm steel screws', '8g × 65 mm steel screws')):
        if source in note:
            if 'using approved fixings' in steps[brackets]:
                steps[brackets] = steps[brackets].replace('substate', 'substrate').replace('approved fixings', fixing)
            else:
                _append(steps, brackets, f'Use {fixing}.')
            note = note.replace('Use ' + source + '.', '').replace(source + '.', '')
    for source, instruction in (
        ('Use the applicable mounting bracket condition.', 'Use the mounting brackets specified for the collar.'),
        ('Use the applicable 40mm or 100mm internal-collar bracket condition.',
         'Use the mounting brackets specified for the 40 mm or 100 mm internal collar, as applicable.'),
    ):
        if source in note:
            _append(steps, brackets, instruction)
            note = note.replace(source, '')
    wrap = 'If any service requires TWrap, wrap the entire mixed bundle for the required length.'
    for source in ('; required TWrap applies to the entire bundle.',
                   'When any service requires TWrap, apply it to the entire mixed bundle for the required length.'):
        if source in note:
            if wrap not in steps:
                steps.append(wrap)
            note = note.replace(source, '.' if source.startswith(';') else '')
    return note


def _floor_collar(note, steps):
    measure = next((i for i, s in enumerate(steps) if 'Measure and cut the collar' in s), None)
    proc = _normal(' '.join(steps))
    if measure is None or not re.search(r'(?:to(?:adepthof)?60mm|60mmdepth)', proc) or 'fulldepthofthecollar' not in proc:
        return note
    hole = re.search(r'\bmaximum (100|120|72)mm (?:core )?hole\b', note, re.I)
    if not hole:
        return note
    _append(steps, measure, f'Limit the core hole to {hole[1]} mm.')
    phrase = 'Maximum 120mm core hole, annular gap less than 10mm, at most 37 collar segments.'
    if phrase in note and 'lessthan10mmannulargap' in proc and '37segments' in proc:
        note = note.replace(phrase, '')
    if note.startswith('Maximum 100mm core hole;'):
        note = note.removeprefix('Maximum 100mm core hole;').strip()
        note = note[:1].upper() + note[1:]
    note = note.replace('FyrePEX HP sealant 60mm deep in the slab and full collar depth.', '')
    if '25segments' in proc:
        note = note.replace('Sealant 60mm deep in the slab and full collar depth; at most 25 collar segments.', '')
    wrap = next((i for i, s in enumerate(steps) if 'TWrap' in s), None)
    if wrap is not None:
        text = 'If any service requires TWrap, wrap the entire mixed bundle for the required length.'
        if text in note:
            if 'If applicable,' in steps[wrap] and 'entire bundle' in steps[wrap]:
                steps[wrap] = steps[wrap].replace('If applicable,', 'If any service requires TWrap,')
                _append(steps, wrap, 'Use the wrap length required for the service.')
            else:
                _append(steps, wrap, text)
            note = note.replace(text, '')
        if all(v in proc for v in ('overlapping50mm', '50mmfromeachend', '150mmcentres')):
            note = note.replace('Tie 50mm from each wrap end and at 150mm centres; wrap overlap 50mm.', '')
        text = 'Use 300mm TWrap as stated on source page 1 and in the installation instructions.'
        if text in note:
            _append(steps, wrap, 'Use 300 mm of TWrap.')
            note = note.replace(text, '')
        concrete = re.fullmatch(r'Minimum (150|175)mm concrete slab, maximum (100|72)mm (?:core )?hole, '
                                r'(up to 2 x 20mm OD copper pipes|4 x 16mm² 4C\+E aluminium cables), '
                                r'300mm TWrap, 60mm sealant (?:depth )?in (?:the )?slab and full collar depth\.', note)
        if concrete:
            steps[0] = f'Use a concrete slab at least {concrete[1]} mm thick for {concrete[3]}. ' + steps[0]
            _append(steps, wrap, 'Use 300 mm of TWrap.')
            return ''
    text = 'Use the applicable collar diameter/tab condition.'
    if text in note:
        _append(steps, measure, 'Use the tab arrangement specified for the collar diameter.')
        note = note.replace(text, '')
    return note


def _single_collar(note, steps):
    proc = _normal(' '.join(steps))
    if not all(k in proc for k in ('nearestsegment', 'spacemountingtabsequally', 'firsttabtojointhecutends', 'm6x50mmmasonryanchors')):
        return note
    for text in ('Mounting tabs equally spaced.', 'First tab installed to link the cut ends of the collar together.',
                 'Unicorn Collar length to suit service, to nearest segment.', 'M6 x 50mm Masonry Anchor.'):
        note = note.replace(text, '')
    if 'pvcstackpipe' in proc:
        note = note.removeprefix('PVC Stack Pipe;')
    cable = ('Approved Cables; TWrap secured with minimum 4.6mm stainless steel ties '
             '50mm from each end and at 150mm centres between.')
    if cable in note and all(k in proc for k in ('minimum4.6mmstainlesssteelties', '50mmfromeachend', '150mmcentres')):
        note = note.replace(cable, '')
    if 'backfillgapsbetweenserviceswithfyrepexhptothefullcollardepth' in proc:
        note = note.replace('Gaps between services backfilled with FyrePEX HP Intumescent Sealant to the full depth of the collar.', '')
    mixed = 'Approved Mixed Services Gap between collar and services backfilled with FyrePEX HP Intumescent Sealant to the full depth of the collar.'
    if mixed in note:
        _append(steps, len(steps) - 1, 'Backfill the gap between the collar and services with FyrePEX HP Intumescent Sealant to the full collar depth.')
        note = note.replace(mixed, '')
    return note.replace('M6 x 50mm Masonry Anchor; illustration labels', 'The illustration labels')


_MINI = ('SuperSTOPPER Mini: 100 × 100 mm square or 100/150 mm diameter round casing. '
         'Selected updated four-sided mounting flange; annular gap at most 20 mm.')
_MAXI = 'SuperSTOPPER Maxi casing up to 1250 × 125 mm; annular gap at most 20 mm.'
_SMALL = 'Figure 7 small-opening arrangement only: casing up to 350 × 125 mm; wall opening less than 400 × 205 mm; annular gap at most 20 mm.'
_LARGE = ('Figure 8 large-opening arrangement outside the Figure 7 small-opening limit; casing up to 1250 × 125 mm; '
          'annular gap at most 20 mm. Provide the complete perimeter stiffening arrangement.')


def _casing(note, steps):
    if not steps[0].startswith('Install the selected SuperSTOPPER casing'):
        return note
    proc = ' '.join(steps)
    for detail, instruction in (
        (_MINI, 'Use a 100 × 100 mm square casing or a round casing 100 or 150 mm in diameter.'),
        (_MAXI, 'Use a Maxi casing up to 1250 × 125 mm.'),
        (_SMALL, 'For the small-opening arrangement, use a casing up to 350 × 125 mm in a wall opening smaller than 400 × 205 mm.'),
        (_LARGE, 'For an opening outside the small-opening limits, use a casing up to 1250 × 125 mm with the complete perimeter stiffening arrangement.'),
    ):
        if detail not in note:
            continue
        if detail == _MINI and not ('four-sided' in proc and 'updated flange' in proc):
            instruction += ' Fit the updated four-sided mounting flange.'
        _append(steps, 0, instruction)
        if 'annular gaps up to 20 mm' not in proc:
            _append(steps, 0, 'Allow an annular gap of at most 20 mm.')
        note = note.replace(detail, '')
    if 'Frame and line the opening to the wall manufacturer' in proc:
        note = note.replace('Frame and line openings as required by Figure 5 and the wall manufacturer.', '')
    return note


def place_compound_note(note, steps):
    """Move complete matched directions. Retain every unmatched qualification and citation."""
    if 'Measure and cut the collar' in ' '.join(steps):
        if '115mm opening' in note:
            note = _wall_collar(note, steps)
        elif 'mm core hole' in note or 'mm hole' in note:
            note = _floor_collar(note, steps)
    elif 'Mounting tabs equally spaced.' in note:
        note = _single_collar(note, steps)
    elif note.startswith('FC10266-01-5 (') and 'Selected wrapped-service rating;' in note:
        note = _casing(note, steps)
    elif note.startswith('Selected CLT surface mount:'):
        proc = _normal(' '.join(steps))
        directions = (
            ('Selected CLT surface mount: one 50 mm Ryanfire 502 Board on each face with 100 mm overlap.',
             ('one50mmryanfire502boardoneachface', '100mmoverlap')),
            ('Minimum 4.2 mm × 75 mm screws, Ø 25 mm washers, nominal 165 mm centres, nominal 50 mm edge distance.',
             ('minimum4.2mmx75mmscrews', 'ø25mmwashers', 'nominally165mmbetweenfixings', 'nominally50mmfromtheboardedges')),
            ('Maximum CLT aperture 900 mm × 900 mm; original 130 mm wall retained.',
             ('130mmcltwall', '900mmx900mmmaximumaperture')),
        )
        for source, clauses in directions:
            if all(clause in proc for clause in clauses):
                note = note.replace(source, '')
    elif note.startswith('BladeRUNNER fixed with 4 x M6 x minimum 50mm masonry anchors.'):
        proc = _normal(' '.join(steps))
        if 'fourm6masonryanchorsatleast50mmlong' in proc and 'fyreflexfillstheannulargapto10mmdepth' in proc:
            note = note.replace('BladeRUNNER fixed with 4 x M6 x minimum 50mm masonry anchors. FyreFLEX sealant 10mm deep; retain all other original source conditions.', '')
    elif 'The 600mm pipe wrap and 450mm casing wrap are separate requirements.' in note:
        proc = _normal(' '.join(steps))
        if '600mmtwraponeachpipe' in proc and '450mmtwraparoundthesuperstopper' in proc:
            note = note.replace('The 600mm pipe wrap and 450mm casing wrap are separate requirements.', '')
    elif note == 'The drawing title specifies a single TWrap layer; its numeric length is referred to FCO1579.':
        if 'length specified by FCO1579' in steps[0]:
            steps[0] = steps[0].replace('and TWrap of the length', 'and one layer of TWrap of the length')
            return ''
    return re.sub(r'[ \t]{2,}', ' ', note).strip()
