import unittest

from scripts.publish_assessed_barriers import host_options, substrate_facets, _scoped_fields


class AssessedBarrierPublicationTests(unittest.TestCase):
    def test_both_hosts_retain_the_common_limit(self):
        self.assertEqual(host_options('Concrete or Masonry Wall (128mm)'), {
            'concrete': 'Concrete Wall (128mm)', 'masonry': 'Masonry Wall (128mm)'})
        wall = ('Min. 100 mm thick masonry, concrete, concrete block or AAC block wall. '
                'Capable of minimum FRL -/90/90.')
        options = host_options(wall)
        self.assertEqual(set(options), {'masonry', 'concrete', 'concrete block', 'aac block'})
        self.assertEqual(options['aac block'], 'Min. 100 mm thick AAC block wall. Capable of minimum FRL -/90/90.')
        self.assertEqual(substrate_facets('aac block', options['aac block'], []), ['Hebel wall'])

    def test_brand_and_material_qualifiers_stay_on_the_right_host(self):
        hosts = host_options('Min. 200 mm thick Concrete, Masonry or Hebel (AAC) Floor.')
        self.assertEqual(hosts['concrete'], 'Min. 200 mm thick Concrete Floor.')
        self.assertEqual(hosts['hebel (aac)'], 'Min. 200 mm thick Hebel (AAC) Floor.')

    def test_joint_assembly_component_and_optional_framing_are_never_split(self):
        for text in ['Concrete/steel composite deck.', 'Concrete/Masonry (Min. 116mm) & Concrete Floors',
                     'Framed wall on timber or steel studs.',
                     'Minimum 75 mm Hebel/AAC panel wall with independently established FRL -/90/90.',
                     'Separating Element (Horizontal): concrete/masonry floor. Secondary support: framed wall.']:
            self.assertFalse(host_options(text), text)

    def test_solid_qualification_and_clt_lining_stay_with_their_hosts(self):
        self.assertEqual(host_options('Min. 100 mm thick, Solid concrete/masonry wall')['solid masonry'],
                         'Min. 100 mm thick, Solid masonry wall')
        clt = host_options('Min. 130 mm thick Timberlink NeXTimber wall — bare or encapsulated in FR plasterboard '
                           'and capable of a min. FRL of -/90/90')
        self.assertEqual(set(clt), {'bare', 'encapsulated'})
        self.assertNotIn('plasterboard', clt['bare'])
        self.assertIn('fire-rated plasterboard', clt['encapsulated'])
        self.assertIn('-/90/90', clt['encapsulated'])
        self.assertEqual(substrate_facets('encapsulated', clt['encapsulated'], ['CLT wall']), ['CLT wall'])

    def test_distinct_barrier_ratings_require_individual_review(self):
        fields = [{'label': 'Barrier Construction', 'value': 'Concrete or masonry wall',
                   'table': {'columns': ['Barrier Construction', 'FRL'],
                             'rows': [['Concrete wall', '-/120/120'], ['Masonry wall', '-/90/90']]}}]
        self.assertIsNone(_scoped_fields(fields, 'masonry', 'Masonry wall'))
