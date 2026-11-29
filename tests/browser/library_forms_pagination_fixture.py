"""Disposable paginated libraries and form registers for browser acceptance."""
from copy import deepcopy
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from threading import Thread

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / 'tests')]

from estimator.forms import Forms
from feature_server import create_server
from test_firestopping_library import editable_library
from test_forms import entry, template


def main():
    parent = ROOT / '.runtime/browser-qa'
    parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=parent, prefix='pagination-') as temp:
        folder = Path(temp)
        library = folder / 'references'
        source = editable_library(library, complete_entries=True)
        source['links'] = []
        for kind, catalog in source['libraries'].items():
            prototype = catalog['items'][0]
            catalog['items'] = []
            for number in range(1, 204):
                row = deepcopy(prototype)
                marker = 'Needle' if number % 10 == 0 else 'Row'
                row.update(id=f'{kind}-{number:03}', title=f'{kind} {marker} {number:03}')
                if kind == 'penetration':
                    row['library_id'] = f'FL-ID-{number:03}'
                else:
                    row['fields'].append({'label': 'Service Size / Configuration',
                                          'value': f'Fixture {marker} {number:03}'})
                catalog['items'].append(row)
        (library / 'library.json').write_text(json.dumps(source), encoding='utf-8')

        user = {'id': 'pagination-author', 'name': 'Test author', 'role': 'admin'}
        forms = Forms(folder / 'qa-forms.sqlite3', lambda: [user], lambda: {})
        for number in range(1, 54):
            marker = 'Needle' if number % 10 == 0 else 'Row'
            saved = forms.save_template(user, template(name=f'Inspection {marker} {number:03}'))
            forms.save_entry(user, entry(saved, {'site': 'Test site'}, status='submitted'))

        while True:
            with create_server(0, folder / 'qa.sqlite3', library_directory=library) as server:
                runner = Thread(target=server.serve_forever, daemon=True)
                runner.start()
                print(json.dumps({'port': server.server_port, 'browserProfile': str(folder / 'chromium')}), flush=True)
                try:
                    if sys.stdin.readline().strip() != 'reopen':
                        return
                finally:
                    server.shutdown()
                    runner.join()


if __name__ == '__main__':
    main()
