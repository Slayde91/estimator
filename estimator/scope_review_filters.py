"""Refresh discovery menus after an approved release changes selectable records."""
from collections import defaultdict

from .library_filter_groups import grouped_filter_options, technical_report_options
from .library_substrates import substrate_options


def refresh_publication_filters(data, decisions):
    definitions = data.get('_canonical_library_filters')
    if not definitions:
        return

    discovery = data['_technical_discovery']
    visible = set(data['_visible']['technical'])
    # Reports are generated from records. Other facets also contain the shared
    # classification vocabulary used when authoring new systems.
    added = defaultdict(set)
    for key in visible.intersection(decisions):
        for facet in decisions[key].get('facets', {}):
            if facet != 'report':
                added[facet].update(discovery[key].get(facet, []))
    updated = {}
    for field in definitions:
        facet = field['key']
        if facet == 'report':
            records = (data['_technical_public_records'][key] for key in visible)
            options = technical_report_options(records, discovery)
        else:
            existing = {option['value'] for option in field['options']}
            missing = added[facet] - existing
            if not missing:
                continue
            if facet == 'substrate':
                options = substrate_options(existing | missing)
            else:
                options = [*field['options'], *({'label': v, 'value': v} for v in sorted(missing, key=str.casefold))]
                options = grouped_filter_options(facet, options)
        field['options'] = options
        # Both public schemas are copies of these definitions. Their labels
        # are shared even where a Firestopping query has a different key.
        updated[field['label']] = options
    for kind in ('technical', 'penetration'):
        for field in data['_filters'][kind]:
            if field['label'] in updated:
                field['options'] = updated[field['label']]
    for key, record in data['_records']['penetration'].items():
        refs = (link['id'] for link in data['_links']['penetration'].get(key, ()) if link['id'] in visible)
        reports = list(dict.fromkeys(value for target in refs for value in discovery[target].get('report', [])))
        if record['filter_values'].get('report', []) != reports:
            data['_records']['penetration'][key] = {
                **record, 'filter_values': {**record['filter_values'], 'report': reports}
            }
