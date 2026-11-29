"""Place reviewed installation notes alongside the operation they describe."""
import re
from .trafalgar_option_details import place_compound_note


_ROCKWOOL = ('The source marks the Rockwool-insulated configuration with an asterisk but provides no '
             'distinct Rockwool condition; the visible asterisk note only states that TWrap is required for full insulation.')

# Use complete source notes so other conditions, unselected variants and provenance
# never become unconditional instructions just because they mention the same product.
_CENTRE = 'Centre the SuperSTOPPER so it projects 30–90 mm from each wall face.'
_WRAP_FIX = ('Secure the three-sided casing TWrap with 30 × 1 × 300 mm flat steel and M6 anchors '
             '50 mm from each end and at the midpoint.')
_CHOICES = {
    'The centrally installed SuperSTOPPER projects 30–90mm from each wall face.': ('opening', _CENTRE),
    'Install the unit centrally to the wall plus Maxilite, projecting 30–90mm from each side.':
        ('opening', 'Centre the unit in the combined wall and Maxilite thickness, projecting 30–90 mm on each side.'),
    'Use 8g x 50mm flange screws.': ('flange', '8g × 50 mm flange screws'),
    'Use M6 x 50mm masonry anchors for the flange fixing.': ('flange', 'M6 × 50 mm masonry anchors'),
    'Use M6 x 50mm masonry flange fixings.': ('flange', 'M6 × 50 mm masonry fixings'),
    'Use 10g x 25mm self-tapping flange screws.': ('flange', '10g × 25 mm self-tapping flange screws'),
    'Seal wall ridges beneath the flange.': ('before flange', 'Seal wall ridges beneath the flange.'),
    'Use a 64mm stud and line the aperture with one COREX layer.':
        ('opening', 'Use a 64 mm stud and line the opening with one COREX layer.'),
    'The Maxilite patch overlaps the opening by at least 100mm.':
        ('opening', 'Overlap the opening by at least 100 mm with the Maxilite patch.'),
    'The Maxilite patch is 60mm thick and overlaps the wall opening by at least 100mm.':
        ('opening', 'Fit a 60 mm Maxilite patch with at least 100 mm overlap around the wall opening.'),
    'The source callout requires seal through the full Maxilite depth plus 20mm on each wall face.':
        ('seal', 'Seal through the full Maxilite depth plus 20 mm on each wall face.'),
    'The drawing specifies a 5–20mm service-unit annular gap.':
        ('opening', 'Leave a 5–20 mm annular gap around the unit.'),
    'The drawing specifies a 5–20mm annular gap and FyreFLEX 20mm deep on both wall faces.':
        ('seal', 'Fill the 5–20 mm annular gap with FyreFLEX to a depth of 20 mm on both wall faces.'),
    'The drawing specifies a 5–20mm service-unit annular gap; the seal extends through the wall and the Maxilite.':
        ('seal', 'Seal the 5–20 mm annular gap around the unit through the full wall and Maxilite depth.'),
    'Secure three-sided TWrap with 30 x 1 x 300mm flat steel and M6 anchors 50mm from either wrap end and at the midpoint.':
        ('wrap', _WRAP_FIX),
    'Slab-mount TWrap is three-sided. Secure it with 30 x 1 x 300 mm flat steel and M6 anchors 50 mm from either end and at the midpoint.':
        ('wrap', _WRAP_FIX),
    'The unit projects 30–90mm above the slab; install TWrap on top.':
        ('opening', 'Position the unit so it projects 30–90 mm above the slab. Install the TWrap on top.'),
    'An underside flange is not generally required.': ('flange note', 'An underside flange is not generally required.'),
    '* For starred configurations, the slab must be at least 190mm thick or the FRL is limited to -/120/120.':
        ('opening', 'For configurations marked *, use a slab at least 190 mm thick or limit the FRL to -/120/120.'),
    '** Install foam on the underside for double-starred configurations.':
        ('plug', 'For configurations marked **, also install foam on the underside.'),
    'The cast-in unit must project at least 30mm above the slab.':
        ('cast', 'Position the cast-in unit so it projects at least 30 mm above the slab.'),
    'Install the foam plug on top; the aluminium-cable source rows additionally require bottom foam.':
        ('plug', 'Install the foam plug on top. For the listed aluminium-cable configurations, also fit foam underneath.'),
    '* The starred Appendix D1 without-tray and Appendix D2 configurations require a slab at least 190mm thick.':
        ('cast', 'For the starred D1 without-tray and D2 configurations, use a slab at least 190 mm thick.'),
    'Place board fixings 50mm from the board edges.': ('board fixing', 'Place the fixings 50 mm from the board edges.'),
    'The application permits Maxilite on the underside or alternatively on top of the slab.':
        ('board', 'Fit the Maxilite on the underside or the top of the slab.'),
    'Alternatively, Maxilite may be installed on the top side.': ('board', 'Alternatively, fit the Maxilite on top.'),
    'Alternatively, Maxilite may be installed on the top side. The local pad is additional to the 60mm base board.':
        ('board', 'Alternatively, fit the Maxilite on top. Install the local pad in addition to the 60 mm base board.'),
    'The service annular gap is a maximum of 20mm.': ('board', 'Leave a maximum 20 mm annular gap around the service.'),
    'The steel-pipe arrangement applies to wrap on the top side and the local board build-up shown under Local Protection.':
        ('board', 'For the steel pipe, use the specified local board build-up and fit the wrap on top.'),
    'A mixed bundle is limited to the lowest fire rating of any contained service or of the floor slab.':
        ('bundle', 'Limit the mixed bundle rating to the lowest rating of the floor slab and its individual services.'),
    'If any service in a mixed bundle requires TWrap, wrap the entire bundle for that required length.':
        ('wrap', 'If any service requires TWrap, wrap the entire bundle for that required length.'),
    'The ceiling, floor and wall service bundles differ; the substrate alternatives in Barrier Construction do not make those arrangements interchangeable.':
        ('strap', 'Use the service bundle specified for the selected ceiling, floor or wall construction.'),
    'For the surface-mounted option on top of or beneath the slab, use minimum M10 x 125mm fixings with M12 washers at 165mm centres and a 5 x 5mm RyanMastic perimeter fillet.':
        ('batt', 'For the surface-mounted option on top of or beneath the slab, use minimum M10 × 125 mm fixings '
                 'with M12 washers at 165 mm centres and a 5 × 5 mm RyanMastic perimeter fillet.'),
    'The pipe option and wall rating are separate conditions. Use the matching wall construction and Batt arrangement; the approved-wall and Korok/Speedpanel arrangements must not be interchanged. Both shown arrangements overlap the opening by 100 mm.':
        ('batt', 'Match the batt arrangement to the rated wall and the selected pipe. Use the applicable approved-wall '
                 'or Korok/Speedpanel arrangement with 100 mm overlap around the opening.'),
}

# These statements qualify alternate services or assemblies. Keep their scope
# in the wrap field rather than turning them into steps for the selected service.
_WRAP_OPTIONS = {
    '* Appendix D1: 600mm TWrap is required for the full -/120/120 rating.':
        'For the starred D1 configuration, the full -/120/120 rating requires 600 mm of TWrap.',
    '** Appendix D2: 400mm TWrap is required for the full -/120/120 rating.':
        'For the double-starred D2 configuration, the full -/120/120 rating requires 400 mm of TWrap.',
    'An alternative source note permits no Maxilite with 450mm TWrap; it does not state how this alternative interacts with the Appendix D1/D2 rating-specific footnotes.':
        'An alternative permits 450 mm of TWrap without Maxilite. Its applicability to the D1 and D2 full-rating conditions is unspecified.',
}
_SLAB_POSITION = ('SuperSTOPPER must be centred and project 30–90mm each side. '
                  'M6 soffit anchors at maximum 300mm centres.')
_CIRCULAR_POSITION = ('60mm Maxilite is stated consistently on both the diagram and instructions. '
                      'SuperSTOPPER Circular centred in wall plus Maxilite; projects 30–90mm each side. '
                      'Full insulation requires the selected source TWrap length. '
                      'Retain full-depth seal, wall-ridge sealing and stated fixings.')
_FIREWALL_NOTE = ('This row specifies steel-angle-to-firewall fixings. The selected ceiling construction and FRL, '
                  'ceiling fixings and separately labelled TWrap strap-to-wall fixings remain as stated by the source.')
_FIREWALL = {'Adjacent firewall: ' + s + '. ' + _FIREWALL_NOTE: instruction for s, instruction in (
    ('Concrete/Masonry', 'For a concrete or masonry firewall, use'),
    ('FR Plasterboard', 'For a fire-rated plasterboard firewall, use'),
    ('Hebel/AAC', 'For a Hebel or AAC firewall, use'),
)}
_ANGLE_NOTE = ('The wall-fixing table describes steel-angle fixings. '
               'TWrap-strap fixings are specified separately in the installation details.')

_ANCHOR_PATTERNS = {
    'opening': r'Cut the opening|Mark the location',
    'flange': r'Fit the FyreFLANGE',
    'seal': r'Apply the Seal Depth|Fill FyreFLEX|Fit the bottom section',
    'wrap': r'TWrap|wrap the entire bundle',
    'plug': r'foam plug',
    'cast': r'Secure SuperSTOPPER Cast-In',
    'board': r'Install Maxilite around the service|Cut Maxilite',
    'board fixing': r'Fix the board',
    'bundle': r'Measure and cut the collar',
    'batt': r'Install 2x layers',
    'strap': r'Cut FyreSTRAP',
}
_ANCHORS = {key: re.compile(value, re.I) for key, value in _ANCHOR_PATTERNS.items()}
_FIXINGS = re.compile(r'\b(?:wall|floor) appropriate(?: fixings)?\b', re.I)


def _place(steps, stage, text):
    anchor = 'flange' if stage in ('before flange', 'flange note') else stage
    indexes = range(len(steps) - 1, -1, -1) if anchor == 'wrap' else range(len(steps))
    index = next((i for i in indexes if _ANCHORS[anchor].search(steps[i])), None)
    if index is None:
        return False
    step = steps[index]
    if text.casefold() in step.casefold():
        return True
    if stage == 'before flange':
        steps[index] = text + ' ' + step
    elif stage == 'flange' and _FIXINGS.search(step):
        steps[index] = _FIXINGS.sub(text, step.replace('on fix using ', 'using '), count=1)
    else:
        if stage == 'flange':
            text = f'Use {text} to secure the flange.'
        if stage == 'wrap' and text == _WRAP_FIX:
            step = step.removesuffix(' Follow the specified SuperSTOPPER casing wrap arrangement.')
        steps[index] = step.rstrip('. ') + '. ' + text
    return True


def present_installation_options(fields):
    """Transfer complete notes; leave unrelated text, evidence tables and links intact."""
    source_fields = {f['label']: f for f in fields if f['label'] in ('Source Options', 'Source Issues')}
    if not source_fields:
        return fields
    installation = next((f for f in fields if f['label'] == 'Installation Details'), None)
    if not installation:
        return fields
    replacements = {}
    for label, source in source_fields.items():
        paragraphs = source.get('value', '').split('\n\n')
        if label == 'Source Issues':
            wraps = installation.get('value', '').casefold()
            if 'full insulation' not in wraps and 'wrap-free rating' not in wraps:
                continue
            remaining = [p for p in paragraphs if p.strip() != _ROCKWOOL]
        else:
            lines = installation.get('value', '').splitlines()
            if not lines or not all(line.startswith(f'{n}. ') for n, line in enumerate(lines, 1)):
                continue
            steps = [line.split('. ', 1)[1] for line in lines]
            remaining = []
            wrap = next((f for f in fields if f['label'] == 'Service Wrap'), None)
            extra_wrap = []
            for paragraph in paragraphs:
                note = _CHOICES.get(paragraph.strip())
                if note and _place(steps, *note):
                    continue
                if wrap and paragraph in _WRAP_OPTIONS:
                    extra_wrap.append(_WRAP_OPTIONS[paragraph])
                elif paragraph in _FIREWALL and any('steel angle' in s and _FIREWALL[paragraph] in s for s in steps):
                    continue
                elif paragraph == _ANGLE_NOTE and any('steel angle' in s for s in steps) and any('steel strap' in s and 'TWrap' in s for s in steps):
                    continue
                elif (paragraph.endswith(_SLAB_POSITION)
                      and any('soffit with m6 masonry anchors at max 300mm cent' in s.casefold() for s in steps)
                      and _place(steps, 'opening', 'Centre the SuperSTOPPER so it projects 30–90 mm on each side.')):
                    remaining.append(paragraph.removesuffix(_SLAB_POSITION).rstrip())
                elif (paragraph == _CIRCULAR_POSITION and '60mm Maxilite' in installation['value']
                      and 'full insulation' in installation['value']
                      and all(any(_ANCHORS[stage].search(s) for s in steps) for stage in ('opening', 'seal', 'flange'))):
                    _place(steps, 'opening', 'Centre the SuperSTOPPER Circular in the combined wall and Maxilite thickness so it projects 30–90 mm on each side.')
                    _place(steps, 'before flange', 'Seal wall ridges beneath the flange.')
                    _place(steps, 'seal', 'Seal through the full depth.')
                else:
                    residual = place_compound_note(paragraph, steps)
                    if residual:
                        remaining.append(residual)
            if extra_wrap:
                parts = list(dict.fromkeys([*wrap.get('value', '').split('\n\n'), *extra_wrap]))
                replacements['Service Wrap'] = {**wrap, 'value': '\n\n'.join(filter(None, parts))}
            if remaining != paragraphs:
                installation = {**installation, 'value': '\n'.join(f'{n}. {s}' for n, s in enumerate(steps, 1))}
                replacements['Installation Details'] = installation
        if remaining == paragraphs:
            continue
        updated = {**source, 'value': '\n\n'.join(remaining).strip()}
        if (not updated['value'] and label == 'Source Options' and updated.get('table_links')
                and not any(updated.get(k) for k in ('table', 'tables', 'images'))):
            links = list(installation.get('table_links', []))
            for link in updated.pop('table_links'):
                if link not in links:
                    links.append(link)
            installation = {**installation, 'table_links': links}
            replacements['Installation Details'] = installation
        replacements[label] = updated if updated['value'] or any(updated.get(k) for k in
            ('table', 'tables', 'images', 'table_links', 'report_links')) else None
    return [replacements.get(f['label'], f) for f in fields if replacements.get(f['label'], f) is not None]
