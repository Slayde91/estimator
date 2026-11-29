"""Named, personal shortcuts to live dashboard queries."""
import json

from .catalog import ValidationError
from .dashboard_layouts import DashboardConflict, DashboardNotFound, _fields, _identifier, _resume_list, _title, _version


class DashboardSavedLists:
    def __init__(self, layouts):
        self.layouts = layouts
        with layouts._connect() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS dashboard_saved_lists (
                member_id TEXT NOT NULL, role TEXT NOT NULL, account_type TEXT NOT NULL,
                dashboard_id TEXT NOT NULL REFERENCES home_dashboards(id), id TEXT NOT NULL,
                tab_id TEXT NOT NULL, widget_id TEXT NOT NULL, title TEXT NOT NULL,
                definition TEXT NOT NULL, target TEXT NOT NULL,
                PRIMARY KEY (member_id,role,account_type,dashboard_id,id))""")

    @staticmethod
    def _scope(user, dashboard_id):
        return (user['id'], user['role'], user.get('account_type') or '', dashboard_id)

    @staticmethod
    def _definitions(layout):
        fields = ('source', 'dimension', 'group', 'granularity', 'filters', 'filter_mode', 'sort', 'columns')
        definitions = {}
        for tab in layout['tabs']:
            for widget in tab['widgets']:
                config = widget['config']
                definition = [widget['type'], *(config.get(key) for key in fields)]
                if 'date_period' in config:
                    definition.append(config['date_period'])
                definitions[tab['id'], widget['id']] = json.dumps(definition, sort_keys=True)
        return definitions

    def read(self, user, layout):
        definitions = self._definitions(layout)
        with self.layouts._connect() as db:
            rows = db.execute("""SELECT * FROM dashboard_saved_lists
                WHERE member_id=? AND role=? AND account_type=? AND dashboard_id=?
                ORDER BY title COLLATE NOCASE,id""", self._scope(user, layout['id']))
            return {'lists': [{'id': row['id'], 'title': row['title'], 'tabId': row['tab_id'],
                               **json.loads(row['target'])} for row in rows
                              if definitions.get((row['tab_id'], row['widget_id'])) == row['definition']]}

    def change(self, user, layout, body):
        scope = self._scope(user, layout['id'])
        identity = _identifier(body.get('id'))
        operation = body.get('operation')
        common = {'operation', 'dashboardId', 'id'}
        if operation == 'remove':
            _fields(body, common)
            with self.layouts._connect(write=True) as db:
                db.execute("""DELETE FROM dashboard_saved_lists
                    WHERE member_id=? AND role=? AND account_type=? AND dashboard_id=? AND id=?""",
                           (*scope, identity))
            return {'removed': identity}
        if operation != 'save':
            raise ValidationError('Choose valid dashboard parameters.')
        _fields(body, common | {'tabId', 'version', 'title', 'target'})
        title, tab_id, target = _title(body['title']), _identifier(body['tabId']), _resume_list(body['target'])
        definition = self._definitions(layout).get((tab_id, target['widgetId']))
        if definition is None:
            raise DashboardNotFound('The original list is no longer available in this dashboard.')
        version = _version(body['version'])
        with self.layouts._connect(write=True) as db:
            current = db.execute('SELECT version FROM home_dashboards WHERE id=? AND deleted=0', (layout['id'],)).fetchone()
            if not current or current['version'] != version or layout['version'] != version:
                raise DashboardConflict('This dashboard has changed. Reload it before saving your changes.')
            db.execute("""INSERT INTO dashboard_saved_lists
                (member_id,role,account_type,dashboard_id,id,tab_id,widget_id,title,definition,target)
                VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING""",
                       (*scope, identity, tab_id, target['widgetId'], title, definition, json.dumps(target)))
        return {'saved': identity}
