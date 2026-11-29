import unittest
from copy import deepcopy

from estimator.trafalgar_remaining_late import _DETAILS, _PURLIN_OPENINGS, reviewed_late_fields


class LateInstallationReviewTests(unittest.TestCase):
    def setUp(self):
        self.record = {'id': 'trafalgar-selector-8993'}
        self.fields = [
            {'label': label, 'value': value, **({'source_labels': [source]} if source else {})}
            for label, value, source in (
                ('ID', '8993', 'ID'),
                ('Manufacturer', 'Trafalgar', 'Manufacturer'),
                ('System Products', 'FyreBATT 50, Servowrap, FyreMASTIC A-R', 'System Recommendation'),
                ('Barrier Type', 'Floors', 'Fire Barrier Type (Selector Search)'),
                ('Orientation', 'Horizontal', None),
                ('Barrier Construction', 'Concrete floor slabs', 'Substrate (Selector Search)'),
                ('Service', 'Pipes - Brass', 'Service'),
                ('Service Size / Configuration', 'Brass Pipes up to DN100', 'Service Size'),
                ('FRL', '-/120/120', 'FRL'),
                ('Maximum Opening Size', '2690mm x 1000mm', 'Max Opening Size'),
                ('Service Wrap', '600mm top side', 'Service Wrap'),
                ('Seal Depth / Fillet Size', 'Full Depth', 'Fill Depth / Fillet Size'),
                ('Report Number', 'PF20101', 'Report Number'),
            )
        ]

    def test_brass_record_distinguishes_tested_seal_from_listed_installation(self):
        before = deepcopy(self.fields)
        result = reviewed_late_fields(self.record, self.fields)
        review = next(f['value'] for f in result if f['label'] == 'Installation Details')
        scope = next(f['value'] for f in result if f['label'] == 'Assessment Scope')
        self.assertTrue(review.startswith('1. Measure the concrete-floor opening'))
        self.assertIn('\n2. Once that drawing is confirmed', review)
        self.assertTrue(scope.startswith('Source comparison only.'))
        self.assertIn('PF20101 R2 specimen D achieved -/120/60', scope)
        self.assertIn('2690 × 1000 mm', review)
        self.assertIn('105 mm bore', scope)
        self.assertNotIn('105 mm bore', review)
        self.assertEqual(self.fields, before)
        self.assertIs(reviewed_late_fields(self.record, result), result)

    def test_each_review_has_sequential_steps_and_a_configuration_check(self):
        self.assertEqual(len(_DETAILS), 52)
        for key, value in _DETAILS.items():
            with self.subTest(key=key):
                instructions, _, scope = value.partition('\n\n')
                steps = instructions.splitlines()
                if key in _PURLIN_OPENINGS:
                    self.assertFalse(scope)
                else:
                    self.assertTrue(scope.strip())
                    self.assertRegex(steps[0], r'\b(?:[Cc]onfirm|[Oo]btain|[Cc]heck|[Vv]erify)\b')
                self.assertGreaterEqual(len(steps), 2)
                for number, step in enumerate(steps, 1):
                    self.assertTrue(step.startswith(f'{number}. '), step)

    def test_changed_or_manually_authored_assembly_does_not_inherit_a_review(self):
        self.assertIs(reviewed_late_fields({**self.record, 'user_authored': True}, self.fields), self.fields)
        changed_scope = [*self.fields, {'label': 'Assessment Scope', 'value': 'Updated assessment.'}]
        self.assertIs(reviewed_late_fields(self.record, changed_scope), changed_scope)
        self.fields[-2]['value'] = '50 mm'
        self.assertIs(reviewed_late_fields(self.record, self.fields), self.fields)

    def test_purlin_instructions_and_openings_are_bound_to_the_selected_wall(self):
        expected = {
            9324: (1080, 450), 9325: (2350, 1000), 9326: (900, 590), 9327: (2350, 1100),
            9328: (900, 900), 9329: (2500, 1000), 9330: (2350, 900), 9331: (900, 900),
            9332: (1000, 1000), 9333: (1100, 600), 9334: (990, 587), 9335: (1000, 400),
        }
        self.assertEqual(set(_PURLIN_OPENINGS), set(expected))
        for key, (width, height) in expected.items():
            with self.subTest(key=key):
                self.assertTrue(_PURLIN_OPENINGS[key].startswith(f'{width} mm wide × {height} mm high.'))
                steps = _DETAILS[key]
                self.assertIn('second layer to the wall face with a 100 mm overlap', steps)
                self.assertIn('gap no greater than 1 mm', steps)
                self.assertIn('Fit 300 mm of ServoWrap on each side', steps)
                self.assertIn('50 mm from the batt face and spaced at 100 mm centres', steps)
                self.assertIn('30 × 30 mm FyreMASTIC A-R fillet', steps)
        for key in (9326, 9327, 9331):
            width, height = expected[key]
            self.assertEqual(_PURLIN_OPENINGS[key], f'{width} mm wide × {height} mm high.')
        self.assertIn('unexposed side', _PURLIN_OPENINGS[9332])
        for term in ('26SFR00025', 'FAS210123', '75 mm Hebel', '150 mm concrete'):
            self.assertIn(term, _PURLIN_OPENINGS[9335])
