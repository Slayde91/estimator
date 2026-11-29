import unittest

from estimator.library_report_links import validate_report_links
from estimator.scope_review_traf_scope import compound_rating, decide


class TrafalgarScopeDecisionTests(unittest.TestCase):
    def test_purlin_uses_matching_wrap_free_row_and_retains_wall_prerequisites(self):
        row = {
            'id': 'example-purlin',
            'manufacturer': 'Trafalgar / Ryanfire', 'issues': '',
            'scope': 'Service protection and rating: FAS210123R2.0, subject to the wall and aperture seal assessed in FAS200363R2.4. '
                     'The final FRL is limited by the service, seal and separating wall. '
                     'The selected base seal is friction fitted and flush with the unexposed face; generic pattress fixing rows do not apply. '
                     'An accredited testing laboratory must have verified the base wall for FRL -/180/180 or 180/180/180.',
            'fields': {'Service Size / Configuration': 'C purlin 150/12', 'Service Wrap': 'Wrap Free',
                       'Barrier Construction': '150mm Kingspan K-Roc Firemaster Ultima wall',
                       'Installation Details': '1. Fit the boards. No Servowrap is used.',
                       'FRL': '-/120/120', 'Report Number': 'FAS 210123\n23SFR00042'},
        }
        patch = decide(row, 'ts_purlin_product')
        fields = patch['set']
        self.assertNotIn('servowrap', fields['System Products'].lower())
        self.assertNotIn('23SFR00042', fields['Report Number'])
        self.assertIn('25SFR00022', fields['Report Number'])
        self.assertIn('accredited testing laboratory', fields['Barrier Construction'])
        self.assertIn('flush with the unexposed face', fields['Installation Details'])
        self.assertIn('Table 97, page 162', fields['Installation Details'])
        self.assertIn('lowest applicable FRL', fields['FRL'])
        validate_report_links({'label': 'Report Number', 'value': fields['Report Number'],
                               'report_links': patch['report_links']})
        self.assertFalse(patch['pending'])
        self.assertEqual(compound_rating({**row, 'issues': 'Other option'})['remove'], ['Assessment Scope'])

    def test_floor_restricts_frl_substrate_and_caption_together(self):
        row = {
            'id': 'example-floor', 'manufacturer': 'Trafalgar', 'issues': '',
            'scope': 'Rating basis: FAS210023 R1.9.',
            'title': 'Cables — -/240/120 — Horizontal',
            'fields': {'Service': 'Cables', 'Installation Details': '1. Check higher service rating.\n2. Fit the selected batt.'},
        }
        patch = decide(row, 'ts_floor')
        self.assertFalse(patch['hold'])
        self.assertTrue(patch['pending'])
        self.assertEqual(patch['facets']['frl'], ['-/180/120'])
        self.assertEqual(patch['facets']['substrate'], ['Concrete/masonry floor'])
        self.assertNotIn('-/240/120', ' '.join(patch['caption'].values()))
        self.assertNotIn('-/240/120', ' '.join(patch['set'].values()))
        self.assertIn('2. Fit the selected batt.', patch['set']['Installation Details'])
        self.assertEqual(len(patch['held_options']), 2)

    def test_unmatched_configuration_is_held_and_reviewer_can_read_evidence(self):
        row = {'id': 'example-joist', 'manufacturer': 'Trafalgar', 'issues': '', 'scope': 'Source conflict.'}
        patch = decide(row, 'ts_timber')
        self.assertTrue(patch['hold'])
        self.assertTrue(patch['pending'])
        self.assertEqual(patch['remove'], [])
        self.assertIn('22SFR00006', patch['reason'])
        with self.assertRaises(ValueError):
            decide(row, 'unrecognised')
