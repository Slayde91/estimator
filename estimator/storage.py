"""SQLite persistence: baseline, live settings, and per-quote pricing snapshots."""

from datetime import datetime, timezone
from contextlib import contextmanager
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
import uuid

from .estimate_composition import calculate, calculate_for_load, normalize_penetration
from .active_pricing import active_configuration
from .catalog import effective_catalog, freeze_pricing, validate_configuration, ValidationError
from .quote_details import QUOTE_DETAIL_LIMITS, compile_work_summary, compose_quote_title, validate_quote_details

WORKFLOWS = (
    "Intumescent spray to ductwork", "Intumescent spray to structural steel",
    "Intumescent spray to slabs", "Intumescent spray to walls",
    "Vermiculite spray", "Fire wrap to ductwork",
)


class PricingConflict(ValidationError):
    pass


class Store:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), data TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS quotes (
                    id TEXT PRIMARY KEY, title TEXT NOT NULL, updated_at TEXT NOT NULL, data TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS calculator_states (
                    id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS app_preferences (
                    key TEXT PRIMARY KEY, value TEXT NOT NULL
                );
                PRAGMA user_version=3;
            """)
            # Migrate only shared live pricing, never historical quotes or project files.
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("SELECT data FROM settings WHERE id=1").fetchone()
            if row:
                previous = json.loads(row[0])
                current = active_configuration(previous, legacy=bool(previous.get("inventory") or previous.get("rates")))
                if current != previous:
                    db.execute("UPDATE settings SET data=? WHERE id=1", (json.dumps(current, allow_nan=False),))

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        try:
            with db:
                yield db
        finally:
            db.close()

    def _stored_pricing(self):
        with self.connect() as db:
            row = db.execute("SELECT data FROM settings WHERE id=1").fetchone()
        return row[0] if row else ""

    def configuration(self, *, require_saved=False):
        data = self._stored_pricing()
        if data:
            return json.loads(data)
        return None if require_saved else {"inventory": {}, "rates": {}}

    def shared_configuration(self, *, require_saved=False):
        """Source-reviewed shared metadata, without rewriting stored settings.

        Saved project/quote configurations never pass through this overlay.
        Explicit Save pricing persists the reviewed values in the usual way.
        """
        configuration = self.configuration(require_saved=require_saved)
        return self._shared_pricing(configuration) if configuration is not None else None

    @staticmethod
    def _shared_pricing(configuration):
        from .pricing_manufacturers import with_manufacturer_defaults
        return with_manufacturer_defaults(active_configuration(configuration))

    def shared_pricing_snapshot(self):
        data = self._stored_pricing()
        return self._shared_pricing(json.loads(data) if data else {}), sha256(data.encode()).hexdigest()

    def company_settings(self):
        with self.connect() as db:
            return self._company_settings(db)

    def company_registration(self):
        with self.connect() as db:
            row = db.execute("""SELECT json_extract(value,'$.name'), json_extract(value,'$.abn'),
                json_extract(value,'$.business_address'), json_extract(value,'$.postal_address')
                FROM app_preferences WHERE key='company_settings'""").fetchone()
        return dict(zip(('name','number','business_address','postal_address'), row)) if row else None

    def company_addresses(self):
        with self.connect() as db:
            row = db.execute("""SELECT json_extract(value,'$.business_address'), json_extract(value,'$.postal_address'),
                                       json_extract(value,'$.address') FROM app_preferences WHERE key='company_settings'""").fetchone()
        return row or ()

    def currency_settings(self):
        from .currency import DEFAULT_CURRENCY, validate_currency
        with self.connect() as db:
            row = db.execute("SELECT value FROM app_preferences WHERE key='currency'").fetchone()
        return {'currency': validate_currency(row[0]) if row else DEFAULT_CURRENCY}

    def save_currency_settings(self, value):
        from .currency import validate_currency
        if not isinstance(value, dict) or set(value) != {'currency'}:
            raise ValidationError('Choose AUD or NZD.')
        code = validate_currency(value['currency'])
        with self.connect() as db:
            db.execute("INSERT INTO app_preferences(key,value) VALUES('currency',?) "
                       "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (code,))
        return {'currency': code}

    def invoice_bank_settings(self):
        with self.connect() as db:
            row = db.execute("SELECT value FROM app_preferences WHERE key='invoice_bank'").fetchone()
        return json.loads(row[0]) if row else {'bsb': '', 'account_number': ''}

    def save_invoice_bank_settings(self, value):
        import re
        if not isinstance(value, dict) or set(value) != {'bsb', 'account_number'}:
            raise ValidationError('Enter the BSB number and account number.')
        if not all(isinstance(text, str) for text in value.values()):
            raise ValidationError('Enter bank account details as text.')
        bsb = value['bsb'].strip()
        account = value['account_number'].strip()
        if bsb and not re.fullmatch(r'[0-9]{3}[ -]?[0-9]{3}', bsb):
            raise ValidationError('Enter a six-digit BSB number.')
        if account and not re.fullmatch(r'[0-9](?:[0-9 -]{0,32}[0-9])?', account):
            raise ValidationError('Enter an account number using digits, spaces or hyphens.')
        bank = {'bsb': bsb, 'account_number': account}
        with self.connect() as db:
            db.execute("INSERT INTO app_preferences(key,value) VALUES('invoice_bank',?) "
                       "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(bank),))
        return bank

    @staticmethod
    def _company_settings(db):
        from .company_settings import DEFAULTS
        row = db.execute("SELECT value FROM app_preferences WHERE key='company_settings'").fetchone()
        return {**DEFAULTS, **json.loads(row[0])} if row else dict(DEFAULTS)

    def save_company_settings(self, value):
        from .company_settings import validate_company_settings
        with self.connect() as db:
            optional_keys = ('cover_pdf', 'cover_pdf_name', 'business_address', 'postal_address', 'website')
            if isinstance(value, dict) and not all(key in value for key in optional_keys):
                # Older clients only send the profile fields they know about.
                db.execute('BEGIN IMMEDIATE')
                retained = self._company_settings(db)
                value = {**{key: retained[key] for key in optional_keys}, **value}
            value = validate_company_settings(value)
            db.execute("INSERT INTO app_preferences(key,value) VALUES('company_settings',?) "
                       "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (json.dumps(value),))
        return value

    def project_folder(self):
        with self.connect() as db:
            row = db.execute("SELECT value FROM app_preferences WHERE key='project_folder'").fetchone()
        return row[0] if row else None

    def set_project_folder(self, path):
        with self.connect() as db:
            db.execute("INSERT INTO app_preferences(key,value) VALUES('project_folder',?) "
                       "ON CONFLICT(key) DO UPDATE SET value=excluded.value", (str(path),))

    def calculator_state(self, calculator_id):
        from .workbook_calculators import source_model
        from .schedule_rows import blank_schedule_defaults, empty_schedule_inputs, normalize_schedule_rows
        model = source_model(calculator_id)
        with self.connect() as db:
            row = db.execute('SELECT data FROM calculator_states WHERE id=?', (calculator_id,)).fetchone()
        if row is None:
            inputs = empty_schedule_inputs(calculator_id)
            return {'inputs': inputs, 'schedule_rows': [model['schedule']['first_row']],
                    'source_sha256': model['source']['sha256']}
        state = json.loads(row[0])
        if state.get('source_sha256') != model['source']['sha256']:
            raise ValidationError('The saved calculator uses a different source workbook version. Its saved inputs have been retained; an explicit version migration is required.')
        inputs = blank_schedule_defaults(calculator_id, state['inputs'])
        return {**state, 'inputs': inputs,
                'schedule_rows': normalize_schedule_rows(calculator_id, inputs, state.get('schedule_rows'))}

    def save_calculator_state(self, calculator_id, inputs, schedule_rows=None):
        from .workbook_calculators import validate_calculator_edits, source_model
        from .schedule_rows import blank_schedule_defaults, normalize_schedule_rows
        if not isinstance(inputs, dict):
            raise ValidationError('Include a worksheet input object to save the calculator.')
        saved = self.calculator_state(calculator_id)  # Reject different source versions before validation or writes.
        inputs = validate_calculator_edits(calculator_id, blank_schedule_defaults(calculator_id, inputs), saved['inputs'])
        state = {'inputs': inputs,
                 'source_sha256': source_model(calculator_id)['source']['sha256'],
                 'updated_at': datetime.now(timezone.utc).isoformat()}
        state['schedule_rows'] = normalize_schedule_rows(calculator_id, state['inputs'], schedule_rows)
        with self.connect() as db:
            db.execute('INSERT INTO calculator_states VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data, updated_at=excluded.updated_at',
                       (calculator_id, json.dumps(state, allow_nan=False), state['updated_at']))
        return state

    def save_configuration(self, value):
        return self.save_pricing_snapshot(value)[0]

    def save_pricing_snapshot(self, value, expected_revision=None):
        value = active_configuration(value)
        encoded = json.dumps(value, allow_nan=False)
        with self.connect() as db:
            if expected_revision is not None:
                db.execute("BEGIN IMMEDIATE")
                row = db.execute("SELECT data FROM settings WHERE id=1").fetchone()
                current = row[0] if row else ""
                revision = sha256(current.encode()).hexdigest()
                if revision != expected_revision:
                    if current and json.loads(current) == value:
                        return value, revision  # The previous write succeeded and its reply was lost.
                    raise PricingConflict("Shared pricing changed in another session. Your draft is still open. Export it if needed, then reload and reapply your changes to the latest library.")
            db.execute("INSERT INTO settings VALUES(1,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data", (encoded,))
        return value, sha256(encoded.encode()).hexdigest()

    def list_quotes(self):
        with self.connect() as db:
            return [dict(zip(("id", "title", "updated_at"), row)) for row in db.execute("SELECT id,title,updated_at FROM quotes ORDER BY updated_at DESC,id")]

    def quote(self, quote_id):
        with self.connect() as db:
            return self._quote(db, quote_id)

    @staticmethod
    def _quote(db, quote_id):
        row = db.execute("SELECT data FROM quotes WHERE id=?", (quote_id,)).fetchone()
        if row is None:
            raise KeyError(quote_id)
        return json.loads(row[0])

    def prepare_quote(self, data, quote_id=None, *, read_only=False):
        """Validate and calculate a pricing snapshot without writing a quote."""
        return self._prepare_quote(data, quote_id, read_only=read_only)

    def _prepare_quote(self, data, quote_id, *, read_only=False, db=None):
        if not isinstance(data, dict) or set(data) - {"title", "inputs", "configuration", "workflow", "measurements", "penetration", "work_items", *QUOTE_DETAIL_LIMITS}:
            raise ValidationError("Quote contains unknown fields.")
        previous = None
        if quote_id:
            previous = self._quote(db, quote_id) if db is not None else self.quote(quote_id)
        details = validate_quote_details(data, previous)
        prior = previous or {}
        legacy_title = prior.get("title", "Untitled quote") if not any(prior.get(key) for key in ("project_no", "client", "site_address")) else "Untitled quote"
        fallback = data.get("title", legacy_title)
        if not any(details[key] for key in ("project_no", "client", "site_address")) and (not isinstance(fallback, str) or not fallback.strip() or len(fallback) > 200):
            raise ValidationError("Quote title must contain 1 to 200 characters.")
        title = compose_quote_title(**{key: details[key] for key in ("project_no", "client", "site_address")}, fallback=fallback)
        workflow = data.get("workflow", prior.get("workflow", WORKFLOWS[0]))
        if not isinstance(workflow, str) or len(workflow) > 200:
            raise ValidationError("Workflow must be text of at most 200 characters.")
        measurements = data.get("measurements", prior.get("measurements", ""))
        if not isinstance(measurements, str) or len(measurements) > 20000:
            raise ValidationError("Measurement notes must be text of at most 20000 characters.")
        selected_configuration = (data['configuration'] if 'configuration' in data else
                                  previous['configuration'] if previous else self.shared_configuration())
        configuration = validate_configuration(selected_configuration)
        pricing_changed = previous is None or configuration != previous["configuration"]
        catalog = effective_catalog(configuration)
        configuration = freeze_pricing(configuration, catalog)
        # Omission on a quote update preserves the saved schedule. Clearing it
        # requires an explicit empty draft, so an older client cannot drop it.
        penetration = normalize_penetration(data.get('penetration', prior.get('penetration'))) if 'penetration' in data or 'penetration' in prior else None
        calculate_result = calculate_for_load if read_only else calculate
        work_items = data.get("work_items", prior.get("work_items", []))
        result = calculate_result(data.get("inputs", prior.get("inputs", {})), configuration, penetration, work_items)
        quote = {"id": quote_id or str(uuid.uuid4()), "title": title.strip(),
                 **details, "work_summary": compile_work_summary(workflow, result),
                 "updated_at": datetime.now(timezone.utc).isoformat(), "workflow": workflow,
                 "measurements": measurements, "inputs": result["inputs"],
                 "work_items": [{key: item[key] for key in ('id', 'source_row', 'inputs')} for item in result.get('work_items', [])],
                 "configuration": configuration, "result": result,
                 "source_hashes": catalog["sources"] if pricing_changed else previous["source_hashes"], "schema_version": 1}
        if penetration is not None:
            quote['penetration'] = penetration
        return quote

    def save_quote(self, data, quote_id=None):
        with self.connect() as db:
            if quote_id:
                # Partial updates retain omitted fields from the same write transaction.
                db.execute('BEGIN IMMEDIATE')
            quote = self._prepare_quote(data, quote_id, db=db)
            db.execute("INSERT INTO quotes VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, updated_at=excluded.updated_at, data=excluded.data",
                       (quote["id"], quote["title"], quote["updated_at"], json.dumps(quote, ensure_ascii=False, allow_nan=False)))
        return quote
