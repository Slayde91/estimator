"""Private companion evidence must never enter the public distribution."""
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

from scripts import build


class TakeoffDistributionTests(unittest.TestCase):
    def test_companion_folders_are_excluded_even_below_packaged_directories(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ('README.md', 'requirements.txt', 'Start-Estimator.cmd', 'Start-Estimator.ps1',
                         'scripts/install_reference_library.py', 'scripts/build_language_catalog.py',
                         'scripts/local_estimator_health.ps1',
                         'scripts/install_library_replicas.py', 'docs/LIBRARY_REPLICAS.md',
                         'scripts/import_boss_matrix.py', 'docs/BOSS_MATRIX_IMPORT.md',
                         'docs/TAKEOFFS.md', 'docs/LANGUAGES.md', 'docs/PERLIFOC_ASSESSMENT.md', 'docs/NULLIFIRE_SC902.md', 'docs/FIRETEX_ASSESSMENTS.md',
                          'docs/CALCULATOR_REPORT_UPDATES.md', 'docs/MONOKOTE_DUCT_ASSESSMENT.md',
                          'docs/FIREFLY_REFERENCE_REVIEW.md',
                          'docs/FIREFLY_TECHNICAL_REVIEW.md',
                          'docs/TAKEOFFS_VISUAL_SEARCH.md', 'docs/LOCAL_OCR_TEXT_LAYERS.md',
                          'scripts/import_promat_spray_assessments.py', 'requirements-import.txt',
                         'scripts/build_postal_streets.py', '.env.example',
                         'docs/PRODUCTION_READINESS.md', 'docs/PRODUCTION_ENVIRONMENT.md',
                         'docs/CRM.md', 'docs/WINDOWS_INSTALLER.md',
                         'estimator/__init__.py', 'static/takeoffs.js', 'data/public.json'):
                path = root / name; path.parent.mkdir(parents=True, exist_ok=True); path.write_text('')
            for name in ('estimator', 'static', 'data'):
                private = root / name / '.ceasefire-evidence' / 'project-id' / 'original.pdf'
                private.parent.mkdir(parents=True); private.write_bytes(b'synthetic private evidence')
            private_files = ('static/.env.local', 'data/saved.cf.json', 'data/archive.sqlite3',
                             'data/archive.sqlite3-wal', 'data/project.xlsx', 'estimator/release.key')
            for name in private_files:
                (root / name).write_bytes(b'fixture')
            with patch.object(build, 'ROOT', root):
                build.main()
            with zipfile.ZipFile(root / 'dist' / 'ceasefire-estimator.zip') as archive:
                names = archive.namelist()
                self.assertFalse(set(names).intersection(private_files))
                for name in ('.env.example', 'docs/PRODUCTION_READINESS.md', 'docs/PRODUCTION_ENVIRONMENT.md',
                             'docs/CRM.md', 'docs/WINDOWS_INSTALLER.md'):
                    self.assertIn(name, names)
                self.assertIn('static/takeoffs.js', names)
                self.assertIn('docs/TAKEOFFS.md', names)
                self.assertIn('docs/LANGUAGES.md', names)
                self.assertIn('docs/PERLIFOC_ASSESSMENT.md', names)
                self.assertIn('docs/NULLIFIRE_SC902.md', names)
                self.assertIn('docs/FIRETEX_ASSESSMENTS.md', names)
                self.assertIn('docs/CALCULATOR_REPORT_UPDATES.md', names)
                self.assertIn('docs/MONOKOTE_DUCT_ASSESSMENT.md', names)
                self.assertIn('docs/FIREFLY_REFERENCE_REVIEW.md', names)
                self.assertIn('docs/FIREFLY_TECHNICAL_REVIEW.md', names)
                self.assertIn('scripts/import_promat_spray_assessments.py', names)
                self.assertIn('requirements-import.txt', names)
                self.assertIn('scripts/build_language_catalog.py', names)
                self.assertIn('scripts/local_estimator_health.ps1', names)
                self.assertIn('scripts/install_library_replicas.py', names)
                self.assertIn('docs/LIBRARY_REPLICAS.md', names)
                self.assertIn('scripts/import_boss_matrix.py', names)
                self.assertIn('docs/BOSS_MATRIX_IMPORT.md', names)
                self.assertFalse(any('.ceasefire-evidence' in name for name in names))
            output = root / 'dist' / 'ceasefire-estimator.zip'
            previous = output.read_bytes()
            self.assertFalse(list(root.rglob('__pycache__')))
            (root / 'estimator/__init__.py').write_text('def incomplete(')
            with patch.object(build, 'ROOT', root), self.assertRaises(SyntaxError):
                build.main()
            self.assertEqual(output.read_bytes(), previous)
            self.assertEqual(list(output.parent.iterdir()), [output])

    @unittest.skipUnless(shutil.which('git'), 'Git is required for release packaging')
    def test_release_uses_committed_bytes_and_refuses_a_dirty_checkout(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in (*build.EXTRAS, 'estimator/example.py', 'data/public.json', 'static/example.css'):
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text('')
            (root / '.gitignore').write_text('dist/\nlocal-only.json\n')
            (root / '.gitattributes').write_bytes(b'*.css text eol=crlf\n')
            (root / 'static/example.css').write_bytes(b'body {}\r\n')
            (root / 'data/saved-project.cf.json').write_bytes(b'{}')
            (root / 'data/local-only.json').write_text('synthetic private data')
            git = ['git', '-C', str(root), '-c', 'user.name=Build Test', '-c', 'user.email=build@example.invalid',
                   '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + str(root / 'no-hooks')]
            for command in (['init', '--quiet'], ['add', '.'], ['commit', '--quiet', '-m', 'Packaging fixture']):
                subprocess.run(git + command, check=True, capture_output=True)
            with patch.object(build, 'ROOT', root):
                build.main(release=True)
                output = root / 'dist' / 'ceasefire-estimator.zip'
                previous = output.read_bytes()
                with zipfile.ZipFile(output) as archive:
                    self.assertNotIn('data/local-only.json', archive.namelist())
                    self.assertNotIn('data/saved-project.cf.json', archive.namelist())
                    self.assertIn('data/public.json', archive.namelist())
                    self.assertEqual(archive.read('static/example.css'), b'body {}\n')
                build.main(release=True)
                self.assertEqual(output.read_bytes(), previous)
                (root / 'static/example.css').write_text('body { color: navy; }')
                with self.assertRaisesRegex(ValueError, 'clean'):
                    build.main(release=True)
                self.assertEqual(output.read_bytes(), previous)

    def test_release_detects_a_checkout_change_during_packaging(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / 'dist' / 'ceasefire-estimator.zip'
            output.parent.mkdir()
            output.write_bytes(b'prior artifact')
            with patch.object(build, 'ROOT', root), patch.object(build, 'clean_revision', side_effect=('before', 'after')), \
                    patch.object(build, 'committed_sources', return_value=((name, b'') for name in build.EXTRAS)):
                with self.assertRaisesRegex(ValueError, 'changed during'):
                    build.main(release=True)
            self.assertEqual(list(output.parent.iterdir()), [output])
            self.assertEqual(output.read_bytes(), b'prior artifact')


if __name__ == '__main__':
    unittest.main()
