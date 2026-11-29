import unittest

from estimator.scope_review_traf_issues import _NOTE_NUMBERS, decide


NOTES = {n: text for text, n in _NOTE_NUMBERS.items()}


def entry(note, **fields):
    values = {'Barrier Construction': 'Concrete floor slabs', 'Service': 'Cable Trays',
              'Service Size / Configuration': 'Appendix D1 Power', 'FRL': '-/120/120',
              'Installation Details': 'Install the selected assembly.', 'Report Number': 'FC10266-01-5',
              'Orientation': 'Horizontal', 'System Products': 'SuperSTOPPER Circular',
              **fields}
    return {'id': 'review-test', 'display_id': 'Review example', 'fields': values,
            'issues': NOTES[note], 'scope': '', 'projected_fields': []}


class TrafalgarScopeDecisionTests(unittest.TestCase):
    def test_inherited_note_does_not_clear_preexisting_substrate_hold(self):
        row=entry(28, **{'Assessment Status': 'Assessment pending. Exact wall is unverified.'})
        result=decide(row, 'ti_other_option')
        self.assertTrue(result['pending'] and result['hold'])
        self.assertNotIn('Source Issues',result['remove'])

    def test_only_unknown_fifty_millimetre_option_is_held(self):
        row=entry(41)
        row['projected_fields']=[{'label':'Service Size / Configuration','table':{
            'columns':['Internal Diameter of Collar','Number of Tabs on Collar'],
            'rows':[['Less than 50mm','2 tabs'],['Greater than 50mm','3 tabs']]}}]
        result=decide(row,'ti_install')
        self.assertTrue(result['pending'])
        self.assertFalse(result['hold'])
        self.assertEqual(result['held_options'],['Collar internal diameter exactly 50 mm'])
        self.assertIn('two tabs',result['set']['Collar'])
        self.assertIn('project minimum is three tabs',result['set']['Collar'])
        self.assertIn('assessor confirmation',result['set']['Collar'])
        self.assertIn('Source Issues',result['remove'])

    def test_disputed_report_stays_on_hold_even_with_explicit_pipe_size(self):
        row=entry(11, **{'Service Size / Configuration':'20 mm flexible conduit'})
        result=decide(row,'ti_document')
        self.assertTrue(result['hold'])
        self.assertNotIn('Source Issues',result['remove'])

    def test_two_fco_tray_rows_keep_different_load_and_slab_thickness(self):
        row=entry(72, **{'Report Number':'FCO 1579','Service Wrap':'2 layers for -/240/240), 450mm (1 layer for -/120/120)'})
        result=decide(row,'ti_install')
        self.assertFalse(result['pending'])
        table=result['tables']['Service Size / Configuration'][0]['rows']
        self.assertEqual([(r[0],r[2],r[3]) for r in table],[('120 mm','1 × 450 mm','-/120/120'),('175 mm','2 × 450 mm','-/240/240')])
        self.assertNotEqual(table[0][1],table[1][1])
        self.assertIn('continuous',result['set']['Service'])

    def test_unknown_narrative_cannot_be_treated_as_reviewed(self):
        row=entry(28)
        row['issues']+=' Additional information supplied since review.'
        with self.assertRaises(KeyError):
            decide(row,'ti_other_option')
