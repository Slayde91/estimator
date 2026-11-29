"""Permission-scoped dashboard queries over the same registers used by CLASSIFIRE."""

from calendar import monthrange
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from hashlib import sha256
import json
import logging
import operator
import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .account_types import allows_local_request
from .catalog import ValidationError
from .commercial_documents import STATUSES
from .contacts import LEAD_STATUSES
from .dashboard_projects import project_rows
from .currency import current_currency, document_currency
from .forms import FormError
from .project_file import PROJECT_STATUSES
from .scheduler import SchedulerError


MAX_WIDGETS_PER_TAB = 43
OPERATORS = {
    'text': ('eq', 'ne', 'contains', 'empty', 'not_empty'),
    'select': ('eq', 'ne', 'empty', 'not_empty'),
    'person': ('eq', 'ne', 'contains', 'empty', 'not_empty'),
    'boolean': ('eq', 'ne'),
    'money': ('eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'empty', 'not_empty'),
    'number': ('eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'empty', 'not_empty'),
    'date': ('eq', 'ne', 'lt', 'gt', 'lte', 'gte', 'empty', 'not_empty'),
}
COMPARISONS = {'lt': operator.lt, 'gt': operator.gt, 'lte': operator.le, 'gte': operator.ge}


def _field(identity, label, kind='text', options=None):
    result = {'id': identity, 'label': label, 'type': kind, 'operators': list(OPERATORS[kind])}
    if options is not None:
        result['options'] = list(options)
    return result


COMMERCIAL_KINDS = {'quotes': 'quote', 'work_orders': 'work_order', 'purchase_orders': 'purchase_order',
                    'invoices': 'invoice'}


def _commercial_fields(kind):
    fields = [_field('reference', 'Quote reference' if kind == 'quote' else 'Number')]
    if kind != 'quote':
        fields.append(_field('project_no', 'Project No.'))
    fields.append(_field('supplier', 'Supplier') if kind == 'purchase_order' else _field('client', 'Client'))
    if kind == 'work_order':
        fields.append(_field('subject', 'Subject'))
    if kind == 'invoice':
        fields.extend([_field('invoice_date', 'Invoice date', 'date'), _field('due_date', 'Due date', 'date'),
                       _field('paid_at', 'Payment date', 'date')])
    return fields + [_field('status', 'Status', 'select', STATUSES[kind]),
                     _field('amount', 'Estimated cost (including GST)' if kind == 'work_order' else 'Grand total (incl. GST)', 'money'),
                     _field('created_at', 'Created', 'date'), _field('updated_at', 'Updated', 'date')]


FIELDS = {
    'leads': [_field('name', 'Lead'), _field('stage', 'Stage', 'select', LEAD_STATUSES),
              _field('owner', 'Owner', 'person'), _field('company', 'Company'),
              _field('open_followup', 'Has open follow-up', 'boolean'),
              _field('follow_up_date', 'Follow-up date', 'date'), _field('created_at', 'Created', 'date')],
    'projects': [_field('name', 'Project'), _field('project_no', 'Project No.'), _field('client', 'Client'),
                 _field('site_address', 'Site address'), _field('status', 'Status', 'select', PROJECT_STATUSES),
                 _field('updated_at', 'Updated', 'date')],
    **{source: _commercial_fields(kind) for source, kind in COMMERCIAL_KINDS.items()},
    'forms': [_field('name', 'Form'), _field('status', 'Status', 'select', ('requested', 'draft', 'submitted')),
              _field('assignee', 'Assigned to', 'person'), _field('creator', 'Created by', 'person'),
              _field('updated_at', 'Updated', 'date'), _field('created_at', 'Created', 'date')],
    'time_entries': [_field('member', 'Team member', 'person'), _field('start', 'Clock-in date', 'date'),
                     _field('end', 'Clock-out date', 'date'), _field('work_order', 'Work Order'),
                     _field('project_no', 'Project No.'), _field('status', 'Status', 'select', ('Clocked in', 'Completed')),
                     _field('amount', 'Paid hours', 'number')],
}
FIELD_MAP = {source: {field['id']: field for field in fields} for source, fields in FIELDS.items()}
SOURCES = {'leads': ('Leads', '/api/contacts/directory'), 'quotes': ('Quotes', '/api/commercial/register'),
           'projects': ('Projects', '/api/projects'), 'work_orders': ('Work Orders', '/api/commercial/register'),
           'purchase_orders': ('Purchase Orders', '/api/commercial/register'),
           'invoices': ('Invoices', '/api/commercial/register'), 'time_entries': ('Scheduler / Time entries', '/api/scheduler/state'),
           'forms': ('Form records', '/api/forms/entries')}
CONFIG_CHOICES = {
    'filter_mode': ('and', 'or'), 'sort': ('position', 'alphabetical', 'value_desc', 'value_asc'),
    'granularity': ('day', 'week', 'month', 'quarter', 'year'), 'orientation': ('horizontal', 'vertical'),
}
TOGGLES = ('omit_zero', 'stacked', 'show_labels', 'show_legend')
CONFIG_KEYS = {'source', 'measure', 'dimension', 'group', 'filters', 'columns', 'limit', 'date_period', *CONFIG_CHOICES, *TOGGLES}
TYPES = ('aggregate', 'bar', 'line', 'pie', 'table')
DATE_PERIODS = ('this_month', 'last_month', 'last_7_days', 'last_30_days', 'this_year', 'custom')


def _one_of(value, choices):
    return isinstance(value, str) and value in choices


def _money(value):
    if value is None or isinstance(value, bool):
        return None
    try:
        result = Decimal(str(value))
        return result if result.is_finite() else None
    except InvalidOperation:
        return None


def _filter_value(field, value):
    kind = field['type']
    if kind == 'boolean':
        if type(value) is bool:
            return value
    elif kind in ('money', 'number'):
        if (isinstance(value, (str, float, int)) and len(str(value)) <= 40
                and re.fullmatch(r'-?\d{1,20}(?:\.\d{1,10})?', str(value))):
            return str(value)
    elif isinstance(value, str) and len(value) <= 500 and value.strip():
        if kind == 'select' and value in field['options']:
            return value
        if kind == 'date':
            try:
                if date.fromisoformat(value).isoformat() == value:
                    return value
            except ValueError:
                pass
        if kind in ('text', 'person'):
            return value.strip()
    raise ValidationError(f"Choose a valid filter value for {field['label']}.")


def _conditions(items, fields, maximum):
    if not isinstance(items, list) or len(items) > maximum:
        raise ValidationError(f'Use up to {maximum} filter conditions.')
    result = []
    for item in items:
        if not isinstance(item, dict) or set(item) - {'field', 'op', 'value'} or not _one_of(item.get('field'), fields):
            raise ValidationError('Choose an available filter field.')
        field, op = fields[item['field']], item.get('op')
        if not _one_of(op, field['operators']):
            raise ValidationError('Choose a condition that matches the field type.')
        clean = {'field': field['id'], 'op': op}
        if op not in ('empty', 'not_empty'):
            clean['value'] = _filter_value(field, item.get('value'))
        result.append(clean)
    return result


def validate_period_range(period):
    if not isinstance(period, dict) or not _one_of(period.get('preset'), DATE_PERIODS):
        raise ValidationError('Choose a valid reporting period.')
    custom = period['preset'] == 'custom'
    if set(period) != ({'preset', 'start', 'end'} if custom else {'preset'}):
        raise ValidationError('Choose a valid reporting period.')
    if custom:
        try:
            start = _filter_value({'type': 'date', 'label': 'Start date'}, period['start'])
            end = _filter_value({'type': 'date', 'label': 'End date'}, period['end'])
        except ValidationError:
            raise ValidationError('Choose a valid reporting period.') from None
        if start > end:
            raise ValidationError('The end date must be on or after the start date.')
    return dict(period)


def _validate_period(period, fields):
    if not isinstance(period, dict):
        raise ValidationError('Choose a valid reporting period.')
    field = period.get('field')
    if not _one_of(field, fields) or fields[field]['type'] != 'date':
        raise ValidationError('Choose a date field for the reporting period.')
    return {'field': field, **validate_period_range({k: v for k, v in period.items() if k != 'field'})}


def _resolve_period(period, today):
    preset = period['preset']
    if preset == 'custom':
        return period
    if preset == 'last_month':
        end = today.replace(day=1) - timedelta(days=1)
        start = end.replace(day=1)
    elif preset == 'this_month':
        start = today.replace(day=1)
        end = today.replace(day=monthrange(today.year, today.month)[1])
    elif preset == 'this_year':
        start, end = today.replace(month=1, day=1), today.replace(month=12, day=31)
    else:
        days = 7 if preset == 'last_7_days' else 30
        start, end = today - timedelta(days=days - 1), today
    return {**period, 'start': start.isoformat(), 'end': end.isoformat()}


def validate_config(widget_type, config):
    """One allowlist for both stored layouts and transient query previews."""
    if not _one_of(widget_type, TYPES) or not isinstance(config, dict) or set(config) - CONFIG_KEYS:
        raise ValidationError('Choose a supported widget and configuration.')
    source = config.get('source')
    if not _one_of(source, SOURCES):
        raise ValidationError('Choose a dashboard data source.')
    fields = FIELD_MAP[source]
    result = dict(config)
    measure = config.get('measure', 'count')
    if not _one_of(measure, ('count', 'sum', 'average', 'min', 'max')) or measure != 'count' and 'amount' not in fields:
        raise ValidationError('Choose a measure available for this source.')
    for key in ('dimension', 'group'):
        if key in config and config[key] != '' and not _one_of(config[key], fields):
            raise ValidationError('Choose an available grouping field.')
    if widget_type in ('bar', 'line', 'pie') and not config.get('dimension'):
        raise ValidationError('Choose a category for the chart.')
    if config.get('group') and (widget_type not in ('bar', 'line') or config['group'] == config.get('dimension')):
        raise ValidationError('Choose a different secondary grouping field for this chart.')
    if 'columns' in config or widget_type == 'table':
        cols = config.get('columns')
        if (not isinstance(cols, list) or not 1 <= len(cols) <= len(fields)
                or any(not _one_of(col, fields) for col in cols) or len(set(cols)) != len(cols)):
            raise ValidationError('Choose distinct, available table columns.')
    for key, choices in CONFIG_CHOICES.items():
        if key in config and not _one_of(config[key], choices):
            raise ValidationError(f"Choose a valid {key.replace('_', ' ')}.")
    if any(key in config and type(config[key]) is not bool for key in TOGGLES):
        raise ValidationError('Choose a valid chart display option.')
    if 'limit' in config and (type(config['limit']) is not int or not 1 <= config['limit'] <= 200):
        raise ValidationError('Choose between 1 and 200 rows.')
    if 'filters' in config:
        result['filters'] = _conditions(config['filters'], fields, 20)
    if 'date_period' in config:
        result['date_period'] = _validate_period(config['date_period'], fields)
    return result


def _allowed(user, source):
    if not user or not user.get('id'):
        return False
    if source == 'time_entries':
        # Scheduler authorises the member and limits their rows in its own store.
        return True
    typed = user.get('account_type')
    if typed and typed != 'admin':
        return allows_local_request(typed, SOURCES[source][1], read=True, admin_only=False)
    return user.get('role') in ('admin', 'editor', 'viewer')


def _person(record, id_field, name_field):
    # Staff IDs drive equality and grouping, even when two members share a name.
    identity, name = record.get(id_field), record.get(name_field)
    return (identity, name or identity) if identity else None


def _local_date(value, zone):
    if not value:
        return None
    try:
        if len(value) == 10:
            return date.fromisoformat(value).isoformat()
        stamp = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if stamp.tzinfo is None:
            stamp = stamp.replace(tzinfo=timezone.utc)
        return stamp.astimezone(zone).date().isoformat()
    except (ValueError, TypeError, OverflowError):
        return None


def _digest(value):
    payload = json.dumps(value, sort_keys=True, separators=(',', ':'), default=str)
    return sha256(payload.encode('utf-8')).hexdigest()


class DashboardData:
    def __init__(self, contacts, projects, forms, scheduler=None):
        self.contacts, self.projects, self.forms, self.scheduler = contacts, projects, forms, scheduler

    def catalogue(self, user):
        return {'sources': [{'id': source, 'label': SOURCES[source][0], 'fields': fields}
                            for source, fields in FIELDS.items() if _allowed(user, source)]}

    def _leads(self):
        directory = self.contacts.list(lead_board=True)
        current = {row['id']: row for row in directory['leads']}
        for receipt in directory['converted_leads']:
            identity = receipt['lead_id']
            current[identity] = {**(receipt.get('snapshot') or {}), 'id': identity, 'status': 'Converted'}
        rows = []
        for record in current.values():
            active = record['status'] != 'Converted'
            rows.append({'id': record['id'], 'name': record.get('name'), 'company': record.get('company'),
                         'link': {'id': record['id'], 'converted': not active},
                         'stage': record['status'], 'owner': _person(record, 'owner_id', 'owner_name'),
                         'open_followup': active and any(not action['status'] for action in record.get('follow_up_actions', [])),
                         'follow_up_date': record.get('follow_up_date') if active else None,
                         'created_at': record.get('created_at')})
        return rows, 'ready', ''

    @staticmethod
    def _commercial(source, register):
        if register['scan_pending']:
            return [], 'updating', 'The commercial register is scanning project files.'
        kind = COMMERCIAL_KINDS[source]
        rows = {}
        for record in register['documents']:
            if record['kind'] != kind:
                continue
            fields = record['fields']
            reference = record.get('reference') or record.get('last_number')
            if kind == 'quote':
                reference = record.get('last_number') or reference
            identity = _digest([record.get('source_file'), record['project_id'], record['id']])
            row = {'id': identity, 'reference': reference, 'status': record['status'], 'currency': document_currency(fields),
                   'link': {k: record[k] for k in ('id', 'project_id', 'source_file', 'source_revision') if record.get(k)},
                   'amount': _money(record.get('grand_total')), 'created_at': record.get('created_at'),
                   'updated_at': record.get('updated_at')}
            if kind == 'purchase_order':
                row['supplier'] = fields['order'].get('supplier')
            else:
                row['client'] = fields['details'].get('client')
            if kind != 'quote':
                row['project_no'] = fields['details'].get('project_no')
            if kind == 'work_order':
                row['subject'] = fields['order'].get('subject')
            if kind == 'invoice':
                billing = record.get('statement') or fields.get('invoice') or {}
                paid_at = record.get('paid_at')
                if record['status'] == 'Paid' and billing.get('payments'):
                    paid_at = max(payment['date'] for payment in billing['payments'])
                row.update(invoice_date=fields['details'].get('date'), paid_at=paid_at, due_date=billing.get('due_date'))
            rows[identity] = row
        partial = register['error_count'] or register['unavailable_sources']
        if partial:
            message = ('Some project files are unavailable. Figures cover the available quotes.'
                       if kind == 'quote' else 'Some source records are unavailable.')
            return list(rows.values()), 'partial', message
        return list(rows.values()), 'ready', ''

    def _forms(self, user):
        rows = [{'id': row['id'], 'link': {'id': row['id']}, 'name': row['name'], 'status': row['status'],
                 'assignee': _person(row, 'assigned_to', 'assigned_to_name'),
                 'creator': _person(row, 'created_by', 'created_by_name'),
                 'created_at': row.get('created_at'), 'updated_at': row.get('updated_at')}
                for row in self.forms.entries(user)['entries']]
        return rows, 'ready', ''

    def _snapshot(self, source, user, zone, commercial_register):
        if source == 'forms':
            rows, state, message = self._forms(user)
        elif source == 'leads':
            rows, state, message = self._leads()
        elif source == 'projects':
            rows, state, message = project_rows(self.projects)
        elif source == 'time_entries':
            rows, state, message = self.scheduler.dashboard_time_entries(user['id']), 'ready', ''
        else:
            rows, state, message = self._commercial(source, commercial_register)
        revision = _digest([rows, state, current_currency()])
        dates = [f['id'] for f in FIELDS[source] if f['type'] == 'date']
        for row in rows:
            for field in dates:
                row[field] = _local_date(row[field], zone)
        return rows, {'state': state, 'source_revision': revision, 'message': message}

    def query(self, user, body):
        if not isinstance(body, dict) or set(body) - {'widgets', 'timezone'}:
            raise ValidationError('Include widgets and an optional viewer time zone.')
        widgets = body.get('widgets')
        if not isinstance(widgets, list) or len(widgets) > MAX_WIDGETS_PER_TAB:
            raise ValidationError(f'Query up to {MAX_WIDGETS_PER_TAB} widgets at a time.')
        identities = set()
        for widget in widgets:
            identity = widget.get('id') if isinstance(widget, dict) else None
            if (not isinstance(identity, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', identity)
                    or identity in identities):
                raise ValidationError('Each queried widget needs its own ID.')
            identities.add(identity)
        try:
            zone = ZoneInfo(body.get('timezone', 'Australia/Sydney'))
        except (ValueError, TypeError, ZoneInfoNotFoundError):
            raise ValidationError('Choose a recognised viewer time zone.') from None
        results, snapshots = {}, {}
        commercial_register = None
        observed_at = datetime.now(timezone.utc)
        today = observed_at.astimezone(zone).date()
        for widget in widgets:
            identity = widget['id']
            config = widget.get('config')
            source = config.get('source') if isinstance(config, dict) else None
            if _one_of(source, SOURCES) and not _allowed(user, source):
                results[identity] = {'state': 'restricted', 'message': 'Your account cannot read this source.'}
                continue
            try:
                config = validate_config(widget.get('type'), config)
                drill = []
                if 'drill' in widget:
                    if widget['type'] != 'table':
                        raise ValidationError('Choose a table to view the records behind a chart.')
                    drill = _conditions(widget['drill'], FIELD_MAP[source], 4)
                page = widget.get('page', 1)
                if 'page' in widget and (widget['type'] != 'table' or type(page) is not int or page < 1):
                    raise ValidationError('Choose a valid table page.')
                search = widget.get('search', '')
                if 'search' in widget and ('drill' not in widget or not isinstance(search, str) or len(search) > 200):
                    raise ValidationError('Enter up to 200 characters to search records.')
            except ValidationError as exc:
                results[identity] = {'state': 'invalid', 'message': str(exc)}
                continue
            if source not in snapshots:
                try:
                    if source in COMMERCIAL_KINDS and commercial_register is None:
                        commercial_register = self.projects.commercial_register()
                    snapshots[source] = self._snapshot(source, user, zone, commercial_register)
                except Exception as exc:
                    restricted = ((isinstance(exc, FormError) and exc.status in (401, 403)) or
                                  (isinstance(exc, SchedulerError) and exc.status_code in (401, 403)))
                    if not restricted:
                        logging.getLogger(__name__).exception('Dashboard register read failed (%s)', source)
                    snapshots[source] = ([], {'state': 'restricted' if restricted else 'unavailable',
                                               'message': 'The source is unavailable to this account.' if restricted else
                                                          'The register could not be read. Refresh to try again.'})
                    if source in COMMERCIAL_KINDS and commercial_register is None:
                        snapshots.update(dict.fromkeys(COMMERCIAL_KINDS, snapshots[source]))
            rows, metadata = snapshots[source]
            result = dict(metadata)
            if result['state'] in ('ready', 'partial'):
                if 'date_period' in config:
                    period = _resolve_period(config['date_period'], today)
                    field, start, end = period['field'], period['start'], period['end']
                    rows = [row for row in rows if row[field] is not None and start <= row[field] <= end]
                    result['date_period'] = period
                result.update(_evaluate(rows, widget['type'], config, user['id'], drill, page, search.strip().casefold()))
                if result.get('missing_amounts'):
                    result['state'] = 'partial'
                    if source == 'quotes':
                        result['message'] = (result['message'] + ' Some matching quotes have no recorded amount.').strip()
                    elif source == 'time_entries':
                        result['message'] = 'Paid hours are available for completed time entries.'
                    elif not result['message']:
                        result['message'] = 'Some source records are unavailable.'
                if result['state'] == 'partial' and not result['count']:
                    result.update(count=None, value=None, groups=[])
            results[identity] = result
        return {'observed_at': observed_at.isoformat(), 'results': results}


def _key(value):
    if isinstance(value, tuple):
        return value[0]
    return None if value == '' else value


def _display(value):
    if isinstance(value, tuple):
        return value[1]
    if isinstance(value, Decimal):
        return format(value, 'f')
    return value


def _matches(row, condition, user_id, fields):
    field, operation = condition['field'], condition['op']
    value = _key(row[field])
    if operation == 'empty':
        return value is None
    if operation == 'not_empty':
        return value is not None
    target = condition['value']
    kind = fields[field]['type']
    if operation == 'contains':
        return target.casefold() in str(_display(row[field]) or '').casefold()
    if kind in ('money', 'number'):
        target = Decimal(target)
    elif kind == 'person' and target == '@me':
        target = user_id
    # Exact equality also drives chart drill-through. A category and its
    # corresponding table must have the same membership.
    if operation == 'eq':
        return value == target
    if operation == 'ne':
        return value != target
    if value is None:
        return False
    return COMPARISONS[operation](value, target)


def _measure(rows, operation, source):
    if operation == 'count':
        return len(rows)
    # Total the recorded seconds first so per-entry display precision never changes paid hours.
    field = 'paid_seconds' if source == 'time_entries' else 'amount'
    amounts = [row[field] for row in rows if row[field] is not None]
    if not amounts:
        return '0.00' if not rows and operation == 'sum' else None
    if operation == 'sum':
        value = sum(amounts)
    elif operation == 'average':
        value = Decimal(sum(amounts)) / len(amounts)
    elif operation == 'min':
        value = min(amounts)
    else:
        value = max(amounts)
    if source == 'time_entries':
        value = Decimal(value) / 3600
    return format(value.quantize(Decimal('.01'), rounding=ROUND_HALF_UP), 'f')


def _category(value, field, granularity):
    key = _key(value)
    if key is None:
        return None, 'Unspecified'
    if field['type'] == 'date':
        day = date.fromisoformat(key)
        if granularity == 'week':
            day -= timedelta(days=day.weekday())
        if granularity == 'month':
            return day.replace(day=1).isoformat(), day.strftime('%b %Y')
        if granularity == 'year':
            return day.replace(month=1, day=1).isoformat(), str(day.year)
        if granularity == 'quarter':
            q = (day.month - 1) // 3
            return day.replace(month=3*q + 1, day=1).isoformat(), f'Q{q+1} {day.year}'
        return day.isoformat(), day.isoformat()
    if field['type'] == 'boolean':
        return key, 'Yes' if key else 'No'
    if field['type'] in ('money', 'number'):
        # A drill uses numeric equality. Keep sub-cent source precision while
        # assigning identical amounts (including signed zero) one category.
        number = key.normalize() if key else Decimal(0)
        amount = format(number, 'f' if number.as_tuple().exponent < -2 else '.2f')
        return amount, amount
    return _display(key), str(_display(value))


def _ordered(items, field, sort):
    def order(item):
        if sort in ('value_asc', 'value_desc'):
            val = item['value']
            return (val is None, (1 if sort == 'value_asc' else -1) * Decimal(val or 0), item['label'].casefold())
        if sort == 'position' and 'options' in field:
            options = field['options']
            return (options.index(item['key']) if item['key'] in options else len(options), item['label'].casefold())
        if field['type'] in ('money', 'number', 'date'):
            key = item['key']
            return (key is None, key if field['type'] == 'date' else _money(key))
        return (item['key'] is None, item['label'].casefold(), str(item['key']))
    return sorted(items, key=order)


def _categories(rows, field, granularity):
    buckets, labels = defaultdict(list), {}
    # Include a known but unused stage, so a count of zero can be made explicit.
    for option in field.get('options', ()):
        buckets[option] = []
        labels[option] = option
    for row in rows:
        key, label = _category(row[field['id']], field, granularity)
        buckets[key].append(row)
        labels[key] = label
    return [(key, labels[key], bucket) for key, bucket in buckets.items()]


def _groups(rows, config, fields):
    field, group = fields[config['dimension']], config.get('group')
    op, scale = config.get('measure', 'count'), config.get('granularity', 'day')
    primary = []
    buckets = {}
    for key, label, bucket in _categories(rows, field, scale):
        value = _measure(bucket, op, config['source'])
        if config.get('omit_zero') and value is not None and Decimal(value) == 0:
            continue
        primary.append({'key': key, 'label': label, 'value': value, 'series': []})
        if group:
            buckets[key] = bucket
    ordered = _ordered(primary, field, config.get('sort', 'position'))
    truncated = len(ordered) > 100
    shown = ordered[:100]
    if group:
        # Series of omitted categories cannot occupy a displayed legend slot.
        members = {}
        for item in shown:
            for ident, name, records in _categories(buckets[item['key']], fields[group], scale):
                subtotal = _measure(records, op, config['source'])
                if config.get('omit_zero') and subtotal is not None and Decimal(subtotal) == 0:
                    continue
                members[ident] = {'key': ident, 'label': name}
                item['series'].append({'key': ident, 'label': name, 'value': subtotal})
        ordered_members = _ordered(members.values(), fields[group], 'position')
        order = {item['key']: index for index, item in enumerate(ordered_members[:50])}
        truncated |= len(ordered_members) > 50
        for item in shown:
            item['series'] = sorted((entry for entry in item['series'] if entry['key'] in order),
                                    key=lambda entry: order[entry['key']])
    return shown, truncated


def _evaluate(rows, widget_type, config, user_id, drill, page=1, search=''):
    fields = FIELD_MAP[config['source']]
    filters = config.get('filters')
    currency = current_currency()
    measure = config.get('measure', 'count')
    money_filter = any(condition['field'] == 'amount' for condition in (filters or []) + (drill or []))
    if config['source'] in COMMERCIAL_KINDS and (measure != 'count' or money_filter
            or 'amount' in (config.get('dimension'), config.get('group'))):
        rows = [row for row in rows if document_currency(row) == currency]
    if filters:
        predicate = any if config.get('filter_mode') == 'or' else all
        rows = [r for r in rows if predicate(_matches(r, f, user_id, fields) for f in filters)]
    if drill:
        rows = [r for r in rows if all(_matches(r, f, user_id, fields) for f in drill)]
    if search:
        # Search the displayed columns of authorised matches before counting or paging.
        rows = [r for r in rows if any(search in str(_display(r[col])).casefold()
                                      for col in config['columns'] if _key(r[col]) is not None)]
    unit = 'hours' if config['source'] == 'time_entries' else currency
    result = {'count': len(rows), 'value': _measure(rows, measure, config['source']), 'unit': 'count' if measure == 'count' else unit,
              'groups': [], 'rows': [], 'truncated': False}
    if measure != 'count':
        result['missing_amounts'] = sum(row['amount'] is None for row in rows)
    if widget_type == 'table':
        columns = config['columns']
        limit = config.get('limit', 50)
        if config.get('sort') == 'alphabetical':
            rows = sorted(rows, key=lambda row: str(_display(row[columns[0]]) or '').casefold())
        elif config.get('sort') in ('value_asc', 'value_desc'):
            # Monetary tables order by the measured amount; other tables use their first column.
            field = 'amount' if 'amount' in fields else columns[0]
            present = [r for r in rows if _key(r[field]) is not None]
            present.sort(key=lambda r: r[field] if fields[field]['type'] in ('money', 'number') else _display(r[field]),
                         reverse=config['sort'] == 'value_desc')
            rows = present + [r for r in rows if _key(r[field]) is None]
        last_page = max(1, (len(rows) + limit - 1) // limit)
        start = (min(page, last_page) - 1) * limit
        result.update(columns=columns, rows=[{'id': r['id'], 'link': r['link'], **({'currency': r['currency']} if 'currency' in r else {}),
                                              **{col: _display(r[col]) for col in columns}} for r in rows[start:start + limit]],
                      truncated=len(rows) > limit)
    elif widget_type != 'aggregate':
        result['groups'], result['truncated'] = _groups(rows, config, fields)
    return result
