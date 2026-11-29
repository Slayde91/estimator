import unittest

from estimator.firefly_source_continuations import (
    _BATT_SHA, _CORE_SHA, _CORE_FRAGMENTS, _V62_PLACEHOLDER, complete_firefly_source_continuations,
)


class FireflySourceContinuationsTest(unittest.TestCase):
    def record(self, system, page, text, *, edition=_CORE_SHA, document='fas190236'):
        return {'source_code': system, 'sources': [{'document_id': document, 'sha256': edition,
                'label': f'Assessment, {system}, PDF page {page}', 'page': page}],
                'fields': [{'label': 'Installation Details', 'value': text},
                           {'label': 'System Products', 'value': 'FIREFLYMastic HP'},
                           {'label': 'FRL', 'value': '-/60/60'}]}

    def test_split_corehole_cells_reassemble_only_their_common_steps(self):
        for system, (page, fragment) in _CORE_FRAGMENTS.items():
            with self.subTest(system=system):
                record = self.record(system, page, fragment)
                fixed = complete_firefly_source_continuations(record)
                instructions, products, rating = fixed['fields']
                self.assertIn('5 mm', instructions['value'])
                self.assertIn('8 mm wide', instructions['value'])
                self.assertNotIn('fillet', instructions['value'])
                self.assertEqual('4.', instructions['value'].splitlines()[-1][:2])
                self.assertIn('81 mm' if system.startswith('H266') else 'full depth', instructions['value'])
                if system.startswith('H266'):
                    self.assertIn('or FIREFLYStrap', products['value'])
                    self.assertIn('three masonry screws', instructions['value'])
                else:
                    self.assertIn('six masonry screws', instructions['value'])
                self.assertIs(record['fields'][2], rating)
                self.assertIs(fixed, complete_firefly_source_continuations(fixed))

    def test_rejects_changed_procedure_edition_page_and_unrelated_system(self):
        page, text = _CORE_FRAGMENTS['H266B']
        for record in (self.record('H266B', page, 'Manually reviewed.'), self.record('H266B', page+1, text),
                       self.record('H266B', page, text, edition='superseded'), self.record('H266A', page, text)):
            self.assertIs(record, complete_firefly_source_continuations(record))

    def test_v62_requires_actual_named_options_and_preserves_assessment_hold(self):
        record = self.record('V62', 30, _V62_PLACEHOLDER, document='fas190235', edition=_BATT_SHA)
        self.assertIs(record, complete_firefly_source_continuations(record))
        record['fields'].extend([{'label':'Assessment Status', 'value':'Assessment pending.'},
            {'label':'Local Protection', 'value':'FIREFLYMastic to full depth of FIREFLYBatt'},
            {'label':'Service Wrap', 'value':'Four sides and 3-sided protection'}])
        result = complete_firefly_source_continuations(record)
        self.assertIn('four-sided', result['fields'][0]['value'])
        self.assertIn('Independently support', result['fields'][0]['value'])
        self.assertIn(record['fields'][3], result['fields'])
