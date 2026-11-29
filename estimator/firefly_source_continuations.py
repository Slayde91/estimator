"""Complete the FIREFLY instructions split across identified assessment pages."""

from .firefly_installation_review import _BATT_SHA, _CORE_SHA, _source


_GAP = '1. Max. annular gap of 5 mm.'
_H266_START = (_GAP + '\n2. Annular gap in the core hole: To be filled with FIREFLY HP, '
               'to a min. depth of 81 mm, from the underside, or,')
_H266_END = ('1. With 2 × layers of 40 mm × 2 mm FIREFLYStrap wrapped around the service, '
             'at the bottom of the substrate.\n'
             '2. FIREFLY FRF 65 fire collar installed to the underside of the substrate, '
             'secured with 3 x min. 4.2 mm x 40 mm masonry screws.\n'
             '3. Install one stainless steel zip tie (nom. 8 mm wide) around the FIREFLY FRF 65 collar.')
_H270_END = ('1. Fill the annular gap in the core hole with FIREFLY HP, to full depth.\n'
             '2. FIREFLY FRF 150 fire collar installed to the underside of the substrate, '
             'secured with 6 x min. 4.2 mm x 40 mm masonry screws.\n'
             '3. Install one stainless steel zip tie (nom. 8 mm wide) around the FIREFLY FRF 150 collar.')
_CORE_FRAGMENTS = {
    'H266B': (308, _H266_START), 'H266C': (308, _H266_START), 'H266D': (309, _H266_END),
    'H270A': (309, _GAP), 'H270B': (310, _H270_END), 'H270C': (310, _H270_END),
}
_H266 = ('1. Leave an annular gap of up to 5 mm around the DN65 uPVC pipe.\n'
         '2. From the underside, fill the gap with FIREFLYMastic HP to a depth of at least 81 mm, '
         'or wrap two layers of 40 mm × 2 mm FIREFLYStrap around the pipe at the bottom of the floor.\n'
         '3. Fix a FIREFLY FRF-65 fire collar to the underside of the floor with three masonry screws, '
         'minimum 4.2 mm × 40 mm.\n'
         '4. Fit one stainless steel cable tie, nominally 8 mm wide, around the outside of the collar.')
_H270 = ('1. Leave an annular gap of up to 5 mm around the DN150 uPVC pipe.\n'
         '2. Fill the annular gap through the full depth of the floor with FIREFLYMastic HP.\n'
         '3. Fix a FIREFLY FRF-150 fire collar to the underside of the floor with six masonry screws, '
         'minimum 4.2 mm × 40 mm.\n'
         '4. Fit one stainless steel cable tie, nominally 8 mm wide, around the outside of the collar.')
_V62_PLACEHOLDER = '1. The linked report preserves the source profiles and installation details.'
_V62 = ('1. Apply FIREFLYMastic to the full depth of the FIREFLYBatt.\n'
        '2. Use the four-sided protection detail under Service Wrap for a beam through the body of the batt. '
        'Use the three-sided detail for a beam against an insulated roof or concrete slab achieving the required FRL.\n'
        '3. Independently support the beam so that its load does not compromise the seal, wall or slab, including during fire.')


def complete_firefly_source_continuations(record):
    """Replace only the known fragments from these exact report editions and systems."""
    system = record.get('source_code')
    if system not in _CORE_FRAGMENTS and system != 'V62':
        return record
    fields = record.get('fields', ())
    by_label = {field['label']: field for field in fields}
    field = by_label.get('Installation Details', {})
    original = field.get('value', '')
    changes = {}
    if system == 'V62':
        if (original != _V62_PLACEHOLDER or not _source(record, 'fas190235', _BATT_SHA, 'V62', 30)
            or '3-sided protection' not in by_label.get('Service Wrap', {}).get('value', '')
            or by_label.get('Local Protection', {}).get('value') != 'FIREFLYMastic to full depth of FIREFLYBatt'):
            return record
        details, citation = _V62, 'FAS190235 RIR1.29G · V62 · PDF pages 29–30'
    else:
        page, fragment = _CORE_FRAGMENTS[system]
        if original != fragment or not _source(record, 'fas190236', _CORE_SHA, system, page):
            return record
        if system.startswith('H266'):
            details, pages = _H266, '308–309'
            if by_label.get('System Products', {}).get('value') in {
                'FIREFLYMastic HP', 'FIREFLYStrap, FIREFLY FRF-65 Fire Collar',
            }:
                changes['System Products'] = {**by_label['System Products'],
                    'value': 'FIREFLY FRF-65 Fire Collar, FIREFLYMastic HP or FIREFLYStrap'}
        else:
            details, pages = _H270, '309–310'
        citation = f'FAS190236 RIR1.25A · {system} · PDF pages {pages}'
    changes['Installation Details'] = {**field, 'value': details,
        'source_labels': list(dict.fromkeys([*field.get('source_labels', ()), citation]))}
    return {**record, 'fields': [changes.get(f['label'], f) for f in fields]}
