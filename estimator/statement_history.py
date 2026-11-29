"""Organisation-wide immutable statement revisions, including earlier project exports."""
from contextlib import closing
from datetime import datetime, timezone
from hashlib import sha256
import json
import logging
from pathlib import Path
import sqlite3
from threading import RLock
from uuid import uuid4

from .catalog import ValidationError
from .download_filenames import document_filename
from .evidence_files import _open_regular
from .project_documentation import (DocumentationConflict, DocumentationNotFound, MAX_ARTIFACT_BYTES,
                                    MAX_METADATA_BYTES, PDF, _digest, _signature, validate_manifest)


class StatementHistory:
    def __init__(self, documentation):
        self.documents = documentation
        self.path = documentation.root / 'statements.sqlite3'
        self.lock = RLock()
        self.local_manifest_version = None
        with closing(self._connect()) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS statement_revisions (
                    revision INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL,
                    filename TEXT NOT NULL, sha256 TEXT NOT NULL, payload BLOB NOT NULL,
                    fingerprint TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS statement_manifests (digest TEXT PRIMARY KEY);
            """)

    def _connect(self):
        return sqlite3.connect(self.path, timeout=30)

    @staticmethod
    def _insert(db, identity, created_at, filename, digest, payload, fingerprint):
        db.execute('INSERT INTO statement_revisions (id,created_at,filename,sha256,payload,fingerprint) '
                   'VALUES (?,?,?,?,?,?)', (identity, created_at, filename, digest, payload, fingerprint))

    def _import_manifest(self, db, path, blobs, digest, *, snapshot=None):
        if db.execute('SELECT 1 FROM statement_manifests WHERE digest=?', (digest,)).fetchone():
            return False
        if snapshot is None:
            # Locally published manifests and their blobs are content-addressed.
            with _open_regular(path, MAX_METADATA_BYTES) as stream:
                raw = stream.read(MAX_METADATA_BYTES + 1)
            if sha256(raw).hexdigest() != digest:
                raise ValidationError('A retained statement manifest failed its checksum.')
            metadata = json.loads(raw)
            owner, rows = metadata['project_id'], metadata['revisions']
        else:
            metadata, _ = self.documents._manifest(snapshot, path)
            owner, rows = metadata['project_id'], metadata['revisions']
        added = False
        for row in rows:
            if row['kind'] != 'statements.pdf' or row['media_type'] != PDF or row['logical_key'] != '':
                continue
            self.documents._validate_row(owner, row)
            existing = db.execute('SELECT sha256 FROM statement_revisions WHERE id=?', (row['id'],)).fetchone()
            if existing:
                if existing[0] != row['sha256']:
                    raise DocumentationConflict('A statement revision already has different contents.')
                continue
            with _open_regular(blobs / (row['sha256'] + '.pdf'), MAX_ARTIFACT_BYTES) as stream:
                payload = stream.read(row['size'] + 1)
            if len(payload) != row['size'] or sha256(payload).hexdigest() != row['sha256']:
                raise ValidationError('A retained statement PDF failed its checksum.')
            _signature(payload[:8], PDF)
            self._insert(db, row['id'], row['created_at'], row['filename'], row['sha256'], payload,
                         row['input_fingerprint'])
            added = True
        db.execute('INSERT INTO statement_manifests VALUES (?)', (digest,))
        return added

    def import_history(self, sources=()):
        """Import only statement rows from known, verified document companions."""
        with self.lock, closing(self._connect()) as db:
            manifests = []
            local_folder = self.documents.root / 'manifests'
            try:
                local_version = local_folder.stat().st_mtime_ns
            except FileNotFoundError:
                local_version = None
            if local_version != self.local_manifest_version:
                for path in local_folder.glob('*.json'):
                    manifests.append((path, self.documents.root / 'blobs', path.stem, None))
            for owner, project_file, snapshot in sources:
                if not isinstance(snapshot, dict) or snapshot.get('project_id') != owner:
                    continue
                try:
                    snapshot = validate_manifest(snapshot)
                except ValidationError:
                    continue
                folder = Path(project_file).parent / snapshot['companion_folder']
                digest = snapshot['manifest_sha256']
                manifests.append((folder / (digest + '.json'), folder / 'blobs', digest, snapshot))
            added = False
            for path, blobs, digest, snapshot in manifests:
                try:
                    with db:
                        _digest(digest)
                        db.execute('BEGIN IMMEDIATE')
                        added |= self._import_manifest(db, path, blobs, digest, snapshot=snapshot)
                except (OSError, ValidationError, ValueError, KeyError, TypeError):
                    logging.getLogger(__name__).warning('Could not import the statement history in %s', path)
            self.local_manifest_version = local_version
            return added

    def record(self, filename, payload, *, identity=None, fingerprint='', created_at=None):
        self.import_history()
        _signature(payload[:8], PDF)
        identity = identity or str(uuid4())
        with self.lock, closing(self._connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            old = db.execute('SELECT filename,payload,fingerprint FROM statement_revisions WHERE id=?',
                             (identity,)).fetchone()
            if old:
                if old[2] != fingerprint:
                    raise DocumentationConflict('This statement request has already been used with different options.')
                return old[:2]
            revision = db.execute('SELECT COALESCE(MAX(revision),0)+1 FROM statement_revisions').fetchone()[0]
            filename = document_filename('statements.pdf', filename, revision)
            self._insert(db, identity, created_at or datetime.now(timezone.utc).isoformat(), filename,
                         sha256(payload).hexdigest(), payload, fingerprint)
            return filename, payload

    def list(self):
        self.import_history()
        with closing(self._connect()) as db:
            rows = db.execute('SELECT id,revision,filename,created_at FROM statement_revisions '
                              'ORDER BY created_at DESC,revision DESC')
            return [{'url': '/api/documentation/statements/revisions/' + identity, 'revision': revision,
                     'filename': filename, 'created_at': created_at, 'media_type': PDF}
                    for identity, revision, filename, created_at in rows]

    def read(self, identity):
        with closing(self._connect()) as db:
            row = db.execute('SELECT filename,payload,sha256 FROM statement_revisions WHERE id=?',
                             (identity,)).fetchone()
        if row is None:
            raise DocumentationNotFound('Statement revision not found.')
        filename, payload, digest = row
        if sha256(payload).hexdigest() != digest:
            raise ValidationError('The retained statement PDF failed its checksum.')
        return filename, payload
