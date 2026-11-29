"""Display order for Technical Library fields, applied after supplier data is prepared."""

_FIELD_SEQUENCE = (
    'ID', 'Manufacturer', 'System Products', 'Barrier Type', 'Barrier Construction',
    'Category', 'Services', 'Type', 'Substrate', 'Orientation', 'Fire exposure',
    'Service', 'Service Size / Configuration', 'Service Spacing',
    'FRL', 'RISF', 'Blank Seal FRL', 'Source assessed FRL', 'Source service RISF',
    'System rating basis',
    'Maximum Opening Size', 'Maxilite Panel Size', 'Core Hole Diameter',
    'Annular Gap', 'Deck-box opening direction', 'Service Wrap', 'Protection',
    'Local Protection', 'Seal Depth / Fillet Size', 'Joint Treatment', 'Collar',
    'Edge Profile', 'Installation Configuration',
    None,  # Custom technical fields, alphabetically, before the instructions.
    'Installation Details', 'Install Notes', 'Assessment Scope', 'Assessment Status',
    'Source Options', 'Source Issues', 'Diagrams & Figures', 'Artistic Illustration',
    'Report Number',
)
_FIELD_RANK = {label.casefold(): index for index, label in enumerate(_FIELD_SEQUENCE) if label}
_CUSTOM_FIELD_RANK = _FIELD_SEQUENCE.index(None)


def order_technical_fields(fields):
    """Return the existing fields in reading order, keeping repeated fields stable."""
    def position(field):
        label = field['label'].strip().casefold()
        return _FIELD_RANK.get(label, _CUSTOM_FIELD_RANK), label

    return sorted(fields, key=position)


def classified_fields(fields, facets, *, for_editor=False):
    """Use one service row in details and keep the original description in the editor."""
    values = {}
    if facets.get('category'):
        values['Category'] = '\n'.join(facets['category'])
    services = facets.get('services', ())
    if services:
        values['Services'] = '\n'.join(services)
    service_label = 'Services'
    for field in fields:
        if field['label'].strip().casefold() == 'service' and (field.get('value', '').strip() or any(
                field.get(key) for key in ('table', 'tables', 'table_links', 'images', 'report_links'))):
            service_label = 'Service'
            break
    if not for_editor:
        if service_label == 'Service':
            values.pop('Services', None)
        if 'Mixed Services' in services:
            values[service_label] = 'Mixed Services'
        elif 'Cable Bundles' in services:
            values[service_label] = 'Cable Bundle'
    seen = set()
    result = []
    for field in fields:
        label = field['label'].strip()
        if label.casefold() == 'installation type':
            continue
        if label.casefold() in ('service', 'services'):
            label = label.capitalize()
            if not for_editor and label != service_label:
                continue
        if label in values:
            field = {**field, 'value': values[label]}
            seen.add(label)
        result.append(field)
    for label, value in values.items():
        if label not in seen:
            result.append({'label': label, 'value': value})
    return result
