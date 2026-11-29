from copy import deepcopy
import unittest

from estimator.firefly_substrate_instructions import _REPORT_SHA, apply_firefly_substrate_instructions


class FireflySubstrateInstructionsTests(unittest.TestCase):
    def case(self, system, page, text):
        key = 'public-variant'
        source = {'document_id': 'fas190234', 'page': page, 'sha256': _REPORT_SHA,
                  'label': f'FAS190234 RIR1.14, Table 3, {system}, PDF page {page}'}
        data = {'_technical_public_ids': {key: system}, '_technical_public_records': {key: {'sources': [source]}}}
        item = {'images': [{'id': 'existing-replica'}],
                'fields': [{'label': 'FRL', 'value': '-/60/60'},
                           {'label': 'Installation Details', 'value': text, 'source_labels': ['Install Notes']}]}
        return data, key, item

    def test_protected_wall_variants_retain_orientation_and_only_linear_seals_specify_a_stagger(self):
        for system, page, expected in (('V116', 68, 'opening'), ('V117', 69, 'horizontal gap'),
                                       ('V118', 69, 'vertical gap')):
            with self.subTest(system=system):
                product = 'FIREFLY Batt' if system == 'V116' else 'FIREFLYBatt'
                data, key, item = self.case(system, page,
                    f'1. Using the 2 {product} Layers of the Protected Structural Concrete Wall System.')
                before = deepcopy(item)
                result = apply_firefly_substrate_instructions(data, key, item)
                field = result['fields'][1]
                self.assertIn(expected, field['value'])
                self.assertIn('each face', field['value'])
                self.assertEqual('200 mm' in field['value'], system != 'V116')
                self.assertTrue(field['value'].endswith('Seal all joints with FIREFLYMastic.'))
                self.assertEqual(field['source_labels'], ['Install Notes'])
                self.assertIs(result['images'], item['images'])
                self.assertIs(result['fields'][0], item['fields'][0])
                self.assertEqual(item, before)
                self.assertIs(apply_firefly_substrate_instructions(data, key, result), result)

    def test_exact_system_source_text_and_edition_are_required(self):
        data, key, item = self.case('V117', 69,
            'Using the 2 FIREFLYBatt Layers of the Protected Structural Concrete Wall System.')
        for change in ({'sha256': 'new report'}, {'document_id': 'fas190235'}, {'page': 68},
                       {'label': 'FAS190234 RIR1.14, Table 3, V118, PDF page 69'}):
            other = deepcopy(data)
            other['_technical_public_records'][key]['sources'][0].update(change)
            self.assertIs(apply_firefly_substrate_instructions(other, key, item), item)
        item['fields'][1]['value'] += ' User amendment.'
        self.assertIs(apply_firefly_substrate_instructions(data, key, item), item)

    def test_only_the_steel_frame_permits_self_drilling_and_only_two_layer_gaps_use_the_stagger(self):
        fixtures = [
            ('V85', 58, '1 x Layer of FIREFLYBatt screw fixed to both sides of Timber Frame.',
             ('needlepoint', 'at least nine'), ('self-drilling',)),
            ('V90', 59, '1 x Layer of FIREFLYBatt screw fixed to both sides of a Steel Frame.',
             ('needlepoint', 'self-drilling', 'at least nine'), ()),
            ('H56', 127, 'Friction fit to aperture using FIREFLYMastic.',
             ('two 50 mm', 'flush with the top', 'at least 200 mm'), ('underside',)),
            ('H60', 128, 'Friction fit to aperture using FIREFLYMastic.',
             ('one 50 mm',), ('two 50 mm', '200 mm')),
        ]
        for system, page, old, expected, excluded in fixtures:
            with self.subTest(system=system):
                result = apply_firefly_substrate_instructions(*self.case(system, page, old))
                value = result['fields'][1]['value']
                for word in expected:
                    self.assertIn(word, value)
                for word in excluded:
                    self.assertNotIn(word, value)
