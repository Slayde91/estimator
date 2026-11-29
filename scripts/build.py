"""Build a deterministic source distribution with the bundled application data."""

import argparse
from hashlib import sha256
import os
from pathlib import Path
import stat
import subprocess
from tempfile import NamedTemporaryFile
import zipfile

ROOT = Path(__file__).resolve().parent.parent
TREES = ('estimator', 'static', 'data')
EXTRAS = (
    'README.md', 'requirements.txt', 'Start-Estimator.cmd', 'Start-Estimator.ps1',
    'scripts/install_reference_library.py', 'scripts/local_estimator_health.ps1',
    'scripts/install_library_replicas.py', 'scripts/import_boss_matrix.py',
    'docs/BOSS_MATRIX_IMPORT.md', 'docs/LIBRARY_REPLICAS.md', 'docs/TAKEOFFS.md', 'docs/LANGUAGES.md',
    'docs/PERLIFOC_ASSESSMENT.md', 'docs/NULLIFIRE_SC902.md', 'docs/FIRETEX_ASSESSMENTS.md',
    'docs/CALCULATOR_REPORT_UPDATES.md', 'docs/MONOKOTE_DUCT_ASSESSMENT.md',
    'docs/FIREFLY_REFERENCE_REVIEW.md', 'docs/FIREFLY_TECHNICAL_REVIEW.md',
    'docs/TAKEOFFS_VISUAL_SEARCH.md', 'docs/LOCAL_OCR_TEXT_LAYERS.md',
    'scripts/import_promat_spray_assessments.py', 'requirements-import.txt',
    'scripts/build_language_catalog.py', 'scripts/build_postal_streets.py',
    '.env.example', 'docs/PRODUCTION_ENVIRONMENT.md', 'docs/PRODUCTION_READINESS.md',
    'docs/CRM.md', 'docs/WINDOWS_INSTALLER.md',
)
PRIVATE_SUFFIXES = ('.cf.json', '.sqlite', '.sqlite3', '.db', '-wal', '-shm', '-journal',
                    '.env', '.pem', '.key', '.pfx', '.p12', '.jks', '.kdbx', '.log', '.bak',
                    '.pdf', '.xlsx', '.xlsm', '.csv', '.pyc', '.pyo', '.tmp', '~')


def publishable(name):
    if name in EXTRAS or name == 'data/default-pricing.xlsx':
        return True
    parts = name.casefold().split('/')
    return (parts[0] in TREES and not any(part.startswith('.') or part == '__pycache__' for part in parts)
            and not parts[-1].endswith(PRIVATE_SUFFIXES))


def linked(path):
    info = path.lstat()
    return stat.S_ISLNK(info.st_mode) or bool(getattr(info, 'st_file_attributes', 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def working_sources():
    paths = []
    for tree in TREES:
        if linked(ROOT / tree):
            raise ValueError('Application source folders must be ordinary directories.')
        for folder, directories, files in os.walk(ROOT / tree, followlinks=False):
            base = Path(folder)
            directories[:] = [d for d in directories if not d.startswith('.') and d != '__pycache__' and not linked(base / d)]
            for file in files:
                path = base / file
                if publishable(path.relative_to(ROOT).as_posix()) and not linked(path) and path.is_file():
                    paths.append(path)
    for path in sorted(paths) + [ROOT / name for name in EXTRAS]:
        relative = path.relative_to(ROOT)
        if any(linked(ROOT / part) for part in (relative, *relative.parents) if part.parts):
            raise ValueError('Source distribution files must use ordinary paths.')
        yield relative.as_posix(), path.read_bytes()


def clean_revision():
    if subprocess.check_output(['git', '-C', str(ROOT), 'status', '--porcelain', '--untracked-files=normal']):
        raise ValueError('Release packaging requires a clean, reviewed Git checkout.')
    return subprocess.check_output(['git', '-C', str(ROOT), 'rev-parse', '--verify', 'HEAD'], text=True).strip()


def committed_sources(revision):
    # Read original blobs. Even git archive can transform line endings through
    # attributes. Release bytes must come from the identified revision.
    git = ['git', '-C', str(ROOT)]
    tree = subprocess.check_output([*git, 'ls-tree', '-r', '-z', revision, '--', *TREES, *EXTRAS])
    with subprocess.Popen([*git, 'cat-file', '--batch'], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as reader:
        with reader.stdin, reader.stdout:
            for record in tree.split(b'\0'):
                if not record:
                    continue
                metadata, filename = record.split(b'\t', 1)
                name = filename.decode('utf-8')
                if not publishable(name):
                    continue
                mode, kind, oid = metadata.split()
                if kind != b'blob' or mode not in (b'100644', b'100755'):
                    raise ValueError('Release paths must be ordinary files.')
                reader.stdin.write(oid + b'\n')
                reader.stdin.flush()
                blob, kind, size = reader.stdout.readline().split()
                if blob != oid or kind != b'blob':
                    raise ValueError('Could not verify a release source object.')
                payload = reader.stdout.read(int(size))
                if len(payload) != int(size) or reader.stdout.read(1) != b'\n':
                    raise ValueError('Received an incomplete release source object.')
                yield name, payload
        if reader.wait():
            raise ValueError('Could not read the reviewed Git commit.')


def main(*, release=False):
    revision = clean_revision() if release else None
    output = ROOT / "dist" / "ceasefire-estimator.zip"
    output.parent.mkdir(exist_ok=True)
    with NamedTemporaryFile(dir=output.parent, prefix=output.stem + '-', suffix='.tmp', delete=False) as temp:
        pending = Path(temp.name)
    try:
        with zipfile.ZipFile(pending, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, payload in (committed_sources(revision) if release else working_sources()):
                if name.endswith(".py"):
                    compile(payload, name, "exec")
                info = zipfile.ZipInfo(name, date_time=(2026,9,6,0,0,0))
                info.compress_type = zipfile.ZIP_DEFLATED
                archive.writestr(info, payload)
            names = set(archive.namelist())
            if not set(EXTRAS) <= names:
                raise ValueError('The distribution is missing required release files.')
        size = pending.stat().st_size
        if release:
            digest = sha256()
            with pending.open('rb') as artifact:
                for block in iter(lambda: artifact.read(1024 * 1024), b''):
                    digest.update(block)
            if clean_revision() != revision:
                raise ValueError('The reviewed Git revision changed during release packaging.')
        pending.replace(output)
    finally:
        pending.unlink(missing_ok=True)
    print(f"Built {output.name}: {len(names)} files, {size} bytes")
    if release:
        print(f'Release commit {revision}, archive SHA-256 {digest.hexdigest()}')


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release', action='store_true', help='Package only files from a clean, reviewed Git commit.')
    try:
        main(release=parser.parse_args().release)
    except ValueError as error:
        parser.exit(1, f'{error}\n')
