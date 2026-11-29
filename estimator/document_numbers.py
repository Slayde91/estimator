"""Shared document series. Allocate inside the transaction saving the owning document."""
from contextlib import closing, contextmanager
from contextvars import ContextVar
from pathlib import Path
import re
import sqlite3

from .catalog import ValidationError


SERIES = {'quote': ('Q', 2), 'work_order': ('WO', 2), 'purchase_order': ('PO', 2),
          'invoice': ('INV', 2), 'swms': ('SWMS', 2), 'certification': ('CERT', 2)}
LIMIT = 9999999999
LABEL = re.compile(r'([A-Z]{1,12})-([0-9]{2,10})\Z')

# Nested save, issue and file operations run in the authenticated request.
# Startup migrations and historical imports can still use the original series.
_numbering_member = ContextVar('numbering_member', default=None)


@contextmanager
def numbering_profile(member_id):
    token = _numbering_member.set(member_id)
    try:
        yield
    finally:
        _numbering_member.reset(token)


def numbering_member():
    return _numbering_member.get()


def valid_reference(label):
    return isinstance(label, str) and bool(LABEL.fullmatch(label)) and 0 < int(label.rsplit('-', 1)[1]) <= LIMIT


def quote_issue_parts(label):
    """Return the assigned quote number and its revision (zero for the original issue)."""
    if not isinstance(label, str):
        return None
    reference, separator, revision = label.partition(' Rev ')
    if not valid_reference(reference) or separator and not re.fullmatch(r'[1-9][0-9]{0,9}', revision):
        return None
    return reference, int(revision) if separator else 0


def validated_counters(value, kinds):
    if not isinstance(value, dict) or len(value) > len(kinds):
        raise ValidationError('Invalid saved document number counters.')
    for kind, prefixes in value.items():
        if kind not in kinds or not isinstance(prefixes, dict) or len(prefixes) > 10000:
            raise ValidationError('Invalid saved document numbering series.')
        for prefix, number in prefixes.items():
            if not isinstance(prefix,str) or not re.fullmatch(r'[A-Z]{1,12}',prefix) or type(number) is not int or not 1 <= number <= LIMIT:
                raise ValidationError('Invalid saved document series counter.')
    return value


class DocumentNumbers:
    def __init__(self, path):
        self.path = Path(path)
        with closing(sqlite3.connect(self.path, timeout=30)) as db, db:
            db.executescript('''
                CREATE TABLE IF NOT EXISTS settings(kind TEXT PRIMARY KEY,prefix TEXT NOT NULL,start INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS series(kind TEXT NOT NULL,prefix TEXT NOT NULL,high INTEGER NOT NULL,
                    PRIMARY KEY(kind,prefix));
                CREATE TABLE IF NOT EXISTS assignments(kind TEXT NOT NULL,owner TEXT NOT NULL,reference TEXT NOT NULL,
                    PRIMARY KEY(kind,owner),UNIQUE(kind,reference));
                CREATE TABLE IF NOT EXISTS observed_references(kind TEXT NOT NULL,reference TEXT NOT NULL,
                    PRIMARY KEY(kind,reference));
                CREATE TABLE IF NOT EXISTS member_settings(member_id TEXT NOT NULL,kind TEXT NOT NULL,
                    prefix TEXT NOT NULL,start INTEGER NOT NULL,PRIMARY KEY(member_id,kind));
                CREATE TABLE IF NOT EXISTS member_series(member_id TEXT NOT NULL,kind TEXT NOT NULL,
                    prefix TEXT NOT NULL,high INTEGER NOT NULL,PRIMARY KEY(member_id,kind,prefix));
            ''')
            db.execute('BEGIN IMMEDIATE')
            if 'member_id' not in {row[1] for row in db.execute('PRAGMA table_info(assignments)')}:
                db.execute('ALTER TABLE assignments ADD COLUMN member_id TEXT')
            db.executemany('INSERT OR IGNORE INTO settings VALUES(?,?,1)', [(k, v[0]) for k, v in SERIES.items()])

    def attach(self, db):
        db.execute('ATTACH DATABASE ? AS numbook', (str(self.path),))

    @staticmethod
    def initialize_history(db):
        db.execute('CREATE TABLE IF NOT EXISTS document_number_history(project TEXT,kind TEXT,prefix TEXT,high INTEGER NOT NULL,'
                   'PRIMARY KEY(project,kind,prefix))')

    @staticmethod
    def history(db, project):
        result = {}
        for kind,prefix,number in db.execute('SELECT kind,prefix,high FROM document_number_history WHERE project=?',(project,)):
            if kind == 'quote_short':
                continue
            result.setdefault(kind,{})[prefix] = number
        return result

    @staticmethod
    def short_quote_history(db, project):
        return dict(db.execute("SELECT prefix,high FROM document_number_history WHERE project=? AND kind='quote_short'", (project,)))

    @staticmethod
    def remember(db, project, kind, prefix, number):
        db.execute('INSERT INTO document_number_history VALUES(?,?,?,?) ON CONFLICT(project,kind,prefix) '
                   'DO UPDATE SET high=max(high,excluded.high)', (project,kind,prefix,number))

    @classmethod
    def restore_history(cls, db, project, counters):
        for kind, prefixes in counters.items():
            for prefix, number in prefixes.items():
                # A local project's own portable watermark can include personal
                # series. Only unseen history reserves a range for everyone.
                known = db.execute('SELECT high FROM document_number_history WHERE project=? AND kind=? AND prefix=?',
                                   (project, kind, prefix)).fetchone()
                if not known or number > known[0]:
                    cls.observe(db,kind,prefix,number)
                cls.remember(db,project,kind,prefix,number)

    def settings(self):
        with closing(sqlite3.connect(self.path, timeout=30)) as db:
            return self._settings(db)

    @staticmethod
    def _preferences(db, schema='', kind=None):
        member = numbering_member()
        # The former shared preferences are the starting defaults for staff
        # who haven't customised this kind. Already reserved ranges and
        # exact references stay organisation-wide.
        return db.execute(f'''
            WITH prefs AS (
                SELECT s.kind, COALESCE(m.prefix,s.prefix) AS prefix, COALESCE(m.start,s.start) AS start,
                    CASE WHEN s.kind='quote' THEN 'quote_short' ELSE s.kind END AS series_kind
                FROM {schema}settings s LEFT JOIN {schema}member_settings m ON m.kind=s.kind AND m.member_id=?
                WHERE (? IS NULL OR s.kind=?)
            )
            SELECT p.kind,p.prefix,p.start,max(COALESCE(s.high,0),COALESCE(m.high,0))
            FROM prefs p LEFT JOIN {schema}series s ON s.kind=p.series_kind AND s.prefix=p.prefix
            LEFT JOIN {schema}member_series m ON m.kind=p.series_kind AND m.prefix=p.prefix AND m.member_id=?
        ''', (member, kind, kind, member))

    @classmethod
    def _settings(cls, db, schema=''):
        values = {}
        for kind, prefix, start, high in cls._preferences(db, schema):
            value = {'prefix': prefix, 'start_number': start}
            try:
                value['next_reference'] = cls._next_reference(db, schema, kind, prefix, start, high)[1]
            except ValidationError:
                # Settings must stay editable after a series is exhausted.
                # Only allocation fails; a new prefix can recover normally.
                value.update(next_reference='', exhausted=True)
            values[kind] = value
        return values

    @staticmethod
    def _next_reference(db, schema, kind, prefix, start, high):
        number = max(start, high + 1)
        if kind == 'quote' and number >= 100000:
            # At six digits the two formats become identical. Legacy high
            # watermarks reserve that overlapping range even if its original
            # documents are no longer available to register exact labels.
            legacy = db.execute(f"SELECT high FROM {schema}series WHERE kind='quote' AND prefix=?", (prefix,)).fetchone()
            number = max(number, legacy[0] + 1 if legacy else number)
        while number <= LIMIT:
            label = f'{prefix}-{number:0{SERIES[kind][1]}d}'
            if not db.execute(f'SELECT 1 FROM {schema}assignments WHERE kind=? AND reference=? UNION ALL '
                              f'SELECT 1 FROM {schema}observed_references WHERE kind=? AND reference=?',
                              (kind,label,kind,label)).fetchone():
                return number, label
            number += 1
        raise ValidationError('This document number sequence is exhausted. Choose another prefix.')

    @staticmethod
    def validated_settings(values):
        if not isinstance(values, dict) or not set(SERIES)-{'invoice'} <= set(values) <= set(SERIES):
            raise ValidationError('Include the prefix and starting number for every document type.')
        rows = []
        for k, value in values.items():
            if not isinstance(value, dict) or set(value) != {'prefix','start_number'}:
                raise ValidationError('Provide a prefix and a starting number.')
            prefix, start = value['prefix'], value['start_number']
            if not isinstance(prefix, str) or not re.fullmatch(r'[A-Za-z]{1,12}', prefix.strip()):
                raise ValidationError('Prefixes must contain 1 to 12 letters.')
            if type(start) is not int or not 1 <= start <= LIMIT:
                raise ValidationError('Starting numbers must be positive whole numbers up to 9999999999.')
            rows.append((prefix.strip().upper(), start, k))
        return rows

    @staticmethod
    def _write_settings(db, rows):
        member = numbering_member()
        if member is None:
            db.executemany('UPDATE settings SET prefix=?,start=? WHERE kind=?', rows)
        else:
            db.executemany('INSERT INTO member_settings(member_id,kind,prefix,start) VALUES(?,?,?,?) '
                           'ON CONFLICT(member_id,kind) DO UPDATE SET prefix=excluded.prefix,start=excluded.start',
                           [(member, kind, prefix, start) for prefix, start, kind in rows])

    def save_settings(self, values):
        rows = self.validated_settings(values)
        with closing(sqlite3.connect(self.path, timeout=30)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            self._write_settings(db, rows)
            return self._settings(db)

    def combined_settings(self, projects):
        with closing(sqlite3.connect(self.path, timeout=30)) as db, db:
            db.execute('ATTACH DATABASE ? AS projectbook', (str(projects.path),))
            db.execute('BEGIN')
            return self._combined_settings(db, projects)

    def _combined_settings(self, db, projects):
        return {'project': projects.settings_from_connection(db, 'projectbook.'), 'documents': self._settings(db)}

    def save_combined_settings(self, projects, value):
        if not isinstance(value, dict) or set(value) != {'project', 'documents'}:
            raise ValidationError('Include project and document numbering settings only.')
        project_prefix, project_start = projects.validated_settings(value['project'])
        rows = self.validated_settings(value['documents'])
        # Both databases use SQLite rollback journals. One attached transaction
        # commits all settings together, including rollback after either write
        # fails. Assignment journals and high-water counters are untouched.
        with closing(sqlite3.connect(self.path, timeout=30)) as db, db:
            db.execute('ATTACH DATABASE ? AS projectbook', (str(projects.path),))
            db.execute('BEGIN IMMEDIATE')
            self._write_settings(db, rows)
            projects.write_preferences(db, 'projectbook.', project_prefix, project_start)
            saved = self._combined_settings(db, projects)
        return saved

    @staticmethod
    def observe(db, kind, prefix, number):
        db.execute('INSERT INTO numbook.series VALUES(?,?,?) ON CONFLICT(kind,prefix) '
                   'DO UPDATE SET high=max(high,excluded.high)', (kind,prefix,number))

    @classmethod
    def observe_reference(cls, db, kind, reference):
        if not valid_reference(reference):
            raise ValidationError('Invalid document reference.')
        prefix, serial = reference.rsplit('-', 1)
        # Six-digit legacy references belong to the retired quote series.
        # Portable short-series high watermarks cover new larger serials.
        series_kind = 'quote_short' if kind == 'quote' and len(serial) < 6 else kind
        personal = db.execute('SELECT member_id FROM numbook.assignments WHERE kind=? AND reference=?',
                              (kind, reference)).fetchone()
        if not personal or personal[0] is None:
            cls.observe(db, series_kind, prefix, int(serial))
        db.execute('INSERT OR IGNORE INTO numbook.observed_references VALUES(?,?)', (kind, reference))

    @classmethod
    def assign(cls, db, kind, owner, existing='', *, reconcile=False):
        row = db.execute('SELECT reference FROM numbook.assignments WHERE kind=? AND owner=?',(kind,owner)).fetchone()
        if row:
            if existing and row[0] != existing and not reconcile:
                raise ValidationError('This document has a different recorded reference. Reopen the original project.')
            return row[0]
        if existing and reconcile and db.execute('SELECT 1 FROM numbook.assignments WHERE kind=? AND reference=?',(kind,existing)).fetchone():
            existing = ''
        if existing:
            if not valid_reference(existing):
                raise ValidationError('Invalid document reference.')
            prefix, serial = existing.rsplit('-',1)
            number = int(serial)
            label = existing
        else:
            _, prefix, start, high = cls._preferences(db, 'numbook.', kind).fetchone()
            number, label = cls._next_reference(db, 'numbook.', kind, prefix, start, high)
        member = numbering_member() if not existing else None
        try:
            db.execute('INSERT INTO numbook.assignments(kind,owner,reference,member_id) VALUES(?,?,?,?)',(kind,owner,label,member))
        except sqlite3.IntegrityError as error:
            raise ValidationError('This reference is already assigned to another document in this organisation.') from error
        series_kind = 'quote_short' if kind == 'quote' and not existing else kind
        if existing:
            cls.observe_reference(db, kind, label)
            if kind == 'quote' and len(serial) < 6:
                series_kind = 'quote_short'
        elif member is not None:
            db.execute('INSERT INTO numbook.member_series VALUES(?,?,?,?) ON CONFLICT(member_id,kind,prefix) '
                       'DO UPDATE SET high=max(high,excluded.high)', (member,series_kind,prefix,number))
        else:
            cls.observe(db, series_kind, prefix, number)
        if kind != 'certification':
            cls.remember(db,owner.split(':',1)[0],series_kind,prefix,number)
        return label


def migrate_saved_orders(projects):
    """Persist assigned references in linked files using the normal compare-and-replace operation."""
    from .commercial_documents import CommercialConflict, validate_commercial_documents
    register = projects.commercial_register()
    result = {'scan_pending': register['scan_pending'], 'updated_files': 0, 'updated_orders': 0,
              'errors': [], 'unreadable_files': register['error_count']}
    if register['scan_pending']:
        return result
    files = {}
    for card in register['documents']:
        if card.get('source_path') and card['kind'] in ('work_order', 'purchase_order'):
            files.setdefault((card['source_file'],card['source_revision']), {})[card['id']] = card
    for (identifier, revision), cards in sorted(files.items()):
        try:
            with projects.commercial_file(identifier, revision) as (_, snapshot, __, commit):
                commercial = snapshot['commercial_documents']
                validate_commercial_documents(commercial)
                changed = 0
                for doc in commercial['documents']:
                    card = cards.get(doc['id'])
                    if not card:
                        continue
                    order = doc['fields']['order']
                    linked = card['fields']['order']['work_order_reference']
                    if doc.get('reference') != card['reference'] or order['work_order_reference'] != linked:
                        doc['reference'] = card['reference']
                        order['work_order_reference'] = linked
                        changed += 1
                if changed:
                    validate_commercial_documents(commercial)
                    commit()
                    result['updated_files'] += 1
                    result['updated_orders'] += changed
        except (ValidationError, CommercialConflict, OSError) as error:
            result['errors'].append({'file_id':identifier, 'error':str(error)})
    return result
