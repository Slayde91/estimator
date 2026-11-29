"""Shared Home dashboard definitions and each staff member's favourites."""
from contextlib import contextmanager
from datetime import datetime, timezone
import json
import re
import sqlite3
from uuid import uuid4

from .catalog import ValidationError
from .dashboard_data import MAX_WIDGETS_PER_TAB, validate_config, validate_period_range


MAX_TABS = 21
MAX_TITLE = 120


class DashboardConflict(ValidationError):
    """The layout changed since the editor opened it."""


class DashboardNotFound(ValidationError):
    """The dashboard does not exist or was removed."""


def _identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}', value):
        raise ValidationError('Choose a valid dashboard, tab or widget identifier.')
    return value


def _title(value):
    if not isinstance(value, str):
        raise ValidationError('Enter a title.')
    text = value.strip()
    if not 1 <= len(text) <= MAX_TITLE or any(ord(c) < 32 or 0xD800 <= ord(c) <= 0xDFFF for c in text):
        raise ValidationError(f'Enter a single-line title of up to {MAX_TITLE} characters.')
    return text


def _fields(obj, names):
    if not isinstance(obj, dict) or obj.keys() != names:
        raise ValidationError('Invalid dashboard properties.')


def _resume_list(value):
    """A record-list location contains query choices only, never record payloads."""
    _fields(value, {'widgetId', 'signature', 'list'})
    _identifier(value['widgetId'])
    if not isinstance(value['signature'], str) or not re.fullmatch(r'[0-9a-f]{16}', value['signature']):
        raise ValidationError('Invalid dashboard properties.')
    state = value['list']
    _fields(state, {'group', 'series', 'search', 'page', 'pageSize', 'expanded'})
    if (not isinstance(state['search'], str) or len(state['search']) > 200
            or type(state['page']) is not int or not 1 <= state['page'] < 2**31
            or type(state['pageSize']) is not int or state['pageSize'] not in (10, 25, 50, 100, 200)
            or type(state['expanded']) is not bool):
        raise ValidationError('Invalid dashboard properties.')
    for group in (state['group'], state['series']):
        if group is None:
            continue
        _fields(group, {'key', 'label'})
        if (not isinstance(group['label'], str) or len(group['label']) > 500
                or not (group['key'] is None or type(group['key']) is bool
                        or isinstance(group['key'], str) and len(group['key']) <= 500)):
            raise ValidationError('Invalid dashboard properties.')
    return value


def _version(value):
    if type(value) is not int or not 0 <= value < 2**31:
        raise ValidationError('Include the current dashboard version.')
    return value


def _tabs(value):
    """Array order stores tab positions and the grid's reading order."""
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_TABS:
        raise ValidationError(f'A dashboard needs between 1 and {MAX_TABS} tabs.')
    seen = set()
    result = []
    for tab in value:
        _fields(tab, {'id', 'title', 'widgets'})
        tab_id = _identifier(tab['id'])
        if tab_id in seen:
            raise ValidationError('Each tab and widget needs a distinct identifier.')
        seen.add(tab_id)
        if not isinstance(tab['widgets'], list) or len(tab['widgets']) > MAX_WIDGETS_PER_TAB:
            raise ValidationError(f'Use up to {MAX_WIDGETS_PER_TAB} widgets on each tab.')
        widgets = []
        for widget in tab['widgets']:
            _fields(widget, {'id', 'title', 'width', 'type', 'config'})
            widget_id = _identifier(widget['id'])
            if widget_id in seen:
                raise ValidationError('Each tab and widget needs a distinct identifier.')
            seen.add(widget_id)
            width = widget['width']
            if type(width) is not int or not 1 <= width <= 3:
                raise ValidationError('A widget can span one, two or three columns.')
            kind = widget['type']
            if not isinstance(kind, str):
                raise ValidationError('Choose a valid widget type.')
            config = validate_config(kind, widget['config'])
            widgets.append({'id': widget_id, 'title': _title(widget['title']), 'type': kind,
                            'width': width, 'config': config})
        result.append({'id': tab_id, 'title': _title(tab['title']), 'widgets': widgets})
    return result


def _projects_and_orders_tab():
    return {'id': 'projects-and-orders', 'title': 'Projects and Orders', 'widgets': [
        {'id': source.replace('_', '-') + '-by-status', 'title': title, 'type': 'bar', 'width': 1,
         'config': {'source': source, 'measure': 'count', 'dimension': 'status',
                    'orientation': 'horizontal', 'show_labels': True}}
        for source, title in [('projects', 'Projects by status'), ('work_orders', 'Work Orders by status'),
                              ('purchase_orders', 'Purchase Orders by status')]
    ]}


def _default_tabs():
    return [
        {'id': 'pipeline', 'title': 'Pipeline', 'widgets': [
            {'id': 'lead-count', 'title': 'Total leads', 'type': 'aggregate', 'width': 1,
             'config': {'source': 'leads', 'measure': 'count'}},
            {'id': 'presented-quotes', 'title': 'Presented quote value (incl. GST)',
             'type': 'aggregate', 'width': 1, 'config': {'source': 'quotes', 'measure': 'sum',
             'filters': [{'field': 'status', 'op': 'eq', 'value': 'Presented'}]}},
            {'id': 'open-followups', 'title': 'Leads with open follow-ups', 'type': 'aggregate',
             'width': 1, 'config': {'source': 'leads', 'measure': 'count',
             'filters': [{'field': 'open_followup', 'op': 'eq', 'value': True}]}},
            {'id': 'lead-stages', 'title': 'Leads by stage', 'type': 'bar', 'width': 3,
             'config': {'source': 'leads', 'measure': 'count', 'dimension': 'stage'}},
        ]},
        {'id': 'my-work', 'title': 'My work', 'widgets': [
            {'id': 'requested-forms', 'title': 'My requested forms', 'type': 'table', 'width': 3,
             'config': {'source': 'forms', 'columns': ['name', 'status', 'creator', 'updated_at'],
                        'filters': [{'field': 'assignee', 'op': 'eq', 'value': '@me'},
                                    {'field': 'status', 'op': 'eq', 'value': 'requested'}]}},
        ]},
        _projects_and_orders_tab(),
    ]


def _now():
    return datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def _encoded(tabs):
    return json.dumps(tabs, ensure_ascii=True, separators=(',', ':'), sort_keys=True, allow_nan=False)


def _stored_tabs(raw):
    tabs = json.loads(raw)
    for tab in tabs:
        for widget in tab['widgets']:
            config = widget['config']
            if config['source'] == 'work_orders':
                for condition in config.get('filters', ()):
                    if condition['field'] == 'status' and condition.get('value') == 'Client Approval':
                        condition['value'] = 'In progress'
    return tabs


def _member_scope(user):
    return (_identifier(user['id']), user['role'], user.get('account_type') or '')


def _tab_period(period):
    if period is None or period == {'preset': 'all'}:
        return period
    return validate_period_range(period)


def _write_tab_period(db, dashboard_id, tab_id, scope, period):
    identity = (dashboard_id, tab_id, *scope)
    if period is None:
        db.execute("""DELETE FROM dashboard_tab_periods
                      WHERE dashboard_id=? AND tab_id=? AND member_id=? AND role=? AND account_type=?""", identity)
    else:
        db.execute("""INSERT INTO dashboard_tab_periods(dashboard_id,tab_id,member_id,role,account_type,period)
                      VALUES(?,?,?,?,?,?) ON CONFLICT(dashboard_id,tab_id,member_id,role,account_type)
                      DO UPDATE SET period=excluded.period""", (*identity, _encoded(period)))


def _visible_tabs(tabs, source_ids):
    if source_ids is None:
        return tabs
    visible = []
    for tab in tabs:
        widgets = [widget for widget in tab['widgets'] if widget['config']['source'] in source_ids]
        if widgets or not tab['widgets']:
            visible.append({**tab, 'widgets': widgets})
    return visible


def _add_projects_and_orders(db, stamp):
    row = db.execute("SELECT tabs FROM home_dashboards WHERE id='operations' AND deleted=0").fetchone()
    if not row:
        return
    tabs = _stored_tabs(row['tabs'])
    starter = _projects_and_orders_tab()
    target = next((tab for tab in tabs if tab['title'].casefold() == starter['title'].casefold()), None)
    used_ids = {item['id'] for tab in tabs for item in [tab, *tab['widgets']]}
    if target is None:
        target = {'id': starter['id'] if starter['id'] not in used_ids else str(uuid4()),
                  'title': starter['title'], 'widgets': []}
        tabs.append(target)

    # Reuse any unfiltered status charts the user already made in this tab.
    covered = {w['config']['source'] for w in target['widgets']
               if w['type'] in ('bar', 'line', 'pie') and w['config'].get('dimension') == 'status'
               and w['config'].get('measure', 'count') == 'count'
               and not w['config'].get('filters') and not w['config'].get('group')}
    missing = [w for w in starter['widgets'] if w['config']['source'] not in covered]
    if not missing:
        return
    for widget in missing:
        if widget['id'] in used_ids:
            widget['id'] = str(uuid4())
        target['widgets'].append(widget)
    db.execute("""UPDATE home_dashboards SET tabs=?,version=version+1,updated_at=?,updated_by=NULL
                  WHERE id='operations'""", (_encoded(_tabs(tabs)), stamp))


_SUMMARY = """d.id, d.title, d.version, d.created_at, d.updated_at, d.created_by, d.updated_by,
    EXISTS(SELECT 1 FROM dashboard_favourites f WHERE f.dashboard_id=d.id AND f.member_id=?) AS favourite"""


class DashboardLayouts:
    def __init__(self, store):
        self.store = store
        with self._connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS home_dashboards (
                    id TEXT PRIMARY KEY, title TEXT NOT NULL, tabs TEXT NOT NULL, version INTEGER NOT NULL,
                    created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT, updated_by TEXT,
                    copied_from TEXT, copied_version INTEGER, deleted INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS dashboard_favourites (
                    member_id TEXT NOT NULL, dashboard_id TEXT NOT NULL REFERENCES home_dashboards(id),
                    PRIMARY KEY(member_id, dashboard_id)
                );
                CREATE TABLE IF NOT EXISTS dashboard_resume (
                    member_id TEXT NOT NULL, role TEXT NOT NULL, account_type TEXT NOT NULL,
                    stamp INTEGER NOT NULL, location TEXT NOT NULL, PRIMARY KEY(member_id,role,account_type)
                );
                CREATE TABLE IF NOT EXISTS dashboard_tab_periods (
                    member_id TEXT NOT NULL, role TEXT NOT NULL, account_type TEXT NOT NULL,
                    dashboard_id TEXT NOT NULL REFERENCES home_dashboards(id), tab_id TEXT NOT NULL,
                    period TEXT NOT NULL, PRIMARY KEY(dashboard_id,tab_id,member_id,role,account_type)
                );
                CREATE TABLE IF NOT EXISTS home_dashboard_seed_updates (version INTEGER PRIMARY KEY);
            """)
            at = _now()
            # Serialize the seed update with normal saves. The marker survives user
            # deletions so reopening the app never recreates a removed tab or chart.
            db.execute('BEGIN IMMEDIATE')
            if db.execute('INSERT OR IGNORE INTO home_dashboard_seed_updates VALUES (2)').rowcount:
                _add_projects_and_orders(db, at)
            db.execute("""INSERT OR IGNORE INTO home_dashboards(id,title,tabs,version,created_at,updated_at)
                          VALUES ('operations','Operations',?,1,?,?)""", (_encoded(_tabs(_default_tabs())), at, at))

    @contextmanager
    def _connect(self, *, write=False):
        with self.store.connect() as db:
            db.row_factory = sqlite3.Row
            if write:
                db.execute('BEGIN IMMEDIATE')
            yield db

    def list(self, member_id):
        member_id = _identifier(member_id)
        with self._connect() as db:
            rows = db.execute(f"""SELECT {_SUMMARY} FROM home_dashboards d WHERE d.deleted=0
                               ORDER BY favourite DESC, d.title COLLATE NOCASE, d.id""", (member_id,))
            return {'dashboards': [{**dict(row), 'favourite': bool(row['favourite'])} for row in rows]}

    def resume(self, user):
        scope = _member_scope(user)
        with self._connect() as db:
            row = db.execute('SELECT stamp,location FROM dashboard_resume WHERE member_id=? AND role=? AND account_type=?',
                             scope).fetchone()
        return {'resume': {'stamp': row['stamp'], 'view': json.loads(row['location'])} if row else None}

    def remember(self, user, body):
        _fields(body, {'stamp', 'view'})
        stamp, view = body['stamp'], body['view']
        _fields(view, {'active', 'dashboardId', 'tabId', 'drill'})
        if type(stamp) is not int or not 1 <= stamp < 2**53 or type(view['active']) is not bool:
            raise ValidationError('Invalid dashboard properties.')
        if view['dashboardId'] is not None:
            _identifier(view['dashboardId'])
        if view['tabId'] is not None:
            if view['dashboardId'] is None:
                raise ValidationError('Invalid dashboard properties.')
            _identifier(view['tabId'])
        if view['drill'] is not None:
            if view['tabId'] is None:
                raise ValidationError('Invalid dashboard properties.')
            _resume_list(view['drill'])
        scope = _member_scope(user)
        with self._connect(write=True) as db:
            # Retries and late requests from another window must not undo a more recent user action.
            db.execute("""INSERT INTO dashboard_resume(member_id,role,account_type,stamp,location) VALUES(?,?,?,?,?)
                          ON CONFLICT(member_id,role,account_type) DO UPDATE SET stamp=excluded.stamp,location=excluded.location
                          WHERE excluded.stamp > dashboard_resume.stamp""", (*scope, stamp, _encoded(view)))
        return {'saved': True}

    @staticmethod
    def _read(db, identity, member_id):
        row = db.execute(f"""SELECT {_SUMMARY}, d.tabs FROM home_dashboards d WHERE d.id=? AND d.deleted=0""",
                         (member_id, identity)).fetchone()
        if row is None:
            raise DashboardNotFound('This dashboard is no longer available.')
        return {**dict(row), 'favourite': bool(row['favourite']), 'tabs': _stored_tabs(row['tabs'])}

    def get(self, dashboard_id, member_id):
        with self._connect() as db:
            return self._read(db, _identifier(dashboard_id), _identifier(member_id))

    def personal_layout(self, user, layout, source_ids=None):
        tabs = _visible_tabs(layout['tabs'], source_ids)
        visible = {tab['id'] for tab in tabs}
        with self._connect() as db:
            rows = db.execute("""SELECT tab_id,period FROM dashboard_tab_periods
                                 WHERE dashboard_id=? AND member_id=? AND role=? AND account_type=?""",
                              (layout['id'], *_member_scope(user)))
            periods = {row['tab_id']: json.loads(row['period']) for row in rows if row['tab_id'] in visible}
        return {**layout, 'tabs': tabs, 'tab_periods': periods}

    def set_tab_period(self, user, body, source_ids):
        _fields(body, {'dashboardId', 'tabId', 'period'})
        dashboard_id, tab_id = _identifier(body['dashboardId']), _identifier(body['tabId'])
        period = _tab_period(body['period'])
        scope = _member_scope(user)
        with self._connect(write=True) as db:
            layout = self._read(db, dashboard_id, scope[0])
            if not any(tab['id'] == tab_id for tab in _visible_tabs(layout['tabs'], source_ids)):
                raise DashboardNotFound('This dashboard tab is no longer available.')
            _write_tab_period(db, dashboard_id, tab_id, scope, period)
        return {'tabId': tab_id, 'period': period}

    @staticmethod
    def _conflict():
        return DashboardConflict('This dashboard has changed. Reload it before saving your changes.')

    def save(self, user, body):
        required = {'id', 'version', 'title', 'tabs'}
        if isinstance(body, dict) and 'new_tab_periods' in body:
            required.add('new_tab_periods')
        _fields(body, required)
        member_id = _identifier(user['id'])
        identity, version = _identifier(body['id']), _version(body['version'])
        tab_data = _tabs(body['tabs'])
        title, tabs = _title(body['title']), _encoded(tab_data)
        tab_ids = {tab['id'] for tab in tab_data}
        overrides = body.get('new_tab_periods', {})
        if not isinstance(overrides, dict) or not overrides.keys() <= tab_ids:
            raise ValidationError('Invalid dashboard properties.')
        overrides = {tab_id: _tab_period(period) for tab_id, period in overrides.items()}
        with self._connect(write=True) as db:
            row = db.execute('SELECT * FROM home_dashboards WHERE id=?', (identity,)).fetchone()
            if row and row['deleted']:
                raise DashboardNotFound('This dashboard is no longer available.')
            if row:
                # A retry after a lost acknowledgement must not create another revision.
                if row['version'] == version + 1 and row['updated_by'] == member_id and (row['title'], row['tabs']) == (title, tabs):
                    return self._read(db, identity, member_id)
                if row['version'] != version:
                    raise self._conflict()
                previous_tabs = {tab['id'] for tab in json.loads(row['tabs'])}
                if overrides.keys() & previous_tabs:
                    raise ValidationError('Invalid dashboard properties.')
                db.execute("""UPDATE home_dashboards SET title=?,tabs=?,version=version+1,updated_at=?,updated_by=?
                              WHERE id=?""", (title, tabs, _now(), member_id, identity))
                db.executemany('DELETE FROM dashboard_tab_periods WHERE dashboard_id=? AND tab_id=?',
                               ((identity, tab_id) for tab_id in previous_tabs - tab_ids))
            else:
                if version != 0:
                    raise DashboardNotFound('This dashboard is no longer available.')
                stamp = _now()
                db.execute("""INSERT INTO home_dashboards(id,title,tabs,version,created_at,updated_at,created_by,updated_by)
                              VALUES (?,?,?,1,?,?,?,?)""", (identity, title, tabs, stamp, stamp, member_id, member_id))
            for tab_id, period in overrides.items():
                _write_tab_period(db, identity, tab_id, _member_scope(user), period)
            return self._read(db, identity, member_id)

    def duplicate(self, user, body):
        _fields(body, {'id', 'version', 'new_id'})
        member_id = _identifier(user['id'])
        identity, new_id, version = _identifier(body['id']), _identifier(body['new_id']), _version(body['version'])
        with self._connect(write=True) as db:
            prior = db.execute('SELECT copied_from,copied_version,created_by,deleted FROM home_dashboards WHERE id=?',
                               (new_id,)).fetchone()
            if prior:
                if tuple(prior) == (identity, version, member_id, 0):
                    return self._read(db, new_id, member_id)
                raise self._conflict()
            old = self._read(db, identity, member_id)
            if old['version'] != version:
                raise self._conflict()
            tabs = old['tabs']
            for tab in tabs:
                tab['id'] = str(uuid4())
                for widget in tab['widgets']:
                    widget['id'] = str(uuid4())
            title = old['title'][:MAX_TITLE - len(' (copy)')].rstrip() + ' (copy)'
            stamp = _now()
            db.execute("""INSERT INTO home_dashboards(id,title,tabs,version,created_at,updated_at,created_by,
                          updated_by,copied_from,copied_version) VALUES (?,?,?,1,?,?,?,?,?,?)""",
                       (new_id, title, _encoded(tabs), stamp, stamp, member_id, member_id, identity, version))
            return self._read(db, new_id, member_id)

    def delete(self, user, body):
        _fields(body, {'id', 'version'})
        member_id = _identifier(user['id'])
        identity, version = _identifier(body['id']), _version(body['version'])
        with self._connect(write=True) as db:
            layout = db.execute('SELECT version,deleted,updated_by FROM home_dashboards WHERE id=?', (identity,)).fetchone()
            if layout is None:
                raise DashboardNotFound('This dashboard is no longer available.')
            if tuple(layout) == (version + 1, 1, member_id):
                return {'deleted': identity}
            if layout['deleted'] or version != layout['version']:
                raise self._conflict()
            # A tombstone prevents stale writes or reseeding from reviving a deleted layout.
            db.execute("""UPDATE home_dashboards SET deleted=1,version=version+1,updated_by=?,updated_at=?,
                          tabs='[]' WHERE id=?""", (member_id, _now(), identity))
            db.execute('DELETE FROM dashboard_favourites WHERE dashboard_id=?', (identity,))
            db.execute('DELETE FROM dashboard_tab_periods WHERE dashboard_id=?', (identity,))
            return {'deleted': identity}

    def favourite(self, member_id, body):
        _fields(body, {'id', 'favourite'})
        member_id, identity = _identifier(member_id), _identifier(body['id'])
        favourite = body['favourite']
        if type(favourite) is not bool:
            raise ValidationError('Choose whether to favourite this dashboard.')
        with self._connect(write=True) as db:
            if not db.execute('SELECT 1 FROM home_dashboards WHERE id=? AND deleted=0', (identity,)).fetchone():
                raise DashboardNotFound('This dashboard is no longer available.')
            if favourite:
                db.execute('INSERT OR IGNORE INTO dashboard_favourites(member_id,dashboard_id) VALUES (?,?)', (member_id, identity))
            else:
                db.execute('DELETE FROM dashboard_favourites WHERE member_id=? AND dashboard_id=?', (member_id, identity))
            return {'id': identity, 'favourite': favourite}
