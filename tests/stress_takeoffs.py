"""Repeatable Takeoffs volume exercise. All application data lives in a new private directory."""
from argparse import ArgumentParser
from contextlib import ExitStack
from copy import deepcopy
from io import BytesIO
import json
import math
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from time import perf_counter
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from openpyxl import load_workbook
from pypdf import PdfReader
from reportlab.pdfgen.canvas import Canvas
from estimator.catalog import ValidationError
from estimator.native_dialogs import SaveSelection
from estimator.project_library import ProjectLibrary
from estimator.storage import Store
from estimator.takeoff_documents import TakeoffDocuments
from estimator.takeoff_area import validate_polygon
from estimator.takeoff_model import MAX_ITEMS, points, validate_snapshot
from estimator.takeoff_physical import MAX_ENTITIES, new_graph, validate_graph
from estimator.takeoff_physical_operations import prepare_changes
from estimator.takeoff_workspace import TakeoffService
from tests.test_takeoff_project import Dialogs


def uid():
    return str(uuid4())


def entity(kind, label, **extra):
    return {'op': 'create', 'kind': kind, 'entity': {'id': uid(), 'fields': {'label': label},
            'evidence': [], 'uncertainty': {'state': 'not_assessed', 'note': ''}, **extra}}


def timed(metrics, name, call):
    start = perf_counter()
    result = call()
    metrics[name] = round(perf_counter() - start, 4)
    print(name, metrics[name], flush=True)
    return result


def rejected(call):
    try:
        call()
    except ValidationError as exc:
        return str(exc)
    raise AssertionError('Expected the supported limit to reject the additional input')


def physical_boundary(scope, metrics):
    plans = scope == 'service_plans'
    kind, collection, prefix = ('barrier','barriers','B') if plans else ('defect','defects','D')
    graph = new_graph(uid(), version=3 if plans else 2)
    graph['revision'] = MAX_ENTITIES
    entries = graph[collection]
    for n in range(1, MAX_ENTITIES + 1):
        entries.append({**entity(kind, f'Level {n % 12}, grid {n}')['entity'], 'revision': 1,
                        'deleted': False, 'deleted_at_revision': None, 'display_id': f'{prefix}-{n:04d}'})
    timed(metrics, scope + '_10000_validate_s', lambda: validate_graph(graph, copy_result=False))
    key = 'service_plans' if plans else 'physical'
    snap = {'project_id': graph['project_id'], key: graph}
    metrics[scope + '_10001'] = rejected(lambda: prepare_changes(snap, [entity(kind,'Extra')], scope=scope))
    # Time the same 25-on-400 batch used during diagnosis.
    del entries[400:]
    commands = [entity(kind, f'Level {i % 12}, Grid {i}') for i in range(401,426)]
    result = timed(metrics, scope + '_add25_to400_s', lambda: prepare_changes(snap, commands, scope=scope))
    assert len(result['graph'][collection]) == 425 and len(entries) == 400


def field_boundaries(metrics):
    page = {'view':[0,0,800,600]}
    trace = [[i / 20,100] for i in range(10000)]
    assert len(points(trace, 'Drawing line', page)) == 10000
    metrics['line_10001_points'] = rejected(lambda: points(trace+[[501,100]], 'Drawing line', page))
    circle = [[400+190*math.cos(i*math.tau/1000),300+190*math.sin(i*math.tau/1000)] for i in range(1000)]
    poly = {'kind':'polygon','page':1,'document_id':uid(),'points':circle,'exclusions':[]}
    timed(metrics,'polygon_1000_vertices_s',lambda: validate_polygon(poly,page))
    metrics['polygon_1001_vertices'] = rejected(lambda:validate_polygon({**poly,'points':circle+[circle[0]]},page))
    base = new_graph(uid(),version=2)
    record = entity('defect','x'*2000)['entity']
    record['fields']['notes'] = 'n'*128000
    ref = {'document_id':uid(),'document_sha256':'1'*64,'page':1}
    record.update(display_id='D-0001',revision=1,deleted=False,deleted_at_revision=None,
                  evidence=[{**ref,'page':i+1} for i in range(32)])
    base.update(revision=1,defects=[record])
    validate_graph(base,copy_result=False)
    record['evidence'].append(ref)
    metrics['evidence_33'] = rejected(lambda:validate_graph(base,copy_result=False))
    record['evidence'].pop()
    record['fields']['notes'] += 'x'
    metrics['notes_128001'] = rejected(lambda:validate_graph(base,copy_result=False))
    record['fields'].update(notes='',label='x'*2001)
    metrics['label_2001'] = rejected(lambda:validate_graph(base,copy_result=False))


def run(directory, metrics):
    with ExitStack() as stack:
        store = Store(directory / 'qa.sqlite3')
        docs = TakeoffDocuments(directory / 'staging')
        stack.callback(docs.close)
        service = TakeoffService(store, docs)
        dest = directory / 'browser-project.cf.json'
        dialogs = Dialogs()
        dialogs.selection = SaveSelection(str(dest), None)
        dialogs.opened = str(dest)
        library = ProjectLibrary(store, dialogs, takeoffs=service)
        stack.callback(library.close)
        state = service.open()
        sid = state['session_id']
        def command(op, **fields):
            nonlocal state
            state = service.command(sid, {'op': op, 'expected_revision': state['revision'], 'request_id': uid(), **fields})
        def physical(scope, commands):
            nonlocal state
            data = {'scope':scope, 'expected_revision':state['revision']}
            preview = service.preview_physical(sid, {**data, 'commands': commands})
            state = service.apply_physical(sid, {**data, 'request_id': uid(), 'preview_id':preview['preview_id']})

        pdf = BytesIO()
        drawing = Canvas(pdf, pagesize=(800, 600), invariant=True)
        for n in range(24):
            drawing.drawString(50, 550, f'Floor {n+1} - coordinated services and structural drawings')
            for line in range(20):
                drawing.line(20, 20+22*line, 750, 20+22*line)
            drawing.showPage()
        drawing.save()
        upload = docs.begin_upload(sid, 'Floor plans.pdf', len(pdf.getvalue()))
        docs.write_chunk(sid, upload['upload_id'], 0, pdf.getvalue())
        doc = timed(metrics,'ingest_24_page_pdf_s',lambda: docs.finish_upload(sid, upload['upload_id']))
        state = service.add_document(sid, doc, state['revision'])
        command('record_render', document_id=doc['id'], page=1, success=True, warnings=[])
        cal = uid()
        command('add_calibration', calibration={'id': cal, 'document_id':doc['id'], 'page':1,
                'name':'Level 1 grid','points':[[20,20],[120,20]],'distance_m':10,'uniform_scale':True})
        for mode in ('steel','duct','wall','slab'):
            fields = {'mark': mode.upper()+'-01', 'level':'Level 1'}
            geom = {'document_id':doc['id'],'page':1,'points':[[35,50],[135,50]]}
            if mode == 'steel':
                fields.update(section='100UC15',member_type='Beam',exposure='Re-entrant - 3 sides',
                              fire_period_min=120,critical_temperature=550,product='CAFCO 300',sides=3)
            elif mode == 'duct':
                fields.update(shape='rectangular',width_mm=600,height_mm=400,frl='120/120/120',
                              orientation='Horizontal',exposure='Internal',product='FyreWrap')
            else:
                fields.update(treatment='Board treatment',substrate='Concrete',frl='120/120/120',
                              surface_basis='wall-face' if mode=='wall' else 'slab-soffit',
                              surface_citation='Coordinated floor plan')
                geom.update(kind='polygon', points=[[35,50],[135,50],[135,90],[35,90]],exclusions=[])
            command('create_item', item={'mode':mode,'quantity':1,'fields':fields,'geometry':geom,
                    'measurement':{'method':'calibrated','calibration_id':cal},
                    'evidence':[{'document_id':doc['id'],'page':1,'note':'Confirmed on drawing'}]})
            def build_register():
                for _ in range(6 if mode in ('wall','slab') else 7):
                    sources = [i for i in state['snapshot']['items'] if i['mode'] == mode]
                    command('duplicate_items', sources=[{'item_id':i['id'],'version':i['version']} for i in sources],
                            document_id=doc['id'],page=1,point=[35,50],calibration_id=cal)
                command('update_item',item_id=sources[0]['id'],changes={'fields':{'notes':'Updated during site walkthrough'}})
            timed(metrics,mode+'_copy_and_edit_s',build_register)
        for scope in ('defect_reports','service_plans'):
            def build_physical():
                for batch in range(4):
                    commands = []
                    for row in range(25):
                        name = f'{batch+1}/{row+1}'
                        if scope == 'defect_reports':
                            defect = entity('defect', 'Defect '+name)
                            commands.append(defect)
                            barrier = entity('barrier', 'Fire wall '+name, defect_id=defect['entity']['id'])
                        else:
                            barrier = entity('barrier','Fire wall '+name)
                        commands.append(barrier)
                        for j in range(2):
                            commands.append(entity('service',f'Cable {name}/{j+1}',quantity=j+1,barrier_id=barrier['entity']['id']))
                    physical(scope,commands)
                physical(scope,[{'op':'update','entity_id':barrier['entity']['id'],'changes':{'fields':{'label':'Inspected barrier','location':'Floor 4'}}}])
            timed(metrics,scope+'_create_and_edit_s',build_physical)
        snapshot = state['snapshot']
        revision = state['revision']
        for mode, expected in [('steel',128),('duct',128),('walls_floors',128),('defect_reports',400),('service_plans',300)]:
            def export():
                if mode in ('defect_reports','service_plans'):
                    return service.export_physical(sid, 'register-xlsx', scope=mode, expected_revision=revision)[0]
                return service.export_workspace(sid,'register-xlsx',{'mode':mode,'expected_revision':revision})[0]
            content = timed(metrics,mode+'_register_xlsx_s',export)
            wb = load_workbook(BytesIO(content),read_only=True)
            try:
                actual = sum(1 for _ in wb.active.values) - 1
                assert actual == expected,(mode,actual,expected)
            finally:
                wb.close()
            metrics[mode+'_rows'] = actual
        for mode in ('steel','duct','walls_floors'):
            selected = [i['id'] for i in snapshot['items'] if i['mode'] == mode or mode == 'walls_floors' and i['mode'] in ('wall','slab')]
            payload = timed(metrics,mode+'_marked_pdf_s',lambda: service.export_workspace(sid,'marked-pdf',
                {'mode':mode,'expected_revision':revision,'item_ids':selected,'document_id':doc['id']})[0])
            pages = PdfReader(BytesIO(payload)).pages
            text = '\n'.join(page.extract_text() for page in pages)
            assert all(f'Floor {n} - coordinated services' in text for n in range(1, 25))
            metrics[mode+'_marked_pages'] = len(pages)
        for scope in ('defect_reports','service_plans'):
            export = timed(metrics,scope+'_matrix_pdf_s',lambda: service.export_physical(sid,'pdf',scope=scope,expected_revision=revision)[0])
            pages = PdfReader(BytesIO(export)).pages
            text = '\n'.join(page.extract_text() for page in pages)
            assert len(pages) > 1
            assert all(f'S-{n:04d}' in text for n in range(1,201)),scope
            metrics[scope+'_matrix_pages'] = len(pages)
            metrics[scope+'_matrix_bytes'] = len(export)
        estimate = dict(title='Takeoff volume test',project_no='PN-STRESS',client='Fixture client',site_address='Fixture site',
                        contact_name='Site manager',contact_phone='0400 000 001',contact_email='site@example.test')
        timed(metrics,'project_save_s',lambda: library.save_as({'estimate':estimate,'takeoffs':snapshot,'takeoffs_session_id':sid}))
        reopened = timed(metrics,'project_reopen_s',library.open_file)
        assert not reopened['takeoffs_issues']
        for key in ('items','physical','service_plans','documents','calibrations'):
            assert reopened['takeoffs'][key] == snapshot[key],key
        metrics['project_bytes'] = dest.stat().st_size
        metrics['companion_bytes'] = sum(p.stat().st_size for p in (directory/reopened['takeoffs']['companion_folder']).rglob('*') if p.is_file())
        # Check the 10,000-item portable-input contract separately from the 384
        # measured items driven through the audited editor commands above.
        boundary = deepcopy(snapshot)
        boundary['items'] = []
        for n in range(MAX_ITEMS):
            original = snapshot['items'][n % len(snapshot['items'])]
            item = {**original,'id':uid(),'member_ids':[uid()]}
            boundary['items'].append(item)
        timed(metrics,'measured_10000_validate_s',lambda: validate_snapshot(boundary,copy_result=False))
        boundary['items'].append(boundary['items'][0])
        metrics['measured_10001'] = rejected(lambda: validate_snapshot(boundary,copy_result=False))
        for scope in ('service_plans','defect_reports'):
            physical_boundary(scope,metrics)
        field_boundaries(metrics)


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--output-root',type=Path, help='Retain the temporary fixture and JSON timings under this directory')
    args = parser.parse_args()
    with ExitStack() as stack:
        if args.output_root:
            from tempfile import mkdtemp
            directory = Path(mkdtemp(prefix='takeoff-load-',dir=args.output_root))
        else:
            directory = Path(stack.enter_context(TemporaryDirectory()))
        print(directory, flush=True)
        metrics = {}
        try:
            run(directory,metrics)
            metrics['passed'] = True
        finally:
            (directory/'takeoff-stress.json').write_text(json.dumps(metrics, indent=2))
