"""Wrapped wall transits in a face-fixed 60 mm Maxilite flat seal."""

from .trafalgar_maxilite_common import (
    BOARD_SIZE, CASING_SIZES, NARROWED_BOARD_SIZE, NARROWED_WALL_FIXINGS,
    WALL_CASING_FIXINGS, narrowed_casing_step,
)
from .trafalgar_maxilite_installation import _CONCRETE, _PLASTERBOARD, _SHAFTLINER


_WALLS = {
    wall.selector_construction: (
        f'Verify the construction matches {wall.assessed_construction} and is rated -/120/120 with '
        'the proposed opening.',
        wall.board_fixings + ' Follow FCO 2586 Rev I, Table 1 and Fig. 20.',
    )
    for wall in (_SHAFTLINER, _PLASTERBOARD)
}
_WALLS[_CONCRETE.selector_construction] = (
    'Verify the wall is rated -/120/120 with the proposed opening. Use concrete at least 90 mm '
    'thick to AS 3600 or solid masonry designed to AS 3700 (FCO 2586 Rev I Table 1, item 3a).',
    'Face-fix the 60 mm board with minimum M6 × 100 mm masonry anchors 50 mm from the board '
    'edge, at maximum 200 mm centres (Maxilite manual p. 7 and FCO 2586 Rev I Fig. 19).',
)

_SELECTOR_PVC = 'Pipes - PVC Floor Waste, Pipes - PVC Stack'
_CPVC = 'cPVC sprinkler pipe'
_TRAY = 'Cable Trays'
_MIXED = 'Mixed Service Penetration'

# Separate wall-specific FyreCOLLAR records in the installed Technical Library.
_DRAINAGE_RECORD = {
    _SHAFTLINER.selector_construction: 'trafalgar-selector-4270',
    _CONCRETE.selector_construction: 'trafalgar-selector-4408',
    _PLASTERBOARD.selector_construction: 'trafalgar-selector-4482',
}

_SERVICE_CHECKS = {
    _TRAY: 'Identify the Appendix D1 Group A power and D2 Group B communications cables on the '
           'tray. Match the cable loading to FC10266-01-5 Table 14. Limit the tray width to the '
           'available clear width inside the selected casing and to 1000 mm overall (§3.17).',
    _MIXED: 'List each service and its size, insulation and cable group. Match each one to '
            'FC10266-01-5 Table 14 and check that the combination fits the selected casing. '
            'Apply the lowest rating of the wall, wrapped casing and individual services (p. 46). '
            'Obtain a separate assessment for any unlisted service before including it.',
}
_SERVICE_WRAP = {
    _TRAY: 'Pack foil-free TWrap around the cables and tray for 300 mm from each end of the casing. '
           'Extend the outer wrap at least 600 mm from each wall face for the selected power and '
           'communications tray (Table 14 notes 2 and 3).',
    _MIXED: 'Extend the wrap on each face to meet every applicable Table 14 row. Allow at least '
            '300 mm for listed uPVC conduits through NB32, bare copper or steel pipes through NB50, '
            'listed insulated paircoil and PEX through NB20. For larger PEX through NB32, use at '
            'least 450 mm. For Appendix D1 power or D2 communications cables, pack 300 mm of '
            'foil-free infill from the casing around the bundle and any tray. Extend the outer wrap '
            'at least 600 mm for D1 or 450 mm for D2 (Maxilite manual, electrical wall schedule).',
}


def sprinkler_wall_construction(wall):
    construction = {
        _CONCRETE.selector_construction: 'AS 3600 concrete at least 90 mm thick or AS 3700 solid masonry.',
        _SHAFTLINER.selector_construction: 'Minimum 64 mm CH steel studs, 25 mm shaftliner and 2×16 mm '
                                           'fire-rated plasterboard on the plasterboard side.',
        _PLASTERBOARD.selector_construction: 'Minimum 64 mm steel studs and 2×13 mm fire-rated '
                                             'plasterboard on each face.',
    }[wall]
    return (f'{construction} The wall with the proposed opening and the 60 mm Maxilite seal '
            'must each achieve at least -/120/120.')


def sprinkler_wall_alternative_key(wall):
    return _DRAINAGE_RECORD[wall]


def _sprinkler_wall_steps(wall, casing):
    if wall == _CONCRETE.selector_construction:
        mounting = (
            'Anchor the board with minimum M6×100 mm masonry anchors, 50 mm from edges at '
            'maximum 200 mm centres.',
        )
    else:
        shaft = wall == _SHAFTLINER.selector_construction
        side = ' (plasterboard side only)' if shaft else ''
        mounting = (
            'Frame the opening and line it with matching plasterboard layers. Fix with two screw '
            'rows at 150 mm centres.',
            'Use minimum 50×50×0.9 mm steel angles, maximum 1200 mm long, 20 mm apart. Fix angles '
            f'to studs{side} with 8g×45 mm screws and board to angles with 8g×80 mm screws, '
            'at maximum 200 mm centres.',
        )
    return (
        'Use cPVC sprinkler pipe, maximum NB50 and 60 mm OD.',
        narrowed_casing_step(casing),
        NARROWED_BOARD_SIZE,
        *mounting,
        'Apply 15×15 mm FyreFLEX fillets around the outer board edge and inside opening perimeter.',
        NARROWED_WALL_FIXINGS[casing],
        'Fit 40 mm intumescent foam plugs tightly around the pipe at both ends. Seal gaps with '
        'FyreFLEX or FyrePEX.',
        'Cover casing and flanges on both faces with 25 mm TWrap. Extend along the pipe at least '
        '300 mm from each wall face. Overlap seams at least 50 mm. Secure with 4 mm steel ties at '
        'maximum 200 mm centres or reinforced aluminium foil tape at ends and centre.',
    )


def wall_installation_steps(values):
    """Return the supported construction and service steps for a reviewed wall selector."""
    casing = values['System Products'].split()[-1]
    service = values['Service']
    wall = values['Barrier Construction']
    if service in (_SELECTOR_PVC, _CPVC):
        return _sprinkler_wall_steps(wall, casing)
    wall_check, mounting = _WALLS[wall]
    wrap_figure = '13' if casing == 'Maxi' else '34'
    steps = (
        _SERVICE_CHECKS[service],
        wall_check + ' Use the 60 mm flat seal rated -/120/120 in FCO 2586 Rev I Table 17.',
        CASING_SIZES[casing],
        BOARD_SIZE,
        mounting + ' Apply a 15 × 15 mm FyreFLEX fillet at the board-to-wall junction.',
        WALL_CASING_FIXINGS[casing],
        'Fit the 40 mm intumescent foam plugs tightly around the services at both ends. Seal visible '
        'gaps, including between the tray and foam where present, with FyreFLEX or FyrePEX.',
        _SERVICE_WRAP[service],
        'Cover the exposed casing and mounting flanges on both wall faces with 25 mm TWrap, '
        'continuing over the services for the specified lengths. Overlap each longitudinal seam '
        'at least 50 mm. Secure the wrap with steel cable ties at maximum 200 mm centres or '
        'reinforced aluminium foil tape around each end and the middle (FC10266-01-5 Figs. '
        f'{wrap_figure} and 62).',
    )
    return steps
