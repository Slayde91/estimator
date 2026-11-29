import unittest

from estimator.selector_installation_continuations import _DUO, _OPENING_ONLY, _PENO, complete_selector_installations


class SelectorInstallationContinuationsTest(unittest.TestCase):
    def record(self, system, note):
        return {'source_code': system, 'fields': [
            {'label': 'Manufacturer', 'value': 'BOSS'},
            {'label': 'Report Number', 'value': 'FTSL-Report-PF23031'},
            {'label': 'Service Size / Configuration', 'value': 'Diameter 20 mm\n' + note, 'source_labels': ['PDF']},
            {'label': 'Installation Details', 'value': _OPENING_ONLY},
        ]}

    def test_placement_and_extra_pipe_wrap_stay_with_their_system(self):
        for code, note in [('BF-2253-5', _PENO), ('BF-2254-1', _DUO), ('BF-2254-4', _DUO)]:
            record = self.record(code, note)
            fixed = complete_selector_installations(record)
            config, detail = fixed['fields'][-2:]
            self.assertEqual(config['value'], 'Diameter 20 mm')
            self.assertEqual(config['source_labels'], ['PDF'])
            self.assertIn('on each face of the wall', detail['value'])
            self.assertEqual('Wrap the patch' in detail['value'], note == _DUO)
            self.assertEqual('DuoPEX' in detail['value'], note == _DUO)
            self.assertIs(fixed, complete_selector_installations(fixed))

    def test_does_not_replace_an_edit_or_transfer_between_systems(self):
        for record in [self.record('BF-2253-5', _DUO), self.record('BF-2254-9', _DUO)]:
            self.assertIs(record, complete_selector_installations(record))
        record = self.record('BF-2254-1', _DUO)
        record['fields'][-1]['value'] = 'A revised manufacturer detail.'
        self.assertIs(record, complete_selector_installations(record))
