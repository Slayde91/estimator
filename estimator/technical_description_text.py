"""Join physical PDF lines in descriptions, retaining lists and specification rows."""
import re


DESCRIPTION_FIELDS = {'Service Size / Configuration', 'Service', 'Service Wrap', 'Local Protection',
                      'Seal Depth / Fillet Size', 'Maximum Opening Size', 'Max. Opening Size', 'Collar'}
_ITEM = re.compile(r'^(?:[•●▪◦*+]|[-–](?=\s)|\(?\d{1,2}[.)](?=\s)|\([A-Za-z]\)\s|[A-Za-z][.)]\s)')
_LABEL = re.compile(r'^(?:[\w /().-]{1,35}:|(?:and|or|and/or)[.:,]?$)', re.I)
_ROW = re.compile(r'^(?:(?:NB|DN)\s*\d+\s+(?:OD|WT)|\d+(?:\.\d+)?\s*(?:NB\s+OD|(?:mm\s+)?(?:WT|OD)\s*\d))', re.I)
_OPEN_END = re.compile(r'(?:\b(?:and|or|with|per|a|an|the|between|under|to|of|in|up|shall|than|'
                       r'minimum|maximum|not|either|from|each|both)|[×,(])$', re.I)
_ABBREVIATION = re.compile(r'\b(?:nom|min|max|approx)\.$', re.I)
_UNIT = re.compile(r'^(?:mm\b|mm[²³23]\b|kg\b|OD\b|ID\b|WT\b|×|\))')
_MODEL_CONTINUATION = re.compile(r'^(?:NexTimber\b|FIREFLYSpan\b|Vesda microducts\b)')
_CONFIG_FRAGMENT = re.compile(
    r'^(?:(?:\(item\s+\d+\)\s*)?empty or(?:$| (?:may contain|filled with)\b)|'
    r'\((?:[\dØ]|nom\b|max\b|min\b|OD\b|ID\b|WT\b|total service OD\b)|'
    r'(?:\d+F\s+)?(?:TPS\s+Electrical\s+|Electrical\s+|Comms\s+|Fibre Optic\s+|'
    r'Communication\s+|Alarm\s+|Power\s+)?Cables?\b|Single Core\b|\d+C(?:\+E)?\b|'
    r'LSZH-(?:SM|MM)\b|(?:Rubber\s+)?Insulation\b|Lagging thickness\b|Pair Coil\b)', re.I)
_CONFIG_OPEN_END = re.compile(
    r'(?:\b(?:wall(?: thickness)?|outer diameter|copper pair|nitrile|\d+C\+E|standard|'
    r'these|PVC insulated|standard configuration|thickness range|\d+F|\d+\s*[x×])|'
    r'\d+\s*/\s*\d+|Ø)$', re.I)
_CONFIG_DEPENDENT = re.compile(
    r'^(?:of|to|up to|from|with|filled with|each|any or|consisting of|thickness|mixed|'
    r'(?:DN|NB)\s*\d+)\b', re.I)
_WRAPPED_SERVICE_PHRASES = (
    (re.compile(r'\bDN\s*\d+$', re.I), re.compile(r'^Rehau pipe\b', re.I)),
    (re.compile(r'\buPVC(?: Pressure)?$', re.I), re.compile(r'^(?:Pressure )?Pipe PVC Class\b', re.I)),
    (re.compile(r'\buPVC Pipe$', re.I), re.compile(r'^\(Pressure Pipe\b', re.I)),
    (re.compile(r'\bmm thick$', re.I), re.compile(r'^CLPE foam insulation\b', re.I)),
)
_PIPE_APPLICATION = re.compile(r'(\d+(?:\.\d+)?\s*mm)\s*\n\s*(Retrofit|Cast In) - (Stack|Floor Waste)', re.I)
_AIRCON_BUNDLE = re.compile(
    r'Aircon Bundle\. (?P<size>\d+/\d+-\d+/\d+) FR Paircoil \+ (?P<drain>\d+)\s*mm uPVC '
    r'\+ (?P<tps>\d+)\s*x\s*TPS \+ (?P<cat>\d+)\s*x\s*CAT6'
    r"(?:\s*\n\s*[øØ]\s*'?(?P=size)'?)?(?:\s*\n\s*Existing insulation: (?P<insulation>[^\n]+))?", re.I)


def _selector_configuration(value):
    """Recombine selector fields that describe the same service in separate paragraphs."""
    application = _PIPE_APPLICATION.fullmatch(value)
    if application:
        kind = application[2].lower().replace(' ', '-')
        return f'{application[1]} {kind} {application[3].lower()}.'
    bundle = _AIRCON_BUNDLE.fullmatch(value)
    if bundle:
        description = (f"Aircon bundle with {bundle['size']} FR paircoil, {bundle['drain']} mm uPVC, "
                       f"{bundle['tps']} × TPS and {bundle['cat']} × CAT6.")
        insulation = bundle['insulation']
        if insulation:
            insulation = insulation.replace('K -Flex', 'K-Flex').rstrip('.')
            insulation = re.sub(r'^None (?=Armaflex\b)', 'none, ', insulation)
            insulation = re.sub(r'^Combustible insulation (?=Armaflex\b)', 'combustible insulation, ', insulation)
            description += f' Existing insulation: {insulation}.'
        return description
    diameter = re.fullmatch(r'([^\n]+)\n\s*\n(?:[øØ]\s*|Diameter:\s*)([^\n]+)', value)
    if diameter:
        size = re.sub(r'^Up to\b', 'up to', diameter[2])
        return f"{diameter[1].rstrip('.')}. Diameter: {size.rstrip('.')}."
    return value


def _configuration_continues(previous, line):
    if (_ITEM.match(line) or _ROW.match(line) or _ROW.match(previous)
            or previous.endswith((':', ';')) or _LABEL.fullmatch(previous)
            or line.casefold().rstrip('.,:') in {'and', 'or', 'and/or'}):
        return False
    if previous.endswith(('.', '!', '?')):
        # A parenthesised dimension can qualify a service even after a full stop.
        return bool(_ABBREVIATION.search(previous) or re.match(r'^\(\d+\s*mm\b', line, re.I))
    if _LABEL.match(line):
        return bool(line.casefold().startswith('empty or ') or _CONFIG_DEPENDENT.match(line)
                    or _OPEN_END.search(previous) or previous.count('(') > previous.count(')'))
    if previous.endswith('+'):
        return line[0].isdigit() or line.startswith('(')
    if (re.search(r'\b\d+(?:\.\d+)?\s*mm(?:\s*\(nom\.\))?$', previous, re.I)
            and re.match(r'^(?:Nitrile|CLPE|XLPE|Thermobreak|Thermotec)\b', line, re.I)):
        return True
    return bool(_CONFIG_FRAGMENT.match(line) or _CONFIG_OPEN_END.search(previous)
                or any(end.search(previous) and start.match(line) for end, start in _WRAPPED_SERVICE_PHRASES))


def flow_description(value, *, service_configuration=False):
    if service_configuration and ('\n' in value or value.startswith('Aircon Bundle.')):
        value = _selector_configuration(value).replace(':.\n', ':\n')
    if '\n' not in value:
        return value
    lines = []
    for line in value.split('\n'):
        line = line.strip()
        previous = lines[-1] if lines else ''
        if previous and line and service_configuration and _configuration_continues(previous, line):
            lines[-1] += ' ' + line
            continue
        if (not previous or not line or _ITEM.match(line) or _LABEL.match(line)
                or _ROW.match(line) or _ROW.match(previous) or previous.endswith((':', ';', '+'))
                or _LABEL.fullmatch(previous)):
            lines.append(line)
            continue
        # A physical line can break in a hyphenated word, unit, bracketed set
        # of dimensions or ordinary noun phrase. Keep paragraph/alternative
        # boundaries and independently labelled or numbered specifications.
        if re.search(r'[a-zA-Z]-$', previous) and line[0].isalpha():
            lines[-1] += line
        elif (previous.count('(') > previous.count(')') or previous.count('{') > previous.count('}')
              or _OPEN_END.search(previous) or _ABBREVIATION.search(previous)
              or (not previous.endswith(('.', '!', '?')) and (
                  line[0].islower() or _UNIT.match(line) or _MODEL_CONTINUATION.match(line)))):
            lines[-1] += ' ' + line
        else:
            lines.append(line)
    result = '\n'.join(lines)
    if service_configuration:
        # These complete sentences qualify the same service description. A
        # bullet list or an OR group retains its paragraph boundaries.
        paragraphs = [part for part in result.splitlines() if part]
        if len(paragraphs) > 1 and all(not _ITEM.match(p) and p.casefold() not in {'or', 'and', 'and/or'}
                                       for p in paragraphs):
            result = re.sub(r'(?<=[.!?])\n+\s*(?=(?:The pipe socket|Any ratio of D2|'
                            r'Service installed against |Spacing between the lagged pipes)\b)', ' ', result)
            result = re.sub(r'(with(?:out)? cable tray)\n+\s*(?=Any ratio of D2\b)', r'\1. ', result, flags=re.I)
    return result
