"""Present the selected Ryanfire service method and supporting-wall requirements."""
import re


_INSTALL = 'Installation Details'
_BARRIER = 'Barrier Construction'
_SEAL = 'Seal Depth / Fillet Size'
_SIZE = 'Service Size / Configuration'
_WRAP = 'Service Wrap'

_GENERATED_BOARD = ('Install the two-layer Ryanfire 502 Board aperture seal. Use the fixings, restraint and '
                    'overlap specified for the selected floor or wall construction.')
_GENERATED_SERVICE = ('Support the penetrating services independently. Use the local service sealant '
                      'and protection specified for this configuration.')
_ANACONDA = 'Servowrap300mm both sides,symmetrical'
_COLUMN_WRAP = '300mm both sides as originalT000426;layers/packing otherwise exactly the referenced tested detail'
_WALL_NOTES = re.compile(
    r'(?:Minimum64mm steel or70mm timber studs;independently established(?:60|120)min wall\. FAS200363\.|'
    r'Independently designed/rated wall; in the FAS200363 installation for this construction\.|'
    r'(?:Both pigtail fixing and100mm overlap conditions;C-track|Back-to-back C-track) joint treatment per§4\.4\.5(?:\.1)?\.|'
    r'Independently established60min CLT wall;CLT-specific fixing/installation +in the FAS200363 installation for this construction\.|'
    r'Independently established≥120min wall;end-cap/seal and concrete infill conditions perFAS200363§4\.4\.8/§11/AppendixA28\.|'
    r'Independently established≥180min wall;exact aperture restraint and installation +in the FAS200363 installation for this construction\.)\s+'
    r'(?:FyreFLEX;gap(?:10|12)mm;25SFR00035specimen[1-9](?:;requires full tested arrangement)?\.|'
    r'RyanfireHP-X full batt depth;50x50mm fillet to first wrap per originalT00204starrednote;gap12mm\. 25SFR00004specimen9\.|'
    r'Full tested arrangement25SFR00035specimen3\. do not infer symmetry from summary\.|'
    r'Full tested arrangement25SFR00035specimen10\. tie counts are installation variants,not FRL derivations\.|'
    r'RyanfireHP-X;annular gap10–15mm;24SFR00068specimen3\. Printed20mm pigtail interval onTCard conflicts with '
    r'corresponding primary base fixing and must be replaced by exact applicable base installation,not extrapolated\.)')
_JOINT = ('Where horizontal KOROK panels meet back-to-back, cover the C-track joint on one face with '
          'KOROK metal flashing or a 120 × 13 mm fire-rated plasterboard strip. '
          'Alternatively, install the panels vertically to eliminate the joint.')
_STUDS = 'Use steel studs at least 64 mm deep or timber studs at least 70 mm deep.'
_PANEL_BOARDS = ('Friction-fit two layers of Ryanfire 502 Board with the first layer flush with the unexposed face. '
                 'Apply a serpentine bead of Ryanfire Mastic between layers. Fix the exposed layer with '
                 'steel pigtail screws at 200 mm centres, approximately 100 mm from the aperture edge.')

# The compound keys qualify both construction and board mounting. Other mounting
# options for the same wall require their own assessed fixing and overlap details.
_WALL_MOUNTS = {
    'Fire-rated plasterboard wall,13mm each face,minimum90mm overall;Two-layer surface mount,both faces,100mm overlap':
        (_STUDS + ' The wall must be independently rated for at least 60 minutes.',
         'Surface-mount one 50 mm Ryanfire 502 Board on each wall face with a 100 mm overlap. '
         'Use minimum 6g × 75 mm plasterboard screws with washers at maximum 165 mm centres.'),
    'Fire-rated plasterboard wall,2x13mm each face,minimum116mm overall;Two-layer surface mount,both faces,100mm overlap':
        (_STUDS + ' The wall must be independently rated for at least 120 minutes.',
         'Surface-mount one 50 mm Ryanfire 502 Board on each wall face with a 100 mm overlap. '
         'Use minimum 6g × 75 mm plasterboard screws with washers at maximum 165 mm centres.'),
    'Concrete/masonry wall,minimum116mm overall;Two-layer surface mount,both faces,100mm overlap':
        ('Use an independently designed and rated wall.',
         'Surface-mount one 50 mm Ryanfire 502 Board on each wall face with a 100 mm overlap. '
         'Use minimum M6 × 75 mm masonry anchors with washers at maximum 165 mm centres.'),
    '51mm KOROK wall;Two-layer surface mount,both faces,100mm overlap':
        (_JOINT, 'Surface-mount one 50 mm Ryanfire 502 Board on each wall face with a 100 mm overlap. '
         'Use minimum 6g × 75 mm self-drilling screws with washers at maximum 165 mm centres.'),
    '78mm KOROK wall;Two-layer surface mount,both faces,100mm overlap':
        (_JOINT, 'Surface-mount one 50 mm Ryanfire 502 Board on each wall face with a 100 mm overlap. '
         'Use minimum 6g × 75 mm self-drilling screws with washers at maximum 165 mm centres, '
         '50 mm from the board edge. Stagger board joints by at least 200 mm between faces.'),
    'CLT wall minimum130mm;Two-layer friction fit,both faces':
        ('The wall must be independently rated for at least 60 minutes.',
         'Friction-fit two layers of Ryanfire 502 Board, one on each face of the CLT wall.'),
    '150mm Kingspan K-Roc Firemaster Ultima wall;Two-layer friction fit,finished flush with unexposed face':
        ('The wall must be independently rated for at least 180 minutes.',
         'Bed and seal the steel angles around the aperture with Ryanfire Mastic. '
         'Fix the angles to the panels at approximately 300 mm centres. ' + _PANEL_BOARDS),
    '156mm AFS RediWall RW156C wall;Two-layer friction fit,finished flush with unexposed face':
        ('The wall must be independently rated for at least 120 minutes.',
         'Form the aperture with mechanically fixed Slide-on End Caps. Bed and seal them with Ryanfire Mastic '
         'before pouring the concrete infill. ' + _PANEL_BOARDS),
}

# Service-specific directions from T00196, T00203 and T00204. Preserve the
# face-specific lengths from the assessment where a drawing summarises lengths.
_WRAPS = {
    _ANACONDA:
        'Wrap the conduit bundle with 300 mm of ServoWrap on each side of the batts. On each side, '
        'secure the wrap with stainless-steel cable ties 50 mm from each end and one midway.',
    'Servowrap300mm both sides':
        'Fit 300 mm of ServoWrap on each side of the batts. Secure with two stainless-steel cable ties per side.',
    'Servowrap600mm both sides':
        'Fit 600 mm of ServoWrap on each side of the batts. Secure with four stainless-steel cable ties per side.',
    'Servowrap300mm exposed/450mm unexposed,asymmetrical':
        'Fit ServoWrap 300 mm along the pipe on the exposed side and 450 mm on the unexposed side. '
        'Secure the wrap with stainless-steel cable ties.',
    'Two Servowrap layers;300mm exposed/600mm unexposed,asymmetrical':
        'Fit two layers of ServoWrap in the assessed arrangement, extending 300 mm on the exposed side and '
        '600 mm on the unexposed side. Secure each wrap length with two stainless-steel cable ties.',
    'Two Servowrap layers;300mm exposed/900mm unexposed,asymmetrical':
        'Fit two layers of ServoWrap in the assessed arrangement, extending 300 mm on the exposed side and '
        '900 mm on the unexposed side. Use four stainless-steel cable ties on the 900 mm length and two on the 300 mm length.',
    'Three Servowrap layers;300mm exposed/1200mm unexposed,asymmetrical;middle layer450mm per appendixTable235':
        'Fit three layers of ServoWrap in the assessed arrangement, extending 300 mm on the exposed side and '
        '1200 mm on the unexposed side, with a 450 mm middle layer. Use five stainless-steel cable ties on the '
        '1200 mm length, one on the 450 mm length and two on the 300 mm length.',
    'Two Servowrap layers;300mm exposed/500mm unexposed,asymmetrical':
        'Fit two layers of ServoWrap in the assessed arrangement, extending 300 mm on the exposed side and '
        '500 mm on the unexposed side. Secure each wrap length with two stainless-steel cable ties.',
    'Servowrap600mm per source specimen3':
        'Fit the 600 mm ServoWrap protection around the pipe and secure it with four stainless-steel cable ties '
        'per side. Confirm the length on each face against the tested 600 mm arrangement before fitting.',
    'Servowrap600mm+300mm per tested specimen10':
        'Fit the 600 mm and 300 mm lengths of ServoWrap in the tested arrangement. '
        'Secure each wrap length with two stainless-steel cable ties per side.',
}

_FLOOR_GAPS = {
    '40mm;nominal wall2.3mm': '3–7', '50mm;nominal wall2mm': '6–8', '65mm;nominal wall3mm': '5–6',
    '80mm;nominal wall3mm': '5–7', '100mm;nominal wall3mm': '5–6',
}
_FLOOR_MOUNTS = {
    'Concrete floor minimum120mm;two-layer surface mount top side;100mm overlap':
        'Surface-mount both board layers on top of the floor with a 100 mm overlap. Secure with concrete anchors and washers.',
    'Concrete floor minimum120mm;two-layer surface mount bottom side;100mm overlap':
        'Surface-mount both board layers beneath the floor with a 100 mm overlap. Secure with concrete anchors and washers.',
    'Concrete floor minimum150mm;two-layer friction fit,both faces':
        'Friction-fit two layers of Ryanfire 502 Board in the concrete floor opening.',
    'CLT floor minimum130mm;two-layer surface mount bottom side;100mm overlap':
        'Surface-mount both board layers beneath the CLT floor with a 100 mm overlap. '
        'Use timber screw fixings and stagger the board joints by at least 100 mm.',
    'CLT floor minimum130mm;two-layer friction fit,both faces':
        'Friction-fit two layers of Ryanfire 502 Board in the CLT floor opening.',
}
_COLUMN_NOTES = (
    'The explicit universal-column row cites26SFR00013specimensC/D and requires web cavity packed withServowrap.',
    'Do not treat different flange/web dimensions from the neighbouringPF20102I-column row as an unrestricted size range.')
_FLOOR_NOTES = {
    'Use the concrete anchors and washers specified for this floor in FAS200363.',
    'Use the full FAS200363 friction-fit installation.',
    'Use independently rated 60 minute CLT and the full FAS200363 timber friction-fit installation.',
    'Follow the full timber friction-fit installation in FAS200363. The CLT must have an independent 60 min rating.',
    'Use FAS200363 timber screw fixings.',
    'Do not use concrete anchors;staggered board joints≥100mm.',
    'Retain all tested local service details.',
}


def _clean_seal(value, size, wrap):
    value = (value.replace(' (T00196, instruction 4)', '')
             .replace(' (FAS210123 R2, Table 93, p. 155)', '')
             .replace(' Neither source specifies an additional numerical seal depth or fillet size.', '')
             .replace(' Follow instructions 4 and 6 in T00203/T00204.', '')
             .replace(' (T00204, starred note for specimen 5)', '')
             .replace(' (T00204, instruction 6)', '')
             .replace(' (T00169, detail G, instruction 3)', ''))
    if 'the selected row of FAS210123 Table 105' in value:
        gap = _FLOOR_GAPS.get(size) if wrap == 'No wrap;one Unicorn collar layer' else None
        replacement = f'Allow a nominal annular gap of {gap} mm.' if gap else 'Use the tested annular gap for the pipe size.'
        value = value.replace('Use the annular gap in the selected row of FAS210123 Table 105.', replacement)
    if size == 'DN100;wall2mm' and wrap == 'Servowrap600mm per source specimen3':
        # This is copper service 3 in T00203; its external fillet is the explicit exception.
        value = value.replace('a 25 × 25 mm fillet around the Servowrap-to-batt interface',
                              'a 50 × 50 mm external fillet around the Servowrap-to-batt interface')
    return value


_FRAMED = re.compile(
    r'Use an overall wall thickness of at least (\d+) mm, steel studs at least 64 mm deep or timber studs '
    r'at least 70 mm deep, and (one|two) (\d+) mm fire-rated plasterboard (layers?) on each side\.')
_RIGID = ('Use a concrete or masonry wall at least 116 mm thick and rated for the selected system. '
          'Concrete must comply with AS/NZS 3600:2018 and masonry with AS 3700:2018 as specified by FAS200363 R2.4 §4.4.3.')
_RIGID_REQUIREMENT = ('Use a wall rated for the selected system. Concrete must comply with AS/NZS 3600:2018 '
                      'and masonry with AS 3700:2018.')


def _merge_requirement(barrier, requirement):
    return barrier if requirement in barrier else barrier.rstrip('. ') + '. ' + requirement


def _separate_barrier(steps, barrier):
    # An editor may have already revised either field. Only move a whole step
    # if its dimensions and construction still match the selected barrier.
    first = steps[0]
    match = _FRAMED.fullmatch(first)
    if match:
        thickness, count, board, layers = match.groups()
        if barrier == f'Framed wall with {count} {board} mm fire-rated plasterboard {layers} per face, minimum {thickness} mm overall':
            return steps[1:], _merge_requirement(barrier, _STUDS)
    if first == _RIGID and barrier == 'Concrete or masonry wall, minimum 116 mm':
        return steps[1:], _merge_requirement(barrier, _RIGID_REQUIREMENT)
    return steps, barrier


def _floor_service(steps, fields):
    barrier = fields[_BARRIER]
    mount = _FLOOR_MOUNTS.get(barrier)
    if not mount or len(steps) < 5 or steps[1] != _GENERATED_BOARD or steps[3] != _GENERATED_SERVICE:
        return steps, barrier
    wrap = fields.get(_WRAP)
    size = fields.get(_SIZE)
    if wrap == _COLUMN_WRAP and size == '200UC52 universal column explicitly listed inFAS210123Table111':
        if tuple(steps[4:6]) != _COLUMN_NOTES:
            return steps, barrier
        service = ['Support the 200UC52 column independently. Cut the boards for a tight fit around the column, '
                   'leaving a gap no greater than 1 mm. Seal the board-to-steel joint with Ryanfire Mastic.',
                   'Wrap the column with ServoWrap, extending 300 mm from the board on each side of the floor. '
                   'Pack the web recesses with ServoWrap for the full depth of the wrap.',
                   'Secure each wrap with stainless-steel cable ties 50 mm from each end and one midway.',
                   'Apply a 30 × 30 mm Ryanfire Mastic fillet where the wrap meets each board face.']
        remaining = steps[6:]
    elif wrap == 'No wrap;one Unicorn collar layer' and size in _FLOOR_GAPS:
        service = [f'Support the pipe independently. Cut the boards to leave a nominal {_FLOOR_GAPS[size]} mm '
                   'annular gap around the pipe.',
                   'Fit PE backing rod at least 10 mm from the underside of the batts. Fill the gap to '
                   'a depth of 10 mm from the underside with Ryanfire HP-X.',
                   'Cut one layer of Trafalgar Unicorn collar to fit around the pipe. Fix it below the batts '
                   'with Unicorn tabs and bolts. Fit penny washers under the bolt heads on top to prevent pull-through.']
        remaining = steps[4:]
    else:
        return steps, barrier
    steps = [steps[0], mount, steps[2], *service, *(s for s in remaining if s not in _FLOOR_NOTES)]
    if barrier.startswith('CLT floor'):
        barrier = _merge_requirement(barrier, 'The CLT floor must be independently rated for at least 60 minutes.')
    return steps, barrier


def _wall_service(steps, fields):
    barrier = fields[_BARRIER]
    wrap = fields.get(_WRAP, '')
    if (barrier not in _WALL_MOUNTS or wrap not in _WRAPS or len(steps) < 5 or
            steps[1] != _GENERATED_BOARD or steps[3] != _GENERATED_SERVICE):
        return steps, barrier
    end = 'The lower service/base/separating-element FRL governs.'
    summary, marker, suffix = steps[4].partition(end)
    opening = ' Aperture maximum:' + fields.get('Maximum Opening Size', '') + '.'
    if not marker or not summary.rstrip().endswith(opening) or not _WALL_NOTES.fullmatch(summary.rstrip()[:-len(opening)]):
        return steps, barrier
    requirement, mount = _WALL_MOUNTS[barrier]
    steps[1] = mount
    steps[3] = 'Support the penetrating services independently.'
    final_seal = ''
    seal = _clean_seal(fields.get(_SEAL, ''), fields.get(_SIZE), wrap)
    if wrap == _ANACONDA:
        steps[3] += ' Leave a 10–15 mm annular gap around the conduit bundle and seal it with Ryanfire HP-X.'
    elif seal.startswith('Apply Trafalgar FyreFLEX to the full depth of the Ryan 502 Batts. Form a 15 × 15 mm fillet'):
        steps[3] += ' Fill the annular gap with FyreFLEX through the full batt depth and form a 15 × 15 mm fillet onto the bare pipe.'
        fillet = re.search(r'a (25 × 25|50 × 50) mm (?:external )?fillet around the Servowrap-to-batt interface', seal)
        if fillet:
            final_seal = f'Form a {fillet[1]} mm FyreFLEX fillet around the wrap where it meets the batts.'
    elif seal.startswith('Apply Ryanfire HP-X through the full batt depth. Form a 50 × 50 mm HP-X fillet'):
        steps[3] += ' Fill the 12 mm annular gap with Ryanfire HP-X through the full batt depth.'
        final_seal = ('Seal the first wrap layer with a 50 × 50 mm Ryanfire HP-X fillet. '
                      'Seal the outer wrap to the batts with a separate 25 × 25 mm FyreFLEX fillet.')
    else:
        steps[3] += ' Apply the pipe seal specified under Seal Depth / Fillet Size.'
    steps[4] = _WRAPS[wrap]
    if suffix.strip() == 'The two sealants apply at different source-stated interfaces;they are not interchangeable.' and final_seal:
        if steps[5:6] == ['Use NB300 pipe with a 12 mm wall, HP-X and asymmetric 300/500 mm ServoWrap.']:
            del steps[5]
    elif suffix.strip():
        steps.insert(5, suffix.strip())
    if final_seal:
        steps.insert(5, final_seal)
    return steps, _merge_requirement(barrier, requirement)


def present_ryanfire_fields(fields):
    """Return copies of affected fields, keeping raw supplier and editor evidence intact."""
    values = {f['label']: f.get('value', '') for f in fields}
    source = values.get(_INSTALL, '')
    updates = {}
    seal = values.get(_SEAL, '')
    if 'T00' in seal or 'FAS210123' in seal:
        cleaned = _clean_seal(seal, values.get(_SIZE), values.get(_WRAP))
        if cleaned != seal:
            updates[_SEAL] = cleaned
    if _BARRIER in values and ('Use an overall wall thickness' in source or _RIGID in source or _GENERATED_BOARD in source):
        lines = source.splitlines()
        if len(lines) > 1 and all(line.startswith(f'{i}. ') for i, line in enumerate(lines, 1)):
            steps = [line.partition('. ')[2] for line in lines]
            barrier = values[_BARRIER]
            if _GENERATED_BOARD in source and barrier in _FLOOR_MOUNTS:
                steps, barrier = _floor_service(steps, values)
            elif _GENERATED_BOARD in source:
                steps, barrier = _wall_service(steps, values)
            else:
                steps, barrier = _separate_barrier(steps, barrier)
            result = '\n'.join(f'{i}. {step}' for i, step in enumerate(steps, 1))
            if result != source:
                updates[_INSTALL] = result
            if barrier != values[_BARRIER]:
                updates[_BARRIER] = barrier
            if result != source and _GENERATED_BOARD in source:
                wrap = values.get(_WRAP, '')
                if wrap == _COLUMN_WRAP:
                    updates[_WRAP] = 'ServoWrap 300 mm on both sides. Pack the web recesses for the full depth of the wrap.'
                    updates[_SIZE] = '200UC52 universal column'
                elif wrap.endswith(';middle layer450mm per appendixTable235'):
                    updates[_WRAP] = 'Three layers of ServoWrap, 300 mm exposed and 1200 mm unexposed, with a 450 mm middle layer.'
                elif wrap == 'Servowrap600mm per source specimen3':
                    updates[_WRAP] = '600 mm ServoWrap in the tested arrangement.'
                elif wrap == 'Servowrap600mm+300mm per tested specimen10':
                    updates[_WRAP] = '600 mm and 300 mm ServoWrap in the tested arrangement.'
                if values.get(_SIZE) == 'DN50;wall1.6mm;additional assessed30–40mm row perTable62':
                    updates[_SIZE] = 'DN50 with a 1.6 mm wall. The assessment also covers 30–40 mm pipe with a 1.6 mm wall.'
    if not updates:
        return fields
    return [{**f, 'value': updates[f['label']]} if f['label'] in updates else f for f in fields]
