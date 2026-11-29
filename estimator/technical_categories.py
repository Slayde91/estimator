"""Public trade and construction categories for a single technical entry."""
import re

from .library_filter_groups import display_category, service_group
from .technical_discovery import _primary_text


ELECTRICAL = 'Electrical & Communications'
MECHANICAL = 'HVAC & Mechanical'
PLUMBING = 'Plumbing & Hydraulic'
_TRADES = (ELECTRICAL, MECHANICAL, PLUMBING)
_PIPE_GROUPS = {'Plastic pipes', 'Lagged metal pipes', 'Unlagged metal pipes', 'Plumbing fixtures'}
_MECHANICAL_PIPEWORK = {'Pair Coils', 'Insulated Gas Lines', 'Beverage / Beer Lines', 'PU air line'}
_HVAC_PIPE_APPLICATION = re.compile(r'\b(?:condensate|hydronic|chilled[ -]water|refrigerant)\s+(?:drain\s+)?(?:lines?|pipes?|tubes?)\b', re.I)
_ENCLOSURE = re.compile(r'\bbulkheads?\b|\bbox[ -]?out|\bvertical riser|\btop of service shaft', re.I)
_BLANK_OPENING = re.compile(r'\b(?:blank|redundant)\s+(?:seal|opening|hole|aperture)|\baperture seal\b', re.I)


def reviewed_categories(item, categories, services):
    """Rebuild inferred trades from this entry's services and keep explicit selections."""
    previous = list(dict.fromkeys(display_category(value) for value in categories))
    fields = {f['label']: f.get('value', '') for f in item.get('fields', [])}
    installation = fields.get('Installation Type', '')
    service = fields.get('Service', '')
    constructions = [value for value in previous if value not in _TRADES]
    if ('Bulkheads' in constructions and 'Blank Seal' in constructions and _ENCLOSURE.search(installation)
            and not _BLANK_OPENING.search(installation + ' ' + service)):
        # The old importer treated every riser and box-out as a blank aperture.
        constructions.remove('Blank Seal')

    groups = {service_group(value) for value in services}
    trades = set()
    if 'Electrical & communications' in groups:
        trades.add(ELECTRICAL)
    if 'HVAC & Mechanical' in groups:
        trades.add(MECHANICAL)
    if groups & _PIPE_GROUPS or _MECHANICAL_PIPEWORK.intersection(services):
        trades.add(PLUMBING)
        pipe_scope = service + ' ' + _primary_text(fields.get('Service Size / Configuration', ''))
        if 'PU air line' in services or _HVAC_PIPE_APPLICATION.search(pipe_scope):
            trades.add(MECHANICAL)

    assigned = item.get('authored_categories', ())
    if not assigned and item.get('source_label') == 'User-created Technical Library item':
        assigned = item.get('filter_values', {}).get('category', ())
    if not trades and not constructions:
        # An unrecognised or custom service cannot disprove its existing category.
        return list(dict.fromkeys([*previous, *(display_category(value) for value in assigned)]))
    return list(dict.fromkeys([*constructions, *(value for value in _TRADES if value in trades),
                               *(display_category(value) for value in assigned)]))
