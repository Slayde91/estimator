"""Certificate and evidence dependencies are available in both server modes."""
from pathlib import Path
import subprocess
import sys
import textwrap
import unittest

ROOT = Path(__file__).resolve().parents[1]


class SharedPdfDependencyTests(unittest.TestCase):
    def test_certification_cold_start_never_imports_takeoffs(self):
        # A fresh interpreter catches imports that a prior full-mode test could have cached.
        source = textwrap.dedent('''
            import builtins
            from pathlib import Path
            import tempfile

            original_import = builtins.__import__
            def standard_import(name, *args, **kwargs):
                if any(part.startswith('takeoff') for part in name.split('.')):
                    raise AssertionError('Standard Certification imported ' + name)
                return original_import(name, *args, **kwargs)
            builtins.__import__ = standard_import
            from estimator.certification import CertificationService
            from estimator.certification_projects import CertificationProjects
            from estimator.storage import Store
            with tempfile.TemporaryDirectory() as directory:
                projects = CertificationProjects(CertificationService(Store(Path(directory) / 'state.sqlite3')))
                workspace = projects.new()
                assert workspace['items'] == []
                assert workspace['snapshot']['document_count'] == 0
            print('Certification cold start preserves the standard edition boundary')
        ''')
        result = subprocess.run([sys.executable, '-c', source], cwd=ROOT,
                                capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn('preserves the standard edition boundary', result.stdout)

    def test_takeoff_evidence_helpers_keep_their_shared_exports(self):
        from estimator import evidence_files, takeoff_documents
        for name in ('HASH', '_digest', '_directory', '_hash_stream', '_identity',
                     '_linked', '_open_regular', '_verified'):
            self.assertIs(getattr(takeoff_documents, name), getattr(evidence_files, name), name)

if __name__ == '__main__':
    unittest.main()
