"""Final authored bytes, immutable retries and current-project HTTP isolation."""
from test_pdf_download_covers import signed_options
from io import BytesIO
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import base64
import json
from pathlib import Path
import unittest
import threading
import uuid
from unittest.mock import patch

from openpyxl import load_workbook
from pypdf import PdfReader

from estimator.company_settings import DEFAULTS
from estimator.documentation_catalog import document_catalog, export_identity
from estimator.native_dialogs import SaveSelection
import test_certification_http as helpers
from test_certification_http import cover, pdf, texts
from estimator.pricing_workbook import COMBINED_SHEET


class DocumentationHTTPTests(unittest.TestCase):
    def setUp(self):
        helpers.CertificationHTTPTests.setUp(self)
        project_path = Path(self.temp.name) / 'Saved project.cf.json'
        self.chooser.selection = SaveSelection(str(project_path), None)
        saved = self.json('POST', '/api/project/save-as', {'estimate': helpers.project_estimate(title='Saved project')})
        self.assertFalse(saved.get('cancelled'), saved)
        self.download = {'project_token': saved['file']['save_token']}
    tearDown = helpers.CertificationHTTPTests.tearDown
    request = helpers.CertificationHTTPTests.request
    json = helpers.CertificationHTTPTests.json
    legacy_certificate = helpers.CertificationHTTPTests.legacy_certificate
    created_workspace = helpers.CertificationHTTPTests.created_workspace

    def workspace(self):
        return self.created_workspace()['workspace_id']

    def headers(self, workspace, operation=None):
        return {'X-Estimator-Documentation-Workspace':workspace,
                'X-Estimator-Documentation-Request':operation or str(uuid.uuid4())}

    def retained(self, workspace):
        return self.json('GET','/api/documentation?workspace='+workspace)

    def test_statements_query_export_and_retained_pdf_share_the_selected_companies(self):
        from test_statements import invoice, register
        body = {'statement_type':'activity','start_date':'2026-11-01','end_date':'2026-11-30'}
        workspace = self.workspace()
        with patch('estimator.project_library.ProjectLibrary.commercial_register', return_value=register([invoice()])):
            response = self.json('POST','/api/documentation/statements/query',body)
            account = next(row for row in response['companies'] if row['company'] == 'Builder')
            self.assertEqual((account['balance'],account['overdue']),('110.00','0.00'))
            route = '/api/documentation/statements.pdf'
            self.json('POST',route,dict(body,company_ids=['unknown']),expected=400)
            self.json('POST',route,dict(body,company_ids=[account['id']]*2),expected=400)
            status, _, pdf_bytes = self.request('POST',route,dict(body,company_ids=[account['id']]),self.headers(workspace))
        self.assertEqual(status,200,pdf_bytes[:200])
        text = ' '.join(texts(pdf_bytes))
        for word in ('Builder','INV-1','110.00'):
            self.assertIn(word,text)
        item, = self.retained(workspace)['items']
        self.assertEqual(item['kind'],'statements.pdf')
        self.assertEqual(self.request('GET',item['url'])[2],pdf_bytes)

    def test_new_history_requires_a_native_saved_project_without_blocking_initial_capture(self):
        workspace = self.json('POST', '/api/certifications/workspaces', {}, expected=201)['workspace_id']
        self.assertEqual(self.retained(workspace)['items'], [])
        operation = str(uuid.uuid4())
        body = {'inputs': {}}
        with patch('estimator.report.render_quote_pdf') as render:
            status, _, payload = self.request('POST', '/api/quote-report', body, self.headers(workspace, operation))
            self.assertEqual(status, 400, payload)
            self.assertIn('Create or load a project', json.loads(payload)['error'])
            render.assert_not_called()
        self.assertEqual(self.retained(workspace)['workspace_revision'], 0)
        self.chooser.selection = SaveSelection(str(Path(self.temp.name) / 'Created project.cf.json'), None)
        self.json('POST', '/api/project/save-as', {'estimate': helpers.project_estimate(title='Created project'),
            'certifications': {'workspace_id': workspace, 'draft': None}})
        with patch('estimator.report.render_quote_pdf', return_value=pdf('SAVED PROJECT')):
            status, _, content = self.request('POST', '/api/quote-report', body, self.headers(workspace, operation))
            self.assertEqual(status, 200, content)
        self.assertEqual(self.retained(workspace)['workspace_revision'], 1)

    def test_statement_print_without_project_replays_frozen_pdf_and_shared_history(self):
        from test_statements import invoice, register
        route = '/api/documentation/statements.pdf'
        period = {'statement_type':'activity', 'start_date':'2026-11-01', 'end_date':'2026-11-30'}
        workspace = self.workspace()
        downloads = Path(self.temp.name) / 'standard-downloads'
        with patch('estimator.project_library.ProjectLibrary.commercial_register', return_value=register([invoice()])), \
             patch('estimator.download_files.standard_downloads_directory', return_value=downloads):
            company = self.json('POST','/api/documentation/statements/query',period)['companies'][0]['id']
            body = {**period, 'company_ids':[company], 'request_id': str(uuid.uuid4()),
                    'download': {'project_token':None}}
            saved = self.json('POST',route,body)
            self.assertEqual(saved['destination'],'downloads')
            first = Path(saved['path']).read_bytes()
            replay = self.json('POST',route,body)
            self.assertEqual(Path(replay['path']).read_bytes(),first)
            self.json('POST',route,dict(body,end_date='2026-12-31'),expected=409)
        item, = self.json('GET','/api/documentation/statements/revisions')['items']
        status, headers, payload = self.request('GET',item['url'])
        self.assertEqual((status,payload),(200,first))
        self.assertTrue(headers['Content-Disposition'].startswith('inline;'))
        self.assertEqual(self.retained(workspace)['items'],[])

    def test_catalog_and_explicit_scope_exclude_unrelated_global_certificates(self):
        self.legacy_certificate(self.fields)
        current = self.workspace()
        self.assertEqual(self.retained(current)['items'],[])
        catalog = self.json('GET','/api/documentation/catalog')['documents']
        self.assertEqual(catalog,document_catalog('full'))
        self.assertEqual(len({row['id'] for row in catalog}),len(catalog))
        for asset, media in [('/documentation.js','text/javascript'),('/documentation.css','text/css')]:
            status, headers, content = self.request('GET',asset)
            self.assertEqual(status,200,content)
            self.assertTrue(headers['Content-Type'].startswith(media),headers)
        self.json('GET','/api/documentation',expected=400)
        self.json('GET','/api/documentation?workspace='+current+'&workspace='+current,expected=400)
        self.assertIn(self.request('GET','/api/documentation?workspace='+str(uuid.uuid4()))[0],{400,404})

    def test_actual_xlsx_exports_append_only_in_the_captured_project_and_read_without_new_revision(self):
        a,b=self.workspace(),self.workspace()
        destination=Path(self.temp.name)/'Downloads'
        with patch('estimator.download_files.standard_downloads_directory',return_value=destination):
            status,_,payload=self.request('POST','/api/pricing/export',{'download':self.download},self.headers(a))
            self.assertEqual(status,200,payload)
            receipt=json.loads(payload)
            self.assertTrue(receipt['saved'])
            item=receipt['documentation']['item']
            self.assertEqual(item['revision'],1)
            saved=Path(receipt['path']).read_bytes()
            workbook=load_workbook(BytesIO(saved),read_only=True)
            self.assertIn('Manufacturer',list(next(workbook[COMBINED_SHEET].values)))
            workbook.close()
            self.assertEqual(self.request('GET',item['url'])[2],saved)
            copied = self.json('POST', item['url'], {'download': self.download})
            self.assertEqual(copied['destination'], 'project')
            self.assertEqual(Path(copied['path']).parent, Path(self.temp.name))
            self.assertEqual(Path(copied['path']).read_bytes(), saved)
            self.assertEqual(self.retained(a)['workspace_revision'], 1)
            self.assertNotIn('documentation', copied, 'Copying a frozen revision cannot append another revision.')
            for body in ([], {'download': {'project_token': None}}, {'download': self.download, 'other': True}):
                self.assertEqual(self.request('POST', item['url'], body)[0], 400)
            self.assertEqual(self.request('GET',item['url'].replace(a,b))[0],404)
            self.assertEqual(self.retained(b)['items'],[])
            self.assertEqual(self.retained(a)['workspace_revision'],1)
            status,_,payload=self.request('POST','/api/pricing/export',{'download':self.download},self.headers(a))
            self.assertEqual(status,200,payload)
            self.assertEqual(json.loads(payload)['documentation']['item']['revision'],2)
            self.assertEqual(self.request('GET',item['url'])[2],saved)
            self.assertEqual(self.retained(a)['workspace_revision'],2)

    def test_final_covers_are_frozen_and_exact_replay_bypasses_renderer_and_later_settings(self):
        workspace=self.workspace();operation=str(uuid.uuid4())
        self.json('POST','/api/company-settings',{**DEFAULTS,'cover_pdf':cover('ORIGINAL MAIN'),'cover_pdf_name':'Main.pdf'})
        self.json('POST','/api/pdf-covers/estimate',{'cover_pdf':cover('ORIGINAL SPECIFIC'),'cover_pdf_name':'Specific.pdf','expected_version':1})
        body={'inputs':{}}
        with patch('estimator.report.render_quote_pdf',return_value=pdf('ORIGINAL BODY')):
            status,headers,payload=self.request('POST','/api/quote-report',body,self.headers(workspace,operation))
        self.assertEqual(status,200,payload)
        self.assertIn('BREAKDOWN-R1.pdf',headers['Content-Disposition'])
        self.assertEqual([value.strip() for value in texts(payload)],['ORIGINAL MAIN','ORIGINAL SPECIFIC','ORIGINAL BODY'])
        first=self.retained(workspace)['items'][0]
        self.json('POST','/api/company-settings',{**DEFAULTS,'cover_pdf':cover('CHANGED MAIN'),'cover_pdf_name':'New.pdf'})
        with patch('estimator.report.render_quote_pdf',side_effect=AssertionError('An exact replay must not render again.')), \
                patch('estimator.certification_projects.CertificationProjects.require_created_project',
                      side_effect=AssertionError('A retained receipt must be recoverable without a new creation.')):
            status,replay_headers,replayed=self.request('POST','/api/quote-report',body,self.headers(workspace,operation))
        self.assertEqual(status,200,replayed)
        self.assertEqual(replay_headers['Content-Disposition'],headers['Content-Disposition'])
        self.assertEqual(replayed,payload)
        self.assertEqual(self.retained(workspace)['workspace_revision'],1)
        self.assertEqual(self.request('GET',first['url'])[2],payload)
        self.assertEqual(self.request('POST','/api/quote-report',{'inputs':{'B8':2}},self.headers(workspace,operation))[0],409)

    def test_themed_generations_keep_exact_history_and_do_not_share_colours(self):
        workspace = self.workspace()
        uploaded_cover = cover('Uploaded cover artwork')
        source_page = PdfReader(BytesIO(base64.b64decode(uploaded_cover.split(',', 1)[1]))).pages[0]
        self.json('POST', '/api/company-settings', {**DEFAULTS, 'cover_pdf': uploaded_cover,
                                                   'cover_pdf_name': 'Source.pdf'})
        operations = [self.headers(workspace) | {'X-Estimator-Document-Theme': theme}
                      for theme in ('ocean', 'forest')]
        route, body = '/api/quote-report', {'inputs': {}}
        with ThreadPoolExecutor(max_workers=2) as pool:
            replies = list(pool.map(lambda headers: self.request('POST', route, body, headers), operations))
        for headers, (status, _, payload), hex_colour in zip(operations, replies, ('155e75', '166534')):
            self.assertEqual(status, 200, payload[:150])
            pages = PdfReader(BytesIO(payload)).pages
            self.assertEqual(pages[0].get_contents().get_data(), source_page.get_contents().get_data())
            colours = {tuple(round(float(channel) * 255) for channel in values)
                       for page in pages[1:]
                       for values, operator in page.get_contents().operations if operator in (b'rg', b'RG')}
            self.assertIn(tuple(bytes.fromhex(hex_colour)), colours)
            self.assertNotIn((189, 0, 24), colours)
            self.assertEqual(self.request('POST', route, body, headers)[2], payload)
            other_theme = headers | {'X-Estimator-Document-Theme': 'midnight'}
            self.assertEqual(self.request('POST', route, body, other_theme)[0], 409)
        items = self.retained(workspace)['items']
        self.assertEqual(len(items), 2)
        self.assertEqual({self.request('GET', item['url'])[2] for item in items},
                         {reply[2] for reply in replies})
        headers = self.headers(workspace) | {'X-Estimator-Document-Theme': 'slate'}
        status, _, workbook_bytes = self.request('POST', '/api/pricing/export', {}, headers)
        self.assertEqual(status, 200, workbook_bytes[:150])
        workbook = load_workbook(BytesIO(workbook_bytes), read_only=True)
        try:
            self.assertEqual(workbook[COMBINED_SHEET]['A1'].fill.fgColor.rgb[-6:], '334155')
        finally:
            workbook.close()
        self.assertEqual(self.request('POST', route, body, {'X-Estimator-Document-Theme': 'unknown'})[0], 400)

    def test_certificate_revisions_are_derived_from_the_same_project_scope(self):
        a,b=self.created_workspace()['workspace_id'],self.workspace();scope='?workspace='+a
        document=self.json('POST','/api/certifications'+scope,{'fields':self.fields},expected=201)
        generated=self.json('POST','/api/certifications/'+document['id']+'/revisions'+scope,
            {'fields':self.fields,'options':signed_options(),'expected_version':1,'request_id':str(uuid.uuid4())},expected=201)
        view=self.retained(a)
        self.assertEqual(view['workspace_revision'],0,'Certificate PDFs remain in their existing store.')
        self.assertEqual(len(view['items']),1)
        item=view['items'][0]
        self.assertEqual(item['kind'],'certification')
        self.assertEqual(self.request('GET',item['url'])[2],self.request('GET',generated['revision']['pdf_url'])[2])
        original = self.request('GET', generated['revision']['pdf_url'])[2]
        self.json('POST','/api/company-settings',{**DEFAULTS,'cover_pdf':cover('LATER COVER'),'cover_pdf_name':'Later.pdf'})
        for path in (generated['revision']['pdf_url'], item['url']):
            copied = self.json('POST', path, {'download': self.download})
            self.assertEqual(copied['destination'], 'project')
            self.assertEqual(Path(copied['path']).read_bytes(), original, 'A retained PDF cannot acquire a later cover.')
            self.assertEqual(Path(copied['path']).parent, Path(self.temp.name))
            self.assertEqual(self.request('POST', path.replace(a,b), {'download': self.download})[0], 404)
        self.assertEqual(len(self.retained(a)['items']), 1)
        self.assertEqual(self.request('GET',item['url'].replace(a,b))[0],404)
        self.assertEqual(self.retained(b)['items'],[])

    def test_concurrent_same_operation_saves_only_the_winning_immutable_bytes(self):
        workspace=self.workspace();operation=str(uuid.uuid4());barrier=threading.Barrier(2);lock=threading.Lock();calls=[]
        def render(*args,**kwargs):
            with lock:
                number=len(calls);calls.append(number)
            barrier.wait(timeout=20)
            return pdf('Concurrent generated output '+str(number))
        body={'inputs':{},'download':self.download}
        with patch('estimator.report.render_quote_pdf',side_effect=render),patch(
                'estimator.download_files.standard_downloads_directory',return_value=Path(self.temp.name)/'Concurrent downloads'):
            with ThreadPoolExecutor(max_workers=2) as pool:
                replies=list(pool.map(lambda _:self.request('POST','/api/quote-report',body,self.headers(workspace,operation)),range(2)))
        receipts=[]
        for status,_,payload in replies:
            self.assertEqual(status,200,payload);receipts.append(json.loads(payload))
        self.assertEqual(len(calls),2,'Both preparations deliberately pass the early replay check.')
        self.assertEqual(self.retained(workspace)['workspace_revision'],1)
        first,second=receipts
        self.assertEqual(first['documentation']['item'],second['documentation']['item'])
        frozen=self.request('GET',first['documentation']['item']['url'])[2]
        for receipt in receipts:
            saved=Path(receipt['path']).read_bytes()
            self.assertEqual(saved,frozen)
            self.assertEqual(sha256(saved).hexdigest(),receipt['documentation']['item']['sha256'])

    def test_history_headers_reject_unsupported_actions_and_cross_origin_requests(self):
        workspace=self.workspace()
        self.assertEqual(self.request('POST','/api/calculate',{'inputs':{}},self.headers(workspace))[0],400)
        self.assertEqual(self.request('POST','/api/pricing/export',{},self.headers(workspace)|{'Origin':'https://unrelated.example'})[0],403)
        self.assertEqual(self.request('POST','/api/pricing/export',{}, {'X-Estimator-Documentation-Workspace':workspace})[0],400)
        self.assertEqual(self.retained(workspace)['items'],[])


class DocumentCatalogTests(unittest.TestCase):
    def test_commercial_document_kinds_are_available_in_each_edition(self):
        for edition in ('full', 'standard'):
            catalog = {item['id']: item for item in document_catalog(edition)}
            for kind in ('quote', 'work_order', 'purchase_order'):
                key = 'commercial.' + kind
                self.assertEqual(catalog[key]['adapter'], 'commercial')
                self.assertEqual(catalog[key]['spec'], {'kind': kind})
                self.assertEqual(export_identity('/api/commercial/issue', {'kind': kind, 'id': 'document'}),
                                 (key, 'document'))
        self.assertIsNone(export_identity('/api/commercial/issue', {'kind': 'unsupported'}))
        self.assertIsNone(export_identity('/api/commercial/issue', {'kind': []}))

    def test_server_source_classification_is_independent_of_filename_and_caller_labels(self):
        self.assertEqual(export_identity('/api/quote-report',{'kind':'forged','filename':'other.xlsx'}),('estimate.summary.pdf',''))
        self.assertEqual(export_identity('/api/technical/item.pdf',{'id':'promat-example'}),('library.technical.item.pdf','promat-example'))
        self.assertEqual(export_identity('/api/penetration/item.xlsx',{'item':{'id':'composer','library_item_id':'record-1'}}),('firestopping.current_item.xlsx','record-1'))
        self.assertIsNone(export_identity('/api/calculate',{}))
        full,standard=document_catalog('full'),document_catalog('standard')
        self.assertTrue(any(row['id'].startswith('takeoff.') for row in full))
        self.assertFalse(any(row['id'].startswith('takeoff.') for row in standard))
