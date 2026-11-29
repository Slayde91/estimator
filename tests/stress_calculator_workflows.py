"""Run realistic, increasing calculator workloads against a disposable signed-in server.

Run with the application Python: python tests/stress_calculator_workflows.py
Pass calculator names and --sizes to repeat a subset. Timings include HTTP transfer.
"""
import argparse
import base64
from io import BytesIO
from concurrent.futures import ThreadPoolExecutor
import json
import math
from pathlib import Path
import sys
import tempfile
import threading
from time import perf_counter

from openpyxl import load_workbook
from pypdf import PdfReader

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from feature_client import StaffConnection
from estimator.server import create_server
from estimator.workbook_calculators import source_model


KINDS = ('main', 'firestopping', 'ductwork', 'steel_vermiculite', 'steel_board', 'steel_intumescent')


class Workload:
    def __init__(self, server):
        self.server = server

    def request(self, label, method, path, body=None, *, expected=200, binary=False):
        connection = StaffConnection(self.server, timeout=600)
        data = None if body is None else json.dumps(body, separators=(',', ':')).encode()
        started = perf_counter()
        try:
            connection.request(method, path, data, {'Content-Type': 'application/json'})
            response = connection.getresponse()
            content = response.read()
        finally:
            connection.close()
        metric = dict(action=label, seconds=round(perf_counter() - started, 3),
                      sent=len(data or b''), received=len(content), status=response.status)
        print(json.dumps(metric), flush=True)
        assert response.status == expected, (label, content[:800])
        return content if binary else json.loads(content)

    def main_estimate(self, sizes):
        base = self.request('estimate base', 'POST', '/api/calculate', {})
        defaults = base['inputs']
        bootstrap = self.request('estimate rates', 'GET', '/api/bootstrap')
        team = next(r['name'] for r in bootstrap['catalog']['rate_groups']['labour_rates']
                    if r['name'].casefold() != 'n/a')
        header = {'B8': 12, 'D4': team}
        sizes = sorted({min(n, 100) for n in sizes} | {1})
        summaries = []
        for n in [0, *sizes]:
            lines = [{'id': f'zone-{i+1}', 'source_row': 20,
                      'inputs': {'B': 15, **{k:defaults[k + '20'] for k in 'CDE'}}} for i in range(n)]
            body = {'inputs': header, 'work_items': lines}
            out = self.request(f'estimate {n} extra lines', 'POST', '/api/calculate', body)
            assert len(out['work_items']) == n and not out['errors'], out['errors']
            summaries.append(out['summary'])
            if n > 1:
                for key in ['material', 'labour', 'days']:
                    first, second = [item[key] for item in summaries[:2]]
                    assert math.isclose(out['summary'][key], first + n * (second - first), rel_tol=1e-9, abs_tol=1e-8)
        saved = self.request('estimate save', 'POST', '/api/quotes', {**body, 'title': 'Tower A estimate'}, expected=201)
        opened = self.request('estimate reopen', 'GET', '/api/quotes/' + saved['id'])
        assert opened['work_items'] == lines
        assert opened['result']['summary'] == out['summary']
        doc = self.request('estimate PDF', 'GET', '/api/quotes/' + saved['id'] + '/report.pdf', binary=True)
        assert len(PdfReader(BytesIO(doc)).pages) >= 1
        if sizes[-1] == 100:
            invalid = {**body, 'work_items': lines + [dict(lines[0], id='overflow')]}
            self.request('estimate one over limit', 'POST', '/api/calculate', invalid, expected=400)

    def firestopping(self, sizes, exports, editors):
        spec = self.request('firestopping definition', 'GET', '/api/penetration')
        choices = {f['column']:f.get('options', []) for f in spec['row_fields']}
        for n in sizes:
            rows = [{'id': f'penetration-{i+1}', 'inputs': {
                'T': f'Riser {i+1}', 'O': 2 + i % 3,
                **{key:choices[key][0] for key in ('M', 'N') if choices[key]},
                'W': choices['W'][0], 'X': choices['X'][0], 'AB': choices['AB'][0],
                'AW': 600, 'AX': 450, 'AY': 1, 'AC': 0.5, 'AH': 0.25, 'AI': 25, 'AJ': 12}}
                    for i in range(n)]
            body = {'draft': {'globals': {}, 'rows': rows}}
            out = self.request(f'firestopping {n} lines', 'POST', '/api/penetration/calculate', body)
            assert [r['id'] for r in out['rows']] == [r['id'] for r in rows]
            assert not out['errors'], out['errors'][:3]
            assert out['summary']['materials'] > 0 and out['summary']['labour_hours'] > 0
        if editors:
            self.parallel_edits(body['draft'], editors)
        if exports:
            xlsx = self.request('firestopping XLSX', 'POST', '/api/penetration/register.xlsx', body, binary=True)
            with BytesIO(xlsx) as stream:
                book = load_workbook(stream, read_only=True, data_only=True)
                values = list(book['Schedule'].values)
                assert values[-1][0] == n and len(values) >= n
                book.close()
            pdf = self.request('firestopping PDF', 'POST', '/api/penetration/report.pdf', body, binary=True)
            reader = PdfReader(BytesIO(pdf))
            assert str(n) in reader.pages[-1].extract_text().split()
            print(json.dumps({'firestopping_pdf_pages': len(reader.pages)}), flush=True)
        package = self.request('firestopping project export', 'POST', '/api/project/export',
                               {'estimate': {'title': 'Tower A firestopping'}, 'penetration': body}, binary=True)
        loaded = self.request('firestopping project reopen', 'POST', '/api/project/import',
                              {'filename': 'tower-a.cf.json', 'content_base64': base64.b64encode(package).decode()})
        reloaded = loaded['estimate']['result']['firestopping']['result']
        assert reloaded['draft'] == out['draft'] and reloaded['summary'] == out['summary']
        if sizes[-1] == spec['capacity']:
            invalid = {'draft': {'globals': {}, 'rows': rows + [dict(rows[0], id='overflow')]}}
            self.request('firestopping one over limit', 'POST', '/api/penetration/calculate', invalid, expected=400)

    def parallel_edits(self, draft, editors):
        # Each estimator opens a different zone and edits its quantities. Check
        # the responses against those same drafts run without competing work.
        projects = []
        for number in range(1, editors + 1):
            rows = [
                {'id': f'zone-{number}-{index}', 'inputs': {**row['inputs'], 'O': number + index % 3}}
                for index, row in enumerate(draft['rows'][:200])
            ]
            body = {'draft': {'globals': draft['globals'], 'rows': rows}}
            reference = self.request(f'editor {number} reference', 'POST', '/api/penetration/calculate', body)
            projects.append((body, reference['summary']))

        def recalculate(number, body, expected_summary):
            result = self.request(f'concurrent editor {number}', 'POST', '/api/penetration/calculate', body)
            assert result['summary'] == expected_summary
            assert [row['id'] for row in result['rows']] == [row['id'] for row in body['draft']['rows']]

        with ThreadPoolExecutor(max_workers=editors) as workers:
            futures = [workers.submit(recalculate, i, body, summary) for i, (body, summary) in enumerate(projects, 1)]
            for completed in futures:
                completed.result()

    def workbook(self, kind, sizes, exports):
        path = '/api/calculators/' + kind
        model = source_model(kind)
        schedule = model['schedule']
        sheet, first = schedule['sheet'], schedule['first_row']
        for n in sizes:
            cells = {}
            for i in range(n):
                ref = f'Zone {i+1:04}'
                row = {
                    'ductwork': {'B': '250x250', 'C': 'CAFCO 300', 'D': 3 + i % 6, 'E': '120/120/120',
                                'F': 1, 'G': 0, 'H': 'External', 'I': 'Horizontal', 'DA': ref, 'CM': 1 + i % 4},
                    'steel_vermiculite': {'A': ref, 'B': 'CAFCO 300', 'C': 'Re-entrant - 3 sides',
                                        'D': 620, 'E': 'Section', 'F': '410UB54', 'H': 120, 'I': 3 + i % 5, 'J': 2},
                    'steel_board': {'A': ref, 'B': 'Tower A', 'C': 'PROMATECT-XS', 'D': '200UC46',
                                  'F': 4 + i % 6, 'G': 4, 'H': 120, 'I': 'Column', 'J': 550, 'M': 'Standard',
                                  'O': 'Auto', 'P': 'Published first', 'Q': 'Standard box', 'CJ': 2},
                    'steel_intumescent': {'A': ref, 'B': 'Nullifire SC902', 'C': 'I/H beam - 3 sides',
                                        'D': 550, 'E': 'A/V', 'G': 100, 'H': 60, 'L': 15 + i % 6},
                }[kind]
                cells.update({f'{k}{first+i}':v for k, v in row.items()})
            inputs = {sheet:cells}
            rows = list(range(first, first + n))
            body = {'inputs': inputs, 'schedule_rows': rows}
            saved = self.request(f'{kind} save {n}', 'PUT', path + '/state', body)
            opened = self.request(f'{kind} reopen {n}', 'GET', path)
            assert opened['inputs'] == saved['inputs'] and opened['schedule_rows'] == rows
            page = self.request(f'{kind} last window {n}', 'POST', path + '/worksheet',
                                {'sheet': sheet, 'inputs': inputs,
                                 'schedule_view': {'rows': rows, 'offset': max(0, n - 12), 'limit': 12}})
            assert page['schedule_view']['total_rows'] == n
            assert not page['required_review_rows'], page['required_review_rows'][:2]
        if kind == 'steel_vermiculite':
            for perimeter in (1.36, 2.75, 5.5):
                factor = self.request(f'section factor {perimeter}', 'POST', path + '/calculate',
                                      {'sheet': 'SETTINGS', 'start_row': 346, 'row_count': 15,
                                       'inputs': {**inputs, 'SETTINGS': {'D346': perimeter, 'D347': 6880, 'D348': 54}}})
                values = [c.get('value') for row in factor['rows'] for c in row['cells']]
                assert any(isinstance(v, (float, int)) and math.isclose(v, perimeter / .00688, rel_tol=1e-6) for v in values)
        if exports:
            for suffix in ('register.xlsx', 'report.pdf'):
                data = self.request(kind + ' ' + suffix, 'POST', path + '/' + suffix, {'inputs': inputs}, binary=True)
                if suffix.endswith('xlsx'):
                    book = load_workbook(BytesIO(data), read_only=True, data_only=True)
                    records = list(book['Schedule'].values)
                    assert [r[0] for r in records[5:]] == list(range(1, n + 1))
                    identity_column = records[4].index('Location' if kind == 'ductwork' else 'Mark')
                    assert [r[identity_column] for r in records[5:]] == [f'Zone {i:04}' for i in range(1, n + 1)]
                    book.close()
                else:
                    reader = PdfReader(BytesIO(data))
                    assert len(reader.pages) >= 1
                    print(json.dumps({kind + '_pdf_pages': len(reader.pages)}), flush=True)
        if first + n - 1 == schedule['last_row']:
            self.request(kind + ' one over limit', 'PUT', path + '/state',
                         {**body, 'schedule_rows': rows + [first + n]}, expected=400)
            current = self.request(kind + ' retained after rejection', 'GET', path)
            assert current['inputs'] == opened['inputs']


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--kinds', nargs='+', choices=KINDS, default=KINDS)
    parser.add_argument('--sizes', type=int, nargs='+', default=[10, 100, 1000])
    parser.add_argument('--no-exports', action='store_true')
    parser.add_argument('--concurrent-editors', type=int, choices=range(5), default=3)
    args = parser.parse_args()
    sizes = sorted(set(args.sizes))
    if not all(1 <= n <= 1000 for n in sizes):
        parser.error('Supported workload sizes range from 1 to 1000.')
    runtime = Path(__file__).resolve().parents[1] / '.runtime'
    runtime.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='calculator-load-', dir=runtime) as folder:
        server = create_server(0, Path(folder) / 'load.sqlite3', library_directory=Path(folder) / 'library')
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        client = Workload(server)
        try:
            for kind in args.kinds:
                if kind == 'main':
                    client.main_estimate(sizes)
                elif kind == 'firestopping':
                    client.firestopping(sizes, not args.no_exports, args.concurrent_editors)
                else:
                    client.workbook(kind, sizes, not args.no_exports)
        finally:
            server.shutdown()
            server.server_close()
            worker.join()


if __name__ == '__main__':
    main()
