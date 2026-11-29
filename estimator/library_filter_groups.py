"""Service group labels and category discovery for library filters."""
import re


SERVICE_GROUPS = (
    ('Electrical & communications', frozenset({
        'Busbar Trunking', 'Cable Bundles', 'Cable Trays', 'Coaxial Cables',
        'Conduits', 'D1 Power Cables', 'D2 Comms Cables', 'Data Cables',
        'Downlights', 'Fibre Optic', 'Fire Resistant Cables', 'Power Cables',
        'Single Cables', 'TPS & Fire Alarm Cables', 'Communications Cables',
        'Wall Sockets', 'Smoke Sampling Tubes', 'Electrical Floorboxes', 'GPO',
    })),
    ('HVAC & Mechanical', frozenset({'Pair Coils', 'Beverage / Beer Lines', 'Insulated Gas Lines',
                                    'Fire Dampers', 'Flexible Ducts', 'Air Transfer Grilles'})),
    ('Plastic pipes', frozenset({'uPVC pipe', 'uPVC floorwaste', 'PEX pipe', 'PE pipe', 'HDPE pipe',
                               'PP pipe', 'CPVC pipe', 'Raupiano Plus pipe', 'dBlue pipe',
                               'PU air line', 'Concentric plastic pipe', 'ABS pipe', 'PB pipe',
                               'Kelox / KeKilit pipe', 'PE-RT/AL/PE-RT', 'PE-AL-PE',
                               'PEX-AL-PE', 'PEX-AL-PEX', 'Raupiano', 'WAVIN Astolan'})),
    ('Lagged metal pipes', frozenset({'Lagged Copper Pipes', 'Lagged Steel Pipes', 'Lagged Iron Pipes'})),
    ('Unlagged metal pipes', frozenset({'Copper Pipes', 'Steel Pipes', 'Unlagged Iron Pipes', 'Unlagged Brass Pipes'})),
    ('Plumbing fixtures', frozenset({'Water Valves and Tap Sets'})),
)
_SERVICE_GROUP = {value: group for group, values in SERVICE_GROUPS for value in values}
_DISCOVERY_GROUP = {service.casefold(): group for service, group in _SERVICE_GROUP.items()}
# Older workbook rows describe the pipe group without identifying the pipe material.
_DISCOVERY_GROUP.update({'plastic pipes': 'Plastic pipes', 'lagged pipes': 'Lagged metal pipes',
                         'unlagged pipes': 'Unlagged metal pipes'})
_SERVICE_ORDER = {group: index for index, (group, _) in enumerate(SERVICE_GROUPS)}
_FRL = re.compile(r'(?:-|\d+)\s*/\s*(\d+)\s*/\s*(?:-|\d+)\Z')


def display_category(value):
    return 'HVAC & Mechanical' if value in ('HVAC', 'Mechanical') else value


def service_group(service):
    return _DISCOVERY_GROUP.get(service.strip().casefold())


def technical_report_options(records, discovery):
    """Group current report numbers by the supplier recorded on each entry."""
    rows = [{'filter_values': {
        'report': discovery[record['id']].get('report', []),
        'manufacturer': record.get('filter_values', {}).get('manufacturer', []),
    }} for record in records]
    reports = {report for row in rows for report in row['filter_values']['report']}
    options = [{'value': report, 'label': report} for report in sorted(reports, key=str.casefold)]
    return grouped_filter_options('report', options, rows)


def discovery_categories(categories, services):
    values = list(dict.fromkeys(display_category(value) for value in categories))
    groups = {service_group(service) for service in services}
    if 'HVAC & Mechanical' in groups and 'HVAC & Mechanical' not in values:
        values.append('HVAC & Mechanical')
    plumbing_groups = {'HVAC & Mechanical', 'Plastic pipes', 'Lagged metal pipes', 'Unlagged metal pipes', 'Plumbing fixtures'}
    if groups & plumbing_groups and 'Plumbing & Hydraulic' not in values:
        values.append('Plumbing & Hydraulic')
    return values


def grouped_filter_options(key, options, records=()):
    """Return new option dictionaries with unchanged values and source labels."""
    copied = [dict(option) for option in options]
    if key in {'services', 'service_type'}:
        for option in copied:
            group = _SERVICE_GROUP.get(option['value'])
            if group:
                option['group'] = group
        # N/A, Mixed Services and unknown/custom choices are deliberately outside
        # a discipline group; neither N/A nor a mixed bundle is a new service.
        return sorted(copied, key=lambda option: _SERVICE_ORDER.get(option.get('group'), -1))
    if key == 'frl':
        for option in copied:
            match = _FRL.fullmatch(option['value'].strip())
            if match:
                # The centre criterion is integrity, irrespective of the first
                # or last criterion. Keep existing 90/300 and any future values.
                option['group'] = str(int(match[1]))
        return sorted(copied, key=lambda option: int(option['group']) if option.get('group', '').isdigit() else -1)
    if key in {'report', 'document'}:
        ownership, unattributed = {}, set()
        for item in records:
            values = item.get('filter_values', {})
            names = {name for name in values.get('manufacturer', []) if name.strip()}
            for report in values.get(key, []):
                ownership.setdefault(report, set()).update(names)
                if not names:
                    unattributed.add(report)
        for option in copied:
            names = ownership.get(option['value'], set())
            if names and option['value'] not in unattributed:
                option['group'] = ' / '.join(sorted(names, key=str.casefold))
        return sorted(copied, key=lambda option: option.get('group', '').casefold())
    return copied
