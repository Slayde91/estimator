from copy import deepcopy
import unittest

from estimator.library_report_links import validate_report_links
from estimator.trafalgar_remaining_early import _maxilite_installation, _maxilite_reference_fields, reviewed_early_fields


class RemainingTrafalgarTests(unittest.TestCase):
    def test_aac_penetration_shows_its_standard_rating_and_opening_limits(self):
        values = {'Orientation': 'Vertical', 'Barrier Construction': 'Hebel 75mm',
                  'System Products': 'FyreBOARD Maxilite, SuperSTOPPER Maxi',
                  'Service': 'Pipes - Copper', 'FRL': '-/90/90 (Min. 60mm Maxilite)',
                  'Maximum Opening Size': 'Size of aperture to be maximum 1.8m long and have a maximum area of 1.62m²'}
        fields = [{'label': label, 'value': value} for label, value in values.items()]
        public = {f['label']: f for f in _maxilite_reference_fields(fields, values)}
        self.assertNotIn('Maxilite flat seal FRL', public)
        self.assertEqual(public['FRL']['value'], '-/90/30')
        opening = public['Maximum Opening Size']
        self.assertNotIn('table', opening)
        self.assertNotIn('table_captions', opening)
        self.assertIn('1.8 m long and 1.62 m²', opening['value'])
        self.assertIn('150 mm from each casing cutout edge to the outer board edge for spans up to 850 mm', opening['value'])
        self.assertIn('For longer spans, use the minimum board margin', opening['value'])

    def test_exact_cable_record_preserves_assessed_seal_and_marks_unresolved_loading(self):
        record = {'id': 'trafalgar-selector-7934', 'source_label': 'Trafalgar selector · Service Penetrations'}
        fields = [{'label': name, 'value': value, **({'source_labels': [origin]} if origin else {})}
                  for name, value, origin in (
                      ('ID', '7934', 'ID'), ('Manufacturer', 'Trafalgar', 'Manufacturer'),
                      ('System Products', 'FyreFLEX Sealant', 'System Recommendation'),
                      ('Barrier Type', 'Floors', 'Fire Barrier Type (Selector Search)'),
                      ('Orientation', 'Horizontal', None),
                      ('Barrier Construction', 'Concrete floor slabs', 'Substrate (Selector Search)'),
                      ('Service', 'Cables - Power', 'Service'),
                      ('Service Size / Configuration', 'Up to 20x TPS Cables', 'Service Size'),
                      ('FRL', '-/120/120', 'FRL'), ('Annular Gap', 'up to 10mm', 'Max Opening Size'),
                      ('Service Wrap', 'No TWrap required', 'Service Wrap'),
                      ('Seal Depth / Fillet Size', '60mm / 30x30mm (Underside)', 'Fill Depth / Fillet Size'),
                      ('Report Number', '25SFR00003', 'Report Number'))]
        original = deepcopy(fields)
        reviewed = reviewed_early_fields(record, fields)
        installation = next(f for f in reviewed if f['label'] == 'Installation Details')
        lines = installation['value'].splitlines()
        self.assertEqual([line.split(' ', 2)[:2] for line in lines],
                         [['1.', 'Hold'], ['2.', 'Compare'], ['3.', 'Check']])
        self.assertIn('67 mm bore', installation['value'])
        self.assertIn('cable schedule', installation['value'])
        self.assertEqual(original, fields)
        self.assertIs(reviewed_early_fields(record, reviewed), reviewed)
        fields[-1]['value'] = 'Different test'
        self.assertIs(reviewed_early_fields(record, fields), fields)

    def test_fibre_floor_cases_cover_nbn_and_cabled_conduit_at_each_casing(self):
        for casing in ('Mini', 'Maxi'):
            with self.subTest(casing=casing):
                values = {
                    'System Products': f'FyreBOARD Maxilite, SuperSTOPPER {casing}',
                    'Orientation': 'Horizontal', 'Service': 'Cables - Fibre Optic',
                    'Service Size / Configuration': 'Fibre Optic Cables',
                }
                instructions = _maxilite_installation(values)
                self.assertIn('concrete slab or a steel-deck concrete slab', instructions)
                self.assertIn(f'SuperSTOPPER {casing}', instructions)
                self.assertIn('Table 19', instructions)
                self.assertIn('NBN-grade fibre-optic cable', instructions)
                self.assertIn('Table 4, p. 19', instructions)
                self.assertIn('Fig. 54', instructions)
                self.assertIn('32 mm and NB32', instructions)
                self.assertIn('300 mm above the top face', instructions)
                self.assertIn('other exposed cable type, tray or bundle', instructions)
                self.assertIn('excluding rib voids', instructions)
                fields = _maxilite_reference_fields([
                    {'label': 'Service Size / Configuration', 'value': 'Fibre Optic Cables'},
                    {'label': 'Service Wrap', 'value': '300mm'},
                ], values)
                self.assertIn('NBN-grade', fields[0]['value'])
                self.assertIn('uPVC conduit', fields[0]['value'])
                self.assertIn('300 mm', fields[1]['value'])

    def test_copper_summary_distinguishes_pe_and_continuous_fr(self):
        values = {'Orientation': 'Horizontal', 'Barrier Construction': 'Concrete floor slabs',
                  'Service': 'Pipes - Insulated', 'Service Size / Configuration': 'Copper pipes up to 50mm with FR or PE insulation'}
        fields = _maxilite_reference_fields([{'label': 'Service Size / Configuration', 'value': values['Service Size / Configuration']},
                                             {'label': 'Service Wrap', 'value': '300mm'}], values)
        self.assertIn('continuous FR insulation under BRANZ Table 4', fields[0]['value'])
        self.assertIn('PE insulation up to 20 mm thick under Table 19', fields[0]['value'])
        self.assertIn('at least 300 mm', fields[1]['value'])

    def test_floor_summary_matches_wrap_threshold_and_retains_both_report_links(self):
        transit_link = {'label': 'FC10266-01-5',
                        'url': 'https://tfire.com.au/documents/Superstopper-orange-box-Range-Test-Report'}
        source = [{'label': 'Service Wrap', 'value': '450mm and 600mm from foam for pipes 60-100mm'},
                  {'label': 'Report Number', 'value': transit_link['label'], 'report_links': [transit_link]}]
        reviewed = _maxilite_reference_fields(source, {'Orientation': 'Horizontal', 'Service': 'Pipes - Copper',
                                                        'Barrier Construction': 'Concrete floor slabs'})
        self.assertIn('NB40', reviewed[0]['value'])
        self.assertIn('600 mm from the foam', reviewed[0]['value'])
        reports = reviewed[1]
        self.assertEqual(reports['report_links'][0], transit_link)
        self.assertEqual(reports['report_links'][1]['label'], 'FCO 2586 Revision I')
        validate_report_links(reports)
        self.assertEqual(len(source[1]['report_links']), 1)
