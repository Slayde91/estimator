"""Company statements from the same saved invoice register used by the board."""
from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from hashlib import sha256
import json
from zoneinfo import ZoneInfo

from .currency import DEFAULT_CURRENCY, current_currency, document_currency
from .catalog import ValidationError


def period(body):
    mode = body.get('statement_type')
    if mode not in ('activity', 'outstanding'):
        raise ValidationError('Choose Activity or Outstanding.')
    try:
        end = date.fromisoformat(body['end_date'])
        start = date.fromisoformat(body['start_date']) if mode == 'activity' else end
        if end.isoformat() != body['end_date'] or (mode == 'activity' and
                (start > end or start.isoformat() != body['start_date'])):
            raise ValueError
    except (KeyError, TypeError, ValueError) as exc:
        raise ValidationError('Choose a valid statement date range.') from exc
    return mode, start.isoformat(), end.isoformat()


def _local_day(instant, zone):
    if not instant:
        return ''
    try:
        return datetime.fromisoformat(instant).astimezone(zone).date().isoformat()
    except ValueError:
        return ''


def _latest_invoices(cards):
    copies = {}
    for card in cards:
        if card['kind'] == 'invoice':
            key = card['project_id'], card['id']
            previous = copies.get(key)
            if previous is None or (card['version'], card['updated_at']) > (previous['version'], previous['updated_at']):
                copies[key] = card
    return sorted(copies.values(), key=lambda card: (card['updated_at'], card['id']), reverse=True)


@dataclass
class Entry:
    sort_date: str
    date: str
    reference: str
    activity: str
    due_date: str = ''
    charge: Decimal | None = None
    payment: Decimal | None = None
    project_reference: str = ''


def _ledger(cards, start, end, mode, zone, settled_at):
    events, unpaid, notices = [], [], set()
    total = overdue = opening = Decimal(0)
    for card in cards:
        status, fields = card.get('workflow_status', card['status']), card['fields']
        billing = card['statement']
        payments = billing.get('payments', [])
        recorded = [p for p in payments if p['date'] <= end]
        released = status in ('Void', 'Canceled')
        if not recorded and status not in ('Approved', 'Sent', 'Paid', 'Retention') and not (
                released and fields['order'].get('approval_date')):
            continue
        issued = fields['details']['date'] or _local_day(card['created_at'], zone)
        billed = issued <= end
        if not billed and not recorded:
            continue
        amount, ref = Decimal(card['grand_total']), card['reference'] or card['last_number']
        due = billing['due_date']
        if end < _local_day(billing.get('retention_at'), zone):
            due = billing['retention_original_due_date']
        project_reference = ' - '.join(str(fields['details'][key]) for key in ('project_no', 'site_address')
                                       if fields['details'].get(key))
        receipts = [Entry(p['date'], p['date'], ref, 'Payment', payment=Decimal(p['amount']),
                          project_reference=p.get('reference') or project_reference) for p in recorded]
        received = sum((p.payment for p in receipts), Decimal(0))
        remainder = (amount if billed else Decimal(0)) - received
        settlement = None
        if released or (status == 'Paid' and not payments):
            stamp = 'paid_at' if status == 'Paid' else 'released_at'
            instant = card.get(stamp) or settled_at(card['project_id'], card)
            settlement_day = _local_day(instant, zone)
            known_by = settlement_day or _local_day(card['updated_at'], zone)
            if not settlement_day:
                # The record proves settlement by its last update. That timestamp
                # is an upper bound, never the date printed for a payment or credit.
                if not known_by or end < known_by:
                    notices.add(f'{ref}: the settlement date is unavailable. Its historical balance cannot be confirmed.')
                    continue
                notices.add(f'{ref}: the settlement date was not recorded.')
            if known_by <= end:
                if released:
                    credit = amount - sum((p.payment for p in receipts if p.date <= known_by), Decimal(0))
                    settlement = Entry(known_by, settlement_day, ref, status, charge=-credit,
                                       project_reference=project_reference)
                    remainder -= credit
                else:
                    settlement = Entry(known_by, settlement_day, ref, 'Payment', payment=amount,
                                       project_reference=project_reference)
                    remainder -= amount
        transaction = Entry(issued, issued, ref, 'Invoice', due_date=due, charge=amount, project_reference=project_reference)
        if billed:
            events.append(transaction)
        events.extend(receipts)
        if settlement:
            events.append(settlement)
        total += remainder
        if billed and due and due < end:
            overdue += remainder
        if settlement:
            unpaid.extend(p for p in receipts if p.date > settlement.sort_date)
        elif not billed:
            unpaid.extend(receipts)
        elif remainder:
            unpaid.append(Entry(issued, issued, ref, 'Invoice', due_date=due, charge=amount,
                                payment=received or None, project_reference=project_reference))
    rows = []
    balance = Decimal(0)
    selected = events if mode == 'activity' else unpaid
    for event in sorted(selected, key=lambda e: (e.sort_date, e.activity != 'Invoice', e.reference)):
        balance += (event.charge or 0) - (event.payment or 0)
        if mode == 'activity' and event.sort_date < start:
            opening = balance
            continue
        rows.append({'date': event.date, 'activity': event.activity, 'reference': event.reference,
                     'project_reference': event.project_reference, 'due_date': event.due_date,
                     'invoice_amount': '' if event.charge is None else f'{event.charge:.2f}',
                     'payments': '' if event.payment is None else f'{event.payment:.2f}', 'balance': f'{balance:.2f}'})
    return {'opening_balance': f'{opening:.2f}', 'balance': f'{total:.2f}', 'overdue': f'{overdue:.2f}',
            'notice': ' '.join(sorted(notices)), 'rows': rows}


def company_statements(register, directory, *, mode, start, end, timezone, settled_at):
    currency = current_currency()
    zone = ZoneInfo(timezone)
    accounts = {account['id']: account for account in directory['accounts']}
    by_name = defaultdict(list)
    aliases = directory.get('identity_aliases', {}).get('accounts', {})
    people = {person['id']: person for person in directory['contacts']}
    emails = defaultdict(set)
    for person in people.values():
        if person.get('email'):
            emails[person.get('account_id')].add(person['email'])
    groups = {}
    for key, account in accounts.items():
        by_name[account['company'].casefold()].append(key)
        contact = people.get(account.get('billing_contact_id')) or {}
        groups[key] = {'id': key, 'company': account['company'], 'email': contact.get('email', ''),
                       'address': account['billing_address'], 'abn': account.get('abn_acn', '')}
    invoices = defaultdict(list)
    for card in _latest_invoices(register['documents']):
        if document_currency(card['fields']) != currency:
            continue
        recipient, billing = card['fields']['details'], card['statement']
        name = recipient.get('client', '').strip()
        key = recipient.get('account_id')
        key = aliases.get(key, key)
        if not key:
            matched = by_name.get(name.casefold(), [])
            legacy = name.casefold() or card['id']
            key = matched[0] if len(matched) == 1 else 'legacy-' + sha256(legacy.encode()).hexdigest()
        group = groups.setdefault(key, {'id': key, 'company': name or 'Unassigned company', 'email': '', 'address': '', 'abn':''})
        if not group['abn']:
            group['abn'] = billing.get('abn_acn', '') or recipient.get('abn_acn', '')
        if not group['email']:
            group['email'] = billing['email'] or recipient.get('email', '')
        if not group['address']:
            group['address'] = billing['billing_address'] or recipient.get('billing_address', '')
        invoices[key].append(card)
    partial = bool(register['error_count'] or register['unavailable_sources'])
    statements = []
    for key, group in groups.items():
        if not group['email'] and len(emails[key]) == 1:
            group['email'] = next(iter(emails[key]))
        entry = {**group, 'currency': currency, **_ledger(invoices[key], start, end, mode, zone, settled_at)}
        if mode == 'outstanding' and not entry['rows'] and not entry['notice']:
            continue
        if partial:
            entry['notice'] = ('Some project records are unavailable. Statements cover available invoices. ' + entry['notice']).strip()
        statements.append(entry)
    return sorted(statements, key=lambda s: (s['company'].casefold(), s['id']))


def statement_request(handler, body, projects, contacts, money_store, scheduler, history, *, export):
    options = {'statement_type', 'start_date', 'end_date', 'currency'}
    if body.keys() - (options | ({'company_ids', 'download', 'request_id'} if export else set())):
        raise ValidationError('Choose valid statement options.')
    mode, start, end = period(body)
    currency = current_currency()
    if 'currency' in body and body['currency'] != currency:
        raise ValidationError('The currency setting changed. Update the statement list and try again.')
    if export:
        selected = body.get('company_ids')
        if not isinstance(selected, list) or not selected or not all(isinstance(key, str) for key in selected) or len(selected) != len(set(selected)):
            raise ValidationError('Select one or more companies for the statement.')
        if 'request_id' in body:
            from .project_documentation import _identity
            handler._statement_operation = _identity(body['request_id'], 'Statement request')
            parts = [mode, start, end, sorted(selected)]
            if currency != DEFAULT_CURRENCY:
                parts.append(currency)
            signature = json.dumps(parts, ensure_ascii=True)
            handler._statement_fingerprint = sha256(signature.encode()).hexdigest()
        destination = handler.capture_download(body['download']) if 'download' in body else None
    register = projects.commercial_register(include_statement_sources=True)
    if register['scan_pending']:
        if export:
            raise ValidationError('The invoice register is updating. Update the statement list and try again.')
        handler.send_payload(200, {'currency': current_currency(), 'companies': [], 'scan_pending': True, 'partial': False})
        return
    imported = history.import_history(register.get('statement_sources', ()))
    entries = company_statements(register, contacts.list(), mode=mode, start=start, end=end,
                                 timezone=scheduler.organization_timezone(), settled_at=projects.commercial.invoice_settled_at)
    if not export:
        handler.send_payload(200, {'currency': current_currency(), 'companies': [{k: item[k] for k in ('id','company','address','email','balance','overdue','notice')} for item in entries],
                                   'scan_pending': False, 'history_updated': imported,
                                   'partial': bool(register['error_count'] or register['unavailable_sources'])})
        return
    chosen = set(selected)
    batch = [item for item in entries if item['id'] in chosen]
    if len(batch) != len(chosen):
        raise ValidationError('A selected company has changed. Update the statement list and select it again.')
    from .statement_pdf import render_statements_pdf
    pdf = render_statements_pdf(batch, company=handler.pdf_company_details('statements'), bank=money_store.invoice_bank_settings(),
                                statement_type=mode, start_date=start, end_date=end)
    handler.send_download(pdf, 'application/pdf', f'Statements-{end}.pdf', destination, pdf_kind='statements')
