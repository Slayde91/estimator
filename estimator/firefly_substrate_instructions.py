"""Reviewed installation details from FAS190234 RIR1.14, Tables 3 and 4."""

from .firefly_installation_review import _source


_REPORT_SHA = '36c8e16b04e1d6394f15db1d4e4a7944f5f42c692f396e0d629c279b11443fe4'
_FRICTION = 'Friction fit to aperture using FIREFLYMastic.'
_LINED = 'Friction fit to lined FR Plasterboard aperture using FIREFLYMastic'
_TIMBER = '1 x Layer of FIREFLYBatt screw fixed to both sides of Timber Frame.'
_STEEL = '1 x Layer of FIREFLYBatt screw fixed to both sides of a Steel Frame.'
_FLOOR = ('1 Layer Friction fit and glued into the aperture using FIREFLYMastic above the layer of '
          'FIREFLYBatt component of the Floor System')
_WALL = 'Using the 2 FIREFLYBatt Layers of the Protected Structural Concrete Wall System.'

_JOINTS = 'Seal all joints with FIREFLYMastic.'
_STAGGER = 'Stagger the batt joints by 200 mm.'
_MIN_STAGGER = 'Stagger the batt joints by at least 200 mm.'
_TWO_LAYERS = 'Friction-fit two 50 mm FIREFLYBatt layers into the opening with FIREFLYMastic.'
_ONE_LAYER = 'Friction-fit one 50 mm FIREFLYBatt layer into the opening with FIREFLYMastic.'
_PLASTERBOARD = ('Friction-fit two 50 mm FIREFLYBatt layers into the fire-rated plasterboard-lined opening '
                 'with FIREFLYMastic.')
# Table 4, figures 14 and 22 (pp. 146 and 149). The two layers sit together at the top,
# unlike the separate layers at opposite faces of the core hole in adjacent system H57.
_AIRDECK = 'Place the layers together with the upper face flush with the top of the Airdeck slab.'
# Figures 33a and 33b (pp. 156–157), with the frame and fixing specifications on pp. 196–197.
_TIMBER_STEPS = (
    'Fit one 50 mm layer of FIREFLYBatt to each face of the timber frame. Space the studs at maximum 600 mm centres.',
    'Secure each batt with at least nine 75 mm × 4.2g bugle-head needlepoint drywall screws.', _JOINTS)
_STEEL_STEPS = (
    'Fit one 50 mm layer of FIREFLYBatt to each face of the steel frame. Space the studs at maximum 600 mm centres.',
    'Secure each batt with at least nine 75 mm × 4.2g bugle-head drywall screws, either needlepoint or self-drilling.',
    _JOINTS)
# Protected concrete systems: items 102–106 (p. 201) identify one layer on each wall face.
# Items 107–111 (pp. 201–202) identify one layer on the underside of the floor.
_PROTECTED_FLOOR = (
    'Use the 50 mm FIREFLYBatt layer on the underside of the protected concrete floor as the lower layer of the seal.',
    'Friction-fit a second 50 mm FIREFLYBatt layer into the opening above it and glue it in place with FIREFLYMastic.')
_PROTECTED_WALL = 'Continue one 50 mm FIREFLYBatt layer across the {} on each face of the protected concrete wall.'

# Each entry pairs the assessed table row with the exact incomplete text it supersedes.
# The source page is the start of the row, including where it continues onto another page.
_REVIEWS = {
    'V81': (58, _FRICTION, (_TWO_LAYERS, _JOINTS)),
    'V82': (58, _FRICTION, (_TWO_LAYERS, _MIN_STAGGER, _JOINTS)),
    'V83': (58, _FRICTION, (_TWO_LAYERS, _MIN_STAGGER, _JOINTS)),
    'V84': (58, _TIMBER, _TIMBER_STEPS),
    'V85': (58, _TIMBER, _TIMBER_STEPS),
    'V86': (58, _TIMBER, _TIMBER_STEPS),
    'V87': (59, _TIMBER, _TIMBER_STEPS),
    'V88': (59, _TIMBER, _TIMBER_STEPS),
    'V89': (59, _STEEL, _STEEL_STEPS),
    'V90': (59, _STEEL, _STEEL_STEPS),
    'V91': (59, _FRICTION, (_TWO_LAYERS, _JOINTS)),
    'V92': (60, _FRICTION, (_TWO_LAYERS, _STAGGER, _JOINTS)),
    'V93': (60, _FRICTION, (_TWO_LAYERS, _STAGGER, _JOINTS)),
    'V116': (68, _WALL.replace('FIREFLYBatt', 'FIREFLY Batt'), (_PROTECTED_WALL.format('opening'), _JOINTS)),
    'V117': (69, _WALL, (_PROTECTED_WALL.format('horizontal gap'), _STAGGER, _JOINTS)),
    'V118': (69, _WALL, (_PROTECTED_WALL.format('vertical gap'), _STAGGER, _JOINTS)),
    'H55': (127, _FRICTION, (_TWO_LAYERS, _AIRDECK, _JOINTS)),
    'H56': (127, _FRICTION, (_TWO_LAYERS, _AIRDECK, _MIN_STAGGER, _JOINTS)),
    'H58': (128, _FRICTION, (_TWO_LAYERS, _JOINTS)),
    'H59': (128, _FRICTION, (_TWO_LAYERS, _MIN_STAGGER, _JOINTS)),
    'H60': (128, _FRICTION, (_ONE_LAYER, _JOINTS)),
    'H61': (128, _FRICTION, (_ONE_LAYER, _JOINTS)),
    'H65': (129, _LINED, (_PLASTERBOARD, _JOINTS)),
    'H66': (129, _LINED, (_PLASTERBOARD, _STAGGER, _JOINTS)),
    'H67': (129, _FLOOR, (*_PROTECTED_FLOOR, _JOINTS)),
    'H68': (130, _FLOOR, (*_PROTECTED_FLOOR, _STAGGER, _JOINTS)),
}


def apply_firefly_substrate_instructions(data, key, item):
    """Correct the displayed detail for the identified row and its assessed variants."""
    system = data.get('_technical_public_ids', {}).get(key)
    review = _REVIEWS.get(system)
    if not review:
        return item
    page, original, steps = review
    evidence = data.get('_technical_public_records', {}).get(key, {})
    if not _source(evidence, 'fas190234', _REPORT_SHA, system, page):
        return item
    fields = item.get('fields', ())
    for index, field in enumerate(fields):
        if field['label'] == 'Installation Details' and field.get('value', '').removeprefix('1. ') == original:
            value = '\n'.join(f'{number}. {step}' for number, step in enumerate(steps, start=1))
            return {**item, 'fields': [*fields[:index], {**field, 'value': value}, *fields[index + 1:]]}
    return item
