"""Synthetic discovery rules; no supplier evidence belongs in these fixtures."""
from copy import deepcopy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from estimator.library_opening_types import OPENING_TYPES, opening_type, opening_type_evidence, project_opening_types
from estimator.library_substrates import substrate_options
from estimator.reference_library import ReferenceLibrary
from tests.test_reference_library import sample_library


def item(**fields):
    return {'fields': [{'label': key.replace('_', ' '), 'value': value} for key, value in fields.items()]}


class OpeningTypeTests(unittest.TestCase):
    def test_missing_boss_outlet_and_tap_set_types(self):
        for service in ('GPO', 'Water Valves & Tap Sets'):
            record = item(Manufacturer='BOSS', Service=service)
            self.assertEqual(project_opening_types(record, []), ['Core hole'])
            self.assertEqual(project_opening_types(record, ['Oversized core hole']), ['Oversized core hole'])
        self.assertEqual(project_opening_types(item(Manufacturer='Trafalgar', Service='GPO'), []), [])
        self.assertEqual(project_opening_types(item(Manufacturer='BOSS', Installation_Details='GPO'), []), [])

    def test_local_patch_is_core_hole_for_snap_and_allproof_with_batt_seals_still_oversized(self):
        patches = (
            ('Installation Details', '250mm x 250mm fire rated plasterboard patch is to be added to the Speedpanel wall.'),
            ('Installation Details', 'For the tested plasterboard build-up, include a 600 × 600 × 13 mm patch on each side.'),
            ('Barrier Construction', '75 mm Hebel Powerpanel wall with 13 mm fire-rated plasterboard patch'),
            ('Barrier Construction', '64 mm steel studs with one 13 mm layer of fire-rated plasterboard plus a 13 mm fire-rated board patch on each face'),
            ('Barrier Construction', 'Speedpanel Wall (78mm) + PB Patch 2x13mm each side'),
        )
        for manufacturer in ('Snap', 'Allproof'):
            for label, patch in patches:
                with self.subTest(manufacturer=manufacturer, patch=patch):
                    record = {'filter_values': {'manufacturer': [manufacturer], 'type': ['Oversized core hole']},
                              'fields': [{'label': label, 'value': patch}]}
                    before = deepcopy(record)
                    self.assertEqual(opening_type(record), 'Core hole')
                    self.assertEqual(project_opening_types(record, ['Oversized core hole']), ['Core hole'])
                    self.assertEqual(record, before)
                    record['fields'].append({'label': 'Installation Details',
                                             'value': 'Pack the annulus with 60 mm coated stone-wool batt.'})
                    self.assertEqual(opening_type(record), 'Oversized core hole')
                    self.assertEqual(project_opening_types(record, ['Oversized core hole']), ['Oversized core hole'])
        manual = item(Manufacturer='Snap', Installation_Details='Apply sealant around the pipe.')
        self.assertEqual(project_opening_types(manual, ['Oversized core hole']), ['Oversized core hole'])
        for value in ('Raise the mortar patch at the wall face.',
                      'Fix a plasterboard patch and install MgO board over the opening.',
                      'Fit plasterboard across the opening and repair the adjacent mortar patch.',
                      'Fit plasterboard across the opening and a plasterboard patch beside the service.'):
            manual = item(Manufacturer='Snap', Installation_Details=value)
            self.assertEqual(project_opening_types(manual, ['Oversized core hole']), ['Oversized core hole'])

    def test_selected_products_and_installed_components_count_from_attributed_fields(self):
        for label, value in (
            ('System Products', 'FyreBOARD Maxilite, sealant'),
            ('System Products', 'BOSS FlexiBatt and coating'),
            ('System Products', 'PROMASEAL Bulkhead Batt'),
            ('Installation Details', 'Install two layers of batt into the aperture.'),
            ('Installation Details', 'Cut 50 mm board strips and fix around the opening.'),
            ('Local Protection', 'Seal the annular gap to the full depth of FIREFLYBatt.'),
            ('Service Wrap', 'Wrap on both faces of the batt seal.'),
            ('Barrier Construction', 'FyreBATT bulkhead wall'),
            ('Joint Treatment', 'Glue the joints between the board pieces.'),
            ('Installation Details', 'Patch the opening with plasterboard.'),
            ('Installation Details', 'The local thickening uses a COREX board patch.'),
            ('Installation Details', 'The particleboard around the service must be replaced with INEX floor 19.'),
            ('Installation Details', 'Frame the opening with studs and line it with plasterboard.'),
            ('Installation Details', 'Line the opening with fire-rated plasterboard as drawn.'),
            ('Installation Details', 'Fix the PROMASIL 1100 Super board over the wall opening around the service.'),
            ('Installation Details', 'Fix two layers of plasterboard to one side of the wall, extending 100 mm beyond the opening.'),
            ('System Products', 'Intubatt'),
            ('System Products', 'Ryanbatts'),
        ):
            with self.subTest(label=label, value=value):
                raw = {'fields': [{'label': label, 'value': value}]}
                before = deepcopy(raw)
                self.assertEqual(opening_type(raw), OPENING_TYPES[1])
                self.assertEqual(opening_type_evidence(raw)[0]['field'], label)
                self.assertEqual(raw, before)

    def test_substrate_words_headings_prose_and_unscoped_tables_are_not_components(self):
        cases = [item(Barrier_Construction='Two layers of plasterboard on a stud wall.'),
                 item(Installation_Details='Seal through the full depth of plasterboard wall lining.'),
                 item(Installation_Details='Sealant applied around the plasterboard wall.'),
                 item(Barrier_Construction='COREX plasterboard wall'),
                 item(Barrier_Construction='PROMATECT board wall on steel studs'),
                 item(Barrier_Construction='INEX floor 19'),
                 item(Barrier_Construction='Plasterboard stud wall with insulation batts in the cavity.'),
                 item(Installation_Details='Construct the stud wall with mineral wool batt cavity insulation.'),
                 item(Installation_Details='For a pipe through a COREX shaft wall, apply sealant around the pipe.'),
                 item(Installation_Details='The separating element can be built-up using batt or board.'),
                 item(Service='A keyboard cable and battery conduit'),
                 item(Installation_Details='Check the cardboard carton, switchboard and battery.'),
                 {'title': 'Board batt report', 'summary': 'Board installation', 'fields': []},
                 item(**{'Board component': 'Sealant only'}),
                 item(Source_Options='Other systems use batt or board.'),
                 item(FRL='Board wall -/120/120'),
                 {'fields': [{'label': 'System Products', 'value': 'Sealant',
                              'table': {'columns': ['Board', 'Material'], 'rows': [['Batt', 'Board']]}}]},
                 item(Installation_Details='Refer to board report 123.'),
                 item(Installation_Details='Use a temporary board as removable formwork.')]
        for raw in cases:
            with self.subTest(raw=raw):
                self.assertEqual(opening_type(raw), OPENING_TYPES[0])

    def test_material_scoped_negatives_and_independent_positive_clauses(self):
        for value in ('No batt is required.', 'Without any board.', 'Batt is not required.',
                      'Do not use board.', 'Omit the batt.', 'No batt or board is required.',
                      'Board or batt are not required.', 'Board is not to be used.',
                      'No mineral wool batt is required.', 'Sealant only; board not used.'):
            with self.subTest(value=value):
                self.assertEqual(opening_type(item(Installation_Details=value)), OPENING_TYPES[0])
        for value in ('No board is required; install batt into the opening.',
                      'Install batt without a board.', 'Must not install without batt.',
                      'The system must not be installed without batt.', 'Do not omit board.',
                      'Without mesh, install batt.', 'No primer is required, fit board.'):
            with self.subTest(value=value):
                self.assertEqual(opening_type(item(Installation_Details=value)), OPENING_TYPES[1])

    def test_empty_records_have_one_safe_default_without_claiming_approval(self):
        for raw in ({}, {'fields': []}, item(System_Products=''), item(System_Products='Sealant')):
            self.assertEqual(opening_type(raw), 'Core hole')
            self.assertEqual(opening_type_evidence(raw), [])

    def test_dimension_modifiers_retain_valid_material_meanings(self):
        for dimension in ('19mm', '19 mm', '19.5mm', '19.5 mm', '.5mm', '.5 mm'):
            with self.subTest(dimension=dimension):
                self.assertEqual(opening_type(item(System_Products=f'No {dimension} thick board')), 'Core hole')
                self.assertEqual(opening_type(item(Installation_Details=f'Install {dimension} board')), 'Oversized core hole')
                self.assertEqual(opening_type(item(Installation_Details=f'Do not omit {dimension} board')), 'Oversized core hole')
        for name in ('PROMATECT 100', 'PROMATECT® 100', 'PROMATECT-100', 'PROMATECT® - 100', 'PROMATECT 100/250'):
            with self.subTest(name=name):
                self.assertEqual(opening_type(item(System_Products=name)), 'Oversized core hole')

    def test_adversarial_material_and_numeric_modifiers_finish_in_a_bounded_process(self):
        # Exercise all three modifier prefixes through the public classifier.
        # A timeout kills only the child, so a regression cannot hang the suite.
        program = '''
from estimator.library_opening_types import opening_type
for prefix in ('No ', 'Do not omit ', 'Install '):
    for token in ('1' * 40000 + 'x ', '1.' * 20000 + 'x ', '1 ' * 15000 + 'x ', '1mm ' * 10000 + 'x '):
        result = opening_type({'fields': [{'label': 'Installation Details', 'value': prefix + token + 'board'}]})
        assert result in ('Core hole', 'Oversized core hole')
# Preserve the originally reported product-field attack as a direct fixture.
assert opening_type({'fields': [{'label': 'System Products', 'value': 'No ' + '1' * 30 + 'x board'}]}) == 'Oversized core hole'
assert opening_type({'fields': [{'label': 'System Products', 'value': 'PROMATECT' + ' ' * 20000 + 'x board'}]}) == 'Oversized core hole'
assert opening_type({'fields': [{'label': 'Installation Details', 'value': 'replace ' * 5000 + 'x board'}]}) == 'Core hole'
print('bounded modifiers passed')
'''
        result = subprocess.run([sys.executable, '-B', '-c', program],
                                cwd=Path(__file__).resolve().parents[1],
                                capture_output=True, text=True, timeout=5, check=True)
        self.assertEqual(result.stdout.strip(), 'bounded modifiers passed')

    def test_repeated_materials_and_chained_negation_keep_both_apis_bounded(self):
        program = '''
from estimator.library_opening_types import opening_type, opening_type_evidence
cases = [
    ('System Products', 'board ' * 16000, 'Oversized core hole', 1),
    ('System Products', 'No ' + ('batt or ' * 11000) + 'board', 'Core hole', 0),
    ('System Products', ('batt or ' * 11000) + 'board are not required', 'Core hole', 0),
    ('System Products', ('batt or ' * 11000) + 'board are not required, install batt', 'Oversized core hole', 1),
    ('Installation Details', 'No ' + ('batt or ' * 11000) + 'board, install board', 'Oversized core hole', 1),
    ('Installation Details', 'board ' * 16000, 'Core hole', 0),
]
for label, value, expected, evidence_count in cases:
    assert len(value) <= 100000  # The accepted source-field limit, not a truncation.
    record = {'fields': [{'label': label, 'value': value}]}
    assert opening_type(record) == expected
    assert len(opening_type_evidence(record)) == evidence_count
print('bounded repeated materials passed')
'''
        result = subprocess.run([sys.executable, '-B', '-c', program],
                                cwd=Path(__file__).resolve().parents[1],
                                capture_output=True, text=True, timeout=10, check=True)
        self.assertEqual(result.stdout.strip(), 'bounded repeated materials passed')

    def test_substrate_options_keep_every_exact_value_in_alphabetical_groups(self):
        values = ['Z wall', 'B floor', 'A wall', 'A ceiling', 'Saved custom', 'A floor']
        options = substrate_options(values)
        self.assertEqual([row['value'] for row in options],
                         ['A wall', 'Z wall', 'A floor', 'B floor', 'A ceiling', 'Saved custom'])
        self.assertEqual([row['group'] for row in options],
                         ['Walls', 'Walls', 'Floors', 'Floors', 'Ceilings', 'Other'])
        self.assertEqual({row['value'] for row in options}, set(values))

    def test_runtime_type_and_grouped_substrate_filters_are_conjunctive_and_preserve_source(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory) / 'library'
            data, _, _ = sample_library(root)
            records = data['libraries']['technical']['items']
            records[0]['fields'] += [{'label': 'Barrier Construction', 'value': 'Concrete wall'},
                                     {'label': 'System Products', 'value': 'Sealant'}]
            for identifier, product, barrier in (('batt-record', 'FIREFLYBatt', 'Concrete wall'),
                                                  ('floor-record', 'FIREFLYBatt', 'Concrete floor')):
                records.append({'id': identifier, 'title': identifier,
                                'fields': [{'label': 'System Products', 'value': product},
                                           {'label': 'Barrier Construction', 'value': barrier}],
                                'filter_values': {'report': ['Sample report']}})
            payload = json.dumps(data).encode()
            (root / 'library.json').write_bytes(payload)
            library = ReferenceLibrary(root)
            full = library.listing('technical')
            facets = {row['key']: row for row in full['filters']}
            self.assertEqual([row['value'] for row in facets['type']['options']], list(OPENING_TYPES))
            self.assertEqual([row['group'] for row in facets['substrate']['options']], ['Walls', 'Floors'])
            selected = library.listing('technical', report='Sample report',
                                       substrate='Concrete/masonry wall', type='Oversized core hole')
            self.assertEqual([row['id'] for row in selected['items']], ['batt-record'])
            self.assertEqual(library.listing('technical', type='Core hole')['total'], 1)
            self.assertEqual(library.listing('technical', type='Saved missing type')['total'], 0)
            self.assertNotIn('type', {row['key'] for row in library.listing('penetration')['filters']})
            self.assertEqual((root / 'library.json').read_bytes(), payload)
            self.assertEqual(data, json.loads(payload))


if __name__ == '__main__':
    unittest.main()
