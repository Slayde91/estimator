"""Build independent saved project files through the real commercial and project services."""
import argparse
from collections import Counter
from decimal import Decimal
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from time import perf_counter
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from estimator.catalog import ValidationError
from estimator.certification import CertificationService
from estimator.certification_projects import CertificationProjects
from estimator.commercial_documents import CommercialDocuments, default_fields
from estimator.document_numbers import DocumentNumbers
from estimator.native_dialogs import SaveSelection
from estimator.project_file import export_project, load_project_bytes
from estimator.project_library import ProjectLibrary
from estimator.storage import Store


def reject(operation, phrase):
    try:
        operation()
    except ValidationError as exc:
        if phrase not in str(exc):
            raise
    else:
        raise AssertionError(f"Expected rejection mentioning {phrase}")


def estimate_boundary(directory):
    store = Store(directory / 'estimate-limit.sqlite3')
    blank = json.loads(export_project(store, {'estimate':{}}))
    calculators = {key:{'inputs':value['inputs']} for key, value in blank['calculators'].items()}
    estimates = []
    for index in range(1, 51):
        name = f'Floor {index}'
        estimate = {**blank['estimate'], 'measurements': f'Independent scope for {name}'}
        workspace = {'estimate':estimate, 'calculators':calculators}
        estimates.append({'id':'estimate-1' if index == 1 else f'estimate-{index:032x}',
                          'name':name, 'workspace':workspace})
    request = {**estimates[0]['workspace'], 'active_estimate_id':'estimate-1', 'estimates':estimates}
    reject(lambda: export_project(store, {**request, 'estimates':estimates + estimates[:1]}), '50')
    path = directory / '50-estimates.cf.json'
    start = perf_counter()
    path.write_bytes(export_project(store, request))
    saved = perf_counter() - start
    start = perf_counter()
    reopened = load_project_bytes(store, path.read_bytes())
    loaded = perf_counter() - start
    assert [e['workspace']['estimate']['measurements'] for e in reopened['estimates']] == [
        e['workspace']['estimate']['measurements'] for e in estimates]
    return dict(estimates=len(estimates), bytes=path.stat().st_size,
                save_seconds=round(saved,3), reopen_seconds=round(loaded,3))


def document_boundary(directory):
    with TemporaryDirectory(prefix='document-limit-', dir=directory) as sandbox:
        fixture = Path(sandbox)
        store = Store(fixture / 'store.sqlite3')
        numbers = DocumentNumbers(fixture / 'numbers.sqlite3')
        certs = CertificationProjects(CertificationService(store, numbering=numbers))
        documents = CommercialDocuments(certs)
        workspace = certs.new()['workspace_id']
        fields = default_fields('purchase_order')
        fields['lines'] = [{'description':f'Line {i:04}: '.ljust(6000, 'A'),
                            'quantity':'2', 'unit_price':'34.75'} for i in range(500)]
        def save():
            return documents.save(workspace, {'id':str(uuid4()), 'version':0, 'kind':'purchase_order',
                                              'status':'Draft', 'fields':fields})
        save()
        save()
        before = documents.capture(workspace)
        next_number = numbers.settings()['purchase_order']['next_reference']
        reject(save, '8 MiB')
        assert before == documents.capture(workspace)
        assert numbers.settings()['purchase_order']['next_reference'] == next_number
        assert len(before['documents']) == 2
        return dict(documents=2, lines=1000, next_reference=next_number,
                    snapshot_bytes=len(json.dumps(before, separators=(',', ':')).encode('utf-8')))


def seed(directory, project_count):
    projects_folder = directory / 'projects'
    projects_folder.mkdir()
    store = Store(directory / 'qa.sqlite3')
    store.set_project_folder(projects_folder)
    numbers = DocumentNumbers(directory / 'qa-document-numbers.sqlite3')
    certs = CertificationProjects(CertificationService(store, numbering=numbers))
    documents = CommercialDocuments(certs)

    class Dialogs:
        def choose_save(self, initial_directory, filename):
            return SaveSelection(str(self.target), None)

    dialogs = Dialogs()
    library = ProjectLibrary(store, dialogs, certifications=certs)
    library.commercial = documents
    blank = json.loads(export_project(store, {'estimate': {}}))
    seed_estimate = blank['estimate']
    calculators = {key: {'inputs': value['inputs']} for key, value in blank['calculators'].items()}
    counts = Counter()
    all_ids = {}
    total_lines = 0
    save_times = []
    project_times = []
    started = perf_counter()
    try:
        for n in range(project_count):
            site = f'Volume site {n + 1:02}'
            details = dict(project_no=f'QA-{n+1:02}', client=site, site_address=f'{n+1} QA Street',
                           contact='Site coordinator', phone='0400 000 000', email='qa@example.test', date='2026-11-01')
            est = {**seed_estimate, **{key:details[key] for key in ('client','project_no','site_address')},
                   'title':site, 'contact_name':details['contact'], 'contact_phone':details['phone'],
                   'contact_email':details['email'], 'measurements': f'{site} base scope'}
            base = {'estimate': est, 'calculators': calculators}
            other = {'estimate': {**est, 'measurements': f'{site} revised scope'}, 'calculators': calculators}
            workspace = certs.new()['workspace_id']
            request = {**base, 'active_estimate_id':'estimate-1',
                       'estimates':[{'id':'estimate-1','name':'Base scope','workspace':base},
                                   {'id':'estimate-'+uuid4().hex,'name':'Revision','workspace':other}],
                       'certifications':{'workspace_id':workspace,'draft':None}}
            dialogs.target = projects_folder / f'site-{n+1:02}.cf.json'
            first = library.save_as(request)['file']
            quote = work = None
            for i in range(100):
                kind = ('quote', 'work_order', 'purchase_order', 'invoice')[i % 4]
                fields = default_fields(kind, details)
                fields['title'] = f'{site} package {i+1:03}'
                line_count = 500 if n == 0 and i == 0 else 24
                lines = [{'estimate_id':'','description':f'Level {j+1} installation package','quantity':'2',
                          'unit_price':'34.75'} for j in range(line_count)]
                fields['lines'] = lines if kind != 'invoice' else []
                if kind == 'quote':
                    fields['terms'] = '<p>Payment within 30 days.</p>'
                elif kind == 'work_order':
                    fields['order'].update(subject=f'Installation zone {i}', quote_id=quote['id'])
                elif kind == 'purchase_order':
                    fields['order'].update(work_order_id=work['id'], supplier='Volume materials')
                else:
                    fields['invoice']['rows'] = [
                        {'line_id':str(uuid4()), 'description':line['description'], 'unit_price':line['unit_price'],
                         'quantity':line['quantity']} for line in lines]
                proposed = {'id':str(uuid4()), 'version':0, 'kind':kind, 'status':'Draft', 'fields':fields}
                if n == i == 0:
                    too_many = {**proposed, 'fields':{**fields, 'lines':lines + lines[:1]}}
                    reject(lambda: documents.save(workspace, too_many), '500')
                t = perf_counter()
                doc = documents.save(workspace, proposed)
                save_times.append(perf_counter()-t)
                if i == 0:
                    receipt = documents.issue(workspace, doc['id'], doc['version'], str(uuid4()))
                    assert receipt['pdf'].startswith(b'%PDF-')
                    quote = receipt['document']
                if kind == 'work_order':
                    work = doc
                counts[kind] += 1
                total_lines += line_count
                all_ids[doc['id']] = (kind, details['project_no'], line_count)
            reject(lambda: documents.save(workspace, {'kind':'quote','status':'Draft','fields':default_fields('quote')}), '100')
            snapshot = documents.capture(workspace)
            assert len(snapshot['documents']) == 100
            t = perf_counter()
            result = library.save({**request, 'save_token':first['save_token'], 'commercial_documents':snapshot})
            project_times.append(perf_counter()-t)
            assert Path(result['file']['path']) == dialogs.target
            stored = json.loads(dialogs.target.read_bytes())
            assert stored['estimates'][1]['workspace']['estimate']['measurements'] == other['estimate']['measurements']
            assert len(stored['commercial_documents']['documents']) == 100
            print(f'Saved {site}: 100 documents', file=sys.stderr, flush=True)
        start_register = perf_counter()
        cards = library.commercial_register(refresh=True)
        while cards['scan_pending']:
            cards = library.commercial_register()
        assert not cards['error_count'], cards['error_count']
        assert {doc['id'] for doc in cards['documents']} == set(all_ids)
        assert len(cards['documents']) == len(all_ids)
        for doc in cards['documents']:
            kind, project_no, lines = all_ids[doc['id']]
            assert kind == doc['kind'] and project_no == doc['fields']['details']['project_no']
            if kind != 'work_order':
                assert Decimal(doc['grand_total']) == lines * Decimal('76.45'), (doc['kind'], doc['grand_total'])
        register_seconds = perf_counter() - start_register
        return dict(projects=project_count, estimates=2*project_count, documents=counts, lines=total_lines,
                    issued_quotes=project_count, elapsed_seconds=round(perf_counter()-started,3),
                    project_file_bytes=sum(path.stat().st_size for path in projects_folder.glob('*.cf.json')),
                    median_document_save_ms=round(sorted(save_times)[len(save_times)//2]*1000,2),
                    p95_document_save_ms=round(sorted(save_times)[int(.95*len(save_times))]*1000,2),
                    last_project_save_seconds=round(project_times[-1],3), cold_register_seconds=round(register_seconds,3))
    finally:
        library.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('directory', type=Path)
    parser.add_argument('--projects', type=int, default=8)
    scenarios = parser.add_mutually_exclusive_group()
    scenarios.add_argument('--estimate-boundary', action='store_true')
    scenarios.add_argument('--document-boundary', action='store_true')
    args = parser.parse_args()
    root = args.directory.resolve()
    if root.parent != (ROOT / '.runtime' / 'browser-qa').resolve():
        parser.error('Choose a disposable scenario directory under .runtime/browser-qa.')
    root.mkdir(parents=True, exist_ok=True)
    if args.estimate_boundary:
        result, filename = estimate_boundary(root), 'estimate-boundary.json'
    elif args.document_boundary:
        result, filename = document_boundary(root), 'document-boundary.json'
    else:
        result, filename = seed(root, args.projects), 'seed.json'
    (root / filename).write_text(json.dumps(result, indent=2))
    print(json.dumps(result), flush=True)
