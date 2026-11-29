"""Service Wrap summaries for reviewed BOSS library wording."""


_UNI = 'BOSS UniWrap™'
_ALTERNATIVES = f'{_UNI} or BOSS PWP Pipe Wrap'
_THERMAL = 'BOSS Thermal Defence Wrap'
_P40 = 'BOSS P40-MAK Wrap™'


def _reviewed_summaries():
    summaries = {}
    lagging = ('Install UniWrap™ over the Thermobreak lagging with multiple layers, flush on both sides '
               'to a minimum 40 mm depth. ')
    lagging_spec = f'{_UNI}, multiple layers over Thermobreak lagging, at least 40 mm deep at each face. '
    for length in (250, 300, 600):
        source = f'Fit Thermal Defence Wrap for {length} mm on each side of the wall.'
        spec = f'{_THERMAL}, {length} mm on each side of the wall.'
        summaries[source] = spec
        summaries[lagging + source] = lagging_spec + spec
    top_layers = ('Fit Thermal Defence Wrap on the top side of the floor with a 600 mm 1st layer and 300 mm '
                  '2nd layer. Wrap length (mm): 600 with 2nd layer 300')
    top_spec = f'{_THERMAL} on top of the floor, first layer 600 mm and second layer 300 mm.'
    summaries[top_layers] = top_spec
    summaries[lagging + top_layers] = lagging_spec + top_spec

    for length in (300, 600):
        for side in ('both sides', 'the top side'):
            source = f'Fit P40-MAK Wrap™ {length} mm to {side}. Wrap length {length} mm.'
            spec = f'{_P40}, {length} mm on {side}.'
            summaries[source] = spec
            if side == 'both sides':
                summaries[f'Install BOSS UniWrap™ on both sides. {source}'] = f'{_UNI} on both sides. {spec}'
    for length in (400, 600, 1000):
        summaries[f'Extend the insulation wrap {length} mm on both sides.'] = f'Insulation wrap, {length} mm on both sides.'
    for exposed, unexposed in ((300, 600), (400, 600), (300, 300), (300, 900), (400, 400), (300, 400)):
        sides = f'{exposed} mm on the exposed side and {unexposed} mm on the unexposed side.'
        summaries['Extend the pipe insulation ' + sides] = 'Pipe insulation, ' + sides
    for length in (400, 600):
        summaries[f'Install {length} mm length of {_P40} to the top side of the system.'] = f'{_P40}, {length} mm on the top side.'

    faces = 'flush with the face of the separating element on both sides'
    both_faces = 'flush at both faces'
    for layers in (1, 2):
        count = '1 layer' if layers == 1 else '2 layers'
        summaries[f'Fit {count} of {_ALTERNATIVES} encased in a metal sleeve, {faces}.'] = (
            f'{_ALTERNATIVES}, {count}, {both_faces}.')
    end_seal = f'Apply sealant to the ends of the {_ALTERNATIVES} on both sides'
    for layers, gaps in ((3, (15, 21, 31, 38)), (4, (6, 10)), (5, (23, 30, 35, 42))):
        source = f'Fit {layers} layers of {_ALTERNATIVES} {faces}'
        spec = f'{_ALTERNATIVES}, {layers} layers, {both_faces}.'
        for gap in gaps:
            gap_source = f'{source} installed in the {gap}.0 mm annular gap.'
            if layers == 4:
                gap_source += f' {end_seal} with BOSS FireMastic-HPE™.'
            summaries[gap_source] = spec
        if layers == 3:
            summaries[f'{source}. {end_seal}.'] = spec
        if layers == 5:
            summaries[source + '.'] = spec
    for size, material, length in ((220, 'steel', 300), (60, 'steel', 300), (159, 'steel', 300),
                                   (159, 'copper', 300), (150, 'steel', 600), (150, 'copper', 600),
                                   (42, 'steel', 300), (42, 'copper', 300)):
        source = (f'Up to {size} mm {material} pipe penetrating 2 layers of BOSS Batt™ protecting an aperture '
                  f'up to 1100 mm × 1100 mm, with P40-MAK Wrap™ insulation {length} mm to both sides. '
                  f'Wrap length {length} mm.')
        summaries[source] = f'{_P40}, {length} mm on both sides.'
    for layers in (2, 10):
        summaries[f'Cast {layers} layers of {_UNI} into the BOSS FireMortar-360™ at mid-depth.'] = (
            f'{_UNI}, {layers} layers at mid-depth of the BOSS FireMortar-360™.')
    for position, face in (('to the underside', 'on the underside'), ('mid-depth of the floor', 'at floor mid-depth')):
        for condition, listed_length in (('2 layers', 300), ('up to 12 layers', 600)):
            conditional = ', depending on pipe size' if listed_length == 600 else ''
            source = (f'Install {condition} of {_UNI} {position}{conditional}. Fit P40-MAK Wrap™ 300 mm to '
                      f'the top side. Wrap length {listed_length} mm.')
            spec = f'{_UNI}, {condition} {face}{conditional}. {_P40}, 300 mm on the top side.'
            if listed_length != 300:
                spec += f' Separately listed wrap length {listed_length} mm.'
            summaries[source] = spec

    summaries.update({
        'Fit P40 MAK Wrap to be installed 600 mm on both sides.': f'{_P40}, 600 mm on both sides.',
        'Wrap the system was then with BOSS P40-MAK Wrap for 300 mm on both sides.': f'{_P40}, 300 mm on both sides.',
        'Wrap service is further with P40 MAK Wrap insulation to 600 mm on both sides.': f'{_P40}, 600 mm on both sides.',
        f'Install 4-layers of {_UNI} around the service flush to each face of the wall system.':
            f'{_UNI}, 4 layers flush at each wall face.',
        f'Fit 2 layers of {_UNI} {faces}.': f'{_UNI}, 2 layers, {both_faces}.',
        f'Wrap 2 layers of {_P40} around the system 300 mm on both sides from the sealant edge.':
            f'{_P40}, 2 layers extending 300 mm on both sides from the sealant edge.',
        f'Fit 300 mm wide {_P40} around services on both sides.': f'{_P40}, 300 mm wide, on both sides.',
        f'Wrap the service to 300 mm with {_THERMAL}™ on the top side. Wrap length 300 mm.':
            f'{_THERMAL}™, 300 mm on the top side.',
        f'On each side, 580 mm of {_THERMAL} (two layers, 300 mm long, 20 mm overlap) is fitted, '
        'sealed at the BOSS Batt™ with FireMastic-300™.':
            f'{_THERMAL}, 580 mm on each side (two 300 mm layers with 20 mm overlap).',
        'For A2, install P40 MAK Wrap 600 mm on both sides.': f'{_P40}, 600 mm on both sides for A2.',
        f'Cast 10 layers of {_ALTERNATIVES} into the BOSS FireMortar-360 mid-depth of the floor.':
            f'{_ALTERNATIVES}, 10 layers at floor mid-depth in BOSS FireMortar-360.',
        f'Install a 2 mm thick x 40 mm wide strip of {_UNI} internally on the back face of the wallbox.':
            f'{_UNI} strip, 2 mm thick × 40 mm wide, on the inside back face of the wallbox.',
        f'Wrap the cable tray and services to 600 mm with {_THERMAL}™ on the top side. Wrap length 600 mm.':
            f'{_THERMAL}™, 600 mm on the top side of the cable tray and services.',
        f'105 mm high x 6 mm thick {_THERMAL} inside the ceiling cavity, flush with the underside of the '
        f'ceiling system. A layer of 2 mm thick {_UNI} flush with the underside of the ceiling system '
        'around the BOSS Thermal Defence Wrap.':
            f'{_THERMAL}, 105 mm high × 6 mm thick, with one 2 mm thick layer of {_UNI} around it. '
            'Both flush with the ceiling underside.',
        f'Wrap the pipe to 300 mm with {_THERMAL}™ on the unexposed side.': f'{_THERMAL}™, 300 mm on the unexposed side.',
        f'Wrap the pipe to 300 mm with {_THERMAL}™ on the exposed side.': f'{_THERMAL}™, 300 mm on the exposed side.',
        f'Wrap the service with 600 mm of {_THERMAL}™.': f'{_THERMAL}™, 600 mm.',
        f'Wrap the cable tray and services on the top side for 600 mm with {_P40}.':
            f'{_P40}, 600 mm on the top side of the cable tray and services.',
        f'Wrap the cable tray and services to be also on the top side for 600 mm with {_P40}.':
            f'{_P40}, 600 mm on the top side of the cable tray and services.',
        'Fit multiple layers of BOSS UniWrap over the lagging, at least 40 mm deep and flush at each face. '
        'Fit BOSS Thermal Defence Wrap over the lagged pipe for 600 mm on each side, butted to the wall.':
            f'{_UNI}, multiple layers over lagging, at least 40 mm deep at each face. '
            f'{_THERMAL}, 600 mm on each side of the wall over the lagged pipe.',
    })
    return summaries


_REVIEWED = _reviewed_summaries()


def boss_wrap_specification(text):
    return _REVIEWED.get(text, '') if isinstance(text, str) else ''
