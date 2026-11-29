"""Publish the individual Table 97 FRLs for the reviewed wrap-free T000425 assemblies."""

# FAS210123 R2.0, Table 97, printed pages 163 and 164. Match the listed
# designations exactly. The table includes 410UB53 (not every 410UB section).
_SIXTY = frozenset("""150UB14 180UB16 200UB18 180UB18 150UB18 200UB22 250UB25
    200UB25 200UB29 310UB32 250UB31 250UB37 310UB40 360UB44 310UB46 360UB50 410UB53""".split())
_FORTY_FIVE = frozenset("""360UB56 410UB59 460UB67 460UB74 530UB80 460UB82
    530UB92 610UB101 610UB113 610UB125""".split())
_DRAWING = '281c0a4b64502d9be310862f6579ba9770cc1b5fff6f8e09f7c38c3e24290024'
_WALL_REPORT = 'FAS 200363'
_WALL_REPORT_URL = 'https://tfire.com.au/documents/FyreBATT-50-Substrate-Bulkheads'
_LEGACY = ('The 30-minute insulation classification conservatively reflects the lower '
           '45-minute assessment in the Section 5 narrative and Table 97.')
# Prior published wording is used only to recognise retained drawing assignments.
_SIXTY_NOTE = ('FAS210123 R2.0 Table 97 on page 164 lists this wrap-free beam at -/120/60. '
               'The discussion on page 110 limits insulation to 45 minutes for sizes above '
               '150UB14. Confirm this discrepancy with the report issuer before relying on '
               '60 minutes of insulation. The wall and aperture seal also limit the system FRL.')
_FORTY_FIVE_NOTE = ('FAS210123 R2.0 Table 97 on page 163 lists this wrap-free beam at -/120/45. '
                    'The wall and aperture seal also limit the system FRL.')


def project_wrap_free_beams(data):
    """Match the service row and the individually reviewed wall/opening assembly.

    The existing 150UB14 row for that same assembly documents its host limit
    for a 60-minute service. Keep the reviewed integrity and opening limits.
    The submitted assessment, drawing and manual edit fingerprints stay intact.
    """
    records = data['_technical_public_records']
    previous, hosts, candidates = {}, {}, []
    for key, record in records.items():
        if record.get('source_label') != 'Trafalgar selector · FyreBATT 50' or record.get('editable'):
            continue
        if not any(s.get('sha256') == _DRAWING for s in record.get('sources', ())):
            continue
        fields = {f['label']: f.get('value', '') for f in record['fields']}
        if (fields.get('Service Wrap') != 'Wrap Free' or fields.get('Service') != 'Structural Elements'
                or fields.get('System Products') != 'FyreBATT 50, FyreMASTIC A-R'
                or 'T000425' not in fields.get('Assessment Scope', '')):
            continue
        size = fields.get('Service Size / Configuration', '')
        host = tuple(fields.get(name, '') for name in ('Barrier Construction', 'Maximum Opening Size',
                                                        'Seal Depth / Fillet Size', 'Installation Details'))
        old = fields.get('FRL')
        if data['_technical_discovery'][key].get('frl') != [old]:
            continue
        if size == 'Unwrapped universal beam 150UB14' and old in {'-/60/60', '-/120/60'}:
            hosts.setdefault(host, set()).add(old)
            candidates.append((key, old, '150UB14', host))
        elif (size in _SIXTY or size in _FORTY_FIVE) and _LEGACY in fields['Assessment Scope']:
            if old in {'-/60/30', '-/120/30'}:
                candidates.append((key, old, size, host))

    displays = dict(data.get('_technical_variant_display', {}))
    for key, old, size, host in candidates:
        if hosts.get(host) != {old[:-2] + '60'}:
            continue
        minutes, note = (60, _SIXTY_NOTE) if size in _SIXTY else (45, _FORTY_FIVE_NOTE)
        new = old[:-2] + str(minutes)
        record = records[key]
        fields = []
        cites_wall_report = False
        for field in record['fields']:
            if field['label'] == 'FRL':
                field = {**field, 'value': new}
            elif field['label'] == 'Assessment Scope':
                cites_wall_report = 'FAS200363R2.4' in ''.join(field['value'].split())
                field = {**field, 'value': field['value'].replace(_LEGACY, note)}
            fields.append(field)
        corrected = {**record, 'filter_values': {**record['filter_values'], 'frl': [new]}}
        for name in ('title', 'subtitle', 'configuration'):
            if name in corrected:
                corrected[name] = corrected[name].replace(old, new)
        # An assigned drawing can be bound to either the original supplier
        # caption or the review published before Assessment Scope was removed.
        previous[key] = (record,) if old == new else (record, {**corrected, 'fields': fields})
        facets = {**data['_technical_discovery'][key], 'frl': [new]}
        public_fields = [field for field in fields if field['label'] != 'Assessment Scope']
        for index, field in enumerate(public_fields):
            if field['label'] == 'Report Number' and cites_wall_report:
                reports = field['value'].splitlines()
                if _WALL_REPORT not in reports:
                    public_fields[index] = {**field, 'value': '\n'.join([*reports, _WALL_REPORT]),
                                            'report_links': [*field.get('report_links', []),
                                                             {'label': _WALL_REPORT, 'url': _WALL_REPORT_URL}]}
                facets['report'] = list(dict.fromkeys([*facets.get('report', []), _WALL_REPORT]))
                corrected['filter_values'] = {**corrected['filter_values'], 'report': facets['report']}
        records[key] = {**corrected, 'fields': public_fields}
        data['_technical_discovery'][key] = facets
        if key in displays:
            title, addresses, display = displays[key]
            displays[key] = (title.replace(old, new), addresses,
                             {name: value.replace(old, new) for name, value in display.items()})
    data['_technical_variant_display'] = displays
    return previous
