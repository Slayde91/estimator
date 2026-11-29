"""Build publication decisions for the reviewed Trafalgar source discrepancies."""
import json
from pathlib import Path
import re
from .scope_review_traf_scope import compound_rating

_NOTE_NUMBERS = {
    note: int(number) for number, note in
    json.loads(Path(__file__).with_name('scope_review_traf_issue_texts.json').read_text(encoding='utf-8')).items()
}
_SIZE = 'Service Size / Configuration'
_INSTALL = 'Installation Details'
_BARRIER = 'Barrier Construction'
_WRAP = 'Service Wrap'
_RATING = 'FRL'


def _tables(row, label):
    fields = row['projected_fields']
    for f in fields:
        if f['label'] == label:
            return ([f['table']] if f.get('table') else []) + f.get('tables', [])
    return []


def _append(current, text):
    return '\n\n'.join(part for part in (current, text) if part)


def _restrict_shared_fixings(row, decision):
    wall = row['fields'][_BARRIER].lower()
    if 'speedpanel' in wall:
        return
    changed = False
    revised = []
    for table in _tables(row, _BARRIER):
        records = []
        for cells in table['rows']:
            first = cells[0]
            if 'speedpanel' in first.lower():
                if 'korok' in first.lower() and 'korok' in wall:
                    first = re.sub(r'(?i)korok\s*/\s*speedpanel|speedpanel\s*/\s*korok|speedpanel\s*&\s*korok', 'KOROK', first)
                    records.append([first, *cells[1:]])
                changed = True
            else:
                records.append(cells)
        if records:
            revised.append(dict(columns=table['columns'], rows=records))
    if changed:
        decision['tables'][_BARRIER] = revised


def _captions(row, decision):
    change = decision['set']
    fields = {**row['fields'], **change}
    if not ({'Service',_SIZE,_WRAP,_RATING} & change.keys() or 'facets' in decision):
        return
    service, size = fields['Service'], fields.get(_SIZE,'')
    service_title = service.splitlines()[0]
    barrier = fields[_BARRIER].splitlines()[0]
    rating = fields[_RATING].splitlines()[0].split(' — ')[0]
    if len(rating)>75 or not re.search(r'\d',rating):
        rating = ''
    detail = ' · '.join(dict.fromkeys(p for p in (service_title, size.splitlines()[0] if size else '',
                         barrier, rating, fields.get('Orientation','')) if p))
    decision['caption'] = {'title': 'Trafalgar: '+row['display_id']+' — '+detail,
                           'subtitle': detail, 'summary': detail}


def decide(row, group):
    fields = row['fields']
    wall = fields[_BARRIER].lower()
    size = fields.get(_SIZE,'')
    notes = [t.strip() for t in row['issues'].splitlines() if t.strip() and not t.startswith('See Barrier Construction table')]
    atoms = {_NOTE_NUMBERS[n] for n in notes}
    assert notes and len(atoms)==len(notes)
    d = compound_rating(row) if row['scope'] else {'set':{},'tables':{},'remove':[],'hold':False,'pending':False,'reason':''}
    changed = d['set']
    # The selected wall's existing explicit assessment hold takes precedence even
    # when its Source Issues text was inherited from a different option.
    status = fields.get('Assessment Status','')
    if status.startswith('Assessment pending') or fields[_RATING].strip().lower()=='not specified':
        d.update(hold=True,pending=True,reason=status or 'No verified rating is specified for this selected system.')
        return d

    for n in (28,84,85):
        if n in atoms:
            _restrict_shared_fixings(row,d)

    complete = group in ('ti_other_option','ti_supported_row','ti_primary_history')
    reason = 'The reviewed note concerns another option or source history. The selected system retains its own assessed fields.'
    if group=='ti_supported_row':
        reason = 'The matching service row and listed construction give the retained wall and row-specific rating.'

    # The clipped diagram and the selector alone do not resolve report identification.
    # Retain its note in the review queue until the complete evidence is matched.
    if not complete:
        complete = _resolve_selected(row, d, atoms, group)
        reason = d.get('reason') or 'The selected configuration is restricted to the source-supported row.'
    if complete and 29 in atoms and 'appendix d2' not in size.lower():
        # The starred D2 footnote and the unverified no-patch variant belong
        # to other configurations. Preserve the selected wall/patch and wrap.
        changed[_WRAP] = fields[_WRAP].split('\n\n')[0]
        install = fields[_INSTALL]
        changed[_INSTALL] = re.sub(r'\n\nFor the starred D1 configuration,.*', '', install, flags=re.S)
    if complete and 'table 2: related source ratings only; applicability to this entry is not established' in fields[_RATING]:
        tables = _tables(row, _SIZE)
        assert len(tables)==2
        d['tables'][_SIZE] = [tables[0]]
        changed[_RATING] = fields[_RATING].split('Service Size / Configuration table 2:')[0].strip()
    if complete:
        if not d['pending']:
            d['remove'].append('Source Issues')
        d['reason'] = reason
        _captions(row,d)
    else:
        d.update(hold=True,pending=True,reason=d.get('reason') or '\n'.join(notes))
    return d


def _primary_table_eleven(row, d):
    fields = row['fields']
    size = fields.get(_SIZE,'')
    wall = fields[_BARRIER]
    if fields['Report Number']!='FC10266-01-5':
        return False
    if wall=='Shaftliner (CH Stud 25mm + 2x16mm)':
        barrier = wall+' with independently established FRL -/120/120. FC10266-01-5, Table 11.'
    elif wall=='2 x 25mm Corex wall' and '60mm Maxilite patch' in fields[_INSTALL]:
        barrier = 'Two 25 mm A1 COREX layers with 60 mm local Maxilite thickening on one wall face, independently rated -/120/120. FC10266-01-5, Table 11 and Figure 75.'
    else:
        return False
    cable_limits='Use loose TWrap with foil removed around the cables and tray for 300 mm from the SuperSTOPPER. '
    ordinary={'Steel up to NB50':'Steel Pipes', 'Copper up to NB50':'Copper Pipes',
              'cPVC sprinkler pipes up to NB50':'CPVC pipe', '12 x TPS Cables':'TPS & Fire Alarm Cables'}
    service=size.splitlines()[0]
    updated=d['set']
    if service.startswith('Appendix D2 Cables'):
        public='Appendix D2 Group B communications cables'
        wrap=cable_limits+'Apply TWrap around casing and services at least 400 mm from each wall face.'
        facets=['D2 Comms Cables']
    elif service.startswith('Appendix D1 Power Cables'):
        public='Appendix D1 Group A power cables'
        wrap=cable_limits+'Apply TWrap around casing and services at least 600 mm from each wall face.'
        facets=['D1 Power Cables']
    elif service=='Appendix D Power and Comms':
        public='Appendix D1 Group A power or Appendix D2 Group B communications cables on tray'
        wrap=cable_limits+'For Group A apply TWrap around casing and services at least 600 mm from each wall face. For Group B use at least 400 mm from each wall face.'
        updated[_SIZE]='Select Group A power or Group B communications separately. Maximum 1000 mm tray width. Install as tested and seal gaps with FyrePEX or FyreFLEX (section 3.17).'
        facets=['Cable Trays','D1 Power Cables','D2 Comms Cables']
    elif service in ordinary or service.startswith(('NBN Fibre Optic Cable','Paircoil pipes (up to 9.5 mm and 19 mm)')):
        public=service
        if service.startswith('NBN'):
            public='NBN fibre-optic cable'
        wrap='Apply TWrap at least 300 mm out from each wall face.'
        facets=[ordinary[service]] if service in ordinary else ['Fibre Optic' if service.startswith('NBN') else 'Pair Coils']
    else:
        return False
    d['facets']={'frl':['-/120/120'],'services':facets}
    updated.update({'Service':public,_BARRIER:barrier,_RATING:'-/120/120',_WRAP:wrap})
    if _SIZE not in updated:
        updated[_SIZE]=size
    steps=fields[_INSTALL].splitlines()
    assert steps[-1].startswith('5.')
    steps[-1]='5. '+wrap+' Retain the casing protection specified for this mounting.'
    if 'Slab-Mount' in fields['System Products'] or 'Maxi' in fields['System Products']:
        steps.append('6. Line the framed opening to the same thickness as the wall lining in accordance with FC10266-01-5, Figure 74.')
    updated[_INSTALL]='\n'.join(steps)
    d['reason']='FC10266-01-5, pages 29–30, Table 11 establishes the selected wall, service, wrap and rating. The distinct cable tray options follow section 3.17.'
    return True


def _resolve_selected(row,d,atoms,group):
    f = row['fields']
    wall = f[_BARRIER].lower()
    size = f.get(_SIZE,'')
    wrap = f.get(_WRAP,'')
    changed = d['set']
    if (80 in atoms and atoms<={80,77}) or atoms=={29} or atoms=={99} or atoms=={8}:
        if _primary_table_eleven(row,d):
            return True
    if atoms=={91} and wall in ('masonry','concrete') and f.get('System Products')=='SuperSTOPPER Maxi' and wrap=='No wrap' and size.startswith('cPVC sprinkler pipes up to NB50') and f['Report Number']=='FC10266-01-5':
        if f[_RATING] not in ('-/120/-','-/120/60'):
            return False
        smaller=f[_RATING]=='-/120/-'
        # Keep the overlapping NB50 upper-bound row off the NB32-and-smaller selection.
        changed[_SIZE]='cPVC sprinkler pipe up to NB32' if smaller else 'cPVC sprinkler pipe above NB32 up to NB50'
        changed[_RATING]='-/120/0' if smaller else '-/120/60'
        changed['Service']='cPVC sprinkler pipe'
        changed[_BARRIER]=f[_BARRIER]+' wall, minimum 120 mm with an independently established FRL of at least -/120/120 (FC10266-01-5, Table 16).'
        d['facets']={'frl':[changed[_RATING]],'services':['CPVC pipe']}
        d['reason']='The unwrapped cPVC source rows in FC10266-01-5, Table 16, p. 35 specify different nominal-size limits.'
        return True
    # Repeated panel / opening / fixing notes must be applied only to the
    # material having that specific row on the source drawing.
    if atoms=={30}:
        if 'kingspan' not in wall:
            return True
        if row['scope'] and row['display_id'] in ('CF-4074','CF-7340'):
            opening = ('600 mm high, unlimited width (continuous seal).' if row['display_id']=='CF-4074'
                       else '1100 mm wide × 600 mm high (aperture seal).')
            changed['Maximum Opening Size'] = opening+' FAS200363 R2.4, p. 10, 150 mm K-Roc Firemaster Ultima wall, section 4.4.7.'
            d['reason'] = 'The issued base-wall assessment gives separate explicit aperture and continuous limits.'
            return True
    if atoms=={28,58} and not any(w in wall for w in ('korok','speedpanel')):
        if all('pig tail' not in str(t).lower() and 'pig-tail' not in str(t).lower() for t in _tables(row,_BARRIER)):
            return True
    if atoms=={41}:
        # The two fixing rows use collar internal diameter, independent of
        # nominal service or core-hole diameter. Neither row includes 50 mm.
        tables = _tables(row,_SIZE)
        assert any(t['rows']==[['Less than 50mm','2 tabs'],['Greater than 50mm','3 tabs']] for t in tables)
        fixing = 'Use two tabs below 50 mm internal collar diameter and three above 50 mm.'
        if f['Service'] == 'Bare Metal Pipes' and 'OD Copper Pipe' in size:
            fixing = 'For this copper-only selection, the assessed fixing is two tabs below 50 mm internal collar diameter.'
        changed['Collar'] = _append(f.get('Collar',''), fixing +
            ' At exactly 50 mm, the project minimum is three tabs. The FRL at that diameter requires assessor confirmation.')
        d['remove'].append('Source Issues')
        d.update(held_options=['Collar internal diameter exactly 50 mm'],pending=True,
                 reason='The project specifies three tabs at exactly 50 mm internal diameter. The issued fixing schedule omits that diameter.')
        return True
    if atoms=={7} and 'concrete floor' in wall:
        tables = _tables(row,_SIZE)
        assert len(tables)==1
        table=tables[0]
        supported = [cells for cells in table['rows'] if cells[3]!='0 & 2']
        assert len(supported)==2 and len(table['rows'])==3
        d['tables'][_SIZE]=[dict(columns=table['columns'],rows=supported)]
        assert table['rows'][1] == ['2','Up to NB100mm','600mm & 600mm','0 & 2','-/120/120']
        assert row['display_id']=='CF-3849' and f['Report Number']=='25SFR00038'
        old_step = ('6. Wrap services with servowrap and fix in place with stainless steel cable ties '
                    '50mm from each end of the wrap. Select the tie count for the pipe size and wrap lengths in Service Size / Configuration')
        assert old_step in f[_INSTALL]
        changed[_INSTALL] = f[_INSTALL].replace(old_step,
            '6. Fit ServoWrap to the pipe using the T00175 service table. For option 1, fit two stainless steel ties on each '
            'wrap, one 50 mm from each end. For option 3, use three ties per wrap with the end ties 50 mm from each end.')
        changed['Source Options'] = _append(f['Source Options'].split('\n\n')[0],
            'The general ServoWrap floor manual places six ties along 600 mm, starting 50 mm from the batt at 100 mm centres. '
            'Options 1 and 3 shown here use the specific T00175 tie schedule. The double 600 mm option is excluded.')
        d['remove'].append('Source Issues')
        d.update(held_options=['NB100 steel, 600 mm + 600 mm wrap with 0 + 2 steel ties'],pending=True,
                 reason='The inconsistent tie count is confined to source option 2. Options 1 and 3 retain their own instructions.')
        return True
    if atoms=={72} and 'concrete floor' in wall:
        assert '450mm (1 layer for -/120/120)' in wrap
        changed[_RATING]='-/120/120 or -/240/240 according to the selected slab thickness, tray loading and TWrap row.'
        changed[_BARRIER]='Concrete floor slab, minimum 120 mm or 175 mm thick as paired with the selected service row.'
        changed['Service']='Power cables on a continuous 315 × 50 mm cable tray'
        changed[_SIZE]='Use the complete matching row for the selected slab, cable loading and protection.'
        changed[_WRAP]='Install the indicated number of 450 mm TWrap layers on top of the slab. Pack the cable tray with loose TWrap infill.'
        changed['Annular Gap']='5–30 mm around the cables.'
        changed['Maximum Opening Size']=''
        changed['Seal Depth / Fillet Size']='FyreFLEX to at least 60 mm depth. Minimum 50 × 50 mm fillet on the unexposed side.'
        changed[_INSTALL]='1. Use the continuous tray and the complete assembly from the selected Table 13 or Table 14 row in FCO-1579 Rev M.\n2. Seal the cable penetration and form the fillet specified in Seal Depth / Fillet Size.\n3. Apply TWrap above the slab and pack the tray voids for at least 300 mm with loose unfoiled TWrap. Overlap the wrap by 50 mm and secure with minimum 4.6 mm wide steel ties at 150 mm centres and 50 mm from each end (Figures 13 and 14).'
        changed['Report Number']='FCO-1579 Rev M, Tables 13 and 14, pp. 40–41; Figures 13 and 14.'
        d['report_links']=[{'label':'FCO-1579 Rev M','url':'https://tfire.com.au/documents/FyreFLEX-Test-Report'}]
        d['tables'][_SIZE]=[{'columns':['Minimum slab','Cable loading on 315 × 50 mm tray','Topside TWrap','FRL'],
                              'rows':[['120 mm','1 × 49 mm OD 3C+E 185 mm²; 1 × 41 mm OD single cable 630 mm²; 3 × 15 mm OD 3C+E 6 mm²; 8 × 20 mm OD 3C+E 16 mm²','1 × 450 mm','-/120/120'],
                                      ['175 mm','1 × 49 mm OD 3C+E 185 mm²; 8 × 20 mm OD 3C+E 16 mm²','2 × 450 mm','-/240/240']]}]
        d['facets']={'frl':['-/120/120','-/240/240'],'services':['Power Cables','Cable Trays'],'report':['FCO-1579 Rev M']}
        d['reason']='The issued FCO-1579 Rev M explicitly gives both rows. The two-layer row requires a thicker concrete slab and different cable loading.'
        return True
    # Service differences below have a named source row. Never resolve an
    # independent wall/product/installation conflict by changing only Service.
    benign={2,56} if ('hebel' in wall or 56 not in atoms) else {2}
    active=atoms-benign
    if active and active<={46,63,71,74} and size.lower().startswith('copper up to nb50'):
        changed['Service']='Copper pipe'
        d['facets']={'services':['Copper Pipes']}
        rating=f[_RATING]
        if 'Selector / previously recorded rating:' in rating:
            lines=rating.split('\n\n')
            supported='\n\n'.join(line for line in lines if not line.startswith('Selector / previously recorded rating:'))
            assert 'observed source service' in supported
            changed[_RATING]=supported
            d['facets']['frl']=list(dict.fromkeys(re.findall(r'-/\d+/(?:\d+|-)',supported)))
        return True
    if active<= {64,67} and active and 'PEX or PEX-AL-PEX' in size:
        assert wrap.strip() in ('300mm','450mm')
        changed['Service']='PEX or PEX-AL-PEX pipes'
        d['facets']={'services':['PEX pipe','PEX-AL-PEX']}
        d['reason']='The displayed pipe size, insulation and paired wrap match the narrower source service row.'
        return True
    if active=={76} and size.startswith('Pipe Size: Steel Up to NB'):
        changed[_SIZE]=size.removeprefix('Pipe Size: ')
        return True
    if active=={66} and 'Source diagram: 110mm HDPE Pipe' in size:
        changed[_SIZE]='110 mm HDPE pipe without elbow or socket.'
        changed['Service']='HDPE pipe'
        d['facets']={'services':['HDPE pipe']}
        return True
    if active=={86} and size.startswith('NBN Fibre Optic Cable'):
        changed['Service']='NBN fibre-optic cable'
    elif active in ({90},{75}) and size.startswith(('12 x TPS Cables','Appendix D1 Power Cables')):
        changed['Service']='TPS power cables' if size.startswith('12') else 'Appendix D1 power cables'
    elif active=={92} and size.startswith('cPVC sprinkler pipes'):
        changed['Service']='cPVC sprinkler pipe'
    elif active=={94} and size.startswith('uPVC Conduits'):
        changed['Service']='uPVC conduits'
    elif active=={8} and size=='Appendix D1 Cables with tray':
        changed['Service']='Appendix D1 power cables on tray'
    elif active=={45}:
        tables = _tables(row,_SIZE)
        assert len(tables)==1 and tables[0]['rows'][0][0]=='Up to NB300 Stainless-Steel Pipe'
        changed[_INSTALL]=f[_INSTALL].replace('entire bundle of services','stainless-steel pipe')
        changed['Service']='Stainless-steel pipe'
    elif active=={77} and size in ('Appendix D1 Power Cables','Appendix D2 Cables'):
        d['reason']='The installation and the selected cable row already show the same assessed wrap length.'
        return True
    else:
        return False
    service_facets={'NBN fibre-optic cable':['Fibre Optic'], 'TPS power cables':['TPS & Fire Alarm Cables'],
                    'Appendix D1 power cables':['D1 Power Cables'],'cPVC sprinkler pipe':['CPVC pipe'],
                    'uPVC conduits':['Conduits'],'Appendix D1 power cables on tray':['D1 Power Cables','Cable Trays'],
                    'Stainless-steel pipe':['Steel Pipes']}
    d['facets']={'services':service_facets[changed['Service']]}
    return True
