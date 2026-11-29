"""Turn recurring supplier specification lines into directions without changing their limits."""
import re


_SNAP_PHRASES = {
    'Collars can be installed with a minimum spacing of 40mm from outer edge of one collar to the outer edge of another collar (ignoring the brackets).':
        'Leave at least 40 mm between the outer edges of adjacent collars, excluding brackets.',
    'No paint is allowed in the active area of the collar.': 'Keep paint off the active area of the collar.',
    'Paint can be applied on the collar body and brackets.': 'If painting the collar, paint only the body and brackets.',
    "Plasterbaord walls of less than 115mm need to be filled with glasswool insuation in accordance with the wall manufacture's specifications.":
        "For plasterboard walls less than 115 mm thick, fill the cavity with glasswool insulation to the wall manufacturer’s specifications.",
    'The collar can be fixed directly to the plastic wall lining.':
        'If fixing to the plastic wall lining, you may attach the collar directly to it.',
    'PVC-DWV (SC) is sandwich construction PVC pipe whereas PVC DWV which is solid wall PVC pipe.':
        'Check the pipe construction. PVC-DWV (SC) has a sandwich wall. PVC DWV has a solid wall.',
    'Where the penetration intersects, or the collar covers, the channel in the metal deck, the channel is to be filled with Snap Fire Seal FRAS 20mm beyond the outside diameter of the collar excluding the brackets.':
        'If the penetration intersects the deck channel or the collar covers it, fill the channel with '
        'Snap Fire Seal FRAS to 20 mm beyond the outside diameter of the collar, excluding the brackets.',
}
_SNAP_SEAL = re.compile(r'Annular gap between (the (?:wall|top of the slab) and the pipe) needs to be sealed with ')

# Match only the start of a specification, retaining the unfixed part verbatim.
_BOSS_PREFIXES = (
    (r'(?:The system includes a )?((?:\d+(?:\.\d+)? mm )?BOSS MaxiCollar™) installed (?:on|to) ', r'Fit the \1 to '),
    (r'((?:\d+ layers? of )?BOSS (?:UniWrap™|PWP Pipe Wrap)) installed (?:on|to) ', r'Fit \1 to '),
    (r'((?:BOSS )?Fire(?:Mastic-[\w-]+|Silicone-EMA)™ [Ss]ealant)(?: installed)? (?=\d|in |to |around |on )', r'Apply \1 '),
    (r'Sealant(?: installed)? (?=\d|in |to |around )', 'Apply sealant '),
    (r'Installed in min (\d+(?:\.\d+)? mm) thick walls', r'Use walls at least \1 thick'),
    (r'(\d+(?:\.\d+)?)\s*mm of Thermal Defence Wrap each side of the wall', r'Fit \1 mm of Thermal Defence Wrap on each side of the wall'),
    (r'(P\d+-MAK Wrap™) (\d+(?:\.\d+)? mm) to both sides', r'Fit \2 of \1 on both sides'),
    (r'UniWrap™ installed over ', 'Fit UniWrap™ over '),
    (r'Cable installed in (a [\d.]+ mm x [\d.]+ mm aperture)', r'Install the cable in \1'),
    (r'(\d+ layers? of BOSS UniWrap™ or BOSS PWP Pipe Wrap) (?=flush|mid-depth)', r'Fit \1 '),
    (r'(\d+\s*-\s*\d+ mm) lagging\.', r'Use \1 lagging.'),
    (r'Aperture up to ([\d.]+ mm x [\d.]+ mm) with ', r'Limit the aperture to \1. Fit '),
    (r'Up to ([\d.]+ mm) (uPVC(?: DWV)?|HDPE|PP/PPR) pipe with ', r'Use \2 pipe up to \1 with '),
    (r'Linear gap seal up to (\d+ mm) wide, with ', r'Limit the linear gap seal to \1 wide. Use '),
    (r'Thermal Defence Wrap on the top side of the floor with ', 'Fit Thermal Defence Wrap on the top side of the floor with '),
    (r'BOSS FireMastic-300™ sealant is used to the (unexposed|top) side and BOSS FireMastic-HPE™ sealant is used to the (exposed side|underside)',
     r'Apply BOSS FireMastic-300™ sealant to the \1 side and BOSS FireMastic-HPE™ sealant to the \2'),
    (r'The system also includes a (\d+ mm) deep infill friction fitted stone wool insulation, centrally located in the annular gap through the floor system',
     r'Friction-fit a \1 deep stone wool insulation infill centrally in the annular gap through the floor'),
    (r'Localised build-up: As required\b', 'Provide local build-up where required'),
    (r'Localised build-up: Yes\b', 'Provide local build-up'),
    (r'Build-up requirements: As required\b', 'Provide local build-up where required'),
    (r'Additional requirements: Tested (Uncapped/Capped|Capped/Uncapped|Uncapped/Uncapped|Capped/Capped)\b',
     r'Check the pipe ends against the tested \1 configuration'),
    (r'Additional requirements: Please refer to the referenced report and the BOSS MaxiCollar TDS to determine the appropriate collar sizes for the relevant pipe diameter',
     'Select the collar size for the pipe diameter using the assessment and BOSS MaxiCollar technical data sheet'),
    (r'Additional requirements: Where a build up is required, a (\d+ mm x \d+ mm) fillet of ([^.\n]+) is to be applied around the build-up piece',
     r'If local build-up is required, apply a \1 fillet of \2 around the build-up piece'),
    (r'Framed systems - Cavity to be filled with ', 'For framed systems, fill the cavity with '),
)
_BOSS_RULES = tuple((re.compile(r'^' + pattern, re.M), replacement) for pattern, replacement in _BOSS_PREFIXES)
_BUILD_UP = (
    'Build-up requirements: To achieve the necessary thickness and FRL rating of the originally tested substrate, '
    'the separating element can be built-up on one or both sides by using '
)

_PROMAT_PREFIXES = (
    (r'Annular gap: Width: (?=\d)', 'Allow an annular gap of '),
    (r'Annular gap: Seal ', 'Seal '),
    (r'Maximum opening: (?=\d|[øØ])', 'Limit the opening to '),
    (r'Collar: (?=PROMA)', 'Fit the '),
    (r'Service wrap: (?=PROMA)', 'Fit '),
    (r'Sealing: (?=PROMA)', 'Apply '),
    (r'(?:Sealing: )?Fixings: (?=PROMA|Steel |Threaded |Screws |Anchors? )', 'Use '),
    (r'(?:Sealing: )?Location: Wall - both sides\b', 'Install on both wall faces'),
    (r'(?:Sealing: )?Location: Wall - cent(?:er|re)\b', 'Centre the installation in the wall'),
    (r'Location: Ceiling - bottomside\b', 'Install on the underside of the ceiling'),
)
# Promat sometimes supplies several labelled specifications in one sentence.
_PROMAT_RULES = tuple((re.compile(r'(^|[.,;][ \t]+)' + pattern, re.M), replacement)
                      for pattern, replacement in _PROMAT_PREFIXES)

_TRAFALGAR_OPENING = re.compile(
    r'\bThe ([^.,;\n]{1,100}) oversized penetration through ([^.,;\n]{1,90}) is covered with '
    r'((?:60\s*mm )?Maxilite) overlapping the opening by ((?:at least )?100\s*mm)\.')
_TRAFALGAR_PHRASES = {
    "The opening is framed with studs and lined with plasterboard in accordance with the wall manufacturer's framing instructions.":
        "Frame the opening with studs and line it with plasterboard to the wall manufacturer’s framing instructions.",
    'FyreSTRAP is backfilled with FyrePEX HP up to 50mm depth and secured with an M6 x 50mm masonry anchor on each side.':
        'Backfill FyreSTRAP with FyrePEX HP up to 50 mm deep. Secure it with an M6 × 50 mm masonry anchor on each side.',
    'The board perimeter has a 15 x 15mm FyreFLEX fillet and 10g x 100mm plasterboard screws at 200mm centres.':
        'Fix the board perimeter with 10g × 100 mm plasterboard screws at 200 mm centres. Apply a 15 × 15 mm FyreFLEX fillet around the perimeter.',
    'The Maxilite perimeter has a 15 x 15mm FyreFLEX fillet and 10g x 100mm plasterboard screws at 200mm centres.':
        'Fix the Maxilite perimeter with 10g × 100 mm plasterboard screws at 200 mm centres. Apply a 15 × 15 mm FyreFLEX fillet around the perimeter.',
}


def installation_wording(text, manufacturer):
    if manufacturer == 'Snap' or manufacturer == 'Snap Fire Systems':
        for phrase, instruction in _SNAP_PHRASES.items():
            text = text.replace(phrase, instruction)
        return _SNAP_SEAL.sub(r'Seal the annular gap between \1 with ', text)
    if manufacturer == 'BOSS':
        text = text.replace(_BUILD_UP, 'If needed to achieve the tested substrate thickness and FRL, '
                            'build up one or both sides with ')
        for pattern, replacement in _BOSS_RULES:
            text = pattern.sub(replacement, text)
    elif manufacturer == 'Promat':
        for pattern, replacement in _PROMAT_RULES:
            text = pattern.sub(lambda m: ('. ' if m[1] else '') + replacement, text)
    elif manufacturer == 'Trafalgar':
        text = _TRAFALGAR_OPENING.sub(r'Cover the oversized opening for \1 through \2 with \3. Overlap the opening by \4.', text)
        for phrase, instruction in _TRAFALGAR_PHRASES.items():
            text = text.replace(phrase, instruction)
    return text
