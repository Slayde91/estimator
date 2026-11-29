"""Thickness is a read-only projection of current, receipt-bound native cells."""
from copy import deepcopy
from io import BytesIO
import unittest
from uuid import uuid4

from openpyxl import load_workbook

from estimator.catalog import ROOT, ValidationError
from estimator.takeoff_exports import linked_register_results, linked_result_text
from estimator.takeoff_http import TakeoffHTTP
from estimator.workbook_calculators import calculator_session
from tests import test_takeoff_workspace as fixtures


class TakeoffLinkedResultTests(unittest.TestCase):
    def setUp(self):
        self.case = fixtures.TakeoffWorkspaceTests()
        self.case.setUp()
        self.addCleanup(self.case.doCleanups)

    def request(self, drafts=None, **changes):
        return {'expected_revision': self.case.state['revision'],
                'calculator_drafts': drafts or {}, **changes}

    def read(self, drafts=None, **changes):
        return self.case.service.linked_register_results(self.case.sid, self.request(drafts, **changes))

    def linked(self, calculator='steel_vermiculite'):
        identifier = self.case.create()
        fields = ({'section': '410UB54', 'product': 'MONOKOTE MK-6 HY', 'critical_temperature': 620}
                  if calculator == 'steel_vermiculite' else
                  {'product': 'TRAFALGAR COREX', 'critical_temperature': 620})
        self.case.command('update_item', item_id=identifier, changes={'fields': fields})
        self.case.confirm(identifier)
        self.case.apply(self.case.preview(identifier, calculator))
        draft = self.case.state['calculator']
        return identifier, {calculator: {key: deepcopy(draft[key]) for key in ('inputs', 'schedule_rows')}}

    def test_empty_or_unlinked_register_has_no_invented_results_and_does_not_change_state(self):
        identifier = self.case.create()
        before = deepcopy(self.case.state['snapshot'])
        result = self.read()
        self.assertEqual(result['linked_results'], {identifier: []})
        self.assertEqual(result['project_id'], before['project_id'])
        self.assertEqual(result['revision'], before['revision'])
        self.assertEqual(self.case.service.get(self.case.sid)['snapshot'], before)

    def test_spray_is_exact_original_p_cell_with_published_o_and_source_provenance(self):
        identifier, drafts = self.linked()
        before = deepcopy(self.case.state['snapshot']); original = deepcopy(drafts)
        result = self.read(drafts)['linked_results'][identifier][0]
        _, engine, lock = calculator_session('steel_vermiculite', drafts['steel_vermiculite']['inputs'])
        binding = before['transfers'][0]
        with lock:
            self.assertEqual(result['estimating_thickness_mm'], engine.value('SCHEDULE', f"P{binding['row']}"))
            self.assertEqual(result['published_thickness_mm'], engine.value('SCHEDULE', f"O{binding['row']}"))
        self.assertEqual(result['status'], 'Current')
        self.assertEqual([reference['label'] for reference in result['report_references']], ['FAR4853 Issue 3'])
        self.assertEqual(result['binding_id'], binding['id'])
        self.assertEqual(result['sheet'], binding['sheet'])
        self.assertEqual(result['calculator_source_sha256'], binding['source_sha256'])
        self.assertRegex(result['calculator_draft_sha256'], r'^[0-9a-f]{64}$')
        self.assertEqual(self.case.service.get(self.case.sid)['snapshot'], before)
        self.assertEqual(drafts, original)

    def test_board_uses_exact_total_ab_and_preserves_stack_and_layers(self):
        identifier, drafts = self.linked('steel_board')
        result = self.read(drafts)['linked_results'][identifier][0]
        binding = self.case.state['snapshot']['transfers'][0]
        _, engine, lock = calculator_session('steel_board', drafts['steel_board']['inputs'])
        with lock:
            for key, column in (('total_thickness_mm', 'AB'), ('board_stack_mm', 'Z'), ('board_layers', 'AA')):
                self.assertEqual(result[key], engine.value('CALCULATOR', f"{column}{binding['row']}"))
        self.assertEqual(result['status'], 'Current')
        self.assertEqual([reference['label'] for reference in result['report_references']], ['FAS200445 R2.0'])
        self.assertIsNone(result['estimating_thickness_mm'])

    def test_pyrocrete_verified_factor_publishes_only_the_exact_receipt_bound_thickness(self):
        fields = {'section': '410UB54', 'product': 'PYROCRETE 60', 'member_type': 'Beam',
                  'exposure': 'I/H or re-entrant beam - 3 sides, concrete slab (web depth verified)',
                  'critical_temperature': 300, 'input_method': 'Hp/A', 'factor': 75, 'fire_period_min': 120}
        identifier = self.case.create(fields=fields)
        self.case.confirm(identifier)
        self.case.apply(self.case.preview(identifier))
        draft = self.case.state['calculator']
        drafts = {draft['id']: {key: deepcopy(draft[key]) for key in ('inputs', 'schedule_rows')}}
        current = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(current['status'], 'Current')
        self.assertEqual(current['published_thickness_mm'], 29.2)
        self.assertEqual(current['estimating_thickness_mm'], 29.2)
        self.assertEqual(current['report_references'], [{'label': 'FC20361-01-3', 'url': None}])
        row = current['row']
        _, engine, lock = calculator_session(draft['id'], draft['inputs'])
        with lock:
            self.assertFalse(engine.value('SCHEDULE', f'W{row}').startswith('QUANTIFIED'))
            for col in ('S', 'T', 'U'):
                self.assertIn(engine.value('SCHEDULE', f'{col}{row}'), ('', None))
        drafts[draft['id']]['inputs']['SCHEDULE'][f'G{row}'] = 80
        stale = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(stale['status'], 'Unavailable')
        self.assertIsNone(stale['published_thickness_mm'])
        preview = self.case.service.preview_calculator_refresh(self.case.sid, {
            'expected_revision': self.case.state['revision'], 'calculator_id': draft['id'],
            'item_ids': [identifier], **drafts[draft['id']]})
        self.assertEqual(preview['changes'][0]['fields'], {'factor': 80})

    def test_pyrocrete_takeoff_area_and_verified_thickness_produce_theoretical_bags(self):
        fields = {'section': '410UB54', 'product': 'PYROCRETE 60', 'member_type': 'Beam',
                  'exposure': 'I/H or re-entrant beam - 3 sides, concrete slab (web depth verified)',
                  'critical_temperature': 300, 'input_method': 'Hp/A', 'factor': 75,
                  'fire_period_min': 120, 'area_override_m2': 3.75}
        identifier = self.case.create(fields=fields)
        self.case.confirm(identifier)
        self.case.apply(self.case.preview(identifier))
        draft = self.case.state['calculator']
        drafts = {draft['id']: {key: draft[key] for key in ('inputs', 'schedule_rows')}}
        linked = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(linked['status'], 'Current')
        self.assertEqual(linked['published_thickness_mm'], 29.2)
        _, engine, lock = calculator_session(draft['id'], draft['inputs'])
        row = linked['row']
        with lock:
            self.assertEqual(engine.value('SCHEDULE', f'R{row}'), 3.75)
            self.assertAlmostEqual(engine.value('SCHEDULE', f'S{row}'), 0.1095)
            self.assertAlmostEqual(engine.value('SCHEDULE', f'T{row}'), 2.336)
            self.assertEqual(engine.value('BAGS', 'G26'), 3)

    def test_pyrocrete_takeoff_uses_named_section_without_a_manual_factor(self):
        fields = {'section': '1200WB278', 'product': 'PYROCRETE 60', 'member_type': 'Beam',
                  'exposure': 'Re-entrant - 3 sides',
                  'critical_temperature': 500, 'fire_period_min': 120}
        identifier = self.case.create(fields=fields)
        self.case.confirm(identifier)
        self.case.apply(self.case.preview(identifier))
        draft = self.case.state['calculator']
        drafts = {draft['id']: {key: draft[key] for key in ('inputs', 'schedule_rows')}}
        linked = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(linked['status'], 'Current')
        row = linked['row']
        schedule = draft['inputs']['SCHEDULE']
        self.assertEqual(schedule[f'F{row}'], '1200WB278')
        self.assertIn(schedule.get(f'G{row}'), ('', None))
        self.assertEqual(linked['published_thickness_mm'], 22.5)
        self.assertEqual(linked['report_references'], [{'label': 'FC20361-01-3', 'url': None}])

    def test_between_factor_named_takeoff_preserves_estimating_basis(self):
        fields = {'section': '410UB54', 'product': 'PYROCRETE 60', 'member_type': 'Beam',
                  'exposure': 'I/H or re-entrant beam - 3 sides, concrete slab',
                  'critical_temperature': 500, 'fire_period_min': 120}
        identifier = self.case.create(fields=fields)
        self.case.confirm(identifier)
        self.case.apply(self.case.preview(identifier))
        draft = self.case.state['calculator']
        drafts = {draft['id']: {key: draft[key] for key in ('inputs', 'schedule_rows')}}
        linked = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(linked['status'], 'Current')
        self.assertIsNone(linked['published_thickness_mm'])
        self.assertEqual(linked['estimating_thickness_mm'], 29.3)
        self.assertIn('next higher factor', linked['estimating_thickness_basis'].lower())
        self.assertEqual('FC20361-01-3', linked['report_references'][0]['label'])

    def test_pyrocrete_blank_is_withheld_and_member_must_match_exposure(self):
        fields = {'section': '410UB54', 'product': 'PYROCRETE 60', 'member_type': 'Beam',
                  'exposure': 'I/H or re-entrant beam - 4 sides (web depth verified)',
                  'critical_temperature': 500, 'input_method': 'ESA/M', 'factor': 400 / 7.85, 'fire_period_min': 240}
        identifier = self.case.create(fields=fields)
        self.case.confirm(identifier)
        self.case.command('update_item', item_id=identifier, changes={'fields':
                          {'member_type': 'Column', 'exposure': 'Re-entrant - 3 sides'}})
        self.case.confirm(identifier)
        with self.assertRaisesRegex(ValidationError, 'member type'):
            self.case.preview(identifier)
        self.case.command('update_item', item_id=identifier, changes={'fields':
                          {'member_type': 'Beam', 'section': '101.6X4CHS', 'exposure': 'Hollow - 4 sides'}})
        self.case.confirm(identifier)
        with self.assertRaisesRegex(ValidationError, 'CHS columns only'):
            self.case.preview(identifier)
        self.case.command('update_item', item_id=identifier, changes={'fields':
                          {'member_type': 'Column', 'section': '410UB54', 'exposure': 'Re-entrant - 4 sides'}})
        self.case.confirm(identifier)
        self.case.apply(self.case.preview(identifier))
        draft = self.case.state['calculator']
        drafts = {draft['id']: {key: draft[key] for key in ('inputs', 'schedule_rows')}}
        result = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(result['status'], 'Unavailable')
        self.assertIn('BLANK REPORT CELL', result['reason'])
        self.assertIsNone(result['published_thickness_mm'])
        self.assertIsNone(result['estimating_thickness_mm'])

    def test_corrected_pyrocrete_takeoffs_carry_their_own_estimates_and_sources(self):
        expected = {}
        for table, page, member, section, exposure, temp, factor, period, thickness in (
            (18, 25, 'Beam', '410UB54', 'I/H or re-entrant beam - 4 sides (web depth verified)', 500, 225, 60, 19.9),
            (38, 45, 'Column', '100X100X4SHS', 'RHS/SHS/CHS column - 4 sides', 500, 225, 60, 24.6),
            (39, 46, 'Column', '100X100X4SHS', 'RHS/SHS/CHS column - 4 sides', 550, 95, 210, 39.6),
        ):
            mark = f'Member {table}'
            fields = {'mark': mark, 'section': section, 'product': 'PYROCRETE 60', 'member_type': member,
                      'exposure': exposure, 'critical_temperature': temp, 'input_method': 'Hp/A',
                      'factor': factor, 'fire_period_min': period, 'area_override_m2': 10}
            item_id = self.case.create(fields=fields)
            self.case.confirm(item_id)
            label = 'FC20361-01-3'
            expected[item_id] = (mark, thickness, label)
        calculator = 'steel_vermiculite'
        self.case.apply(self.case.service.preview_transfer(self.case.sid, {
            'expected_revision': self.case.state['revision'], 'calculator_id': calculator,
            'inputs': fixtures.empty_schedule_inputs(calculator), 'schedule_rows': [10], 'item_ids': list(expected)}))
        draft = self.case.state['calculator']
        drafts = {draft['id']: {key: draft[key] for key in ('inputs', 'schedule_rows')}}
        results = self.read(drafts)['linked_results']
        for item_id, (_, thickness, label) in expected.items():
            result = results[item_id][0]
            self.assertEqual(result['status'], 'Current')
            self.assertIsNone(result['published_thickness_mm'])
            self.assertEqual(result['estimating_thickness_mm'], thickness)
            self.assertIn(f'{thickness:.2f} mm estimating', linked_result_text([result]).lower())
            self.assertEqual(result['report_references'], [{'label': label, 'url': None}])
        payload, _, _ = self.case.service.export_workspace(self.case.sid, 'register-xlsx', {
            'expected_revision': self.case.state['revision'], 'mode': 'steel', 'target': draft['id'],
            'calculator_drafts': drafts})
        workbook = load_workbook(BytesIO(payload))
        try:
            headers, *rows = workbook.active.values
            actual = {row[headers.index('Member mark')]: (row[headers.index('Thickness (mm)')], row[headers.index('Report')])
                      for row in rows}
            self.assertEqual(actual, {mark: (thickness, label) for mark, thickness, label in expected.values()})
        finally:
            workbook.close()

    def test_duct_returns_native_continuous_wrap_thickness_and_withholds_stale_rows(self):
        identifier = self.case.create('duct', quantity=1); self.case.confirm(identifier)
        self.case.apply(self.case.preview(identifier, 'ductwork'))
        native = self.case.state['calculator']; drafts = {'ductwork': {key: deepcopy(native[key]) for key in ('inputs', 'schedule_rows')}}
        result = self.read(drafts)['linked_results'][identifier][0]
        binding = self.case.state['snapshot']['transfers'][0]
        _, engine, lock = calculator_session('ductwork', drafts['ductwork']['inputs'])
        with lock:
            expected = engine.value('CALCULATOR', f"R{binding['row']}") * engine.value('PRODUCT SETTINGS', 'B96') * 1000
            expected_surface = engine.value('CALCULATOR', f"K{binding['row']}")
        self.assertEqual(result['status'], 'Current'); self.assertEqual(result['duct_thickness_mm'], expected)
        self.assertEqual(result['duct_surface_status'], 'Current')
        self.assertEqual(result['duct_surface_m2'], expected_surface)
        self.assertIn('local penetration layers excluded', result['duct_thickness_basis'])
        drafts['ductwork']['inputs']['CALCULATOR'][f"D{binding['row']}"] += .25
        stale = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(stale['status'], 'Unavailable'); self.assertIsNone(stale['duct_thickness_mm'])
        self.assertEqual(stale['duct_surface_status'], 'Unavailable')
        self.assertIsNone(stale['duct_surface_m2'])

    def test_duct_native_surface_remains_current_when_body_thickness_is_unsupported(self):
        identifier = self.case.create('duct', quantity=1)
        self.case.command('update_item', item_id=identifier, changes={'fields': {
            'product': 'CAFCO 300', 'frl': '240/240/180', 'exposure': 'External'}})
        self.case.confirm(identifier)
        self.case.apply(self.case.preview(identifier, 'ductwork'))
        native = self.case.state['calculator']
        drafts = {'ductwork': {key: deepcopy(native[key]) for key in ('inputs', 'schedule_rows')}}
        before = deepcopy(self.case.state['snapshot']); original = deepcopy(drafts)
        result = self.read(drafts)['linked_results'][identifier][0]
        binding = before['transfers'][0]
        _, engine, lock = calculator_session('ductwork', drafts['ductwork']['inputs'])
        with lock:
            self.assertEqual(result['duct_surface_m2'], engine.value('CALCULATOR', f"K{binding['row']}"))
            self.assertEqual(engine.value('CALCULATOR', f"CB{binding['row']}"), 0)
        self.assertEqual(result['duct_surface_status'], 'Current')
        self.assertEqual(result['status'], 'Unavailable')
        self.assertIsNone(result['duct_thickness_mm'])
        self.assertEqual(result['calculator_source_sha256'], binding['source_sha256'])
        self.assertRegex(result['calculator_draft_sha256'], r'^[0-9a-f]{64}$')
        payload = self.case.service.export_workspace(self.case.sid, 'register-xlsx', {
            'expected_revision': before['revision'], 'mode': 'duct', 'target': 'ductwork',
            'calculator_drafts': drafts})[0]
        workbook = load_workbook(BytesIO(payload))
        try:
            rows = list(workbook.active.values)
            self.assertEqual(workbook.sheetnames, ['Current Takeoffs'])
            self.assertEqual(rows[1][rows[0].index('Duct surface (m²)')], result['duct_surface_m2'])
            self.assertIsNone(rows[1][rows[0].index('Thickness (mm)')])
            self.assertFalse(any(cell.data_type == 'f' for row in workbook.active for cell in row))
        finally:
            workbook.close()
        self.assertEqual(self.case.service.get(self.case.sid)['snapshot'], before)
        self.assertEqual(drafts, original)

    def test_duct_surface_requires_the_same_current_local_receipt_and_draft(self):
        identifier = self.case.create('duct', quantity=1)
        self.case.confirm(identifier); self.case.apply(self.case.preview(identifier, 'ductwork'))
        native = self.case.state['calculator']
        drafts = {'ductwork': {key: deepcopy(native[key]) for key in ('inputs', 'schedule_rows')}}
        snapshot = deepcopy(self.case.state['snapshot'])
        self.assertEqual(self.read()['linked_results'][identifier][0]['duct_surface_status'], 'Unavailable')
        for changes in ({'id': str(uuid4())}, {'source_sha256': 'b' * 64},
                        {'item_version': 999}, {'input_hash': 'c' * 64}, {'status': 'conflict'}):
            forged = deepcopy(snapshot); forged['transfers'][0].update(changes)
            with self.subTest(changes=changes):
                record = linked_register_results(forged, self.request(drafts), store=self.case.store)['linked_results'][identifier][0]
                self.assertEqual(record['duct_surface_status'], 'Unavailable')
                self.assertIsNone(record['duct_surface_m2'])
        self.case.command('update_item', item_id=identifier, changes={'fields': {'mark': 'REVISED'}})
        record = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(record['duct_surface_status'], 'Unavailable')
        self.assertIsNone(record['duct_surface_m2'])

    def test_missing_or_other_schedule_draft_withholds_the_linked_thickness(self):
        identifier, _ = self.linked()
        result = self.read()['linked_results'][identifier][0]
        self.assertEqual(result['status'], 'Unavailable')
        self.assertIsNone(result['estimating_thickness_mm'])
        self.assertNotIn('calculator_draft_sha256', result)

    def test_edited_removed_or_omitted_destination_row_cannot_supply_old_result(self):
        identifier, drafts = self.linked()
        binding = self.case.state['snapshot']['transfers'][0]
        for alteration in ('edit', 'remove', 'omit'):
            supplied = deepcopy(drafts); draft = supplied['steel_vermiculite']
            if alteration == 'edit': draft['inputs']['SCHEDULE'][f"J{binding['row']}"] += 0.125
            elif alteration == 'remove': draft['schedule_rows'] = [binding['row'] + 1]
            else: draft['inputs']['SCHEDULE'].pop(f"J{binding['row']}")
            with self.subTest(alteration=alteration):
                result = self.read(supplied)['linked_results'][identifier][0]
                self.assertEqual(result['status'], 'Unavailable')
                self.assertIsNone(result['estimating_thickness_mm'])

    def test_takeoff_edit_and_reconfirmation_still_require_explicit_link_update(self):
        identifier, drafts = self.linked()
        self.case.command('update_item', item_id=identifier, changes={'quantity': 3})
        result = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(result['status'], 'Unavailable')
        self.case.confirm(identifier)
        result = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(result['status'], 'Unavailable')
        draft = drafts['steel_vermiculite']
        self.case.apply(self.case.preview(identifier, inputs=draft['inputs'], rows=draft['schedule_rows'], update=True),
                        inputs=draft['inputs'], rows=draft['schedule_rows'])
        current = self.case.state['calculator']
        self.assertEqual(self.read({current['id']: {key: current[key] for key in ('inputs', 'schedule_rows')}})
                         ['linked_results'][identifier][0]['status'], 'Current')

    def test_detaching_preserves_manual_calculator_values_but_removes_thickness_link(self):
        identifier, drafts = self.linked()
        original = deepcopy(drafts)
        self.case.command('detach_transfers', item_ids=[identifier], calculator_id='steel_vermiculite')
        self.assertEqual(self.read(drafts)['linked_results'][identifier], [])
        self.assertEqual(drafts, original)

    def test_visual_appearance_change_preserves_confirmed_calculator_result(self):
        identifier, drafts = self.linked()
        original = self.read(drafts)['linked_results'][identifier][0]
        version = self.case.state['snapshot']['items'][0]['version']
        self.case.command('update_item', item_id=identifier, changes={
            'appearance': {'stroke_color': '#FF00FF', 'stroke_width': 12, 'opacity': 0.41}})
        result = self.read(drafts)['linked_results'][identifier][0]
        self.assertEqual(self.case.state['snapshot']['items'][0]['version'], version)
        self.assertEqual(result, original)

    def test_forged_receipt_hash_version_sheet_and_source_cannot_supply_current_values(self):
        identifier, drafts = self.linked()
        snapshot = self.case.state['snapshot']
        for changes in ({'id': str(uuid4())}, {'source_sha256': 'b' * 64}, {'item_version': 999},
                        {'sheet': 'CALCULATOR'}, {'input_hash': 'c' * 64}, {'status': 'conflict'}):
            forged = deepcopy(snapshot); forged['transfers'][0].update(changes)
            with self.subTest(changes=changes):
                result = linked_register_results(forged, self.request(drafts), store=self.case.store)
                record = result['linked_results'][identifier][0]
                self.assertEqual(record['status'], 'Unavailable')
                self.assertIsNone(record['estimating_thickness_mm'])

    def test_forged_confirmation_or_absent_local_approval_cannot_grant_results(self):
        identifier, drafts = self.linked()
        snapshot = deepcopy(self.case.state['snapshot'])
        snapshot['items'][0]['confirmation']['id'] = str(uuid4())
        self.assertEqual(linked_register_results(snapshot, self.request(drafts), store=self.case.store)
                         ['linked_results'][identifier][0]['status'], 'Unavailable')
        with self.case.store.connect() as db:
            db.execute('DELETE FROM takeoff_approvals')
        self.assertEqual(self.read(drafts)['linked_results'][identifier][0]['status'], 'Unavailable')

    def test_invalid_drafts_output_injection_and_revision_are_rejected(self):
        self.case.create()
        for changes in ({'expected_revision': True}, {'expected_revision': -1}, {'item_ids': []},
                        {'calculator_drafts': {'steel_board': {'inputs': {'CALCULATOR': {'AB9': 12}}, 'schedule_rows': [9]}}},
                        {'calculator_drafts': {'steel_vermiculite': {'inputs': {}, 'schedule_rows': None}}},
                        {'calculator_drafts': {'unknown': {'inputs': {}, 'schedule_rows': [11]}}}):
            with self.subTest(changes=changes), self.assertRaises(ValidationError): self.read(**changes)

    def test_changed_evidence_and_tampered_audit_are_blocked(self):
        _, drafts = self.linked()
        self.case.documents.blocked = True
        with self.assertRaisesRegex(ValidationError, 'Changed'): self.read(drafts)
        self.case.documents.blocked = False
        self.case.service._session(self.case.sid)['snapshot']['items'][0]['quantity'] += 1
        with self.assertRaisesRegex(ValidationError, 'audit head'): self.read(drafts)

    def test_http_route_returns_json_and_query_overrides_are_rejected(self):
        identifier, drafts = self.linked()
        adapter = TakeoffHTTP(self.case.service, ROOT, "default-src 'self'")
        request = self.request(drafts)
        class Handler:
            command = 'POST'
            path = '/api/takeoffs/sessions/' + self.case.sid + '/linked-results'
            def read_json(self): return request
            def send_payload(self, status, payload): self.status, self.result = status, payload
        handler = Handler()
        self.assertTrue(adapter.dispatch(handler, handler.path))
        self.assertEqual(handler.status, 200)
        self.assertEqual(handler.result['linked_results'][identifier][0]['status'], 'Current')
        route = handler.path; handler.path += '?calculator_id=steel_board'
        with self.assertRaisesRegex(ValidationError, 'structured request'): adapter.dispatch(handler, route)


if __name__ == '__main__':
    unittest.main()
