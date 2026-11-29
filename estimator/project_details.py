"""Server-owned project references with a recoverable first-save journal."""

from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time

from .catalog import ValidationError
from .document_numbers import numbering_member

MAX_NUMBER = 999_999_999
_ACTIVE: set[str] = set()
_ACTIVE_LOCK = threading.RLock()


def _windows_process(pid):
    """Read process lifetime without ever sending a Windows termination signal."""
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.GetExitCodeProcess.argtypes = [wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD)]
    kernel.GetProcessTimes.argtypes = [wintypes.HANDLE] + [ctypes.POINTER(wintypes.FILETIME)] * 4
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    handle = kernel.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not handle:
        # ERROR_INVALID_PARAMETER identifies a process that no longer exists.
        return ctypes.get_last_error() != 87, None
    try:
        code = wintypes.DWORD()
        if not kernel.GetExitCodeProcess(handle, ctypes.byref(code)):
            return True, None
        if code.value != 259:  # STILL_ACTIVE
            return False, None
        times = [wintypes.FILETIME() for _ in range(4)]
        token = None
        if kernel.GetProcessTimes(handle, *(ctypes.byref(value) for value in times)):
            token = str((times[0].dwHighDateTime << 32) | times[0].dwLowDateTime)
        return True, token
    finally:
        kernel.CloseHandle(handle)


def _process_status(pid):
    if os.name == "nt":
        return _windows_process(pid)
    try:
        os.kill(pid, 0)  # POSIX existence check; never used on Windows.
        return True, None
    except ProcessLookupError:
        return False, None
    except (PermissionError, OSError):
        return True, None


def request_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", value):
        raise ValidationError("Refresh the application before saving a new project.")
    return value


def numbers(project):
    entries = project.get("estimates")
    if entries:
        return {item["id"]: item["workspace"]["estimate"].get("project_no", "") for item in entries}
    return {"estimate-1": project["estimate"].get("project_no", "")}


def owner(project, identifier):
    identity = project.get("certifications", {}).get("project_id")
    return "project:" + identity if isinstance(identity, str) and identity else "save:" + identifier


class ProjectDetails:
    """Allocation records survive process failure without reusing saved numbers.

    A reservation is made before the chooser so its suggested name is accurate.
    Cancellation releases it. Before replacing a file, its exact intended digest
    is journalled; after a crash that digest distinguishes a completed write from
    an interrupted one. A pending save cannot be adopted by another live process.
    """
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.instance = secrets.token_hex(16)
        self.process_token = _process_status(os.getpid())[1]
        with _ACTIVE_LOCK:
            _ACTIVE.add(self.instance)
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS preferences(id INTEGER PRIMARY KEY CHECK(id=1),prefix TEXT NOT NULL,start_number INTEGER NOT NULL);
                INSERT OR IGNORE INTO preferences VALUES(1,'PN',1);
                CREATE TABLE IF NOT EXISTS member_preferences(member_id TEXT PRIMARY KEY,prefix TEXT NOT NULL,start_number INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS member_sequences(member_id TEXT NOT NULL,prefix TEXT NOT NULL,next_number INTEGER NOT NULL,
                    PRIMARY KEY(member_id,prefix));
                CREATE TABLE IF NOT EXISTS sequences(prefix TEXT PRIMARY KEY,next_number INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS short_sequences(prefix TEXT PRIMARY KEY,next_number INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS occupied(number TEXT PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS numbered_files(path TEXT PRIMARY KEY, identity TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS identities(owner TEXT PRIMARY KEY,numbers_json TEXT NOT NULL,automatic INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS saves(id TEXT PRIMARY KEY,owner TEXT NOT NULL,digest TEXT NOT NULL,
                    numbers_json TEXT NOT NULL,state TEXT NOT NULL,path TEXT,payload_hash TEXT,
                    pid INTEGER NOT NULL,instance TEXT NOT NULL,created REAL NOT NULL);
                CREATE INDEX IF NOT EXISTS saves_owner ON saves(owner,state);
            """)
            db.execute("BEGIN IMMEDIATE")
            if "process_token" not in {row[1] for row in db.execute("PRAGMA table_info(saves)")}:
                db.execute("ALTER TABLE saves ADD COLUMN process_token TEXT")
            if "number_series" not in {row[1] for row in db.execute("PRAGMA table_info(saves)")}:
                db.execute("ALTER TABLE saves ADD COLUMN number_series TEXT NOT NULL DEFAULT 'legacy'")
            if "numbering_member" not in {row[1] for row in db.execute("PRAGMA table_info(saves)")}:
                db.execute("ALTER TABLE saves ADD COLUMN numbering_member TEXT")
            if db.execute("PRAGMA user_version").fetchone()[0] < 1:
                # Start a separate compact series without changing historical
                # assignments, high-water marks, or interrupted-save receipts.
                values = [row[0] for row in db.execute("SELECT number FROM occupied")]
                for row in db.execute("SELECT numbers_json FROM identities UNION ALL SELECT numbers_json FROM saves WHERE state IN ('saved','conflict')"):
                    values.extend(json.loads(row[0]).values())
                for value in values:
                    parsed = self._parsed_reference(value)
                    if parsed and len(parsed[2]) < 5:
                        self._advance_short(db, parsed[0], parsed[1])
                db.execute("PRAGMA user_version=1")

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    @staticmethod
    def _parsed_reference(value):
        match = re.fullmatch(r"([a-zA-Z]{1,12})-([0-9]{1,9})", value.strip()) if isinstance(value, str) else None
        return (match[1].upper(), int(match[2]), match[2]) if match else None

    @staticmethod
    def _advance_short(db, prefix, number):
        db.execute("INSERT INTO short_sequences VALUES(?,?) ON CONFLICT(prefix) DO UPDATE SET next_number=MAX(next_number,excluded.next_number)", (prefix, number + 1))

    @classmethod
    def _observe(cls, db, values, *, member=None):
        for value in values:
            if not isinstance(value, str) or not value.strip():
                continue
            value = value.strip()
            inserted = db.execute("INSERT OR IGNORE INTO occupied VALUES(?)", (value.casefold(),)).rowcount
            parsed = cls._parsed_reference(value)
            if parsed:
                prefix, number, serial = parsed
                compact = len(serial) < 5
                canonical = f"{prefix}-{number:0{2 if compact else 5}d}".casefold()
                db.execute("INSERT OR IGNORE INTO occupied VALUES(?)", (canonical,))
                if member:
                    db.execute('INSERT INTO member_sequences VALUES(?,?,?) ON CONFLICT(member_id,prefix) '
                               'DO UPDATE SET next_number=max(next_number,excluded.next_number)', (member,prefix,number+1))
                elif not inserted:
                    # Rescanning an already reserved member reference must not
                    # advance another person's sequence.
                    continue
                elif compact:
                    cls._advance_short(db, prefix, number)
                else:
                    db.execute("INSERT INTO sequences VALUES(?,?) ON CONFLICT(prefix) DO UPDATE SET next_number=MAX(next_number,excluded.next_number)", (prefix, number + 1))

    def observe(self, values):
        with self.connect() as db:
            self._observe(db, values)

    def remember_numbered_files(self, files):
        """Record file revisions and reserve their verified numbers in one transaction."""
        if not files:
            return
        with self.connect() as db:
            for path, identity, values in files:
                self._observe(db, values)
                db.execute('INSERT INTO numbered_files VALUES(?,?) ON CONFLICT(path) DO UPDATE SET identity=excluded.identity',
                           (os.path.normcase(str(path)), json.dumps(identity)))

    def known_numbered_file(self, path):
        with self.connect() as db:
            row = db.execute('SELECT identity FROM numbered_files WHERE path=?', (os.path.normcase(str(path)),)).fetchone()
        return tuple(json.loads(row[0])) if row else None

    def register_existing(self, project, project_id=None):
        """Called only after explicit validated file open/import, never from Save."""
        saved = numbers(project)
        identity = project_id or project.get("certifications", {}).get("project_id")
        with self.connect() as db:
            self._observe(db, saved.values())
            if identity:
                # A portable copy of an automatic project retains its original
                # assignment; a forged edit cannot mutate an existing identity.
                previous = db.execute("SELECT numbers_json,automatic FROM identities WHERE owner=?", ("project:" + identity,)).fetchone()
                if previous and previous["automatic"]:
                    expected = set(json.loads(previous["numbers_json"]).values())
                    if set(saved.values()) != expected:
                        raise ValidationError("This project number differs from its recorded automatic number. Open the original saved project.")
                elif not previous:
                    db.execute("INSERT INTO identities VALUES(?,?,0)", ("project:" + identity, json.dumps(saved)))

    def settings(self):
        with self.connect() as db:
            return self.settings_from_connection(db)

    @classmethod
    def _next_reference(cls, db, schema, prefix, start):
        sequence = db.execute(f"SELECT next_number FROM {schema}short_sequences WHERE prefix=?", (prefix,)).fetchone()
        personal = db.execute(f"SELECT next_number FROM {schema}member_sequences WHERE member_id=? AND prefix=?",
                              (numbering_member(), prefix)).fetchone()
        candidate = max(start, sequence[0] if sequence else 1, personal[0] if personal else 1)
        reserved = set()
        for record in db.execute(f"SELECT numbers_json FROM {schema}saves WHERE state IN ('reserved','prepared')"):
            for value in json.loads(record[0]).values():
                reserved.add(value.casefold())
                parsed = cls._parsed_reference(value)
                if parsed and len(parsed[2]) < 5:
                    reserved.add(f'{parsed[0]}-{parsed[1]:02d}'.casefold())
        while candidate <= MAX_NUMBER:
            if candidate >= 10000:
                # Five-digit legacy labels overlap the compact series here.
                # Retained high-water marks protect even missing old files.
                legacy = db.execute(f"SELECT next_number FROM {schema}sequences WHERE prefix=?", (prefix,)).fetchone()
                candidate = max(candidate, legacy[0] if legacy else candidate)
            if candidate > MAX_NUMBER:
                break
            label = f'{prefix}-{candidate:02d}'
            if label.casefold() not in reserved and not db.execute(f"SELECT 1 FROM {schema}occupied WHERE number=?", (label.casefold(),)).fetchone():
                return candidate, label
            candidate += 1
        return candidate, ''

    @staticmethod
    def _preference(db, schema=''):
        return db.execute(f"SELECT COALESCE(m.prefix,p.prefix),COALESCE(m.start_number,p.start_number) "
                          f"FROM {schema}preferences p LEFT JOIN {schema}member_preferences m ON m.member_id=? WHERE p.id=1",
                          (numbering_member(),)).fetchone()

    @classmethod
    def settings_from_connection(cls, db, schema=''):
        prefix, start = cls._preference(db, schema)
        candidate, label = cls._next_reference(db, schema, prefix, start)
        return {"prefix": prefix, "start_number": start, "next_number": candidate, "next_reference": label,
                **({"exhausted": True} if not label else {})}

    @staticmethod
    def validated_settings(value):
        if not isinstance(value, dict) or set(value) != {"prefix", "start_number"}:
            raise ValidationError("Include Prefix and Project start number only.")
        prefix, start = value["prefix"], value["start_number"]
        if not isinstance(prefix, str) or not re.fullmatch(r"[A-Za-z]{1,12}", prefix.strip()):
            raise ValidationError("Prefix must contain 1 to 12 letters.")
        if type(start) is not int or not 1 <= start <= MAX_NUMBER:
            raise ValidationError("Project start number must be a whole number from 1 to 999999999.")
        return prefix.strip().upper(), start

    @staticmethod
    def write_preferences(db, schema, prefix, start):
        member = numbering_member()
        if member is None:
            db.execute(f"UPDATE {schema}preferences SET prefix=?,start_number=? WHERE id=1", (prefix, start))
        else:
            db.execute(f"INSERT INTO {schema}member_preferences VALUES(?,?,?) ON CONFLICT(member_id) DO UPDATE "
                       "SET prefix=excluded.prefix,start_number=excluded.start_number", (member,prefix,start))

    def save_settings(self, value):
        prefix, start = self.validated_settings(value)
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            self.write_preferences(db, '', prefix, start)
            return self.settings_from_connection(db)

    @staticmethod
    def _alive(row):
        if row["pid"] == os.getpid():
            with _ACTIVE_LOCK:
                return row["instance"] in _ACTIVE
        alive, token = _process_status(row["pid"])
        return alive and not (row["process_token"] and token and row["process_token"] != token)

    def recover(self, reader):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            for row in db.execute("SELECT * FROM saves WHERE state IN ('reserved','prepared')").fetchall():
                # A live chooser must never lose its reservation, however long
                # it stays open. Windows process creation time detects PID reuse.
                if self._alive(row):
                    continue
                complete = False
                if row["path"] and row["payload_hash"]:
                    try:
                        complete = hashlib.sha256(reader(row["path"])[0]).hexdigest() == row["payload_hash"]
                    except (OSError, ValidationError):
                        pass
                if complete:
                    self._finish(db, row)
                elif row['state'] == 'prepared':
                    # A crash could occur just after replace, followed by a
                    # deletion or external edit. Retire the uncertain number;
                    # a gap is safer than assigning an already-used reference.
                    self._retire_numbers(db, row)
                    db.execute("UPDATE saves SET state='conflict' WHERE id=?", (row['id'],))
                else:
                    db.execute("DELETE FROM saves WHERE id=?", (row["id"],))

    @classmethod
    def _retire_numbers(cls, db, row):
        saved = json.loads(row["numbers_json"])
        cls._observe(db, saved.values(), member=row['numbering_member'])
        if row['number_series'] == 'short' and row['numbering_member'] is None:
            for value in saved.values():
                parsed = cls._parsed_reference(value)
                if parsed:
                    cls._advance_short(db, parsed[0], parsed[1])

    @staticmethod
    def _finish(db, row):
        ProjectDetails._retire_numbers(db, row)
        db.execute("INSERT OR IGNORE INTO identities VALUES(?,?,1)", (row["owner"], row["numbers_json"]))
        db.execute("UPDATE saves SET state='saved' WHERE id=?", (row["id"],))

    def begin(self, identifier, captured):
        identifier = request_id(identifier)
        digest = hashlib.sha256(json.dumps(captured, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()).hexdigest()
        identity = owner(captured, identifier)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            previous = db.execute("SELECT * FROM saves WHERE id=?", (identifier,)).fetchone()
            if previous:
                if previous['state'] == 'conflict':
                    raise ValidationError("The previous save was interrupted and its file cannot be confirmed. Its project number has been retained. Open the saved file, or start a new project before saving again.")
                if previous["digest"] != digest or previous["owner"] != identity:
                    raise ValidationError("This save was already submitted with different project contents. Reload the saved project before continuing.")
                if previous["state"] != "saved":
                    raise ValidationError("This new-project save is still running. Finish its file chooser before trying again.")
                return dict(previous) | {"replay": True}
            if db.execute("SELECT 1 FROM saves WHERE owner=? AND state IN ('reserved','prepared')", (identity,)).fetchone():
                raise ValidationError("This project already has a first save in progress.")
            known = db.execute("SELECT numbers_json,automatic FROM identities WHERE owner=?", (identity,)).fetchone()
            if known:
                saved = json.loads(known["numbers_json"])
                primary = next(iter(saved.values()), "")
                wanted = {key: saved.get(key, primary) for key in numbers(captured)}
                if not known["automatic"] and numbers(captured) != wanted:
                    raise ValidationError("Existing project numbers cannot be edited. Reload this project to restore its saved numbers.")
            else:
                prefix, start = self._preference(db)
                _, number = self._next_reference(db, '', prefix, start)
                if not number:
                    raise ValidationError("This project prefix has reached its number limit. Choose a different prefix in Project Details settings.")
                wanted = {key: number for key in numbers(captured)}
            db.execute("INSERT INTO saves(id,owner,digest,numbers_json,state,pid,instance,created,process_token,number_series,numbering_member) VALUES(?,?,?,?,'reserved',?,?,?,?,?,?)",
                       (identifier, identity, digest, json.dumps(wanted), os.getpid(), self.instance, time.time(), self.process_token,
                        'existing' if known else 'short', None if known else numbering_member()))
            return dict(db.execute("SELECT * FROM saves WHERE id=?", (identifier,)).fetchone()) | {"replay": False}

    def prepare(self, identifier, path, payload):
        with self.connect() as db:
            updated = db.execute("UPDATE saves SET state='prepared',path=?,payload_hash=? WHERE id=? AND state='reserved' AND instance=?",
                                 (str(path), hashlib.sha256(payload).hexdigest(), identifier, self.instance)).rowcount
            if updated != 1:
                raise ValidationError("The new-project save reservation expired. Save again to obtain its next number.")

    def finish(self, identifier):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM saves WHERE id=? AND state='prepared'", (identifier,)).fetchone()
            if row is None:
                raise ValidationError("The saved project number could not be confirmed. Reload the saved file before continuing.")
            self._finish(db, row)

    def cancel(self, identifier):
        with self.connect() as db:
            db.execute("DELETE FROM saves WHERE id=? AND state IN ('reserved','prepared') AND instance=?", (identifier, self.instance))

    def known(self, captured, identifier):
        with self.connect() as db:
            return bool(db.execute("SELECT 1 FROM identities WHERE owner=?", (owner(captured, identifier),)).fetchone())

    def recover_request(self, identifier, reader):
        """Confirm bytes already replaced even if the final acknowledgement failed."""
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT * FROM saves WHERE id=?", (identifier,)).fetchone()
            if row and row["path"] and row["payload_hash"]:
                try:
                    if hashlib.sha256(reader(row["path"])[0]).hexdigest() == row["payload_hash"]:
                        self._finish(db, row)
                        return dict(row) | {"state": "saved", "replay": True}
                except (OSError, ValidationError):
                    pass
            return None

    def close(self):
        with _ACTIVE_LOCK:
            _ACTIVE.discard(self.instance)
