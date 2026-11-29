"""Reviewed BOSS service-wrap specifications keep the source dimensions tied to their product."""
import unittest

from estimator.boss_service_wrap import boss_wrap_specification


class BossServiceWrapTests(unittest.TestCase):
    def test_distinguishes_two_products_and_their_respective_layers(self):
        source = ('Install UniWrap™ over the Thermobreak lagging with multiple layers, flush on both sides to a '
                  'minimum 40 mm depth. Fit Thermal Defence Wrap on the top side of the floor with a 600 mm 1st '
                  'layer and 300 mm 2nd layer. Wrap length (mm): 600 with 2nd layer 300')
        self.assertEqual(boss_wrap_specification(source),
                         'BOSS UniWrap™, multiple layers over Thermobreak lagging, at least 40 mm deep at each '
                         'face. BOSS Thermal Defence Wrap on top of the floor, first layer 600 mm and second layer 300 mm.')

    def test_pipe_aperture_and_annular_gap_are_not_wrap_dimensions(self):
        source = ('Up to 159 mm copper pipe penetrating 2 layers of BOSS Batt™ protecting an aperture up to '
                  '1100 mm × 1100 mm, with P40-MAK Wrap™ insulation 300 mm to both sides. Wrap length 300 mm.')
        self.assertEqual(boss_wrap_specification(source), 'BOSS P40-MAK Wrap™, 300 mm on both sides.')
        source = ('Fit 4 layers of BOSS UniWrap™ or BOSS PWP Pipe Wrap flush with the face of the separating '
                  'element on both sides installed in the 6.0 mm annular gap. Apply sealant to the ends of the '
                  'BOSS UniWrap™ or BOSS PWP Pipe Wrap on both sides with BOSS FireMastic-HPE™.')
        self.assertEqual(boss_wrap_specification(source), 'BOSS UniWrap™ or BOSS PWP Pipe Wrap, 4 layers, flush at both faces.')

    def test_conflicting_top_side_and_listed_length_both_remain_visible(self):
        for position in ('to the underside', 'mid-depth of the floor'):
            with self.subTest(position=position):
                source = (f'Install up to 12 layers of BOSS UniWrap™ {position}, depending on pipe size. '
                          'Fit P40-MAK Wrap™ 300 mm to the top side. Wrap length 600 mm.')
                result = boss_wrap_specification(source)
                self.assertIn('up to 12 layers', result)
                self.assertIn('depending on pipe size', result)
                self.assertIn('BOSS P40-MAK Wrap™, 300 mm on the top side. Separately listed wrap length 600 mm.', result)

    def test_asymmetric_lengths_and_overlapping_layers(self):
        self.assertEqual(boss_wrap_specification('Extend the pipe insulation 300 mm on the exposed side and '
                                                '900 mm on the unexposed side.'),
                         'Pipe insulation, 300 mm on the exposed side and 900 mm on the unexposed side.')
        source = ('On each side, 580 mm of BOSS Thermal Defence Wrap (two layers, 300 mm long, 20 mm overlap) '
                  'is fitted, sealed at the BOSS Batt™ with FireMastic-300™.')
        self.assertEqual(boss_wrap_specification(source), 'BOSS Thermal Defence Wrap, 580 mm on each side '
                         '(two 300 mm layers with 20 mm overlap).')

    def test_unknown_or_already_concise_text_has_no_replacement(self):
        for source in (None, '', 'Wrap length 300 mm.', 'Fit Thermal Defence Wrap for 350 mm on each side of the wall.',
                       'Fit P40-MAK Wrap™ 300 mm to the top side. Wrap length 600 mm.'):
            with self.subTest(source=source):
                self.assertEqual(boss_wrap_specification(source), '')
