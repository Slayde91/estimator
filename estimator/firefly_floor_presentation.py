"""Present the selected INEX floor build-up in the Firefly timber-floor systems."""
from dataclasses import dataclass
from functools import lru_cache
import re


_REPORT_TABLES = {'FAS190234 RIR1.14': '7', 'FAS190236 RIR1.25A': '9'}
_BUILD_UP = re.compile(
    r'Table (?P<table>[79]) ID (?P<id>10|[1-9])\. Floor lining \(topside\): (?P<top>[^.]+)\. '
    r'(?:(?:Ceiling lining \(underside\)|Underside lining): (?P<ceiling>.+?)\. )?'
    r'Joists: (?P<frame>[^.]+)\. (?P<maximum>This is the maximum source-listed separating-element rating; )?'
    r'Separating element must achieve (?P<rating>(?P<minutes>60|90|120|180)/(?P=minutes)/(?P=minutes)) '
    r'for the stated fire direction\.')
_FRAMES = {
    'Solid timber or steel joist, beam, purlin or truss': ('solid timber or steel framing', 'solid timber or steel joists, beams, purlins or trusses'),
    'Solid timber joist, beam, purlin or truss': ('solid timber framing', 'solid timber joists, beams, purlins or trusses'),
    'Steel joist, purlin or truss': ('steel framing', 'steel joists, purlins or trusses'),
}
_MIXED = '1 × 19 mm plywood or particleboard + 1 × 19 mm INEX>FLOOR19'
_DOUBLE = '2 × 19 mm INEX>FLOOR19'
_PLASTER = '2 × 16 mm fire-rated plasterboard'
_DIRECTIONS = {'Fire from above and below': 'fire from above or below', 'Fire from above only': 'fire from above only'}
_CAPTION_PART = re.compile(r'Table [79] ID \d+\. Floor lining \(topside\):[^·]*?(?=\s*·|$)')
_CONSTRUCTION_STEP = re.compile(
    r'^(?:\d+\. )?For supporting construction 1 [–-] 3: The particleboard layer around the service must be replaced '
    r'with INEX floor 19\. The layer of INEX floor 19 must extend at least 50 mm from all sides of the service '
    r'for exposure from above only and 100 mm from all sides of the service for exposure from below\.(?: •)?$')


@dataclass(frozen=True)
class FloorBuildUp:
    number: int
    direction: str
    heading: str
    construction: str


@lru_cache(maxsize=128)
def _selected(report, barrier, fire):
    match = _BUILD_UP.fullmatch(barrier)
    if not match or match['table'] != _REPORT_TABLES.get(report) or fire not in _DIRECTIONS:
        return None
    number = int(match['id'])
    frame = match['frame']
    top = match['top']
    if frame not in _FRAMES or top not in (_MIXED, _DOUBLE):
        return None
    minutes = int(match['minutes'])
    direction = _DIRECTIONS[fire]
    short_frame, framing = _FRAMES[frame]
    heading = [short_frame.capitalize(), top]
    parts = [f'{top} over {framing}.']
    ceiling = match['ceiling'] or ''
    direct_fix = _PLASTER + ' directly fixed to the underside of the structure'
    channel_fix = _PLASTER + ' fixed on an approved furring channel system'
    both_fix = direct_fix + f' or on an approved furring channel system; see requirements in Table {match["table"]} ID 7'
    channel = False
    # FAS200398 / 38725600 R5.1, ID 7 and §5.3.6. Revision R5.1 changes
    # wording/orientation from R5.0, cited by both Firefly reports. Keep the
    # channel alternative only for its assessed board layers and duration.
    if ceiling in (direct_fix, channel_fix, both_fix):
        direct = ceiling in (direct_fix, both_fix)
        channel = ceiling in (channel_fix, both_fix) and (
            minutes == 60 or (minutes in (90, 120) and top == _DOUBLE))
        if not direct and not channel:
            return None
        fixing = ('direct or channel-fixed' if direct and channel else
                  'direct-fixed' if direct else 'channel-fixed')
        heading.append(fixing + ' ceiling')
        mounting = ('fixed directly to the framing or on resilient furring channels' if direct and channel else
                    'fixed directly to the framing' if direct else 'fixed on resilient furring channels')
        parts.append(f'{_PLASTER} underneath, {mounting}.')
    elif ceiling == '1 × 6 mm fibre cement board':
        heading.append('6 mm fibre cement ceiling')
        parts.append('1 × 6 mm fibre cement board underneath.')
    elif ceiling == 'NIL':
        heading.append('unlined underside')
        parts.append('No underside lining.')
    elif number == 10 and not ceiling:
        heading.append('patched floor')
        parts.append('A floor patch uses 2 × 19 mm INEX>FLOOR19 over a hole up to 300 × 300 mm, '
                     'overlapping all edges by at least 50 mm.')
    else:
        return None
    bound = 'up to ' if match['maximum'] else ''
    rating = f'{bound}{match["rating"]} for {direction}'
    heading.append('floor ' + rating)
    parts.append('Separating floor FRL ' + rating + '.')
    if channel:
        # The timber minimum applies to the channel support, not to steel or
        # to an independently assessed directly fixed assembly.
        mounting = ('For the channel option, use ' if direct else 'Use ')
        parts.append(mounting + '0.42 mm Siniat furring channels perpendicular to the joists at 600 mm centres. '
                     'Fix the tested resilient mounts to the joists.')
        if 'timber' in frame.casefold():
            parts.append('Timber joists supporting the channels must be at least 140 mm deep × 45 mm wide.')
    return FloorBuildUp(number, direction, ', '.join(heading), ' '.join(parts))


def selected_floor(record):
    report = record.get('source_label')
    if report not in _REPORT_TABLES:
        return None
    values = {f['label']: f.get('value', '') for f in record.get('fields', ())}
    return _selected(report, values.get('Barrier Construction', '').strip(), values.get('Fire exposure', '').strip())


def floor_caption(text, floor):
    return _CAPTION_PART.sub(lambda _: floor.heading, text)


def floor_fields(fields, floor):
    """Apply after source-row/table validation and ordinary step formatting."""
    result = []
    for field in fields:
        value = field.get('value', '')
        if field['label'] == 'Barrier Construction':
            field = {**field, 'value': floor.construction}
        elif field['label'] == 'Installation Details' and 'For supporting construction 1 ' in value:
            steps = []
            for line in value.splitlines():
                if _CONSTRUCTION_STEP.fullmatch(line):
                    if floor.number > 3:
                        continue
                    allowance = 50 if floor.direction.endswith('above only') else 100
                    line = (f'Where the floor contains particleboard, replace it around the service with '
                            f'19 mm INEX>FLOOR19 extending at least {allowance} mm on every side.')
                steps.append(re.sub(r'^\d+\.\s*', '', line))
            field = {**field, 'value': '\n'.join(f'{i}. {step}' for i, step in enumerate(steps, 1))}
        result.append(field)
    return result
