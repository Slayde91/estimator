"""Build reviewed field decisions for the Trafalgar assessment-scope records."""

import re


_REPORTS = {
    'FAS210123 R2.0': 'FyreBATT-50-Assessment-Report',
    'FAS200363 R2.4': 'FyreBATT-50-Substrate-Bulkheads',
    'FAS210023 R1.9': 'FyreBATT-Test-Report',
    'FC10266-01-5': 'Superstopper-orange-box-Range-Test-Report',
    'FCO 2586 Revision I': 'FyreBOARD-Maxilite-Bulkheads-Penetrations-Test-Report',
}
_FAS210123 = 'FAS210123 R2.0'
_BASE = 'FAS200363 R2.4'
_HOLD = {
    'ts_timber': 'The 22SFR00006 specimen B opening dimensions conflict. A corrected opening and adjoining construction are required for this selected wall.',
    'ts_paircoil': 'The cited specimens use different cable counts or wrapping. Obtain the issued detail for the selected wall and unwrapped three-cable paircoil bundle.',
    'ts_conduit': 'Obtain the applicable 22SFR00037 or T00213 detail confirming the conduit loading, strap and seal in this single-layer plasterboard wall.',
    'ts_tray': 'The selected combined or mixed loading in SuperSTOPPER Circular requires its assessed loading diagram for AFS RW156C.',
    'ts_wrap': 'The report establishes the TPD56 wrap length, but the specific supporting wall and batt construction for the selected configuration still require confirmation.',
    'ts_brass': 'The brass-pipe report comparison uses a different floor opening and rating. Obtain the selected large-opening, topside-wrap detail.',
    'ts_hebel': 'The cited blank-seal detail omits the Hebel thickness. Obtain the assessed opening and fixing detail for 75 mm Hebel.',
}


def _resolved():
    return dict(set={}, tables={}, remove=['Assessment Scope'], hold=False, pending=False, reason='')


def _sentences(value):
    return re.split(r'(?<=\.)\s+', value.strip())


def _steps(original, extra):
    if not extra:
        return original
    previous = [int(n) for n in re.findall(r'^\s*(\d+)\.\s+', original, re.M)]
    start = max(previous, default=0) + 1
    return '\n'.join([original, *(f'{n}. {s}' for n, s in enumerate(extra, start))])


def _reports(result, values):
    labels = list(dict.fromkeys(values))
    result['set']['Report Number'] = '\n'.join(labels)
    result.setdefault('facets', {})['report'] = labels
    result['report_links'] = [
        {'label': label, 'url': 'https://tfire.com.au/documents/' + _REPORTS[label]}
        for label in labels if label in _REPORTS
    ]


def compound_rating(row):
    """Preserve limits for the assessed service, aperture seal and selected host wall."""
    fields = row['fields']
    scope = row['scope']
    if not scope.startswith(('FAS210123 R2.0 Table 97', 'Service protection and rating: FAS210123R2.0')):
        raise ValueError(f'Unexpected combined rating wording on {row["id"]}')
    result = _resolved()
    changes = result['set']
    service_reference = _FAS210123 + (', Table 97' if scope.startswith('FAS210123 R2.0 Table 97') else '')
    changes['FRL'] = (fields['FRL'] + '\nUse the lowest applicable FRL of the service, aperture seal and separating wall. '
                      f'The service protection is assessed in {service_reference} and the wall and aperture seal in {_BASE}.')
    reports = [label for label in re.split(r'[;\n]\s*', fields['Report Number'])
               if label and label.replace(' ', '') != 'FAS210123']
    _reports(result, [_FAS210123, _BASE, *reports])
    instructions = []
    for sentence in _sentences(scope):
        if sentence.startswith(('An accredited testing laboratory', 'The framed wall requires an accredited')):
            changes['Barrier Construction'] = fields['Barrier Construction'] + '\n' + sentence
        elif sentence.startswith('The original T'):
            drawing = re.fullmatch(r'The original (T\d+) drawing is included for reference\.', sentence)
            if not drawing:
                raise ValueError(sentence)
            instructions.append(f'Drawing {drawing[1]} is a reference drawing. Follow the listed wall, opening and service protection details.')
        elif sentence.startswith('The selected base seal is friction fitted'):
            instructions.append('Friction-fit the base seal flush with the unexposed face. The generic pattress fixing rows do not apply to this seal.')
        elif sentence.startswith(('For a continuous seal', 'Friction-fit', 'Two friction-fit boards',
                                  'Continuous seal up to 1000 mm high using')):
            instructions.append(sentence)
        elif sentence.startswith('Maximum 900 mm × 900 mm with the specified tested 50 mm overlap assembly'):
            instructions.append('Use the tested 50 mm overlap assembly for this opening.')
        elif sentence.startswith('Apply the same service protection'):
            instructions.append(sentence)
        elif not sentence.startswith((
            'FAS210123 R2.0 Table 97', 'Service protection and rating:', 'The final FRL is limited',
            'Use the lowest FRL', 'Follow the assessed wall', 'Follow the report conditions',
            # These dimensions and wall types already appear in the selected fields.
            '156 mm AFS RediWall', '51 mm KOROK', '78 mm KOROK', '78 mm Speedpanel', 'CLT at least',
            'Concrete or masonry wall', 'Framed wall at least', 'Maximum 1000 mm high.', 'Maximum 1100 mm high.',
            'Maximum 587 mm high × 990 mm wide.', 'Maximum 900 mm × 900 mm for this system.',
            'Continuous seal up to 1100 mm high.',
        )):
            raise ValueError(f'Unreviewed condition on {row["id"]}: {sentence}')
    if instructions:
        changes['Installation Details'] = _steps(fields['Installation Details'], instructions)
    return result


def _purlin(row):
    result = compound_rating(row)
    changes = result['set']
    fields = row['fields']
    if (fields['Service Wrap'] != 'Wrap Free' or 'No Servowrap is used.' not in fields['Installation Details']
            or not fields['Service Size / Configuration'].startswith('C purlin ')):
        raise ValueError(f'Unexpected C-purlin selection on {row["id"]}')
    changes['System Products'] = 'FyreBATT 50 (Ryanfire 502 Board), Ryanfire Mastic, Ryanfire Brush Grade Mastic'
    changes['Seal Depth / Fillet Size'] = '20 × 20 mm Ryanfire Mastic fillet at the purlin-to-board interfaces on both sides.'
    references = ['25SFR00022', '25SFR00023', '25SFR00024']
    _reports(result, [_FAS210123, _BASE, *references])
    changes['Installation Details'] = _steps(changes['Installation Details'], [
        'Use the C-purlin row in FAS210123 R2.0, Table 97, page 162.'
    ])
    result['caption'] = {'summary': changes['System Products']}
    return result


def _casing(row):
    fields = row['fields']
    start, independent, _host_summary, casing, measure, residual, *long_span = _sentences(row['scope'])
    wall = fields['Barrier Construction']
    if start == 'Use a concrete or solid masonry wall at least 120 mm thick.':
        material = {'Masonry': 'Solid masonry', 'Concrete': 'Concrete'}[wall]
        start = f'{material} wall at least 120 mm thick.'
    else:
        start = start.removeprefix('Use a ')
        start = start[0].upper() + start[1:]
    result = _resolved()
    additions = [casing]
    opening = [fields['Maximum Opening Size'], measure, residual]
    for sentence in long_span:
        if sentence.startswith('For a two-sheet seal'):
            additions.append(sentence)
        else:
            opening.append(sentence)
    result['set'] = {'Barrier Construction': f'{start} {independent}',
                     'Maximum Opening Size': ' '.join(opening),
                     'Installation Details': _steps(fields['Installation Details'], additions)}
    return result


def _service(row):
    result = _resolved()
    if row['scope'].startswith('AFS Rediwall'):
        wall, service = row['scope'].split('. ', 1)
        result['set'] = {'Barrier Construction': wall + '.', 'Service Size / Configuration': service}
    else:
        result['set'] = {
            'Barrier Construction': 'Laminated two-layer 20 mm A1 COREX wall rated -/90/90. The wall and soffit must be suitable for the sized opening.',
            'Maximum Opening Size': 'Maximum Slab-Mount casing width 1250 mm. Size the lined opening for the casing and its movement clearance.',
            'Service Size / Configuration': 'NBN fibre-optic cable, fully wrapped option.',
        }
    return result


def _narrow(row, group):
    fields = row['fields']
    result = _resolved()
    result['pending'] = True
    if group == 'ts_steel':
        service = 'Pipes - Copper'
        lines = fields['Installation Details'].splitlines()
        if len(lines) != 4:
            raise ValueError(row['id'])
        lines[0] = '1. Use the assessed Circular casing arrangement in AFS RW156C for bare copper pipe up to NB50.'
        lines[1] = lines[1].replace('Once the service detail is confirmed for AFS RW156C, centre', 'Centre')
        lines[3] = '4. Fit TWrap at least 300 mm out from each wall face.'
        result['set'] = {'Service': service, 'Service Size / Configuration': 'Bare copper pipe up to NB50.',
                         'Installation Details': '\n'.join(lines) + '\n' + row['scope'].removeprefix('Source: ')}
        result['facets'] = {'services': ['Copper Pipes']}
        result['caption'] = {'title': f'Trafalgar — {service} — -/120/120 — Vertical',
                             'subtitle': f'Fire Collars · {service} · -/120/120'}
        result['held_options'] = ['Bare stainless-steel pipe in AFS RW156C pending the assessed casing and wrap detail.']
    elif group == 'ts_nb40':
        result['set'] = {'Service Size / Configuration': 'Medium-grade NB40 steel pipe.'}
        result['held_options'] = ['Wrap-free steel pipe sizes below NB40 pending an assessed size range.']
    else:
        first = '1. Use the TBD5 concrete/masonry floor assembly. Its combined rating with this service is at most -/180/120.'
        steps = [first, *fields['Installation Details'].splitlines()[1:]]
        result['set'] = {'Barrier Construction': 'TBD5 concrete/masonry floor slab as assessed in FAS210023 R1.9, Table 2.',
                         'FRL': '-/180/120', 'Installation Details': '\n'.join(steps)}
        _reports(result, ['FAS210023 R1.9'])
        result['facets'].update(frl=['-/180/120'], substrate=['Concrete/masonry floor'])
        result['caption'] = {'title': row['title'].replace('-/240/120', '-/180/120'),
                             'subtitle': f'Service Penetrations · {fields["Service"]} · -/180/120'}
        result['held_options'] = ['Steel deck floor without a matching assessment.',
                                  'Service rating -/240/120 on a floor assembly without matching integrity evidence.']
    result['reason'] = ' '.join(result['held_options'])
    return result


def decide(row, group):
    """Make an entry-specific decision from the reviewed public snapshot."""
    if not row['scope'] or row['issues'] or 'Trafalgar' not in row['manufacturer']:
        raise ValueError(f'Unexpected record {row["id"]} for {group}')
    if group == 'ts_rating':
        return compound_rating(row)
    if group == 'ts_purlin_product':
        return _purlin(row)
    if group == 'ts_casing':
        return _casing(row)
    if group == 'ts_service':
        return _service(row)
    if group in ('ts_floor', 'ts_nb40', 'ts_steel'):
        return _narrow(row, group)
    if group not in _HOLD:
        raise ValueError(f'Unreviewed decision {group}')
    result = dict(set={}, tables={}, remove=[], hold=True, pending=True, reason=_HOLD[group])
    if group == 'ts_wrap':
        result['set'] = {
            'Service Wrap': 'On each side, one 25 mm TWrap layer extending 1000 mm and two 25 mm layers extending 300 mm, with 50 mm overlap.',
            'Installation Details': row['fields']['Installation Details'].replace(
                ' Reconcile the selector’s 1100 mm first wrap with the 1000 mm layer in FAS210023 R1.9.', ''),
        }
        _reports(result, ['FAS210023 R1.9', 'FSV2163 Rev C'])
    return result
