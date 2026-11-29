from copy import deepcopy
import unittest

from estimator.scope_review_filters import refresh_publication_filters


class ScopeReviewFiltersTests(unittest.TestCase):
    def test_rebuilds_selectable_reports_and_adds_new_classifications_to_both_menus(self):
        canonical = [{'key':'report', 'label':'Report', 'options':[{'label':'Old', 'value':'Old'}]},
                     {'key':'services', 'label':'Services', 'options':[{'label':'Steel Pipes', 'value':'Steel Pipes'}]},
                     {'key':'frl', 'label':'FRL', 'options':[{'label':'-/120/120', 'value':'-/120/120'}]}]
        technical, penetration = deepcopy(canonical), deepcopy(canonical)
        penetration[1]['key'] = 'service_type'
        saved = {'id':'p', 'filter_values':{'report':['Old'], 'service_type':['Steel Pipes']}}
        data = {'_canonical_library_filters':canonical, '_filters':{'technical':technical,'penetration':penetration},
                '_visible':{'technical':['a','c']}, '_technical_discovery':{
                    'a':{'report':['A revised'], 'manufacturer':['Trafalgar', 'Ryanfire'], 'services':['Copper Pipes'], 'frl':['-/180/120']},
                    'b':{'report':['Old'], 'manufacturer':['Trafalgar'], 'frl':['-/60/30']},
                    'c':{'report':['Still valid'], 'manufacturer':['Firefly']}},
                '_technical_public_records': {
                    'a': {'id':'a', 'filter_values':{'manufacturer':['Trafalgar']}},
                    'c': {'id':'c', 'filter_values':{'manufacturer':['Firefly']}}},
                '_records':{'penetration':{'p':saved}}, '_links':{'penetration':{'p':[{'id':'a'},{'id':'b'}]}}}
        release = {'a':{'facets':{'report':['A revised'],'services':['Copper Pipes'],'frl':['-/180/120']}},
                   'b':{'facets':{'frl':['-/60/30']}}}
        refresh_publication_filters(data, release)
        for definitions in (canonical, technical, penetration):
            self.assertEqual({o['value'] for o in definitions[0]['options']}, {'A revised','Still valid'})
            self.assertIn({'value':'A revised', 'label':'A revised', 'group':'Trafalgar'}, definitions[0]['options'])
            self.assertIn('Copper Pipes', [o['value'] for o in definitions[1]['options']])
            self.assertEqual({o['value'] for o in definitions[2]['options']}, {'-/120/120','-/180/120'})
        self.assertEqual(penetration[1]['key'], 'service_type')
        self.assertEqual(data['_records']['penetration']['p']['filter_values']['report'], ['A revised'])
        self.assertEqual(saved['filter_values']['report'], ['Old'])
