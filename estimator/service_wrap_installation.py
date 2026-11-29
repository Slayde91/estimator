"""Keep the wrap specification and its installation method in their respective fields."""
import re

from .boss_service_wrap import boss_wrap_specification
from .technical_brand_presentation import manufacturer_names


_WRAP = 'Service Wrap'
_INSTALL = 'Installation Details'
_TRAFALGAR = {
    'Two layers of Ryanfire ServoWrap, extending 500 mm each side of the 502 Board, with 100 mm overlap at the mating join':
        'Two layers of Ryanfire ServoWrap, 500 mm each side of the 502 Board.',
    'ServoWrap 300 mm on both sides. Pack the web recesses for the full depth of the wrap.':
        'ServoWrap, 300 mm on both sides.',
    'No wrap;one Unicorn collar layer': 'No wrap.',
    'TWrap comprises a 1500mm first layer and a 300mm second layer, secured with 4.6mm steel cable ties at 150mm centres.':
        'TWrap, 1500 mm first layer and 300 mm second layer.',
    'Apply 300mm TWrap, secured with minimum 4.6mm stainless-steel ties, 50mm from each end and at 150mm centres between.':
        'TWrap, 300 mm.',
    '300mm Apply TWrap for 300mm on the topside for the service, fixed with steel cable ties 50mm from each end.':
        'TWrap, 300 mm on the topside.',
    'Selector: 600mm Source installation instruction: TWrap is applied on all three pipes for 450mm on the topside of the slab. This is secured with steel cable ties spaced 50mm from each end and 1x in the centre.':
        'TWrap lengths differ. The selector lists 600 mm. The installation instruction specifies 450 mm on all three pipes on the topside of the slab.',
    'Selector: 600mm Source installation instruction: Apply TWrap for 450mm on the topside for the service, fixed with steel cable ties 50mm from each end and one in the centre.':
        'TWrap lengths differ. The selector lists 600 mm. The installation instruction specifies 450 mm on the topside.',
    'Fit rockwool up to 20 mm thick, extending at least 250 mm above the casing. Cover the topside casing, flanges and pipe with 25 mm TWrap for at least 300 mm from the panel.':
        '25 mm TWrap on the topside casing, flanges and pipe, at least 300 mm from the panel. Rockwool up to 20 mm thick, at least 250 mm above the casing.',
    'Cover the exposed casing and flanges on both faces with 25 mm TWrap. Extend the wrap along the pipe at least 300 mm from each wall face.':
        '25 mm TWrap on the exposed casing and flanges on both faces, extending along the pipe at least 300 mm from each wall face.',
}


def _trafalgar_specification(text):
    if text in _TRAFALGAR:
        return _TRAFALGAR[text]
    fixed = re.fullmatch(
        r'25 mm thick TWrap; (\d+) mm minimum from each wall face; 50 mm minimum longitudinal overlap; '
        r'4 mm steel ties at 200 mm centres, three ties per section\.', text)
    if fixed:
        return f'25 mm TWrap, at least {fixed[1]} mm from each wall face.'
    infill = re.fullmatch(
        r'Pack loose, foil-free TWrap around the (cables(?: and tray)?) (\d+) mm beyond each casing end\. '
        r'Wrap the exposed casing, flanges and services with (\d+) mm TWrap extending at least (\d+) mm from each wall face\.', text)
    if infill:
        return (f'{infill[3]} mm TWrap on the exposed casing, flanges and services, at least {infill[4]} mm from each wall face. '
                f'Loose foil-free TWrap around the {infill[1]}, {infill[2]} mm beyond each casing end.')
    tray = re.fullmatch(
        r'(?:TWrap Length: )?(\d+)mm from foam & (\d+)mm from slab\. '
        r'Gaps on cable tray to be infilled with TWrap infill for (\d+)mm', text)
    if tray:
        return f'TWrap, {tray[1]} mm from foam and {tray[2]} mm from slab. Cable tray gap infill, {tray[3]} mm of TWrap.'
    loose = re.fullmatch(r'TWrap Length: (\d+)mm;loose fibre infill around cables/tray for(\d+)mm,perTable11notes2/3', text)
    if loose:
        return f'TWrap, {loose[1]} mm. Loose fibre infill, {loose[2]} mm around the cables/tray.'
    batt = re.fullmatch(r'(\d+mm|No TWrap required) \(with additional layer of FyreBATT 60 for 60mm around penetration\)', text)
    return batt[1] if batt else ''


def _normal(text):
    return ' '.join(text.split())


def _preserve_method(installation, original, summary):
    # Many catalogue rows already reproduce these exact sentences as numbered
    # installation steps. Compare whole sentences, retaining recorded differences.
    existing = _normal(re.sub(r'^\s*\d+[.)]\s+', '', installation, flags=re.M))
    if _normal(original) in existing:
        return installation
    if original.startswith('Two layers of Ryanfire ServoWrap,') and original.endswith('100 mm overlap at the mating join'):
        if '100 mm overlap at the mating join' in existing:
            return installation
        original = 'Allow 100 mm overlap at the mating join.'
    elif original == 'No wrap;one Unicorn collar layer':
        if 'one layer of Trafalgar Unicorn collar' in existing:
            return installation
        original = 'Fit one layer of Unicorn collar.'
    elif original.startswith('ServoWrap 300 mm on both sides. Pack the web recesses'):
        original = 'Pack the web recesses for the full depth of the wrap.'
        if 'Pack the web recesses with ServoWrap for the full depth of the wrap.' in existing:
            return installation
    remaining = []
    for sentence in re.split(r'(?<=[.!?])\s+|\n\s*\n', original.strip()):
        normalized = _normal(sentence)
        if normalized in existing or normalized in summary:
            continue
        # These BOSS selector captions repeat dimensions already carried by
        # the summary, including the separate selector value in disputed rows.
        length = re.fullmatch(r'Wrap length (\d+ mm)\.', normalized)
        if length and re.search(r'(?<!\d)' + length[1] + r'\b', summary):
            continue
        if (normalized == 'Wrap length (mm): 600 with 2nd layer 300'
                and 'first layer 600 mm and second layer 300 mm' in summary):
            continue
        remaining.append(sentence)
    if not remaining:
        return installation
    return '\n\n'.join(filter(None, (installation, ' '.join(remaining))))


def separate_wrap_installation(record, fields):
    wraps = [f for f in fields if f['label'] == _WRAP]
    if len(wraps) != 1:
        return fields
    wrap = wraps[0]
    original = wrap.get('value', '')
    brands = manufacturer_names(record) | {name.casefold() for name in record.get('manufacturers', [])}
    if 'boss' in brands:
        summary = boss_wrap_specification(_normal(original))
    elif 'trafalgar' in brands or 'ryanfire' in brands:
        summary = _trafalgar_specification(_normal(original))
    else:
        return fields
    if not summary or summary == original:
        return fields
    installs = [f for f in fields if f['label'] == _INSTALL]
    if len(installs) > 1:
        return fields
    installation = installs[0] if installs else None
    previous = installation.get('value', '') if installation else ''
    method = _preserve_method(previous, original, summary)
    updated = []
    for field in fields:
        if field is wrap:
            updated.append({**field, 'value': summary})
            if installation is None and method:
                updated.append({'label': _INSTALL, 'value': method})
        elif field is installation and method != previous:
            updated.append({**field, 'value': method})
        else:
            updated.append(field)
    return updated
