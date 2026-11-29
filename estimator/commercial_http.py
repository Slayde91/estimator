"""Project commercial routes and explicitly versioned future-document rate defaults."""
from copy import deepcopy
from functools import partial
from hashlib import sha256
import json
from urllib.parse import parse_qs, urlsplit

from .catalog import ValidationError, effective_catalog
from .certification_projects import ProjectWorkspaceUnavailable
from .currency import current_currency, document_currency, use_document_currency, validate_currency
from .crm_identity import DuplicateReview
from .crm_access import AccessError
from .account_types import COORDINATOR, ESTIMATOR, COMMERCIAL_EDIT_TYPES
from .commercial_documents import KINDS, STATUSES, CommercialConflict, default_fields, default_terms, linked_estimate_ids, project_document_details, apply_project_document_details
from .commercial_requirements import requirements
from .invoices import issue_day
from .work_order_signing import SECTION_INPUTS
from .unfiled_commercial import quote_context


class CommercialHTTP:
    def __init__(self, service, derive=None, company=None, saved=None, pricing=None, rate_defaults=None, billing=None, staff=None, scheduler=None):
        self.service = service
        self.saved = saved
        self.derive = derive
        self.company = company
        self.pricing = pricing
        self.rate_defaults = rate_defaults
        self.billing = billing
        self.scheduler = scheduler
        self.staff = staff or (lambda: [])

    def _company(self):
        return self.company() if callable(self.company) else self.company

    def _derive(self, body, include_pdfs=False):
        if self.derive is None:
            raise ValidationError('Linked estimate calculations are unavailable.')
        fields = body.get('fields')
        currency = document_currency(fields) if isinstance(fields, dict) else current_currency()
        with use_document_currency(currency):
            return self.derive(body, include_pdfs=include_pdfs)

    def dispatch(self, handler, route):
        prefix = '/api/commercial/'
        if not route.startswith(prefix):
            return False
        action = route[len(prefix):]
        try:
            query = parse_qs(urlsplit(handler.path).query, keep_blank_values=True)
            if any(len(values) != 1 for values in query.values()):
                raise ValidationError('Use one value for each commercial document filter.')
            if action == 'pricing':
                if handler.command != 'GET':
                    handler.send_payload(405, {'error': 'Use GET for Pricing Library searches.'})
                    return True
                if set(query) - {'search', 'kind'} or ('kind' in query and query['kind'] != ['invoice']):
                    raise ValidationError('Use the Pricing Library search only.')
                search = query.get('search', [''])[0]
                if len(search) > 500:
                    raise ValidationError('Use a pricing search of up to 500 characters.')
                from .commercial_pricing import search_pricing
                handler.send_payload(200, search_pricing(self.pricing() if self.pricing else {}, search, invoice='kind' in query))
                return True
            if action == 'rate-defaults' and self.rate_defaults is not None:
                if query:
                    raise ValidationError('Rate defaults do not accept document or project filters.')
                if handler.command == 'GET':
                    result = self.rate_defaults.read()
                elif handler.command == 'POST':
                    if handler.headers.get('Sec-Fetch-Site') == 'cross-site':
                        raise ValidationError('Open rate defaults in the CLASSIFIRE application.')
                    result = self.rate_defaults.save(handler.read_json())
                else:
                    handler.send_payload(405, {'error': 'Use GET or POST for rate defaults.'})
                    return True
                handler.send_payload(200, result)
                return True
            if handler.command == 'GET':
                if action == 'revisions':
                    from .commercial_revisions import revisions
                    result = revisions(self.service, self.saved.projects if self.saved else None, query)
                    if 'pdf' in query:
                        from .project_file import project_download_header
                        filename, payload = result
                        disposition = project_download_header(filename).replace('attachment;', 'inline;', 1)
                        handler.send_payload(200, payload, 'application/pdf', {'Content-Disposition': disposition})
                    else:
                        handler.send_payload(200, result)
                    return True
                if action == 'factory-terms' and not (set(query) - {'currency'}):
                    currency = validate_currency(query['currency'][0]) if 'currency' in query else None
                    handler.send_payload(200, {'terms': default_terms(self._company(), currency)})
                    return True
                if action == 'work-order-labour' and self.scheduler:
                    catalog = self.saved.projects._commercial_sources if self.saved else None
                    if set(query) == {'workspace', 'document'}:
                        identities = self.service.workspace_work_order_cost_sources(query['workspace'][0], query['document'][0], catalog)
                    elif self.saved and set(query) == {'file', 'project', 'revision', 'document'}:
                        source, project, identity, revision = (query[key][0] for key in ('file','project','document','revision'))
                        self.saved.projects.scheduler_work_order(':'.join((source,project,identity)), revision)
                        identities = self.service.work_order_cost_sources(source, project, identity, catalog)
                    else:
                        raise ValidationError('Choose the saved Work Order to review costs.')
                    handler.send_payload(200, self.scheduler.work_order_labour(identities))
                    return True
                if action in {'activity','follow-up'}:
                    if set(query) == {'workspace', 'document'}:
                        read = self.service.follow_up if action == 'follow-up' else self.service.activity
                        result = read(query['workspace'][0], query['document'][0])
                    elif self.saved and set(query) == {'file', 'revision', 'document'}:
                        result = self.saved.activity(query['file'][0], query['revision'][0], query['document'][0], follow_up=action=='follow-up')
                    else:
                        raise ValidationError('Choose the current project document workspace.')
                    handler.send_payload(200, result)
                    return True
                if action.startswith('attachment/') and set(query) == {'workspace', 'document'}:
                    from urllib.parse import quote
                    item, data = self.service.read_attachment(query['workspace'][0], query['document'][0], action[11:])
                    handler.send_payload(200, data, 'application/octet-stream',
                                         {'Content-Disposition': "attachment; filename*=UTF-8''" + quote(item['name'], safe='')})
                    return True
                # Saved sources are the same authorized files/retained documents
                # that the board lists from a fresh tab. They need no active
                # estimate or certificate. Mutations keep their source/revision checks.
                if action == 'register' and self.saved and query in ({}, {'refresh': ['1']}):
                    result = self.saved.projects.commercial_register(refresh='refresh' in query)
                    handler.send_payload(200, {**result, 'statuses': STATUSES, 'requirements': requirements(STATUSES),
                                               'signature_section_inputs': SECTION_INPUTS})
                    return True
                option = {'register': 'refresh', 'state': 'compact'}.get(action)
                unscoped_products = action == 'supplier-products' and not query
                if not unscoped_products and set(query) != {'workspace'} and not (option and set(query) == {'workspace', option} and query[option] == ['1']):
                    raise ValidationError('Choose the current project document workspace.')
                workspace = None if unscoped_products else query['workspace'][0]
                if action == 'register' and self.saved:
                    self.service.certifications.project_id(workspace)
                    result = self.saved.projects.commercial_register(refresh='refresh' in query, active_workspace=workspace)
                elif action == 'source-metadata' and self.saved:
                    self.service.certifications.project_id(workspace)
                    result = self.saved.projects.commercial_source_metadata()
                elif action == 'state':
                    result = self.service.view(workspace, include_quote_totals=True)
                    if 'compact' in query:
                        # The editor uses the same documents inside its project snapshot.
                        result['snapshot']['documents'] = None
                elif action == 'snapshot':
                    result = self.service.capture(workspace)
                elif action == 'supplier-products' and self.pricing:
                    if workspace is not None:
                        self.service.certifications.project_id(workspace)
                    catalog = effective_catalog(self.pricing())
                    items = [*catalog['inventory'], *(row for rows in catalog['rate_groups'].values() for row in rows if not row.get('inventory_id'))]
                    result = {'products': [{'label': item.get('product_service') or item.get('display_name') or item['name'],
                                            'code': item.get('item_code') or item['id'],
                                            'supplier_price': item.get('supplier_price')} for item in items]}
                elif action.startswith('pdf/'):
                    filename, pdf = self.service.read_pdf(workspace, action[4:])
                    handler.send_payload(200, pdf, 'application/pdf', {'Content-Disposition': f'attachment; filename="{filename}"'})
                    return True
                else:
                    raise ValidationError('Commercial document endpoint not found.')
            elif handler.command == 'POST':
                if query or handler.headers.get('Sec-Fetch-Site') == 'cross-site':
                    raise ValidationError('Open commercial documents in the CLASSIFIRE application.')
                body = handler.read_json()
                role = (getattr(handler, 'crm_user', None) or {}).get('account_type')
                if role in COMMERCIAL_EDIT_TYPES and action in ('issue', 'saved-issue'):
                    self._require_kind(role, body.get('kind'))
                destination = None
                workspace = body.get('workspace_id')
                if action == 'issue' and 'download' in body:
                    body = dict(body)
                    destination = handler.capture_commercial_download(body.pop('download'), workspace)
                expected_workspace = handler.headers.get('X-Estimator-Documentation-Workspace')
                if expected_workspace and expected_workspace != workspace:
                    raise CommercialConflict('The export belongs to a different project workspace.')
                if action == 'complete-invoice-billing' and self.billing and not expected_workspace:
                    if role in COMMERCIAL_EDIT_TYPES:
                        self._require_kind(role, 'invoice')
                    result = self.billing.complete_invoice(body,getattr(handler,'crm_actor',None))
                elif action == 'complete-billing' and self.billing and not expected_workspace:
                    result = self.billing.complete(body,getattr(handler,'crm_actor',None))
                elif action in {'ignore-source', 'restore-source'} and self.saved and set(body) == {'workspace_id', 'id'} and not expected_workspace:
                    self.service.certifications.project_id(workspace)
                    result = self.saved.projects.ignore_commercial_source(body['id'], ignored=action == 'ignore-source')
                elif action == 'attachment' and set(body) == {'workspace_id', 'name', 'content'} and not expected_workspace:
                    project = self.service.certifications.project_id(workspace)
                    result = self.service.files.add(project, body['name'], body['content'])
                elif action.startswith('saved-') and self.saved and not expected_workspace:
                    result = self.saved.perform(action[6:], body, partial(self.execute,actor=getattr(handler,'crm_actor',None),account_type=role))
                else:
                    result = self.execute(action, body, actor=getattr(handler,'crm_actor',None), account_type=role)
                    if action == 'issue':
                        handler.send_download(result['pdf'], 'application/pdf', result['filename'], destination, frozen_pdf=True)
                        return True
            else:
                handler.send_payload(405, {'error': 'Use GET or POST for commercial documents.'})
                return True
            handler.send_payload(200, result)
        except AccessError as error:
            handler.send_payload(error.status, {'error': str(error)})
        except DuplicateReview as error:
            handler.send_payload(409, {'error':str(error),'billing_review':error.decision})
        except CommercialConflict as error:
            handler.send_payload(409, {'error': str(error)})
        except ProjectWorkspaceUnavailable:
            handler.send_payload(400, {'code': 'project_workspace_unavailable',
                                      'error': 'The current project session has expired. Reopen the project before continuing this document edit.'})
        except (ValidationError, KeyError, TypeError) as error:
            message = str(error) if isinstance(error, ValidationError) else 'Commercial document input is incomplete.'
            handler.send_payload(400, {'error': message})
        return True

    @staticmethod
    def _require_kind(role, kind):
        if not isinstance(kind, str) or kind not in COMMERCIAL_EDIT_TYPES[role]:
            raise AccessError('Your Account Type cannot change this document.')

    def _authorize_edit(self, role, action, body):
        if role not in COMMERCIAL_EDIT_TYPES:
            return
        if action == 'derive' and role == ESTIMATOR or action in ('purchase-order-defaults','invoice-defaults') and role == COORDINATOR:
            return
        document = None
        if body.get('id'):
            _, document = self.service.document_context(body.get('workspace_id'), body['id'])
        if document:
            self._require_kind(role, document['kind'])
        if 'kind' in body or not document:
            self._require_kind(role, body.get('kind'))

    def execute(self, action, body, *, owner_key=None, actor=None, account_type=None, defer_wording=False):
        common = {'workspace_id', 'estimates', 'active_estimate_id'}
        fields_by_action = {
            'defaults': {'kind', 'details', 'project_details'}, 'derive': {'fields', 'selected_ids', 'include_scope_tables'},
            'purchase-order-defaults': {'work_order_id', 'work_order_version'},
            'invoice-defaults': {'work_order_id', 'work_order_version'},
            'save': {'id', 'version', 'kind', 'status', 'fields', 'retain_unfiled', 'project_details', 'billing_review', 'signature_actions','follow_up_actions','quote_board_target','quote_wording','remove_payment_id'},
            'delete': {'id', 'version'}, 'status': {'id', 'version', 'status'},
            'notes': {'id', 'version', 'notes'},
            'activity': {'id','version','activity'},
            'follow-up': {'id','version','follow_up_actions'},
            'issue': {'id', 'kind', 'version', 'request_id'},
        }
        if action not in fields_by_action or set(body) - common - fields_by_action[action]:
            raise ValidationError('Commercial document request contains unsupported fields.')
        workspace = body.get('workspace_id')
        identity = body.get('id')
        if identity is not None and not isinstance(identity, str):
            raise ValidationError('Choose a valid commercial document.')
        self._authorize_edit(account_type, action, body)
        if action == 'follow-up':
            return self.service.update_follow_up(workspace, identity, body.get('version'), body.get('follow_up_actions'),actor=actor)
        if action == 'activity':
            if not isinstance(body.get('activity'), dict):
                raise ValidationError('Use the activity form.')
            return self.service.activity(workspace, identity, entry=body['activity'], version=body.get('version'),
                                         actor=actor, staff=self.staff)
        project, document = self.service.document_context(workspace, identity if action in {'save', 'notes', 'issue'} else None)
        if action == 'defaults':
            if body.get('kind') != 'invoice':
                self.service.certifications.require_created_project(workspace)
            profile = self.rate_defaults.read() if self.rate_defaults is not None else None
            result = {'fields': default_fields(body.get('kind'), body.get('details'), self._company(),
                                               rates=profile['rates'] if profile else None,
                                               issued_on=issue_day(self.scheduler) if body.get('kind')=='invoice' else None)}
            if body.get('kind') == 'quote':
                self.service.apply_quote_wording(result['fields'])
            if 'project_details' in body:
                result['fields']['details'].update(project_document_details(
                    body['project_details'], with_recipient=body.get('kind') in ('quote','work_order','invoice')))
                if body.get('kind') == 'invoice':
                    for key in ('billing_address','abn_acn'):
                        result['fields']['invoice'][key] = result['fields']['details'].get(key,'')
                if body.get('kind') == 'purchase_order':
                    result['fields']['order']['ship_to_address'] = result['fields']['details']['site_address']
            if profile is not None:
                result['rate_defaults'] = profile
            if body.get('kind') == 'invoice' and self.billing:
                self.billing.invoice_defaults(result['fields'])
        elif action == 'invoice-defaults':
            from .invoices import defaults
            result = {'fields': defaults(self.service,workspace,body.get('work_order_id'),body.get('work_order_version'),self._company(),
                                         issued_on=issue_day(self.scheduler))}
            if self.billing:
                self.billing.invoice_defaults(result['fields'])
        elif action == 'purchase-order-defaults':
            self.service.certifications.require_created_project(workspace)
            profile = self.rate_defaults.read() if self.rate_defaults is not None else None
            result = {'fields': self.service.purchase_order_defaults(workspace, body.get('work_order_id'),
                body.get('work_order_version'), company=self._company(), rates=profile['rates'] if profile else None)}
        elif action == 'derive':
            if type(body.get('include_scope_tables', True)) is not bool:
                raise ValidationError('Choose whether to include the complete scope tables.')
            result = self._derive(body)
            result = {key: value for key, value in result.items() if key != 'scope_documents'}
        elif action == 'notes':
            doc = document
            if doc is None:
                raise ValidationError('Open the commercial document before adding a note.')
            result = self.service.save(workspace, {'id': doc['id'], 'version': body.get('version'), 'kind': doc['kind'],
                'status': doc['status'], 'fields': {**doc['fields'], 'notes': body.get('notes')}})
        elif action == 'save':
            if document is None and body.get('kind') != 'invoice':
                self.service.certifications.require_created_project(workspace)
            fields = deepcopy(body.get('fields'))
            wording = body.get('quote_wording', [])
            if (not isinstance(wording, list) or len(wording) > 3
                    or any(key not in ('introduction','rate_introduction','terms','reset_terms') for key in wording)
                    or len(set(wording)) != len(wording) or ('terms' in wording and 'reset_terms' in wording)
                    or (wording and (body.get('kind') != 'quote' or not isinstance(fields,dict)))):
                raise ValidationError('Choose valid Quote wording to remember.')
            if 'reset_terms' in wording:
                fields['terms'] = default_terms(self._company(), document_currency(fields))
            if isinstance(fields,dict) and 'billing' in fields and body.get('kind')=='work_order':
                from .work_order_billing import normalized, contact_id
                billing = normalized(fields['billing'])
                prior = document['fields'].get('billing', {}) if document else {}
                # The work-order editor retains historical invoice defaults verbatim.
                # Only an actual billing edit or review needs the contact directory.
                if (billing != prior or body.get('billing_review')) and (contact_id(billing) or billing.get('sync_key')):
                    if self.billing is None:
                        raise ValidationError('The billing contact directory is unavailable.')
                    if 'project_details' in body and not isinstance(body['project_details'],dict):
                        raise ValidationError('Include the document and its project details.')
                    self.billing.validate_selection(billing,prior,(body.get('project_details') or {}).get('account_id'),
                                                    body.get('billing_review'), project, identity,
                                                    (fields.get('details') or {}).get('account_id'))
            if 'project_details' in body:
                if not isinstance(fields, dict) or not isinstance(fields.get('details'), dict):
                    raise ValidationError('Include the document and its project details.')
                requested_number = fields['details'].get('project_no', '')
                if not (document and document['kind']=='invoice' and document['status']!='Draft'):
                    apply_project_document_details(fields, project_document_details(body['project_details']))
                if body.get('kind') == 'work_order':
                    if not isinstance(fields.get('order'), dict):
                        raise ValidationError('Commercial document details contain unsupported fields.')
                    previous = document if document and document['kind'] == 'work_order' else None
                    bound_number = previous['fields']['details']['project_no'] if previous else ''
                    quote_id = fields['order'].get('quote_id')
                    first_link = not previous or not previous['fields']['order']['quote_id']
                    if first_link and isinstance(quote_id, str) and quote_id:
                        _, quote = self.service.document_context(workspace, quote_id)
                        if quote and quote['kind'] == 'quote':
                            quote_number = quote['fields']['details']['project_no']
                            if bound_number and quote_number and bound_number != quote_number:
                                raise ValidationError('Choose an issued Quote from this Project.')
                            bound_number = bound_number or quote_number
                    if bound_number:
                        if requested_number not in (('', bound_number) if first_link else (bound_number,)):
                            raise ValidationError('The project number cannot change after a work order reference is assigned.')
                        fields['details']['project_no'] = bound_number
            if body.get('kind') == 'invoice' and isinstance(fields,dict) and isinstance(fields.get('invoice'),dict):
                raw = fields['invoice']
                if raw.get('company_sync') or raw.get('accounts_contact_id'):
                    from .invoices import validate
                    if self.billing is None:
                        raise ValidationError('The billing contact directory is unavailable.')
                    project_owner = (body.get('project_details') or {}).get('account_id')
                    if 'account_id' not in fields['details'] and project_owner:
                        fields['details']['account_id'] = project_owner
                    owner = fields['details'].get('account_id')
                    prior = (document or {}).get('fields',{})
                    original = prior.get('invoice',{}) if prior.get('details',{}).get('account_id',project_owner) == owner else {}
                    self.billing.validate_invoice(validate(raw), owner, original, identity, project)
            if body.get('kind') == 'quote' and body.get('quote_board_target') is not None:
                if not document or document['kind'] != 'quote':
                    raise ValidationError('This commercial document changed. Reopen it before saving.')
                # A board sign-off reviews the saved Quote. Its captured estimates,
                # prices and scope must not be regenerated during a status change.
                entered = fields.get('details', {}) if isinstance(fields, dict) else {}
                fields = deepcopy(document['fields'])
                sign_actions = body.get('signature_actions')
                staff_signing = isinstance(sign_actions, list) and any(
                    isinstance(item, dict) and item.get('key') in ('quoted_by','reviewed_by') and not item.get('clear')
                    for item in sign_actions)
                if staff_signing and isinstance(entered, dict):
                    for key, value in fields['details'].items():
                        if not value and key in entered:
                            fields['details'][key] = entered[key]
            elif body.get('kind') == 'quote':
                if not isinstance(fields, dict) or not isinstance(fields.get('details'), dict):
                    raise ValidationError('Include the Quote project details.')
                estimates = body.get('estimates', [])
                if not isinstance(estimates, list) or any(not isinstance(item, dict) for item in estimates):
                    raise ValidationError('Include the captured project estimates.')
                active = next((item['workspace']['estimate'] for item in estimates
                               if item.get('id') == body.get('active_estimate_id')), None)
                if active is not None:
                    if not isinstance(active, dict):
                        raise ValidationError('Include valid estimate details.')
                    captured_details = project_document_details(active)
                    if 'project_details' in body and captured_details != project_document_details(body['project_details']):
                        raise CommercialConflict('The Project details changed while saving. Reopen this document to use the current Project details.')
                    apply_project_document_details(fields, captured_details)
                derived = self._derive({**body, 'selected_ids': linked_estimate_ids(fields['lines'])})
                prices = {line['estimate_id']: line['unit_price'] for line in derived['lines']}
                seen = set()
                for line in fields['lines']:
                    identity = line.get('estimate_id')
                    if not identity:
                        continue
                    if identity in seen or identity not in prices:
                        raise ValidationError('Choose each linked estimate once in the quote summary.')
                    seen.add(identity)
                    line['unit_price'] = prices[identity]
                fields['scope_tables'] = derived['scope_tables']
                fields['sources'] = derived['sources']
            allowed = {key: body[key] for key in ('id', 'version', 'kind', 'status', 'signature_actions','follow_up_actions','quote_board_target','remove_payment_id') if key in body}
            if 'retain_unfiled' in body and body['retain_unfiled'] is not True:
                raise ValidationError('Invalid local document save.')
            captured = None
            if body.get('retain_unfiled'):
                captured = quote_context(body) if body.get('kind') == 'quote' else {}
                if body.get('kind') in ('quote','work_order','invoice') and isinstance(body.get('project_details'),dict):
                    from .work_order_billing import project_context
                    context = project_context(body['project_details'])
                    if context:
                        captured['billing_project'] = context
            linked_quote_transition = {}
            result = self.service.save(workspace, {**allowed, 'fields': fields}, unfiled_context=captured,
                                       linked_quote_transition=linked_quote_transition, actor=actor,
                                       quote_wording=() if defer_wording else wording)
            if linked_quote_transition:
                result = {**result, 'linked_quote_transition': linked_quote_transition}
        elif action == 'delete':
            result = self.service.delete(workspace, body.get('id'), body.get('version'))
        elif action == 'status':
            result = self.service.status(workspace, body.get('id'), body.get('version'), body.get('status'))
        elif action == 'issue':
            fingerprint = sha256(json.dumps({key: body.get(key) for key in ('kind', 'estimates', 'active_estimate_id')}, sort_keys=True, separators=(',', ':'), allow_nan=False).encode('utf-8')).hexdigest()
            replay = self.service.replay(workspace, body.get('request_id'), body.get('id'), body.get('version'), self._company(), fingerprint, owner_key=owner_key)
            if replay:
                return replay
            if document is None:
                raise ValidationError('This document is unavailable in the current project.')
            if body.get('kind') != document['kind']:
                raise ValidationError('The download kind must match its commercial document.')
            scopes = []
            if document['kind'] == 'quote':
                derived = self._derive({**body, 'fields': document['fields'], 'selected_ids': linked_estimate_ids(document['fields']['lines'])}, include_pdfs=True)
                if derived['sources'] != document['fields']['sources']:
                    raise CommercialConflict('Linked estimates changed. Save the quote again before downloading.')
                scopes = [item['opening_schedule'] if 'opening_schedule' in item else item['pdf']
                          for item in derived.get('scope_documents', [])]
            result = self.service.issue(workspace, body.get('id'), body.get('version'), body.get('request_id'), self._company(), scopes, fingerprint, owner_key=owner_key)
            return result
        else:
            raise ValidationError('Commercial document endpoint not found.')
        return result
