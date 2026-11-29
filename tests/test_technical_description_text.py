import unittest

from estimator.technical_description_text import flow_description


class TechnicalDescriptionTextTests(unittest.TestCase):
    def test_one_aircon_bundle_description_keeps_its_components_and_insulation(self):
        raw = ("Aircon Bundle. 3/8-5/8 FR Paircoil + 20mm uPVC + 1xTPS + 1 x CAT6"
               "\n\nø '3/8-5/8'\n\nExisting insulation: None Armaflex (AF, SH, HT), K -Flex H")
        result = ("Aircon bundle with 3/8-5/8 FR paircoil, 20 mm uPVC, 1 × TPS and 1 × CAT6. "
                  "Existing insulation: none, Armaflex (AF, SH, HT), K-Flex H.")
        self.assertEqual(flow_description(raw, service_configuration=True), result)
        self.assertEqual(flow_description(result, service_configuration=True), result)
        distinct = raw.replace("ø '3/8-5/8'", 'ø 7/8')
        self.assertIn('ø 7/8', flow_description(distinct, service_configuration=True))

    def test_service_paragraphs_and_lists(self):
        cases = {
            '80 mm\n\nCast In - Floor Waste': '80 mm cast-in floor waste.',
            'Diameter 30\n\nDiameter: 29': 'Diameter 30. Diameter: 29.',
            'Copper power cables.\n\nAny ratio of D2 cables may be included.':
                'Copper power cables. Any ratio of D2 cables may be included.',
            'Cable bundle:.\n\n• 1 x TPS cable\n• 1 x CAT6 cable': 'Cable bundle:\n\n• 1 x TPS cable\n• 1 x CAT6 cable',
        }
        for raw, expected in cases.items():
            self.assertEqual(flow_description(raw, service_configuration=True), expected)

    def test_one_aircon_bundle_description_keeps_its_components_and_insulation(self):
        raw = ("Aircon Bundle. 3/8-5/8 FR Paircoil + 20mm uPVC + 1xTPS + 1 x CAT6"
               "\n\nø '3/8-5/8'\n\nExisting insulation: None Armaflex (AF, SH, HT), K -Flex H")
        result = ("Aircon bundle with 3/8-5/8 FR paircoil, 20 mm uPVC, 1 × TPS and 1 × CAT6. "
                  "Existing insulation: none, Armaflex (AF, SH, HT), K-Flex H.")
        self.assertEqual(flow_description(raw, service_configuration=True), result)
        self.assertEqual(flow_description(result, service_configuration=True), result)
        distinct = raw.replace("ø '3/8-5/8'", 'ø 7/8')
        self.assertIn('ø 7/8', flow_description(distinct, service_configuration=True))

    def test_service_paragraphs_and_lists(self):
        cases = {
            '80 mm\n\nCast In - Floor Waste': '80 mm cast-in floor waste.',
            'Diameter 30\n\nDiameter: 29': 'Diameter 30. Diameter: 29.',
            'Copper power cables.\n\nAny ratio of D2 cables may be included.':
                'Copper power cables. Any ratio of D2 cables may be included.',
            'Cable bundle:.\n\n• 1 x TPS cable\n• 1 x CAT6 cable': 'Cable bundle:\n\n• 1 x TPS cable\n• 1 x CAT6 cable',
        }
        for raw, expected in cases.items():
            self.assertEqual(flow_description(raw, service_configuration=True), expected)

    def test_v603a_cable_prose_and_hyphenated_word(self):
        text = ('1 of, max. 16 mm2 PVC 3C+E electrical\ncables (nom. 20 mm OD),\n'
                'or other cables with total equivalent cross-\nsectional copper conductor area.')
        expected = ('1 of, max. 16 mm2 PVC 3C+E electrical cables (nom. 20 mm OD), '
                    'or other cables with total equivalent cross-sectional copper conductor area.')
        self.assertEqual(flow_description(text), expected)
        self.assertEqual(flow_description(expected), expected)

    def test_dimensions_stay_with_their_bullet_and_conditional_paragraph(self):
        source = ('Bundle of up to:\n• 12 of, max. 1.5 mm² TPS electrical cables\nor red fire alarm cables,\n'
                  '• 1 optical cable\n\nOR\n\n(1) Copper pipe with\n25 mm lagging\n(2) Steel pipe')
        result = ('Bundle of up to:\n• 12 of, max. 1.5 mm² TPS electrical cables or red fire alarm cables,\n'
                  '• 1 optical cable\n\nOR\n\n(1) Copper pipe with 25 mm lagging\n(2) Steel pipe')
        self.assertEqual(flow_description(source), result)
        self.assertEqual(flow_description(result), result)

    def test_table_rows_and_boss_specifications_keep_separate_lines(self):
        for value in ('NB80 OD 88.9 WT 4\nNB90 OD 101.6 WT 4\nNB100 OD 114.3 WT 4.5',
                      'Diameter range (mm): Up to 110\nMinimum diameter (mm): 0\nMaximum diameter (mm): 110',
                      'Sealant depth (mm): 25\nSealant fillet (mm): 50'):
            self.assertEqual(flow_description(value), value)

    def test_service_configuration_joins_bundle_and_microduct_prose(self):
        for source in (
                '6 × 2C+E 2.5 mm2 (12.5 mm × 5.7 mm)\nTPS Electrical Cables, 5 × 3C+E 6 mm2',
                'ICS-Hexatronic Microduct 4 × 5/3.5 ID Hi grade\nEmpty or may contain any of these\n'
                'ICS-Hexatronic fibre optic cables. 1.3 mm OD 12F\nCables, KRPM258041\n(1.25 mm OD)',
                'Aircon bundle of up to 3/8 +\n5/8 Copper Pair\nCoil with 19 mm Nitrile\nRubber Insulation',
                'Max. 32 mm OD uPVC conduit (2.3 mm WT)\nEmpty or\nMay contain up to 12 Comms Cables: CAT5'):
            with self.subTest(source=source):
                self.assertEqual(flow_description(source, service_configuration=True),
                                 source.replace('\n', ' '))

    def test_service_configuration_keeps_distinct_rows_and_wraps_within_options(self):
        source = ('Filled with any or a mixture\nof:\nMSS 48F OM1 LSZH Black Fibre\nCables\n'
                  '(max. 4.3 mm OD)\nCAT6 4 Pair Cables (max. 5.4 mm OD)\n\nOR\n\n'
                  'Diameter 32 mm\n32 mm steel pipe\nCable types:\n• Red fire alarm cables\n• CAT6 cables')
        expected = ('Filled with any or a mixture of:\nMSS 48F OM1 LSZH Black Fibre Cables '
                    '(max. 4.3 mm OD)\nCAT6 4 Pair Cables (max. 5.4 mm OD)\n\nOR\n\n'
                    'Diameter 32 mm\n32 mm steel pipe\nCable types:\n• Red fire alarm cables\n• CAT6 cables')
        self.assertEqual(flow_description(source, service_configuration=True), expected)
        self.assertEqual(flow_description(expected, service_configuration=True), expected)
