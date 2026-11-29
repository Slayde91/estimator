"""Format the displayed installation procedure without changing the supplier evidence."""
import re


_NUMBER = re.compile(r'^(?:(\d{1,2})[.)]|\((\d{1,2})\))\s+')
_INLINE_NUMBER = re.compile(r'(?<=[.!?])[ \t]+(?=\d{1,2}[.)][ \t]+)')
_BULLET = re.compile(r'^(?:[•●▪‣◦*]|[-−–](?!\s*/))\s+')
_SENTENCE = re.compile(r'(?<=[.!?])\s+(?=[A-Z0-9])')
_ABBREVIATION = re.compile(r'\b(?:approx|min|max|nom|typ|incl|excl|figs?|secs?|nos?|pp?|rev|e\.g|i\.e)\.$', re.I)
_ACTION = re.compile(
    r'^(?:after|align|allow|anchor|apply|assemble|attach|avoid|backfill|bed|bend|bond|brush|'
    r'build|cast|centre|check|clamp|clasp|clean|clip|close|coat|compress|confirm|connect|'
    r'continue|cover|cut|do|drill|enclose|ensure|extend|fasten|fill|finish|fit|fix|fold|'
    r'follow|form|frame|friction-fit|glue|hold|independently|insert|install|join|keep|lap|'
    r'lay|leave|limit|line|locate|maintain|make|mark|measure|mount|offset|open|overlap|pack|'
    r'paint|pass|place|position|pour|prepare|press|protect|provide|reinforce|remove|repeat|'
    r'replace|retain|route|run|screw|seal|seat|secure|select|set|size|space|stagger|strip|'
    r'support|surface-mount|tape|tighten|treat|trim|use|verify|wrap)\b', re.I)
_PAST = {
    'applied': 'Apply', 'bonded': 'Bond', 'coated': 'Coat', 'cut': 'Cut', 'filled': 'Fill',
    'finished': 'Finish', 'fitted': 'Fit', 'fixed': 'Fix', 'friction fitted': 'Friction-fit',
    'glued': 'Glue', 'installed': 'Install', 'lined': 'Line', 'located': 'Locate',
    'mounted': 'Mount', 'packed': 'Pack', 'painted': 'Paint', 'positioned': 'Position',
    'protected': 'Protect', 'recessed': 'Recess', 'sealed': 'Seal', 'secured': 'Secure',
    'spaced': 'Space', 'staggered': 'Stagger', 'supported': 'Support', 'wrapped': 'Wrap',
}
_PASSIVE = re.compile(
    r'^(?P<subject>[^.,:;()!?]{1,105}?)\s+(?:must be|is to be|are to be|is|are|to be)\s+'
    r'(?P<verb>' + '|'.join(_PAST) + r')\b(?P<rest>.*)$', re.I)
_PAIRED_VERB = re.compile(r'\b(?:and|or|then)\s+(?:\w+ly\s+)?(?:' + '|'.join(_PAST) + r')\b', re.I)
_CONDITION = re.compile(r'^(?:if|when|where|unless|provided|once|whether|for|alternative\s+\d+)\b', re.I)
_TRANSIT = re.compile(
    r'^(?P<service>[^.;:,!?]{1,85}?) pass(?:es)? through (?P<barrier>.+)$', re.I)
_COMPONENT = re.compile(r'\b(?:penetration|service|floor-waste|opening|wall|floor|pipe|cable|collar|'
                        r'damper|conduit|beam|purlin|paircoil|fixing|transit)s?\b', re.I)
_ASSEMBLY_USES = re.compile(r'^([^.;:,!?]{1,150}?) uses? (.+)$')
_FIXINGS = re.compile(r'^(?:The )?(collar|board|flange) fixings are (.+)$', re.I)
_QUALIFIED_SUBJECT = re.compile(
    r'\b(?:that|where|which|if|when|unless|whether|can|cannot|could|may|might|must|shall|should|'
    r'would|do|does|not|never|only)\b', re.I)
_WRAP_HEADINGS = {
    'Wrap only', 'Four-sided wrap through the body of the FIREFLYBatt seal',
    'Three-sided wrap at the edge of the FIREFLYBatt seal',
}
_HISTORICAL = ('The linked source drawings are retained as historical evidence. '
               'No installation detail is verified for this record.')

# The assessed K-Roc procedure introduces the wall build-up and the service treatment
# separately. Combine the overlapping actions only when both complete passages match.
_KROC_WALL = (
    'Reinforce the aperture perimeter with steel angles, fixed to the panels at approximately 300mm centres '
    'and bedded and sealed with Ryanfire Mastic. Coat the aperture and all cut board edges with Ryanfire '
    'Brush Grade Mastic. Fit two layers of Ryanfire 502 Board by friction fit, with the first layer flush '
    'with the unexposed wall face and a serpentine Ryanfire Mastic bead between the layers. Fit steel '
    'pigtail screws on the exposed face at 200mm centres, approximately 100mm from the aperture edge. '
    'Seal exposed board joints with a nominal 5mm Ryanfire Mastic bead.')
_KROC_BOARDS = (
    '\n\nFit Ryanfire 502 Board {pieces}tightly around the service and mount the boards to the opening '
    'in the wall-specific arrangement.\nSeal exposed board edges with Ryanfire Brush Grade Mastic. '
    'Apply a nominal 5 mm bead of Ryanfire Mastic to all exposed and unexposed mating edges.')


def _kroc(text):
    for pieces in ('', 'as puzzle pieces '):
        introduction = _KROC_WALL + _KROC_BOARDS.format(pieces=pieces)
        if text.startswith(introduction):
            return (
                'Bed and seal steel angles around the aperture perimeter with Ryanfire Mastic. '
                'Fix the angles to the panels at approximately 300 mm centres.\n'
                'Coat the aperture and all cut and exposed board edges with Ryanfire Brush Grade Mastic.\n'
                'Friction-fit two layers of Ryanfire 502 Board ' + pieces + 'tightly around the service. '
                'Set the first layer flush with the unexposed wall face. '
                'Apply a serpentine bead of Ryanfire Mastic between the layers.\n'
                'Fit steel pigtail screws on the exposed face at 200 mm centres, approximately '
                '100 mm from the aperture edge.\n'
                'Seal exposed board joints and all exposed and unexposed mating edges with a nominal '
                '5 mm bead of Ryanfire Mastic.' + text[len(introduction):])
    return text


def _imperative(sentence):
    # Recast simple compulsory passives only. A permission, prohibition, shared verb
    # or conditional subject must not silently change its meaning during inversion.
    if _CONDITION.match(sentence) or _ACTION.match(sentence):
        return sentence
    transit = _TRANSIT.match(sentence)
    if transit and _COMPONENT.search(transit['service']) and not _QUALIFIED_SUBJECT.search(transit['service']):
        service = re.sub(r'^The ', 'the ', transit['service'])
        barrier = re.sub(r', with (Fyre(?:PEX HP|FLEX)) sealing the annular gap\b',
                         r' and seal the annular gap with \1', transit['barrier'])
        return f'Pass {service} through {barrier}'
    uses = _ASSEMBLY_USES.match(sentence)
    if uses and _COMPONENT.search(uses[1]) and not _QUALIFIED_SUBJECT.search(uses[1]):
        subject = re.sub(r'^(The|An|A)\b', lambda m: m[0].lower(), uses[1])
        return f'For {subject}, use {uses[2]}'
    fixings = _FIXINGS.match(sentence)
    if fixings:
        return f'Fix the {fixings[1].lower()} with {fixings[2]}'
    match = _PASSIVE.match(sentence)
    if not match:
        return sentence
    subject, verb, rest = match.group('subject', 'verb', 'rest')
    if _QUALIFIED_SUBJECT.search(subject):
        return sentence
    if _PAIRED_VERB.search(rest):
        return sentence
    subject = re.sub(r'^(?:The|All|Any|Each|One|A|An)\b', lambda m: m[0].lower(), subject)
    return f'{_PAST[verb.lower()]} {subject}{rest}'


def _prose_steps(line):
    """Split prose at an independent action. Keep conditions, abbreviations and evidence attached."""
    steps = []
    start = 0
    for split in _SENTENCE.finditer(line):
        clause = line[start:split.start()]
        if _ABBREVIATION.search(clause) or clause.count('(') > clause.count(')'):
            continue
        following = line[split.end():]
        # In an optional/conditional sequence, a following action may still be part of
        # that method. Keep the entire sequence together until its paragraph ends.
        if _CONDITION.match(clause):
            continue
        if _ACTION.match(following) or _CONDITION.match(following) or _imperative(following) != following:
            steps.append(_imperative(clause))
            start = split.end()
    steps.append(_imperative(line[start:]))
    return steps


def _source_lines(text):
    """Retain the source's paragraph breaks, numbered steps and subordinate bullet items."""
    lines = []
    gap = True
    for physical in text.splitlines():
        physical = physical.strip()
        if not physical:
            gap = True
            continue
        if physical in ('—', '–', '-'):
            continue
        marker = _NUMBER.match(physical)
        bullet = _BULLET.match(physical)
        kind = 'number' if marker else 'bullet' if bullet else ''
        body = physical[(marker or bullet).end():] if marker or bullet else physical
        if marker:
            while body.startswith(marker[0]):
                body = body[len(marker[0]):]
            # Some suppliers put the next numbered step on the same line. A
            # dimension, report revision or numbered citation is not a list marker.
            number = int(marker[1] or marker[2])
            start = 0
            for split in _INLINE_NUMBER.finditer(body):
                next_marker = _NUMBER.match(body[split.end():])
                left = body[start:split.start()]
                if (not next_marker or int(next_marker[1] or next_marker[2]) != number + 1
                        or _ABBREVIATION.search(left) or left.count('(') > left.count(')')):
                    continue
                lines.append((left.strip(), kind, gap))
                gap = False
                number += 1
                start = split.end() + next_marker.end()
            body = body[start:]
        if body:
            lines.append((body.strip(), kind, gap))
            gap = False
    return lines


def format_installation_steps(text):
    """Return one ordered list, retaining each alternative, condition and measured limit."""
    if not text or not text.strip():
        return ''
    text = text.strip()
    if text == _HISTORICAL:
        return ('1. Obtain verified installation details before installing this system. '
                'The linked drawings are historical evidence only.')
    if text.startswith(_KROC_WALL):
        text = _kroc(text)

    physical = [line.strip() for line in text.splitlines() if line.strip()]
    if all(line.startswith(f'{i}. ') and not _INLINE_NUMBER.search(line)
           for i, line in enumerate(physical, 1)):
        return '\n'.join(physical)

    lines = _source_lines(text)
    steps = []
    scope = ''
    content = ''
    kind = ''
    nested = False

    def finish():
        if not content:
            return
        # Existing step boundaries can be the targets of explicit "repeat steps 2–4"
        # instructions. Do not subdivide source-numbered steps or their alternatives.
        bodies = [content] if kind else _prose_steps(content)
        steps.extend(f'{scope}: {body}' if scope else body for body in bodies)

    for index, (line, marker, gap) in enumerate(lines):
        next_number = index + 1 < len(lines) and lines[index + 1][1] == 'number'
        if next_number and (line in _WRAP_HEADINGS or
                            (marker != 'number' and line.endswith(':') and not _ACTION.match(line))
                            or line in ('To each side of the penetration', 'To the topside only', 'To the top side only')):
            finish()
            scope, content, kind, nested = line.rstrip(':'), '', '', False
            continue
        if marker == 'bullet' and content and (nested or content.endswith(':')):
            nested = True
            separator = ' ' if content.endswith(('.', ':', ',', ';', ' or', ' and')) else '. '
            content += separator + line
            continue
        # Hard-wrapped source steps can break mid-dimension, product name or noun phrase.
        # Keep their explicit marker instead of inventing a step from the next physical line.
        if not marker and content and not gap:
            if content == line or content.endswith(', ' + line):
                continue
            if (kind and not content.endswith(('.', '!', '?', ':')) or content.endswith(':')
                    or _ABBREVIATION.search(content) or line == '.'
                    or line[0].islower() and not content.endswith(('.', '!', '?'))):
                content += ('' if line == '.' else ' ') + line
                continue
        finish()
        if not marker and gap:
            scope = ''
        content, kind, nested = line, marker, False
    finish()
    return '\n'.join(f'{number}. {step}' for number, step in enumerate(steps, 1))
