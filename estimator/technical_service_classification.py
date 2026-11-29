"""Public Category and Services from the selected record, after source review."""
import re

from .library_facets import MOVED_SERVICE_CATEGORIES, SERVICE_DISCOVERY_GENERALIZATIONS, canonical_services, service_values
from .library_filter_groups import discovery_categories
from .technical_categories import reviewed_categories
from .technical_service_evidence import reviewed_services


_PIPE_GROUPS = {'Plastic Pipes', 'Unlagged Pipes', 'Lagged Pipes'}
_POWER_CABLES = {'D1 Power Cables', 'Power Cables'}
_COMMS_CABLES = {'D2 Comms Cables', 'Data Cables', 'Communications Cables'}
NON_SERVICE_CATEGORIES = MOVED_SERVICE_CATEGORIES | {'Bulkheads'}
_RELOCATED = {name.casefold(): name for name in MOVED_SERVICE_CATEGORIES}
_RELOCATED.update({'linear joint': 'Linear Joints', 'control joint': 'Movement Joints',
                   'blank opening': 'Blank Seal'})
_COMPOSITE = re.compile(r'\b(PE(?:X|-RT)?)-AL-(PEX|PE(?:-RT)?)\b', re.I)
_HPE = re.compile(r'\b(?:hdpe|high[ -]density polyethylene)\b', re.I)
_COPPER_LAGGING = re.compile(r'\bcopper pipes?\b[^\n;]{0,110}\b(?:nitrile|lagging|insulated|insulation)\b', re.I)
_PVC = r'(?<!C-)\b(?:upvc|pvc(?:-u|-dwv)?)\b'
_FLOOR_WASTE = r'\b(?:(?:floor|shower)[\s-]*(?:waste|drain)|FWG)\b'
_PVC_WASTE = re.compile(
    rf'{_PVC}(?:\s+(?:DWV|plastic|pipes?))*(?:\s+stack pipes? or)?[\s/–—-]+{_FLOOR_WASTE}|'
    rf'{_FLOOR_WASTE}[\s/–—-]+{_PVC}', re.I)
_PVC_PIPE_ONLY = re.compile(rf'{_PVC}(?:\s+(?:DWV|plastic|pipes?|\(SC\)))*', re.I)


def _pvc_floorwaste(service, size, fields, names):
    if 'uPVC floorwaste' in names:
        return True
    application = fields.get('Installation Type', '').casefold()
    if application.startswith('stack'):
        # Some stack configurations mention a different floor-waste test in a note.
        return False
    if 'stack' in service and fields.get('Orientation', '').casefold() == 'vertical':
        # Trafalgar groups floor waste and stack together in the selector even
        # for individual wall entries covering only a stack, conduit or sprinkler.
        return False
    if _PVC_WASTE.search(service) or _PVC_WASTE.search(size):
        return True
    if not (_PVC_PIPE_ONLY.fullmatch(service) or (not service and names == {'uPVC pipe'})):
        return False
    if re.search(_FLOOR_WASTE, application, re.I):
        return True
    # The Firefly floor-gully assemblies specify their drain or waste pipe and
    # gully trap individually. A DWV pipe or a puddle flange alone is insufficient.
    if re.search(r'\bgully trap\b', size, re.I) and re.search(r'\b(?:drain|waste pipe)\b', size, re.I):
        return True
    return bool(re.search(_FLOOR_WASTE, size, re.I) and not re.search(
        r'\b(?:hdpe|pe|pp|pex|cpvc|copper|steel|iron|conduit)\b', size, re.I))


def _pipe_services(broad, service, size, names):
    """Identify the penetrant material; insulation on a separate service is insufficient."""
    if 'Plastic Pipes' in broad:
        if service == 'pe':
            names.add('HDPE pipe' if _HPE.search(size) else 'PE pipe')
        if service == 'pex al' and (layer := _COMPOSITE.search(size)):
            names.discard('PEX pipe')
            names.add(layer[0].upper())
        if re.search(r'\bpex\b', size, re.I) and service in {'mixed service penetration', 'mixed services'}:
            names.add('PEX pipe')
        if service == 'pipes - pu air line':
            names.add('PU air line')
        if service in {'pipes - pvc pressure stack', 'pipes - pvc stack'}:
            names.add('uPVC pipe')
        if re.search(r'\buPVC\s+condensate pipe\b', size, re.I):
            names.add('uPVC pipe')
            if service == 'upvc (conduit)' and not re.search(r'\bconduit\b', size, re.I):
                names.discard('Conduits')
    if service in {'kelox / kekilit', 'kelox plus'}:
        names.add('Kelox / KeKilit pipe')
    if 'Lagged Pipes' in broad:
        for material, plain in (('iron', 'Unlagged Iron Pipes'), ('steel', 'Steel Pipes'), ('copper', 'Copper Pipes')):
            if service == f'insulated {material} pipe' or (
                    service == f'{material} pipe' and
                    re.search(r'\b\d+\s*mm\s+lagging\b', size, re.I)):
                names.discard(plain)
                names.add(f'Lagged {material.title()} Pipes')
        if _COPPER_LAGGING.search(size):
            names.add('Lagged Copper Pipes')


def technical_classifications(item, values):
    """Canonical selections for cards, editor defaults, inspections and search."""
    fields = {f['label']: f.get('value', '') for f in item.get('fields', [])}
    source_service = fields.get('Service', '').strip().casefold()
    size = fields.get('Service Size / Configuration', '')
    categories = list(dict.fromkeys(values.get('category', [])))
    services = canonical_services(values.get('services', []))
    moved = set(services) & MOVED_SERVICE_CATEGORIES
    if source_service in _RELOCATED:
        moved.add(_RELOCATED[source_service])
    if moved:
        if 'Blank Seal' not in moved:
            categories = [name for name in categories if name != 'Blank Seal']
        categories.extend(name for name in sorted(moved) if name not in categories)
    allow_na = bool(categories) and set(categories) <= NON_SERVICE_CATEGORIES
    if not (set(services) - NON_SERVICE_CATEGORIES - {'N/A'}) and source_service:
        # Older imports masked the penetrant whenever a structural or opening category was present.
        # Only the current service and configuration describe this entry's penetrant.
        scoped = {'fields': [{'label': 'Service', 'value': source_service},
                             {'label': 'Service Size / Configuration', 'value': size}]}
        services = canonical_services([*services, *service_values(scoped)])
    names = {SERVICE_DISCOVERY_GENERALIZATIONS.get(name.casefold(), name)
             for name in services if name not in NON_SERVICE_CATEGORIES and name != 'N/A'}
    broad = names & _PIPE_GROUPS
    names -= broad
    if broad:
        _pipe_services(broad, source_service, size, names)
    if _pvc_floorwaste(source_service, size, fields, names):
        names.update(('uPVC pipe', 'uPVC floorwaste'))
    if 'Floor/Deck Boxes' in names:
        names.remove('Floor/Deck Boxes')
        if not names:
            names.add('Electrical Floorboxes')
    if ('floorbox' in size.casefold() or 'floor box' in size.casefold()) and source_service == 'gpo':
        names.add('Electrical Floorboxes')
    if not names and allow_na:
        names.add('N/A')
    services = sorted(names, key=lambda name: (name != 'Mixed Services', name))
    if 'Fire Dampers' in names:
        # The joint at the damper perimeter is part of its installation.
        categories = [name for name in categories if name not in {'Linear Joints', 'Blank Seal', 'Plumbing & Hydraulic'}]
        if 'HVAC & Mechanical' not in categories:
            categories.append('HVAC & Mechanical')
        other_services = [name for name in services if name not in {'Fire Dampers', 'Flexible Ducts', 'Air Transfer Grilles'}]
        return discovery_categories(categories, other_services), services
    if allow_na and source_service in _RELOCATED:
        return categories, services
    return discovery_categories(categories, services), services


def with_related_cable_services(values):
    services = set(values['services'])
    if services & _POWER_CABLES:
        services.update(_POWER_CABLES)
    if services & _COMMS_CABLES or services & {'Fibre Optic', 'Fibre Optic Cables'}:
        services.update(_COMMS_CABLES)
    if len(services) == len(values['services']):
        return values
    return {**values, 'services': sorted(services, key=lambda name: (name != 'Mixed Services', name))}


def project_classifications(item, values, former, *, historical=False, include_related_cables=True):
    categories, services = technical_classifications(item, values)
    legacy = with_related_cable_services({**values, 'category': categories, 'services': services})
    if historical:
        # Old signed reviews may bind either version of the previous cable choices.
        return legacy if include_related_cables else {**legacy, 'services': services}
    services = reviewed_services(item, services, values.get('services', []))
    categories = reviewed_categories(item, categories, services)
    for facet, choices in (('category', categories), ('services', services)):
        prior = set(values.get(facet, [])) | set(legacy[facet])
        if facet == 'category':
            prior.update(discovery_categories(prior, values.get('services', [])))
        removed = prior - set(choices)
        if removed:
            former.setdefault((item['id'], facet), set()).update(removed)
    return {**values, 'category': categories, 'services': services}
