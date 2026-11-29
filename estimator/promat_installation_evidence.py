"""Reconcile incomplete Promat selector descriptions with the identified assessments."""

_BOARD = 'Use PROMASIL® 1100 Super as a blank seal through Aperture seal: PROMASIL® 1100 Super 60mm, Thickness: 1x60mm.'
_BATT = ('Use PROMASEAL® Bulkhead Batts and Accessories as a blank seal through Aperture seal: '
         'PROMASEAL® Bulkhead Batt, Thickness: 2x50mm.')
_COLLAR = ('Use PROMASEAL®-CIL for Plastic pipe single layer, Rehau Raupiano plus with the barrier '
           'construction specified for the selected configuration.')

_WALL_BOARD = 'promat-15d8b9ca42d67aa55f823d81'
_FLOOR_BOARD = 'promat-1929cfff77432d5f02dd7955'
_WALL_BATT = 'promat-d21378db464bf643633fbb2a'
_RAUPIANO = 'promat-4c0966e0572e15d37c24cbe6'
_FAMILIES = {
    _WALL_BOARD: ('A-17-038', _BOARD),
    _FLOOR_BOARD: ('A-17-076', _BOARD),
    _WALL_BATT: ('FAS190202 R5.1', _BATT),
    _RAUPIANO: ('FAS180527', _COLLAR),
}

# FAS190202 RIR4.4 p.25 listed the original selector geometries. R5.1 Table 1 (p.4)
# and W1-0 (p.34) now describe the double-layer concrete/masonry configuration.
_TALL = ('Confirm the wall material and obtain Promat’s current assessment for the 1,000 mm opening height. '
         'The assessed concrete/masonry detail covers openings up to 800 mm high.')
_THIN = ('Obtain Promat’s current installation detail for the listed wall material and thickness. '
         'The assessed concrete/masonry detail requires a wall at least 120 mm thick.')
_VERIFIED_SUBSET = (
    'If the wall is concrete or masonry, friction-fit two 50 mm PROMASEAL Bulkhead Batt layers into the opening '
    'and seal the perimeter with PROMASEAL A acrylic sealant. For another rigid wall material, obtain the '
    'matching assessed detail from Promat.')
_BATT_OPTIONS = {
    ('Rigid Wall, ≥116', '1000mm High x Any Width up to 1m2'):
        ('Obtain Promat’s current assessment for this 1,000 mm opening height and 116 mm minimum wall thickness. '
         'The assessed concrete/masonry detail covers openings up to 800 mm high in walls at least 120 mm thick.'),
    ('Rigid Wall, ≥128', '1000mm High x Any Width up to 1m2'): _TALL,
    ('Rigid Wall, ≥116', '500mm High x Infinite Width'): _THIN,
    ('Rigid Wall, ≥128', '500mm High x Infinite Width'): _VERIFIED_SUBSET,
}

# FAS180527 R1.7 Tables 2 and 21. The manufacturer's DN/OD sizing chart gives an
# outside diameter of 40 mm for RAUPIANO DN40 (43 mm is the corresponding PVC OD).
_COLLAR_OPTIONS = {
    ('PROMASEAL®-CIL40', 'Concrete Slab, ≥120', '43 mm ø 40,  - Cast In - Stack'):
        ('Confirm the pipe diameter with Promat before selecting the CIL40 collar. The selector lists both '
         '43 mm and 40 mm for this pipe. The assessed RAUPIANO size is 40 mm.'),
    ('PROMASEAL®-CIL100', 'Concrete Slab, ≥175', '100 mm cast-in stack.'):
        ('Obtain Promat’s assessed detail for the listed 100 mm RAUPIANO pipe in a 175 mm slab. '
         'The CIL100 detail lists 90 mm and 110 mm RAUPIANO pipes in a 120 mm slab.'),
}


def review_promat_installation(data, key, item):
    parent = data.get('_technical_variant_lineage', {}).get(key, {}).get('parent_id', key)
    if parent not in _FAMILIES:
        return item
    fields = item.get('fields', ())
    values = {f['label']: f.get('value', '') for f in fields}
    report, previous = _FAMILIES[parent]
    if (values.get('Report Number') != report or values.get('Manufacturer') != 'Promat' or
            values.get('Installation Details', '').removeprefix('1. ') != previous):
        return item
    if parent == _WALL_BOARD:
        replacement = ('Obtain the assessed wall detail from Promat to confirm the supports, fixings and '
                       'perimeter seal for the 60 mm PROMASIL board.')
    elif parent == _FLOOR_BOARD:
        # 25948 RIR8.4 p.20 also cites A-17-076 for pillows. The selector shows the board alone.
        replacement = ('Obtain the assessed floor detail from Promat to confirm how the 60 mm PROMASIL board '
                       'is supported, fixed and sealed, and whether this opening requires PROMASEAL pillows.')
    elif parent == _WALL_BATT:
        replacement = _BATT_OPTIONS.get((values.get('Barrier Construction'), values.get('Maximum Opening Size')))
    else:
        replacement = _COLLAR_OPTIONS.get((values.get('Collar'), values.get('Barrier Construction'),
                                           values.get('Service Size / Configuration')))
    if not replacement:
        return item
    return {**item, 'fields': [{**f, 'value': replacement} if f['label'] == 'Installation Details' else f
                               for f in fields]}
