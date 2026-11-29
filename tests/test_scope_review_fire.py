import unittest

from estimator.scope_review_fire import decide


class FireflyScopeDecisionTests(unittest.TestCase):
    def test_partial_hold_keeps_only_the_documented_pipe(self):
        sizes = ['NB200', 'NB250', 'NB300', 'NB350', 'NB400', 'NB450']
        row = {
            'title': 'H151 — Steel Pipe', 'scope': 'Incomplete annular-gap clause', 'issues': '',
            'fields': {'ID': 'H151', 'Report Number': 'FAS190234\nFAS190235',
                       'Service Size / Configuration': '\n'.join(['Pipe sizes', *sizes, 'NB500 OD 508 WT 9.53']),
                       'Installation Details': '1. Use a nominal 528 mm diameter opening.\n2. Retain the wrapping.'},
        }
        result = decide(row, 'incomplete_installation')
        self.assertTrue(result['pending'])
        self.assertFalse(result['hold'])
        self.assertEqual(result['held_options'], sizes)
        self.assertIn('NB500', result['set']['Service Size / Configuration'])
        self.assertNotIn('NB200', result['set']['Service Size / Configuration'])
        self.assertIn('2. Retain the wrapping.', result['set']['Installation Details'])

    def test_snap_removes_only_duplicate_step_and_retains_citation(self):
        row = {
            'scope': '', 'issues': 'SNAP’s selector gives the nominal pipe size as “1 inch mm”. '
                                    'FSP2206, page 8, specifies 1 inch nominal.',
            'fields': {'ID': 'CF-15680', 'Service Size / Configuration': '1 inch. Fitting allowed: No.',
                       'Report Number': 'FSP2206',
                       'Installation Details': '1. Fix to each wall face.\n2. SNAP’s selector gives the nominal pipe size '
                                               'as “1 inch mm”.\n3. Support the pipe.'},
        }
        result = decide(row, 'snap_documented')
        self.assertEqual(result['remove'], ['Source Issues'])
        self.assertEqual(result['set']['Report Number'], 'FSP2206, p. 8')
        self.assertEqual(result['set']['Installation Details'], '1. Fix to each wall face.\n2. Support the pipe.')

    def test_floor_edge_note_is_removed_only_from_horizontal_detail(self):
        note = 'Wall installations against a floor or ceiling require a separately assessed three-sided wrap detail.'
        for system in ('H117', 'V117'):
            with self.subTest(system=system):
                row = {'scope': note, 'issues': '', 'fields': {'ID': system, 'Installation Details':'Apply mastic.'}}
                result = decide(row, 'service_limits')
                self.assertEqual(result['remove'], ['Assessment Scope'])
                if system == 'H117':
                    self.assertEqual(result['set'], {})
                else:
                    self.assertIn('Table 21, item 9', result['set']['Installation Details'])
                    self.assertIn(note, result['set']['Installation Details'])

    def test_assembly_uses_installation_prose_and_citations_without_generated_tables(self):
        row = {
            'scope': ('Use an exact Concrete or masonry floor configuration in FAS190234 RIR1.14, H1. '
                      'Follow its opening, supporting-element FRL, batt mounting, linings, fixings and local protection. '
                      'Fire exposure is from below. Maintain the assessed service clearance.'),
            'fields': {'Report Number': 'FAS190234\nFAS190235', 'Installation Details': '1. Apply the seal.'},
        }
        result = decide(row, 'exact_assembly')
        self.assertEqual(result['tables'], {'Barrier Construction': [], 'Installation Details': []})
        self.assertEqual(result['set']['Installation Details'],
                         '1. Apply the seal.\n\nUse the fixing, lining, mounting and joint details for the '
                         'selected supporting assembly. Maintain the assessed service clearance.')
        self.assertEqual(result['set']['Fire exposure'], 'Fire exposure is from below.')
        self.assertEqual(result['set']['Report Number'], 'FAS190234 RIR1.14\nFAS190235 RIR1.29G')
        self.assertEqual(result['remove'], ['Assessment Scope'])
        self.assertFalse(result['pending'])
        self.assertFalse(result['hold'])
