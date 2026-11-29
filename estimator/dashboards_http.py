"""Authenticated Home dashboards backed by workspace layouts and live registers."""
from urllib.parse import parse_qs, urlsplit

from .catalog import ValidationError
from .dashboard_layouts import DashboardConflict, DashboardNotFound
from .dashboard_saved_lists import DashboardSavedLists


class DashboardsHTTP:
    def __init__(self, layouts, data):
        self.layouts = layouts
        self.data = data
        self.saved_lists = DashboardSavedLists(layouts)

    def _source_ids(self, user):
        if user['role'] == 'admin':
            return None
        return {source['id'] for source in self.data.catalogue(user)['sources']}

    def detail(self, dashboard_id, user):
        layout = self.layouts.get(dashboard_id, user['id'])
        return self.layouts.personal_layout(user, layout, self._source_ids(user))

    def dispatch(self, handler, route):
        if route != '/api/dashboards' and not route.startswith('/api/dashboards/'):
            return False
        user = handler.crm_user
        action = route.removeprefix('/api/dashboards').lstrip('/')
        query = parse_qs(urlsplit(handler.path).query, keep_blank_values=True)
        manager = user['role'] == 'admin'
        access_matches = handler.headers.get('X-Dashboard-Access') == f"{user['role']}:{user.get('account_type') or ''}"
        if action in ('resume', 'saved-lists', 'tab-period') and not access_matches:
            handler.send_payload(409, {'error': 'The signed-in account changed. Reopen Dashboards.'})
            return True
        try:
            if action == 'detail' and handler.command == 'GET' and set(query) == {'id'} and len(query['id']) == 1:
                result = self.detail(query['id'][0], user)
            elif action == 'saved-lists' and handler.command == 'GET' and set(query) == {'id'} and len(query['id']) == 1:
                result = self.saved_lists.read(user, self.detail(query['id'][0], user))
            elif action == 'saved-lists' and handler.command == 'POST' and not query:
                body = handler.read_json()
                result = self.saved_lists.change(user, self.detail(body.get('dashboardId'), user), body)
            elif query or action == 'detail':
                raise ValidationError('Choose valid dashboard parameters.')
            elif handler.command == 'GET' and action == '':
                result = {**self.layouts.list(user['id']), 'can_manage': manager}
            elif handler.command == 'GET' and action == 'sources':
                result = self.data.catalogue(user)
            elif action == 'resume' and handler.command in ('GET', 'POST'):
                result = self.layouts.resume(user) if handler.command == 'GET' else self.layouts.remember(user, handler.read_json())
            elif action == 'tab-period' and handler.command == 'POST':
                result = self.layouts.set_tab_period(user, handler.read_json(), self._source_ids(user))
            elif handler.command == 'POST' and action == 'query':
                result = self.data.query(user, handler.read_json())
            elif handler.command == 'POST' and action == 'favourite':
                result = self.layouts.favourite(user['id'], handler.read_json())
            elif handler.command == 'POST' and action in ('save', 'duplicate', 'delete'):
                if not manager:
                    handler.send_payload(403, {'error': 'An administrator account is required to edit dashboards.'})
                    return True
                body = handler.read_json()
                if action == 'save' and body.get('new_tab_periods') and not access_matches:
                    handler.send_payload(409, {'error': 'The signed-in account changed. Reopen Dashboards.'})
                    return True
                result = getattr(self.layouts, action)(user, body)
                if action != 'delete':
                    result = self.layouts.personal_layout(user, result)
            else:
                handler.send_payload(404, {'error': 'Dashboard endpoint not found.'})
                return True
            handler.send_payload(200, result)
        except DashboardConflict as error:
            handler.send_payload(409, {'error': str(error)})
        except DashboardNotFound as error:
            handler.send_payload(404, {'error': str(error)})
        return True
