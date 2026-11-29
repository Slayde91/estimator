import unittest

from estimator.service_wrap_installation import separate_wrap_installation


class ServiceWrapInstallationTests(unittest.TestCase):
    brand = {'manufacturers': ['Trafalgar']}

    def test_tie_spacing_moves_without_rewriting_evidence(self):
        text = ('Apply 300mm TWrap, secured with minimum 4.6mm stainless-steel ties, '
                '50mm from each end and at 150mm centres between.')
        fields = [{'label': 'Service Wrap', 'value': text, 'report_links': ['r1']},
                  {'label': 'Installation Details', 'value': 'Fit the collar.'}]
        updated = separate_wrap_installation(self.brand, fields)
        self.assertEqual(updated[0], {**fields[0], 'value': 'TWrap, 300 mm.'})
        self.assertEqual(updated[1]['value'], 'Fit the collar.\n\n' + text)
        self.assertEqual(fields[0]['value'], text)
        self.assertEqual(separate_wrap_installation(self.brand, updated), updated)

    def test_existing_fixing_step_is_retained_once(self):
        text = ('25 mm thick TWrap; 450 mm minimum from each wall face; 50 mm minimum longitudinal overlap; '
                '4 mm steel ties at 200 mm centres, three ties per section.')
        fields = [{'label': 'Service Wrap', 'value': text},
                  {'label': 'Installation Details', 'value': '1. Fit the casing.\n2. ' + text}]
        updated = separate_wrap_installation(self.brand, fields)
        self.assertEqual(updated[0]['value'], '25 mm TWrap, at least 450 mm from each wall face.')
        self.assertEqual(updated[1], fields[1])

    def test_disagreeing_lengths_keep_their_attribution(self):
        text = ('Selector: 600mm\n\nSource installation instruction: TWrap is applied on all three pipes '
                'for 450mm on the topside of the slab. This is secured with steel cable ties spaced '
                '50mm from each end and 1x in the centre.')
        updated = separate_wrap_installation(self.brand, [{'label': 'Service Wrap', 'value': text}])
        self.assertIn('selector lists 600 mm', updated[0]['value'])
        self.assertIn('specifies 450 mm on all three pipes on the topside of the slab', updated[0]['value'])
        self.assertIn('steel cable ties spaced 50mm from each end', updated[1]['value'])

    def test_joint_manufacturer_record_keeps_the_existing_overlap_instruction(self):
        text = ('Two layers of Ryanfire ServoWrap, extending 500 mm each side of the 502 Board, '
                'with 100 mm overlap at the mating join')
        method = 'Fit the wrap with 100 mm overlap at the mating join.'
        fields = [{'label': 'Manufacturer', 'value': 'Trafalgar / Ryanfire'},
                  {'label': 'Service Wrap', 'value': text}, {'label': 'Installation Details', 'value': method}]
        item = {'manufacturers': ['Trafalgar', 'Ryanfire'], 'fields': fields}
        updated = separate_wrap_installation(item, fields)
        self.assertEqual(updated[1]['value'], 'Two layers of Ryanfire ServoWrap, 500 mm each side of the 502 Board.')
        self.assertEqual(updated[2]['value'], method)

    def test_unrecognised_instruction_is_preserved_verbatim(self):
        fields = [{'label': 'Service Wrap', 'value': 'Apply 300mm TWrap, secured with custom ties at specially designated centres.'}]
        self.assertIs(separate_wrap_installation(self.brand, fields), fields)
