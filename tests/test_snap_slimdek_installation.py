import unittest

from estimator.snap_slimdek_installation import snap_slimdek_installation


def record(identifier, report='55989100', product='SNAP 100-D Low Profile Retro',
           material='HDPE', size='110 mm', screed=False):
    installation = (
        '1. Fit the collar externally around the pipe at the underside of the SlimDek 210 floor. '
        'Obtain the named SNAP report for the tested deck profile, attachment, pipe support and floor build-up before installation.\n'
        '2. Refer to the relevant report for important installation details and specifications.\n'
        f'3. SNAP supplies report {report} on request.')
    values = {
        'ID': 'selector', 'Manufacturer': 'Snap', 'System Products': product,
        'Barrier Construction': 'SlimDek 210 Slab (305mm)' + (' + Screed (35mm)' if screed else ''),
        'Orientation': 'Horizontal', 'Service': material, 'Service Size / Configuration': f'{size}. Fitting allowed: No.',
        'FRL': '-/120/120', 'Report Number': report, 'Installation Details': installation,
    }
    return {'id': 'user-technical-' + identifier,
            'fields': [{'label': k, 'value': v} for k, v in values.items()]}


def field(item, label):
    return next(f for f in item['fields'] if f['label'] == label)


class SnapSlimdekTests(unittest.TestCase):
    def test_hdpe_service_a_has_its_two_distinct_fixing_schedules_and_supports(self):
        original = record('78cb71b7dce55f85a6948be3f607b0eb')
        result = snap_slimdek_installation(original)
        text = field(result, 'Installation Details')['value']
        for detail in ('115 mm core', 'Geberit PE', '4.38 mm wall', 'two 13 mm Fyrchek', 'one 16 mm layer',
                       'four 6 × 75 mm', 'four 6 × 100 mm', '90°', '500 mm and 1,500 mm'):
            self.assertIn(detail, text)
        self.assertIn('Obtain the named SNAP report', field(original, 'Installation Details')['value'])
        self.assertIs(snap_slimdek_installation(result), result)

    def test_lp50r_keeps_coupled_specimen_separate_from_plain_stack(self):
        for identifier, report, size in (
                ('13b60d4300225300a9ee0febc2491145', '55989100', '50 mm'),
                ('3d62f42f9ab75bb38b627e802f380ebe', '55989400', '40 mm')):
            with self.subTest(size=size):
                item = record(identifier, report, 'SNAP 50 Low Profile Retro', 'PVC-DWV', size)
                text = field(snap_slimdek_installation(item), 'Installation Details')['value']
                self.assertIn('straight coupler', text)
                self.assertIn('assessed detail for a plain pipe', text)
                self.assertIn('three fixings, while item 9 specifies four', text)
                self.assertNotIn('Anchor through', text)

    def test_floor_waste_and_stack_have_distinct_evidence_gaps(self):
        stack = record('a525c785b09e522da69c2311f859835f', material='PVC-DWV (SC)', size='100 mm')
        waste = record('a5bc675d4e0255f7a75668833418628d', material='PVC-DWV (SC)', size='100 mm', screed=True)
        stack_text = field(snap_slimdek_installation(stack), 'Installation Details')['value']
        waste_text = field(snap_slimdek_installation(waste), 'Installation Details')['value']
        self.assertIn('sandwich-core stack', stack_text)
        self.assertIn('Service C', stack_text)
        self.assertIn('sandwich-core floor waste', waste_text)
        self.assertIn('four-way riser connection', waste_text)
        self.assertIn('Service D', waste_text)

    def test_manual_edits_or_changed_configuration_are_preserved(self):
        for label, value in [('Installation Details', 'Specifically reviewed installation'),
                             ('FRL', '-/60/60'), ('Service Size / Configuration', '110 mm. Fitting allowed: Yes.'),
                             ('Report Number', 'another assessment')]:
            with self.subTest(label=label):
                item = record('78cb71b7dce55f85a6948be3f607b0eb')
                field(item, label)['value'] = value
                self.assertIs(snap_slimdek_installation(item), item)

    def test_official_pdf_is_bound_to_the_correct_label_once(self):
        item = record('78cb71b7dce55f85a6948be3f607b0eb')
        report = field(item, 'Report Number')
        report['value'] = 'Supplement\n55989100'
        supplement = {'label': 'Supplement', 'url': 'https://example.org/already-linked.pdf'}
        report['report_links'] = [supplement]
        linked = field(snap_slimdek_installation(item), 'Report Number')
        url = 'https://docs.snapcollars.com.au/55989100-Rev-1.pdf'
        self.assertEqual(linked['value'], report['value'])
        self.assertEqual(linked['report_links'], [supplement, {'label': '55989100', 'url': url}])
        report['report_links'].append({'label': '55989100', 'url': 'https://docs.snapcollars.com.au/55989400-Rev-1.pdf'})
        self.assertEqual(field(snap_slimdek_installation(item), 'Report Number'), linked)
        existing = {'label': '55989100', 'url': 'https://example.org/matching-reviewed-report.pdf'}
        report['report_links'] = [supplement, existing]
        self.assertEqual(field(snap_slimdek_installation(item), 'Report Number')['report_links'], [supplement, existing])
