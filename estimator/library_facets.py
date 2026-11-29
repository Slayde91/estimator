"""Deterministic discovery facets from reviewed service and rating fields.

Facets locate records, not design approvals. Conditions and source row pairings
remain in the detail. Installation prose and supporting-wall ratings are not
used as evidence of a penetrant or its performance.
"""
import re

from .technical_rating_summary import summarize_ratings
from .technical_table_navigation import field_tables
from .library_opening_types import OPENING_TYPES

CATEGORIES = ('Electrical & Communications', 'Mechanical', 'HVAC',
              'Plumbing & Hydraulic', 'Structural Steel', 'Access Panel',
              'Blank Seal', 'Bulkheads', 'Linear Joints', 'Movement Joints',
              'Structural Timber')
MOVED_SERVICE_CATEGORIES = frozenset({'Access Panel', 'Blank Seal', 'Linear Joints',
                                    'Movement Joints', 'Structural Steel', 'Structural Timber'})
SERVICES = ('N/A', 'Busbar Trunking', 'Cable Bundles',
            'Cable Trays', 'Coaxial Cables', 'Conduits', 'D1 Power Cables',
            'D2 Comms Cables', 'Data Cables',
            'Downlights', 'Fibre Optic', 'Fire Dampers', 'Fire Resistant Cables',
            'Flexible Ducts', 'Lagged Copper Pipes',
            'Lagged Steel Pipes', 'Mixed Services',
            'Pair Coils', 'uPVC pipe', 'uPVC floorwaste',
            'PEX pipe', 'HDPE pipe', 'Power Cables', 'Single Cables',
            'TPS & Fire Alarm Cables', 'Copper Pipes', 'Steel Pipes',
            'Air Transfer Grilles', 'Communications Cables', 'Wall Sockets')
# Descriptive subtypes share existing calculator groups, never source approval.
PLASTIC_PIPE_TYPES = ('uPVC pipe', 'uPVC floorwaste', 'PEX pipe', 'HDPE pipe')
UNLAGGED_PIPE_TYPES = ('Copper Pipes', 'Steel Pipes')
LAGGED_PIPE_TYPES = ('Lagged Copper Pipes', 'Lagged Steel Pipes')
FRLS = ('-/60/60', '-/90/90', '-/120/120', '-/180/180', '-/240/240')
HIDDEN_FRLS = {'-/120/0', '-/180/80', 'N/A', 'Not specified'}
SERVICE_ALIASES = {'mixed service bundle': 'Mixed Services',
                   'multi-service bundle': 'Mixed Services',
                   'mixed services': 'Mixed Services',
                   'pair coil bundle': 'Pair Coils',
                   'pair coil bundles': 'Pair Coils',
                   'pair coils': 'Pair Coils'}
# Directional discovery only: these explicitly typed historic bundles fit the
# new general cable labels. Keep their original tokens, text and calculator K.
SERVICE_DISCOVERY_GENERALIZATIONS = {
    'data cable bundles': 'Data Cables',
    'power cable bundles': 'Power Cables',
    'tps & fire alarm cable bundles': 'TPS & Fire Alarm Cables',
}
HIDDEN_SERVICES = {'Floor/Deck Boxes', 'Downlight Box'}
FACETS = {'type': ('Type', OPENING_TYPES), 'category': ('Category', CATEGORIES), 'services': ('Services', SERVICES),
          'frl': ('FRL', FRLS)}


def _key(value):
    return re.sub(r'\s+', ' ', value).strip().casefold().translate(
        str.maketrans({c: '-' for c in '‐‑‒–—−'}))


# A descriptor attached to a pipe or duct identifies that component, even
# when another part of the same service description mentions cables.
_CABLE_DESCRIPTOR = r'(?:data|comm(?:unication)?s?|cat\s?[3-8][ae]?|tps|fire[- ]alarm|power)'
_NON_CABLE_NOUN = r'(?:pipes?|conduits?|ducts?|floor\s?wastes?)'
_NON_CABLE_DESCRIPTION = re.compile(
    rf'\b{_CABLE_DESCRIPTOR}[ -]+{_NON_CABLE_NOUN}\b|'
    rf'\b{_NON_CABLE_NOUN}\s*[-:]\s*{_CABLE_DESCRIPTOR}\b(?=\s*(?:$|[,;.]|\b(?:and|with)\b))')


def cable_evidence_text(text):
    return _NON_CABLE_DESCRIPTION.sub(';', text)


UNWRAPPED_RATING = re.compile(r'\bwithout\s+(?:the\s+)?(?:T\s*Wrap|Servo\s*wrap)\b', re.I)


def _rating_column(column, *, include_unwrapped=True):
    return bool(re.match(r'^(?:source |blank seal )?frl(?:\b|_)', _key(column))) and (
        include_unwrapped or not UNWRAPPED_RATING.search(column))


def _inapplicable_rating_text(value):
    lower = value.casefold()
    return ('applicability' in lower and 'not established' in lower
            or 'related source ratings only' in lower)


def scoped_rating_cells(field, fields, *, include_unwrapped=True):
    """Read only linked, applicable FRL columns/rows, including middle ratings.

Older diagram reviews preserve entire source tables even when only one row or
column applies. Their generated scope is authoritative for selecting cells;
an unresolved related table is never promoted to an entry's rating.
"""
    by_label = {f['label']: f for f in fields}
    value = field.get('value', '')
    scope = re.compile(
        r'(?:observed source service ratings|matched source barrier row|source substrate alternatives) '
        r'\((Service Size / Configuration|Barrier Construction) table ([1-9][0-9]*)(.*?)\)'
        r'(?=\.|:)', re.I)
    scopes = list(scope.finditer(value))
    cells = []
    for link in field.get('table_links', []):
        target = by_label.get(link['field'], {})
        tables = field_tables(target)
        index = link['table_index']
        if not 0 <= index < len(tables):
            continue
        table = tables[index]
        columns = [n for n, c in enumerate(table['columns']) if _rating_column(c, include_unwrapped=include_unwrapped)]
        matching = [s for s in scopes if s[1] == link['field'] and int(s[2]) == index + 1]
        # Source-review prose explicitly marks other tables as non-applicable.
        marker = f"{link['field']} table {index + 1}"
        if any(marker in paragraph and _inapplicable_rating_text(paragraph)
               for paragraph in re.split(r'\n\s*\n', value)):
            continue
        if not matching:
            # Generated attribution with an unrecognised scope is not permission
            # to consume every retained source alternative.
            if 'source' in value.casefold() and 'table ' in value.casefold():
                continue
            matching = [None]
        for match in matching:
            rows, selected = table['rows'], columns
            condition = match[3].strip() if match else ''
            if condition.startswith('(') and condition.endswith(')'):
                selected = [n for n in columns if _key(table['columns'][n]) == _key(condition[1:-1])]
            elif condition.startswith('; '):
                condition = condition[2:]
                if _rating_column(condition):
                    selected = [n for n in columns if _key(table['columns'][n]) == _key(condition)]
                else:
                    requirements = [part.partition(': ') for part in condition.split('; ')]
                    if any(not sep for _, sep, _ in requirements):
                        continue
                    indices = [next((n for n, c in enumerate(table['columns']) if _key(c) == _key(name)), -1)
                               for name, _, _ in requirements]
                    if -1 in indices:
                        continue
                    rows = [row for row in rows if all(_key(row[n]) == _key(req[2])
                                                       for n, req in zip(indices, requirements))]
            elif condition:
                continue
            cells.extend(row[n] for row in rows for n in selected)
    return cells


def frl_values(item, *, include_unwrapped=True):
    values = []
    for field in item.get('fields', []):
        if field['label'] not in {'FRL', 'Blank Seal FRL'}:
            continue
        # A retained source summary can name ratings while expressly stating
        # that the table does not establish applicability to this entry.
        for paragraph in re.split(r'\n\s*\n', field.get('value', '')):
            if _inapplicable_rating_text(paragraph):
                continue
            if not include_unwrapped:
                # Inline alternate: "-/180/120 (-/180/90 without TWrap)".
                # Separate attributed summaries retain their full table scope.
                paragraph = re.sub(r'\([^()]*\)', lambda m: '' if UNWRAPPED_RATING.search(m[0])
                                   and not re.search(r'\btable\s+\d', m[0], re.I) else m[0], paragraph)
                if UNWRAPPED_RATING.search(paragraph):
                    continue
            values.append(paragraph)
        values.extend(scoped_rating_cells(field, item['fields'], include_unwrapped=include_unwrapped))
        for table in field_tables(field):
            values.extend(row[n] for row in table['rows'] for n, c in enumerate(table['columns'])
                          if _rating_column(c, include_unwrapped=include_unwrapped))
    # Configuration tables without navigation are common in older imports.
    # Barrier tables require an explicit rating-field link and are never scanned
    # indiscriminately: they can state only the supporting element's capacity.
    for field in item.get('fields', []):
        if field['label'] != 'Service Size / Configuration':
            continue
        linked = any(link['field'] == field['label'] for f in item['fields']
                     if f['label'] in {'FRL', 'Blank Seal FRL'} for link in f.get('table_links', []))
        if not linked:
            for table in field_tables(field):
                values.extend(row[n] for row in table['rows'] for n, c in enumerate(table['columns'])
                              if _rating_column(c, include_unwrapped=include_unwrapped))
    # Two legacy selector spellings omit one separator, not a duration.
    # Preserve their displayed source strings; normalize only the facet token.
    normalized = [re.sub(r'^\s*-\s*(\d+)\s*/\s*(\d+)', r'-/\1/\2',
                         re.sub(r'^\s*/(?=\d+\s*/)', '-/', v)) for v in values]
    ratings = set(summarize_ratings(normalized)['ratings'])
    if any(_key(v) in {'n/a', 'not applicable'} for v in values):
        ratings.add('N/A')
    if not ratings:
        reserved = any(f['label'] == 'Service' and _key(f['value']) == 'blank for future use'
                       for f in item.get('fields', []))
        ratings.add('N/A' if reserved else 'Not specified')
    return sorted(ratings, key=lambda r: (r in {'N/A', 'Not specified'}, tuple(-1 if p == '-' else int(p)
                  for p in r.split('/')) if r not in {'N/A', 'Not specified'} else (), r))


def service_values(item):
    fields = {f['label']: f for f in item.get('fields', [])}
    service = fields.get('Service', {}).get('value', '')
    configuration = fields.get('Service Size / Configuration', {})
    # Service identity and size describe penetrants. Do not scan fixings, wraps,
    # installation instructions, captions or substrate names for service words.
    chunks = [service, configuration.get('value', '')]
    # A retained diagram can include services belonging to other selector rows.
    # Only enumerate its service columns for an explicitly multi-service entry.
    enumerate_services = bool(re.search(r'table of services|mixed service|multi.service', _key(service)))
    for table in field_tables(configuration) if enumerate_services else []:
        indices = [n for n, c in enumerate(table['columns']) if _key(c) in {
            'service type', 'service detail', 'service size / configuration',
            'service size / condition', 'service configuration', 'service (purlin size)'}]
        chunks.extend(row[n] for row in table['rows'] for n in indices)
    text = _key(' '.join(chunks))
    installation = _key(fields.get('Installation Type', {}).get('value', ''))
    products = _key(fields.get('System Products', {}).get('value', ''))
    result = set()
    def has(pattern):
        return bool(re.search(pattern, text))
    def add(name, pattern):
        if has(pattern): result.add(name)
    add('Access Panel', r'access panel')
    if 'fire rated access panels' in [_key(v) for v in item.get('filter_values', {}).get('trafalgar_category', [])]:
        result.add('Access Panel')
    if 'blank seal' in installation or 'aperture seal' in installation or has(r'blank (?:opening|hole|for future)|redundant penetrations|patch repair'):
        result.add('Blank Seal')
    if re.search(r'bulkhead|box.?out|vertical riser|floor/ceiling system|top of service shaft|batt barrier', installation):
        result.add('Blank Seal')
    if 'linear' in installation: result.add('Linear Joints')
    add('Linear Joints', r'linear (?:joint|gap)')
    add('Movement Joints', r'control joint|movement joint|expansion joint')
    add('Busbar Trunking', r'bus.?bar')
    add('Cable Trays', r'cable tray')
    add('Conduits', r'conduit')
    add('Coaxial Cables', r'coax|\brg\s?6\b')
    add('D1 Power Cables', r'\bd1\b')
    add('D2 Comms Cables', r'\bd2\b')
    add('Fibre Optic', r'fibre.?optic|optic(?:al)? fibre|optic fibre')
    add('Fire Resistant Cables', r'fire.?resistant|fire.?rated cable|cables - fire\b|fire cables')
    add('Downlight Box', r'downlight box')
    add('Downlights', r'downlights?\b')
    add('Junction Box', r'junction box')
    add('Fire Dampers', r'\bdamper')
    add('Flexible Ducts', r'flexible (?:aluminium )?duct|flexi.?duct')
    add('Mixed Services', r'mixed service|table of services|multi.service block')
    add('Mixed Services', r'mixed (?:service|cable and lagged copper pipe) bundle')
    add('Mixed Services', r'multi(?:ple)?[ -]service bundle')
    pair = has(r'pair.?coil|air.?con|airco system|twin air-con')
    bundle = has(r'bundle|\b[2-9][0-9]*\s*[×x]\s*(?:cat|rg|optic)|\bbundles')
    if pair:
        result.add('Pair Coils')
    cable_text = cable_evidence_text(text)
    def cable_has(pattern):
        return bool(re.search(pattern, cable_text))
    data = cable_has(r'\bcat\s?[5-7]|data|comm(?:unication)?s?\b')
    power = cable_has(r'power|electri(?:c|cal)|aluminium cable|cables - aluminium|\btps\b|twin and earth|\b[234]c\s*\+\s*e')
    if cable_has(r'\bcables?\b|\bcat\s?[5-7]|\brg6\b'):
        if cable_has(r'\b(?:data|communications?|comms|cat\s?[5-7][a-z]?)\s+cables?\b|\bcables?\s*[-,:]\s*(?:data|communications?|comms)\b'):
            result.add('Data Cables')
        if bundle:
            result.add('Cable Bundles')
            if data: result.add('Data Cable Bundles')
            if power: result.add('Power Cable Bundles')
        if power: result.add('Power Cables')
        if data and not bundle and not cable_has(r'\bd2\b') and cable_has(r'data|\bcat\s?[5-7]|communication cables'):
            result.add('Communications Cables')
        if cable_has(r'\btps\b|fire alarm|alarm / fire|alarm cable'):
            if cable_has(r'\b(?:tps|fire[- ]alarm|alarm)\s+cables?\b|\bcables?\s*[-,:]\s*(?:tps|fire[- ]alarm|alarm)\b'):
                result.add('TPS & Fire Alarm Cables')
            result.add('TPS & Fire Alarm Cable Bundles' if bundle or has(r'cables\b') else 'Single Cables')
        if has(r'\bsingle cable|\b1\s*[×x]\s.*cable|\b1 of,|\bone of,'):
            result.add('Single Cables')
        if not result.intersection({'Power Cables', 'Fibre Optic', 'Coaxial Cables', 'D1 Power Cables',
                                   'D2 Comms Cables', 'Fire Resistant Cables', 'Cable Bundles',
                                   'TPS & Fire Alarm Cable Bundles', 'Single Cables'}):
            result.add('Communications Cables' if data else 'Single Cables')
    plastic = has(r'plastic pipe|\b[uc]?pvc\b|pvc-u|\b[hc]dpe\b|\bpe[x-]|\bpp(?:-md)?\b|raupiano|dblue|polybutylene|pu air line')
    pipe = has(r'\bpipes?\b|metal, (?:copper|steel)|beverage python|drinks python|beer line|gas line|pu air line|floor\s*waste|pe/al/pex')
    if plastic and pipe: result.add('Plastic Pipes')
    if pipe and not pair:
        # Cable insulation and fire-protection wrap do not mean a lagged pipe.
        lagged = has(r'lagged|lagging|pipes - insulated|insulated (?:beer|gas|pipe)|nitrile|(?:rubber|foam) insulation|pipe insulation|insulation.*pipe')
        if lagged: result.add('Lagged Pipes')
        elif not plastic: result.add('Unlagged Pipes')
    # Keep historical broad tokens searchable. A broad imported Plastic Pipes
    # or Lagged Pipes token cannot establish a material or insulation subtype.
    # Read only the already-scoped service/configuration source text above.
    if has(r'\b(?:upvc|pvc-u)\s+floor\s*waste\b|\bfloor\s*waste\s*[-,:]\s*(?:upvc|pvc-u)\b'):
        result.add('uPVC floorwaste')
    for material, label in ((r'(?:upvc|pvc-u)', 'uPVC pipe'),
                            (r'(?:pex|pe-x)', 'PEX pipe'), ('hdpe', 'HDPE pipe')):
        if has(rf'\b{material}\s+pipes?\b|\bpipes?\s*[-,:]\s*{material}\b'):
            result.add(label)
    if pipe and not pair:
        for material, plain, insulated in (
                ('copper', 'Copper Pipes', 'Lagged Copper Pipes'),
                ('steel', 'Steel Pipes', 'Lagged Steel Pipes')):
            # Pair a material with its pipe identity, not adjacent cables,
            # supporting steel, or another component of a mixed service.
            material_pipe = rf'\b{material}\s+pipes?\b|\bpipes?\s*-?\s*{material}\b|\bmetal,\s*{material}\b'
            if has(material_pipe):
                if has(rf'\b(?:lagged|insulated)\s+{material}\s+pipes?\b'):
                    result.add(insulated)
                elif not lagged or has(rf'\b(?:unlagged|uninsulated)\s+{material}\s+pipes?\b'):
                    result.add(plain)
                elif (not enumerate_services and not has(r'mixed|multi.service|\bcables?\b')
                      and not has(r'\bunlagged\b|\buninsulated\b|without (?:pipe )?insulation')
                      and not has(r'\b(?:plastic|upvc|pvc-u|hdpe|pex|pe-x)\s+pipes?\b|\bconduits?\b|\bfloor\s*waste\b')
                      and not has(rf'\b{"steel" if material == "copper" else "copper"}\b')):
                    # A single pipe's explicitly described insulation can be
                    # in its size/configuration field rather than its name.
                    result.add(insulated)
    add('Structural Steel', r'structural elements - steel|steel.*beam|\bub beam|\bpurlin|threaded rod|steel plate')
    add('Structural Timber', r'timber (?:joist|post)|glulam|structural elements - timber')
    if has(r'timber purlin'):
        result.discard('Structural Steel')
        result.add('Structural Timber')
    if has(r'structural elements'):
        if has(r'\b(?:ub|uc|shs|rhs|chs|ea)\b|[0-9](?:ub|uc)[0-9]'):
            result.add('Structural Steel')
        if has(r'kiwlia|kwila|lvl|timber'):
            result.add('Structural Timber')
    add('Movement Joints', r'fireflyspan')
    add('Smoke Sampling Tubes', r'vesda|microduct')
    add('Air Transfer Grilles', r'air transfer grille')
    add('Floor/Deck Boxes', r'floor/deck box')
    add('Wall Sockets', r'wall socket')
    if not result and ('access' in products or 'fyreshield' in products or 'fyreframe' in products):
        result.add('Access Panel')
    return sorted(result)


def category_values(item, services):
    result = set()
    for service in services:
        if service in {'Access Panel', 'Structural Steel', 'Structural Timber'}: result.add(service)
        elif service in {'Blank Seal', 'Linear Joints', 'Movement Joints'}: result.add('Blank Seal')
        elif service in {'Pair Coil Bundle', 'Pair Coils', 'Fire Dampers', 'Flexible Ducts', 'Air Transfer Grilles'}: result.add('HVAC')
        elif service in {'Lagged Pipes', 'Unlagged Pipes', 'Plastic Pipes', 'Water Valves and Tap Sets',
                         *PLASTIC_PIPE_TYPES, *UNLAGGED_PIPE_TYPES, *LAGGED_PIPE_TYPES}: result.add('Plumbing & Hydraulic')
        elif service in {'Mixed Services', 'Mixed Service Bundle', 'Multi-service Bundle'}:
            result.update(('Electrical & Communications', 'Mechanical', 'Plumbing & Hydraulic'))
        else: result.add('Electrical & Communications')
    installation = _key(' '.join(f['value'] for f in item.get('fields', []) if f['label'] == 'Installation Type'))
    if re.search(r'bulkhead|box.?out|vertical riser|top of service shaft', installation):
        result.discard('Blank Seal')
        result.add('Bulkheads')
    return sorted(result)


def classify_facets(item):
    # Explicit imported selections cover source-reviewed continuation rows whose
    # service cell is merged across a page break. These are existing facet data,
    # not a guess based on neighbouring record identifiers.
    imported = item.get('filter_values', {}).get('services', [])
    services = canonical_services(service_values(item) + imported)
    services = sorted(set(services) | {SERVICE_DISCOVERY_GENERALIZATIONS[_key(value)]
                       for value in imported if _key(value) in SERVICE_DISCOVERY_GENERALIZATIONS})
    return {'category': category_values(item, services), 'services': services, 'frl': frl_values(item)}


def canonical_services(values):
    """Collapse requested discovery aliases without changing source service text."""
    return sorted({SERVICE_ALIASES.get(_key(value), value) for value in values})


def facet_options(key, observed):
    preferred = FACETS.get(key, ('', ()))[1]
    if key == 'frl':
        observed = set(observed) - HIDDEN_FRLS
    elif key == 'services':
        # New selections use the reviewed ordered list. Historical/custom
        # tokens remain on records and loaded controls supply saved fallbacks.
        return list(preferred)
    return list(preferred) + sorted(set(observed) - set(preferred), key=str.casefold)
