"""Exercise real issue/download routes at normal and maximum supported row counts.

Run from the app checkout: python tests/stress_document_downloads.py OUTPUT_DIR
The HTTP fixture creates an isolated database, library and signed-in account.
"""
import json
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
import sys
from time import perf_counter
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from pypdf import PdfReader

from test_certification_http import CertificationHTTPTests
from test_pdf_download_covers import signed_options
from test_pdf_download_covers_http import issue_fields


def check_pdf(payload, path, markers):
    pages = PdfReader(BytesIO(payload)).pages
    content = '\n'.join(page.extract_text() for page in pages)
    missing = [marker for marker in markers if marker not in content]
    if missing:
        raise AssertionError(f"{path.name}: missing {missing[:5]}")
    path.write_bytes(payload)
    return len(pages)


def parallel_downloads(fixture, workspace, output):
    """Four separate drafts are issued while a fifth request reads the project."""
    from threading import Barrier

    requests = []
    for index, kind in enumerate(('purchase_order', 'invoice', 'purchase_order', 'invoice')):
        fields = issue_fields(kind, None)
        markers = [f"B{index}R{i:03}" for i in range(250)]
        rows = [dict(description=marker, quantity='2', unit_price='12.50') for marker in markers]
        if kind == 'invoice':
            fields['invoice']['rows'] = [dict(row, line_id=str(uuid4())) for row in rows]
        else:
            fields['lines'] = rows
        document = fixture.json('POST', '/api/commercial/save', dict(kind=kind, workspace_id=workspace,
                                id=str(uuid4()), version=0, status='Draft', fields=fields, estimates=[]))
        requests.append((dict(kind=kind, workspace_id=workspace, id=document['id'], version=document['version'],
                              request_id=str(uuid4()), estimates=[]), markers))
    barrier = Barrier(len(requests) + 1, timeout=30)

    def issue(request):
        body, markers = request
        barrier.wait()
        start = perf_counter()
        status, _, payload = fixture.request('POST', '/api/commercial/issue', body)
        seconds = round(perf_counter() - start, 3)
        assert status == 200, (status, payload[:250])
        return payload, markers, seconds

    start = perf_counter()
    with ThreadPoolExecutor(max_workers=len(requests)) as pool:
        future = [pool.submit(issue, item) for item in requests]
        barrier.wait()
        start_list = perf_counter()
        listed = fixture.json('GET', '/api/commercial/state?workspace=' + workspace)
        list_seconds = round(perf_counter() - start_list, 3)
        assert {item[0]['id'] for item in requests} <= {doc['id'] for doc in listed['documents']}
        outputs = [task.result() for task in future]
    elapsed = round(perf_counter() - start, 3)
    for index, (payload, markers, _) in enumerate(outputs):
        check_pdf(payload, output / f"parallel-{index}.pdf", [*markers, '6,875.00'])
        retry = fixture.request('POST', '/api/commercial/issue', requests[index][0])
        assert retry[0] == 200 and retry[2] == payload
    return dict(scenario='four concurrent 250-line downloads', seconds=elapsed,
                document_seconds=[item[2] for item in outputs], list_seconds=list_seconds)


def run(output, waves):
    output.mkdir(parents=True, exist_ok=True)
    fixture = CertificationHTTPTests()
    fixture.setUp()
    results = []
    try:
        workspace = fixture.created_workspace()['workspace_id']
        saved_quote = None
        for kind, count, tall in [
            ('quote', 20, False), ('quote', 150, False), ('quote', 500, False),
            ('work_order', 0, False), ('purchase_order', 500, False),
            ('invoice', 500, False), ('swms', 200, False),
            ('purchase_order', 1, True), ('quote', 1, True)
        ]:
            fields = issue_fields(kind, saved_quote)
            markers = [f"REF{i:04}" for i in range(count)]
            rows = [dict(description=f"{m} Install and record service at level {i % 20 + 1}.",
                         quantity='2', unit_price='12.50') for i, m in enumerate(markers)]
            if tall:
                # A legitimate multiline item copied from a floor-by-floor schedule.
                rows[0]['description'] += '\n' + '\n'.join(
                    f"Room {i:03} inspect and record completion." for i in range(130))
                markers += [f"Room {i:03}" for i in range(130)]
            if kind == 'swms':
                fields['additional_steps'] = True
                fields['additional_rows'] = [
                    dict(job_step=m, hazards='Restricted access', initial_risk='2',
                         controls='Confirm scheduled access with the supervisor.',
                         residual_risk='3', responsible='Site supervisor') for m in markers]
                fields['consultation'] = [
                    dict(fields['consultation'][0], name=f"Worker {i:03}") for i in range(100)]
                markers += ['Worker 000', 'Worker 099']
            elif kind == 'invoice':
                fields['invoice']['rows'] = [dict(row, line_id=str(uuid4())) for row in rows]
            elif kind == 'work_order':
                fields['order']['description'] = 'Inspect floor 12 risers and record handover.'
                markers = ['Inspect floor 12 risers']
            else:
                fields['lines'] = rows
            if kind in ('quote', 'purchase_order', 'invoice') and not tall:
                markers.append(f'{count * 27.50:,.2f}')
            prefix = '/api/swms' if kind == 'swms' else '/api/commercial'
            save_body = dict(workspace_id=workspace, id=str(uuid4()), version=0, status='Draft', fields=fields)
            issue = dict(workspace_id=workspace, id=save_body['id'], request_id=str(uuid4()))
            if kind != 'swms':
                save_body.update(kind=kind, estimates=[])
                issue.update(kind=kind, estimates=[])
            saved = fixture.json('POST', prefix + '/save', save_body)
            if kind == 'quote':
                saved_quote = saved
            issue['version'] = saved['version']
            label = f"{kind}-{count}" + ('-multiline' if tall else '')
            start = perf_counter()
            status, headers, pdf = fixture.request('POST', prefix + '/issue', issue)
            seconds = round(perf_counter() - start, 3)
            if status != 200:
                raise AssertionError(f"{label} returned HTTP {status}: {pdf[:350]!r}")
            assert headers['Content-Type'].startswith('application/pdf')
            start = perf_counter()
            retry_status, _, retry = fixture.request('POST', prefix + '/issue', issue)
            retry_seconds = round(perf_counter() - start, 3)
            assert retry_status == 200 and retry == pdf
            pages = check_pdf(pdf, output / (label + '.pdf'), markers)
            result = dict(scenario=label, pages=pages, size=len(pdf), seconds=seconds, replay_seconds=retry_seconds)
            results.append(result)
            print(result, flush=True)

        scope = '?workspace=' + workspace
        fields = {**fixture.fields, 'statement_of_compliance':
                  ('Level handover and inspection evidence. ' * 196) + 'Final inspection recorded.'}
        document = fixture.json('POST', '/api/certifications' + scope,
                                {'fields': fields, 'options': signed_options()}, expected=201)
        for revision in range(1, 4):
            marker = f"Certificate revision {revision}"
            fields['project'] = marker
            start = perf_counter()
            new = fixture.json('POST', '/api/certifications/' + document['id'] + '/revisions' + scope,
                               dict(fields=fields, expected_version=document['version'], request_id=str(uuid4())),
                               expected=201)
            document = new['document']
            url = new['revision']['pdf_url']
            status, _, pdf = fixture.request('GET', url)
            seconds = round(perf_counter() - start, 3)
            assert status == 200 and new['revision']['revision'] == revision
            pages = check_pdf(pdf, output / f"certificate-{revision}.pdf", [marker, 'Final inspection recorded.'])
            if revision == 1:
                first_url, first_pdf = url, pdf
            assert fixture.request('GET', first_url)[2] == first_pdf
            results.append(dict(scenario=marker, size=len(pdf), pages=pages, seconds=seconds))
        for wave in range(waves):
            destination = output / f"parallel-{wave + 1}"
            destination.mkdir(exist_ok=True)
            result = parallel_downloads(fixture, workspace, destination)
            results.append(dict(result, wave=wave + 1))
            print(results[-1], flush=True)
    finally:
        fixture.tearDown()
        (output / 'results.json').write_text(json.dumps(results, indent=2), encoding='utf-8')


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    parser.add_argument('--waves', type=int, default=1, help='Groups of four concurrent document downloads')
    args = parser.parse_args()
    run(args.output, args.waves)
