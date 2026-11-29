"""Maxi and Square Mini in a 60 mm Maxilite flat seal spanning 75 mm AAC."""

from .trafalgar_maxilite_common import NARROWED_BOARD_SIZE, NARROWED_WALL_FIXINGS, narrowed_casing_step


_SELECTOR_PVC = 'Pipes - PVC Floor Waste, Pipes - PVC Stack'

# FCO 2586 Rev I Fig. 44 accepts separate service evidence from a rated plasterboard
# wall. These loads use the selector's cited FC10266-01-5 Table 11, including its
# notes on wrap lengths. The AAC flat seal and casing perimeter have their own limits.
_LOADS = {
    'Cables - Aluminium': 'discrete bundles of single-core aluminium power cables. Limit each bundle '
                          'to three 240 mm² cables of 28 mm OD, four 120 mm² cables, or nine 70 mm² '
                          'cables of 17 mm OD',
    'Cables - Fibre Optic': 'one NBN-grade fibre-optic cable',
    'Cables - Fire': 'up to twelve 2.5 mm² copper-core TPS cables per bundle',
    'Cables - Power': 'D1 Group A power cables',
    'Cables - Data & Comms': 'D2 Group B communications cables',
    'Paircoil Bundle': 'copper pair coil up to 9.5 mm and 19 mm with up to 13 mm of PE insulation '
                       'or up to 20 mm of fire-rated insulation',
    'Pipes - Insulated': 'copper pipe up to NB50 (50 mm OD maximum) with fire-rated insulation or '
                         'up to 20 mm of PE insulation. For 38 mm thick rockwool insulation, use '
                         'pipe up to NB20 (20 mm OD maximum)',
    'Pipes - Copper': 'bare copper pipe up to NB50 (50 mm OD maximum)',
    'Pipes - Steel': 'bare steel pipe up to NB50 (60 mm OD maximum)',
    'Cable Trays': 'one cable tray carrying D1 Group A power cables only. Limit its width '
                   'to the clear width inside the selected casing and to 1000 mm overall',
    'Mixed Service Penetration': 'one bare copper pipe up to NB25 and one to three RG6 coaxial '
                                 'cables together in the same casing, without a tray',
    _SELECTOR_PVC: 'one cPVC fire sprinkler pipe up to NB50 (60 mm OD maximum)',
}

_INFILL_SERVICES = {'Cables - Power': 600, 'Cables - Data & Comms': 450, 'Cable Trays': 600}

_SEAL = ('Fill the 5–10 mm casing-to-board gap through the full 60 mm board depth with FyreFLEX. '
         'Apply 15 × 15 mm FyreFLEX fillets around the outer board edge and the inner perimeter '
         'of the wall opening.')

# These alternative direct-mount records attach the corresponding two-page Hebel T-card.
_DIRECT_HEBEL = {
    'Maxi': {
        'Pipes - Steel': 3291, 'Pipes - Copper': 3292, 'Cables - Data & Comms': 3294,
        'Cables - Power': 3295, 'Pipes - Insulated': 3296, 'Paircoil Bundle': 3297,
        'Cables - Fire': 3299, 'Cables - Fibre Optic': 3375, 'Cables - Aluminium': 3387,
    },
    'Mini': {
        'Pipes - Steel': 3491, 'Pipes - Copper': 3492, 'Cables - Data & Comms': 3494,
        'Cables - Power': 3495, 'Pipes - Insulated': 3496, 'Paircoil Bundle': 3497,
        'Cables - Fire': 3499, 'Cables - Fibre Optic': 3575, 'Cables - Aluminium': 3587,
    },
}


def _wrap(service):
    infill = ''
    if service in _INFILL_SERVICES:
        parts = 'cables and tray' if service == 'Cable Trays' else 'cables'
        infill = f'Pack loose, foil-free TWrap around the {parts} 300 mm beyond each casing end. '
    length = _INFILL_SERVICES.get(service, 300)
    return (infill + 'Wrap the exposed casing, flanges and services with 25 mm TWrap '
            f'extending at least {length} mm from each wall face.')


def aac_effective_fields(values):
    """Return the effective properties for the source-matched selector record."""
    service = values['Service']
    load = _LOADS[service]
    fields = {
        'FRL': '-/90/30',
        'Barrier Construction': f"75 mm single-mesh {values['Barrier Construction'].split()[0]} AAC wall",
        'Service Size / Configuration': load[:1].upper() + load[1:] + '.',
        'Service Wrap': _wrap(service),
        'Seal Depth / Fillet Size': _SEAL,
    }
    if service == _SELECTOR_PVC:
        fields['Service'] = 'cPVC sprinkler pipe'
    return fields


def aac_installation_steps(values):
    """Return the board and casing installation steps for the listed service."""
    casing = values['System Products'].split()[-1]
    service = values['Service']
    return (
        narrowed_casing_step(casing),
        NARROWED_BOARD_SIZE,
        'Fix 60 mm Maxilite with minimum 10g × 100 mm plaster screws at maximum 200 mm centres, '
        '50 mm from the edge. Fillet the outer board edge and inner opening edge with '
        '15 × 15 mm FyreFLEX.',
        NARROWED_WALL_FIXINGS[casing],
        'Fit 40 mm intumescent foam end plugs. '
        + ('Seal gaps around services and between the tray and foam with FyreFLEX or FyrePEX.'
           if service == 'Cable Trays' else 'Seal service-to-foam gaps with FyreFLEX or FyrePEX.'),
        _wrap(service) + ' Overlap lengthwise seams by 50 mm minimum. Fit steel cable ties '
        'at maximum 200 mm centres.',
    )


def aac_alternative_key(values):
    """Return the separate drainage collar or Hebel direct-mount selector, when applicable."""
    wall = values['Barrier Construction'].split()[0]
    service = values['Service']
    if service == _SELECTOR_PVC:
        return 'trafalgar-selector-4775' if wall == 'Hebel' else 'trafalgar-selector-4778'
    if wall == 'Hebel':
        casing = values['System Products'].split()[-1]
        selector = _DIRECT_HEBEL[casing].get(service)
        if selector:
            return f'trafalgar-selector-{selector}'
    return None
