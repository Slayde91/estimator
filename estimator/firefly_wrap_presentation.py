"""Separate documented Firefly installation steps from the wrap specification."""
import hashlib
import re

from .installation_step_format import format_installation_steps
from .technical_brand_presentation import manufacturer_names


_REPORT_SHA256 = 'a61e53af7ad9d54fbec0302ddc90ee261248ac8e73d54504cef5319295722819'
_ALTERNATIVES = re.compile(
    r'1\. Install 1 layer of FIREFLY\s*Penowrap '
    r'• for 600 mm, on the topside only of the FIREFLYBatt seal, butting up to the face of the FIREFLYBatt, or, '
    r'• for 300 mm, on each side of the FIREFLYBatt seal, butting up to the face of the FIREFLYBatt 2\. ')
_EDGE_LENGTH = re.compile(
    r'close to edge of the aperture provided that a 50 mm fillet of FIREFLYMastic is provided .*?'
    r'length of the FIREFLYPenowrap is increased to 600 mm on the topside of the FIREFLYBatt seal')
_SINGLE_LENGTH = re.compile(
    r'1\. Install 1 layer of FIREFLY\s*Penowrap for (\d+(?:\.\d+)?) mm,? on '
    r'(each side|the top\s*side only) of the FIREFLYBatt seal, butting up to the face of the FIREFLYBatt\. '
    r'2\. Secure the FIREFLY\s*Penowrap using stainless steel cable ties, nom\. 50 mm from each end and '
    r'at nom\. 100 mm centres(?:\.|, and/or, 3\. Seal the FIREFLY\s*Penowrap to the FIREFLYBatt using FIREFLYMastic\.)')
_INSTALLATION = 'Installation Details'
_WRAP = 'Service Wrap'


def _summary(instructions):
    text = ' '.join(instructions.split())
    if _ALTERNATIVES.match(text):
        result = '300 mm both sides or 600 mm topside only'
        if _EDGE_LENGTH.search(text):
            return result + '. For installations close to the edge, use 600 mm topside only.'
        return result
    match = _SINGLE_LENGTH.fullmatch(text)
    if match:
        length, side = match.groups()
        placement = 'both sides' if side == 'each side' else 'topside only'
        return f'{length} mm {placement}'
    return ''


def firefly_wrap_fields(record, fields):
    """Keep full source procedures and shorten only proven wrap specifications."""
    if 'firefly' not in manufacturer_names(record) or not any(
            source.get('document_id') == 'fas190235' and source.get('sha256') == _REPORT_SHA256
            for source in record.get('sources', [])):
        return fields
    wraps = [field for field in fields if field['label'] == _WRAP]
    installations = [field for field in fields if field['label'] == _INSTALLATION]
    if len(wraps) != 1 or len(installations) > 1:
        return fields
    wrap = wraps[0]
    if any(wrap.get(key) for key in ('table', 'tables', 'table_links', 'images')):
        return fields
    instructions = wrap.get('value', '')
    summary = _summary(instructions)
    if not summary:
        return fields
    installation = installations[0] if installations else None
    result = []
    for field in fields:
        if field is wrap:
            result.append({**wrap, 'value': summary})
        elif field is installation:
            current = field.get('value', '')
            value = current if instructions in current else '\n\n'.join(filter(None, (current, instructions)))
            result.append({**field, 'value': value})
        else:
            result.append(field)
    if installation is None:
        after = next((index for index, field in enumerate(result)
                      if field['label'] in ('Source Options', 'Source Issues', 'Diagrams & Figures', 'Report Number')),
                     len(result))
        result.insert(after, {'label': _INSTALLATION, 'value': instructions})
    return result


# These three passages contain several installation configurations. Key the
# summaries to the full reviewed wording so a changed design cannot inherit
# the lengths or placement of a different configuration.
_MULTI_CONFIGURATION = {
    # FAS190235 V62, 310 UB and the other listed sizes, page 30.
    '6a9cdefdff5d419f8b359484a79c6b97c41cee5c72c9709122af3fd1840897b8':
        'One layer of 12 mm FIREFLY Penowrap for 300 mm on each side of the batt.',
    # FAS190235 H43, both the four- and three-sided options, page 89.
    '2aec96f1fc1a2c825fcdb7d9f03cf0fbf6baa52b52280b3a78f0df71119f5b0e':
        'One layer of FIREFLY Penowrap for 300 mm on each side of the batt or 600 mm on the topside only.',
    # FAS190235 H151, lengths measured from the batt for each layer.
    '026d7fb65eaf925de1288c964585cee3b91c79b5f1950797117213aa88edc296':
        'Four layers of FIREFLY Penowrap on each side. From the innermost layer out, '
        'use 850, 350, 250 and 150 mm above the batt and 300, 200, 100 and 50 mm below.',
}
_TIED_LENGTH = re.compile(
    r'(?:1\. |• )Install one layer of FIREFLYPenowrap for a distance of (\d+) mm from the FIREFLYBatt '
    r'on (both sides|the underside only)\. (?:2\. |• )Secure the Penowrap using minimum 2 stainless steel '
    r'cable ties located at nom\. 30 mm from each end\.')
_ROD = re.compile(
    r'Apply a nominal 10 mm bead of FIREFLYMastic between the FIREFLYBatt and threaded rod on the top side\. '
    r'Wrap with (\d+) mm thick FIREFLY Penowrap on top side for a height of (\d+) mm and finish with a '
    r'50 mm fillet of FIREFLYMastic applied at the base of the service on the top side\.')
_GREASEPROOF = re.compile(
    r'Pipe to be wrapped locally with grease proof paper prior to installation of the FIREFLY HP(?: or FIREFLYStrap)?\.')
_H46 = (
    '1. Install 1 layer of FIREFLYPenowrap: • for 600 mm, on the topside only of the FIREFLYBatt seal, '
    'butting up to the face of the FIREFLYBatt, or, • for 300 mm, on each side of the FIREFLYBatt seal, '
    'butting up to the face of the FIREFLYBatt. 2. Secure the FIREFLYPenowrap using stainless steel cable '
    'ties, nom. 50 mm from each end and at nom. 100 mm centres.')
_LENGTH_ONLY = re.compile(
    r'(\d+ mm) (on each side of the FIREFLYBatt seal\.|both sides|topside only)'
    r'( or \d+ mm topside only)?(?:\. (For installations close to the edge, use \d+ mm topside only\.))?')
_BEAM_SUPPORT = re.compile(
    r'(?:^\s*\d+[.)]\s+)?Have a qualified consultant design independent beam supports for the project '
    r'so beam loads do not compromise the seal, wall or slab, including during fire\.', re.M)
_V62_POINTER = ('Use the four-sided protection detail under Service Wrap for a beam through the body of the batt. '
                'Use the three-sided detail for a beam against an insulated roof or concrete slab achieving the required FRL.')


def _relocated_specification(text):
    if text.startswith(('Installation through the body', '• In the body of the FIREFLYBatt', '• Wrap the service with 4 layers')):
        return _MULTI_CONFIGURATION.get(hashlib.sha256(text.encode()).hexdigest(), '')
    if match := _TIED_LENGTH.fullmatch(text):
        side = 'on each side of the batt' if match[2] == 'both sides' else 'on the underside of the batt only'
        return f'One layer of FIREFLY Penowrap for {match[1]} mm {side}.'
    if match := _ROD.fullmatch(text):
        return f'{match[1]} mm FIREFLY Penowrap extending {match[2]} mm above the batt on the topside only.'
    if text == _H46:
        return 'One layer of FIREFLY Penowrap for 300 mm on each side of the batt or 600 mm on the topside only.'
    if _GREASEPROOF.fullmatch(text):
        return 'Greaseproof paper around the pipe.'
    return ''


def _short_specification(text, installation):
    match = _LENGTH_ONLY.fullmatch(text)
    if match and re.search(r'\b(?:one|1) layer of FIREFLY\s*Penowrap', installation, re.I):
        side = {'on each side of the FIREFLYBatt seal.': 'on each side of the batt',
                'both sides': 'on each side of the batt', 'topside only': 'on the topside only'}[match[2]]
        alternative = (match[3] or '').replace(' topside only', ' on the topside only')
        value = f'One layer of FIREFLY Penowrap for {match[1]} {side}{alternative}.'
        return value + ' ' + match[4] if match[4] else value
    if text.startswith('One layer of FIREFLYPenowrap') and 'butting' in installation:
        # The installation procedure already gives the face contact requirement.
        return re.sub(r', butting against the (?:floor|wall) face\.$', '.', text)
    return ''


def remove_reviewed_beam_note(value):
    if 'Have a qualified consultant' not in value:
        return value
    return _BEAM_SUPPORT.sub('', value).strip()


def separate_firefly_wrap(record, fields):
    """Present the full assessed method beside a short, entry-specific wrap field."""
    by_label = {f['label']: f for f in fields}
    installation = by_label.get(_INSTALLATION)
    original = installation.get('value', '') if installation else ''
    instructions = original
    wrap = by_label.get(_WRAP)
    text = wrap.get('value', '') if wrap else ''
    summary = ''
    if text and ('firefly' in manufacturer_names(record) or 'Firefly' in record.get('manufacturers', ())):
        normalized = ' '.join(text.split())
        summary = _relocated_specification(normalized)
        if summary:
            instructions = re.sub(r'(?:^\s*\d+[.)]\s+)?' + re.escape(_V62_POINTER), '', instructions, flags=re.M).strip()
            instructions = instructions.replace('as specified under Service Wrap', 'as detailed below')
            if normalized not in ' '.join(instructions.split()):
                method = text.replace('Installation through the body of FIREFLYBatt aperture –',
                                      'Four-sided protection through the body of the FIREFLYBatt seal:')
                method = re.sub(r'Installation against a roof with insulation or a concrete slab achieving '
                                r'the required FRL with 3-sided protection\s*–',
                                'Three-sided protection against an insulated roof or a concrete slab achieving the required FRL:',
                                method)
                instructions = format_installation_steps('\n\n'.join(filter(None, (instructions, method))))
        else:
            summary = _short_specification(normalized, instructions)
    if (not summary or summary == text) and instructions == original:
        return fields
    result = []
    for field in fields:
        if field is wrap and summary:
            result.append({**wrap, 'value': summary})
            if installation is None and instructions:
                result.append({'label': _INSTALLATION, 'value': instructions})
        elif field is installation and instructions != original:
            result.append({**installation, 'value': instructions})
        else:
            result.append(field)
    return result
