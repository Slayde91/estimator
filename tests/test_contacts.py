"""Exercise the directory through the same HTTP and XLSX paths as the browser."""

import base64
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
from pathlib import Path
import shutil
import tempfile
import threading
import unittest
from unittest.mock import patch
from urllib.parse import urlencode
from uuid import uuid4

from openpyxl import Workbook, load_workbook

from feature_client import StaffConnection
from estimator.server import create_server


class DirectoryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        directory = Path(self.temp.name)
        self.server = create_server(0, directory / "test.sqlite3", library_directory=directory / "library")
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def request(self, route, body=None, expected=200, headers=None):
        # Conversion exercises a real numbered project write and durable recovery.
        client = StaffConnection(self.server, timeout=60 if route == "leads/convert" else 10)
        try:
            client.request("POST" if body is not None else "GET", route if route.startswith('/api/') else "/api/contacts/" + route,
                           json.dumps(body) if body is not None else None, {"Content-Type": "application/json", **(headers or {})})
            response = client.getresponse()
            value = response.read()
            self.assertEqual(response.status, expected, value[:300])
            return json.loads(value) if response.getheader("Content-Type").startswith("application/json") else value
        finally:
            client.close()

    def test_new_contact_minimum_fields_are_enforced_before_http_directory_writes(self):
        before = self.request('directory')
        complete = {'name': 'Required Contact', 'phone': '0400', 'company': 'Manual Company', 'email': 'person@example.test'}
        for field in complete:
            with self.subTest(field=field):
                self.request('contacts', {'version': before['version'], 'fields': {**complete, field: ''}}, expected=400)
                self.assertEqual(self.request('directory'), before)
        saved = self.request('contacts', {'version': before['version'], 'fields': complete})
        self.assertEqual(saved['contact']['title'], '')
        self.assertEqual(saved['contact']['company'], 'Manual Company')

    def test_lead_actions_use_existing_http_save_versions_and_named_activity(self):
        fields = {'name':'Action contact', 'company':'Company Three'}
        action = {'id':str(uuid4()), 'next_action':'Confirm visit', 'follow_up_date':'2028-11-01', 'status':''}
        saved = self.request('leads', {'version':0,'fields':{**fields,'follow_up_actions':[action]}})
        lead, = self.request('directory?board=1')['leads']
        self.assertEqual(lead['follow_up_actions'],[action])
        completed = dict(action,status='Completed')
        body = {'version':saved['version'], 'id':saved['id'], 'fields':{**fields,'follow_up_actions':[completed]}}
        self.request('leads',body)
        self.request('leads',body,409)
        self.assertEqual(self.request('directory?board=1')['leads'][0]['follow_up_date'],'')
        activity = self.request('activity?kind=leads&id='+saved['id'])['events']
        event, = [entry for entry in activity if entry['event_type']=='Follow-up completed']
        self.assertEqual(event['detail']['action_id'],action['id'])
        self.assertEqual(event['detail']['text'],'Confirm visit')
        self.assertTrue(event['actor_id'])
        self.request('accounts', {'version':2, 'fields':{'company':'Extra','follow_up_actions':[action]}},400)
        revised = dict(action,next_action='Check updated plans',follow_up_date='2029-03-28')
        correction = {'id':saved['id'], 'version':2, 'actions':[revised], 'request_id':str(uuid4())}
        self.assertEqual(self.request('leads/follow-up',correction), self.request('leads/follow-up',correction))
        self.request('leads/follow-up',{**correction,'request_id':str(uuid4())},409)
        self.request('leads/follow-up',{**correction,'actions':[action]},409)
        activity = self.request('activity?kind=leads&id='+saved['id'])['events']
        amended, = [entry for entry in activity if entry['event_type']=='Follow-up corrected']
        self.assertEqual((amended['detail']['previous'],amended['detail']['current']),(completed,revised))
        self.assertEqual(amended['actor_id'],event['actor_id'])
        self.assertEqual(self.request('directory')['leads'][0]['follow_up_actions'],[revised])

    def test_lead_abn_overwrite_requires_matching_company_and_value(self):
        company = self.request('accounts', {'version':0,'fields':{'company':'Builder','abn_acn':'Old'}})
        lead = {'version':1,'account_id':company['id'],'fields':{'name':'Ada','company':'Builder','abn_acn':'New'}}
        self.request('leads',lead,400)
        self.request('leads',{**lead,'replace_company_abn':{'id':company['id'],'expected':'Older'}},400)
        self.assertEqual(self.request('directory')['accounts'][0]['abn_acn'],'Old')
        self.request('leads',{**lead,'replace_company_abn':{'id':company['id'],'expected':'Old'}})
        directory = self.request('directory')
        self.assertEqual(directory['accounts'][0]['abn_acn'],'New')
        self.assertEqual(directory['leads'][0]['abn_acn'],'New')

    def test_contact_save_can_record_selected_company_details_transactionally(self):
        fields = {'name':'Alice','company':'Example Co','email':'alice@example.test','phone':'0400',
                  'abn_acn':'88 000 014 675','billing_address':'PO Box 15'}
        first = self.request('contacts', {'version':0,'fields':fields})
        self.assertEqual(first['contact']['abn_acn'], fields['abn_acn'])
        revised = dict(fields, name='Bob', email='bob@example.test', billing_address='Another address')
        self.request('contacts', {'version':1,'fields':revised})
        with_company = self.request('directory')
        self.assertEqual(len(with_company['accounts']), 1)
        self.assertEqual(with_company['accounts'][0]['billing_address'], 'PO Box 15')
        conflict = dict(revised, name='Cal', email='cal@example.test', abn_acn='51 824 753 556')
        self.request('contacts', {'version':2,'fields':conflict},400)
        self.assertEqual(self.request('directory')['version'], 2)

    def test_project_directory_sync_reviews_nonempty_fields_together_and_checks_the_revision(self):
        from estimator.project_library import ProjectLibrary
        person = self.request('contacts', {'version':0,'fields':{
            'name':'Ada','company':'Builder','phone':'111','email':'first@example.test'}})['contact']
        project = {'revision':'new','directory_details':{'account_id':person['account_id'],'contact_id':person['id'],
                   'billing_address':'Street','abn_acn':'123','contact_phone':'222','contact_email':'next@example.test'}}
        fields = ['billing_address','abn_acn','contact_phone','contact_email']
        body = {'project':'known','revision':'new','fields':fields}
        with patch.object(ProjectLibrary,'participant_project',return_value=project):
            self.request('sync-project-details',{**body,'revision':'stale'},409)
            differences = self.request('sync-project-details',body)['conflicts']
            self.assertEqual({c['field'] for c in differences},{'contact_phone','contact_email'})
            self.assertEqual(self.request('directory')['accounts'][0]['billing_address'],'')
            accepted = {'contact_phone':{'id':person['id'],'expected':'111'}}
            self.assertTrue(self.request('sync-project-details',{**body,'fields':fields[:-1],
                'accepted':{'contact_phone':{'id':person['id'],'expected':'000'}}})['conflicts'])
            approved = {**body,'fields':fields[:-1],'accepted':accepted}
            self.assertEqual(self.request('sync-project-details',approved)['conflicts'],[])
            directory = self.request('directory')
            person = directory['contacts'][0]
            self.assertEqual((person['phone'],person['email']),('222','first@example.test'))
            self.assertEqual(directory['accounts'][0]['billing_address'],'Street')
            self.assertEqual(directory['accounts'][0]['abn_acn'],'123')
            self.request('sync-project-details',approved)
            self.assertEqual(self.request('directory'),directory)

    def test_project_sync_missing_imported_contact_and_matching_abn_review(self):
        from uuid import uuid4
        from estimator.project_library import ProjectLibrary
        company = self.request('accounts', {'version':0,'fields':{'company':'Builder'}})
        other = self.request('accounts', {'version':1,'fields':{'company':'Independent entity','abn_acn':'123456789'}})
        project = {'revision':'saved','directory_details':{
            'account_id':company['id'],'abn_acn':'123456789','contact_id':str(uuid4()),'contact_phone':'555'}}
        body = {'project':'selected','revision':'saved','fields':['abn_acn','contact_phone']}
        with patch.object(ProjectLibrary,'participant_project',return_value=project):
            review = self.request('sync-project-details',body,409)['duplicate_review']
            self.assertEqual([m['id'] for m in review['matches']],[other['id']])
            self.assertEqual(self.request('directory')['version'],2)
            self.request('sync-project-details',{**body,'identity_reviews':{'accounts':review['review_token']}})
            directory = self.request('directory')
            self.assertEqual([a['abn_acn'] for a in directory['accounts']],['123456789','123456789'])
            self.assertEqual(directory['contacts'],[])

    def test_lead_is_linked_to_person_and_company_through_updates(self):
        directory = self.request("directory")
        self.assertEqual(directory["statuses"], ["New", "Qualified", "Converted", "Disqualified"])
        fields = {"name": "Morgan", "phone": "0401", "title": "Foreman", "email": "morgan@example.test",
                  "company": "ACME", "site_address": "First site", "billing_address": "HQ", "description": "Fitout"}
        result = self.request("leads", {"fields": fields, "version": directory["version"]})
        current = self.request("directory")
        contact, account, lead = current["contacts"][0], current["accounts"][0], current["leads"][0]
        self.assertEqual((lead["id"], lead["status"], lead["contact_id"], contact["account_id"]),
                         (result["id"], "Qualified", contact["id"], account["id"]))
        self.assertEqual(account["billing_address"], "HQ")
        for key in ["name", "phone", "company", "title", "email"]:
            self.assertEqual(fields[key], contact[key])
        self.request("leads", {"id": lead["id"], "fields": {**fields, "status": "Converted"}, "version": current["version"]}, 400)
        self.request("leads", {"id": lead["id"], "fields": {**fields, "status": "Disqualified"}, "version": current["version"]})
        self.request("leads", {"id": lead["id"], "fields": fields, "version": current["version"]}, 409)
        self.request("leads", {"fields": {**fields, "company": "Acme", "name": "Alex"},
                               "version": self.request("directory")["version"]})
        latest = self.request("directory")
        self.assertEqual(len(latest["accounts"]), 1)
        self.assertEqual(len(latest["contacts"]), 2)
        self.assertEqual({p["account_id"] for p in latest["contacts"]}, {account["id"]})
        self.assertEqual(next(l for l in latest["leads"] if l["id"] == result["id"])["status"], "Disqualified")

    def test_new_lead_with_an_explicit_directory_contact_without_phone_or_email_qualifies(self):
        self.upload("contacts", [["Existing person", "", "Existing company", "", ""]])
        directory = self.request("directory")
        person, = directory['contacts']
        self.request("leads", {"fields": {"name": person['name'], "company": person['company']},
                               "contact_id": person['id'], "version": directory['version']})
        lead, = self.request("directory")['leads']
        self.assertEqual((lead['status'], lead['contact_id']), ('Qualified', person['id']))

    def test_possible_contact_duplicate_requires_review_without_partial_writes(self):
        fields = {"name": "Jo García", "phone": "0400", "company": "Example", "email": "josé@example.test"}
        saved = self.request("contacts", {"version": 0, "fields": fields})["contact"]
        before = self.request("directory")
        changed = {**fields, "name": "JO  GARCÍA", "email": "JOSÉ@example.test", "phone": "0401"}
        for kind in ("contacts", "leads"):
            fields_to_save = {**changed, "billing_address": "Do not write"} if kind == "leads" else changed
            body = {"version": before["version"], "fields": fields_to_save, "create_separate_contact": "true"}
            self.assertEqual(self.request(kind, body, expected=409)["matching_contacts"], [saved["id"]])
            self.assertEqual(self.request("directory"), before)
        lead = self.request("leads", {"version": before["version"], "fields": changed, "contact_id": saved["id"]})
        self.assertEqual(self.request("directory")["contacts"], before["contacts"])
        self.request("contacts", {"version": before["version"], "fields": changed, "create_separate_contact": True}, 409)
        review = self.request("contacts", {"version": lead["version"], "fields": changed, "create_separate_contact": True}, 409)
        separate = self.request("contacts", {"version": lead["version"], "fields": changed,
            "review_token":review["duplicate_review"]["review_token"]})
        self.assertNotEqual(separate["id"], saved["id"])
        # A shared mailbox, a shared name or the same person name at another company is insufficient.
        for override in ({"name": "Pat"}, {"email": "second@example.test"}, {"company": "Other Company"}):
            self.request("contacts", {"fields": {**fields, **override}, "version": self.request("directory")["version"]})

    def test_convert_replays_durable_project_after_interrupted_directory_update(self):
        from estimator.catalog import ValidationError
        from estimator.project_library import ProjectLibrary
        from estimator.storage import Store
        person = self.request("leads", {"version":0, "fields":{"name":"Alex", "phone":"0400", "email":"alex@example.test", "company":"QA Company", "site_address":"QA Site", "description":"Install", "billing_address":"QA HQ",
            "next_action":"Confirm access with the site manager", "follow_up_date":"2027-02-22"}})
        lead, = self.request("directory")["leads"]
        body = {"id":person["id"], "version":1}
        self.request("leads/convert", body, 400)
        self.assertEqual(len(self.request("directory")["leads"]),1)
        folder = Path(self.temp.name)/"Projects"
        folder.mkdir()
        Store(Path(self.temp.name)/"test.sqlite3").set_project_folder(folder)
        create = ProjectLibrary.create_from_lead
        def interrupt(projects, lead):
            create(projects, lead)
            raise ValidationError("Simulated interruption after saving")
        with patch.object(ProjectLibrary, "create_from_lead", interrupt):
            self.request("leads/convert", body, 400)
        self.assertEqual(len(list(folder.rglob("*.cf.json"))),1)
        self.assertEqual(self.request("directory")["leads"], [lead])
        self.assertEqual(self.request("contact-links?id="+lead["contact_id"])["converted_leads"], [])
        saved = self.request("leads/convert", body)
        self.assertEqual(saved,self.request("leads/convert", body))
        self.assertEqual(len(list(folder.rglob("*.cf.json"))),1)
        project = json.loads(Path(saved["path"]).read_bytes())
        self.assertEqual(project["estimate"]["site_address"],"QA Site")
        self.assertEqual(project["estimate"]["client"],"QA Company")
        for field in ("contact_id", "account_id"):
            self.assertEqual(project["estimate"][field], lead[field])
        self.assertIn("Description: Install",project["estimate"]["measurements"])
        current = self.request("directory")
        self.assertFalse(current["leads"])
        converted, = self.request("directory?board=1")["converted_leads"]
        from estimator.commercial_sources import source_id
        self.assertEqual(converted['project_source'], source_id(saved['path']))
        self.assertNotIn('path',converted)
        self.assertEqual((converted["lead_id"], converted["project_no"], converted["snapshot"]),
                         (lead["id"], saved["project_no"], lead))
        self.assertEqual(current["contacts"][0]["account_id"],current["accounts"][0]["id"])
        self.assertEqual(project['project_follow_up']['actions'], lead['follow_up_actions'])
        self.assertTrue(project['certifications']['project_id'])
        catalog = self.request("account-links")
        for _ in range(20):
            if not catalog["scan_pending"]:
                break
            catalog = self.request("account-links")
        self.assertTrue(any(saved["project_no"] in row["label"] for row in catalog["choices"]["projects"]))
        for endpoint, key in (("contact-links", "contact_id"), ("account-links", "account_id")):
            related = self.request(endpoint + "?id=" + lead[key])
            history, = related["converted_leads"]
            self.assertEqual((history["lead_id"], history["project_no"], history["snapshot"]), (person["id"], saved["project_no"], lead))
            self.assertTrue(any(saved["project_no"] in row["label"] for row in related["linked"]["projects"]))

    def test_conversion_copies_independent_portable_files_notes_and_follow_up_decisions(self):
        from estimator.storage import Store
        root = Path(self.temp.name)
        folder = root / "Projects"
        folder.mkdir()
        Store(root / "test.sqlite3").set_project_folder(folder)
        actions = [{'id':str(uuid4()), 'next_action': label, 'follow_up_date': day, 'status': status}
                   for label, day, status in [('Call site', '2028-01-02', ''), ('Site visit', '2028-01-01', 'Completed'),
                                              ('Supply plan', '2028-01-04', 'Canceled')]]
        lead = self.request('leads', {'version':0, 'fields':{'name':'A Person', 'company':'Example',
            'phone':'0400', 'email':'person@example.test', 'site_address':'2 Site', 'follow_up_actions':actions}})
        owner = {'kind':'leads', 'id':lead['id']}
        route = '/api/record-resources'
        note = {'id':str(uuid4()), 'title':'Scope', 'body':'<b>Fire seal</b>', 'format':'rich'}
        self.request(route + '/notes', {'owner':owner, 'version':0, 'notes':[note]})
        source = self.request(route + '/upload', {'owner':owner, 'version':1, 'filename':'Plan.bin',
                              'content_base64':base64.b64encode(b'plan bytes').decode()})
        # An incomplete transfer leaves the Lead and its number request
        # available to retry; no Project with dangling file references is listed.
        blob = root / 'test-record-resources' / 'leads' / lead['id'] / 'files' / lead['id'] / source['files'][0]['id']
        blob.write_bytes(b'corrupt')
        self.request('leads/convert', lead, 400)
        self.assertEqual(list(folder.rglob('*.cf.json')), [])
        self.assertEqual(self.request('directory')['leads'][0]['id'], lead['id'])
        blob.write_bytes(b'plan bytes')
        receipt = self.request('leads/convert', lead)
        details = self.request('/api/projects/details', {'converted_lead':lead['id']})
        project = {'kind':'projects', 'id':details['file']['id'], 'project_id':details['project_id']}
        self.assertEqual(details['project_follow_up']['actions'], actions)
        self.assertEqual(details['project_follow_up']['follow_up_date'], '2028-01-02')
        history = details['project_follow_up']['history']
        self.assertEqual([(row['id'],row['status']) for row in history],
                         [(row['id'],row['status']) for row in actions if row['status']])
        events = self.request('activity?kind=leads&id=' + lead['id'])['events']
        self.assertEqual([(row['id'], row['at'], row['actor']) for row in history],
                         [(row['detail']['action_id'], row['recorded_at'], row['actor_name'])
                          for row in reversed(events) if 'action_id' in row['detail']])
        current = self.request(route + '?' + urlencode(project))
        self.assertEqual((current['notes'],current['files']), (source['notes'],source['files']))
        item, = current['files']
        self.assertEqual(self.request(route + '/file?' + urlencode({**project, 'file':item['id']})), b'plan bytes')
        relocated = root / 'Portable copy'
        shutil.copytree(folder, relocated)
        self.request(route + '/notes', {'owner':project, 'version':current['version'], 'notes':[]})
        self.assertEqual(self.request('leads/convert', lead), receipt)
        self.assertEqual(self.request(route + '?' + urlencode(project))['notes'], [])
        self.assertEqual(self.request(route + '?' + urlencode(owner)), source)
        Store(root / 'test.sqlite3').set_project_folder(relocated)
        copied, = self.request('/api/projects')['files']
        copied_owner = {**project, 'id':copied['id']}
        reopened = self.request('/api/projects/details', {'id':copied['id']})
        self.assertEqual(reopened['project_follow_up'], details['project_follow_up'])
        self.assertEqual(self.request(route + '?' + urlencode(copied_owner)), current)
        self.assertEqual(self.request(route + '/file?' + urlencode({**copied_owner, 'file':item['id']})), b'plan bytes')

    def test_incomplete_lead_conversion_has_no_project_or_directory_side_effects(self):
        from estimator.project_library import ProjectLibrary
        from estimator.storage import Store
        folder = Path(self.temp.name) / "Projects"
        folder.mkdir()
        Store(Path(self.temp.name) / "test.sqlite3").set_project_folder(folder)
        lead = self.request("leads", {"version": 0, "fields": {"name": "Partial Lead", "company": "Draft Company"}})
        before = self.request("directory")
        with patch.object(ProjectLibrary, "create_from_lead") as create:
            result = self.request("leads/convert", {"id": lead["id"], "version": before["version"]}, 400)
        self.assertIn("Complete Name, Phone, Company, Email and Site address", result["error"])
        create.assert_not_called()
        self.assertEqual(self.request("directory"), before)
        self.assertEqual(list(folder.rglob("*.cf.json")), [])

    def upload(self, kind, rows, expected=200):
        template = self.request(f"{kind}/template.xlsx")
        book = load_workbook(BytesIO(template))
        self.assertEqual(book.sheetnames, [kind.title()])
        for row in rows:
            book.active.append(row)
        out = BytesIO()
        book.save(out)
        book.close()
        return self.request(f"{kind}/import", {"filename": "filled.xlsx", "file": base64.b64encode(out.getvalue()).decode(),
                             "version": self.request("directory")["version"]}, expected)

    def test_same_revision_race_and_browser_origin_guards(self):
        create = {"fields": {"name": "Laptop test", "company": "Directory race"}, "version": 0}
        self.request("leads", create, 403, {"Origin": "https://unrelated.example"})
        self.request("leads", create, 403, {"Sec-Fetch-Site": "cross-site"})
        def attempt():
            connection = StaffConnection(self.server)
            try:
                connection.request("POST", "/api/contacts/leads", json.dumps(create), {"Content-Type": "application/json"})
                response = connection.getresponse()
                response.read()
                return response.status
            finally:
                connection.close()
        with ThreadPoolExecutor(2) as workers:
            writes = [workers.submit(attempt) for _ in range(2)]
        self.assertEqual(sorted(write.result() for write in writes), [200, 409])
        directory = self.request("directory")
        for kind in ("accounts", "contacts", "leads"):
            self.assertEqual(len(directory[kind]), 1)

    def test_oversized_row_is_rejected_before_import(self):
        book = load_workbook(BytesIO(self.request("accounts/template.xlsx")))
        book.active["A5002"] = "Beyond limit"
        out = BytesIO()
        book.save(out)
        book.close()
        reply = self.request("accounts/import", {"version": 0, "filename": "oversized.xlsx",
                             "file": base64.b64encode(out.getvalue()).decode()}, 400)
        self.assertIn("5,000", reply["error"])
        self.assertFalse(self.request("directory")["accounts"])

    def test_excel_templates_round_trip_relate_contacts_and_reject_partial_imports(self):
        bulk = [["Stage", "Warehouse 2"], ["Services", "Warehouse 3"]]
        self.assertEqual(self.upload("accounts", bulk)["added"], 2)
        self.assertEqual(self.upload("accounts", bulk)["matched"], 2)
        valid = ["Alex", "0403 222 222", "STAGE", "Manager", "alex@example.com"]
        invalid = ["Pat", "", "New account", "", "bad@@"]
        self.assertIn("Row 3", self.upload("contacts", [valid, invalid], 400)["error"])
        self.assertFalse(self.request("directory")["contacts"])
        self.assertEqual(self.upload("contacts", [valid])["added"], 1)
        self.assertEqual(self.upload("contacts", [valid])["matched"], 1)
        before = self.request("directory")
        changed = [valid[0], "new phone", valid[2], "new title", valid[4]]
        with_new_company = ["Other", "123", "Rollback Company", "", "other@example.test"]
        conflict = self.upload("contacts", [with_new_company, changed], 400)
        self.assertIn("Row 3", conflict["error"])
        self.assertIn("possible duplicate (Email, Name)", conflict["error"])
        self.assertEqual(self.request("directory"), before)
        data = self.request("directory")
        self.assertEqual(len(data["accounts"]), 2)
        account_id = next(a["id"] for a in data["accounts"] if a["company"] == "Stage")
        self.assertEqual(data["contacts"][0]["account_id"], account_id)
        self.assertEqual(data["contacts"][0]["phone"], valid[1])
        self.assertIn("formulas", self.upload("accounts", [["=NOW()", ""]], 400)["error"])

    def test_account_links_http_validates_queries_and_all_link_targets(self):
        choices = self.request("account-links")
        self.assertEqual(set(choices["linked"]), {"contacts", "projects", "quotes", "work_orders", "purchase_orders"})
        account = self.request("accounts", {"fields": {"company": "Account", "abn_acn": "ABN 12"}, "version": 0})
        self.assertEqual(account["account"]["abn_acn"], "ABN 12")
        self.assertEqual(self.request("account-links?id=" + account["id"])["version"], 1)
        self.request("account-links?id=unknown", expected=400)
        self.request("account-links?search=one&search=two", expected=400)
        bad_links = {kind: [] for kind in choices["linked"]}
        bad_links["projects"] = ["C:/not-an-authorized-project.cf.json"]
        self.request("accounts", {"id": account["id"], "fields": {"company": "Changed"}, "version": 1, "links": bad_links}, 400)
        self.assertEqual(self.request("directory")["accounts"][0]["company"], "Account")
        bad_links["projects"] = None
        self.request("accounts", {"id": account["id"], "fields": {"company": "Changed"}, "version": 1, "links": bad_links}, 400)

    def test_account_template_supports_abn_and_original_two_column_template(self):
        self.assertEqual(self.upload("accounts", [["ABN Company", "HQ", "12 345 678 901"]])["added"], 1)
        self.assertEqual(self.request("directory")["accounts"][0]["abn_acn"], "12 345 678 901")
        book = Workbook()
        book.active.title = "Accounts"
        book.active.append(["Company", "Billing Address"])
        book.active.append(["Legacy Company", "Legacy HQ"])
        output = BytesIO()
        book.save(output)
        book.close()
        self.request("accounts/import", {"version": 1, "filename": "old-template.xlsx",
                                         "file": base64.b64encode(output.getvalue()).decode()})
        companies = {row["company"]: row for row in self.request("directory")["accounts"]}
        self.assertEqual(companies["Legacy Company"]["abn_acn"], "")

    def test_nzbn_template_remains_importable_after_a_currency_change(self):
        self.request('/api/currency-settings', {'currency': 'NZD'})
        book = load_workbook(BytesIO(self.request('accounts/template.xlsx')))
        self.assertEqual(book.active['C1'].value, 'NZBN')
        book.active.append(['New Zealand Company', '', '1234567890123'])
        output = BytesIO()
        book.save(output)
        book.close()
        self.request('/api/currency-settings', {'currency': 'AUD'})
        self.request('accounts/import', {'version': 0, 'filename': 'accounts.xlsx',
                     'file': base64.b64encode(output.getvalue()).decode()})
        self.assertEqual(self.request('directory')['accounts'][0]['abn_acn'], '1234567890123')
