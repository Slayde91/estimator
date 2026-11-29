"""Installation text checked against the SNAP selector and the two SlimDek fire tests."""

from .library_report_links import validate_report_links

SLAB = 'SlimDek 210 Slab (305mm)'
LP100 = 'SNAP 100-D Low Profile Retro'
LP50 = 'SNAP 50 Low Profile Retro'
_REPORT_PDFS = {
    '55989100': 'https://docs.snapcollars.com.au/55989100-Rev-1.pdf',
    '55989400': 'https://docs.snapcollars.com.au/55989400-Rev-1.pdf',
}

# Selector systems 4574–4578, in order. Reports 55989100.1 and 55989400.1,
# Schedule of Components and Appendix 1. For four systems the selector and test
# describe different fittings. Their text identifies the gap without prescribing
# the installation of a different specimen.
_SYSTEMS = {
    'user-technical-78cb71b7dce55f85a6948be3f607b0eb': (
        '55989100', LP100, SLAB, 'HDPE', '110 mm',
        '1. Report 55989100.1, Service A, used 110 mm OD Geberit PE pipe with a measured 4.38 mm wall, passing through a 115 mm core in the deck crown. The slab had 95 mm of concrete above the crown.\n'
        '2. Fit two 13 mm Fyrchek layers against the underside of the deck crown and one 16 mm layer beneath them, web to web. Cut the split boards to the deck profile and core opening as shown in Figures A1.1 and A1.2. Laminate with 8g × 38 mm coarse-thread bugle-head screws.\n'
        '3. Seal the deck-to-board interface and split joint with H.B. Fuller Firesound. Fix the capping to the slab with four 6 × 75 mm Ramset AnkaScrews and M8 zinc-plated washers, 50 mm in from the corners. Form a 10 mm Firesound fillet at the board edges.\n'
        '4. Fit the LP100R-D under the capping with its notch at 90° to the split joint. Anchor through the capping into the concrete with four 6 × 100 mm Ramset AnkaScrews.\n'
        '5. Apply a thin Firesound smoke seal at the upper pipe-to-slab joint. Support the pipe with brackets 500 mm and 1,500 mm above the slab.'),
    'user-technical-13b60d4300225300a9ee0febc2491145': (
        '55989100', LP50, SLAB, 'PVC-DWV', '50 mm',
        'SNAP lists a 50 mm stack without a fitting. Report 55989100.1, Service B, shows a straight coupler inside the LP50R. '
        'Obtain the assessed detail for a plain pipe and the collar fixing count. Item 7 and Figure A1.1 show three fixings, while item 9 specifies four.'),
    'user-technical-a525c785b09e522da69c2311f859835f': (
        '55989100', LP100, SLAB, 'PVC-DWV (SC)', '100 mm',
        'SNAP lists a 100 mm sandwich-core stack without a fitting. Report 55989100.1, Service C, shows a straight coupler inside the LP100R-D and identifies the pipe as uPVC DWV. '
        'Obtain the assessed detail for the sandwich-core pipe passing through the collar without a fitting.'),
    'user-technical-a5bc675d4e0255f7a75668833418628d': (
        '55989100', LP100, SLAB+' + Screed (35mm)', 'PVC-DWV (SC)', '100 mm',
        'SNAP lists a 100 mm sandwich-core floor waste with 35 mm screed and no fitting. Report 55989100.1, Service D, places the four-way riser connection inside the LP100R-D and the grate 35 mm above the slab (Figure A1.3). '
        'Obtain the assessed floor-waste detail confirming the pipe construction and the connection permitted inside the collar.'),
    'user-technical-3d62f42f9ab75bb38b627e802f380ebe': (
        '55989400', LP50, SLAB, 'PVC-DWV', '40 mm',
        'SNAP lists a 40 mm stack without a fitting. Report 55989400.1, Services A and B, shows a straight coupler inside both LP50R collars. '
        'Obtain the assessed detail for a plain pipe and the collar fixing count. Item 7 and Figure A1.1 show three fixings, while item 9 specifies four.'),
}


def _linked_report(field, number):
    labels = [line.strip() for line in field['value'].splitlines() if line.strip()]
    if number not in labels:
        return field
    try:
        validate_report_links(field, user_authored=True)
    except (KeyError, TypeError, ValueError):
        return field
    links = list(field.get('report_links', []))
    url = _REPORT_PDFS[number]
    if any(link['url'] == url and link['label'] != number for link in links):
        return field
    for index, link in enumerate(links):
        if link['label'] == number:
            if link['url'] in _REPORT_PDFS.values() and link['url'] != url:
                links[index] = {**link, 'url': url}
                return {**field, 'report_links': links}
            return field
    links.append({'label': number, 'url': url})
    links.sort(key=lambda link: labels.index(link['label']))
    return {**field, 'report_links': links}


def snap_slimdek_installation(item):
    """Replace only the original placeholder on the matching published selector row."""
    system = _SYSTEMS.get(item.get('id'))
    if not system:
        return item
    report, product, barrier, service, size, installation = system
    expected = {
        'Manufacturer': 'Snap', 'System Products': product, 'Barrier Construction': barrier,
        'Service': service, 'Service Size / Configuration': f'{size}. Fitting allowed: No.',
        'FRL': '-/120/120', 'Orientation': 'Horizontal',
    }
    relevant = [field for field in item['fields'] if field['label'] in expected]
    if len(relevant) != len(expected) or {f['label']: f.get('value') for f in relevant} != expected:
        return item
    reports = [f for f in item['fields'] if f['label'] == 'Report Number']
    steps = [f for f in item['fields'] if f['label'] == 'Installation Details']
    if len(reports) != 1 or len(steps) != 1 or report not in reports[0]['value'].splitlines():
        return item
    legacy = ('1. Fit the collar externally around the pipe at the underside of the SlimDek 210 floor. '
              'Obtain the named SNAP report for the tested deck profile, attachment, pipe support and floor build-up before installation.\n'
              '2. Refer to the relevant report for important installation details and specifications.\n'
              f'3. SNAP supplies report {report} on request.')
    step = steps[0]
    if step.get('value') not in (legacy, installation) or any(step.get(k) for k in ('table', 'tables', 'table_links')):
        return item
    linked = _linked_report(reports[0], report)
    if step['value'] == installation and linked is reports[0]:
        return item
    fields = list(item['fields'])
    fields[fields.index(step)] = {**step, 'value': installation}
    fields[fields.index(reports[0])] = linked
    return {**item, 'fields': fields}
