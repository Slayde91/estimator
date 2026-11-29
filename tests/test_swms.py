"""SWMS content, persistence, project isolation and actual export regressions."""
import base64
import ast
from copy import deepcopy
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
import uuid

from pypdf import PdfReader
from reportlab.pdfgen import canvas

from estimator.catalog import ValidationError
from estimator.company_settings import DEFAULTS
from estimator.project_file import export_project, load_project_bytes
from estimator.project_library import ProjectLibrary
from estimator.storage import Store
from estimator.swms import SwmsDocuments, SwmsConflict, default_fields, template_options, validate_fields, validate_swms_snapshot
from estimator.swms_http import SwmsHTTP
from estimator.swms_pdf import render_swms_pdf
from swms_ready_fixtures import complete_swms


class Projects:
    def __init__(self, root):
        self.root = Path(root) / 'certifications'
        self.ids = {}

    def add(self, project=None):
        identity = str(uuid.uuid4())
        self.ids[identity] = project or str(uuid.uuid4())
        return identity

    def project_id(self, workspace):
        if workspace not in self.ids:
            raise ValidationError('Unknown project capability')
        return self.ids[workspace]

    # This unit fixture represents preverified project capabilities. Real fresh,
    # Save/Load and imported capabilities are covered by test_project_document_guard.
    require_created_project = project_id


class Handler:
    command, path = 'POST', '/api/swms/issue'

    def __init__(self, body, capture=None):
        self.body, self.capture, self.headers, self.result = body, capture, {}, None

    def read_json(self):
        return deepcopy(self.body)

    def capture_commercial_download(self, options, workspace):
        return self.capture(options, workspace)

    def send_payload(self, status, value, *args, **kwargs):
        self.result = status, value

    def send_download(self, pdf, media_type, filename, destination, **options):
        self.result = 200, dict(pdf=pdf, filename=filename, destination=destination, **options)


class SwmsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.projects = Projects(self.root)
        self.workspace = self.projects.add()
        self.calls = []
        def render(document, **kwargs):
            self.calls.append(deepcopy(document))
            return b'%PDF-1.4 immutable fixture'
        self.service = SwmsDocuments(self.projects, renderer=render)

    def payload(self):
        return dict(id=str(uuid.uuid4()), version=0, fields=default_fields({'project_no': 'CF-SWMS'}))

    def ready_payload(self):
        payload = self.payload()
        payload['fields'] = complete_swms(payload['fields'])
        return payload

    def test_legacy_statement_loses_only_its_status_across_edit_issue_and_restore(self):
        payload = self.ready_payload()
        payload['fields']['title'] = 'Previously authored safety statement'
        saved = self.service.save(self.workspace, payload)
        with self.service._connect() as db:
            db.execute("UPDATE swms_drafts SET data=json_set(data,'$.status','Archived') WHERE workspace=? AND id=?",
                       (self.workspace, saved['id']))
        self.assertEqual(self.service.save(self.workspace, {**payload, 'status':'Archived'}), saved)
        self.assertNotIn('statuses', self.service.view(self.workspace))
        receipt = str(uuid.uuid4())
        issued = self.service.issue(self.workspace, saved['id'], saved['version'], receipt)
        row = self.service.capture(self.workspace)['documents'][0]
        self.assertNotIn('status', row)
        edited = self.service.save(self.workspace, {'id':row['id'],'fields':row['fields'],'version':row['version'],'status':'Rejected'})
        self.assertNotIn('status', edited)
        self.assertEqual(edited['fields']['title'], payload['fields']['title'])
        with self.assertRaises(SwmsConflict):
            self.service.save(self.workspace, {'id':row['id'],'fields':row['fields'],'version':row['version'],'status':'Approved'})
        replay = self.service.issue(self.workspace, saved['id'], saved['version'], receipt)
        self.assertEqual(replay['pdf'], issued['pdf'])
        snapshot = self.service.capture(self.workspace)
        legacy_snapshot = deepcopy(snapshot)
        legacy_snapshot['documents'][0]['status'] = 'Archived'
        self.assertEqual(self.service.capture(self.workspace, legacy_snapshot), snapshot)
        token = self.projects.add(snapshot['project_id'])
        self.service.restore(token, legacy_snapshot)
        self.assertEqual(self.service.capture(token)['documents'], [edited])
        self.assertEqual(self.service.read_pdf(token, issued['id'])[1], issued['pdf'])

    def test_template_choices_and_blank_real_world_signatures(self):
        fields = self.payload()['fields']
        self.assertEqual({key: len(rows) for key, rows in fields['steps'].items()}, {
            'Protective Coatings': 16, 'Passive Firestopping': 13, 'Installation of Passive Fire Protection Works': 16})
        self.assertEqual(len(template_options()['activities']), 2)
        self.assertEqual(fields['details']['job_reference'], 'CF-SWMS')
        for key in ['reviewers', 'consultation']:
            self.assertEqual(fields[key], [])
        self.assertEqual(fields['work_types'], [])
        self.assertEqual(fields['details']['project_manager'], '')
        self.assertEqual(fields['signoffs'], [])
        self.assertIsNone(fields['manual_signature'])
        self.assertIsNone(fields['contact_signature'])
        self.assertNotIn('Slayde', json.dumps(fields))

    def test_saved_wording_crosses_projects_and_reset_uses_current_company(self):
        project_two = self.projects.add()
        company = {'name': 'First company'}
        routes = SwmsHTTP(self.service, lambda: company)

        def post(workspace, action, **payload):
            handler = Handler({'workspace_id': workspace, **payload})
            handler.path = '/api/swms/' + action
            self.assertTrue(routes.dispatch(handler, handler.path))
            self.assertEqual(handler.result[0], 200, handler.result)
            return handler.result[1]

        defaults = post(self.workspace, 'defaults', details={'project_no': 'FIRST'})
        fields = defaults['fields']
        updates = {'toolbox': 'Morning meeting', 'duties': '', 'resources': 'Equipment crew',
                   'activity': next(a for a in template_options()['activities'] if a != fields['activity']),
                   'acknowledgement': 'All staff have read the procedure', 'emergency_notify': 'Call the supervisor'}
        fields.update(updates)
        older = post(self.workspace, 'save', id=str(uuid.uuid4()), version=0, fields=fields,
                     text_default_changes=dict.fromkeys(updates, 'set'))
        company['name'] = 'Second company'
        reopened = SwmsDocuments(self.projects)
        new_fields, factory = reopened.new_statement_fields({'project_no': 'SECOND'}, company)
        self.assertEqual({key: new_fields[key] for key in updates}, updates)
        self.assertEqual(new_fields['details']['job_reference'], 'SECOND')
        self.assertIn('Second company', factory['resources'])
        self.assertIn('First company', defaults['factory_text']['resources'])
        self.assertTrue(factory['duties'])

        new_fields.update(resources=factory['resources'], activity=factory['activity'])
        post(project_two, 'save', id=str(uuid.uuid4()), version=0, fields=new_fields,
             text_default_changes={'resources': 'reset', 'activity': 'reset'})
        company['name'] = 'Third company'
        following = post(project_two, 'defaults')['fields']
        self.assertIn('Third company', following['resources'])
        self.assertEqual(following['activity'], factory['activity'])
        self.assertEqual(following['duties'], '')
        self.assertEqual(following['toolbox'], updates['toolbox'])
        self.assertEqual(self.service.view(self.workspace)['documents'], [older])

    def test_failed_or_unrelated_saves_cannot_replace_remembered_text(self):
        payload = self.payload()
        payload['fields']['toolbox'] = 'Saved talks'
        saved = self.service.save(self.workspace, {**payload, 'text_default_changes': {'toolbox': 'set'}})
        stale = {**payload, 'fields': {**payload['fields'], 'toolbox': 'Stale talks'}}
        with self.assertRaises(SwmsConflict):
            self.service.save(self.workspace, {**stale, 'text_default_changes': {'toolbox': 'set'}})
        with self.assertRaises(ValidationError):
            self.service.save(self.workspace, {**stale, 'version': saved['version'],
                                               'text_default_changes': {'manager_signature': 'set'}})
        self.service.save(self.workspace, {**stale, 'version': saved['version']})
        self.assertEqual(self.service.new_statement_fields({}, None)[0]['toolbox'], 'Saved talks')

    def test_contact_signature_is_optional_bounded_and_does_not_rewrite_legacy_fields(self):
        legacy = self.payload()['fields']
        legacy.pop('contact_signature')
        self.assertEqual(validate_fields(legacy), legacy)
        self.assertNotIn('contact_signature', validate_fields(legacy))
        signature = {'version': 1, 'ratio': 3, 'strokes': [[[.1, .4], [.5, .2], [.8, .7]]]}
        signed = {**legacy, 'contact_signature': signature}
        self.assertEqual(validate_fields(signed), signed)
        for invalid in ({'version': 1, 'ratio': 3, 'strokes': [[[1.1, 0]]]},
                        {'version': 1, 'ratio': 3, 'strokes': [[[0, 0]] * 4001]},
                        {**signature, 'html': '<svg onload=alert(1)>'}):
            with self.subTest(invalid=invalid), self.assertRaises(ValidationError):
                validate_fields({**legacy, 'contact_signature': invalid})

    def test_contact_signature_survives_portable_capture_without_changing_old_revisions(self):
        legacy = self.ready_payload()
        legacy['fields'].pop('contact_signature')
        old = self.service.save(self.workspace, legacy)
        request = str(uuid.uuid4())
        issued = self.service.issue(self.workspace, old['id'], old['version'], request)
        old = next(row for row in self.service.view(self.workspace)['documents'] if row['id'] == old['id'])
        signed = self.payload()
        signed['fields']['details'].update(contact_person='Contact signer', position='Supervisor', phone='0400 123 456')
        signed['fields']['contact_signature'] = {'version': 1, 'ratio': 3, 'strokes': [[[.1, .4], [.5, .2], [.8, .7]]]}
        document = self.service.save(self.workspace, signed)
        snapshot = self.service.capture(self.workspace)
        self.assertEqual(next(row for row in snapshot['documents'] if row['id'] == old['id']), old)
        self.assertEqual(validate_swms_snapshot(json.loads(json.dumps(snapshot))), snapshot)
        manifest = dict(version=1, project_id=snapshot['project_id'], archive_sha256='a' * 64, archive_size=1,
                        document_count=0, revision_count=0, companion_folder=f".ceasefire-evidence/{snapshot['project_id']}/certifications")
        store = Store(self.root / 'contact-portable.sqlite3')
        portable = export_project(store, {'estimate': {}, 'certifications': manifest, 'swms': snapshot})
        restored = self.projects.add(snapshot['project_id'])
        self.service.restore(restored, load_project_bytes(store, portable)['swms'])
        self.assertEqual(self.service.capture(restored), snapshot)
        self.assertEqual(next(row for row in self.service.view(restored)['documents'] if row['id'] == document['id']), document)
        self.assertEqual(self.service.issue(self.workspace, old['id'], old['version'] - 1, request)['pdf'], issued['pdf'])
        self.assertEqual(len(self.calls), 1, 'Replaying an old issue keeps its original rendered bytes.')

    def test_create_retry_stale_update_delete_and_resurrection(self):
        payload = self.payload()
        saved = self.service.save(self.workspace, payload)
        self.assertEqual(saved, self.service.save(self.workspace, payload))
        changed = {**payload, 'fields': {**payload['fields'], 'title': 'Changed statement'}}
        with self.assertRaises(SwmsConflict):
            self.service.save(self.workspace, changed)
        updated = self.service.save(self.workspace, {**changed, 'version': saved['version']})
        with self.assertRaises(SwmsConflict):
            self.service.delete(self.workspace, saved['id'], saved['version'])
        self.service.delete(self.workspace, updated['id'], updated['version'])
        with self.assertRaises(SwmsConflict):
            self.service.save(self.workspace, payload)

    def test_empty_choices_save_and_legacy_selections_people_and_control_text_are_preserved(self):
        empty = self.payload()
        saved_empty = self.service.save(self.workspace, empty)
        self.assertEqual(saved_empty['fields']['work_types'], [])
        self.assertEqual(saved_empty['fields']['reviewers'], [])
        self.assertEqual(saved_empty['fields']['consultation'], [])
        legacy = self.payload()
        legacy['status'] = 'Approved'
        fields = legacy['fields']
        fields['work_types'] = ['Passive Firestopping']
        fields['reviewers'] = [{'name': 'Existing Reviewer', 'position': 'Existing role', 'signature': None}]
        fields['consultation'] = [{'name': 'Existing Consultant', 'position': 'Consultant role', 'signature': None}]
        old_note = 'Site instruction\nSOP098- Operating a Circular Saw\nUser-supplied additional control'
        fields['steps']['Passive Firestopping'][6]['controls'] = old_note
        saved_legacy = self.service.save(self.workspace, legacy)
        with self.assertRaisesRegex(ValidationError, 'Complete required SWMS fields'):
            self.service.issue(self.workspace, saved_legacy['id'], saved_legacy['version'], str(uuid.uuid4()))
        before = self.service.capture(self.workspace)
        for _ in range(2):
            self.assertEqual(default_fields()['work_types'], [])
        self.assertEqual(self.service.capture(self.workspace), before)
        restored = self.projects.add(before['project_id'])
        self.service.restore(restored, json.loads(json.dumps(before)))
        self.assertEqual(self.service.capture(restored), before)
        retained = next(row for row in self.service.view(restored)['documents'] if row['id'] == saved_legacy['id'])
        self.assertNotIn('status', retained)
        self.assertEqual(retained['fields'], fields)
        self.assertFalse(self.calls, 'Legacy drafts remain readable without bypassing the new PDF requirements.')

    def test_default_control_seeds_remove_only_the_requested_sop_references(self):
        removed = ('SOP100-', 'SOP098-', 'SOP096-', 'SOP097-', 'SOP099-')
        fields = default_fields()
        for kind, rows in fields['steps'].items():
            for row in rows:
                with self.subTest(kind=kind, step=row['job_step']):
                    self.assertFalse(any(value in row['controls'] for value in removed))
            cutting = next(row for row in rows if row['job_step'] == 'Cutting sheets and angles')
            fixing = next(row for row in rows if row['job_step'] == 'Fixing sheets and angles')
            self.assertIn('Cut in an appropriate ventilated area', cutting['controls'])
            self.assertIn('Follow correct operating procedures', fixing['controls'])
        template = json.loads((Path(__file__).resolve().parents[1] / 'data/swms-template.json').read_text())
        self.assertFalse(any(value in json.dumps(template) for value in removed))

    def test_legacy_people_defaults_remain_stored_but_new_statements_are_blank(self):
        original = self.payload()
        self.service.save(self.workspace, original)
        snapshot = self.service.capture(self.workspace)
        people = [{'name': 'Reviewer <literal>', 'position': 'Supervisor',
                   'signature': {'version': 1, 'ratio': 3, 'strokes': [[[0, .5], [1, .8]]]}}]
        saved = self.service.save_people_defaults(self.workspace, 'reviewers', people, 1)
        self.assertEqual(saved['version'], 2)
        self.assertEqual(self.service.save_people_defaults(self.workspace, 'reviewers', people, 1), saved)
        other = self.projects.add()
        restarted = SwmsDocuments(self.projects)
        adapter = SwmsHTTP(restarted, company=DEFAULTS)
        handler = Handler({'workspace_id': other, 'details': {'project_no': 'NEW-PROJECT'}})
        handler.path = '/api/swms/defaults'
        adapter.dispatch(handler, handler.path)
        self.assertEqual(handler.result[0], 200)
        self.assertEqual(handler.result[1]['fields']['reviewers'], [])
        self.assertEqual(handler.result[1]['fields']['consultation'], [])
        self.assertEqual(handler.result[1]['fields']['work_types'], [])
        self.assertEqual(handler.result[1]['fields']['details']['job_reference'], 'NEW-PROJECT')
        self.assertEqual(restarted.capture(self.workspace), snapshot)
        restored = self.projects.add(snapshot['project_id'])
        restarted.restore(restored, snapshot)
        self.assertEqual(restarted.people_defaults()['reviewers'], saved)
        cleared = restarted.save_people_defaults(other, 'reviewers', [], 2)
        self.assertEqual(cleared, {'version': 3, 'rows': []})
        self.assertEqual(SwmsDocuments(self.projects).people_defaults()['reviewers'], cleared)
        self.assertEqual(restarted.people_defaults()['consultation']['version'], 1)

    def test_people_defaults_validate_capability_versions_signatures_and_payload_bounds(self):
        people = [{'name': 'A', 'position': 'B', 'signature': None}]
        self.service.save_people_defaults(self.workspace, 'reviewers', people, 1)
        with self.assertRaises(SwmsConflict):
            self.service.save_people_defaults(self.workspace, 'reviewers', [], 1)
        with self.assertRaises(ValidationError):
            self.service.save_people_defaults(str(uuid.uuid4()), 'consultation', people, 1)
        for key, rows, version in [('signoffs', people, 1), ('reviewers', people, True),
                                   ('reviewers', [{'name': 'A', 'position': 'B', 'signature': None, 'extra': ''}], 2),
                                   ('reviewers', people * 101, 2),
                                   ('reviewers', [{'name': 'A', 'position': 'B', 'signature': {'version': 1, 'ratio': 3, 'strokes': [[[2, 0]]]}}], 2)]:
            with self.assertRaises(ValidationError):
                self.service.save_people_defaults(self.workspace, key, rows, version)
        huge = [{'name': 'A', 'position': 'B', 'signature': {'version': 1, 'ratio': 3, 'strokes': [[[.123456, .654321]] * 4000]}}] * 100
        with self.assertRaisesRegex(ValidationError, '1 MiB'):
            self.service.save_people_defaults(self.workspace, 'reviewers', huge, 2)
        adapter = SwmsHTTP(self.service)
        handler = Handler({'workspace_id': self.workspace, 'section': 'consultation', 'rows': [], 'expected_version': 1})
        handler.path = '/api/swms/people-defaults'; handler.headers['Sec-Fetch-Site'] = 'cross-site'
        adapter.dispatch(handler, handler.path)
        self.assertEqual(handler.result[0], 400)

    def test_high_risk_template_tables_and_legacy_snapshot_roundtrip(self):
        fields = default_fields()
        tables = fields['high_risk_steps']
        falls = 'Risk of falls from greater than 2 metres'
        silica = next(key for key in tables if 'crystalline silica' in key)
        electrical = 'Work on or near energised electrical installations or services'
        self.assertEqual(len(tables), 19)
        self.assertEqual(len(tables[falls]), 4)
        self.assertEqual(len(tables[silica]), 8)
        self.assertEqual(tables[falls][0]['job_step'], 'Access workface from mobile scaffold or platform ladder')
        self.assertIn('annual fit test training for respirators', tables[silica][1]['controls'])
        self.assertTrue(all(not text for text in tables[electrical][0].values()))
        self.assertEqual(tables['Work in an area with movement of powered mobile plant'], [])
        tables[electrical][0]['controls'] = 'Site-specific electrical isolation review'
        fields['high_risk_work'] = electrical
        payload = {**self.payload(), 'fields': fields}
        saved = self.service.save(self.workspace, payload)
        snapshot = self.service.capture(self.workspace)
        other = self.projects.add(snapshot['project_id'])
        self.service.restore(other, snapshot)
        self.assertEqual(self.service.capture(other), snapshot)
        self.assertEqual(saved['fields']['high_risk_steps'], tables)
        # Older drafts keep their original shape, including retired fields, so
        # capture equality and existing immutable receipt fingerprints survive.
        legacy = self.payload()
        legacy['fields'].pop('high_risk_steps')
        legacy['fields']['template_id'] = 'legacy-template'
        legacy['fields']['signoffs'] = [{'name': 'Legacy name', 'company': '', 'signature': None,
                                        'date': '', 'time': '', 'latitude': '', 'longitude': ''}]
        self.assertEqual(validate_fields(legacy['fields']), legacy['fields'])
        self.service.save(self.workspace, legacy)
        current = self.service.capture(self.workspace)
        self.assertEqual(self.service.capture(self.workspace, current), current)
        self.assertNotIn('high_risk_steps', next(row for row in current['documents'] if row['id'] == legacy['id'])['fields'])

    def test_high_risk_source_is_in_the_offline_package(self):
        root = Path(__file__).resolve().parents[1]
        tree = ast.parse((root / 'scripts/build_windows.py').read_text(encoding='utf-8'))
        assignment = next(node for node in tree.body if isinstance(node, ast.Assign)
                          and any(isinstance(target, ast.Name) and target.id == 'DATA_FILES' for target in node.targets))
        self.assertIn('swms-high-risk.json', ast.literal_eval(assignment.value))
        source = json.loads((root / 'data/swms-high-risk.json').read_text(encoding='utf-8'))['source']
        self.assertEqual(source['template_version'], '96')
        self.assertTrue(source['url'].endswith('/663dbe003928e300193cc4f5'))

    def test_portable_snapshot_and_exact_capture(self):
        self.service.save(self.workspace, self.payload())
        snapshot = self.service.capture(self.workspace)
        self.assertEqual(snapshot, validate_swms_snapshot(json.loads(json.dumps(snapshot))))
        other = self.projects.add(snapshot['project_id'])
        self.service.restore(other, snapshot)
        self.assertEqual(self.service.capture(other), snapshot)
        forged = self.projects.add()
        with self.assertRaises(SwmsConflict):
            self.service.restore(forged, snapshot)
        with self.assertRaises(SwmsConflict):
            self.service.capture(self.workspace, {**snapshot, 'documents': []})
        with self.assertRaises(ValidationError):
            self.service.view(str(uuid.uuid4()))

    def test_immutable_issue_replay_and_cross_project_denied(self):
        saved = self.service.save(self.workspace, self.ready_payload())
        request = str(uuid.uuid4())
        issued = self.service.issue(self.workspace, saved['id'], 1, request)
        repeated = self.service.issue(self.workspace, saved['id'], 1, request)
        self.assertEqual(repeated['filename'], f"{saved['reference']}-1.pdf")
        self.assertEqual(issued['pdf'], repeated['pdf'])
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(self.service.read_pdf(self.workspace, issued['id'])[1], issued['pdf'])
        with self.assertRaises(SwmsConflict):
            self.service.issue(self.workspace, saved['id'], 1, request, {**DEFAULTS, 'name': 'Changed company'})
        with self.assertRaises(ValidationError):
            self.service.read_pdf(self.projects.add(), issued['id'])

    def test_issue_filename_counts_legacy_exports_and_skips_draft_edits(self):
        saved = self.service.save(self.workspace, self.ready_payload())
        old = self.service.issue(self.workspace, saved['id'], saved['version'], str(uuid.uuid4()))
        legacy_name = f"SAFE-WORK-METHOD-STATEMENT-{saved['reference']}-R6.pdf"
        with self.service._connect() as db:
            db.execute('UPDATE swms_issued SET filename=? WHERE id=?', (legacy_name, old['id']))
        other = self.service.save(self.workspace, self.ready_payload())
        self.service.issue(self.workspace, other['id'], other['version'], str(uuid.uuid4()))
        saved = self.service.save(self.workspace, {'id': saved['id'], 'version': 2, 'fields': saved['fields']})
        result = self.service.issue(self.workspace, saved['id'], saved['version'], str(uuid.uuid4()))
        self.assertEqual(result['filename'], f"{saved['reference']}-2.pdf")
        self.assertEqual(self.service.read_pdf(self.workspace, old['id']), (legacy_name, old['pdf']))

    def test_bounded_schema_rejects_executable_or_malformed_data(self):
        for mutate in [lambda f: f.update(script='<script>'),
                       lambda f: f.update(work_types=['Unknown work']),
                       lambda f: f.update(work_types=['Passive Firestopping'] * 2),
                       lambda f: f['steps']['Passive Firestopping'][0].update(initial_risk='4'),
                       lambda f: f['high_risk_steps'].update({'unknown': []}),
                       lambda f: f['high_risk_steps']['Risk of falls from greater than 2 metres'][0].update(initial_risk='4'),
                       lambda f: f['high_risk_steps'].update({'Risk of falls from greater than 2 metres': []}),
                       lambda f: f.update(manager_signature={'version': 1, 'ratio': 1, 'strokes': [[[float('nan'), 0]]]}),
                       lambda f: f.update(manager_signature={'version': 1, 'ratio': 1, 'strokes': [[[0, 0]] * 4001]}),
                       lambda f: f.update(attachments=[{'name': '../bad.pdf', 'media_type': 'application/pdf', 'data': 'data:application/pdf;base64,AA=='}]),
                       lambda f: f.update(attachments=[{'name': 'bad.svg', 'media_type': 'image/svg+xml', 'data': '<svg/>'}])]:
            fields = default_fields()
            mutate(fields)
            with self.subTest(mutate=mutate), self.assertRaises(ValidationError):
                validate_fields(fields)

    def test_damaged_image_returns_validation_error(self):
        fields = default_fields()
        fields['attachments'] = [{'name': 'bad.png', 'media_type': 'image/png', 'data': 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9sAAAAASUVORK5CYII='}]
        with self.assertRaisesRegex(ValidationError, 'damaged'):
            validate_fields(fields)

    def test_http_workspace_guard_cross_site_and_stale_version(self):
        saved = self.service.save(self.workspace, self.payload())
        body = dict(workspace_id=self.workspace, id=saved['id'], version=1, request_id=str(uuid.uuid4()))
        adapter = SwmsHTTP(self.service)
        wrong = Handler(body); wrong.headers['X-Estimator-Documentation-Workspace'] = str(uuid.uuid4())
        adapter.dispatch(wrong, '/api/swms/issue')
        self.assertEqual(wrong.result[0], 409)
        cross = Handler(body); cross.headers['Sec-Fetch-Site'] = 'cross-site'
        adapter.dispatch(cross, '/api/swms/issue')
        self.assertEqual(cross.result[0], 400)
        stale = Handler({**body, 'version': 0})
        adapter.dispatch(stale, '/api/swms/issue')
        self.assertEqual(stale.result[0], 409)
        self.assertFalse(self.calls)

    def test_http_capture_rejects_cross_project_before_issue_and_catches_race(self):
        saved = self.service.save(self.workspace, self.payload())
        body = dict(workspace_id=self.workspace, id=saved['id'], version=1, request_id=str(uuid.uuid4()), download={'project_token': 'foreign'})
        def reject(options, workspace):
            raise ValidationError('This token belongs to a different project.')
        adapter = SwmsHTTP(self.service)
        handler = Handler(body, reject); adapter.dispatch(handler, '/api/swms/issue')
        self.assertEqual(handler.result[0], 400); self.assertFalse(self.calls)
        def race(options, workspace):
            self.service.save(workspace, {key: saved[key] for key in ['id', 'version', 'fields']})
            return 'captured destination'
        handler = Handler(body, race); adapter.dispatch(handler, '/api/swms/issue')
        self.assertEqual(handler.result[0], 409); self.assertFalse(self.calls)

    def test_http_unknown_query_and_frozen_pdf(self):
        saved = self.service.save(self.workspace, self.ready_payload())
        adapter = SwmsHTTP(self.service)
        duplicate = Handler({}); duplicate.command = 'GET'; duplicate.path = '/api/swms/state?workspace=a&workspace=b'
        adapter.dispatch(duplicate, '/api/swms/state'); self.assertEqual(duplicate.result[0], 400)
        handler = Handler(dict(workspace_id=self.workspace, id=saved['id'], version=1, request_id=str(uuid.uuid4())))
        adapter.dispatch(handler, '/api/swms/issue')
        self.assertEqual(handler.result[0], 200); self.assertTrue(handler.result[1]['frozen_pdf'])

    def test_project_roundtrip_cross_project_and_old_client_omission(self):
        self.service.save(self.workspace, self.payload())
        swms = self.service.capture(self.workspace)
        project = swms['project_id']
        manifest = dict(version=1, project_id=project, archive_sha256='a' * 64, archive_size=1, document_count=0, revision_count=0, companion_folder=f'.ceasefire-evidence/{project}/certifications')
        store = Store(self.root / 'project.sqlite3')
        request = {'estimate': {'project_no': 'CF-SWMS'}, 'certifications': manifest, 'swms': swms}
        payload = export_project(store, request)
        loaded = load_project_bytes(store, payload)
        self.assertEqual(loaded['swms'], swms)
        legacy_file = json.loads(payload)
        legacy_file['swms']['documents'][0]['status'] = 'Approved'
        legacy_loaded = load_project_bytes(store, json.dumps(legacy_file).encode())
        self.assertEqual(legacy_loaded['swms'], swms)
        self.assertEqual(json.loads(export_project(store, {**request, 'swms': legacy_file['swms']}))['swms'], swms)
        forged = deepcopy(request); forged['swms']['project_id'] = str(uuid.uuid4())
        with self.assertRaises(ValidationError):
            export_project(store, forged)
        path = self.root / 'test.cf.json'; path.write_bytes(payload)
        library = ProjectLibrary(store); self.addCleanup(library.close)
        with self.assertRaisesRegex(ValidationError, 'SWMS'):
            library._preserve_overwrite(path.read_bytes(), {'estimate': request['estimate'], 'certifications': manifest})
        library.swms = self.service
        library.certifications = type('Capture', (), {'capture': lambda self, value: manifest})()
        snapshot = library._capture_workspace({**request, 'certifications': {'workspace_id': self.workspace}})
        self.assertEqual(snapshot['swms'], swms)
        changed = deepcopy(request); changed['swms']['documents'] = []
        with self.assertRaises(SwmsConflict):
            library._capture_workspace({**changed, 'certifications': {'workspace_id': self.workspace}})


class SwmsPdfTests(unittest.TestCase):
    def test_contact_signature_and_details_render_together_in_the_first_table(self):
        fields = default_fields()
        fields['details'].update(contact_person='Contact signer', position='Site supervisor', phone='0400 123 456')
        fields['contact_signature'] = {'version': 1, 'ratio': 3, 'strokes': [[[.1, .4], [.5, .2], [.8, .7]]]}
        reader = PdfReader(BytesIO(render_swms_pdf({'version': 1, 'fields': fields}, company=DEFAULTS)))
        first = reader.pages[0]
        text = first.extract_text()
        for value in ('Contact Person', 'Contact signer', 'Site supervisor', '0400 123 456'):
            self.assertIn(value, text)
        operations = first.get_contents().operations
        paths = [(tuple(float(value) for value in operands), operator) for operands, operator in operations
                 if operator in (b'm', b'l')]
        expected = [((6.8389, 14.2796), b'm'), ((34.1945, 18.8389), b'l'), ((54.7112, 7.4407), b'l')]
        self.assertTrue(any(all(operator == target_operator and len(values) == len(target)
                               and all(abs(value - expected_value) < .001 for value, expected_value in zip(values, target))
                               for (values, operator), (target, target_operator) in zip(paths[index:index + 3], expected))
                            for index in range(len(paths) - 2)),
                        'The saved bounded Contact Person signature must produce real vector ink in the PDF.')
        positions = []
        first.extract_text(visitor_text=lambda value, cm, tm, font, size:
                           positions.append(cm[5] + tm[5]) if 'Contact signer' in value else None)
        self.assertEqual(len(positions), 1)
        self.assertTrue(49 < positions[0] < 520, 'The contact stays within the first page content frame.')

    def test_template_page_geometry_repeated_headers_numbering_and_actual_content(self):
        fields = default_fields({'project_no': 'CF-PDF', 'site_address': '<script>literal</script>'})
        fields['work_types'] = ['Passive Firestopping']
        pdf = render_swms_pdf({'version': 3, 'fields': fields}, company=DEFAULTS)
        reader = PdfReader(BytesIO(pdf))
        self.assertGreater(len(reader.pages), 6)
        self.assertIn('Job Reference', reader.pages[0].extract_text())
        self.assertNotIn('Prepared by:', reader.pages[0].extract_text())
        for index, page in enumerate(reader.pages, 1):
            self.assertGreater(float(page.mediabox.width), float(page.mediabox.height))
            text = page.extract_text()
            fonts = []
            page.extract_text(visitor_text=lambda value, cm, tm, font, size:
                              fonts.append(str((font or {}).get('/BaseFont', ''))) if value.strip() else None)
            self.assertTrue(fonts)
            self.assertTrue(all('Montserrat' in font for font in fonts), (index, fonts))
            self.assertIn(f'Page {index} of {len(reader.pages)}', text)
            self.assertNotIn('Printed version is uncontrolled', text)
            self.assertNotIn('Filepath:', text)
            self.assertNotIn('Form Version:', text)
            self.assertIn(DEFAULTS['name'], text)
            self.assertIn(DEFAULTS['abn'], text)
            positions = []
            page.extract_text(visitor_text=lambda text, cm, tm, font, size: positions.append((text, cm[4] + tm[4])) if text.startswith('Page ') else None)
            self.assertEqual(len(positions), 1)
            self.assertAlmostEqual(positions[0][1], 39, places=1)
        step_start = next(index for index, page in enumerate(reader.pages) if 'Access Site' in page.extract_text())
        step_end = next(index for index, page in enumerate(reader.pages) if 'Site emergency' in page.extract_text())
        self.assertGreater(step_end, step_start, 'The chosen work type genuinely spans multiple pages.')
        for page in reader.pages[step_start:step_end + 1]:
            self.assertIn('Job Steps', page.extract_text())
            self.assertIn('Responsible Person', page.extract_text())
        text = '\n'.join(page.extract_text() for page in reader.pages)
        self.assertIn('<script>literal</script>', text)
        self.assertIn('Site emergency', text)
        self.assertIn('EMERGENCY RESPONSE PLAN', text)
        self.assertNotIn('See the emergency response details below.', text)
        self.assertNotIn('Slayde', text)
        self.assertNotIn('Template ID', text)
        self.assertNotIn('Template Version', text)
        self.assertNotIn('Employees Sign-Off', text)
        self.assertNotIn('Form Version: 3', text)

    def test_equipment_maintenance_and_matrix_high_risk_follow_without_empty_pages(self):
        reader = PdfReader(BytesIO(render_swms_pdf({'version': 1, 'fields': default_fields()}, company=DEFAULTS)))
        labels = ('Equipment/Plant/Materials Used', 'Maintenance Checks Required',
                  'Risk Matrix', 'May occur only in exceptional circumstances', 'High Risk Work involves')
        positions = {}
        for index, page in enumerate(reader.pages):
            def visit(text, cm, tm, font, size):
                for label in labels:
                    if label in text:
                        positions.setdefault(label, []).append((index, cm[5] + tm[5], size))
            page.extract_text(visitor_text=visit)
        self.assertEqual(set(positions), set(labels))
        self.assertTrue(all(len(values) == 1 for values in positions.values()), positions)
        equipment, maintenance, matrix, legend, high_risk = (positions[label][0] for label in labels)
        self.assertEqual(equipment[0], maintenance[0], 'Normal maintenance belongs below the equipment on the same page.')
        self.assertTrue(0 < equipment[1] - maintenance[1] < 100)
        self.assertEqual(matrix[0], legend[0])
        self.assertEqual(legend[0], high_risk[0], 'High-risk work belongs directly after the full matrix and legend.')
        self.assertTrue(0 < legend[1] - high_risk[1] < 40)
        for _, y, size in (values[0] for values in positions.values()):
            self.assertGreater(y, 49, 'Section content must stay above the footer.')
            self.assertLessEqual(y + size, 520, 'Section content must stay below the company header.')

    def test_long_equipment_maintenance_and_high_risk_content_paginate_without_clipping(self):
        fields = default_fields()
        content = {key: [f'{prefix}-{index:03d} retained editable content.' for index in range(count)]
                   for key, prefix, count in [('equipment', 'EQUIPMENT', 65), ('maintenance', 'MAINTENANCE', 70),
                                               ('high_risk_work', 'HIGH-RISK', 75)]}
        for key, lines in content.items():
            fields[key] = '\n'.join(lines)
        reader = PdfReader(BytesIO(render_swms_pdf({'version': 1, 'fields': fields}, company=DEFAULTS)))
        self.assertGreater(len(reader.pages), 10)
        text = '\n'.join(page.extract_text() for page in reader.pages)
        for lines in content.values():
            for line in lines:
                self.assertEqual(text.count(line), 1, line)
        # All three fields genuinely overflow a frame. Their final text must
        # survive on continuation pages, including the short final row tail.
        for lines in content.values():
            first = next(index for index, page in enumerate(reader.pages) if lines[0] in page.extract_text())
            last = next(index for index, page in enumerate(reader.pages) if lines[-1] in page.extract_text())
            self.assertGreater(last, first)

    def test_only_selected_high_risk_tables_export_with_saved_edits(self):
        fields = default_fields()
        falls = 'Risk of falls from greater than 2 metres'
        electrical = 'Work on or near energised electrical installations or services'
        fields['high_risk_work'] = falls + '\n' + electrical
        fields['high_risk_steps'][electrical][0]['job_step'] = 'Electrical Review'
        fields['high_risk_steps'][electrical][0]['controls'] = '<b>Literal review notes</b>'
        reader = PdfReader(BytesIO(render_swms_pdf({'version': 1, 'fields': fields}, company=DEFAULTS)))
        text = ' '.join(' '.join(page.extract_text() for page in reader.pages).split())
        self.assertIn('Access workface from mobile scaffold', text)
        self.assertIn('Electrical Review', text)
        self.assertIn('<b>Literal review notes</b>', text)
        self.assertNotIn('PPE Removal & Decontamination', text)
        self.assertIn(f'Page {len(reader.pages)} of {len(reader.pages)}', reader.pages[-1].extract_text())
        # Existing documents without the optional table map still export the
        # same authoritative defaults for a high-risk choice already selected.
        fields.pop('high_risk_steps')
        reader = PdfReader(BytesIO(render_swms_pdf({'version': 1, 'fields': fields}, company=DEFAULTS)))
        self.assertIn('Access workface from mobile scaffold', ' '.join(' '.join(page.extract_text() for page in reader.pages).split()))

    def test_all_work_types_long_rows_signature_and_appendix_preserved(self):
        fields = default_fields()
        fields['work_types'] = list(fields['steps'])
        fields['steps']['Passive Firestopping'][0]['controls'] = ('Long control remains legible and complete.\n' * 80) + 'LAST-CONTROL'
        fields['manager_signature'] = {'version': 1, 'ratio': 3, 'strokes': [[[0, .8], [.5, .1], [1, .6]]]}
        fields['signoffs'] = [{'name': 'TEST PERSON', 'company': 'TEST COMPANY', 'signature': fields['manager_signature'], 'date': '2026-11-06', 'time': '09:30', 'latitude': '-33.86', 'longitude': '151.2'}]
        attachment = BytesIO(); c = canvas.Canvas(attachment, pagesize=(300, 400)); c.drawString(30, 300, 'ATTACHMENT-END'); c.save()
        fields['attachments'] = [{'name': 'Appendix.pdf', 'media_type': 'application/pdf', 'data': 'data:application/pdf;base64,' + base64.b64encode(attachment.getvalue()).decode()}]
        fields['emergency_notify'] = ('Long emergency notification. ' * 150) + 'LAST-NOTIFICATION'
        reader = PdfReader(BytesIO(render_swms_pdf({'version': 2, 'fields': fields}, company=DEFAULTS)))
        text = '\n'.join(page.extract_text() for page in reader.pages)
        for value in [*fields['work_types'], 'LAST-CONTROL', 'LAST-NOTIFICATION', 'ATTACHMENT-END']:
            self.assertIn(value, text)
        self.assertNotIn('TEST PERSON', text)
        attachment_spans = []
        reader.pages[-1].extract_text(visitor_text=lambda value, cm, tm, font, size:
                                     attachment_spans.append((value, str((font or {}).get('/BaseFont', '')))) if value.strip() else None)
        self.assertTrue(any('ATTACHMENT-END' in value and font == '/Helvetica' for value, font in attachment_spans),
                        'Uploaded source-page text keeps its original font')
        self.assertTrue(any('Appendix.pdf' in value and 'Montserrat-Bold' in font for value, font in attachment_spans),
                        'Application-added attachment headings use Montserrat')
        self.assertIn(f'Page {len(reader.pages)} of {len(reader.pages)}', reader.pages[-1].extract_text())


if __name__ == '__main__':
    unittest.main()
