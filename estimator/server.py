"""Loopback-only HTTP application. No hosted accounts or Excel runtime required."""

import argparse
import base64
import binascii
from datetime import datetime, timezone
from hashlib import sha256
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from .document_theme import document_theme
from .currency import DEFAULT_CURRENCY, current_currency, use_currency
from .calculation_work import CalculationBusy
import json
import logging
import math
import re
import sqlite3
from pathlib import Path
from threading import Thread
from urllib.parse import parse_qs, urlsplit

from .calculator import fields, labour_breakdown
from .estimate_composition import calculate
from .catalog import ROOT, configuration_catalog, effective_catalog, pricing_labels, validate_configuration, ValidationError
from .active_pricing import active_configuration
from .quote_details import compile_work_summary, validate_quote_details
from .storage import PricingConflict, Store, WORKFLOWS
from .edition import excluded_route, features, render_index, require_project_edition, validate_edition
from .travel import TravelService, TravelError
from .site_route import SiteRouteService
from .address_search import COUNTRY_BY_CURRENCY, AddressSearch, matching_addresses, search_input
from .download_filenames import download_filename, download_header, document_filename
from .revision_filenames import revision_filename
from .follow_up import project_response
from .project_file import MAX_PROJECT_FILE, PROJECT_FILE_LIMIT_LABEL

MAX_BODY = 24 * 1_048_576
# Allow the project filename, request envelope and save token in addition to the file.
PROJECT_REQUEST_OVERHEAD = 64 * 1024
PROJECT_WRITE_ROUTES = frozenset(('/api/project/export', '/api/project/save', '/api/project/save-as', '/api/project/estimate/prepare'))
MAX_PRICING_FILE = 5 * 1_048_576
LOGGER = logging.getLogger(__name__)
DEFAULT_CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"


def create_server(port=8765, database=None, project_dialogs=None, library_directory=None, *, allow_annotation_styles=False, edition='full', warm_libraries=False):
    edition = validate_edition(edition)
    capabilities = features(edition)
    content_security_policy = DEFAULT_CONTENT_SECURITY_POLICY
    if allow_annotation_styles:
        # Browser annotation tools inject stylesheet elements into their overlay.
        # Keep style attributes and scripts under the normal strict policy.
        content_security_policy += "; style-src-elem 'self' 'unsafe-inline'"
    store = Store(database or ROOT / ".runtime" / "estimator.sqlite3")
    from .scheduler_http import SchedulerHTTP
    from .contacts_http import ContactsHTTP
    travel = TravelService()
    site_routes = SiteRouteService()
    address_search = AddressSearch(linz_index=store.path.with_name('linz-addresses.sqlite3'))
    takeoffs = takeoff_http = None
    if capabilities['takeoffs']:
        from .takeoff_documents import TakeoffDocuments
        from .takeoff_workspace import TakeoffService
        from .takeoff_http import TakeoffHTTP
        takeoffs = TakeoffService(store, TakeoffDocuments(store.path.parent / 'takeoffs'))
        takeoff_http = TakeoffHTTP(takeoffs, ROOT, content_security_policy)
    from .project_library import ProjectLibrary, ProjectDetailsConflict, ProjectNumberSourceError
    from .project_details import ProjectDetails
    from .document_numbers import DocumentNumbers, numbering_profile
    document_numbers = DocumentNumbers(store.path.with_name(store.path.stem + '-document-numbers.sqlite3'))
    project_details_settings = ProjectDetails(store.path.with_name(store.path.stem + '-project-details.sqlite3'))
    projects = ProjectLibrary(store, project_dialogs, takeoffs=takeoffs, edition=edition, project_details=project_details_settings)
    scheduler_http = SchedulerHTTP(store.path.with_name(store.path.stem + "-scheduler.sqlite3"), projects=projects)
    from .crm_access import CRMAccess, AccessHTTP, AccessError, download_route, audit_route
    access = CRMAccess(store.path.with_name(store.path.stem + '-access.sqlite3'), scheduler_http.store)
    from .forms import Forms
    from .forms_http import FormsHTTP
    from .dashboard_data import DashboardData
    from .dashboard_layouts import DashboardLayouts
    from .dashboards_http import DashboardsHTTP
    access_http = AccessHTTP(access)
    contacts_http = ContactsHTTP(store.path.with_name(store.path.stem + "-contacts.sqlite3"), projects, staff_provider=access.staff, company_registration=store.company_registration)
    from .crm_participants import CRMParticipants, ParticipantsHTTP
    participants = CRMParticipants(store.path.with_name(store.path.stem + '-crm-participants.sqlite3'), projects, contacts_http.store)
    from functools import partial
    from .scheduler_orders import shift_site_contacts
    scheduler_http.store.shift_site_contacts = partial(shift_site_contacts, projects, participants)
    participants_http = ParticipantsHTTP(participants)
    from .record_resources import RecordResources, RecordResourcesHTTP
    resources_http = RecordResourcesHTTP(RecordResources(
        store.path.parent / (store.path.stem + '-record-resources'), projects, contacts_http.store))
    projects.record_resources = resources_http.store
    contacts_http.participants = participants
    from .download_progress import DownloadProgress
    download_progress = DownloadProgress()
    from .reference_library import ReferenceNotFound
    from .firestopping_library import LibraryConflict
    from .technical_library_edits import ManualTechnicalLibrary
    libraries = ManualTechnicalLibrary(library_directory, store)
    from .certification import CertificationService, CertificationConflict, CertificationNotFound
    from .certification_projects import CertificationProjects, PROJECT_REQUIRED
    def require_project_for_legacy_creation():
        raise ValidationError(PROJECT_REQUIRED)
    certifications = CertificationService(store, numbering=document_numbers, creation_guard=require_project_for_legacy_creation)
    forms_http = FormsHTTP(Forms(store.path.with_name(store.path.stem + '-forms.sqlite3'),
                                lambda: access.staff(include_roles=True), store.company_settings, certifications.get_defaults))
    dashboards_http = DashboardsHTTP(DashboardLayouts(store), DashboardData(contacts_http.store, projects, forms_http.store, scheduler_http.store))
    certification_projects = CertificationProjects(certifications)
    projects.certifications = certification_projects
    from .documentation_catalog import (CALCULATOR_INSPECTIONS, CALCULATOR_INSPECTION_ROUTES,
                                        CALCULATOR_REGISTERS, CALCULATOR_REGISTER_ROUTES,
                                        INSPECTION_REGISTER_XLSX_ROUTES, document_catalog,
                                        export_identity, PDF, XLSX)
    from .project_documentation import ProjectDocumentation, DocumentationConflict, DocumentationNotFound
    document_types = document_catalog(edition)
    documentation = ProjectDocumentation(certification_projects, kinds={row['id']:row['label'] for row in document_catalog('full')})
    projects.documentation = documentation
    from .statement_history import StatementHistory
    statement_history = StatementHistory(documentation)
    from .commercial_documents import CommercialDocuments
    from .commercial_http import CommercialHTTP
    from .commercial_rate_defaults import CommercialRateDefaults
    from .commercial_estimates import derive_estimates
    from .invoices import issue_day
    commercial = CommercialDocuments(certification_projects, validate_purchase_parties=contacts_http.store.validate_purchase_parties,
                                     invoice_bank=store.invoice_bank_settings, invoice_today=lambda: issue_day(scheduler_http.store))
    commercial_rate_defaults = CommercialRateDefaults(store)
    projects.commercial = commercial
    from .saved_commercial import SavedCommercial
    saved_commercial = SavedCommercial(projects)
    from .work_order_billing import WorkOrderBilling
    billing_contacts = WorkOrderBilling(contacts_http.store,projects)
    from .swms import SwmsDocuments
    from .swms_http import SwmsHTTP
    swms = SwmsDocuments(certification_projects)
    projects.swms = swms
    from .pdf_download_covers import PdfCoverConflict
    pdf_covers = certifications.covers
    if takeoffs is not None:
        takeoffs.libraries = libraries

    def certificate_context(path):
        query = parse_qs(urlsplit(path).query, keep_blank_values=True)
        if set(query) - {'workspace'} or any(len(values) != 1 for values in query.values()):
            raise ValidationError('Choose exactly one current certificate workspace.')
        token = query.get('workspace', [None])[0]
        # The unscoped legacy store is retained for explicit recovery and old
        # clients. The current Certification page always sends its capability.
        return (certification_projects.service(token), token) if token is not None else (certifications, None)

    def certificate_response(token, value):
        return certification_projects.response(token, value) if token is not None else value

    def documentation_workspace(path):
        query = parse_qs(urlsplit(path).query, keep_blank_values=True)
        if set(query) != {'workspace'} or len(query['workspace']) != 1 or not query['workspace'][0]:
            raise ValidationError('Choose exactly one current project document workspace.')
        return query['workspace'][0]

    class DocumentationReplay(Exception):
        def __init__(self, receipt, destination):
            self.receipt, self.destination = receipt, destination

    def reference_download_body(body, key):
        """Capture legacy Takeoffs links into this download, without saving edits."""
        if not isinstance(body, dict) or 'takeoff_session_id' not in body:
            return body
        from copy import deepcopy
        from .penetration_calculator import normalize_draft
        from .takeoff_model import identity
        session_id = body['takeoff_session_id']
        if takeoffs is None or not isinstance(session_id, str):
            raise ValidationError('Open the current Takeoffs session before downloading its references.')
        identity(session_id, 'Takeoff session ID')
        draft = {'globals': body.get('globals', {}), 'rows': [body.get('item')]} if key == 'item' else body.get(key)
        result = deepcopy(body)
        result.pop('takeoff_session_id')
        if draft is None:
            return result
        draft = normalize_draft(draft)
        references = takeoffs.firestopping_references(session_id, draft)['row_references']
        for row in draft['rows']:
            if row.get('takeoff_source') and not any(field in row for field in ('technical_reference_ids', 'takeoff_reference_ids')):
                row['takeoff_reference_ids'] = [item['id'] for item in references[row['id']]['systems']]
        result[key] = draft['rows'][0] if key == 'item' else draft
        return result

    class Handler(BaseHTTPRequestHandler):
        server_version = "CeasefireEstimator"
        # StreamRequestHandler applies this as soon as it accepts the socket,
        # including while reading the request line and headers.
        timeout = 15

        def company_details(self):
            # A long-running export must use the same company and cover even
            # when Settings is saved concurrently in a second window.
            from copy import deepcopy
            if self._company_settings_snapshot is None:
                self._company_settings_snapshot = store.company_settings()
            return deepcopy(self._company_settings_snapshot)

        def pdf_company_details(self, kind):
            # Freeze just this export's cover before a long renderer starts.
            # The Settings table is metadata-only; bulk blobs are never loaded.
            company = self.company_details()
            if kind not in self._pdf_cover_settings_snapshot:
                self._pdf_cover_settings_snapshot[kind] = None if kind == 'statements' else pdf_covers.get(kind)
            return company

        def send_payload(self, status, payload, content_type="application/json; charset=utf-8", headers=None, *, content_security_policy_override=None):
            if status >= 400:
                download_progress.update(getattr(self, '_download_progress_token', None), 0, 'failed')
            body = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8") if content_type.startswith("application/json") and not isinstance(payload, bytes) else payload
            try:
                access.finish_request(self, status, payload)
            except (OSError, sqlite3.Error):
                LOGGER.exception('Could not record the staff request response; its attempt remains recorded with unknown outcome.')
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            for name, value in (headers or {}).items():
                if name.lower() == 'set-cookie' and isinstance(value, (list, tuple)):
                    for cookie in value:
                        self.send_header(name, cookie)
                else:
                    self.send_header(name, download_header(value) if name.lower() == 'content-disposition' else value)
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("Content-Security-Policy", content_security_policy_override or content_security_policy)
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(body)

        def send_download(self, payload, content_type, filename, destination=None, *, frozen_pdf=False, pdf_kind=None):
            identity = self._documentation_identity or export_identity(urlsplit(self.path).path, {})
            kind = identity[0] if identity else None
            filename = revision_filename(kind, document_filename(kind, filename))
            if content_type.split(';', 1)[0].strip() == 'application/pdf' and not frozen_pdf:
                from .pdf_cover import prepend_cover_pdf
                company = self.pdf_company_details(pdf_kind)
                payload = prepend_cover_pdf(payload, company, self._pdf_cover_settings_snapshot[pdf_kind])
            retained = self._documentation_receipt
            if retained is not None:
                filename = retained['item']['filename']
            if self._documentation_context is not None and retained is None:
                workspace, request_id = self._documentation_context
                kind, logical_key = self._documentation_identity
                if content_type not in {PDF, XLSX}:
                    raise ValidationError('Only authored PDF and XLSX files belong in Documents.')
                retained = documentation.record(workspace, kind, logical_key, filename, content_type,
                                                payload, request_id, self._documentation_fingerprint)
                self._documentation_receipt = retained
                filename = retained['item']['filename']
                if retained['replayed']:
                    existing = documentation.read(workspace, retained['item']['id'])
                    payload, content_type, filename = existing['payload'], existing['item']['media_type'], download_filename(existing['item']['filename'])
            if pdf_kind == 'statements':
                # Older clients may still send project revision headers. Their
                # immutable revision ID also identifies this shared copy.
                identity = retained['item']['id'] if retained else self._statement_operation
                shared_name, payload = statement_history.record(filename, payload, identity=identity,
                    fingerprint=self._documentation_fingerprint or self._statement_fingerprint or '',
                    created_at=retained['item']['created_at'] if retained else None)
                if not retained:
                    filename = shared_name
            token = getattr(self, '_download_progress_token', None)
            download_progress.update(token, 90, 'saving')
            if destination is not None:
                receipt = projects.write_download(destination, filename, payload)
                if retained is not None:
                    receipt['documentation'] = retained
                download_progress.update(token, 100, 'saved')
                self.send_payload(200, receipt)
            else:
                self.send_payload(200, payload, content_type, {'Content-Disposition': f'attachment; filename="{filename}"'})
                download_progress.update(token, 100, 'saved')

        def capture_download(self, request):
            route = urlsplit(self.path).path
            if route == '/api/documentation/statements.pdf' and request == {'project_token': None}:
                from .download_files import DownloadDestination, standard_downloads_directory
                return DownloadDestination(standard_downloads_directory(), 'downloads')
            if self._documentation_context and (route in ('/api/project/passive-fire-registers.pdf', '/api/documentation/statements.pdf')
                                                or route in CALCULATOR_INSPECTION_ROUTES
                                                or route in CALCULATOR_REGISTER_ROUTES
                                                or route in INSPECTION_REGISTER_XLSX_ROUTES):
                workspace, _ = self._documentation_context
                return projects.capture_download(request, project_id=certification_projects.project_id(workspace))
            return projects.capture_download(request)

        def capture_reference_workbook(self, request):
            # These existing reference-library exports work without a Project.
            # The exception is owned by these routes, never by a client flag.
            if (urlsplit(self.path).path in {'/api/pricing/export', '/api/technical/item.xlsx', '/api/penetration/item.xlsx'}
                    and isinstance(request, dict) and set(request) == {'project_token'} and request['project_token'] is None):
                from .download_files import DownloadDestination, standard_downloads_directory
                return DownloadDestination(standard_downloads_directory(), 'downloads')
            return self.capture_download(request)

        def capture_commercial_download(self, request, workspace):
            return projects.capture_download(request, project_id=certification_projects.project_id(workspace))

        def download_progress(self, completed, total):
            download_progress.pages(getattr(self, '_download_progress_token', None), completed, total)

        def embedded_image_request(self):
            return (self.headers.get('Sec-Fetch-Dest') == 'image'
                    and self.headers.get('Sec-Fetch-Site') == 'same-origin')

        def send_reference_asset(self, asset_id, pdf=True):
            payload, content_type, filename = libraries.asset(asset_id, pdf)
            size = len(payload)
            headers = {'Content-Disposition': f'inline; filename="{filename}"', 'Accept-Ranges': 'bytes'}
            requested = self.headers.get('Range')
            status = 200
            if requested:
                match = re.fullmatch(r'bytes=(\d{0,18})-(\d{0,18})', requested)
                if not match or not any(match.groups()):
                    self.send_payload(416, b'', content_type, {'Content-Range': f'bytes */{size}'})
                    return
                left, right = match.groups()
                start = int(left) if left else max(0, size - int(right))
                end = min(size - 1, int(right)) if left and right else size - 1
                if start > end or start >= size:
                    self.send_payload(416, b'', content_type, {'Content-Range': f'bytes */{size}'})
                    return
                headers['Content-Range'] = f'bytes {start}-{end}/{size}'
                status, payload = 206, payload[start:end + 1]
            self.send_payload(status, payload, content_type, headers)

        def send_report(self, quote, report_kind, destination=None):
            from .report import render_quote_pdf
            report = render_quote_pdf({**quote, "report_kind": report_kind}, company=self.pdf_company_details('estimate'))
            self.send_download(report, "application/pdf", "CEASEFIRE-Estimate.pdf", destination, pdf_kind='estimate')

        def send_quote(self, status, quote):
            # Dropdown metadata belongs to the quote's own pricing snapshot.
            configuration = quote["configuration"]
            if "catalog" not in configuration:
                configuration = {**configuration, "catalog": configuration_catalog(configuration)}
            result = quote["result"]
            if "labour" not in result:
                result = {**result, "labour": labour_breakdown(result)}
            self.send_payload(status, {**quote,
                                       "configuration": configuration,
                                       "result": result,
                                       "work_summary": quote.get("work_summary", compile_work_summary(quote.get("workflow", WORKFLOWS[0]), quote["result"])),
                                       "fields": fields(effective_catalog(quote["configuration"]))})

        def read_json(self):
            if self.headers.get_content_type() != "application/json":
                raise ValidationError("Use Content-Type: application/json.")
            if self.headers.get("Transfer-Encoding"):
                raise ValidationError("Transfer-Encoding is not supported.")
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError as exc:
                raise ValidationError("Invalid request size.") from exc
            route = urlsplit(self.path).path
            maximum = MAX_BODY
            if self.command == 'POST' and route == '/api/project/import':
                maximum = ((MAX_PROJECT_FILE + 2) // 3) * 4 + PROJECT_REQUEST_OVERHEAD
            elif self.command == 'POST' and route in PROJECT_WRITE_ROUTES:
                maximum = MAX_PROJECT_FILE + PROJECT_REQUEST_OVERHEAD
            if size <= 0:
                raise ValidationError("Invalid request size.")
            if size > maximum:
                if maximum != MAX_BODY:
                    raise ValidationError(f'The project request exceeds the limit for a {PROJECT_FILE_LIMIT_LABEL} project file.')
                raise ValidationError("Request must contain JSON of at most 24 MB.")
            raw = self.rfile.read(size)
            if len(raw) != size:
                raise ValidationError("The request body is incomplete.")
            def reject_constant(value):
                raise ValidationError(f"Invalid JSON number: {value}.")
            def finite_float(value):
                number = float(value)
                if not math.isfinite(number):
                    raise ValidationError("The JSON number is outside the supported range.")
                return number
            try:
                value = json.loads(raw, parse_constant=reject_constant, parse_float=finite_float)
            except ValidationError:
                raise
            except (ValueError, RecursionError) as exc:
                raise ValidationError("Request body must contain valid JSON.") from exc
            if not isinstance(value, dict):
                raise ValidationError("Request body must be a JSON object.")
            if self._documentation_context is not None:
                route = urlsplit(self.path).path
                identity = export_identity(route, value)
                if identity is None or identity[0] not in {row['id'] for row in document_types}:
                    raise ValidationError('This action does not generate a supported project document.')
                self._documentation_identity = identity
                semantic_body = {key:item for key,item in value.items() if key != 'download'}
                generation = {'route': route, 'body': semantic_body}
                theme = self.headers.get('X-Estimator-Document-Theme', 'ceasefire')
                if theme != 'ceasefire':
                    generation['theme'] = theme
                if self.headers.get('X-Estimator-PDF-Palette') == 'selected':
                    generation['custom_pdf_palette'] = True
                self._documentation_fingerprint = sha256(json.dumps(generation, ensure_ascii=True,
                    sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf-8')).hexdigest()
                workspace, request_id = self._documentation_context
                retained = documentation.replay(workspace, request_id, self._documentation_fingerprint)
                if retained is not None:
                    destination = self.capture_download(value['download']) if 'download' in value else None
                    raise DocumentationReplay(retained, destination)
                # Existing immutable receipts remain recoverable. New history
                # is owned only by a verified native saved/loaded Project.
                certification_projects.require_created_project(workspace)
            return value

        def dispatch(self):
            actual_port = self.server.server_port
            hosts = {f"127.0.0.1:{actual_port}", f"localhost:{actual_port}"}
            if self.headers.get("Host") not in hosts:
                self.send_payload(403, {"error": "Only the local application host is allowed."})
                return
            origin = self.headers.get("Origin")
            if origin and origin not in {f"http://{h}" for h in hosts}:
                self.send_payload(403, {"error": "Cross-origin requests are not allowed."})
                return
            route = urlsplit(self.path).path
            if route == '/healthz':
                if self.command == 'GET':
                    self.send_payload(200, {'status': 'ok'})
                else:
                    self.send_payload(405, {'error': 'Use GET for the health check.'}, headers={'Allow': 'GET'})
                return
            if access_http.dispatch(self, route):
                return
            try:
                access.authorize(self, route)
            except AccessError as error:
                self.send_payload(error.status, {'error': str(error)})
                return
            uses_currency = route.startswith('/api/') or route in ('/', '/index.html')
            currency = store.currency_settings()['currency'] if uses_currency else DEFAULT_CURRENCY
            with numbering_profile(self.crm_user['id'] if self.crm_user else None), use_currency(currency):
                self.dispatch_authorized(route)

        def dispatch_authorized(self, route):
            if self.command == 'GET' and re.fullmatch(r'/locale-packs/(zh-Hans|hi|es|ar|th|ko|tl|vi|fr|bn|ur)\.json', route):
                pack = ROOT / 'static' / route[1:]
                self.send_payload(200, pack.read_bytes())
                return
            progress_token = self.headers.get('X-Estimator-Download-Progress')
            if progress_token is not None:
                if self.command != 'POST' or not download_route(route):
                    raise ValidationError('Document progress requires one document generation or export request.')
                download_progress.claim(progress_token)
                self._download_progress_token = progress_token
            if self.command == 'GET' and route in {'/', '/index.html'} and (
                    not self.crm_user or self.crm_user['role'] == 'none'):
                page = 'scheduler-only.html' if self.crm_user else 'access-login.html'
                html = (ROOT / 'static' / page).read_bytes().replace(b'data-currency="AUD"', f'data-currency="{current_currency()}"'.encode())
                self.send_payload(200, html, 'text/html; charset=utf-8')
                return
            if self.command == 'GET' and route in {'/address-search.js', '/address-search.css', '/business-number-search.js', '/feature-assets.js', '/record-resources.js', '/record-resources.css', '/project-record-panels.js', '/crm-access.js', '/crm-access.css', '/crm-identity.js', '/project-participants.js', '/scheduler-only.js',
          '/dates.js','/date-controls.js','/date-controls.css','/currency.js','/invoice-bank.js','/dashboard-record-history.js','/dashboard-record-navigation.js','/dashboard-resume.js','/dashboard-list-tools.js','/home-dashboards.js','/home-dashboards.css',
                    '/forms.js','/forms.css','/forms-builder.js','/forms-builder.css','/form-controls.js','/form-rich-text.js','/form-fields.js','/form-fields.css','/forms-layout.js'}:
                path = ROOT / 'static' / route[1:]
                if not path.is_file():
                    self.send_payload(404, {'error': 'Not found.'})
                    return
                self.send_payload(200, path.read_bytes(), 'text/css' if path.suffix == '.css' else 'application/javascript')
                return
            workspace = self.headers.get('X-Estimator-Documentation-Workspace')
            request_id = self.headers.get('X-Estimator-Documentation-Request')
            if workspace is not None or request_id is not None:
                import uuid
                if self.command != 'POST' or not workspace or not request_id:
                    raise ValidationError('Document history requires its current workspace and generation request.')
                try:
                    if str(uuid.UUID(request_id)) != request_id:
                        raise ValueError()
                except (ValueError, AttributeError):
                    raise ValidationError('The document generation request identity is invalid.')
                certification_projects.project_id(workspace)
                self._documentation_context = workspace, request_id
            if excluded_route(route, edition):
                self.send_payload(404, {'error': 'Not found.'})
                return
            download_link = re.fullmatch(r'/api/download-files/([A-Za-z0-9_-]{32})(/open)?', route)
            if download_link:
                token, opening = download_link.groups()
                if opening and self.command == 'POST':
                    if self.read_json():
                        raise ValidationError('Open the saved file using its link only.')
                    self.send_payload(200, projects.download_files.open_workbook(token))
                elif not opening and self.command == 'GET':
                    path, payload = projects.download_files.read(token)
                    from .project_file import project_download_header
                    disposition = project_download_header(path.name)
                    media_type = PDF if path.suffix.lower() == '.pdf' else XLSX
                    if media_type == PDF:
                        disposition = disposition.replace('attachment;', 'inline;', 1)
                    self.send_payload(200, payload, media_type, {'Content-Disposition': disposition})
                else:
                    self.send_payload(405, {'error': 'Method not allowed.'})
                return
            if scheduler_http.dispatch(self, route):
                return
            if forms_http.dispatch(self, route):
                return
            if dashboards_http.dispatch(self, route):
                return
            if contacts_http.dispatch(self, route):
                return
            if participants_http.dispatch(self, route):
                return
            if resources_http.dispatch(self, route):
                return
            commercial_http = CommercialHTTP(commercial,
                derive=lambda body, include_pdfs=False: derive_estimates(store, body, edition=edition,
                    company=self.company_details(), library=libraries, include_pdfs=include_pdfs, flow_quote_opening=include_pdfs),
                company=self.company_details, saved=saved_commercial, pricing=store.shared_configuration,
                rate_defaults=commercial_rate_defaults,billing=billing_contacts,staff=access.staff,scheduler=scheduler_http.store)
            if commercial_http.dispatch(self, route):
                return
            if SwmsHTTP(swms, company=self.company_details).dispatch(self, route):
                return
            if takeoff_http is not None and takeoff_http.dispatch(self, route):
                return
            if self.command == "GET":
                if re.fullmatch(r'/api/download-progress/[A-Za-z0-9_-]{32}', route):
                    self.send_payload(200, download_progress.read(route.rsplit('/', 1)[1]))
                elif route == '/api/travel/status':
                    self.send_payload(200, travel.status())
                elif route == '/api/company-settings':
                    self.send_payload(200, self.company_details())
                elif route == '/api/invoice-bank-settings':
                    self.send_payload(200, store.invoice_bank_settings())
                elif route == '/api/currency-settings':
                    self.send_payload(200, {'currency': current_currency()})
                elif route == '/api/project-details':
                    self.send_payload(200, project_details_settings.settings())
                elif route == '/api/document-numbering':
                    self.send_payload(200, document_numbers.settings())
                elif route == '/api/numbering-settings':
                    self.send_payload(200, document_numbers.combined_settings(project_details_settings))
                elif route == '/api/project-clients':
                    self.send_payload(200, projects.clients())
                elif route == '/api/pdf-covers':
                    self.send_payload(200, pdf_covers.list())
                elif route == '/api/documentation/catalog':
                    self.send_payload(200, {'documents':document_types})
                elif route == '/api/documentation/statements/revisions':
                    self.send_payload(200, {'items': statement_history.list()})
                elif re.fullmatch(r'/api/documentation/statements/revisions/[0-9a-f-]{36}', route):
                    from .project_file import project_download_header
                    filename, payload = statement_history.read(route.rsplit('/', 1)[1])
                    self.send_payload(200, payload, PDF, {'Content-Disposition':
                        project_download_header(filename).replace('attachment;', 'inline;', 1)})
                elif route == '/api/documentation':
                    self.send_payload(200, documentation.view(documentation_workspace(self.path)))
                elif re.fullmatch(r'/api/documentation/[a-z0-9-]{36}', route):
                    result = documentation.read(documentation_workspace(self.path), route.rsplit('/',1)[1])
                    from .project_file import project_download_header
                    disposition = project_download_header(result['item']['filename'])
                    if result['item']['media_type'] == PDF:
                        disposition = disposition.replace('attachment;', 'inline;', 1)
                    self.send_payload(200, result['payload'], result['item']['media_type'], {'Content-Disposition':disposition})
                elif route == '/api/certifications':
                    service, token = certificate_context(self.path)
                    self.send_payload(200, certificate_response(token, service.list_documents()))
                elif route == '/api/certifications/defaults':
                    self.send_payload(200, certifications.get_defaults(owner_id=(self.crm_actor or {}).get('id')))
                elif route == '/api/certifications/defaults/legacy':
                    self.send_payload(200, certifications.get_defaults())
                elif route == '/api/certifications/legacy':
                    self.send_payload(200, certifications.list_documents())
                elif re.fullmatch(r'/api/certifications/workspaces/[a-z0-9-]{1,64}', route):
                    self.send_payload(200, certification_projects.view(route.rsplit('/', 1)[1]))
                elif re.fullmatch(r'/api/certifications/[a-z0-9-]{1,64}/revisions/[1-9][0-9]{0,9}\.pdf', route):
                    certificate_id, revision = route.split('/')[3], int(route.rsplit('/', 1)[1][:-4])
                    service, _ = certificate_context(self.path)
                    payload = service.revision_pdf(certificate_id, revision)
                    # Immutable revisions already contain their original cover.
                    self.send_payload(200, payload, 'application/pdf',
                                      {'Content-Disposition': f'inline; filename="{document_filename("certification", "", revision)}"'})
                elif re.fullmatch(r'/api/certifications/[a-z0-9-]{1,64}', route):
                    service, token = certificate_context(self.path)
                    self.send_payload(200, certificate_response(token, service.get(route.rsplit('/', 1)[1])))
                elif route == '/api/libraries':
                    overview = libraries.overview()
                    if self.crm_user['account_type'] in ('technician', 'technician_plus', 'coordinator'):
                        overview = {**overview, 'libraries': [item for item in overview['libraries'] if item['id'] == 'technical']}
                    self.send_payload(200, overview)
                elif route == '/api/libraries/technical/new' or re.fullmatch(r'/api/libraries/technical/[a-z0-9][a-z0-9_-]{0,119}/edit', route):
                    self.send_payload(403, {'error': 'Technical Library records are read-only.'})
                elif route in {'/api/libraries/penetration', '/api/libraries/technical'}:
                    query = parse_qs(urlsplit(self.path).query, keep_blank_values=True)
                    if any(len(values) != 1 for values in query.values()):
                        raise ValidationError('Use one value per library search option.')
                    self.send_payload(200, libraries.listing(route.rsplit('/', 1)[1], **{key: values[0] for key, values in query.items()}))
                elif re.fullmatch(r'/api/libraries/penetration/[a-z0-9][a-z0-9_-]{0,119}/(image|thumbnail)', route):
                    key, variant = route.split('/')[-2:]
                    payload, content_type, filename = libraries.diagram_asset(
                        key, variant == 'thumbnail', allow_technical=self.embedded_image_request())
                    self.send_payload(200, payload, content_type,
                                      {'Content-Disposition': f'inline; filename="{filename}"'})
                elif re.fullmatch(r'/api/libraries/penetration/[a-z0-9][a-z0-9_-]{0,119}/edit', route):
                    self.send_payload(200, libraries.edit(route.split('/')[-2]))
                elif re.fullmatch(r'/api/libraries/penetration/[a-z0-9][a-z0-9_-]{0,119}/takeoff', route):
                    self.send_payload(200, libraries.takeoff_record(route.split('/')[-2]))
                elif re.fullmatch(r'/api/libraries/(penetration|technical)/[a-z0-9][a-z0-9_-]{0,119}', route):
                    _, _, _, kind, key = route.split('/')
                    detail = libraries.detail(kind, key)
                    if kind == 'penetration':
                        image_ids = [image['id'] for part in (detail, *detail.get('fields', []))
                                     for image in part.get('images', [])]
                        replicas = libraries.image_replicas(image_ids) if image_ids else {}
                        detail['image_replicas'] = {key: f'/api/libraries/replicas/{key}' for key in replicas}
                    self.send_payload(200, detail)
                elif re.fullmatch(r'/api/libraries/documents/[a-z0-9][a-z0-9_-]{0,119}\.pdf', route):
                    self.send_reference_asset(route.rsplit('/', 1)[1][:-4])
                elif re.fullmatch(r'/api/libraries/(images|penetration)/[a-z0-9][a-z0-9_-]{0,119}/(preview|thumbnail)', route):
                    if not self.embedded_image_request():
                        self.send_payload(403, {'error': 'View this illustration in the library.'})
                    else:
                        collection, image_id, rendition = route.split('/')[-3:]
                        if collection == 'penetration':
                            render = libraries.diagram_preview
                        else:
                            render = libraries.image_thumbnail if rendition == 'thumbnail' else libraries.technical_image_preview
                        self.send_payload(200, render(image_id), 'image/jpeg',
                                          {'Cross-Origin-Resource-Policy': 'same-origin'})
                elif re.fullmatch(r'/api/libraries/images/[a-z0-9][a-z0-9_-]{0,119}', route):
                    image_id = route.rsplit('/', 1)[1]
                    libraries.require_firestopping_image(image_id, embedded=self.embedded_image_request())
                    self.send_reference_asset(image_id, False)
                elif re.fullmatch(r'/api/libraries/replicas/[a-z0-9][a-z0-9_-]{0,119}', route):
                    image_id = route.rsplit('/', 1)[1]
                    libraries.require_firestopping_image(image_id, embedded=self.embedded_image_request())
                    payload, content_type, filename = libraries.replica_asset(image_id)
                    self.send_payload(200, payload, content_type,
                                      {'Content-Disposition': f'inline; filename="{filename}"'})
                elif route == '/api/penetration':
                    from .penetration_calculator import definition
                    self.send_payload(200, definition(store.shared_configuration()))
                elif route == '/api/calculators':
                    from .workbook_calculators import calculator_list
                    self.send_payload(200, calculator_list())
                elif re.fullmatch(r'/api/calculators/[a-z_]+', route):
                    from .workbook_calculators import calculator_definition
                    calculator_id = route.rsplit('/', 1)[1]
                    state = store.calculator_state(calculator_id)
                    self.send_payload(200, calculator_definition(calculator_id, state['inputs'], state['schedule_rows']))
                elif route == "/api/bootstrap":
                    from .penetration_calculator import pricing_usage_metadata
                    config, pricing_revision = store.shared_pricing_snapshot()
                    catalog = effective_catalog(config)
                    labels = pricing_labels(catalog)
                    self.send_payload(200, {"fields": fields(catalog, labels), "pricing_labels": labels, "baseline": active_configuration({})["catalog"], "configuration": config,
                                            "catalog": configuration_catalog(config), "workflows": WORKFLOWS,
                                            "pricing_usage": pricing_usage_metadata(), "pricing_revision": pricing_revision,
                                            "edition": edition, "features": capabilities, "max_project_file_bytes": MAX_PROJECT_FILE, "currency": current_currency()})
                elif route == "/api/configuration":
                    config, revision = store.shared_pricing_snapshot()
                    self.send_payload(200, config, headers={"X-Pricing-Revision": revision})
                elif route == "/api/projects":
                    query = parse_qs(urlsplit(self.path).query, keep_blank_values=True)
                    if set(query) - {'search', 'sort', 'offset', 'limit', 'refresh', 'compact'} or any(len(values) != 1 for values in query.values()):
                        raise ValidationError('Use one supported value per project search or page option.')
                    self.send_payload(200, projects.listing(**{key: values[0] for key, values in query.items()}))
                elif route == "/api/quotes":
                    self.send_payload(200, {"quotes": store.list_quotes()})
                elif route.startswith("/api/quotes/") and route.endswith("/report.pdf"):
                    self.send_report(store.quote(route[len("/api/quotes/"):-len("/report.pdf")]), "Saved quote")
                elif route.startswith("/api/quotes/"):
                    self.send_quote(200, store.quote(route.removeprefix("/api/quotes/")))
                elif route in {'/cyberpunk.css', '/register-plans.js', '/passive-register-library.js', '/passive-fire-register.js', '/passive-fire-register.css',
                               '/calculator-inspections.js', '/calculator-inspections.css', '/commercial-invoices.js', '/statements.js',
                               '/list-pagination.js', '/settings-layout.css', '/contacts.js', '/follow-up-actions.js', '/crm-activity.js', '/contacts.css', '/personal-signature.js', '/personal-details.js', '/document-workflow-board.js', '/swms.js', '/swms.css', '/scheduler.js', '/scheduler-reports.js', '/scheduler.css', '/work-order-costs.js', '/commercial-panels.js', '/commercial-documents.js', '/commercial-documents.css', '/commercial-pricing-picker.js', '/commercial-pricing-picker.css', '/certification.js', '/certification.css', '/cover-sheets.js', '/documentation.js', '/documentation.css', '/notifications.js', '/notifications.css'}:
                    kind = 'text/javascript; charset=utf-8' if route.endswith('.js') else 'text/css; charset=utf-8'
                    self.send_payload(200, (ROOT / 'static' / route[1:]).read_bytes(), kind)
                elif route in {'/sounds/zoom.mp3', '/sounds/electric.mp3', '/sounds/classifire.mp3', '/sounds/glitch.mp3', '/sounds/can.mp3', '/sounds/swipe.mp3', '/sounds/card.mp3', '/sounds/page.mp3', '/sounds/shutter.mp3', '/sounds/radiobleep.mp3', '/project-popup.css', '/project-pane.js', '/project-details.js', '/games/play.js', '/games/play.css', '/games/fireline-art.js', '/games/fireline.js', '/penetration-references.js', '/sounds/type.mp3', '/sounds/gameover.mp3', '/sounds/money.mp3', '/sounds/flame-whoosh.wav', '/takeoff-visual-search-icon.png', '/takeoff-ocr-icon.png', '/header-steel-intumescent.png', '/sounds/checkpoint.ogg', '/sounds/loading.mp3', '/sounds/new-explosion.mp3', '/sounds/hover.mp3', '/sounds/select.mp3', '/sounds/select-2.mp3', '/sounds/mixkit-vintage-dot-printing-1371.wav', '/takeoff-visual-search.js', '/takeoff-visual-search.css', '/takeoff-ocr-layer.js', '/takeoff-ocr-layer.css', '/header-menu-sounds.js', '/audio-settings.js', '/sounds/mgs1-menu-move.mp3', '/sounds/mgs-confirm2.mp3', '/brand-boot.js', '/brand-boot.css', '/classifire-app.ico', '/register-references.js', '/travel.js', '/travel.css', '/maps-setup.html', '/pdf-cursors.css', '/cursors/pointer.png', '/cursors/precision.png', '/cursors/move.png', '/cursors/text.png', '/cursors/handwriting.png', '/cursors/link.png', '/cursors/resize-nwse.png', '/cursors/resize-nesw.png', '/cursors/resize-horizontal.png', '/cursors/resize-vertical.png', '/cursors/unavailable.png', '/cursors/busy.png', "/", "/index.html", "/company-settings.js", "/classifire-logo.png", "/main-layout.js", "/downloads.css", "/activity.js", "/calculation-queue.js", "/searchable-choice.js", "/pricing-groups.js", "/pricing-groups.css", "/penetration-presentation.js", "/icons/navigation-takeoffs.svg", "/icons/navigation-takeoffs.jpg", "/icons/navigation-help.jpg", "/theme.js", "/language.js", "/language-catalog.js", "/language.css", "/theme.css", "/laser.css", "/laser-steel.svg", "/home-steel-frame.png", "/header-layout.css", "/workspace-art.css", "/pointer-effects.css", "/pointer-effects.js", "/laser-reticle.svg", "/takeoff-header-steel.png", "/takeoff-header-ductwork.png", "/takeoff-header-physical.png", "/takeoff-header-service-plans.png", "/header-steel-spray.png", "/header-steel-board.png", "/header-ductwork.png", "/header-firestopping.png", "/header-estimate.png", "/header-projects.png", "/projects-evidence-banner.png", "/header-firestopping-library.png", "/header-technical-library.png", "/app.js", "/downloads.js", "/styles.css", "/calculators.js", "/calculators.css", "/penetration-breakdown.js", "/penetration.js", "/penetration.css", "/libraries.js", "/library-detail-text.js", "/libraries.css", "/library-editor.js", "/library-editor.css", "/icons/navigation-home.png", "/icons/document.png", "/icons/schedule-add.png", "/icons/scheduler-location.png", "/icons/navigation-help.png", "/icons/navigation-takeoffs.png", "/icons/takeoff-visibility.jpg", "/icons/takeoff-colour-wheel.png", "/icons/takeoff-legend.png", "/ceasefire-logo.png", "/ceasefire-app.ico", "/fonts/Montserrat-Variable.ttf", "/fonts/Vera.ttf", "/fonts/VeraBd.ttf", "/fonts/Montserrat-Regular.ttf", "/fonts/Montserrat-Bold.ttf", "/fonts/Montserrat-Italic.ttf", "/fonts/Montserrat-BoldItalic.ttf", "/fonts/Montserrat-Italic-Variable.ttf", "/takeoffs.js", "/takeoffs.css", "/takeoff-geometry.js", "/takeoff-physical.js", "/takeoff-annotations.js", "/takeoff-signatures.js", "/takeoff-graphics.js", "/takeoff-graphics-ui.js", "/takeoff-pane-resize.js", "/takeoff-initial-pages.js", "/takeoff-pdf-tools.js", "/takeoff-pdf-tools.css", "/icons/default-memory.svg", "/icons/takeoff-set-default.png", "/icons/signature.svg", "/icons/trash.svg", "/icons/clear.svg", "/icons/cyberpunk-controls.svg", "/icons/sketch.svg", "/help-glossary.js", "/help-glossary.css", "/takeoff-search.js", "/takeoff-shortcuts.js", "/icons/takeoff-callout.png", "/takeoff-pdf-worker.mjs", "/takeoff-library-links.js", "/icons/takeoff-visibility.png", "/icons/takeoff-bullet-list.png", "/icons/takeoff-numbered-list.png", "/icons/takeoff-add-service.png", "/icons/takeoff-add-barrier.png", "/icons/takeoff-transfer.png", "/icons/takeoff-measure.png", "/header-tagline-media.js", "/header-tagline-character.gif", "/header-tagline-character-still.png"}:
                    name = "index.html" if route == "/" else route[1:]
                    path = ROOT / "static" / name
                    kind = {".ogg": "audio/ogg", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".gif": "image/gif", ".avif": "image/avif", ".ico": "image/x-icon", ".ttf": "font/ttf"}[path.suffix]
                    payload = path.read_bytes()
                    if name == 'index.html':
                        payload = render_index(payload, edition).replace(b'data-currency="AUD"', f'data-currency="{current_currency()}"'.encode())
                    self.send_payload(200, payload, kind)
                else:
                    self.send_payload(404, {"error": "Not found."})
            elif self.command in {"POST", "PUT"}:
                body = self.read_json()
                calculator_route = re.fullmatch(r'/api/calculators/([a-z_]+)/(calculate|worksheet|report\.pdf|summary\.pdf|register\.xlsx|state|template|import)', route)
                if route == '/api/download-progress' and self.command == 'POST':
                    if body:
                        raise ValidationError('Document progress does not accept extra options.')
                    self.send_payload(200, download_progress.begin())
                elif route in ('/api/documentation/statements/query', '/api/documentation/statements.pdf') and self.command == 'POST':
                    from .statements import statement_request
                    statement_request(self, body, projects, contacts_http.store, store, scheduler_http.store,
                                      statement_history, export=route.endswith('.pdf'))
                elif re.fullmatch(r'/api/documentation/[a-z0-9-]{36}', route) and self.command == 'POST':
                    if not isinstance(body, dict) or set(body) != {'download'}:
                        raise ValidationError('Include the current saved project destination only.')
                    destination = self.capture_download(body['download'])
                    result = documentation.read(documentation_workspace(self.path), route.rsplit('/', 1)[1])
                    self.send_download(result['payload'], result['item']['media_type'], result['item']['filename'], destination, frozen_pdf=True)
                elif re.fullmatch(r'/api/certifications/[a-z0-9-]{1,64}/revisions/[1-9][0-9]{0,9}\.pdf', route) and self.command == 'POST':
                    if not isinstance(body, dict) or set(body) != {'download'}:
                        raise ValidationError('Include the current saved project destination only.')
                    destination = self.capture_download(body['download'])
                    certificate_id, revision = route.split('/')[3], int(route.rsplit('/', 1)[1][:-4])
                    service, _ = certificate_context(self.path)
                    self.send_download(service.revision_pdf(certificate_id, revision), 'application/pdf',
                                       document_filename('certification', '', revision), destination, frozen_pdf=True)
                elif route in INSPECTION_REGISTER_XLSX_ROUTES and self.command == 'POST':
                    from .inspection_register_xlsx import render_calculator_register_xlsx, render_passive_register_xlsx
                    from .project_file import project_details
                    if set(body) - {'register', 'project_details', 'download'}:
                        raise ValidationError('Include the register and project details only.')
                    destination = self.capture_download(body['download']) if 'download' in body else None
                    kind, title, _ = INSPECTION_REGISTER_XLSX_ROUTES[route]
                    register = body.get('register')
                    details = project_details(body.get('project_details'))
                    payload = (render_passive_register_xlsx(register, details, library=libraries) if kind == 'passive'
                               else render_calculator_register_xlsx(register, details, kind))
                    self.send_download(payload, XLSX, title.replace(' ', '-') + '.xlsx', destination)
                elif route == '/api/project/passive-fire-registers.pdf' and self.command == 'POST':
                    from .inspection_register_report import render_inspection_register
                    from .project_file import project_details
                    if set(body) - {'register', 'project_details', 'download', 'plan_sessions'}:
                        raise ValidationError('Include the register and project details only.')
                    destination = self.capture_download(body['download']) if 'download' in body else None
                    payload = render_inspection_register(body.get('register'), project_details(body.get('project_details')),
                                                         library=libraries, company=self.pdf_company_details('passive_fire_registers'),
                                                         plan_sessions=body.get('plan_sessions'), takeoffs=takeoffs)
                    self.send_download(payload, PDF, 'CLASSIFIRE-Passive-Fire-Register.pdf', destination,
                                       pdf_kind='passive_fire_registers')
                elif route == '/api/project/passive-fire-register.pdf' and self.command == 'POST':
                    from .passive_fire_register import render_register_pdf
                    from .project_file import project_details
                    if set(body) - {'register', 'project_details', 'download', 'plan_sessions'}:
                        raise ValidationError('Include the register and project details only.')
                    destination = self.capture_download(body['download']) if 'download' in body else None
                    from .register_plans import append_plan_pages
                    payload = render_register_pdf(body.get('register'), project_details(body.get('project_details')), library=libraries,
                                                  company=self.pdf_company_details('passive_fire_register'),
                                                  plan_append=lambda pdf, rows: append_plan_pages(pdf, rows, body.get('plan_sessions'), takeoffs))
                    self.send_download(payload, PDF, 'CLASSIFIRE-Passive-Fire-Inspections.pdf', destination,
                                       pdf_kind='passive_fire_register')
                elif route == '/api/project/inspection-calculator-rows' and self.command == 'POST':
                    from .calculator_inspections import inspection_calculator_rows
                    if set(body) - {'calculator_id', 'inputs', 'schedule_rows'} or not isinstance(body.get('inputs'), dict):
                        raise ValidationError('Include the selected calculator and its current schedule inputs.')
                    self.send_payload(200, inspection_calculator_rows(body.get('calculator_id'), body['inputs'],
                                                                     body.get('schedule_rows')))
                elif self.command == 'POST' and (route in CALCULATOR_INSPECTION_ROUTES or route in CALCULATOR_REGISTER_ROUTES):
                    from .calculator_inspection_report import render_calculator_inspections, render_calculator_register
                    from .project_file import project_details
                    if set(body) - {'register', 'project_details', 'download', 'plan_sessions'}:
                        raise ValidationError('Include the inspection register and project details only.')
                    destination = self.capture_download(body['download']) if 'download' in body else None
                    if route in CALCULATOR_REGISTER_ROUTES:
                        kind = CALCULATOR_REGISTER_ROUTES[route]
                        title, pdf_kind = CALCULATOR_REGISTERS[kind]
                        render = render_calculator_register
                    else:
                        kind = CALCULATOR_INSPECTION_ROUTES[route]
                        title, pdf_kind = CALCULATOR_INSPECTIONS[kind]
                        render = render_calculator_inspections
                    payload = render(body.get('register'), project_details(body.get('project_details')), kind,
                                     company=self.pdf_company_details(pdf_kind),
                                     plan_sessions=body.get('plan_sessions'), takeoffs=takeoffs)
                    self.send_download(payload, PDF, 'CLASSIFIRE-' + title.replace(' ', '-') + '.pdf', destination,
                                       pdf_kind=pdf_kind)
                elif route in {'/api/project/full-schedule.pdf', '/api/project/full-product-summary.pdf'} and self.command == 'POST':
                    from .project_file import CALCULATOR_IDS, project_details
                    from .project_reports import build_project_report
                    body = reference_download_body(body, 'penetration')
                    if set(body) - {'calculators', 'penetration', 'configuration', 'project_details', 'download'}:
                        raise ValidationError('Include the project schedule snapshots only.')
                    destination = self.capture_download(body['download']) if 'download' in body else None
                    materials = route.endswith('full-product-summary.pdf')
                    report = build_project_report(body.get('calculators', {}), body.get('penetration'),
                        validate_configuration(body['configuration'] if 'configuration' in body else store.shared_configuration()), project_details(body.get('project_details')),
                        materials=materials, library=libraries, company=self.pdf_company_details('full_product_summary' if materials else 'full_schedule'),
                        saved_calculators={key: store.calculator_state(key)['inputs'] for key in CALCULATOR_IDS},
                        report_origin=f'http://127.0.0.1:{self.server.server_port}')
                    self.send_download(report, 'application/pdf', 'CEASEFIRE-Full-Product-Summary.pdf' if materials else 'CEASEFIRE-Full-Schedule.pdf', destination,
                                       pdf_kind='full_product_summary' if materials else 'full_schedule')
                elif route == '/api/addresses/search' and self.command == 'POST':
                    query, source = search_input(body)
                    if source == 'online':
                        self.send_payload(200, address_search.online(query, current_currency()))
                    elif source == 'national':
                        self.send_payload(200, address_search.national(query, current_currency()))
                    else:
                        country = COUNTRY_BY_CURRENCY.get(current_currency())
                        addresses = []
                        pending = False
                        if len(query) >= 2 and self.crm_user['role'] != 'none':
                            addresses = contacts_http.store.address_suggestions(query, country)
                            project_addresses, pending = projects.saved_addresses()
                            addresses.extend(project_addresses)
                            if self.crm_user['role'] == 'admin' or not self.crm_user['account_type']:
                                addresses.extend(store.company_addresses())
                        result = {'addresses': matching_addresses(query, addresses, country)}
                        if pending:
                            result['scan_pending'] = True
                        self.send_payload(200, result)
                elif route == '/api/travel/estimate' and self.command == 'POST':
                    if not isinstance(body, dict) or set(body) != {'origin', 'site_address'}:
                        raise ValidationError('Include the current location and project Site Address only.')
                    destination = validate_quote_details(body)['site_address']
                    self.send_payload(200, site_routes.lookup(body['origin'], destination))
                elif route == '/api/travel/route':
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    try:
                        self.send_payload(200, travel.route(body))
                    except TravelError as error:
                        self.send_payload(error.status, {'error': str(error)})
                elif route == '/api/company-settings':
                    self.send_payload(200, store.save_company_settings(body))
                elif route == '/api/invoice-bank-settings':
                    self.send_payload(200, store.save_invoice_bank_settings(body))
                elif route == '/api/currency-settings':
                    self.send_payload(200, store.save_currency_settings(body))
                elif route == '/api/project-details':
                    self.send_payload(200, project_details_settings.save_settings(body))
                elif route == '/api/document-numbering':
                    self.send_payload(200, document_numbers.save_settings(body))
                elif route == '/api/numbering-settings':
                    self.send_payload(200, document_numbers.save_combined_settings(project_details_settings, body))
                elif route == '/api/document-numbering/migrate-orders':
                    if body or self.headers.get('Sec-Fetch-Site') == 'cross-site':
                        raise ValidationError('Update order numbers from CLASSIFIRE Settings.')
                    from .document_numbers import migrate_saved_orders
                    self.send_payload(200, migrate_saved_orders(projects))
                elif re.fullmatch(r'/api/pdf-covers/[a-z_]+', route):
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    if set(body) != {'cover_pdf', 'cover_pdf_name', 'expected_version'}:
                        raise ValidationError('Include the PDF cover, filename and current version only.')
                    self.send_payload(200, pdf_covers.metadata(pdf_covers.save(route.rsplit('/', 1)[1], body['cover_pdf'], body['cover_pdf_name'], body['expected_version'])))
                elif route == '/api/certifications':
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    if set(body) - {'fields', 'request_id', 'options'}:
                        raise ValidationError('Unknown certification fields.')
                    options = {'options': body['options']} if 'options' in body else {}
                    service, token = certificate_context(self.path)
                    self.send_payload(201, certificate_response(token, service.create(body.get('fields', {}), body.get('request_id'), **options)))
                elif route == '/api/certifications/workspaces':
                    if self.command != 'POST' or body:
                        raise ValidationError('Create a fresh certificate workspace without other fields.')
                    self.send_payload(201, certification_projects.new())
                elif re.fullmatch(r'/api/certifications/workspaces/[a-z0-9-]{1,64}/discard', route):
                    if self.command != 'POST' or body:
                        raise ValidationError('Discard the prepared certificate workspace without other fields.')
                    self.send_payload(200, certification_projects.discard(route.split('/')[-2]))
                elif re.fullmatch(r'/api/certifications/workspaces/[a-z0-9-]{1,64}/import', route):
                    if self.command != 'POST' or set(body) != {'document_id'}:
                        raise ValidationError('Choose one older certificate explicitly to add to this project.')
                    self.send_payload(200, certification_projects.import_legacy(route.split('/')[-2], body['document_id']))
                elif route == '/api/certifications/defaults':
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    if set(body) not in ({'fields', 'expected_version'}, {'fields', 'expected_version', 'signature_image', 'signature_name'}):
                        raise ValidationError('Include the signer details and current defaults version.')
                    signature = {key: body[key] for key in ('signature_image', 'signature_name') if key in body}
                    self.send_payload(200, certifications.save_defaults(body['fields'], body['expected_version'],
                                                                       owner_id=(self.crm_actor or {}).get('id'), **signature))
                elif re.fullmatch(r'/api/certifications/[a-z0-9-]{1,64}/revisions', route):
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    if not {'fields', 'expected_version', 'request_id'} <= set(body) <= {'fields', 'expected_version', 'request_id', 'options'}:
                        raise ValidationError('Include the certificate details, current version and generation request.')
                    options = {'options': body['options']} if 'options' in body else {}
                    service, token = certificate_context(self.path)
                    result = service.generate(route.split('/')[3], body['fields'], body['expected_version'],
                                                     body['request_id'], self.company_details(), **options)
                    self.send_payload(201, certificate_response(token, result))
                elif re.fullmatch(r'/api/certifications/[a-z0-9-]{1,64}', route):
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    if not {'fields', 'expected_version'} <= set(body) <= {'fields', 'expected_version', 'options'}:
                        raise ValidationError('Include the certificate details and current version.')
                    options = {'options': body['options']} if 'options' in body else {}
                    service, token = certificate_context(self.path)
                    self.send_payload(200, certificate_response(token, service.save(route.rsplit('/', 1)[1], body['fields'], body['expected_version'], **options)))
                elif route == '/api/libraries/inspection-labels' and self.command == 'POST':
                    if set(body) != {'ids'}:
                        raise ValidationError('Include only the Technical Library item IDs.')
                    self.send_payload(200, libraries.inspection_labels(body['ids']))
                elif route == '/api/libraries/penetration':
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    self.send_payload(200, libraries.create(body))
                elif route == '/api/libraries/technical' or re.fullmatch(r'/api/libraries/technical/[a-z0-9][a-z0-9_-]{0,119}/(save|delete)', route):
                    self.send_payload(403, {'error': 'Technical Library records are read-only.'})
                elif re.fullmatch(r'/api/libraries/technical/[a-z0-9][a-z0-9_-]{0,119}/links', route):
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    self.send_payload(200, libraries.technical_link(route.split('/')[-2], body))
                elif re.fullmatch(r'/api/libraries/penetration/[a-z0-9][a-z0-9_-]{0,119}/links/remove', route):
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    self.send_payload(200, libraries.remove_link(route.split('/')[-3], body))
                elif re.fullmatch(r'/api/libraries/penetration/[a-z0-9][a-z0-9_-]{0,119}/links', route):
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    self.send_payload(200, libraries.add_link(route.split('/')[-2], body))
                elif re.fullmatch(r'/api/libraries/penetration/[a-z0-9][a-z0-9_-]{0,119}/project-draft', route):
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    self.send_payload(200, libraries.project_draft(route.split('/')[-2], body))
                elif route == '/api/project/library-drafts/prepare':
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    if not isinstance(body, dict) or set(body) != {'library_drafts'}:
                        raise ValidationError('Include only the project library drafts to prepare.')
                    from .project_library_drafts import prepare_library_drafts
                    self.send_payload(200, prepare_library_drafts(body['library_drafts']))
                elif re.fullmatch(r'/api/libraries/penetration/[a-z0-9][a-z0-9_-]{0,119}/(calculate|refresh-pricing|save|delete)', route):
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    self.send_payload(200, libraries.action(route.split('/')[-2], route.split('/')[-1], body))
                elif route in {'/api/technical/item.pdf', '/api/technical/item.xlsx'}:
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    if urlsplit(self.path).query:
                        raise ValidationError('Technical item downloads do not accept query parameters.')
                    from .technical_item_exports import prepare_technical_item, render_technical_item_pdf, build_technical_item_xlsx
                    snapshot = prepare_technical_item(body, library=libraries)
                    destination = self.capture_reference_workbook(body['download']) if 'download' in body else None
                    if route.endswith('.pdf'):
                        self.send_download(render_technical_item_pdf(snapshot, company=self.pdf_company_details('technical_library_item')), 'application/pdf', 'CEASEFIRE-Technical-Item.pdf', destination, pdf_kind='technical_library_item')
                    else:
                        self.send_download(build_technical_item_xlsx(snapshot), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'CEASEFIRE-Technical-Item.xlsx', destination)
                elif route in {'/api/penetration/item.pdf', '/api/penetration/item.xlsx'}:
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    from .penetration_item_exports import prepare_item_snapshot, render_item_pdf, build_item_xlsx
                    body = reference_download_body(body, 'item')
                    snapshot = prepare_item_snapshot(body, library=libraries, default_configuration=store.shared_configuration(), require_diagram=route.endswith('.pdf'))
                    destination = self.capture_reference_workbook(body['download']) if 'download' in body else None
                    if route.endswith('.pdf'):
                        self.send_download(render_item_pdf(snapshot, company=self.pdf_company_details('firestopping_library_item')), 'application/pdf', 'CEASEFIRE-Firestopping-Item.pdf', destination, pdf_kind='firestopping_library_item')
                    else:
                        self.send_download(build_item_xlsx(snapshot), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'CEASEFIRE-Firestopping-Item.xlsx', destination)
                elif route == '/api/penetration/references' and self.command == 'POST':
                    from .penetration_references import resolve_schedule_references
                    if not isinstance(body, dict) or set(body) - {'draft', 'takeoff_session_id'} or 'draft' not in body:
                        raise ValidationError('Include the Firestopping draft and optional Takeoffs session only.')
                    session_id = body.get('takeoff_session_id')
                    if session_id is not None:
                        if takeoffs is None or not isinstance(session_id, str):
                            raise ValidationError('Open the current Takeoffs session before reading its references.')
                        result = takeoffs.firestopping_references(session_id, body['draft'])
                    else:
                        result = resolve_schedule_references(body['draft'], libraries)
                    self.send_payload(200, result)
                elif route in {'/api/penetration/definition', '/api/penetration/validate-item', '/api/penetration/calculate', '/api/penetration/report.pdf', '/api/penetration/register.xlsx'}:
                    if self.command != 'POST':
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    from .penetration_calculator import calculate as calculate_penetration, definition
                    action = route.rsplit('/', 1)[1]
                    if action in {'report.pdf', 'register.xlsx'}:
                        body = reference_download_body(body, 'draft')
                    allowed = {'configuration'} if action == 'definition' else {'draft', 'configuration'}
                    if action in {'report.pdf', 'register.xlsx'}:
                        allowed |= {'project_details', 'download'}
                    if set(body) - allowed or (action != 'definition' and 'draft' not in body):
                        raise ValidationError('Include the Firestopping Estimator draft and pricing configuration only.')
                    config = validate_configuration(body['configuration'] if 'configuration' in body else store.shared_configuration())
                    if action == 'definition':
                        # Project preparation needs workbook defaults. The Firestopping
                        # composer loads published classification choices when opened.
                        self.send_payload(200, definition(config))
                    elif action == 'validate-item':
                        from .penetration_entry import validate_item_for_add
                        validate_item_for_add(body['draft'])
                        self.send_payload(200, {'valid': True})
                    elif action == 'calculate':
                        result = calculate_penetration(body['draft'], config, library_choices=libraries.calculator_classifications)
                        self.send_payload(200, result)
                    else:
                        from .penetration_report import render_penetration_pdf, build_penetration_register
                        from .project_file import project_details
                        destination = self.capture_download(body['download']) if 'download' in body else None
                        details = project_details(body.get('project_details'))
                        result = calculate_penetration(body['draft'], config, library_choices=libraries.calculator_classifications)
                        if action == 'report.pdf':
                            report = render_penetration_pdf(result, result['definition'], details, library=libraries, company=self.pdf_company_details('firestopping_schedule'), report_origin=f'http://127.0.0.1:{self.server.server_port}')
                            self.send_download(report, 'application/pdf', 'CEASEFIRE-Firestopping-Estimate.pdf', destination, pdf_kind='firestopping_schedule')
                        else:
                            report = build_penetration_register(result, result['definition'], details, library=libraries)
                            self.send_download(report, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'CEASEFIRE-Firestopping-Schedule.xlsx', destination)
                elif route == '/api/project/export' and self.command == 'POST':
                    from .project_file import export_project, project_filename, project_download_header
                    require_project_edition(body, edition)
                    estimates = body.get('estimates', [])
                    workspaces = [item.get('workspace') for item in estimates if isinstance(item, dict)] if isinstance(estimates, list) else []
                    if ('takeoffs' in body or 'certifications' in body or 'documentation' in body
                            or any(isinstance(workspace, dict) and 'takeoffs' in workspace for workspace in workspaces)):
                        raise ValidationError('Use Save As to save the project together with its evidence and certificate companion folders.')
                    if 'project_follow_up' in body:
                        from .follow_up import save_project_follow_up
                        body = {**body, 'project_follow_up':save_project_follow_up({}, body['project_follow_up'], new_file=True)}
                    project = export_project(store, body, edition=edition)
                    filename = project_filename(json.loads(project)['estimate']['title'])
                    self.send_payload(200, project, 'application/octet-stream',
                                      {'Content-Disposition': project_download_header(filename)})
                elif route == '/api/project/save-as' and self.command == 'POST':
                    self.send_payload(200, project_response(projects.save_as(body)))
                elif route == '/api/project/estimate/prepare' and self.command == 'POST':
                    self.send_payload(200, projects.prepare_estimate(body))
                elif route == '/api/project/save' and self.command == 'POST':
                    self.send_payload(200, project_response(projects.save(body)))
                elif route == '/api/project/attachment' and self.command == 'POST':
                    self.send_payload(200, projects.save_attachment(body))
                elif route == '/api/project/open' and self.command == 'POST':
                    if body:
                        raise ValidationError('Load Project does not accept a file path or other fields.')
                    self.send_payload(200, project_response(projects.open_file()))
                elif route == '/api/projects/link-folder' and self.command == 'POST':
                    if body:
                        raise ValidationError('Link folder does not accept a folder path or other fields.')
                    self.send_payload(200, projects.link_folder())
                elif route == '/api/projects/load' and self.command == 'POST':
                    if set(body) == {'converted_lead'}:
                        receipt = contacts_http.store.conversion_receipt(body['converted_lead'])
                        self.send_payload(200, project_response(projects.load_converted_lead(receipt)))
                    elif set(body) == {'linked_project'}:
                        self.send_payload(200, project_response(projects.load_linked(body['linked_project'])))
                    elif set(body) == {'id'}:
                        self.send_payload(200, project_response(projects.load(body['id'])))
                    else:
                        raise ValidationError('Choose a project file from the linked folder.')
                elif route == '/api/projects/details' and self.command == 'POST':
                    receipt = contacts_http.store.conversion_receipt(body['converted_lead']) if 'converted_lead' in body else None
                    self.send_payload(200, project_response(projects.read_details(body, conversion=receipt)))
                elif route == '/api/projects/details/save' and self.command == 'POST':
                    receipt = contacts_http.store.conversion_receipt(body['converted_lead']) if 'converted_lead' in body else None
                    self.send_payload(200, project_response(projects.save_details(body, accounts=contacts_http.store, conversion=receipt)))
                elif route == '/api/projects/follow-up' and self.command == 'POST':
                    self.send_payload(200, project_response(projects.save_follow_up(body, self.crm_actor)))
                elif route == '/api/projects/status' and self.command == 'POST':
                    self.send_payload(200, projects.update_status(body))
                elif route == '/api/projects/delete' and self.command == 'POST':
                    self.send_payload(200, projects.delete_project(body))
                elif route == '/api/projects/files' and self.command == 'POST':
                    self.send_payload(200, projects.browse_files(body))
                elif route == '/api/projects/open-file' and self.command == 'POST':
                    self.send_payload(200, projects.open_project_file(body))
                elif route == '/api/configuration/preview' and self.command == 'POST':
                    if set(body) != {'configuration'}:
                        raise ValidationError('Include the draft pricing configuration only.')
                    config = validate_configuration(body['configuration'])
                    self.send_payload(200, {'configuration': config, 'fields': fields(effective_catalog(config))})
                elif route == '/api/project/import' and self.command == 'POST':
                    from .project_file import import_project
                    if set(body) != {'filename', 'content_base64'}:
                        raise ValidationError('Include the project filename and file content only.')
                    project = import_project(store, body['filename'], body['content_base64'], edition=edition)
                    self.send_payload(200, project_response(projects.restore_import(project)))
                elif route.startswith('/api/quotes/') and route.endswith('/report.pdf') and self.command == 'POST':
                    if set(body) - {'download'}:
                        raise ValidationError('Saved quote report requests accept download options only.')
                    destination = self.capture_download(body['download']) if 'download' in body else None
                    self.send_report(store.quote(route[len('/api/quotes/'):-len('/report.pdf')]), 'Saved quote', destination)
                elif calculator_route:
                    from .schedule_rows import blank_schedule_defaults
                    from .workbook_calculators import calculate_page, calculate_worksheet, normalize_calculator_inputs, validate_calculator_edits
                    calculator_id, action = calculator_route.groups()
                    expected_method = 'PUT' if action == 'state' else 'POST'
                    if self.command != expected_method:
                        self.send_payload(405, {'error': 'Method not allowed.'})
                        return
                    allowed = {'calculate': {'inputs', 'sheet', 'start_row', 'row_count'}, 'state': {'inputs', 'schedule_rows'},
                               'worksheet': {'inputs', 'sheet', 'include_advanced', 'schedule_view'}, 'report.pdf': {'inputs', 'project_details', 'download'}, 'summary.pdf': {'inputs', 'project_details', 'download'}, 'register.xlsx': {'inputs', 'download'},
                               'template': {'download'}, 'import': {'filename', 'content_base64', 'inputs'}}[action]
                    if set(body) - allowed:
                        raise ValidationError('Unknown calculator request fields.')
                    destination = self.capture_download(body['download']) if 'download' in body else None
                    if action in {'calculate', 'worksheet', 'report.pdf', 'summary.pdf', 'register.xlsx', 'import'}:
                        saved_inputs = store.calculator_state(calculator_id)['inputs']
                        inputs = validate_calculator_edits(calculator_id, blank_schedule_defaults(
                            calculator_id, body.get('inputs', saved_inputs)), saved_inputs)
                    if action == 'calculate':
                        self.send_payload(200, calculate_page(calculator_id, inputs, body.get('sheet'), body.get('start_row', 1), body.get('row_count', 25)))
                    elif action == 'worksheet':
                        self.send_payload(200, calculate_worksheet(calculator_id, inputs, body.get('sheet'), body.get('include_advanced', False), body.get('schedule_view')))
                    elif action in {'report.pdf', 'summary.pdf'}:
                        from .calculator_report import build_calculator_report, build_calculator_summary_report
                        from .project_file import project_details
                        builder = build_calculator_report if action == 'report.pdf' else build_calculator_summary_report
                        report = builder(calculator_id, inputs, project_details=project_details(body.get('project_details')),
                                         company=self.pdf_company_details(calculator_id + ('_schedule' if action == 'report.pdf' else '_product_summary')))
                        filename = 'APPENDIX A.pdf' if action == 'report.pdf' else f'ceasefire-{calculator_id}-materials-summary.pdf'
                        self.send_download(report, 'application/pdf', filename, destination,
                                           pdf_kind=calculator_id + ('_schedule' if action == 'report.pdf' else '_product_summary'))
                    elif action == 'register.xlsx':
                        from .calculator_register import build_calculator_register
                        workbook = build_calculator_register(calculator_id, inputs)
                        self.send_download(workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'APPENDIX A.xlsx', destination)
                    elif action == 'state':
                        if 'inputs' not in body:
                            raise ValidationError('Include the calculator inputs to save.')
                        self.send_payload(200, store.save_calculator_state(calculator_id, body['inputs'], body.get('schedule_rows')))
                    elif action == 'template':
                        from .schedule_workbook import export_schedule_template
                        workbook = export_schedule_template(calculator_id)
                        self.send_download(workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', f'ceasefire-{calculator_id}-schedule.xlsx', destination)
                    elif action == 'import':
                        from .schedule_workbook import import_schedule_workbook
                        filename, content = body.get('filename'), body.get('content_base64')
                        if not isinstance(filename, str) or not filename.lower().endswith('.xlsx') or len(filename) > 255:
                            raise ValidationError('Choose an Excel .xlsx schedule using the exported template.')
                        if not isinstance(content, str) or len(content) > ((MAX_PRICING_FILE + 2) // 3) * 4:
                            raise ValidationError('The schedule file must be at most 5 MB.')
                        try:
                            payload = base64.b64decode(content, validate=True)
                        except (ValueError, binascii.Error) as error:
                            raise ValidationError('The Excel schedule upload is invalid.') from error
                        if not payload or len(payload) > MAX_PRICING_FILE:
                            raise ValidationError('Choose a nonempty schedule file of at most 5 MB.')
                        proposed = import_schedule_workbook(calculator_id, payload, filename, inputs)
                        proposed['inputs'] = normalize_calculator_inputs(calculator_id, proposed['inputs'])
                        self.send_payload(200, proposed)
                elif route == "/api/pricing/export" and self.command == "POST":
                    from .pricing_workbook import export_pricing_workbook
                    if set(body) - {"configuration", "download"}:
                        raise ValidationError("Unknown pricing export fields.")
                    destination = self.capture_reference_workbook(body['download']) if 'download' in body else None
                    workbook = export_pricing_workbook(active_configuration(body['configuration']) if 'configuration' in body else store.shared_configuration())
                    self.send_download(workbook, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", 'ceasefire-pricing.xlsx', destination)
                elif route == "/api/pricing/import" and self.command == "POST":
                    from .pricing_workbook import import_pricing_workbook
                    if set(body) - {"filename", "content_base64", "configuration", "scope"}:
                        raise ValidationError("Unknown pricing import fields.")
                    scope = body.get("scope", "library")
                    if scope not in ("project", "library"):
                        raise ValidationError("Choose the project or main Pricing Library.")
                    filename, content = body.get("filename"), body.get("content_base64")
                    if not isinstance(filename, str) or not filename.lower().endswith(".xlsx") or len(filename) > 255:
                        raise ValidationError("Choose an Excel .xlsx pricing workbook.")
                    if not isinstance(content, str) or len(content) > ((MAX_PRICING_FILE + 2) // 3) * 4:
                        raise ValidationError("The Excel file must be at most 5 MB.")
                    try:
                        payload = base64.b64decode(content, validate=True)
                    except (ValueError, binascii.Error) as exc:
                        raise ValidationError("The Excel file upload is invalid.") from exc
                    if not payload or len(payload) > MAX_PRICING_FILE:
                        raise ValidationError("Choose a nonempty Excel file of at most 5 MB.")
                    previous = body['configuration'] if 'configuration' in body else store.shared_configuration()
                    proposed = import_pricing_workbook(payload, filename, previous, active_library=True)
                    config = proposed["configuration"]
                    if scope == "project":
                        from .catalog import retain_project_import_labels
                        retain_project_import_labels(config, previous, store.shared_configuration())
                    self.send_payload(200, {**proposed, "catalog": configuration_catalog(config),
                                            "fields": fields(effective_catalog(config))})
                elif route == "/api/quote-report" and self.command == "POST":
                    destination = self.capture_download(body.pop('download')) if 'download' in body else None
                    source_quote_id = body.pop("source_quote_id", None)
                    if source_quote_id is not None and (not isinstance(source_quote_id, str) or not 0 < len(source_quote_id) <= 200):
                        raise ValidationError("Source quote reference must contain 1 to 200 characters.")
                    quote = store.prepare_quote(body, source_quote_id)
                    quote["id"] = None
                    self.send_report(quote, "Current estimate", destination)
                elif route == "/api/calculate" and self.command == "POST":
                    if set(body) - {"inputs", "configuration", "workflow", "penetration", "work_items"}:
                        raise ValidationError("Unknown calculation request fields.")
                    workflow = body.get("workflow", WORKFLOWS[0])
                    if not isinstance(workflow, str) or len(workflow) > 200:
                        raise ValidationError("Workflow must be text of at most 200 characters.")
                    if 'penetration' in body and body['penetration'] is None:
                        raise ValidationError('Include the Firestopping schedule draft only in the estimate.')
                    configuration = body["configuration"] if "configuration" in body else store.shared_configuration()
                    result = calculate(body.get("inputs", {}), configuration, body.get('penetration'), body.get('work_items'))
                    self.send_payload(200, {**result, "work_summary": compile_work_summary(workflow, result)})
                elif route == "/api/configuration" and self.command == "PUT":
                    configuration, revision = store.save_pricing_snapshot(body, self.headers.get("X-Pricing-Revision"))
                    libraries.queue_main_price_refresh()
                    self.send_payload(200, configuration, headers={"X-Pricing-Revision": revision})
                elif route == "/api/quotes" and self.command == "POST":
                    self.send_quote(201, store.save_quote(body))
                elif route.startswith("/api/quotes/") and self.command == "PUT":
                    self.send_quote(200, store.save_quote(body, route.removeprefix("/api/quotes/")))
                else:
                    self.send_payload(404, {"error": "Not found."})
            else:
                self.send_payload(405, {"error": "Method not allowed."})

        def handle_request(self):
            self._download_progress_token = None
            self._company_settings_snapshot = None
            self._pdf_cover_settings_snapshot = {}
            self._documentation_context = None
            self._statement_operation = None
            self._statement_fingerprint = None
            self._documentation_identity = None
            self._documentation_fingerprint = None
            self._documentation_receipt = None
            try:
                with document_theme(self.headers.get('X-Estimator-Document-Theme', 'ceasefire'),
                                    custom_pdf_palette=self.headers.get('X-Estimator-PDF-Palette') == 'selected'):
                    self.dispatch()
            except DocumentationReplay as replay:
                try:
                    self._documentation_receipt = replay.receipt
                    workspace, _ = self._documentation_context
                    existing = documentation.read(workspace, replay.receipt['item']['id'])
                    self.send_download(existing['payload'], existing['item']['media_type'], existing['item']['filename'], replay.destination, frozen_pdf=True)
                except (DocumentationNotFound, CertificationNotFound) as exc:
                    self.send_payload(404, {'error':str(exc)})
                except ValidationError as exc:
                    self.send_payload(400, {'error':str(exc)})
            except DocumentationConflict as exc:
                self.send_payload(409, {'error':str(exc)})
            except DocumentationNotFound as exc:
                self.send_payload(404, {'error':str(exc)})
            except ProjectNumberSourceError as exc:
                self.send_payload(400, {'error': str(exc), 'message_key': exc.message_key, 'message_args': [exc.name]})
            except ProjectDetailsConflict as exc:
                self.send_payload(409, {"error": str(exc)})
            except (LibraryConflict, PricingConflict) as exc:
                self.send_payload(409, {"error": str(exc)})
            except CertificationConflict as exc:
                self.send_payload(409, {"error": str(exc)})
            except PdfCoverConflict as exc:
                self.send_payload(409, {"error": str(exc)})
            except CertificationNotFound as exc:
                self.send_payload(404, {"error": str(exc)})
            except CalculationBusy as exc:
                self.send_payload(503, {"error": str(exc)}, headers={"Retry-After": "2"})
            except ValidationError as exc:
                self.send_payload(400, {"error": str(exc)})
            except ReferenceNotFound:
                self.send_payload(404, {"error": "Library reference not found."})
            except KeyError:
                self.send_payload(404, {"error": "Quote not found."})
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, TimeoutError):
                pass
            except Exception:
                LOGGER.exception("Request failed")
                self.send_payload(500, {"error": "The request failed. Check the application terminal."})

        do_GET = handle_request
        do_POST = handle_request
        do_PUT = handle_request
        do_OPTIONS = handle_request
        if edition == 'standard':
            # Disabled assets remain absent for metadata probes as well.
            do_HEAD = handle_request

        def log_request(self, code='-', size='-'):
            method = self.command if self.command in ('GET', 'HEAD', 'POST', 'PUT', 'OPTIONS') else 'OTHER'
            path = getattr(self, 'path', '').partition('?')[0].partition('#')[0]
            LOGGER.info(json.dumps({
                'event': 'http_request', 'at': datetime.now(timezone.utc).isoformat(timespec='seconds'),
                'method': method, 'route': '/healthz' if path == '/healthz' else audit_route(path),
                'status': code,
            }, separators=(',', ':')))

        def log_message(self, format_string, *args):
            # BaseHTTPRequestHandler error messages can contain raw request
            # lines. Route/status logs above and application exceptions provide
            # diagnostics without recording capabilities or private searches.
            LOGGER.info('HTTP protocol message')

    class Server(ThreadingHTTPServer):
        # ThreadingHTTPServer enables SO_REUSEADDR by default. On Windows that
        # permits two Estimator processes to bind the same port, after which
        # requests can be split between different code and in-memory state.
        # A local desktop application must have one authoritative process.
        allow_reuse_address = False
        # Cold browser tabs request scripts, styles and images together. On
        # Windows the five-slot default can refuse assets before HTTP sees them.
        request_queue_size = 64

        def server_close(self):
            try:
                super().server_close()
            finally:
                projects.close()
                project_details_settings.close()
                if takeoffs is not None:
                    takeoffs.documents.close()

    server = Server(("127.0.0.1", port), Handler)
    if warm_libraries and (libraries.directory / 'library.json').is_file():
        def prepare_libraries():
            try:
                # Build the validated indexes and populate current prices.
                libraries.listing('penetration')
                libraries.queue_main_price_refresh()
            except (OSError, ValidationError, sqlite3.Error, CalculationBusy):
                # A foreground request checks the current files again and
                # reports the regular validation or storage error.
                LOGGER.warning('Could not prepare the installed reference libraries.')

        Thread(target=prepare_libraries, name='ReferenceLibraryPreparation', daemon=True).start()
    return server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--database", type=Path)
    parser.add_argument("--library-directory", type=Path, help="Local reference library folder (defaults to .runtime/reference-library).")
    parser.add_argument("--allow-annotation-styles", action="store_true", help="Opt in to local browser annotation compatibility by allowing inline stylesheet elements; scripts and style attributes keep the normal policy.")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    server = create_server(args.port, args.database, library_directory=args.library_directory,
                           allow_annotation_styles=args.allow_annotation_styles, warm_libraries=True)
    if args.allow_annotation_styles:
        LOGGER.warning("Local browser annotation compatibility enabled: inline stylesheet elements are allowed. Inline scripts and style attributes remain blocked.")
    print(f"Ceasefire ESTIMATOR: http://127.0.0.1:{server.server_port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
