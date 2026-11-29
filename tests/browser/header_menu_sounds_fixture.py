"""A random-port app with private disposable data for header audio checks."""
import argparse
import json
from pathlib import Path
import sys
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT), str(ROOT / 'tests')]
from feature_server import create_server
from estimator.native_dialogs import SaveSelection
from test_reference_library import sample_library

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--directory', required=True)
    args = parser.parse_args()
    directory = Path(args.directory).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    class Dialogs:
        attempts = 0
        def choose_save(self, initial_directory, filename):
            self.attempts += 1
            return None if self.attempts == 1 else SaveSelection(str(directory / 'audio-project.cf.json'), None)

    with patch('estimator.download_files.standard_downloads_directory', return_value=directory / 'native-downloads'):
        library = directory / 'references'
        sample_library(library)
        server = create_server(0, directory / 'audio-fixture.sqlite3', project_dialogs=Dialogs(), library_directory=library)
        print(json.dumps({'port': server.server_port, 'directory': str(directory)}), flush=True)
        try:
            server.serve_forever()
        finally:
            server.server_close()
