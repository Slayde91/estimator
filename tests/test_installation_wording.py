import unittest

from estimator.installation_wording import installation_wording


class InstallationWordingTests(unittest.TestCase):
    def test_distinct_boss_sealants_stay_on_their_assessed_faces(self):
        text = ('BOSS FireMastic-300™ sealant is used to the top side and '
                'BOSS FireMastic-HPE™ sealant is used to the underside.')
        self.assertEqual(installation_wording(text, 'BOSS'),
                         'Apply BOSS FireMastic-300™ sealant to the top side and '
                         'BOSS FireMastic-HPE™ sealant to the underside.')

    def test_promat_opening_fixings_and_sides(self):
        text = 'Maximum opening: 100 x 125 mm, Fixings: Steel anchors. Location: Wall - both sides.'
        self.assertEqual(installation_wording(text, 'Promat'),
                         'Limit the opening to 100 x 125 mm. Use Steel anchors. Install on both wall faces.')

    def test_snap_channel_and_paint_conditions(self):
        text = ('Where the penetration intersects, or the collar covers, the channel in the metal deck, '
                'the channel is to be filled with Snap Fire Seal FRAS 20mm beyond the outside diameter '
                'of the collar excluding the brackets. Paint can be applied on the collar body and brackets.')
        self.assertEqual(installation_wording(text, 'Snap'),
                         'If the penetration intersects the deck channel or the collar covers it, fill the '
                         'channel with Snap Fire Seal FRAS to 20 mm beyond the outside diameter of the '
                         'collar, excluding the brackets. If painting the collar, paint only the body and brackets.')

    def test_trafalgar_overlap_retains_minimum_and_barrier(self):
        text = ('The cable oversized penetration through masonry is covered with 60 mm Maxilite '
                'overlapping the opening by at least 100 mm.')
        self.assertEqual(installation_wording(text, 'Trafalgar'),
                         'Cover the oversized opening for cable through masonry with 60 mm Maxilite. '
                         'Overlap the opening by at least 100 mm.')
