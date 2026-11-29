"""Download and verify both whole-project reports with five 1,000-line schedules."""
import json
import re
import sys
from argparse import ArgumentParser
from io import BytesIO
from pathlib import Path

from pypdf import PdfReader

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from estimator.workbook_calculators import source_model
from stress_calculator_workflows import Workload
from test_certification_http import CertificationHTTPTests
from test_quote_schedule_layout import calculators


def populated_project(client):
    captures = calculators()
    for kind, capture in captures.items():
        schedule = source_model(kind)['schedule']
        first, sheet = schedule['first_row'], schedule['sheet']
        template = {}
        for address, value in capture['inputs'][sheet].items():
            column, row = re.fullmatch(r'([A-Z]+)(\d+)', address).groups()
            if int(row) == first:
                template[column] = value
        assert template, kind
        cells = {}
        for index in range(1000):
            cells.update({f'{column}{first + index}': value for column, value in template.items()})
            if kind != 'ductwork':
                cells[f'A{first + index}'] = f'Zone-{index + 1:04d}'
        capture['inputs'] = {sheet: cells}
    definition = client.request('firestopping choices', 'GET', '/api/penetration')
    choices = {field['column']: field.get('options', []) for field in definition['row_fields']}
    fire_inputs = {key: choices[key][0] for key in ('M', 'N', 'W', 'X', 'AB')}
    fire_inputs.update(AW=600, AX=450, AY=1, AC=0.5, AH=0.25, AI=25, AJ=12, O=2)
    fire_rows = [{'id': f'riser-{i+1}', 'inputs': {**fire_inputs, 'T': f'Level {i // 20 + 1}'}}
                 for i in range(1000)]
    return {'calculators': captures, 'penetration': {'globals': {}, 'rows': fire_rows},
            'project_details': {'project_no': 'MIXED-5000'}}


def run(output):
    output.mkdir(parents=True, exist_ok=True)
    fixture = CertificationHTTPTests()
    fixture.setUp()
    try:
        client = Workload(fixture.server)
        body = populated_project(client)
        for name in ('full-schedule', 'full-product-summary'):
            payload = client.request(name, 'POST', f'/api/project/{name}.pdf', body, binary=True)
            (output / f'{name}.pdf').write_bytes(payload)
            reader = PdfReader(BytesIO(payload))
            sections = [entry for entry in reader.outline if not isinstance(entry, list)]
            titles = [entry.title for entry in sections]
            assert titles == ['Steel spray', 'Steel board', 'Ductwork', 'Steel intumescent', 'Firestopping']
            starts = [reader.get_destination_page_number(entry) for entry in sections]
            for title, first, end in zip(titles, starts, [*starts[1:], len(reader.pages)]):
                text = ' '.join(page.extract_text() for page in reader.pages[first:end])
                assert text.strip(), title
                if name == 'full-schedule':
                    assert re.search(r'\b(?:1000|1,000)\b', text), title
                    if title.startswith('Steel'):
                        # Narrow identifier cells wrap across multiple physical lines.
                        compact = ''.join(text.split())
                        missing = [i for i in range(1, 1001) if f'Zone-{i:04d}' not in compact]
                        assert not missing, (title, missing[:5])
            print(json.dumps({'kind': name, 'pages': len(reader.pages),
                              'bytes': len(payload), 'sections': titles}), flush=True)
    finally:
        fixture.tearDown()


if __name__ == '__main__':
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('output', type=Path)
    run(parser.parse_args().output)
