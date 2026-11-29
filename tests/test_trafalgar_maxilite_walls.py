import unittest

from estimator.trafalgar_maxilite_walls import (
    sprinkler_wall_alternative_key, sprinkler_wall_construction, wall_installation_steps,
)


class MaxiliteWallTests(unittest.TestCase):
    def test_reviewed_wall_casing_and_service_combinations(self):
        constructions = (
            ('Shaftliner (CH Stud 25mm + 2x16mm)', 'Maxi', '64 mm CH steel studs', 'trafalgar-selector-4270'),
            ('Shaftliner (CH Stud 25mm + 2x16mm)', 'Mini', '64 mm CH steel studs', 'trafalgar-selector-4270'),
            ('Concrete/Masonry', 'Maxi', 'masonry anchors', 'trafalgar-selector-4408'),
            ('Concrete/Masonry', 'Mini', 'masonry anchors', 'trafalgar-selector-4408'),
            ('Double Layer FR Plasterboard (Min. 2x13mm)', 'Mini', '64 mm', 'trafalgar-selector-4482'),
        )
        services = {
            'Pipes - PVC Floor Waste, Pipes - PVC Stack': ('cPVC sprinkler pipe', '40 mm intumescent foam plugs'),
            'Cable Trays': ('1000 mm', '600 mm from each wall face'),
            'Mixed Service Penetration': ('lowest rating', '450 mm for D2'),
        }
        for wall, casing, host_detail, collar_record in constructions:
            for service, required in services.items():
                with self.subTest(wall=wall, casing=casing, service=service):
                    steps = wall_installation_steps({
                        'System Products': f'FyreBOARD Maxilite, SuperSTOPPER {casing}',
                        'Barrier Construction': wall, 'Service': service,
                    })
                    detail = '\n'.join(steps)
                    self.assertIn(required[0], detail)
                    self.assertIn(required[1], detail)
                    self.assertNotIn('until an assessed joint', detail)
                    if service.startswith('Pipes'):
                        self.assertIn('NB50', steps[0])
                        self.assertIn('60 mm OD', steps[0])
                        host = sprinkler_wall_construction(wall)
                        self.assertIn('-/120/120', host)
                        self.assertNotRegex(detail, r'(?i)\b(?:tables?|fig(?:ure)?s?|pages?|reports?|'
                                                   r'manual|drawings?|FCO|FC10266|FC11190)\b|\bp\.\s*\d|§')
                        for part in ('15×15 mm', 'outer board edge', 'inside opening perimeter',
                                     '40 mm intumescent foam plugs', '25 mm TWrap', 'casing and flanges on both faces',
                                     '50 mm', '200 mm centres', 'reinforced aluminium foil tape'):
                            self.assertIn(part, detail)
                        self.assertIn('300 mm from each wall face', detail)
                        self.assertEqual(sprinkler_wall_alternative_key(wall), collar_record)
                        self.assertNotIn('FyreCOLLAR', detail)
                        if wall == 'Concrete/Masonry':
                            self.assertIn('90 mm thick', host)
                            self.assertIn('AS 3700 solid masonry', host)
                            self.assertIn('M6×100 mm', detail)
                            self.assertIn('50 mm from edges', detail)
                        else:
                            for part in ('150 mm centres', '50×50×0.9 mm', '1200 mm',
                                         '20 mm apart', '8g×45 mm', '8g×80 mm'):
                                self.assertIn(part, detail)
                            if wall.startswith('Shaftliner'):
                                self.assertIn('25 mm shaftliner', host)
                                self.assertIn('2×16 mm', host)
                                self.assertIn('64 mm CH steel studs', host)
                                self.assertIn('plasterboard side only', detail)
                            else:
                                self.assertIn('2×13 mm', host)
                                self.assertIn('64 mm steel studs', host)
                        corrected = wall_installation_steps({
                            'System Products': f'FyreBOARD Maxilite, SuperSTOPPER {casing}',
                            'Barrier Construction': wall, 'Service': 'cPVC sprinkler pipe',
                        })
                        self.assertEqual(corrected, steps)
                    else:
                        self.assertIn(host_detail, detail)
                        self.assertIn('casing and mounting flanges on both wall faces', detail)
                        self.assertIn('Fig. 19' if wall == 'Concrete/Masonry' else 'Fig. 20', detail)
                        self.assertIn('Figs. 24 and 33' if casing == 'Mini' else 'Fig. 12', detail)
                        self.assertIn('Figs. 34 and 62' if casing == 'Mini' else 'Figs. 13 and 62', detail)
                        self.assertNotIn(collar_record, detail)
