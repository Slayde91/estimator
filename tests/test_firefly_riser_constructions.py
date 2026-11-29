import unittest

from scripts.publish_firefly_risers import single_layer_cases, wall_constructions


class RiserConstructionTests(unittest.TestCase):
    def test_aac_floor_with_masonry_wall_keeps_both_roles_and_fixings(self):
        cases = {c[1]: c for c in single_layer_cases('V138B', 'AAC floor', {})}
        self.assertTrue({'concrete', 'masonry', 'aac-panel', 'aac-block', 'steel-110', 'timber-90', 'steel-90'} <= cases.keys())
        _, _, _, barrier, steps = cases['masonry']
        for text in ('AAC floor', '60/60/60', 'non-penetrated support — Masonry wall',
                     '143°C and 873°C', 'own weight only'):
            self.assertIn(text, barrier)
        self.assertNotIn('Table', barrier)
        self.assertIn('supporting wall with masonry fixings', steps)
        self.assertNotIn('plasterboard screws', steps)
        self.assertIn('button-head', steps)
        self.assertIn('14g × 75 mm screws and penny washers', steps)
        self.assertNotIn('full height of each riser face', steps)
        self.assertIn('supporting wall with plasterboard screws', cases['timber-90'][4])
        self.assertIn('suitable for the selected AAC wall', cases['aac-panel'][4])
        self.assertIn('Hollow block wall at least 90 mm', cases['hollow-block'][3])
        self.assertIn('90 mm deep', cases['batt-timber-loadbearing'][3])
        self.assertIn('92 mm deep', cases['batt-steel-non-loadbearing'][3])
        self.assertIn('assessed angle-to-wall fixing', cases['batt-timber-loadbearing'][4])
        self.assertNotIn('plasterboard screws', cases['batt-timber-loadbearing'][4])

    def test_90_minute_only_full_height_coating_and_frame_builds(self):
        cases = {r[1]: r for r in single_layer_cases('V138A', 'Concrete floor', {})}
        self.assertIn('full height of each riser face', cases['masonry'][4])
        self.assertIn('245°C and 927°C', cases['masonry'][3])
        self.assertNotIn('timber-90', cases)
        self.assertIn('2 × 13 mm', cases['timber-116'][3])
        self.assertIn('1 × 16 mm', cases['steel-108'][3])
        self.assertIn('525 mm', cases['steel-110'][3])
        self.assertEqual(len(wall_constructions(60)), len(set(r[0] for r in wall_constructions(60))))

    def test_four_sides_have_no_support_wall(self):
        [row] = single_layer_cases('V137B', 'Masonry floor', {})
        self.assertEqual(row[1:3], ('', ''))
        self.assertNotIn('supporting wall', row[4])
        self.assertNotIn('non-penetrated support', row[3])

    def test_v139b_preserves_the_exposure_statement_as_printed(self):
        row = next(single_layer_cases('V139B', 'Masonry floor', {}))
        self.assertIn('Minimum FRL 60/60/60', row[3])
        self.assertIn('245°C and 927°C respectively for 90 minutes', row[3])
        self.assertIn('two supporting walls', row[4])
