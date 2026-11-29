import json
import math
from copy import deepcopy
from dataclasses import replace
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from estimator import pyrocrete60 as policy
from estimator.workbook_calculators import calculate_worksheet, calculator_session


CASES = tuple(policy.EXPOSURES)
CALC = 'steel_vermiculite'
EXPECTED_CORRECTIONS = {
    ('R4', 500, 225, 60): (18, 25, 11.9, 19.9),
    ('H4', 500, 225, 60): (38, 45, 14.6, 24.6),
    ('H4', 550, 95, 210): (39, 46, 398.6, 39.6),
}


def schedule(row=10, **changes):
    fields = {'B': policy.PRODUCT, 'C': CASES[0], 'D': 300, 'E': 'Hp/A',
              'G': 75, 'H': 15, 'L': 20, **changes}
    return {'SCHEDULE': {f'{column}{row}': value for column, value in fields.items()}}


class PyrocreteTests(unittest.TestCase):
    def test_material_settings_drive_schedule_and_bag_calculators(self):
        for direct, density, volume, whole in ((.04, 400, .04, 27), (None, 400, .05, 22),
                                               (None, None, '', '')):
            with self.subTest(direct=direct, density=density):
                inputs = schedule(L=30)
                inputs['SETTINGS'] = {'D573': 20, 'D574': direct, 'D575': density, 'D576': .2}
                inputs['BAGS'] = {'D6': policy.PRODUCT, 'D7': 30, 'D8': 30}
                _, engine, _ = calculator_session(CALC, inputs)
                self.assertEqual(engine.value('SETTINGS', 'D577'), volume)
                self.assertEqual(engine.value('BAGS', 'D13'), whole)
                thickness = engine.value('SCHEDULE', 'P10')
                self.assertGreater(thickness, 0)
                net_bags = engine.value('SCHEDULE', 'T10')
                if volume:
                    self.assertAlmostEqual(net_bags, 30 * thickness / 1000 / volume)
                    self.assertEqual(engine.value('SCHEDULE', 'U10'), math.ceil(net_bags * 1.2))
                else:
                    self.assertEqual(net_bags, '')
                    self.assertEqual(engine.value('SETTINGS', 'D578'), 'ENTER VERIFIED YIELD')

    @classmethod
    def setUpClass(cls):
        cls.assessment = policy.load_assessment()
        cls.raw = json.loads((policy.ROOT / 'data' / policy.DATASET_FILENAME).read_bytes())

    def test_every_published_coordinate_and_conflict(self):
        self.assertEqual(self.assessment.error, '')
        self.assertEqual(self.assessment.source_sha256, policy.REPORT_SHA256)
        self.assertEqual(self.assessment.digest, policy.DATASET_SHA256)
        self.assertEqual(len(self.raw['tables']), 40)
        self.assertEqual(self.raw['periods'], list(policy.PERIODS))
        coverage = {'blank': 0, 'held': 0, 'published': 0, 'estimate': 0}
        self.assertEqual(len(self.raw['conflicts']), 19)
        for table in self.raw['tables']:
            case = table['case']
            exposure = next(k for k, v in policy.EXPOSURES.items() if v == case)
            for factor, values in zip(table['factors'], table['values'], strict=True):
                for period, printed in zip(policy.PERIODS, values, strict=True):
                    result = policy.lookup(self.assessment, factor, table['temperature'], period, exposure=exposure)
                    self.assertEqual((result.table, result.page), (table['table'], table['page']))
                    coordinate = case, table['temperature'], factor, period
                    self.assertEqual(policy.is_user_corrected(result), coordinate in EXPECTED_CORRECTIONS)
                    if coordinate in EXPECTED_CORRECTIONS:
                        table_number, page, raw, estimate = EXPECTED_CORRECTIONS[coordinate]
                        self.assertEqual((result.table, result.page, printed), (table_number, page, raw))
                        self.assertEqual(result.thickness, estimate)
                        self.assertTrue(result.exact)
                        coverage['estimate'] += 1
                    elif printed is None:
                        self.assertEqual(result.thickness, '')
                        self.assertIn('BLANK', result.status)
                        coverage['blank'] += 1
                    else:
                        self.assertEqual(result.thickness, printed)
                        self.assertTrue(result.exact)
                        self.assertEqual(result.status, 'PUBLISHED - EXACT ASSESSMENT CELL')
                        coverage['published'] += 1
        self.assertEqual(coverage, {'blank': 2978, 'held': 0, 'published': 30859, 'estimate': 3})

    def test_published_reversals_preserve_both_printed_values(self):
        pairs = [
            ('R3', 500, 105, 175, 26.9, 26.2), ('H3', 500, 105, 175, 31.6, 30.9),
            ('R4', 400, 60, 220, 21.9, 21.0), ('H4', 400, 60, 220, 26.7, 25.7),
            ('R4', 450, 45, 250, 19.4, 19.3), ('H4', 450, 45, 250, 24.3, 24.1),
            ('R4', 450, 45, 260, 19.5, 19.3), ('H4', 450, 45, 260, 24.4, 24.1),
        ]
        for case, temp, period, factor, left, right in pairs:
            exposure = next(k for k, v in policy.EXPOSURES.items() if v == case)
            for f, mm in ((factor, left), (factor + 5, right)):
                result = policy.lookup(self.assessment, f, temp, period, exposure=exposure)
                self.assertEqual(self.assessment.conflicts[case, temp, f, period], 'printed_reversal_by_factor')
                self.assertEqual(result.thickness, mm)
                self.assertEqual(result.status, 'PUBLISHED - EXACT ASSESSMENT CELL')
                self.assertFalse(policy.is_user_corrected(result))

    def test_corrections_on_all_assessed_routes_and_adjacent_cells(self):
        registry = {c.coordinate: (c.table, c.page, c.printed_mm, c.estimate_mm) for c in policy.USER_CORRECTIONS}
        self.assertEqual(registry, EXPECTED_CORRECTIONS)
        by_table = {c.table: c for c in policy.USER_CORRECTIONS}
        self.assertEqual(set(by_table), {18, 38, 39})
        for (case, temp, factor, period), (table, page, printed, applied) in EXPECTED_CORRECTIONS.items():
            disclosure = f'User-corrected estimate {applied:.1f} mm. BRANZ printed {printed:.1f} mm.'
            correction = by_table[table]
            self.assertEqual(correction.note, disclosure)
            self.assertEqual(correction.caption, f'Table {table} (p. {page})')
            for exposure, group in policy.EXPOSURES.items():
                if case != group:
                    continue
                result = policy.lookup(self.assessment, factor, temp, period, exposure=exposure)
                self.assertEqual((result.table, result.page, result.thickness), (table, page, applied))
                self.assertTrue(policy.is_user_corrected(result))
                self.assertTrue(result.exact)
                self.assertIn(disclosure, result.source)
                self.assertIn(disclosure, result.note)
                for axis in ((factor - 5, temp, period), (factor + 5, temp, period),
                             (factor, temp + 50, period), (factor, temp, 90)):
                    adjacent = policy.lookup(self.assessment, *axis, exposure=exposure)
                    self.assertEqual(adjacent.status, 'PUBLISHED - EXACT ASSESSMENT CELL')
                    self.assertNotIn('User-corrected', adjacent.note)

    def test_corrected_estimates_are_used_for_quantities_and_identified_in_each_view(self):
        for (case, temp, factor, period), (table, page, _, thickness) in EXPECTED_CORRECTIONS.items():
            for exposure in (name for name, group in policy.EXPOSURES.items() if group == case):
                with self.subTest(table=table, exposure=exposure):
                    inputs = schedule(C=exposure, D=temp, G=factor, H=period, L=20)
                    inputs['CALCULATOR'] = {'D6': policy.PRODUCT, 'D7': exposure, 'D8': temp,
                                            'D9': 'Hp/A', 'D11': factor, 'D12': period}
                    _, engine, _ = calculator_session(CALC, inputs)
                    self.assertEqual(engine.value('SCHEDULE', 'O10'), '')
                    self.assertEqual(engine.value('SCHEDULE', 'P10'), thickness)
                    self.assertAlmostEqual(engine.value('SCHEDULE', 'S10'), 20 * thickness / 1000)
                    self.assertAlmostEqual(engine.value('SCHEDULE', 'T10'), 20 * thickness * 0.32 / 15)
                    self.assertEqual(engine.value('SCHEDULE', 'W10'), 'QUANTIFIED - ESTIMATE')
                    sheet = calculate_worksheet(CALC, inputs, sheet='SCHEDULE', schedule_view={'offset': 0, 'limit': 1})
                    row = next(r for r in sheet['rows'] if r['row'] == 10)
                    self.assertFalse(row['result_unavailable'])
                    tag = f'{thickness:.1f}'
                    fields = {cell['address']: cell for cell in row['cells']}
                    self.assertEqual(fields['O10']['display_value'], tag)
                    self.assertEqual(fields['O10']['display_type'], 'number')
                    self.assertEqual(fields['O10']['value'], '')
                    self.assertEqual(fields['O10']['display_type'], 'number')
                    self.assertEqual(fields['O10']['value'], '')
                    reference = 'FC20361-01-3'
                    self.assertEqual(row['report_references'], [{'label': reference, 'url': None}])
                    quick = calculate_worksheet(CALC, inputs, sheet='CALCULATOR')
                    fields = {c['address']: c for r in quick['rows'] for c in r['cells']}
                    comparison = 'E' if period == 60 else 'L'
                    self.assertEqual(fields['H6']['display_value'], tag)
                    self.assertEqual(fields[f'{comparison}28']['value'], period)
                    self.assertEqual(fields[f'{comparison}29']['display_value'], tag)
                    self.assertEqual(fields[f'{comparison}30']['value'], policy.USER_CORRECTED_STATUS)

    def test_exceptions_cannot_follow_a_changed_edition_raw_cell_or_conflict(self):
        for coordinate in EXPECTED_CORRECTIONS:
            case, temp, factor, period = coordinate
            key = case, temp
            exposure = next(k for k, v in policy.EXPOSURES.items() if v == case)
            table = self.assessment.tables[key]
            changed = deepcopy(table)
            changed['values'][table['factors'].index(factor)][policy.PERIODS.index(period)] = 39.5
            for candidate in (
                    replace(self.assessment, digest='unreviewed'), replace(self.assessment, source_sha256='later edition'),
                    replace(self.assessment, tables={key: changed}),
                    replace(self.assessment, tables={key: {**table, 'page': table['page'] + 1}}),
                    replace(self.assessment, tables={key: {**table, 'table': table['table'] + 1}}),
                    replace(self.assessment, conflicts={coordinate: 'different_reason'}),
                    replace(self.assessment, conflicts={})):
                result = policy.lookup(candidate, factor, temp, period, exposure=exposure)
                self.assertEqual(result.thickness, '')
                self.assertFalse(result.exact)
                self.assertFalse(policy.is_user_corrected(result))

    def test_source_boundaries_and_between_cell_inputs(self):
        for factor, temp, period, exposure in [(74, 300, 15, CASES[0]), (420.2, 300, 15, CASES[0]),
                                               (75, 301, 15, CASES[0]),
                                               (75, 300, 16, CASES[0]), (75, 300, 15, 'H4'),
                                               (75, 300, True, CASES[0]), (float('nan'), 300, 15, CASES[0])]:
            result = policy.lookup(self.assessment, factor, temp, period, exposure=exposure)
            self.assertFalse(result.exact)
            self.assertEqual(result.thickness, '')
        self.assertEqual(CASES, ('Re-entrant - 3 sides', 'Re-entrant - 4 sides',
                                 'Hollow - 3 sides', 'Hollow - 4 sides'))
        for exposure, table in zip(CASES, (4, 14, 24, 34), strict=True):
            result = policy.lookup(self.assessment, 75, 300, 15, exposure=exposure)
            self.assertEqual(result.table, table)
            self.assertTrue(result.exact)
            self.assertIn('shot blasted', result.note)
            self.assertIn('15 min FRL/FRR', result.source)
            self.assertIn('project yield and waste allowance', result.note)

    def test_schedule_quantities_choices_and_preview(self):
        inputs = schedule(1009, D=500, G=110, H=105)
        inputs['CALCULATOR'] = {'D6': policy.PRODUCT, 'D7': CASES[0], 'D8': 500, 'D9': 'Hp/A',
                                'D11': 110, 'D12': 105}
        inputs['BAGS'] = {'D6': policy.PRODUCT, 'D7': 30, 'D8': 30}
        _, engine, _ = calculator_session(CALC, inputs)
        published = policy.lookup(self.assessment, 110, 500, 105, exposure=CASES[0]).thickness
        self.assertEqual(engine.value('CALCULATOR', 'H6'), published)
        self.assertEqual(engine.value('CALCULATOR', 'H29'), published)
        self.assertEqual(engine.value('CALCULATOR', 'M28'), 240)
        self.assertEqual(engine.value('SCHEDULE', 'O1009'), published)
        self.assertAlmostEqual(engine.value('SCHEDULE', 'S1009'), 20 * published / 1000)
        self.assertEqual(engine.value('BAGS', 'C26'), 20)
        self.assertAlmostEqual(engine.value('BAGS', 'D26'), 20 * published / 1000)
        net = 20 * published * 0.32 / 15
        self.assertAlmostEqual(engine.value('SCHEDULE', 'T1009'), net)
        self.assertEqual(engine.value('SCHEDULE', 'U1009'), math.ceil(net))
        self.assertAlmostEqual(engine.value('BAGS', 'E26'), net)
        self.assertEqual(engine.value('BAGS', 'G26'), math.ceil(net))
        self.assertEqual(engine.value('BAGS', 'I26'), 'ESTIMATING QUANTITY COMPLETE')
        # A standalone 30 m² area at 30 mm consumes 288 kg, or 19.2 bags.
        for address, expected in {'D10': 0.046875, 'D11': 0, 'D12': 19.2, 'D13': 20, 'D14': 1.5625}.items():
            self.assertAlmostEqual(engine.value('BAGS', address), expected)
        inputs['SETTINGS'] = {policy.WASTE_CELL: 0.1}
        _, adjusted, _ = calculator_session(CALC, inputs)
        self.assertAlmostEqual(adjusted.value('SCHEDULE', 'T1009'), net)
        self.assertEqual(adjusted.value('SCHEDULE', 'U1009'), math.ceil(net * 1.1))
        self.assertEqual(adjusted.value('BAGS', 'F26'), 0.1)
        self.assertEqual(adjusted.value('BAGS', 'D13'), 22)
        page = calculate_worksheet(CALC, inputs, sheet='SCHEDULE', schedule_view={'offset': 995, 'limit': 5})
        row = next(r for r in page['rows'] if r['row'] == 1009)
        fields = {c['address']: c for c in row['cells']}
        self.assertEqual(fields['O1009']['display_value'], f'{published:.1f}')
        for col, choices in [('C', CASES), ('D', policy.TEMPERATURES), ('H', policy.PERIODS)]:
            self.assertEqual(page['option_sets'][fields[col + '1009']['options_ref']], list(choices))
        self.assertCountEqual(page['option_sets'][fields['E1009']['options_ref']], ['Section', 'Hp/A', 'ESA/M'])
        self.assertEqual(page['product_totals'][-1]['product'], policy.PRODUCT)

    def test_catalogue_sections_select_the_factor_for_the_exposed_profile(self):
        for exposure, section, factor, table, thickness in (
                ('Re-entrant - 3 sides', '1200WB278', 95, 8, 22.5),
                ('Re-entrant - 4 sides', '90X90X6EA', 345, 18, 31.9),
                ('Hollow - 3 sides', '100X100X4SHS', 195, 28, 35.0),
                ('Hollow - 4 sides', '100X100X4SHS', 260, 38, 38.5),
                ('Hollow - 4 sides', '101.6X4CHS', 260, 38, 38.5)):
            with self.subTest(section=section, exposure=exposure):
                inputs = schedule(C=exposure, D=500, E='Section', F=section, H=120)
                # A previously entered manual factor must never override the selected section.
                inputs['CALCULATOR'] = {'D6': policy.PRODUCT, 'D7': exposure, 'D8': 500,
                                        'D9': 'Section', 'D10': section, 'D12': 120}
                _, engine, _ = calculator_session(CALC, inputs)
                for engine_row in (2, 3):
                    result = engine.pyrocrete_result(engine_row)
                    self.assertEqual((result.actual_factor, result.table_factor), (factor, factor))
                    self.assertEqual((result.table, result.thickness), (table, thickness))
                self.assertEqual(engine.value('SCHEDULE', 'O10'), thickness)
                self.assertEqual(engine.value('CALCULATOR', 'H6'), thickness)
                self.assertEqual(engine.value('CALCULATOR', 'I29'), thickness)

    def test_manual_factor_methods_and_previously_saved_open_section_exposure(self):
        for exposure in ('I/H or re-entrant beam - 3 sides, concrete slab',
                         'I/H or re-entrant beam - 3 sides, concrete slab (web depth verified)'):
            for method, value in (('Hp/A', 95), ('ESA/M', 95 / 7.85)):
                with self.subTest(method=method, exposure=exposure):
                    inputs = schedule(C=exposure, D=500, E=method, F='410UB54', G=value, H=120)
                    _, engine, _ = calculator_session(CALC, inputs)
                    result = engine.pyrocrete_result(3)
                    self.assertAlmostEqual(result.actual_factor, 95)
                    self.assertEqual((result.table, result.thickness), (8, 22.5))
                    self.assertEqual(engine.value('SCHEDULE', 'O10'), 22.5)

    def test_saved_exposure_labels_share_the_current_options_and_tables(self):
        for previous, current in policy.LEGACY_EXPOSURES.items():
            for saved in (previous, previous + ' (web depth verified)') if 'I/H' in previous else (previous,):
                with self.subTest(saved=saved):
                    inputs = schedule(C=saved, D=500, H=120)
                    expected = policy.lookup(self.assessment, 75, 500, 120, exposure=current)
                    sheet = calculate_worksheet(CALC, inputs, sheet='SCHEDULE', schedule_view={'offset': 0, 'limit': 1})
                    row = next(r for r in sheet['rows'] if r['row'] == 10)
                    cells = {c['address']: c for c in row['cells']}
                    self.assertEqual(cells['C10']['value'], current)
                    self.assertEqual(cells['C10']['legacy_value'], saved)
                    self.assertEqual(sheet['option_sets'][cells['C10']['options_ref']], list(CASES))
                    self.assertEqual(cells['O10']['value'], expected.thickness)

    def test_legacy_named_section_with_empty_manual_value_recovers_factor_and_quantity(self):
        exposure = 'I/H or re-entrant beam - 3 sides, concrete slab (web depth verified)'
        for method in (None, 'Section', 'Hp/A', 'ESA/M'):
            with self.subTest(method=method):
                inputs = schedule(C=exposure, D=500, E=method, F='1200WB278', G=None, H=120,
                                  I=1, J=2, L=None)
                _, engine, _ = calculator_session(CALC, inputs)
                result = engine.pyrocrete_result(3)
                self.assertEqual((result.actual_factor, result.thickness), (95, 22.5))
                self.assertGreater(engine.value('SCHEDULE', 'R10'), 0)
                self.assertGreater(engine.value('SCHEDULE', 'T10'), 0)
        _, engine, _ = calculator_session(CALC, schedule(C=exposure, E='Hp/A', F='1200WB278', G=0))
        self.assertEqual(engine.value('SCHEDULE', 'O10'), '')

    def test_off_grid_named_section_and_manual_factors_use_the_next_higher_row(self):
        for section, exposure, actual, table, upper, thickness in (
                ('410UB54', CASES[0], 190.755, 8, 195, 29.3),
                ('410UB54', CASES[1], 216.66, 18, 220, 30.0),
                ('150X100X10RHS', CASES[2], 93.89671361502347, 28, 95, 24.6)):
            with self.subTest(exposure=exposure):
                for method, value in (('Section', None), ('Hp/A', actual), ('ESA/M', actual / 7.85)):
                    inputs = schedule(C=exposure, D=500, E=method, F=section, G=value, H=120)
                    inputs['CALCULATOR'] = {'D6': policy.PRODUCT, 'D7': exposure, 'D8': 500,
                                            'D9': method, 'D10': section, 'D11': value, 'D12': 120}
                    _, engine, _ = calculator_session(CALC, inputs)
                    result = engine.pyrocrete_result(3)
                    self.assertAlmostEqual(result.actual_factor, actual)
                    self.assertEqual((result.table, result.table_factor, result.thickness), (table, upper, thickness))
                    self.assertTrue(policy.is_upper_factor(result))
                    self.assertFalse(result.exact)
                    self.assertEqual(engine.value('SCHEDULE', 'O10'), '')
                    self.assertEqual(engine.value('SCHEDULE', 'P10'), thickness)
                    self.assertAlmostEqual(engine.value('SCHEDULE', 'T10'), 20 * thickness * 0.32 / 15)
                    self.assertEqual(engine.pyrocrete_result(2).thickness, thickness)
                    self.assertEqual(engine.value('CALCULATOR', 'I29'), thickness)

    def test_between_row_estimates_follow_factors_through_reversals_limits_and_holes(self):
        for factor, table_factor, thickness in ((175.0001, 180, 26.2), (math.nextafter(180, 0), 180, 26.2)):
            result = policy.lookup(self.assessment, factor, 500, 105, exposure=CASES[0])
            self.assertEqual((result.table_factor, result.thickness), (table_factor, thickness))
            self.assertTrue(policy.is_upper_factor(result))
        for f in (math.nextafter(75, 0), math.nextafter(420, math.inf)):
            self.assertEqual(policy.lookup(self.assessment, f, 500, 105, exposure=CASES[0]).thickness, '')
        blank = policy.lookup(self.assessment, 257, 500, 240, exposure=CASES[1])
        self.assertEqual((blank.table_factor, blank.thickness), (260, ''))
        self.assertIn('BLANK', blank.status)
        for (case, temp, factor, period), (table, _, printed, estimate) in EXPECTED_CORRECTIONS.items():
            exposure = next(k for k, v in policy.EXPOSURES.items() if v == case)
            result = policy.lookup(self.assessment, factor - 1, temp, period, exposure=exposure)
            self.assertEqual((result.table, result.table_factor, result.thickness), (table, factor, estimate))
            self.assertTrue(policy.is_upper_factor(result))
            self.assertTrue(policy.is_user_corrected(result))
            self.assertIn(f'BRANZ printed {printed:.1f} mm', result.source)

    def test_unsupported_or_missing_section_and_wrong_family_never_supply_a_result(self):
        for changes in ({'C': 'PFC web to slab - 3 sides'}, {'C': 'Castellated - Special factor'}, {'E': 'Section'},
                        {'F': 'UNKNOWN'}, {'F': '100X100X2SHS'}, {'C': CASES[3], 'F': '410UB54'},
                        {'E': 'Section', 'F': 'UNKNOWN'}, {'E': 'Section', 'F': '100X100X4SHS'},
                        {'E': 'Section', 'F': '310UBP182'},
                        {'C': CASES[2], 'E': 'Section', 'F': '101.6X4CHS'},
                        {'C': 'RHS/SHS beam - 4 sides', 'E': 'Section', 'F': '101.6X4CHS'}):
            _, engine, _ = calculator_session(CALC, schedule(**changes))
            self.assertFalse(engine.pyrocrete_result(3).exact, changes)
            for address in ('O10', 'P10', 'S10', 'T10', 'U10'):
                self.assertEqual(engine.value('SCHEDULE', address), '', changes)
        _, engine, _ = calculator_session(CALC, schedule(F='410UB54'))
        self.assertTrue(engine.pyrocrete_result(3).exact)
        _, engine, _ = calculator_session(CALC, schedule(L=None))
        self.assertEqual(engine.value('BAGS', 'C26'), '')
        self.assertEqual(engine.value('BAGS', 'D26'), '')
        self.assertEqual(engine.value('BAGS', 'E26'), '')
        self.assertEqual(engine.value('BAGS', 'G26'), 'INCOMPLETE')

    def test_changed_or_missing_file_never_reuses_old_session(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(policy, 'ROOT', Path(folder)):
            target = Path(folder) / 'data' / policy.DATASET_FILENAME
            target.parent.mkdir()
            for content in (None, b'{}'):
                if content is not None:
                    target.write_bytes(content)
                _, engine, _ = calculator_session(CALC, schedule())
                self.assertIn('DATA UNAVAILABLE', engine.pyrocrete_result(3).status)
                self.assertEqual(engine.value('SCHEDULE', 'O10'), '')
