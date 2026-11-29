"""Direct-mounted alternatives for the reviewed 75 mm AAC SuperSTOPPER records."""

from copy import deepcopy
from uuid import NAMESPACE_URL, uuid5


_REPORT = 'FC10266-01-5'
_REPORT_URL = 'https://tfire.com.au/documents/Superstopper-orange-box-Range-Test-Report'
_SOURCE = 'Trafalgar SuperSTOPPER · Direct AAC installation'
_FRL = '-/90/90'
_SEAL = 'Fill the 5–20 mm gap around the casing with FyreFLEX through the full 75 mm wall depth.'

# FC10266-01-5 §§3.4, 3.6, 3.9, 3.15–17 and 4; figs 3, 7, 8, 13, 23, 24, 29 and 34.
# Manufacturer Maxi manual, product range p.34, and Square Mini manual, wall installation.
# Each cut-out limit applies to one casing, including at most 20 mm clearance at each edge.
_MAXI_MODELS = (350, 550, 650, 750, 1100, 1250)
_PRODUCT = {'Maxi': 'SuperSTOPPER Maxi', 'Mini': 'SuperSTOPPER Square Mini'}


def direct_alternative_key(parent_id):
    return 'user-technical-' + uuid5(NAMESPACE_URL, 'CLASSIFIRE/Trafalgar/direct-AAC/' + parent_id).hex


def _opening(casing):
    if casing == 'Mini':
        return {'label': 'Maximum Opening Size', 'source_labels': [_REPORT],
                'value': '140 × 140 mm maximum square cut-out for one nominal 100 × 100 mm Square Mini '
                         '(up to 102 × 102 mm outside). Measure the casing and allow 5–20 mm on each edge.'}
    return {'label': 'Maximum Opening Size', 'source_labels': [_REPORT],
            'value': 'Allow 5–20 mm on each edge of one 125 mm high Maxi. The largest standard model '
                     'is 1100 mm wide (1140 × 165 mm maximum cut-out). The largest custom model is '
                     '1250 mm wide (1290 × 165 mm maximum cut-out). Use a manufacturer-supplied custom '
                     'casing with four 1.8 mm intumescent layers on all four inside faces. The wall must '
                     'support the selected opening.',
            'table': {'columns': ['Casing width (mm)', 'Maximum cut-out, W × H (mm)'],
                      'rows': [[str(w) if w < 1250 else '1250 (custom)', f'{w + 40} × 165'] for w in _MAXI_MODELS]},
            'table_captions': ['Single Maxi with 20 mm clearance on each edge']}


def _installation(casing, wall, wrap, tray):
    steps = [f'Check the 75 mm {wall} AAC wall can support the cut-out and retain -/90/90. '
             'Support the services independently.']
    if casing == 'Maxi':
        steps.extend((
            'Centre the opening in the panel or over a tongue-and-groove joint. Leave 5–20 mm around the casing. '
            'Use the unstiffened opening only below 400 × 205 mm with a casing up to 350 × 125 mm.',
            'For larger listed models, fit 75 × 50 × 1.2 mm steel perimeter angles on both faces. '
            'Fix to the panel manufacturer’s specification with 10g × 65 mm coarse hex-head steel screws '
            'at maximum 250 mm centres.',
            'Centre the 250 mm deep casing. Fill the gap with FyreFLEX through all 75 mm. Screw the flanges '
            'to both faces with 8g × 50 mm screws at maximum 200 mm centres. On stiffened openings, '
            'seat flanges on the screw heads and fix through the angles.',
        ))
    else:
        steps.extend((
            'Cut a square opening with 5–20 mm clearance on each edge, up to 140 × 140 mm. Centre the '
            '250 mm deep casing in the wall, projecting 30–90 mm on each face.',
            'Fill the gap with FyreFLEX through the full 75 mm depth. Fit updated 15 × 30 mm four-sided '
            'steel flanges on both faces, overlapping the opening by at least 10 mm all round. Secure '
            'each flange to the AAC with two 8g × 50 mm steel plasterboard screws.',
        ))
    plugs = ('Cut the 40 mm foam end plugs to fit the services snugly at both casing ends. '
             'Seal gaps with FyreFLEX or FyrePEX.')
    if tray:
        plugs += ' Seal between the tray and foam as well.'
    steps.extend((plugs, wrap + ' Overlap the wrap seams by at least 50 mm. '
                  'Secure with steel cable ties at least 4 mm wide at maximum 200 mm centres.'))
    return '\n\n'.join(f'{n}. {step}' for n, step in enumerate(steps, 1))


def direct_alternative_record(parent, key, parent_code):
    """Build a direct system from the effective, narrowed service and substrate of its parent."""
    by_label = {field['label']: field['value'] for field in parent['fields']}
    barrier = by_label['Barrier Construction']
    wall = {'75 mm single-mesh Hebel AAC wall': 'Hebel', '75 mm single-mesh WALSC AAC wall': 'WALSC'}.get(barrier)
    system = by_label['System Products']
    if (not wall or by_label.get('FRL') != '-/90/30'
            or system not in ('FyreBOARD Maxilite, SuperSTOPPER Maxi', 'FyreBOARD Maxilite, SuperSTOPPER Mini')):
        raise ValueError('A direct alternative requires a reviewed 75 mm AAC parent system.')
    casing = system.split()[-1]
    product = _PRODUCT[casing]
    service = by_label['Service']
    wrap = by_label['Service Wrap']
    tray = service == 'Cable tray with D1 Group A power cables'

    fields = [{'label': label, 'value': value, 'source_labels': [_REPORT]} for label, value in (
        ('Manufacturer', by_label['Manufacturer']), ('System Products', product),
        ('Installation Type', 'Direct-mounted casing'), ('Orientation', 'Vertical'),
        ('Barrier Type', 'Walls'), ('Barrier Construction', barrier), ('Service', service),
        ('Service Size / Configuration', by_label['Service Size / Configuration']), ('FRL', _FRL),
        ('Service Wrap', wrap), ('Seal Depth / Fillet Size', _SEAL),
    )]
    fields.extend((_opening(casing),
                   {'label': 'Installation Details', 'value': _installation(casing, wall, wrap, tray),
                    'source_labels': [_REPORT]},
                   {'label': 'Report Number', 'value': _REPORT,
                    'report_links': [{'label': _REPORT, 'url': _REPORT_URL}]}))
    facets = deepcopy(parent['filter_values'])
    facets.update(type=['Core hole'], frl=[_FRL], report=[_REPORT], document=[_REPORT])
    return {'id': key, 'alternative_to': parent['id'], 'alternative_parent_code': parent_code,
            'title': f'{product} — {service} — {wall} 75 mm',
            'subtitle': f'Direct-mounted · {service} · {_FRL}',
            'summary': f'{product} mounted directly in the {wall} AAC wall.',
            'source_label': _SOURCE, 'fields': fields, 'filter_values': facets, 'sources': [], 'images': []}
