"""Named local access, reusing Scheduler identities without exposing payroll or credentials.

Staff sign-in is required on this workstation. First-run provisioning uses the
same one-time administrator setup as Scheduler.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
from http.cookies import SimpleCookie, CookieError
from pathlib import Path
import json
import re
import sqlite3
import uuid
from .scheduler import SchedulerError
from .account_types import ACCOUNT_TYPES, PERSONAL_DASHBOARD_ROUTES, TECHNICIAN_TYPES, account_type, allows_local_request
from .catalog import ValidationError
from .documentation_catalog import (CALCULATOR_INSPECTION_ROUTES, CALCULATOR_REGISTER_ROUTES,
                                    INSPECTION_REGISTER_XLSX_ROUTES)

ROLES = ('none', 'viewer', 'editor')
ADMIN_WRITES = frozenset((
    '/api/dashboards/save', '/api/dashboards/duplicate', '/api/dashboards/delete',
    '/api/contacts/identity/merge', '/api/contacts/identity/undo',
    '/api/company-settings', '/api/currency-settings', '/api/invoice-bank-settings', '/api/document-numbering/migrate-orders',
    '/api/pricing/import', '/api/pricing/reset',
    '/api/configuration', '/api/projects/delete',
))
READ_POSTS = frozenset(('/api/calculate', '/api/calculators/calculate', '/api/addresses/search', '/api/travel/estimate', '/api/contacts/business-numbers',
    '/api/dashboards/query', '/api/documentation/statements/query', '/api/commercial/saved-open',
    '/api/penetration/calculate', '/api/penetration/definition', '/api/configuration/preview',
    '/api/projects/load', '/api/projects/details', '/api/projects/files',
    '/api/project/open', '/api/project/library-drafts/prepare', '/api/libraries/inspection-labels', '/api/certifications/workspaces',
    '/api/project/inspection-calculator-rows'))
EDIT_GETS = frozenset(('/api/libraries/technical/new',))
ADMIN_READS = frozenset(('/api/certifications/defaults/legacy', '/api/invoice-bank-settings'))
IDENTITY_READS = frozenset(('/api/commercial/work-order-labour','/api/record-resources','/api/record-resources/file','/api/certifications/defaults','/api/certifications/defaults/legacy','/api/scheduler/bootstrap'))
PERSONAL_NUMBERING = frozenset(('/api/numbering-settings', '/api/document-numbering', '/api/project-details'))
AUDIT_SEGMENTS = frozenset(('record-resources','upload','remove-file','file','api','contacts','accounts','leads','activity','identity','merge','undo','preview','suggestions','sync-project-details',
    'crm','project-participants','sites','commercial','follow-up','saved-save','saved-status','saved-issue','saved-delete',
    'save','save-as','status','issue','delete','derive','notes','attachment','ignore-source','restore-source',
    'project','projects','details','export','import','load','open','files','open-file','link-folder','estimate','prepare',
    'configuration','pricing','company-settings','invoice-bank-settings','project-details','document-numbering','numbering-settings','migrate-orders',
    'certifications','defaults','workspaces','discard','revisions','legacy','swms','rate-defaults','purchase-order-defaults','invoice-defaults','saved-invoice-defaults',
    'takeoffs','calculators','penetration','libraries','definition','validate-item','calculate','state','new','cover','pdf-covers',
    'documentation','download-files','template','reset','workflows','calculation',
    'forms','templates','entries','entry','assign','assignees','approve','reopen','history','staff',
    'dashboards','favourite','duplicate','resume','saved-lists','tab-period'))

def audit_route(route):
    # Path parameters may be bearer download tokens or private user text.
    # Store only fixed endpoint vocabulary, never a raw capability or filename.
    return '/'+'/'.join(part if part in AUDIT_SEGMENTS else '{parameter}' for part in route.split('/')[1:9])

def download_route(route):
    """Only generation/export routes may consume a progress capability."""
    frozen_id=r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
    if route in CALCULATOR_INSPECTION_ROUTES or route in CALCULATOR_REGISTER_ROUTES or route in INSPECTION_REGISTER_XLSX_ROUTES or route in {'/api/quote-report','/api/pricing/export','/api/project/export',
            '/api/project/full-schedule.pdf','/api/project/full-product-summary.pdf','/api/project/passive-fire-register.pdf',
            '/api/project/passive-fire-registers.pdf', '/api/documentation/statements.pdf',
            '/api/technical/item.pdf','/api/technical/item.xlsx','/api/penetration/item.pdf','/api/penetration/item.xlsx',
            '/api/penetration/report.pdf','/api/penetration/register.xlsx','/api/commercial/issue','/api/commercial/saved-issue','/api/swms/issue'}:
        return True
    return bool(re.fullmatch(r'/api/calculators/[a-z_]+/(?:report\.pdf|summary\.pdf|register\.xlsx|template)',route)
        or re.fullmatch(r'/api/quotes/[^/]+/report\.pdf',route)
        or re.fullmatch(r'/api/certifications/[a-z0-9-]{1,64}/revisions',route)
        # Native copies of existing immutable revisions are exports too. They
        # keep the same scoped read, saved destination and single-use receipt.
        or re.fullmatch(rf'/api/certifications/{frozen_id}/revisions/[1-9][0-9]{{0,9}}\.pdf',route)
        or re.fullmatch(rf'/api/documentation/{frozen_id}',route)
        or re.fullmatch(r'/api/takeoffs/sessions/[a-z0-9-]+/(?:(?:physical/)?export/(?:csv|xlsx|register-xlsx|schedule-xlsx|pdf|marked-pdf|markup-pdf)|pdf-tools)',route))

def _now():
    return datetime.now(timezone.utc).isoformat().replace('+00:00','Z')

def _json(value):
    return json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',', ':'))

def cookie_token(headers):
    values = SimpleCookie()
    try:
        values.load(headers.get('Cookie', ''))
    except CookieError:
        return None
    item = values.get('classifire_access')
    return item.value if item else None

class AccessError(ValidationError):
    def __init__(self, message, status=403):
        super().__init__(message)
        self.status = status

class CRMAccess:
    def __init__(self, path, scheduler):
        self.path = Path(path)
        self.scheduler = scheduler
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS crm_access_settings (
                    id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 1,
                    version INTEGER NOT NULL DEFAULT 1);
                INSERT OR IGNORE INTO crm_access_settings(id,enabled) VALUES(1,1);
                CREATE TABLE IF NOT EXISTS crm_access_roles (
                    member_id TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('none','viewer','editor')),
                    version INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS crm_access_audit (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor_id TEXT,
                    actor_name TEXT, action TEXT NOT NULL, target TEXT NOT NULL,
                    before_data TEXT, after_data TEXT);
                CREATE TABLE IF NOT EXISTS crm_request_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, request_id TEXT NOT NULL,
                    event TEXT NOT NULL CHECK(event IN ('attempt','response')),
                    at TEXT NOT NULL, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL,
                    method TEXT NOT NULL, route TEXT NOT NULL, status INTEGER, target_id TEXT,
                    UNIQUE(request_id,event));
            """)
            # Carry forward earlier installations where sign-in could be disabled.
            db.execute('UPDATE crm_access_settings SET enabled=1,version=version+1 WHERE id=1 AND enabled=0')

    @contextmanager
    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.path)
        db.row_factory = sqlite3.Row
        try:
            with db:
                yield db
        finally:
            db.close()

    def settings(self):
        with self.connect() as db:
            return dict(db.execute('SELECT enabled,version FROM crm_access_settings WHERE id=1').fetchone())

    def _member(self, token):
        with self.scheduler.connect() as db:
            row = self.scheduler._user(db, token, required=False)
            return dict(row) if row else None

    def user(self, token):
        member = self._member(token)
        if not member:
            return None
        typed = account_type(member)
        if typed == 'admin':
            role = 'admin'
        elif typed:
            role = 'none' if typed in TECHNICIAN_TYPES else 'editor'
        else:
            with self.connect() as db:
                assignment = db.execute('SELECT role FROM crm_access_roles WHERE member_id=?',(member['id'],)).fetchone()
            role = assignment['role'] if assignment else 'none'
        return {'id':member['id'], 'name':member['name'], 'email':member['email'], 'role':role,
                'account_type':typed}

    def staff(self, include_roles=False):
        """Minimal active assignment roster, deliberately excluding pay/password data."""
        with self.scheduler.connect() as db:
            if not include_roles:
                return [dict(row) for row in db.execute(
                    'SELECT id,name FROM scheduler_members WHERE active=1 ORDER BY name COLLATE NOCASE,id')]
            members = [dict(row) for row in db.execute(
                'SELECT id,name,role,account_type FROM scheduler_members WHERE active=1 ORDER BY name COLLATE NOCASE,id')]
        with self.connect() as db:
            roles = dict(db.execute('SELECT member_id,role FROM crm_access_roles'))
        for member in members:
            member['account_type'] = typed = account_type(member)
            if member['role'] != 'admin':
                member['role'] = ('none' if typed in TECHNICIAN_TYPES else 'editor' if typed
                                  else roles.get(member['id'], 'none'))
        return members

    def session(self, token):
        config=self.settings()
        return {'enabled':True, 'version':config['version'], 'user':self.user(token)}

    def _admin(self, token):
        user=self.user(token)
        if not user:
            raise AccessError('Sign in to manage staff access.',401)
        if user['role']!='admin':
            raise AccessError('An administrator account is required.')
        return user

    def _audit(self, db, user, action, target, before, after):
        db.execute('INSERT INTO crm_access_audit(at,actor_id,actor_name,action,target,before_data,after_data) VALUES(?,?,?,?,?,?,?)',
                   (_now(),user.get('id'),user.get('name'),action,target,_json(before),_json(after)))

    def members(self, token):
        self._admin(token)
        with self.scheduler.connect() as db:
            rows=[dict(row) for row in db.execute(
                'SELECT id,name,email,active,role,account_type,version FROM scheduler_members ORDER BY name COLLATE NOCASE,id')]
        with self.connect() as db:
            assignments={row['member_id']:dict(row) for row in db.execute('SELECT * FROM crm_access_roles')}
        for row in rows:
            assignment=assignments.get(row['id'],{})
            row['account_type']=account_type(row)
            row['member_version']=row.pop('version')
            row['scheduler_role']=row.pop('role')
            row['role']='admin' if row['scheduler_role']=='admin' else assignment.get('role','none')
            row['version']=assignment.get('version',0)
            row['active']=bool(row['active'])
        return {'members':rows}

    def assign(self, payload, token):
        return self._assign_roles([payload], token)[0]

    def assign_many(self, payload, token):
        if not isinstance(payload, dict) or set(payload) != {'changes'}:
            raise AccessError('Include the team access changes.', 400)
        return {'members': self._assign_roles(payload['changes'], token)}

    def _assign_roles(self, changes, token):
        user=self._admin(token)
        if not isinstance(changes, list) or not changes:
            raise AccessError('Include at least one team access change.', 400)
        members = set()
        for change in changes:
            if not isinstance(change, dict) or set(change) != {'member_id', 'role', 'version'}:
                raise AccessError('Include the staff member, access role and current version.', 400)
            if change['role'] not in ROLES or type(change['version']) is not int or change['version'] < 0:
                raise AccessError('Choose a valid staff access role and version.', 400)
            key = change['member_id']
            try:
                if not isinstance(key, str) or str(uuid.UUID(key)) != key:
                    raise ValueError()
            except ValueError:
                raise AccessError('Choose an existing staff member.', 400) from None
            if key in members:
                raise AccessError('Include each team member once.', 400)
            members.add(key)
        with self.scheduler.connect() as db:
            for change in changes:
                key = change['member_id']
                member = db.execute('SELECT role,account_type FROM scheduler_members WHERE id=?', (key,)).fetchone()
                if not member:
                    raise AccessError('Choose an existing staff member.', 400)
                if member['role'] == 'admin':
                    raise AccessError('Team administrators retain administrator access. Manage their team role in Scheduler.', 400)
                if member['account_type']:
                    raise AccessError('Update this member’s Account Type in Settings.', 409)
        results = []
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            for change in changes:
                key = change['member_id']
                previous = db.execute('SELECT role,version FROM crm_access_roles WHERE member_id=?', (key,)).fetchone()
                version = previous['version'] if previous else 0
                if version != change['version']:
                    raise AccessError('Staff access changed in another window. Reload before saving.', 409)
                if previous and previous['role'] == change['role']:
                    results.append({'member_id': key, **dict(previous)})
                    continue
                result = {'member_id': key, 'role': change['role'], 'version': version + 1}
                db.execute('INSERT INTO crm_access_roles VALUES(?,?,?) ON CONFLICT(member_id) DO UPDATE SET role=excluded.role,version=excluded.version',
                           (key, result['role'], result['version']))
                self._audit(db, user, 'access.role', key, dict(previous) if previous else None, result)
                results.append(result)
        return results

    def assign_account_types(self, payload, token, actor_id):
        if not isinstance(payload, dict) or set(payload) != {'changes'}:
            raise AccessError('Include the account type changes.', 400)
        changes = payload['changes']
        if not isinstance(changes, list) or not 0 < len(changes) <= 500:
            raise AccessError('Include one or more team members.', 400)
        updates, members = [], set()
        for change in changes:
            if not isinstance(change, dict) or set(change) != {'member_id', 'account_type', 'version'}:
                raise AccessError('Include a team member, account type and current version.', 400)
            member, target, version = (change[key] for key in ('member_id', 'account_type', 'version'))
            if (not isinstance(member, str) or type(version) is not int or version < 1
                    or target not in ACCOUNT_TYPES):
                raise AccessError('Choose a valid team member and account type.', 400)
            try:
                if str(uuid.UUID(member)) != member:
                    raise ValueError()
            except ValueError:
                raise AccessError('Choose a valid team member.', 400) from None
            if member in members:
                raise AccessError('Include each team member once.', 400)
            updates.append((member, target, version))
            members.add(member)
        return self.scheduler.assign_account_types(token, actor_id, updates)

    def configure(self,payload,token):
        self._admin(token)
        if not isinstance(payload,dict) or set(payload)!={'enabled','version'} or type(payload['enabled']) is not bool or type(payload['version']) is not int:
            raise AccessError('Include the sign-in preference and current version.',400)
        if not payload['enabled']:
            raise AccessError('Staff sign-in is required.')
        settings=self.settings()
        if settings['version']!=payload['version']:
            raise AccessError('Staff access changed in another window. Reload before saving.',409)
        return settings

    def activate_named_access(self):
        """Release cutover only: do not invent an administrator or reset credentials."""
        with self.scheduler.connect() as db:
            if not db.execute("SELECT 1 FROM scheduler_members WHERE role='admin' AND active=1").fetchone():
                raise AccessError('Set up an active team administrator before requiring sign-in.',400)
        return self.settings()

    def begin_request(self,user,method,route):
        # Commit the attribution before attempting a mutation in another store.
        # A missing response event means outcome unknown, never assumed failure.
        request_id=str(uuid.uuid4())
        with self.connect() as db:
            db.execute('INSERT INTO crm_request_events(request_id,event,at,actor_id,actor_name,method,route) VALUES(?,?,?,?,?,?,?)',
                       (request_id,'attempt',_now(),user['id'],user['name'],method,audit_route(route)))
        return request_id

    def finish_request(self,handler,status,payload):
        request_id=getattr(handler,'crm_request_id',None)
        if not request_id or getattr(handler,'crm_request_recorded',False):
            return
        target=None
        if 200 <= status < 300 and isinstance(payload,dict):
            candidate=payload.get('id')
            if not candidate and isinstance(payload.get('document'),dict):
                candidate=payload['document'].get('id')
            if isinstance(candidate,str):
                try:
                    if str(uuid.UUID(candidate))==candidate:
                        target=candidate
                except ValueError:
                    pass
        with self.connect() as db:
            db.execute('INSERT OR IGNORE INTO crm_request_events(request_id,event,at,actor_id,actor_name,method,route,status,target_id) '
                       "SELECT request_id,'response',?,actor_id,actor_name,method,route,?,? FROM crm_request_events WHERE request_id=? AND event='attempt'",
                       (_now(),status,target,request_id))
        handler.crm_request_recorded=True

    def audit(self,token):
        self._admin(token)
        with self.connect() as db:
            attempts=[dict(row) for row in db.execute("SELECT a.request_id,a.at,a.actor_name,a.method,a.route,r.status,r.target_id "
                "FROM crm_request_events a LEFT JOIN crm_request_events r ON r.request_id=a.request_id AND r.event='response' "
                "WHERE a.event='attempt' ORDER BY a.id DESC LIMIT 100")]
            changes=[dict(row) for row in db.execute('SELECT at,actor_name,action,target FROM crm_access_audit ORDER BY id DESC LIMIT 100')]
        return {'requests':attempts,'access_changes':changes}

    def authorize(self,handler,route):
        """Authorize before any API adapter or local download is invoked."""
        handler.crm_request_id=None
        handler.crm_request_recorded=False
        handler.crm_request_target=None
        protected=route.startswith(('/api/','/download-files/'))
        # Only the entry page selects different public HTML by staff identity.
        user=self.user(cookie_token(handler.headers)) if protected or route in ('/', '/index.html') else None
        handler.crm_actor={'id':user['id'],'name':user['name']} if user else None
        handler.crm_user=user
        expected=handler.headers.get('X-CRM-Member')
        identity=user['id'] if user else 'anonymous'
        read_operation=handler.command == 'POST' and route in READ_POSTS
        if route == '/api/travel/estimate' and read_operation and expected is not None and expected != identity:
            raise AccessError('The signed-in staff account changed. Reload this tab before continuing.',409)
        if route == '/api/commercial/saved-open' and read_operation and user and expected != identity:
            raise AccessError('The signed-in staff account changed. Reload this tab before continuing.',409)
        if (route == '/api/dashboards' or route.startswith('/api/dashboards/')) and expected is not None and expected != identity:
            raise AccessError('The signed-in staff account changed. Reload this tab before continuing.',409)
        if handler.command in ('GET','HEAD') and (route in IDENTITY_READS or route in ADMIN_READS or route in PERSONAL_NUMBERING or route.startswith('/api/forms/')) and expected is not None and expected != identity:
            raise AccessError('The signed-in staff account changed. Reload this tab before continuing.',409)
        bound_mutation=route.startswith('/api/') and not route.startswith('/api/scheduler/') and (
            handler.command not in ('GET','HEAD') and not read_operation or route in EDIT_GETS)
        if bound_mutation and (user or expected is not None) and expected != identity:
            raise AccessError('The signed-in staff account changed. Reload this tab before saving.',409)
        if route in ADMIN_READS:
            if not user:
                raise AccessError('Sign in to use CLASSIFIRE.',401)
            if user['role'] != 'admin':
                raise AccessError('An administrator account is required.')
        if route.startswith('/api/scheduler/'):
            return
        if not protected:
            return
        if not user:
            raise AccessError('Sign in to use CLASSIFIRE.',401)
        if route == '/api/addresses/search' and read_operation:
            if expected is not None and expected != identity:
                raise AccessError('The signed-in staff account changed. Reload this tab before continuing.',409)
            # Scheduler-only staff may search the map. The handler excludes CRM addresses for them.
            return
        if route == '/api/currency-settings' and handler.command in ('GET','HEAD'):
            return
        role=user['role']
        typed=user['account_type']
        if typed and typed != 'admin':
            read = handler.command in ('GET', 'HEAD') and route not in EDIT_GETS or read_operation
            admin_only = route in ADMIN_WRITES | ADMIN_READS and route not in ('/api/configuration', '/api/pricing/import')
            if not allows_local_request(typed, route, read=read, admin_only=admin_only):
                raise AccessError('Your Account Type does not permit this action.')
            if not read:
                handler.crm_request_id=self.begin_request(user,handler.command,route)
            return
        if role=='none':
            raise AccessError('Your staff account has Scheduler access only. Ask an administrator for CRM access.')
        if handler.command in ('GET','HEAD') and route not in EDIT_GETS:
            return
        if bound_mutation and expected != user['id']:
            raise AccessError('The signed-in staff account changed. Reload this tab before saving.',409)
        if route in ADMIN_WRITES:
            if role!='admin':
                raise AccessError('An administrator account is required.')
        elif role not in ('editor','admin') and not read_operation and route not in PERSONAL_NUMBERING | PERSONAL_DASHBOARD_ROUTES:
            raise AccessError('This account has view-only access. An editor is required to make changes.')
        if not read_operation:
            handler.crm_request_id=self.begin_request(user,handler.command,route)

class AccessHTTP:
    def __init__(self,access):
        self.access=access

    def dispatch(self,handler,route):
        if not route.startswith('/api/access/'):
            return False
        action=route.removeprefix('/api/access/')
        token=cookie_token(handler.headers)
        headers={}
        try:
            if handler.command=='GET' and action=='session':
                result=self.access.session(token)
            elif handler.command=='GET' and action=='members':
                result=self.access.members(token)
            elif handler.command=='GET' and action=='audit':
                result=self.access.audit(token)
            elif handler.command=='POST':
                if handler.headers.get('Sec-Fetch-Site')=='cross-site':
                    raise AccessError('Open staff access in the local CLASSIFIRE application.')
                body=handler.read_json()
                if action in {'roles','settings','account-types'}:
                    user=self.access._admin(token)
                    if handler.headers.get('X-CRM-Member') != user['id']:
                        raise AccessError('The signed-in staff account changed. Reload this tab before saving.',409)
                if action in {'login','setup'}:
                    if action=='login' and (not isinstance(body,dict) or set(body)!={'email','password'}):
                        raise AccessError('Enter your staff email and password.',400)
                    value=self.access.scheduler.write(action,body)
                    session=value['token']
                    headers['Set-Cookie']=f'classifire_access={session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000'
                    result=self.access.session(session)
                elif action=='logout':
                    if token:
                        try:self.access.scheduler.write('logout',{},token)
                        except SchedulerError:pass
                    headers['Set-Cookie']=['classifire_access=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0',
                        'classifire_scheduler=; HttpOnly; SameSite=Strict; Path=/api/scheduler; Max-Age=0']
                    result={'signed_out':True}
                elif action=='roles':
                    result=(self.access.assign_many(body, token) if isinstance(body, dict) and 'changes' in body
                            else self.access.assign(body, token))
                elif action=='account-types':
                    result=self.access.assign_account_types(body, token, user['id'])
                elif action=='settings':
                    result=self.access.configure(body,token)
                else:
                    raise AccessError('Staff access action not found.',404)
            else:
                raise AccessError('Staff access action not found.',404)
            handler.send_payload(200,result,headers=headers)
        except AccessError as error:
            handler.send_payload(error.status,{'error':str(error)})
        except SchedulerError as error:
            handler.send_payload(error.status_code,{'error':str(error)})
        return True

