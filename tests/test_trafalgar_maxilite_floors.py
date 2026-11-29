import unittest

from estimator.trafalgar_maxilite_floors import floor_installation_steps


def floor_steps(service, size, *, model='Maxi', barrier='Concrete floor slabs'):
    return floor_installation_steps({
        'System Products': f'FyreBOARD Maxilite, SuperSTOPPER {model}',
        'Barrier Construction': barrier,
        'Service': service,
        'Service Size / Configuration': size,
    })


class MaxiliteFloorTests(unittest.TestCase):
    def test_combined_floor_wrap_and_deck_fixing_for_both_models(self):
        for model, figure in [('Maxi', '14'), ('Mini', '35')]:
            for barrier in ('Concrete floor slabs', 'Steel Deck floor slabs'):
                with self.subTest(model=model, barrier=barrier):
                    text = ' '.join(floor_steps('Pipes - PEX', 'Up to 32mm', model=model, barrier=barrier))
                    self.assertIn(f'fig. {figure}. Take 25 mm TWrap', text)
                    self.assertEqual('updated four-sided screw-fixed flange' in text, model == 'Mini')
                    self.assertIn('casing and mounting flanges', text)
                    self.assertIn('40 mm intumescent foam snugly around them at both ends', text)
                    self.assertIn('Table 20b gives -/120/-', text)
                    self.assertIn('450 mm from the top face', text)
                    self.assertEqual('excluding rib voids' in text, barrier == 'Steel Deck floor slabs')

    def test_steel_and_copper_keep_selector_diameter_and_assessment_bore(self):
        for material, threshold in [('Steel', 'above NB50 or from 60 mm OD'),
                                    ('Copper', 'above NB40 or from 42 mm OD')]:
            with self.subTest(material=material):
                text = ' '.join(floor_steps(f'Pipes - {material}', 'Up to 100mm OD'))
                self.assertIn(threshold, text)
                self.assertIn('NB100 and 100 mm OD', text)
                self.assertIn('individually for 600 mm from the foam', text)

    def test_stainless_selector_is_narrowed_to_the_assessed_insulated_floor_service(self):
        for model in ('Mini', 'Maxi'):
            for barrier in ('Concrete floor slabs', 'Steel Deck floor slabs'):
                with self.subTest(model=model, barrier=barrier):
                    steps = floor_steps('Pipes - Stainless Steel', 'Up to 100mm OD', model=model, barrier=barrier)
                    self.assertIn('EPS- or PE-insulated stainless-steel chilled-water pipe', steps[0])
                    self.assertIn('up to 50 mm OD and NB50', steps[0])
                    text = ' '.join(steps)
                    self.assertNotRegex(text.lower(), r'\b(?:fig(?:ure)?s?|tables?|pp?|pages?|reports?|fc10266|fco)\b')
                    for requirement in (
                        '-/120/120', '60 mm Maxilite', 'M6 × 100 mm', '50 mm from board edges',
                        'maximum 400 mm apart', '15 × 15 mm FyreFLEX', '5–10 mm gap',
                        'full board depth', 'both faces with at least 10 mm overlap',
                        '8g × 25 mm', 'maximum 200 mm centres', 'Replace the EPS or PE on the top side',
                        'rockwool up to 20 mm thick', 'at least 250 mm above the casing',
                        '40 mm intumescent foam snugly around the insulated pipe at both casing ends',
                        'casing, top flanges and insulated pipe in 25 mm TWrap',
                        'at least 300 mm from the panel top', 'Overlap the seam by at least 50 mm',
                        '4 mm steel ties at 200 mm centres', 'reinforced aluminium tape bands at both ends and the midpoint',
                    ):
                        self.assertIn(requirement, text)
                    self.assertEqual('updated four-sided screw-fixed flanges' in text, model == 'Mini')
                    self.assertEqual('at least 40 mm into concrete' in text, barrier == 'Steel Deck floor slabs')
                    self.assertEqual('excluding rib voids' in text, barrier == 'Steel Deck floor slabs')

    def test_continuous_copper_lagging_has_distinct_floor_component_sources(self):
        for model in ('Mini', 'Maxi'):
            for barrier in ('Concrete floor slabs', 'Steel Deck floor slabs'):
                with self.subTest(model=model, barrier=barrier):
                    text = ' '.join(floor_steps('Pipes - Insulated', 'Copper pipes up to 50mm with FR or PE insulation',
                                                model=model, barrier=barrier))
                    self.assertIn('50 mm OD and NB50', text)
                    self.assertIn('PE insulation up to 20 mm thick continuous under FC10266-01-5 Table 19', text)
                    self.assertIn('FR insulation, use the NB50 copper service in Table 4', text)
                    self.assertIn('fig. 54 permits this slab-assessed service', text)
                    self.assertIn('nitrile composite extending at least 250 mm above the casing', text)
                    self.assertIn('at least 300 mm from the panel', text)

    def test_mixed_load_keeps_lowest_applicable_rating_and_individual_cable_lengths(self):
        text = ' '.join(floor_steps('Mixed Service Penetration',
                                    'Including PVC conduits, metal pipes, pair coil, PEX, power and comms cables.'))
        self.assertIn('lowest applicable rating', text)
        self.assertIn('any service or load outside the table', text)
        self.assertIn('400 mm for CAT6 and 600 mm', text)
