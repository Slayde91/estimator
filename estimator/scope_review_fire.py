"""Build the approved Firefly and SNAP decisions from the reviewed workstation evidence."""

import re


_SIZE = 'Service Size / Configuration'
_INSTALL = 'Installation Details'
_HOST = 'Barrier Construction'
_REPORT = 'Report Number'
_ASSEMBLY_SCOPE = re.compile(
    r'Use an exact .+? configuration in FAS190234 RIR1\.14, .+?\. '
    r'Follow its opening, supporting-element FRL, batt mounting, linings, fixings and local protection\. '
    r'(Fire exposure is from below\.|Fire may be from either wall face\.) (.+)')
_SNAP_SIZE = re.compile(r'“[^”]+”\. (FSP\d+), page (\d+), specifies (\d+(?:\.\d+)? inch) nominal\.')


def _append(old, addition):
    return '\n\n'.join(filter(None, (old, addition))) if addition not in (old or '') else old


def _report(old, updated):
    return '\n'.join(updated.get(line,line) for line in old.splitlines())


def _assembly(row, result):
    fields = row['fields']
    match = _ASSEMBLY_SCOPE.fullmatch(row['scope'])
    if not match:
        raise ValueError('Unrecognized FIREFLYBatt assembly requirement')
    exposure, installation = match.groups()
    # The previous release added one assembly table under each of these fields.
    result['tables'] = {_HOST: [], _INSTALL: []}
    result['set'].update({
        'Fire exposure': _append(fields.get('Fire exposure',''),exposure),
        _INSTALL: _append(fields.get(_INSTALL,''), 'Use the fixing, lining, mounting and joint details for the '
                          'selected supporting assembly. ' + installation),
        _REPORT: _report(fields[_REPORT], {'FAS190234':'FAS190234 RIR1.14','FAS190235':'FAS190235 RIR1.29G'}),
    })


def _snap(row, result):
    fields = row['fields']
    issue = row['issues']
    if issue.startswith('SNAP’s selector gives the nominal pipe size'):
        match = _SNAP_SIZE.search(issue)
        if not match or match[3] not in fields[_SIZE]:
            raise ValueError('The assessed nominal size is missing')
        exclude = 'SNAP’s selector gives the nominal pipe size'
        report = _report(fields[_REPORT],{match[1]: f'{match[1]}, p. {match[2]}'})
    elif issue.startswith('SNAP’s product page describes 29 segments'):
        exclude = 'The 29-segment product description'
        report = _report(fields[_REPORT], {'FCO3520':'FCO3520 Rev D, Table 2\nUtility Collar Data Sheet V3, Table 4a'})
    else:
        raise ValueError('Unrecognized SNAP correction')
    lines = fields[_INSTALL].splitlines()
    if sum(exclude in line for line in lines) != 1:
        raise ValueError('The original source discrepancy has changed')
    steps = [re.sub(r'^\d+\.\s+', '', line) for line in lines if exclude not in line]
    corrected = '\n'.join(f'{n}. {step}' for n,step in enumerate(steps,1))
    if '29 segments' in issue and '27-segment strip' not in corrected:
        raise ValueError('The assessed UC90+ segment count must remain visible')
    result['set'].update({_INSTALL: corrected,_REPORT: report})


def decide(row, group):
    """Return the build-time publication decision for one assessed library entry."""
    fields = row['fields']
    remove = [label for label, key in (('Assessment Scope','scope'),('Source Issues','issues')) if row.get(key)]
    result = {'set':{},'tables':{},'remove':remove,'hold':False,'pending':False,'reason':''}
    if group == 'exact_assembly':
        _assembly(row, result)
    elif group in ('service_limits', 'fire_floor_alt'):
        if row['scope'].startswith('Wall installations'):
            if fields['ID'].startswith('V'):
                result['set'][_INSTALL] = _append(fields.get(_INSTALL,''), row['scope'] +
                                                   ' Follow FAS190235 RIR1.29G, Table 21, item 9, pp. 149–150.')
        else:
            result['set'][_SIZE] = _append(fields.get(_SIZE,''), row['scope'])
    elif group == 'snap_documented':
        _snap(row, result)
    elif group == 'incomplete_installation' and fields['ID']=='H151':
        references = fields[_SIZE].splitlines()
        if references[-1] != 'NB500 OD 508 WT 9.53' or '528 mm diameter opening' not in fields[_INSTALL]:
            raise ValueError('H151 maximum pipe or opening changed')
        held = [line.split()[0] for line in references[1:-1]]
        if held != ['NB200','NB250','NB300','NB350','NB400','NB450']:
            raise ValueError('H151 smaller size inventory changed')
        size = 'NB500 steel pipe, nominal outside diameter 508 mm, minimum wall thickness 9.53 mm.'
        updated = '1. For the NB500 steel pipe, use a nominal 528 mm diameter opening.' + '\n' + fields[_INSTALL].split('\n',1)[1]
        result.update(pending=True,held_options=held,
                      reason='The FAS190235 annular-gap clause for NB200–NB450 is incomplete. The NB500 option is documented.')
        result['set'].update({_SIZE:size, _INSTALL:updated,'Maximum Opening Size':'Nominal 528 mm diameter for NB500.',
                              _REPORT:_report(fields[_REPORT],{'FAS190235':'FAS190235 RIR1.29G, H151, p. 119'})})
        result['caption']={'title':row['title'].replace('Steel Pipe','NB500 steel pipe'),
                           'configuration':size, 'summary':size}
    elif group in ('mastic_grade','incomplete_installation'):
        reason = {
            'H115':'The fillet mastic grade is disputed in FAS190235, H115.',
            'V115':'The fillet mastic grade is disputed in FAS190235, V115.',
            'H127':'The annular-seal mastic grade is disputed in FAS190235, H127.',
            'H128(b)':'The M5 anchorage of the single underside collar requires confirmation.',
            'CF-12492':'FSP1906 gives 114 mm and 54 mm openings for the same 50 mm floor waste.',
        }[fields['ID']]
        result.update(remove=[],hold=True,pending=True,held_options=[fields['ID']],reason=reason)
    else:
        raise ValueError(f'Unrecognized Firefly/SNAP decision {group}')
    return result
