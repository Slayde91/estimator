"""Service assignments for the selected public Technical Library configuration."""
import re

from .library_facets import cable_evidence_text
from .technical_brand_presentation import manufacturer_names
from .technical_discovery import BOSS_SELECTOR_SOURCE, _primary_text
from .technical_table_navigation import field_tables


_CABLE = re.compile(r'\bcables?\b|\bcat\s*[3-8][ae]?\b|\bcoax\b|\brg\s*6\b|\btps\b')
_OTHER_SERVICE = re.compile(
    r'\bpipes?\b|\bconduits?\b|\bmicroducts?\b|\bdrain(?:pipe|hose)?s?\b|\btrays?\b|'
    r'\bladders?\b|pair[ -]?coil|air[ -]?con|\bhvac\b|\bducts?\b|\bfloor\s?boxes?\b|\bsockets?\b')
_EXPLICIT_CABLE_BUNDLE = re.compile(
    r'\b(?:cables?|cat\s*[3-8][ae]?|comms|communications?|tps|coax(?:ial)?)\s+bundles?\b|'
    r'\bcables?\s+(?:(?:tied|bound|strapped|grouped|bunched)\s+(?:together|(?:in(?:to)?\s+)?(?:a\s+)?bundles?)'
    r'|(?:in|per|within)\s+(?:a\s+|each\s+)?bundles?)\b|\bbundled\s+(?:[\w-]+\s+){0,3}cables?\b|'
    r'\b(?:bunch(?:es)?|group) of (?:[\w-]+\s+){0,3}cables?\b')
_SINGLE = re.compile(r'\bsingle (?:[\w-]+ ){0,2}cable\b|\b(?:1|one)\s*[×x]\s*[^,;\n]{0,70}\bcable\b')
_POWER_OUTLET_SERVICE = re.compile(
    r'(?:^|,)\s*(?:wall sockets?\s*[-–—:]\s*)?'
    r'(?:gpos?|general[ -]purpose outlets?|power outlets?|power[ -]?points?)\s*(?:,|$)')
_FYREPOWER_GPO_BOX = re.compile(r'(?:^|[,;\n])\s*•?\s*FyrePOWER GPO Box\s*(?=$|[,;\n])', re.I)
_MIXED = re.compile(r'\b(?:mixed|multiple|multi)[ -]?services?\b|\btable of services\b')
_NON_CABLE_PREFIX = re.compile(r'(?:coil|hvac|aircon|microduct|pipe|conduit|service)s?\s*$')
_INSTALLED_BUNDLE = re.compile(
    r'\bcables?\s+(?:are |is )?(?:tied|bound|strapped) (?:together|into a bundle)\b|'
    r'\bbundle the [^.\n]{0,70}\bcables?\b|'
    r'\b(?:around|between|seal|keep|for) (?:the |a )?(?:[\w-]+[- ])?cable bundles?\b|'
    r'\bcable bundles? (?:passes? through|penetrates?|penetration through|through the)\b', re.I)
_COMPOSITE = re.compile(r'\b(pe(?:x|-[rx]t?)?[ab]?)\s*[-/]\s*al\s*[-/]\s*(pex?|pe-rt)\b')
_COMPONENT_PATTERNS = (
    ('Coaxial Cables', r'\b(?:coax(?:ial)?|rg\s*6)\b'),
    ('Data Cables', r'\bcat\s*[3-8][ae]?\b|\bdata\s+cables?\b'),
    ('Communications Cables', r'\b(?:comm(?:unication)?s?|telecommunication)\s+cables?\b'),
    ('Fibre Optic', r'\b(?:fibre|fiber)\s*(?:opt(?:ic|ical)|cables?)|\boptic(?:al)?\s+(?:fibre|fiber|cables?)'),
    ('TPS & Fire Alarm Cables', r'\btps\b|\b(?:fire[ -]?)?alarm cables?\b'),
    ('Power Cables', r'\b(?:power|earth|mains|electr(?:ic|ical))\s+cables?\b|\b[234]c\s*\+\s*e\b|\btps\b'),
    ('Fire Resistant Cables', r'\bfire[ -](?:rated|resistant)\s+cables?\b|\bfiresense\s+cables?\b'),
    ('Cable Trays', r'\bcable (?:trays?|ladders?)\b'),
    ('Conduits', r'\bconduits?\b'),
    ('Pair Coils', r'\bpair[ -]?coils?\b|\bair[ -]?con bundles?\b'),
    ('HDPE pipe', r'\bhdpe\b'),
    ('CPVC pipe', r'\bc-?pvc\b'),
    ('uPVC pipe', r'(?<!c-)\b(?:u?pvc(?:-u|-dwv)?)(?:\s+(?:flexible|pressure|stack|plastic|condensate|outlet))*'
                  r'\s+(?:pipes?|dwv|drain(?:pipe)?s?|hose)\b|(?<!c-)\bu?pvc(?:\s*\+|\s*$)'),
    ('PEX pipe', r'\bpe[ -]?x(?:[ -]?[abc])?\b'),
    ('PP pipe', r'\b(?:pp[ -]?[rh]|polypropylene)\b|\bpp pipes?\b'),
    ('PU air line', r'\bpu air line\b'),
)
_COMPONENTS = [(name, re.compile(pattern)) for name, pattern in _COMPONENT_PATTERNS]
_LAGGING = re.compile(r'(?<!un)\b(?:insulat(?:ed|ion)|lagg(?:ed|ing)|nitrile|armaflex)\b')
_METAL_PIPE = re.compile(r'\b(copper|steel|iron)\s+(?:(?:sprinkler|stack|water|gas)\s+)?pipes?\b')
_OTHER_PIPE = re.compile(r'\b(?:hdpe|u?pvc|pex(?:-?[ab])?|pe-x[ab]?)\s+(?:condensate\s+|stack\s+)?pipes?\b|\bpvc dwv\b')
_CABLE_TYPES = {'Cable Bundles', 'Coaxial Cables', 'Data Cables', 'Communications Cables',
                'D1 Power Cables', 'D2 Comms Cables', 'Power Cables', 'Fibre Optic',
                'TPS & Fire Alarm Cables', 'Fire Resistant Cables', 'Single Cables'}

# Page 2 of these Trafalgar Unicorn drawings lists the services that can share
# the opening. Use only with the selector's explicit reference to that list.
_T00261 = {'Cable Bundles', 'Fibre Optic', 'Power Cables', 'TPS & Fire Alarm Cables',
           'Data Cables', 'Communications Cables', 'Single Cables'}
_APPROVED_DRAWINGS = {
    'a67ba6480663c4751add3501a61d19bd1072fb4151d6cb31a4327f72d27785e9': _T00261,
    '5305a7689b21e9eba004b6a6ce1c208ba0a0a386fa35fab914b1eef053db06b6': _T00261 | {
        'Conduits', 'uPVC pipe', 'HDPE pipe', 'PEX pipe', 'PEX-AL-PEX', 'PU air line',
        'Copper Pipes', 'Lagged Copper Pipes', 'Pair Coils'},
}
# The BOSS selector abbreviates these arrangements to a count. The service
# tables in WF-FAS190335-R1.2, pp. 63–67, explicitly describe them as bundles.
_BOSS_REPORT_BUNDLES = {
    ('cat', 'up to 38 x cat6 data cables.'),
    ('cat', 'up to 38 x cat6 data cables (50 mm diam.).'),
    ('tps', 'up to 22 × 2.5 mm², 2c+e tps power cables.'),
}


def _cable_bundle(text, combined):
    if not _CABLE.search(text):
        return False
    text = re.sub(r'\b(?:no|without|exclud(?:es?|ing))\s+(?:a\s+|any\s+)?(?:[\w-]+\s+)?cable bundles?\b', '', text)
    if _EXPLICIT_CABLE_BUNDLE.search(text):
        return True
    for match in re.finditer(r'\bbundles?\s+(?:consisting of|comprising|containing|including|of)\b', text):
        if _NON_CABLE_PREFIX.search(text[max(0, match.start() - 20):match.start()]):
            continue
        lead = text[match.end():match.end() + 125].lstrip(' ,.:\n•-')
        # A bundle of pipes, pair coils or microducts can contain a cable.
        # Follow the first named bundle member, stopping at another component.
        member = re.split(r'[;\n•]|\s+(?:with|containing|and)\s+', lead.strip(), maxsplit=1)[0]
        enumerated = re.match(r'\s*[:.]*\s*[\n•]', text[match.end():])
        if _CABLE.search(member) and not _OTHER_SERVICE.search(member) and not (combined and enumerated):
            return True
    if combined or _OTHER_SERVICE.search(text):
        return False
    # A cable count, including a maximum in one opening, does not specify the
    # arrangement. Cable-only descriptions can identify the group by shorthand.
    return bool(re.search(r'\bbundl(?:e[ds]?|ing)\b', text) and
                not re.search(r'\b(?:unbundled|without (?:a )?bundle|no bundles?|not bundled)\b', text))


def _mixed_components(text):
    names = set()
    # Decode composite layers before scanning the remaining independent pipes.
    def composite(match):
        inner, outer = match.groups()
        inner = re.sub(r'^(?:pe-?x|pex)[ab]?$', 'pex', inner)
        names.add(f'{inner}-AL-{outer}'.upper())
        return ''
    text = _COMPOSITE.sub(composite, text)
    cable_text = cable_evidence_text(text)
    for name, pattern in _COMPONENTS:
        if pattern.search(cable_text if name in _CABLE_TYPES else text):
            names.add(name)
    for part in re.split(r'[;•]|\s+\+\s+|,\s*(?=(?:up to )?\d+\s*[×x])|\s+and\s+(?=\d+\s*[×x])', text):
        for match in _METAL_PIPE.finditer(part):
            material = match[1].title()
            if _LAGGING.search(part) and not re.search(r'\b(?:bare|unlagged|uninsulated)\b', part):
                names.add(f'Lagged {material} Pipes')
            else:
                names.add('Unlagged Iron Pipes' if material == 'Iron' else f'{material} Pipes')
    return names


def reviewed_services(item, services, source_services):
    """Keep reviewed selections and reconcile them with this record's own penetrants."""
    fields = {f['label']: f for f in item.get('fields', [])}
    service = _primary_text(fields.get('Service', {}).get('value', '')).strip().casefold()
    config = fields.get('Service Size / Configuration', {})
    size = _primary_text(config.get('value', '')).strip().casefold()
    if not (service or size or field_tables(config)):
        size = _primary_text(fields.get('Assessment Scope', {}).get('value', '')).strip().casefold()
    text = '\n'.join((service, size))
    names = set(services)
    if _POWER_OUTLET_SERVICE.search(service) and manufacturer_names(item) & {'boss', 'trafalgar', 'trafalgar fire'}:
        names.add('GPO')
    # Trafalgar's selected GPO box also covers its light switch and data port configurations.
    elif (_FYREPOWER_GPO_BOX.search(fields.get('System Products', {}).get('value', ''))
          and manufacturer_names(item) & {'trafalgar', 'trafalgar fire'}):
        names.add('GPO')
    mixed = 'Mixed Services' in names or bool(_MIXED.search(text))
    if mixed:
        chunks = []
        for table in field_tables(config):
            indices = [n for n, col in enumerate(table['columns']) if col.casefold() in
                       {'service', 'service type', 'service detail', 'service configuration',
                        'service size / configuration', 'service size / condition'}]
            chunks.extend(' '.join(row[n] for n in indices) for row in table['rows'])
        if chunks:
            size += '\n' + '\n'.join(chunks).casefold()
            text = '\n'.join((service, size))

    # A multi-trade assembly can be named by its pair coil instead of "mixed".
    cable_text = re.sub(r'\bcable\s+(?:trays?|ladders?|ties?|sleeves?)\b', '', text)
    independent_pipe = (_METAL_PIPE.search(size) or _OTHER_PIPE.search(size)) and _CABLE.search(cable_text) and (
        re.search(r'[•+]|\btogether\b|\band (?:up to |one |\d)|\b(?:mixed|services?) bundle', size)
        and not re.search(r'\b(?:filled with|per (?:u?pvc )?conduit)\b', size))
    combination = mixed or independent_pipe or re.search(r'pair[ -]?coil|hvac bundle|air[ -]?con bundle', text)
    if combination:
        # The service heading may say simply "copper pipes". The selected
        # configuration establishes whether those particular pipes are lagged.
        evidence = size if _METAL_PIPE.fullmatch(service) and _METAL_PIPE.search(size) else text
        names.update(_mixed_components(evidence))
        if mixed or independent_pipe or ('Pair Coils' in names and (names & _CABLE_TYPES or _CABLE.search(text))):
            names.add('Mixed Services')
            mixed = True
    if 'Conduits' in names and re.search(r'\bu?pvc condensate pipes?\b', size):
        names.add('uPVC pipe')

    # A sleeve, tray or microduct is not itself a cable. Avoid the old fallback
    # that treated the word "cable" in a support name as a penetrating cable.
    if 'Cable Trays' in names and not _CABLE.search(re.sub(r'\bcable\s+(?:trays?|ladders?)\b', '', text)):
        names.discard('Single Cables')
    if text.strip() and not (mixed and not size and service in {'mixed services', 'mixed service'}):
        names.discard('Cable Bundles')
        # Installation text is used only to confirm the physical grouping of
        # cables already identified by the service or configuration.
        installed = _CABLE.search(cable_text) and any(
            _INSTALLED_BUNDLE.search(_primary_text(fields.get(label, {}).get('value', '')))
            for label in ('Installation Details', 'Local Protection'))
        report_bundle = (item.get('source_label') == BOSS_SELECTOR_SOURCE and
                         fields.get('Report Number', {}).get('value', '').strip() == 'WF-FAS190335-R1.2' and
                         (service, size) in _BOSS_REPORT_BUNDLES)
        if _cable_bundle(text, mixed) or installed or report_bundle:
            names.add('Cable Bundles')
    elif set(source_services) & {'Data Cable Bundles', 'Power Cable Bundles', 'TPS & Fire Alarm Cable Bundles'}:
        names.add('Cable Bundles')
    if 'Cable Bundles' in names and 'Single Cables' in names and not re.search(r'\bsingle cables?\b', text):
        names.discard('Single Cables')
    if 'Cable Bundles' not in names and not mixed and _SINGLE.search(text) and not _OTHER_SERVICE.search(text):
        names.add('Single Cables')

    if 'see diagram for approved services' in size:
        for source in item.get('sources', []):
            if source.get('page') == 2:
                names.update(_APPROVED_DRAWINGS.get(source.get('sha256'), ()))

    # D1/D2 are specific configurations. A general power/data cable does not
    # establish an Appendix D arrangement. (D2) can also label a single
    # sheathed power-cable specimen in the BOSS selector.
    for marker, typed in (('d1', 'D1 Power Cables'), ('d2', 'D2 Comms Cables')):
        if re.search(rf'\({marker}\)\s+large sheathed', text) and f'appendix {marker}' not in text:
            names.discard(typed)
    if 'D1 Power Cables' in names:
        names.add('Power Cables')
    if 'D2 Comms Cables' in names:
        names.update(('Data Cables', 'Communications Cables'))
    if names & {'Data Cables', 'Fibre Optic', 'Fibre Optic Cables'}:
        names.add('Communications Cables')
    if len(names) > 1:
        names.discard('N/A')
    return sorted(names, key=lambda name: (name != 'Mixed Services', name))
