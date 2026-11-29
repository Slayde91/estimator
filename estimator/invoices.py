"""Progress invoices reserve completed work by the Work Order's immutable Quote line ID."""
from copy import deepcopy
from calendar import monthrange
from datetime import date, datetime, timezone
from decimal import Decimal, ROUND_HALF_UP, localcontext
import json
import re
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from .catalog import ValidationError
from .currency import GST_RATES, document_currency, rounded_unit_price


STATUSES = ('Draft', 'Awaiting Approval', 'Approved', 'Sent', 'Overdue', 'Paid', 'Retention', 'Canceled', 'Void')
STEPS = {'requested_by': ('requested_date', 'Awaiting Approval'), 'approved_by': ('approval_date', 'Approved'),
         'sent_by': ('sent_date', 'Sent')}
RELEASED = {'Canceled', 'Void'}
BILLING = {'billing_address': 'address', 'abn_acn': 'abn_acn', 'name': 'name', 'email': 'email', 'phone': 'phone'}
LIMITS = {'billing_address': 1200, 'abn_acn': 80, 'name': 160, 'email': 254, 'phone': 60}
ITEM = ('description', 'quantity', 'unit_price')
PROGRESS = ('completed_percent', 'previous_percent', 'claimed_percent')
RETENTION_FIELDS = ('retention_original_due_date', 'retention_at')


def empty():
    return {**dict.fromkeys(BILLING, ''), 'due_date': '', 'rows': []}


def default_due_date(issued):
    year = issued.year + (issued.month == 12)
    month = issued.month % 12 + 1
    return date(year, month, monthrange(year, month)[1]).isoformat()


def issue_day(scheduler=None):
    timezone_name = scheduler.organization_timezone() if scheduler is not None else 'Australia/Sydney'
    return datetime.now(ZoneInfo(timezone_name)).date()


def apply_overdue_status(card, today):
    """Age an outstanding invoice at read time, including cards from cached project files."""
    if card['kind'] != 'invoice' or card['status'] in RELEASED or card['status'] in ('Paid', 'Overdue'):
        return
    billing = card.get('statement') or card['fields'].get('invoice', {})
    due = billing.get('due_date')
    if due and due < today.isoformat():
        paid = sum((Decimal(row['amount']) for row in billing.get('payments', [])), Decimal(0))
        if Decimal(card['grand_total']) > paid:
            card['workflow_status'] = card['status']
            card['status'] = 'Overdue'


def remove_payment(fields, previous, identity):
    from .commercial_documents import _identity
    _identity(identity)
    billing = fields['invoice']
    payments = billing.get('payments', [])
    if not previous or payments != previous['fields']['invoice'].get('payments', []):
        raise ValidationError('Remove one recorded payment at a time.')
    for i, payment in enumerate(payments):
        if payment['id'] == identity:
            payments.pop(i)
            return
    raise ValidationError('The recorded payment is no longer on this invoice.')


def _id(value):
    if isinstance(value, str):
        if re.fullmatch(r'[0-9a-f]{64}', value):
            return value
        try:
            if str(UUID(value)) == value:
                return value
        except ValueError:
            pass
    raise ValidationError('Each invoice item needs a valid line identity.')


def _items(rows, *, invoice):
    from .commercial_documents import _number, _text
    if not isinstance(rows, list) or len(rows) > 500:
        raise ValidationError('An invoice supports up to 500 items.')
    result, seen = [], set()
    for row in rows:
        if not isinstance(row, dict):
            raise ValidationError('Invoice items contain unsupported fields.')
        identity = _id(row.get('line_id'))
        # Older manual items also carry the three progress fields.
        pcts = PROGRESS if invoice and (is_work_line(identity) or 'claimed_percent' in row) else ()
        if set(row) != {'line_id', *ITEM, *pcts}:
            raise ValidationError('Invoice items contain unsupported fields.')
        if identity in seen:
            raise ValidationError('Use each invoice item once.')
        seen.add(identity)
        item = {'line_id': identity, 'description': _text(row['description'], 'Product or service', 6000),
                'quantity': _number(row['quantity'], 'Quantity'), 'unit_price': _number(row['unit_price'], 'Unit price', -1000000000)}
        for key in pcts:
            value = _number('0' if row[key] == '' else row[key], 'Percentage')
            if Decimal(value) > 100:
                raise ValidationError('Enter a percentage between 0 and 100.')
            item[key] = value
        result.append(item)
    return result


def claim_items(rows):
    return _items(rows, invoice=False)


def is_work_line(identity):
    # Work order tracking issues SHA-256 identities. Independently added invoice
    # rows use UUIDs, even when their invoice is linked to a work order.
    return len(identity) == 64


def _date(value, message):
    try:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() != value:
            raise ValueError
        return parsed
    except (TypeError, ValueError) as error:
        raise ValidationError(message) from error


def _payments(rows):
    from .commercial_documents import _identity, _text
    if not isinstance(rows, list):
        raise ValidationError('Enter valid invoice payments.')
    result, seen = [], set()
    for row in rows:
        if not isinstance(row, dict) or set(row) != {'id', 'date', 'amount', 'reference'}:
            raise ValidationError('Enter valid invoice payments.')
        identity = _identity(row['id'])
        if identity in seen:
            raise ValidationError('This payment has already been recorded.')
        seen.add(identity)
        _date(row['date'], 'Enter a valid payment date.')
        amount = row['amount']
        if not isinstance(amount, str) or not re.fullmatch(r'[0-9]{1,21}(?:\.[0-9]{1,2})?', amount) or Decimal(amount) <= 0:
            raise ValidationError('Enter a positive payment amount with up to two decimal places.')
        result.append({'id': identity, 'date': row['date'], 'amount': format(Decimal(amount), '.2f'),
                       'reference': _text(row['reference'], 'Payment reference', 300).strip()})
    return result


def validate(value):
    from .commercial_documents import _text
    if not isinstance(value, dict) or not set(empty()) <= set(value) <= {*empty(), 'work_order_version', 'accounts_contact_id', 'company_sync', 'payments', *RETENTION_FIELDS}:
        raise ValidationError('Invoice details contain unsupported fields.')
    result = {key: _text(value[key], key, limit).strip() for key, limit in LIMITS.items()}
    if result['email'] and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', result['email']):
        raise ValidationError('Enter a valid accounts email.')
    due = value['due_date']
    if due:
        _date(due, 'Enter a valid invoice due date.')
    result.update(due_date=_text(due, 'Due date', 10), rows=_items(value['rows'], invoice=True))
    if 'payments' in value:
        result['payments'] = _payments(value['payments'])
    if any(key in value for key in RETENTION_FIELDS):
        original = value.get('retention_original_due_date')
        _date(original, 'Enter a valid invoice due date.')
        try:
            instant = value.get('retention_at')
            if not isinstance(instant,str) or len(instant) > 64 or datetime.fromisoformat(instant).tzinfo is None:
                raise ValueError
        except ValueError as error:
            raise ValidationError('Invalid invoice status timestamp.') from error
        result.update(retention_original_due_date=original, retention_at=instant)
    from .work_order_billing import valid_id
    if value.get('accounts_contact_id'):
        result['accounts_contact_id'] = valid_id(value['accounts_contact_id'])
    if 'company_sync' in value:
        intent = value['company_sync']
        if (not isinstance(intent, dict) or set(intent) - {'id', 'account_id', 'original_address', 'fill_abn'}
                or not ('original_address' in intent or intent.get('fill_abn') is True)
                or 'fill_abn' in intent and intent['fill_abn'] is not True):
            raise ValidationError('Choose a valid billing contact or company.')
        result['company_sync'] = {'id': valid_id(intent.get('id')), 'account_id': valid_id(intent.get('account_id'))}
        if 'original_address' in intent:
            result['company_sync']['original_address'] = _text(intent['original_address'], 'Billing address', 1200)
        if intent.get('fill_abn'):
            result['company_sync']['fill_abn'] = True
    if 'work_order_version' in value:
        version = value['work_order_version']
        if type(version) is not int or version < 1:
            raise ValidationError('Reopen the linked Work Order before creating this invoice.')
        result['work_order_version'] = version
    return result


def amounts(fields):
    cent = Decimal('.01')
    def money(value):
        return value.quantize(cent, rounding=ROUND_HALF_UP)
    with localcontext() as context:
        context.prec = 50
        lines = []
        for row in fields['invoice']['rows']:
            base = Decimal(row['quantity']) * Decimal(row['unit_price'])
            if 'claimed_percent' not in row:
                lines.append(money(base))
                continue
            base /= 100
            prior = Decimal(row['previous_percent'])
            lines.append(money(base * (prior + Decimal(row['claimed_percent']))) - money(base * prior))
        subtotal = sum(lines, Decimal('0.00'))
        gst = money(subtotal * GST_RATES[document_currency(fields)])
    total = subtotal + gst
    paid = sum((Decimal(payment['amount']) for payment in fields['invoice'].get('payments', [])), Decimal('0.00'))
    return {'lines': lines, 'subtotal': subtotal, 'gst': gst, 'grand_total': total,
            'paid_total': paid, 'amount_due': total - paid}


def _percentages(db, workspace, work_id, exclude):
    totals = {}
    for data, in db.execute("""SELECT data FROM commercial_drafts WHERE workspace=? AND id<>?
            AND json_extract(data,'$.kind')='invoice' AND json_extract(data,'$.fields.order.work_order_id')=?
            AND json_extract(data,'$.status') NOT IN ('Canceled','Void')""", (workspace, exclude or '', work_id)):
        for row in json.loads(data)['fields']['invoice']['rows']:
            key = row['line_id']
            if is_work_line(key):
                totals[key] = totals.get(key, Decimal(0)) + Decimal(row['claimed_percent'])
    return totals


def _work(service, db, workspace, work_id):
    if not service.unfiled.permits_document(db, workspace, work_id):
        raise ValidationError('Choose a Work Order from this project.')
    doc = service._record(db, workspace, work_id)
    if doc['kind'] != 'work_order':
        raise ValidationError('Choose a Work Order from this project.')
    return doc


def guard_work_progress(db, workspace, work_id, fields):
    totals = _percentages(db, workspace, work_id, None)
    if totals:
        tracking = {row['line_id']:row for row in fields.get('work_tracking',{}).get('rows',[])}
        for key, claimed in totals.items():
            if claimed and (key not in tracking or Decimal(tracking[key]['completed_percent'] or '0') < claimed):
                raise ValidationError('Completed work cannot fall below the progress already invoiced.')
            if claimed:
                tracking[key]['claimed_percent'] = str(claimed)


def sync_draft_purchase_orders(service, db, workspace, work_id, client_po_no, exclude=None):
    """Apply the Work Order PO to its other editable invoices in the current save transaction."""
    from .commercial_documents import _json
    records = db.execute("""SELECT id, data FROM commercial_drafts
        WHERE workspace=? AND id<>? AND json_extract(data,'$.kind')='invoice'
        AND json_extract(data,'$.fields.order.work_order_id')=? AND json_extract(data,'$.status')='Draft'
        AND COALESCE(json_extract(data,'$.fields.order.client_po_no'),'')<>?""",
        (workspace, exclude or '', work_id, client_po_no)).fetchall()
    for identity, raw in records:
        before = json.loads(raw)
        draft = deepcopy(before)
        draft['fields']['order']['client_po_no'] = client_po_no
        draft.update(version=draft['version'] + 1, updated_at=datetime.now(timezone.utc).isoformat())
        db.execute('UPDATE commercial_drafts SET data=? WHERE workspace=? AND id=?', (_json(draft), workspace, identity))
        service._audit(db, workspace, identity, 'save', before, draft)


def check_issue(db, workspace, project, document):
    """A stale open project must not issue the same progress under another invoice number."""
    from .commercial_documents import CommercialConflict
    work_id = document['fields']['order']['work_order_id']
    if not work_id or document['status'] in RELEASED:
        return
    # Local saves and voids are authoritative for this copy. Include bills
    # already issued elsewhere that this workspace never loaded, once per ID.
    known = {identity for identity, in db.execute(
        "SELECT id FROM commercial_drafts WHERE workspace=? UNION SELECT document_id FROM commercial_audit WHERE workspace=? AND action='delete'",
        (workspace, workspace))}
    reservations = _percentages(db, workspace, work_id, None)
    extra = set()
    for identity, raw in db.execute("""SELECT document_id,document FROM commercial_issued WHERE project_id=?
            AND json_extract(document,'$.kind')='invoice' AND json_extract(document,'$.fields.order.work_order_id')=?
            ORDER BY rowid DESC""",(project,work_id)):
        if identity in known:
            continue
        known.add(identity)
        peer = json.loads(raw)
        # A filed project may have removed the invoice after issuing its PDF.
        # Its historical receipt remains downloadable and does not reserve
        # progress released by a later cancellation, void or deletion.
        latest = db.execute("""SELECT a.action,json_extract(a.after_data,'$.status') FROM commercial_audit a
                JOIN commercial_workspaces w ON w.workspace=a.workspace WHERE w.project_id=? AND a.document_id=?
                AND a.action IN ('save','status','delete','issue') ORDER BY a.sequence DESC LIMIT 1""",(project,identity)).fetchone()
        if latest and (latest[0]=='delete' or latest[1] in RELEASED):
            continue
        if peer['status'] not in RELEASED:
            for row in peer['fields']['invoice']['rows']:
                key = row['line_id']
                if not is_work_line(key):
                    continue
                reservations[key] = reservations.get(key,Decimal(0)) + Decimal(row['claimed_percent'])
                extra.add(key)
    if extra:
        raw = db.execute('SELECT data FROM commercial_drafts WHERE workspace=? AND id=?',(workspace,work_id)).fetchone()
        done = {row['line_id']:Decimal(row['completed_percent'] or '0') for row in json.loads(raw[0])['fields'].get('work_tracking',{}).get('rows',[])} if raw else {}
        if any(reservations[key] > done.get(key,Decimal(0)) for key in extra):
            raise CommercialConflict('Another project session has invoiced this work. Reopen the current saved project before issuing the invoice.')


def defaults(service, workspace, work_id, version, company=None, *, issued_on=None):
    from .commercial_documents import default_fields
    with service._connect() as db:
        service._workspace(db, workspace)
        work = _work(service, db, workspace, work_id)
        service._version(work, version)
        wf = work['fields']
        fields = default_fields('invoice', wf['details'], company, issued_on=issued_on)
        fields['currency'] = document_currency(wf)
        fields['order'].update(work_order_id=work_id, work_order_reference=work['reference'], client_po_no=wf['order'].get('client_po_no', ''))
        invoice = fields['invoice']
        invoice.update({key: wf.get('billing', {}).get(other, wf.get('details', {}).get(key, '') if key in ('billing_address','abn_acn') else '') for key, other in BILLING.items()})
        if wf.get('billing', {}).get('contact_id') and wf['billing'].get('account_id') == fields['details'].get('account_id'):
            invoice['accounts_contact_id'] = wf['billing']['contact_id']
        invoice['work_order_version'] = version
        prior = _percentages(db, workspace, work_id, None)
        overrides = {row['line_id']:row for row in wf.get('claim_items', [])}
        for row in wf.get('work_tracking', {}).get('rows', []):
            key = row['line_id']
            done, before = Decimal(row['completed_percent'] or '0'), prior.get(key, Decimal(0))
            if done > before:
                item = overrides.get(key, row)
                invoice['rows'].append({'line_id':key, 'description':item['description'], 'quantity':item['quantity'],
                                        'unit_price':rounded_unit_price(item['unit_price']), 'completed_percent':str(done),
                                        'previous_percent':str(before), 'claimed_percent':str(done-before)})
        return fields


def stage(fields, target, signed, previous):
    from .work_order_signing import signing_ink, _valid_date
    old = (previous or {}).get('fields', {})
    prior = (previous or {}).get('status', 'Draft')
    ink, order = fields.get('signatures', {}), fields['order']
    billing = fields['invoice']
    old_billing = old.get('invoice', {})
    old_rows = {row['line_id']: row for row in old_billing.get('rows', [])}
    for row in billing['rows']:
        saved = old_rows.get(row['line_id'], {})
        if row['unit_price'] != saved.get('unit_price'):
            row['unit_price'] = rounded_unit_price(row['unit_price'])
        if is_work_line(row['line_id']) or 'claimed_percent' not in row:
            continue
        # Keep a historical charge intact when signing or recording a payment.
        # New manual items and explicit changes to their price or quantity bill in full.
        preserve = ('claimed_percent' in saved and row['quantity'] == saved['quantity']
                    and row['unit_price'] == saved['unit_price'])
        for key in PROGRESS:
            if preserve:
                row[key] = saved[key]
            else:
                row.pop(key)
    # Clients opened before payments were introduced may omit the entire ledger.
    for key in ('payments', *RETENTION_FIELDS):
        if key not in billing and key in old_billing:
            billing[key] = deepcopy(old_billing[key])
    if any(billing.get(key) != old_billing.get(key) for key in RETENTION_FIELDS):
        raise ValidationError('Change retention using the invoice status.')
    payments, old_payments = billing.get('payments', []), old_billing.get('payments', [])
    if payments != old_payments:
        if len(payments) != len(old_payments) + 1 or payments[:-1] != old_payments:
            raise ValidationError('Record one new payment at a time. Existing payments cannot be changed.')
        if prior in RELEASED or prior == 'Paid' or target != prior or signed:
            raise ValidationError('Record the payment separately on an open invoice.')
    if previous and (prior != 'Draft' or target in RELEASED or target in ('Paid', 'Retention')):
        # Signing freezes the invoice the approver reviewed. Notes, attachments
        # and later named sign-offs can still be added independently.
        def protected(data):
            sign_fields = set(STEPS) | {when for when,_ in STEPS.values()}
            mutable_billing = {'payments'}
            if not old_billing.get('due_date'):
                # Older signed invoices can supply their missing due date once.
                mutable_billing.add('due_date')
            return {**{key:value for key,value in data.items() if key not in ('order','signatures','notes','files','invoice')},
                    'invoice':{key:value for key,value in data['invoice'].items() if key not in mutable_billing},
                    'order':{key:value for key,value in data['order'].items() if key not in sign_fields}}
        if protected(fields) != protected(old):
            raise ValidationError('Invoice details can only be edited in Draft.')
    if signed:
        item = signed[0]
        key = item['key']
        when, advance = STEPS[key]
        required = STATUSES[STATUSES.index(advance) - 1]
        if item.get('clear'):
            if prior != advance or key not in old.get('signatures', {}):
                raise ValidationError('Reopen the signed invoice before clearing its signature.')
            for other,(day,_) in STEPS.items():
                if other != key and (ink.get(other), order[other], order[day]) != (
                        old.get('signatures',{}).get(other), old['order'][other], old['order'][day]):
                    raise ValidationError('Clear one invoice approval signature at a time.')
            ink.pop(key, None)
            order[key] = order[when] = ''
            if not ink:
                fields.pop('signatures', None)
            return required
        if prior != required and not (prior == advance and old.get('signatures', {}).get(key) == item['signature']):
            raise ValidationError('Sign invoice approval steps in order.')
        if (ink.get(key) != signing_ink(item['signature']) or order[key] != item['name']
                or order[when] != item['date'] or not _valid_date(order[when])):
            raise ValidationError('The invoice signature, name or date changed. Sign again.')
        for other, (day, _) in STEPS.items():
            if other != key and (ink.get(other), order.get(other), order.get(day)) != (
                    old.get('signatures', {}).get(other), old.get('order', {}).get(other,''), old.get('order', {}).get(day,'')):
                raise ValidationError('Sign one invoice approval at a time.')
        return advance
    for key,(day,_) in STEPS.items():
        if (ink.get(key),order.get(key),order.get(day)) != (old.get('signatures',{}).get(key),old.get('order',{}).get(key,''),old.get('order',{}).get(day,'')):
            raise ValidationError('Use the invoice signature button to sign.')
    if target != prior and not (target in RELEASED and prior not in RELEASED | {'Paid'}
            or target == 'Paid' and prior in ('Sent', 'Retention') or target == 'Retention' and prior in ('Approved', 'Sent')):
        raise ValidationError('Use the invoice signatures to advance approval.')
    return target


def apply_balance(fields, status, previous, today):
    """Use the final, synchronized claim amounts for settlement inside the save transaction."""
    billing = fields['invoice']
    old_status = (previous or {}).get('status', 'Draft')
    if status == 'Retention' and old_status != status:
        due = billing['due_date']
        if not due:
            issued = fields['details']['date']
            issue_date = _date(issued, 'Enter a valid invoice due date.') if issued else today()
            if issue_date.year == date.max.year:
                raise ValidationError('The retention due date is outside the supported date range.')
            due = default_due_date(issue_date)
        original = _date(due, 'Enter a valid invoice due date.')
        if original.year == date.max.year:
            raise ValidationError('The retention due date is outside the supported date range.')
        year = original.year + 1
        billing.update(retention_original_due_date=due, retention_at=datetime.now(timezone.utc).isoformat(),
                       due_date=date(year, original.month, min(original.day, monthrange(year, original.month)[1])).isoformat())
    remaining = amounts(fields)['amount_due']
    if (old_status == status == 'Paid' and remaining > 0
            and len(billing.get('payments', [])) < len(previous['fields']['invoice'].get('payments', []))):
        if billing.get('retention_at'):
            return 'Retention'
        for key, (_, stage_name) in reversed(STEPS.items()):
            if fields.get('signatures', {}).get(key):
                return stage_name
        return 'Draft'
    if billing.get('payments'):
        if remaining < 0:
            raise ValidationError('The payment total cannot exceed the invoice total.')
        if remaining == 0 and status not in RELEASED:
            return 'Paid'
    if status == 'Paid' and old_status != 'Paid' and remaining > 0:
        # Preserve the board's manual Paid action and account for only the outstanding balance.
        billing.setdefault('payments', []).append({'id': str(uuid4()), 'date': today().isoformat(),
                                                   'amount': format(remaining, '.2f'), 'reference': ''})
    return status


def sync(service, db, workspace, fields, identity, previous, status, *, deleting=False):
    """Check reservations and update the Work Order in the same SQLite write transaction."""
    from .commercial_documents import CommercialConflict, _json
    invoice = fields['invoice']
    order = fields['order']
    work_id = order['work_order_id']
    if previous and previous['fields']['order']['work_order_id'] != work_id:
        raise ValidationError('An existing invoice cannot change its linked Work Order.')
    if not work_id:
        if order['work_order_reference']:
            raise ValidationError('Select the linked Work Order by its identity.')
        for row in invoice['rows']:
            if not is_work_line(row['line_id']):
                continue
            row['previous_percent'] = '0'
            if Decimal(row['claimed_percent']) > Decimal(row['completed_percent']):
                raise ValidationError('Claimed progress exceeds completed work.')
        return
    work = _work(service, db, workspace, work_id)
    wf, before = work['fields'], deepcopy(work)
    if not previous:
        fields['currency'] = document_currency(wf)
    elif document_currency(fields) != document_currency(wf):
        raise ValidationError('The invoice currency must match its linked Work Order.')
    order['work_order_reference'] = work['reference']
    if not previous and invoice.get('work_order_version') != work['version']:
        raise CommercialConflict('The Work Order changed. Create the invoice again from the saved Work Order.')
    tracking = {row['line_id']:row for row in wf.get('work_tracking',{}).get('rows',[])}
    peers = _percentages(db, workspace, work_id, identity)
    old = (previous or {}).get('fields',{})
    old_rows = {row['line_id']:row for row in old.get('invoice',{}).get('rows',[])}
    overrides = {row['line_id']:row for row in wf.get('claim_items',[])}
    for row in invoice['rows']:
        key = row['line_id']
        if not is_work_line(key):
            continue
        if key not in tracking:
            raise ValidationError('An invoice line no longer matches this Work Order.')
        source = tracking[key]
        completed, other = Decimal(source['completed_percent'] or '0'), peers.get(key,Decimal(0))
        claimed = Decimal(0) if deleting or status in RELEASED else Decimal(row['claimed_percent'])
        if claimed and other + claimed > completed:
            raise CommercialConflict('The claim exceeds the remaining completed work. Reopen the Work Order and review the invoice.')
        if not previous or key not in old_rows:
            row.update(completed_percent=str(completed),previous_percent=str(other))
        else:
            row.update(previous_percent=old_rows[key]['previous_percent'],completed_percent=str(completed) if row['claimed_percent']!=old_rows[key]['claimed_percent'] else old_rows[key]['completed_percent'])
        if not deleting and (not previous or any(row[k]!=old_rows.get(key,{}).get(k) for k in ITEM)):
            if previous and key in old_rows and any(
                    row[k]!=old_rows[key][k] and overrides.get(key,source)[k] not in (old_rows[key][k],row[k]) for k in ITEM):
                raise CommercialConflict('The linked Work Order item changed. Review its current claim details.')
            overrides[key] = {'line_id':key, **{k:row[k] for k in ITEM}}
        peers[key] = other + claimed
    for key in set(old_rows) | {r['line_id'] for r in invoice['rows']}:
        if key in tracking:
            value = peers.get(key, Decimal(0))
            tracking[key]['claimed_percent'] = str(value) if value else ''
    if overrides:
        wf['claim_items'] = list(overrides.values())
    if not deleting:
        previous_billing = wf.get('billing', {})
        billing = previous_billing.copy()
        for key, other in BILLING.items():
            if not previous or invoice[key] != old['invoice'][key]:
                current = billing.get(other,wf['details'].get(key,'') if key in ('billing_address','abn_acn') else '')
                if previous and current not in (invoice[key],old['invoice'][key]):
                    raise CommercialConflict('The linked Work Order billing details changed. Review the current claim details.')
                if invoice[key]:
                    billing[other] = invoice[key]
                else:
                    billing.pop(other,None)
        if invoice.get('accounts_contact_id') != old.get('invoice', {}).get('accounts_contact_id'):
            if previous and previous_billing.get('contact_id') not in (old['invoice'].get('accounts_contact_id'), invoice.get('accounts_contact_id')):
                raise CommercialConflict('The linked Work Order billing details changed. Review the current claim details.')
            if invoice.get('accounts_contact_id'):
                billing.update(contact_id=invoice['accounts_contact_id'], account_id=fields['details'].get('account_id'))
                billing.pop('invoice_contact', None)
            else:
                billing.pop('contact_id', None)
        elif not invoice.get('accounts_contact_id') and billing.get('contact_id') and billing.get('name') != previous_billing.get('name'):
            billing.pop('contact_id', None)
        if billing != previous_billing:
            for key in ('sync_key','sync_fields','company_key','company_name','new_contact_key'):
                billing.pop(key,None)
            if not billing.get('name'):
                billing.pop('contact_id', None)
            if any(billing.get(k) for k in BILLING.values()):
                if not billing.get('contact_id') and any(billing.get(k) for k in ('name','email','phone')):
                    billing['invoice_contact'] = True
                from .work_order_billing import normalized
                wf['billing'] = normalized(billing)
            else:
                wf.pop('billing', None)
        if not previous or 'client_po_no' not in wf['order'] or order.get('client_po_no','') != old['order'].get('client_po_no',''):
            if previous and 'client_po_no' in wf['order'] and wf['order']['client_po_no'] not in (order.get('client_po_no',''),old['order'].get('client_po_no','')):
                raise CommercialConflict('The linked Work Order client PO number changed. Review the current claim details.')
            wf['order']['client_po_no'] = order.get('client_po_no','')
        elif status == 'Draft' or previous['status'] == 'Draft':
            # Older projects may contain an invoice last edited before the work order PO changed.
            order['client_po_no'] = wf['order'].get('client_po_no', '')
        if not previous or previous['status'] == 'Draft':
            sync_draft_purchase_orders(service, db, workspace, work_id, wf['order'].get('client_po_no', ''), identity)
    if wf != before['fields']:
        work.update(version=work['version']+1,updated_at=datetime.now(timezone.utc).isoformat())
        db.execute('UPDATE commercial_drafts SET data=? WHERE workspace=? AND id=?',(_json(work),workspace,work_id))
        service._audit(db,workspace,work_id,'save',before,work)
