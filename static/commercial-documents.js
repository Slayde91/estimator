(() => {
  "use strict";

  const names = {
    quote: "Quote",
    work_order: "Work Order",
    purchase_order: "Purchase Order",
    invoice: "Invoice"
  };
  const roots = {
    quote: "commercial-quote-root",
    work_order: "commercial-work-order-root",
    purchase_order: "commercial-purchase-order-root",
    invoice: "commercial-invoice-root"
  };
  const registerPagers = new Map();
  const summaryItemLimit = 500;
  const summaryItemLimitMessage = "A commercial document supports up to 500 summary items.";
  const invoiceSelection = new Set();
  const registerKeys = {quote: "quotes", work_order: "work-orders", purchase_order: "purchase-orders", invoice: "invoices"};
  function resetRegisterPages() {
    for (const pager of registerPagers.values()) pager.reset();
  }
  const state = {
    workspace: null,
    kind: "quote",
    model: null,
    savedCards: [],
    boardScope: null,
    editor: null,
    cardIntent: null,
    busy: false,
    dirty: false,
    changed: false,
    search: "",
    sort: "Most recently saved",
    hidden: new Set(),
    revision: 0
  };
  const copy = value => JSON.parse(JSON.stringify(value));
  const rateKeys = ["ordinary_time", "time_and_half", "double_time", "site_remobilisation", "access_equipment_transport", "equipment", "materials"];
  const rateDefaults = {version:null, rates:null, pending:new Map(), saving:null, loading:null, timer:null, error:null, remembered:false};
  const currentWorkspace = () => window.CeasefireCertification?.sessionId?.();
  function boardScope(workspace) {
    const user = window.ClassifireAccess?.user, project = window.CeasefireProject;
    return JSON.stringify([workspace, project?.runtimeContext?.(), project?.linkedFolder?.(),
      project?.context?.().project_path, user?.id, user?.role, user?.account_type]);
  }
  const root = () => document.getElementById(roots[state.kind]);
  function uiNode(tag, className, label) {
    const element = node(tag, className, label);
    window.CeasefireI18n?.text(element, label);
    return element;
  }
  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = String(text);
    return element;
  }
  function uiButton(label, ...options) {
    const control = button(label, ...options);
    window.CeasefireI18n?.text(control, label);
    return control;
  }
  function button(label, action, primary = false) {
    const element = node("button", primary ? "button primary" : "button secondary", label);
    element.type = "button";
    element.addEventListener("click", action);
    return element;
  }
  function resetIcon() {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [name, value] of Object.entries({
      viewBox: "0 0 24 24", width: "24", height: "24", fill: "none", stroke: "currentColor",
      "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round",
      "aria-hidden": "true", focusable: "false"
    })) svg.setAttribute(name, value);
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", "M20 7v5h-5 M4 17v-5h5 M6.1 8.4A7.5 7.5 0 0 1 19.2 10L20 12 M17.9 15.6A7.5 7.5 0 0 1 4.8 14L4 12");
    svg.append(path);
    return svg;
  }
  function statusLabel(tag, status) {
    const label = stageName(status);
    const element = node(tag, "", label);
    window.CeasefireI18n?.text(element, label);
    return element;
  }
  function stageName(status) {
    return state.kind === 'work_order' ? window.ClassifireDocumentBoard.workOrderStageLabel(status) : status;
  }
  function bindStatusOptions(control) {
    for (const option of control.options) {
      option.textContent = stageName(option.value);
      window.CeasefireI18n?.text(option, option.textContent);
    }
  }
  function pdfDownloadButton(action) {
    const control = button("", action, true);
    control.classList.add("icon-only", "commercial-download-pdf");
    for (const attribute of ["title", "aria-label"]) {
      control.setAttribute(attribute, "Download PDF");
      window.CeasefireI18n?.attr(control, attribute, "Download PDF");
    }
    const icon = node("span", "download-format-icon"); icon.setAttribute("aria-hidden", "true");
    icon.append(node("span", "download-arrow", "⇩"), node("span", "download-format", "PDF"));
    control.append(icon); return control;
  }
  function documentReference(document) {
    return document.reference || (document.kind === "work_order" && document.fields.order.work_order_reference) || document.last_number;
  }
  function documentTitle(document) {
    const {kind, fields} = document;
    const party = kind === "purchase_order" ? fields.order.supplier : fields.details.client;
    return `${documentReference(document) || names[kind]}: ${party || "—"}`;
  }
  function field(label, control) {
    const wrapper = node("label", "field");
    control.setAttribute("aria-label", label);
    const caption = uiNode("span", "", label);
    window.CeasefireI18n?.attr(control, "aria-label", label);
    wrapper.append(caption, control);
    return wrapper;
  }
  function orderFieldset(label) {
    const group = node("fieldset", "contacts-group commercial-order-group");
    group.append(statusLabel("legend", label));
    return group;
  }
  function backButton(label, action) {
    const control = button("←", action);
    control.classList.add("icon-only", "app-back-button");
    control.title = label;
    control.setAttribute("aria-label", label);
    window.CeasefireI18n?.attr(control, "title", label);
    window.CeasefireI18n?.attr(control, "aria-label", label);
    return control;
  }
  function addButton(label, action) {
    const control = button("", action, true);
    control.classList.add("icon-only", "penetration-new-item-action");
    control.title = label; control.setAttribute("aria-label", label);
    window.CeasefireI18n?.attr(control, "title", label); window.CeasefireI18n?.attr(control, "aria-label", label);
    const symbol = node("span", "button-symbol add-symbol", "+"); symbol.setAttribute("aria-hidden", "true");
    control.append(symbol); return control;
  }
  function requireProject(source = null) {
    if (source?.createdProject === true) return true;
    if (source) { message("Create or load a project before creating documents.", true); return false; }
    if (state.model?.registerOnly) {
      message("Reopen the current project to create a new commercial document. Your open edits have been kept.", true);
      return false;
    }
    if (window.CeasefireProject?.requireCreatedProject) return window.CeasefireProject.requireCreatedProject();
    message("Create or load a project before creating documents.", true); return false;
  }
  function input(value, changed, type = "text", dirty = true) {
    const element = node("input");
    element.type = type;
    element.value = value ?? "";
    element.addEventListener("input", () => {
      changed(element.value);
      if (dirty) markDirty();
    });
    return element;
  }
  function select(options, value, changed, dirty = true) {
    const element = node("select");
    options.forEach(item => {
      const option = node("option", "", item);
      option.value = item;
      element.append(option);
    });
    element.value = value;
    element.addEventListener("change", () => {
      changed(element.value);
      if (dirty) markDirty();
    });
    return element;
  }
  function textarea(value, changed, dirty = true) {
    const element = node("textarea");
    element.value = value || "";
    element.rows = 3;
    element.addEventListener("input", () => {
      changed(element.value);
      if (dirty) markDirty();
    });
    return element;
  }
  function message(text, error = false, {silent = false, scrollToMessage = false} = {}) {
    const element = root()?.querySelector(".commercial-message");
    if (element) {
      element.toggleAttribute("data-notification-silent", silent);
      if (window.CeasefireI18n?.text) window.CeasefireI18n.text(element, text);
      else element.textContent = text;
      element.hidden = !text;
      element.classList.toggle("error", error);
      if (scrollToMessage) window.CeasefireNotifications.show(element, {scrollToMessage: true});
    }
  }
  function markDirty() {
    state.dirty = true;
    if (state.editor) {
      state.editor.pendingIssue = null;
      state.editor.pendingProjectDetails = null;
    }
    window.CeasefireProject?.changed?.();
    if(state.editor) updateRequiredFields();
  }
  function readinessSpecs(action, document = state.editor?.document, status = document?.status, legacy = state.editor?.legacyDetailsSignoff) {
    const specs=document ? state.model?.requirements?.[action]?.[document.kind]?.[status] || [] : [];
    return legacy ? specs.filter(spec=>!['signatures.details_by','order.details_by','order.details_date'].includes(spec.path)) : specs;
  }
  function requirementControl(path) {
    const [group,key,rate]=path.split('.'),host=root();
    if(group==='details')return host?.querySelector(`[data-project-detail="${key}"]`);
    if(group==='order')return host?.querySelector(`[data-order-field="${key}"],[data-order-link="${key}"]`);
    if(group==='signatures')return host?.querySelector(`[data-signature-field="${key}"]`);
    if(group==='work_tracking')return host?.querySelector(`[data-tracking-field="${key}"]`);
    if(group==='rate_schedule')return rate ? host?.querySelector(`[data-rate-key="${rate}"]`) : host?.querySelector('.commercial-rate-schedule textarea');
    return host?.querySelector(`[data-required-path="${path}"]`);
  }
  function requirementPresent(spec, fields = state.editor.document.fields) {
    if(spec.type==='completed' || spec.type==='claimed') {
      const key=spec.type==='completed'?'completed_percent':'claimed_percent';
      return (fields.work_tracking?.rows || []).some(row=>Number(row[key])>0 && Number(row[key])<=100);
    }
    let value=spec.path.split('.').reduce((object,key)=>object?.[key],fields);
    if(spec.type==='signature')return Boolean(value?.strokes?.some(stroke=>stroke.some(point=>point[0]!==stroke[0][0] || point[1]!==stroke[0][1])));
    if(spec.type==='rich') {const parsed=document.createElement('div');parsed.innerHTML=value || '';value=parsed.textContent;}
    const present=typeof value==='string' && value.replace(/\p{Cf}/gu,'').trim().length>0;
    return present && (spec.type!=='number' || (Number.isFinite(Number(value)) && Number(value)>=0));
  }
  function boardRecipientFields(host, fields, source, initialFields) {
    const project = projectDetailsSnapshot(source);
    const details = fields.details, controls = new Map();
    const notice = node('p','helper');
    notice.setAttribute('role','status'); notice.hidden = true;
    const message = text => { notice.textContent = text; notice.hidden = !text; };
    const [company, contact] = window.ClassifireCommercialDirectory.recipientSearches(fields, () => project,
      values => {
        assignDocumentRecipient(fields, values, project);
        for (const [key, control] of controls) control.value = details[key];
        company.refresh(); contact.refresh(); company.input.setCustomValidity(''); message('');
      }, {companyLabel:'Client', contactLabel:'Client contact', requireSavedSelection:true, isCurrent:() => host.isConnected, message});
    company.input.required = contact.input.required = true;
    host.append(company.element, contact.element);
    for (const [key,label] of [['phone','Client phone'], ['email','Client email']]) {
      const control = node('input');
      control.inputMode = key === 'phone' ? 'tel' : 'email';
      control.value = details[key];
      control.required = true; control.maxLength = 1000;
      controls.set(key, control);
      control.addEventListener('input', () => {
        details[key] = control.value;
        if (!Object.hasOwn(details,'account_id') && !fields.detail_overrides?.includes(key)) {
          (fields.detail_overrides ||= []).push(key);
        }
      });
      host.append(field(label, control));
    }
    host.append(notice);
    return () => {
      if (!details.account_id && (initialFields.details.account_id || details.client !== initialFields.details.client)) {
        const source = 'Choose an existing Company for this Client, or add a new Company.';
        company.input.setCustomValidity(window.CeasefireI18n?.translate(source) || source);
        company.input.reportValidity();
        return false;
      }
      for (const [key, control] of [['client',company.input], ['contact',contact.input], ...controls]) {
        if (requirementPresent({path:'details.'+key}, fields)) continue;
        control.value = ''; control.reportValidity(); return false;
      }
      return true;
    };
  }
  function boardRequiredFields(host, draft, source, step, target, initialFields = draft.fields) {
    host.replaceChildren();
    const fields = draft.fields, legacy = isLegacyWorkOrder(draft);
    const specs = readinessSpecs('save', draft, target, legacy);
    const needsValue = spec => !requirementPresent(spec, initialFields) || !requirementPresent(spec, fields);
    const controls = [];
    const prerequisites = signingSteps[draft.kind].slice(0, signingSteps[draft.kind].indexOf(step))
      .filter(prior => !legacy || prior.key !== 'details_by');
    const missingSigners = prerequisites.filter(({key}) => !signerComplete(fields,key));
    const missingProject = specs.filter(spec => ['details.project_no','details.site_address'].includes(spec.path) && !requirementPresent(spec, fields));
    const blockers = [];
    function instruction(source, labels) {
      if (!labels.length) return;
      const names = labels.map(label => window.CeasefireI18n?.translate(label) || label).join(', ');
      const text = window.CeasefireI18n?.translate(source,[names]) || source.replace('{0}',names);
      const notice = node('p','helper', source.includes('{0}') ? text : names + ' — ' + text);
      notice.tabIndex = -1; notice.setAttribute('role','status'); host.append(notice); blockers.push(notice);
    }
    instruction('Complete {0} in the owning Project before signing.', missingProject.map(spec => spec.label));
    instruction('Sign the preceding sections first.', missingSigners.map(prior => prior.label));
    if (draft.kind !== 'quote' && prerequisites.some(prior => prior.key === 'reviewed_by') && fields.order.approval !== 'Approved') {
      instruction('An approved review is required before signing this section.', ['Approval']);
    }
    let validateRecipient = () => true;
    if (specs.some(spec => recipientNames.some(key => spec.path === 'details.'+key) && needsValue(spec))) {
      validateRecipient = boardRecipientFields(host, fields, source, initialFields);
    }
    for (const spec of specs) {
      const [group,key] = spec.path.split('.');
      if (!['details.date','order.start_date','order.description','order.estimated_cost','order.urgency'].includes(spec.path) || !needsValue(spec)) continue;
      const targetFields = fields[group];
      const control = key === 'urgency' ? select(['',...workOrderUrgencies], targetFields[key], () => {}, false)
        : node(key === 'description' ? 'textarea' : 'input');
      if (key === 'urgency') bindStatusOptions(control);
      else if (key === 'description') { control.rows = 2; control.maxLength = 6000; }
      else if (spec.type === 'number') { control.type = 'number'; control.min = '0'; control.step = 'any'; }
      else control.type = 'date';
      control.value = targetFields[key] || '';
      control.required = true;
      control.addEventListener(key === 'urgency' ? 'change' : 'input', () => { targetFields[key] = control.value; });
      host.append(field(spec.label, control)); controls.push([spec,control]);
    }
    return {validate() {
      if (blockers.length) { blockers[0].focus(); return false; }
      if (!validateRecipient()) return false;
      for (const [spec, control] of controls) {
        if (requirementPresent(spec, fields)) continue;
        control.value = ''; control.reportValidity(); return false;
      }
      return true;
    }};
  }
  function updateRequiredFields() {
    const specs=readinessSpecs('issue'),host=root();
    if(!host)return;
    host.querySelectorAll('.commercial-required-label').forEach(label=>label.classList.remove('commercial-required-label'));
    const required=new Set(specs.map(spec=>requirementControl(spec.path)));
    host.querySelectorAll('[data-commercial-required]').forEach(control=>{control.removeAttribute('aria-required');control.removeAttribute('data-commercial-required');if('required' in control)control.required=false;if(!required.has(control)){control.removeAttribute('aria-invalid');control.classList.remove('commercial-requirement-invalid');}});
    for(const spec of specs) {
      const control=requirementControl(spec.path);if(!control)continue;
      control.setAttribute('data-commercial-required','true');
      if(control.matches('input,textarea,select,[role=textbox]'))control.setAttribute('aria-required','true');
      if('required' in control)control.required=true;
      if(requirementPresent(spec)) {control.removeAttribute('aria-invalid');control.classList.remove('commercial-requirement-invalid');}
      const label=control.closest('.field')?.querySelector(':scope > span') || control.closest('details.commercial-rich')?.querySelector('summary');
      label?.classList.add('commercial-required-label');
    }
    for (const control of host.querySelectorAll('[data-signing-required]')) {
      control.required=true;
      control.setAttribute('aria-required','true');
      control.closest('.field')?.querySelector(':scope > span')?.classList.add('commercial-required-label');
    }
  }
  function validateReadiness(action) {
    const price = root()?.querySelector('[data-invoice-price]:invalid');
    if (price) {
      price.focus();
      throw new Error('Enter a valid invoice unit price.');
    }
    // Work Order completeness governs signing. Saving or exporting a partial
    // order uses the stage confirmed by the server.
    if (state.editor.document.kind === 'work_order') {
      const cost = root()?.querySelector('[data-order-cost]');
      if (cost?.validity.patternMismatch) {
        cost.focus();
        throw new Error('Enter a valid estimated cost with up to two decimal places.');
      }
      return;
    }
    const missing=readinessSpecs(action).filter(spec=>!requirementPresent(spec));
    if(!missing.length)return;
    for(const spec of missing) {
      const control=requirementControl(spec.path);if(!control)continue;
      control.setAttribute('aria-invalid','true');control.classList.add('commercial-requirement-invalid');
      const details=control.closest('details');if(details)details.open=true;
    }
    const first=requirementControl(missing[0].path),focus=first?.matches('input,textarea,select,[contenteditable=true]')?first:first?.querySelector('button,input,textarea,select');
    focus?.focus();
    const args=[window.CeasefireI18n?.translate(names[state.kind]) || names[state.kind],missing.map(spec=>window.CeasefireI18n?.translate(spec.label) || spec.label).join(', ')];
    const source='Complete required {0} fields: {1}.';
    throw new Error(window.CeasefireI18n?.translate(source,args) || source.replace(/\{(\d+)\}/g,(_,index)=>args[index]));
  }
  function positionCardMenu(menu) {
    if (!menu.open) return;
    const panel = menu.querySelector(".commercial-menu-options");
    const rect = menu.querySelector("summary").getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth) { menu.open=false; return; }
    panel.style.left = `${Math.max(8, Math.min(innerWidth - panel.offsetWidth - 8, rect.right - panel.offsetWidth))}px`;
    panel.style.top = `${rect.bottom + panel.offsetHeight + 12 <= innerHeight ? rect.bottom + 6 : Math.max(8, rect.top - panel.offsetHeight - 6)}px`;
  }
  function changed() {
    state.changed = true;
    window.CeasefireProject?.changed?.();
  }
  async function request(action, body) {
    const issueHeaders = ['issue', 'saved-issue'].includes(action) ? window.CeasefireTheme?.downloadHeaders() : {};
    const response = await fetch(`/api/commercial/${action}`, body === undefined ? {
      cache: "no-store"
    } : {
      method: "POST",
      headers: {
        "Content-Type": "application/json", ...issueHeaders
      },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error || "The commercial document request failed.");
      error.status = response.status; error.code = result.code; throw error;
    }
    return result;
  }
  function acceptRateDefaults(value) {
    if (!value || !Number.isInteger(value.version) || value.version < 1 || !value.rates ||
        rateKeys.some(key => typeof value.rates[key] !== "string")) throw new Error("Rate defaults could not be confirmed.");
    if (rateDefaults.version !== null && value.version < rateDefaults.version) throw new Error("Rate defaults changed while loading. Retry your changes.");
    rateDefaults.version = value.version; rateDefaults.rates = {...value.rates};
  }
  function rateDefaultsNotice() {
    for (const status of document.querySelectorAll(".commercial-rate-defaults-status")) {
      const invalid = status.closest(".commercial-rate-schedule")?.querySelector('[data-rate-invalid="true"]');
      const failed = Boolean(rateDefaults.error && rateDefaults.pending.size);
      const source = invalid ? "Enter a rate between zero and one billion with at most six decimal places."
        : failed ? (rateDefaults.error.status === 409
          ? "Rate defaults changed in another window. Retry to use your entered rates for new documents."
          : "Rate defaults could not be saved. Your values are kept; retry to remember them.")
        : rateDefaults.pending.size || rateDefaults.saving ? "Remembering rates…"
        : rateDefaults.remembered ? "Rates remembered for new documents." : "Rate changes are remembered for new documents.";
      status.classList.toggle("error", Boolean(invalid || failed));
      if (window.CeasefireI18n) window.CeasefireI18n.text(status, source); else status.textContent = source;
      const retry = status.parentElement.querySelector(".commercial-rate-defaults-retry");
      if (retry) { retry.hidden = !failed; retry.disabled = Boolean(rateDefaults.saving || rateDefaults.loading); }
    }
  }
  async function loadRateDefaults(force = false) {
    if (rateDefaults.loading) await rateDefaults.loading;
    if (!force && rateDefaults.version !== null) return;
    rateDefaults.loading = request("rate-defaults").then(acceptRateDefaults);
    try { await rateDefaults.loading; } finally { rateDefaults.loading = null; rateDefaultsNotice(); }
  }
  async function flushRateDefaults({retry = false} = {}) {
    if (rateDefaults.timer) { clearTimeout(rateDefaults.timer); rateDefaults.timer = null; }
    if (rateDefaults.saving) { await rateDefaults.saving; return flushRateDefaults({retry}); }
    if (!rateDefaults.pending.size) return;
    if (rateDefaults.error && !retry) throw rateDefaults.error;
    rateDefaults.saving = (async () => {
      try {
        await loadRateDefaults(retry);
        const changes = Object.fromEntries(rateDefaults.pending);
        if (!Object.keys(changes).length) return;
        const saved = await request("rate-defaults", {expected_version:rateDefaults.version, rates:changes});
        acceptRateDefaults(saved); rateDefaults.error = null;
        for (const [key, value] of Object.entries(changes)) if (rateDefaults.pending.get(key) === value) rateDefaults.pending.delete(key);
        rateDefaults.remembered = !rateDefaults.pending.size;
      } catch (error) { rateDefaults.error = error; throw error; }
      finally { rateDefaults.saving = null; rateDefaultsNotice(); }
    })();
    rateDefaultsNotice();
    await rateDefaults.saving;
    if (rateDefaults.pending.size) await flushRateDefaults();
  }
  function rememberRate(key, value, control) {
    // Incomplete document rates do not replace valid remembered defaults.
    if(value.trim()==='') {control.dataset.rateInvalid='false';rateDefaults.pending.delete(key);rateDefaultsNotice();return;}
    const match = value.trim().match(/^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i), number = Number(value);
    const exponent = match ? Number(match[4] || 0) - (match[3] || "").length : -Infinity;
    const valid = value.trim() !== "" && match && (match[2] || match[3]) && Number.isFinite(number) && number >= 0 && number <= 1e9 && exponent >= -6 && exponent <= 9;
    control.dataset.rateInvalid = String(!valid);
    if (!valid) { rateDefaults.pending.delete(key); rateDefaultsNotice(); return; }
    rateDefaults.pending.set(key, value); rateDefaults.remembered = false;
    if (rateDefaults.timer) clearTimeout(rateDefaults.timer);
    rateDefaults.timer = setTimeout(() => { rateDefaults.timer = null; void flushRateDefaults().catch(() => {}); }, 300);
    rateDefaultsNotice();
  }
  const linkedIds = lines => lines.map(line => line.estimate_id).filter(Boolean);
  const sourceFor = card => card.source_file ? {file_id: card.source_file, revision: card.source_revision} : null;
  const cardKey = card => [card.source_file || "", card.id].join("/");
  async function documentRequest(action, body, source) {
    if (!source) return request(action, body);
    const {workspace_id, estimates, active_estimate_id, ...fields} = body;
    if (source.file_id.startsWith("local-") && source.documentId) fields.context_id = source.documentId;
    const response = await request("saved-" + action, {...fields, source: {file_id: source.file_id, revision: source.revision}});
    if (!["derive", "defaults", "purchase-order-defaults", "invoice-defaults"].includes(action)) source.revision = response.revision;
    return response.result;
  }
  function today() {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Australia/Sydney",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date());
    const values = Object.fromEntries(parts.map(item => [item.type, item.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }
  function scaledDecimal(value) {
    const match = String(value).trim().match(/^([+-]?)(\d*)(?:\.(\d*))?(?:e([+-]?\d+))?$/i);
    if (!match || !(match[2] || match[3])) return 0n;
    const fraction = match[3] || "";
    const power = 6 + Number(match[4] || 0) - fraction.length;
    if (!Number.isInteger(power) || Math.abs(power) > 24) return 0n;
    let amount = BigInt((match[2] || "0") + fraction);
    amount = power >= 0 ? amount * 10n ** BigInt(power) : amount / 10n ** BigInt(-power);
    return match[1] === "-" ? -amount : amount;
  }
  function roundFraction(amount, divisor) {
    const negative = amount < 0n;
    const rounded = ((negative ? -amount : amount) + divisor / 2n) / divisor;
    return negative ? -rounded : rounded;
  }
  function summary(fields) {
    const rows = fields.invoice ? fields.invoice.rows.map(row => {
      const base = scaledDecimal(row.quantity) * scaledDecimal(row.unit_price);
      if (!Object.hasOwn(row, "claimed_percent")) return roundFraction(base, 10000000000n);
      const prior = scaledDecimal(row.previous_percent);
      return roundFraction(base * (prior + scaledDecimal(row.claimed_percent)), 10n ** 18n)
        - roundFraction(base * prior, 10n ** 18n);
    }) : fields.lines.map(line => roundFraction(scaledDecimal(line.quantity) * scaledDecimal(line.unit_price), 10000000000n));
    const subtotal = rows.reduce((sum, value) => sum + value, 0n);
    const gstPercent = Math.round(window.ClassifireCurrency.gstRate(fields.currency || 'AUD') * 100);
    const gst = roundFraction(subtotal * BigInt(gstPercent), 100n);
    return {
      rows,
      subtotal,
      gst,
      total: subtotal + gst,
      gstPercent,
      money: value => money(value, fields.currency)
    };
  }
  function money(value, currency = "AUD") {
    const amount = value < 0n ? -value : value;
    return `${value < 0n ? "-" : ""}${currency === 'NZD' ? 'NZ$' : '$'}${(amount / 100n).toLocaleString("en-AU")}.${String(amount % 100n).padStart(2, "0")}`;
  }
  function shell(title) {
    const host = root();
    host.replaceChildren();
    const heading = node("div", "page-heading workspace-title-row");
    heading.append(uiNode("h1", "workspace-title-accent", title));
    host.append(heading);
    const notice = node("p", "commercial-message message");
    notice.setAttribute("role", "status");
    notice.hidden = true;
    host.append(notice);
    window.CeasefireProject?.refreshPages?.();
    return host;
  }
  async function load(revision = ++state.revision, refresh = false, workspaceOnly = false) {
    const workspace = state.workspace;
    const scope = boardScope(workspace);
    const current = () => revision === state.revision && workspace === state.workspace && workspace === currentWorkspace() && scope === boardScope(workspace);
    async function readRegister(scope) {
      const query = new URLSearchParams();
      if (scope) query.set("workspace", scope);
      if (refresh) query.set("refresh", "1");
      let page;
      do {
        page = await request("register" + (query.size ? "?" + query : ""));
        query.delete("refresh");
        if (!current()) return null;
      } while (page.scan_pending);
      return page;
    }
    let result, register;
    let registerOnly = !workspaceOnly && state.model?.registerOnly && state.model.workspace_id === workspace;
    if (!registerOnly) {
      try {
        result = await request(`state?workspace=${encodeURIComponent(workspace)}&compact=1`);
        if (!current()) return false;
        result.snapshot.documents = result.documents.map(doc => {
          if (!Object.hasOwn(doc, "grand_total")) return doc;
          const {grand_total, workflow_status, ...record} = doc;
          if (workflow_status) record.status = workflow_status;
          return record;
        });
        if (workspaceOnly) {
          Object.assign(state.model, result);
          return true;
        }
        register = await readRegister(workspace);
      } catch (error) {
        if (!current()) return false;
        if (workspaceOnly || error.code !== "project_workspace_unavailable") throw error;
        registerOnly = true;
      }
    }
    if (registerOnly) {
      register = await readRegister(null);
      if (!register) return false;
      // The file register supplies its own revision-bound document actions.
      // Keep the open estimate and expired token intact until the user reopens it.
      result = {registerOnly:true, workspace_id:workspace,
        snapshot:state.model?.workspace_id === workspace ? state.model.snapshot : undefined,
        documents:[], statuses:register.statuses,
        requirements:register.requirements, signature_section_inputs:register.signature_section_inputs, quote_totals:{}, quote_rows:{}};
    }
    if (!register || !current()) return false;
    if (result.registerOnly) {
      state.savedCards = register.documents;
    } else {
      const active = window.CeasefireProject?.context?.();
      const diskRevision = register.revisions?.[active?.project_path];
      result.activeFileChanged = Boolean(diskRevision && active?.project_revision && diskRevision !== active.project_revision);
      state.savedCards = register.documents.filter(card => card.source_path
        ? card.source_path !== active?.project_path || result.activeFileChanged
        : !card.current_workspace);
      result.localBillingSources = new Map(register.documents.filter(card=>card.unfiled && card.current_workspace && ['work_order','invoice'].includes(card.kind))
                                            .map(card=>[card.id,sourceFor(card)]));
    }
    result.unavailableProjects = register.error_count;
    result.unavailableSources = register.unavailable_sources || [];
    state.model = result;
    if (scope !== state.boardScope) invoiceSelection.clear();
    state.boardScope = scope;
    return true;
  }
  let leavingEditor = null, linkedNavigation = false;
  function leaveEditor() {
    // The user may select another board just after confirming discard. Let
    // that navigation finish when the pending board refresh completes.
    if (leavingEditor) return state.busy ? leavingEditor : Promise.resolve(false);
    if (state.busy) return Promise.resolve(false);
    leavingEditor = finishLeavingEditor().finally(() => { leavingEditor = null; });
    return leavingEditor;
  }
  async function finishLeavingEditor() {
    const editor = state.editor;
    if (state.dirty || editor?.panels?.activityDirty?.()) {
      const label = names[state.kind].toLowerCase();
      const discard = await window.CeasefireDialogs.confirm(`Discard the current ${label}?`, "", "Yes", "Cancel");
      if (editor !== state.editor || state.busy) return false;
      if (!discard) {
        window.CeasefireDialogs.message("Save or discard the current commercial document edit before changing views.", true);
        return false;
      }
    }
    if (rateDefaults.pending.size || rateDefaults.saving) {
      state.busy = true; setDisabled(true);
      try { await flushRateDefaults(); }
      catch (error) { message(error.message, true); return false; }
      finally { state.busy = false; setDisabled(false); }
    }
    if (editor?.refreshBoard) {
      // A saved-file edit changes its revision for every card from that file.
      // Read the register before exposing actions bound to an outdated revision.
      const source = editor.source;
      const hasCurrentSource = !source || state.savedCards.some(card =>
        card.source_file === source.file_id && card.source_revision === source.revision);
      if (hasCurrentSource && state.model && state.boardScope === boardScope(currentWorkspace())) {
        // Discard, if needed, has already been confirmed. Show the board
        // immediately while its owner-file revisions are rechecked.
        state.dirty = false;
        const opening = activate(state.kind);
        window.CeasefireProject?.changed?.();
        return opening;
      }
      const host = root();
      state.busy = true;
      host.inert = true;
      try {
        if (!await load() || editor !== state.editor) return false;
      } catch (error) {
        message(error.message, true);
        return false;
      } finally {
        host.inert = false;
        state.busy = false;
      }
    }
    renderBoard();
    window.CeasefireProject?.changed?.();
    return true;
  }
  async function activate(kind, draftOwner = null) {
    if (!names[kind]) return false;
    if (state.busy || (state.dirty && !await leaveEditor())) return false;
    const revision = ++state.revision;
    const context = window.CeasefireProject?.runtimeContext?.();
    state.kind = kind;
    if (!root()) return false;
    if (kind === "quote" || kind === "work_order") window.CeasefireButtonSounds?.prepareQuote?.();
    shell(names[kind] + "s");
    let cached = false;
    try {
      const workspace = currentWorkspace() || (await window.CeasefireCertification.projectWorkspace()).workspace_id;
      if (revision !== state.revision || context !== window.CeasefireProject?.runtimeContext?.() || workspace !== currentWorkspace()) return false;
      if (workspace !== state.workspace) {
        resetRegisterPages();
        state.workspace = workspace;
        state.model = null;
        state.editor = null;
        state.changed = false;
      }
      cached = Boolean(state.model) && state.boardScope === boardScope(workspace)
        && (!window.ClassifireAccess?.enabled || window.ClassifireAccess.can("view"));
      if (cached) renderBoard();
      else {
        if (state.editor) window.ClassifireDashboardNavigation?.recordClosed(...dashboardRecord(state.editor));
        clearPricingPickers();
        state.editor = null; state.model = null; state.savedCards = [];
      }
      message(cached ? "Refreshing records…" : "Loading records…", false, {silent:true});
      if (await load(revision, !cached)) {
        if (!cached || !state.editor) {
          if (cached && root().querySelector(".commercial-list")) {
            renderCards({refreshNotices:true});
          } else renderBoard();
        }
        if (draftOwner) {
          await window.ClassifireAccess?.ready;
          if (draftOwner.context === window.CeasefireProject?.runtimeContext?.() && draftOwner.workspace === currentWorkspace()
              && draftOwner.actor === window.ClassifireAccess?.user?.id && revision === state.revision
              && !root().closest('.view').hidden) await openNew();
        }
        return revision === state.revision;
      }
      return false;
    } catch (error) {
      if (revision === state.revision && context === window.CeasefireProject?.runtimeContext?.()) {
        const denied = [401, 403].includes(error.status);
        if (denied) {
          ++state.revision;
          clearPricingPickers();
          if (state.editor) window.ClassifireDashboardNavigation?.recordClosed(...dashboardRecord(state.editor));
          state.editor = null;
          state.model = null; state.savedCards = []; state.boardScope = null;
          shell(names[kind] + "s");
          cached = false;
        } else if (state.editor) return false;
        const detail = cached ? window.CeasefireI18n?.translate("Showing the last available records. {0}", [error.message])
          || "Showing the last available records. " + error.message : error.message;
        message(detail, true);
      }
      return false;
    }
  }
  const dashboardSources = {quote:"quotes",work_order:"work_orders",purchase_order:"purchase_orders",invoice:"invoices"};
  function dashboardRecord(editor) {
    return [dashboardSources[editor.document.kind],editor.document.id,editor.source?.file_id];
  }
  function renderBoard() {
    if (state.editor) window.ClassifireDashboardNavigation?.recordClosed(...dashboardRecord(state.editor));
    clearPricingPickers();
    state.editor = null;
    state.dirty = false;
    const host = shell(names[state.kind] + "s"),
      controls = node("div", "commercial-controls");
    const search = node("input");
    search.type = "search";
    search.value = state.search;
    search.addEventListener("input", () => {
      state.search = search.value;
      resetRegisterPages();
      renderCards();
    });
    search.placeholder = "Document, client, project or reference…";
    window.CeasefireI18n?.attr(search, "placeholder", "Document, client, project or reference…");
    controls.append(field("Search documents", search));
    const sort = select(["Most recently saved", "Oldest saved first", "Document name A–Z", "Follow up due"], state.sort, value => {
      state.sort = value;
      resetRegisterPages();
      state.dirty = false;
      renderCards();
    }, false);
    for (const option of sort.options) window.CeasefireI18n?.text(option, option.value);
    const sortField = field("Sort by", sort);
    sort.addEventListener("change", () => { state.dirty = false; });
    sortField.classList.add("commercial-sort");
    const create=addButton("New " + names[state.kind], () => openNew());create.classList.add('add-icon-action');
    const access=window.ClassifireAccess;
    if(access){create.disabled=true;void access.ready.then(()=>{if(create.isConnected)create.disabled=state.busy || !access.can('edit');});}
    controls.append(sortField, create);
    const columns = node("details", "commercial-columns-menu");
    columns.append(uiNode("summary", "button secondary", "Columns ▾"));
    const columnOptions = node("div", "commercial-menu-options");
    for (const status of state.model.statuses[state.kind]) {
      const label = node("label", "commercial-check"),
        checkbox = node("input");
      checkbox.type = "checkbox";
      checkbox.checked = !state.hidden.has(status);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) state.hidden.delete(status);else state.hidden.add(status);
        resetRegisterPages();
        renderCards();
      });
      label.append(checkbox, statusLabel("span", status));
      columnOptions.append(label);
    }
    columns.append(columnOptions);
    controls.append(window.ClassifireDocumentBoard.viewPicker(state.kind, renderCards), columns);
    const list = node("section", "card commercial-list"), board = node("div", "commercial-board project-kanban");
    board.addEventListener("pointerdown", holdCardForGesture);
    list.append(controls, node("p", "helper commercial-match-count"), board,
      node("div", "commercial-list-pagination"));
    if (state.kind === "invoice") {
      const selected = node("output", "commercial-invoice-selected-total");
      selected.hidden = true;
      list.querySelector(".commercial-board").before(selected);
    }
    refreshSourceNotice(list);
    host.append(list);
    renderCards();
    window.CeasefireProject?.refreshPages?.();
    boardMessage();
  }
  function boardMessage() {
    message(state.model.unavailableProjects ? "Some linked project files could not be read. See Projects for details." : "", Boolean(state.model.unavailableProjects));
  }
  function refreshSourceNotice(list) {
    list.querySelector(".commercial-source-notice")?.remove();
    if (state.model.unavailableSources?.length) {
      const notice = node("section","commercial-source-notice");
      notice.append(uiNode("h2","","Unavailable project files"));
      const missing = node("ul");
      for (const source of state.model.unavailableSources) {
        const description = source.path
          ? `${source.title} — the saved file could not be read at ${source.path}`
          : `${source.title} — CLASSIFIRE has issued document history for this project but has no current saved file for it.`;
        const item = node("li", "", description);
        if (source.id && !state.model.registerOnly) {
          const ignore = uiButton("Ignore deleted project", async () => {
          if (state.busy) return;
          const accepted = await window.CeasefireDialogs.confirm("Ignore project source", "Stop looking for this project's saved file and hide its unavailable-file notice? Issued document history is retained.", "Yes", "Cancel");
          if (!accepted) return;
          state.busy = true;
          try {
            await request("ignore-source", {workspace_id: state.workspace, id: source.id});
            if (await load()) {
              renderBoard(); message("Project source ignored.");
              const notice = root().querySelector(".commercial-message");
              if (notice?.firstChild) window.CeasefireI18n?.text(notice.firstChild, "Project source ignored.");
              const undo = uiButton("Undo", async () => {
                try {
                  await request("restore-source", {workspace_id: state.workspace, id: source.id});
                  if (await load()) renderBoard();
                } catch (error) { message(error.message, true); }
              });
              undo.setAttribute("data-i18n", "Undo");
              notice?.append(undo);
            }
          } catch (error) { message(error.message, true); }
          finally { state.busy = false; }
          });
          ignore.setAttribute("data-i18n", "Ignore deleted project");
          item.append(ignore);
        }
        missing.append(item);
      }
      notice.append(missing,uiNode("p","","To show its current documents, use Projects → Load to open the project's .cf.json file, or link the folder containing it."));
      list.insertBefore(notice,list.querySelector(".commercial-board"));
    }
  }
  function projectDetailsSnapshot(source = null) {
    return copy(source ? source.projectDetails || {} : window.CeasefireProject?.details?.() || {});
  }
  function commercialProjectDetails(source = null) {
    const details = projectDetailsSnapshot(source);
    return {project_no:details.project_no || "", client:details.client || "", site_address:details.site_address || "",
      contact:details.contact_name || "", phone:details.contact_phone || "", email:details.contact_email || ""};
  }
  function refreshQuoteIdentifiers() {
    const editor = state.editor;
    if (editor?.document.kind !== "quote") return;
    const owner = root()?.querySelector('[data-quote-project]');
    if (owner) {
      // The source is already bound by saved-open, or by the active workspace.
      // A historic unfiled quote must not acquire the current tab's Project.
      const linked = editor.source ? editor.source.createdProject === true
        : window.CeasefireProject?.hasCreatedProject?.() === true;
      const details = linked ? projectDetailsSnapshot(editor.source) : {};
      owner.value = window.ClassifireDocumentBoard.linkedRecordLabel(details.project_no, details);
      owner.title = owner.value;
    }
    const number = root()?.querySelector('[data-quote-reference]');
    if (number) number.value = documentReference(editor.document) || '';
  }
  const recipientNames = ["client", "contact", "phone", "email"];
  const recipientDirectory = ["account_id", "contact_id", "billing_address", "abn_acn"];
  function copyQuoteRecipient(fields, quote) {
    fields.currency = quote.fields.currency || "AUD";
    for (const key of [...recipientNames, ...recipientDirectory]) fields.details[key] = quote.fields.details[key] || "";
  }
  function invoiceDetailsLocked(doc) {
    return doc.kind === "invoice" && (doc.workflow_status || doc.status) !== "Draft";
  }
  function applyProjectDetails(fields, details, doc) {
    if (invoiceDetailsLocked(doc)) return;
    const keep = Object.hasOwn(fields.details, "account_id") ? recipientNames : fields.detail_overrides || [];
    for (const [key, value] of Object.entries(details)) {
      if (key === "site_address" || !keep.includes(key)) fields.details[key] = value;
    }
  }
  function refreshEditorProjectDetails() {
    const editor=state.editor;if(!editor)return;
    const lockedNumber=boundWorkOrderProjectNumber(editor);
    applyProjectDetails(editor.document.fields,commercialProjectDetails(editor.source),editor.document);
    if(lockedNumber)editor.document.fields.details.project_no=lockedNumber;
    root()?.querySelectorAll('[data-project-detail]').forEach(control=>control.value=editor.document.fields.details[control.dataset.projectDetail] || '');
    refreshQuoteIdentifiers();
    editor.panels?.refreshProjectDetails(projectDetailsSnapshot(editor.source));
  }
  function assignDocumentRecipient(fields, values, project) {
    if (!Object.hasOwn(fields.details, "account_id")) {
      const sameCompany = fields.details.client === project.client;
      for (const key of recipientDirectory) fields.details[key] = sameCompany ? project[key] || "" : "";
      if (fields.details.contact !== project.contact_name) fields.details.contact_id = "";
    }
    for (const key of [...recipientNames, ...recipientDirectory]) {
      if (Object.hasOwn(values, key)) fields.details[key] = String(values[key] ?? "");
    }
  }
  function editDocumentDetails(fields, values) {
    const editor = state.editor;
    assignDocumentRecipient(fields, values, projectDetailsSnapshot(editor.source));
    editor.recipientEdited = true;
    refreshEditorProjectDetails();
    editor.refreshClaimClient?.();
    markDirty();
  }
  function boundWorkOrderProjectNumber(editor) {
    const doc=editor.document;
    if(doc.kind!=='work_order')return '';
    const related=editor.source?.related || state.model.documents;
    const stored=related.find(item=>item.id===doc.id && item.kind==='work_order');
    if(stored?.fields.details.project_no && (stored.fields.order.work_order_reference || stored.fields.order.quote_id))return stored.fields.details.project_no;
    const quote=related.find(item=>item.id===doc.fields.order.quote_id && item.kind==='quote');
    return quote?.fields.details.project_no || (doc.fields.order.work_order_reference ? doc.fields.details.project_no : '');
  }
  function openFollowUp(card, trigger) {
    if (state.busy || state.cardIntent || state.editor) return;
    const workspace=state.workspace, kind=state.kind, source=sourceFor(card);
    const context=window.CeasefireProject?.runtimeContext?.(), actor=window.ClassifireAccess?.user?.id;
    const current=()=>kind===state.kind && !state.editor && workspace===state.workspace && workspace===currentWorkspace()
      && context===window.CeasefireProject?.runtimeContext?.() && actor===window.ClassifireAccess?.user?.id;
    const assertCurrent=()=>{if(!current())throw new Error("This commercial document changed. Reopen it before saving.");};
    let committed;
    return window.ClassifireFollowUpActions.openDialog({
      trigger, recordName:documentTitle(card), readOnly:Boolean(window.ClassifireAccess && !window.ClassifireAccess.can('edit')),
      async load() {
        assertCurrent();
        const query=new URLSearchParams(source ? {file:source.file_id,revision:source.revision,document:card.id} : {workspace,document:card.id});
        const data=await request('follow-up?'+query);
        assertCurrent(); return data;
      },
      async save(actions, loaded) {
        assertCurrent();
        if(state.busy || state.cardIntent)throw new Error("Finish the current document operation first.");
        state.busy=true;
        try {
          if(!source)await window.CeasefireProjectPane?.beforeProjectSave?.();
          assertCurrent();
          const fingerprint=JSON.stringify(actions);
          if(!committed || committed.fingerprint!==fingerprint) {
            const saved=await documentRequest('follow-up',{workspace_id:workspace,id:card.id,
              version:committed?.version || loaded.version, follow_up_actions:actions},source);
            committed={fingerprint, version:saved.version};
            if(!source)changed();
          }
          if(!source) {
            if(!await load(state.revision,false,true))throw new Error("This commercial document changed. Reopen it before saving.");
            assertCurrent(); await saveActiveProject();
          }
        } finally {state.busy=false;}
      },
      async onSaved() {if(current() && await load())renderCards();},
      restoreFocus() {
        const owningCard=[...root().querySelectorAll('.commercial-card')].find(item=>item.dataset.cardKey===cardKey(card));
        return owningCard?.querySelector('.board-follow-up-due:not([hidden])') || owningCard?.querySelector('.project-title-button');
      }
    });
  }
  function pendingFollowUpDate(doc) {
    return doc.pending_follow_up_date ?? doc.follow_up?.actions?.reduce((earliest, action) =>
      !action.status && action.follow_up_date && (!earliest || action.follow_up_date < earliest) ? action.follow_up_date : earliest, '');
  }
  window.addEventListener('classifire:currency-changed', () => { if (state.model && !state.editor) renderCards(); });
  window.addEventListener('classifire:follow-up-day-changed', async () => {
    if (!state.model || state.editor || !root()?.querySelector(".commercial-board")) return;
    if (state.kind === 'invoice' && !state.busy && !state.cardIntent) {
      try { if (await load() && !state.editor) renderCards(); }
      catch (error) { message(error.message, true); }
    } else if (state.sort === "Follow up due") renderCards();
  });
  let cardGesture = null;
  function holdCardForGesture(event) {
    if (event.button !== 0 || !event.isPrimary || !event.target.closest(".commercial-card[draggable=true]")) return;
    cardGesture?.finish();
    const board = event.currentTarget, pointerId = event.pointerId;
    const listeners = new AbortController(), options = {signal:listeners.signal};
    const gesture = {board, redraw:false, refreshNotices:false, finish};
    cardGesture = gesture;
    let dragging = false;
    // Native drag sends pointercancel after dragstart. The source and the drop
    // column must both stay attached until the subsequent drop and dragend.
    board.addEventListener("dragstart", e => { dragging = !e.defaultPrevented; }, options);
    window.addEventListener("pointercancel", e => { if (e.pointerId === pointerId && !dragging) finish(); }, options);
    window.addEventListener("pointerup", e => { if (e.pointerId === pointerId) finish(); }, options);
    window.addEventListener("dragend", finish, options);
    window.addEventListener("blur", finish, options);
    function finish() {
      listeners.abort();
      cardGesture = null;
      if (gesture.redraw) requestAnimationFrame(() => {
        if (board === root()?.querySelector(".commercial-board")) renderCards({refreshNotices:gesture.refreshNotices});
      });
    }
  }
  function renderCards({refreshNotices = false} = {}) {
    const board = root()?.querySelector(".commercial-board");
    if (!board) return;
    if (cardGesture?.board === board) {
      cardGesture.redraw = true;
      cardGesture.refreshNotices ||= refreshNotices;
      return;
    }
    if (refreshNotices) {
      // Both notices are above the columns and can move the drop target.
      refreshSourceNotice(board.closest(".commercial-list"));
      // A move can report its outcome while the cached board refreshes.
      if (root().querySelector(".commercial-message")?.hasAttribute("data-notification-silent")) boardMessage();
    }
    // A cached register can refresh while its user is choosing a card action.
    const openMenu = refreshNotices ? board.querySelector('.commercial-card-menu[open]') : null;
    const openCardKey = openMenu?.closest('[data-card-key]')?.dataset.cardKey;
    const restoreMenuFocus = openMenu && openMenu.querySelector('summary') === document.activeElement;
    board.replaceChildren();
    let all = state.model.documents.filter(document => document.kind === state.kind);
    {
      const details = commercialProjectDetails();
      const local = state.model.activeFileChanged ? [] : all.map(card => {
        const fields = {...card.fields, details: {...card.fields.details}};
        applyProjectDetails(fields, details, card);
        return {...card, fields};
      });
      all = local.concat(state.savedCards.filter(card => card.kind === state.kind));
    }
    const cardInfo = doc => {
      const fields = doc.fields, details = fields.details, order = fields.order;
      const po = doc.kind === "purchase_order", wo = doc.kind === "work_order";
      const number = documentReference(doc);
      const latest = doc.latest_follow_up || doc.follow_up?.actions?.findLast(row => !row.removed && row.status !== "Canceled");
      const cost = wo ? order.estimated_cost || (fields.estimated_cost_cleared ? '' : doc.grand_total || state.model.quote_totals?.[order.quote_id]?.[order.quote_reference]) || "" : doc.grand_total;
      const grand = cost == null ? money(summary(fields).total, fields.currency)
        : cost && Number.isFinite(Number(cost)) ? window.ClassifireCurrency.format(Number(cost), fields.currency || "AUD") : cost;
      return [
        [po ? "Supplier" : "Client", po ? order.supplier : details.client],
        ...(wo ? [["Subject", order.subject]] : []),
        ["Contact", po ? order.supplier_contact : details.contact],
        ["Address", details.site_address],
        [po ? "PO No." : wo ? "WO No." : doc.kind === "invoice" ? "Invoice No." : "Quote No.", number], ["Total", grand],
        ...(doc.kind === "invoice" ? [["Total Due", money(invoiceBalance(doc), doc.fields.currency)]] : []),
        ...(latest ? [["Next action",latest.next_action],["Follow-up date",window.ClassifireDates.date(latest.follow_up_date)]] : []),
        ["Updated", window.ClassifireDates.dateTime(doc.updated_at,{seconds:false})]
      ];
    };
    const search = state.search.toLowerCase();
    const documents = search ? all.filter(doc =>
      [documentTitle(doc), doc.fields.title, doc.fields.details.project_no, ...cardInfo(doc).map(pair=>pair[1])]
        .join(" ").toLowerCase().includes(search)
    ) : all;
    const dueOnly = state.sort === "Follow up due";
    root().querySelector(".commercial-columns-menu").hidden = dueOnly;
    const visible = dueOnly ? window.ClassifireDocumentBoard.followUpsDue(documents, pendingFollowUpDate)
      : documents.filter(doc => !state.hidden.has(doc.status)).sort((a, b) => state.sort === "Document name A–Z"
      ? documentTitle(a).localeCompare(documentTitle(b), "en", {numeric:true}) || a.id.localeCompare(b.id)
      : (state.sort === "Oldest saved first" ? 1 : -1) * a.updated_at.localeCompare(b.updated_at) || a.id.localeCompare(b.id));
    if (!registerPagers.has(state.kind)) {
      registerPagers.set(state.kind, window.ClassifirePagination.create(registerKeys[state.kind]));
    }
    const pager = registerPagers.get(state.kind);
    const {start, end} = pager.range(visible.length);
    const page = visible.slice(start, end);
    root().querySelector(".commercial-list-pagination").replaceChildren(pager.render(visible.length, renderCards));
    const matchCount = root().querySelector(".commercial-match-count");
    if (window.CeasefireI18n) window.CeasefireI18n.text(matchCount, "{0} matching documents · {1} found", [visible.length, all.length]);
    else matchCount.textContent = `${visible.length} matching documents · ${all.length} found`;
    const layouts = window.ClassifireDocumentBoard, table = layouts.viewFor(state.kind) === 'table';
    board.classList.toggle('project-kanban', !table);
    const selectedTotal = root().querySelector(".commercial-invoice-selected-total");
    function invoiceBalance(doc) {
      const total = doc.grand_total == null ? summary(doc.fields).total : roundFraction(scaledDecimal(doc.grand_total), 10000n);
      const payments = doc.fields.invoice?.payments ?? doc.statement?.payments ?? [];
      const paid = payments.reduce((sum, payment) => sum + scaledDecimal(payment.amount) / 10000n, 0n);
      return window.ClassifireInvoices.amountDue(doc.status, total, paid);
    }
    function writeInvoiceTotal(output, docs, selected) {
      const balances = new Map();
      for (const doc of docs) {
        const currency = doc.fields.currency || "AUD";
        balances.set(currency, (balances.get(currency) || 0n) + invoiceBalance(doc));
      }
      if (!balances.size) balances.set(window.ClassifireCurrency.code, 0n);
      const value = [...balances].sort(([a], [b]) => a.localeCompare(b))
        .map(([currency, total]) => money(total, currency)).join(" · ");
      const caption = selected ? "Selected total {0}" : "Total {0}";
      output.textContent = caption.replace("{0}",value);
      window.CeasefireI18n?.text(output,caption,[value]);
    }
    function updateSelectedTotal() {
      if (!selectedTotal) return;
      const selected = table ? [] : visible.filter(doc => invoiceSelection.has(cardKey(doc)));
      selectedTotal.hidden = !selected.length;
      if (selected.length) writeInvoiceTotal(selectedTotal, selected, true);
    }
    updateSelectedTotal();
    if (table) {
      const headings = [names[state.kind], 'Status', ...(state.kind === 'work_order' ? ['Subject'] : []),
        state.kind === 'purchase_order' ? 'Supplier' : 'Client', 'Address', 'Total', ...(state.kind === 'invoice' ? ['Total Due'] : []), 'Next action', 'Follow-up date', 'Updated'];
      board.append(layouts.recordTable(headings, page, (doc, row) => {
        row.className = 'commercial-card';
        const info = new Map(cardInfo(doc)), heading = documentHeading(doc, row);
        return [heading, statusLabel('span',doc.status), ...headings.slice(2).map(key => info.get(key))];
      }));
      layouts.refreshFollowUps();
      return;
    }
    for (const status of state.model.statuses[state.kind]) {
      if (!dueOnly && state.hidden.has(status)) continue;
      const column = node("section", "commercial-column project-kanban-column");
      column.dataset.status = status;
      column.setAttribute("aria-label", stageName(status));
      window.CeasefireI18n?.attr(column, "aria-label", stageName(status));
      const matches = page.filter(document => document.status === status);
      const total = visible.filter(document => document.status === status).length;
      const columnHeading = node("div", "project-column-heading");
      columnHeading.append(statusLabel("h2", status), node("span", "status-label", total));
      column.append(columnHeading);
      let updateInvoiceTotal;
      if (state.kind === "invoice") {
        const amount = node("output", "commercial-invoice-column-total");
        const invoices = visible.filter(doc => doc.status === status);
        updateInvoiceTotal = () => {
          const checked = invoices.filter(doc => invoiceSelection.has(cardKey(doc)));
          writeInvoiceTotal(amount, checked.length ? checked : invoices, Boolean(checked.length));
        };
        updateInvoiceTotal();
        column.append(amount);
      }
      column.addEventListener("dragover", event => {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      });
      column.addEventListener("drop", event => {
        event.preventDefault();
        const identity = event.dataTransfer.getData("text/plain");
        const document = documents.find(item => cardKey(item) === identity);
        if (document) void move(document, status);
      });
      for (const document of matches) {
        const card = node("article", "commercial-card project-kanban-card");
        card.draggable = true;
        card.addEventListener("dragstart", event => {
          if (state.busy || event.target.closest("button,select,summary,input")) { event.preventDefault(); return; }
          event.dataTransfer.setData("text/plain", cardKey(document));
          event.dataTransfer.effectAllowed = "move";
        });
        const heading = documentHeading(document, card);
        if (updateInvoiceTotal) {
          const checkbox = node("input", "commercial-invoice-select");
          checkbox.type = "checkbox";
          const key = cardKey(document);
          checkbox.checked = invoiceSelection.has(key);
          checkbox.setAttribute("aria-label", "Include " + documentTitle(document) + " in selected total");
          window.CeasefireI18n?.attr(checkbox,"aria-label","Include {0} in selected total",[documentTitle(document)]);
          checkbox.addEventListener("change", () => {
            if (checkbox.checked) invoiceSelection.add(key);
            else invoiceSelection.delete(key);
            updateInvoiceTotal();
            updateSelectedTotal();
          });
          heading.prepend(checkbox);
        }
        const information = node("dl", "commercial-card-info");
        for (const [label, value] of cardInfo(document)) {
          const term = node("dt", "", label);
          window.CeasefireI18n?.text(term, label);
          information.append(term, node("dd", "", value || "—"));
        }
        card.append(heading, information);
        column.append(card);
      }
      if (!matches.length) {
        const text = total ? "No documents on this page" : "No documents";
        const empty = node("p", "project-column-empty", text);
        window.CeasefireI18n?.text(empty, text);
        column.append(empty);
      }
      board.append(column);
    }
    layouts.refreshFollowUps();
    if (!board.children.length) board.append(uiNode("p", "empty-state", "Choose a column from Columns to show documents."));
    function documentHeading(document, card) {
      card.dataset.documentId = document.id;
      card.dataset.cardKey = cardKey(document);
      const menu = node("details", "commercial-card-menu");
      const toggle = node("summary", "", "▾");
      toggle.setAttribute("aria-label", `Actions for ${documentTitle(document)}`);
      window.CeasefireI18n?.attr(toggle, "aria-label", "Actions for {0}", [documentTitle(document)]);
      const actions = node("div", "commercial-menu-options");
      const options = [["Open", () => openCard(document)], ["Edit", () => openCard(document)], ["Delete", () => remove(document)]];
      if (state.kind === "quote") options.splice(2, 0, ["Create WO", () => openCard(document, true)]);
      if (state.kind === "work_order") options.splice(2, 0, ["Create PO", () => openCard(document, true)]);
      options.push(["Add follow-up", () => openFollowUp(document, toggle)]);
      for (const [label, action] of options) {
        const control = button(label, () => { menu.open = false; if (!state.busy) action(); });
        window.CeasefireI18n?.text(control, label);
        control.className = "text-button";
        if (label === "Add follow-up") control.disabled = Boolean(window.ClassifireAccess && !window.ClassifireAccess.can("edit"));
        actions.append(control);
      }
      const step = signingStep(document);
      const destinations = document.kind === 'quote' ? quoteDestinations(document) : document.kind === 'invoice' ? invoiceDestinations(document) : signingSteps[document.kind]
        ? [...purchaseRollbackSteps(document.kind,document.status).map(item=>item.from), document.status, ...signingDestinations(step)]
        : state.model.statuses[state.kind];
      const statusSelect = select(destinations, document.status, value => void move(document, value), false);
      bindStatusOptions(statusSelect);
      for (const option of statusSelect.options) option.dataset.status = option.value;
      statusSelect.addEventListener("change", () => {
        statusSelect.value = document.status;
        menu.open = false;
      });
      actions.append(field("Move to", statusSelect));
      menu.append(toggle, actions);
      menu.addEventListener("toggle", () => positionCardMenu(menu));
      if (openCardKey === card.dataset.cardKey) {
        menu.open = true;
        if (restoreMenuFocus) requestAnimationFrame(() => {
          if (menu.open && menu.isConnected && menu.ownerDocument.activeElement === menu.ownerDocument.body)
            toggle.focus({preventScroll:true});
        });
      }
      const title = button(documentTitle(document), () => { if (!state.busy) void openCard(document); });
      title.className = "project-title-button";
      const heading = node("div", "project-card-heading");
      heading.append(title);
      const earliest = pendingFollowUpDate(document);
      if (earliest) window.ClassifireDocumentBoard.addFollowUpMarker(heading,earliest,event=>openFollowUp(document,event.currentTarget));
      heading.append(menu);
      return heading;
    }
  }
  async function openCard(card, createLinkedOrder = false, signingTarget = null) {
    if (state.busy || state.cardIntent) return;
    const openDocument = card === state.editor?.document;
    const source = openDocument ? state.editor.source : sourceFor(card);
    const revision = state.revision;
    const workspace=state.workspace,context=window.CeasefireProject?.runtimeContext?.(),kind=state.kind,editor=state.editor;
    const documentFingerprint=JSON.stringify(editor?.document),projectFingerprint=JSON.stringify(projectDetailsSnapshot(editor?.source));
    const sourceFingerprint=JSON.stringify(editor?.source && {file_id:editor.source.file_id,revision:editor.source.revision});
    const intent={};state.cardIntent=intent;
    const sameScope=()=>state.cardIntent===intent && workspace===state.workspace && workspace===currentWorkspace()
      && context===window.CeasefireProject?.runtimeContext?.();
    const current=()=>sameScope() && state.revision===revision && state.kind===kind && state.editor===editor
      && documentFingerprint===JSON.stringify(editor?.document) && !state.dirty
      && projectFingerprint===JSON.stringify(projectDetailsSnapshot(editor?.source))
      && sourceFingerprint===JSON.stringify(editor?.source && {file_id:editor.source.file_id,revision:editor.source.revision});
    let ownsBusy=true;
    state.busy=true;setDisabled(true);
    try {
      let document = card;
      if (source && !openDocument) {
        const opened = await request("saved-open", {source, id: card.id});
        if (!current()) return;
        document = opened.document;
        source.path = card.source_path;
        source.documentId = document.id;
        source.projectId = card.project_id;
        source.estimates = opened.estimates;
        source.quoteTotals = opened.quote_totals;
        source.quoteRows = opened.quote_rows;
        source.related = opened.related;
        source.projectDetails = opened.project_details || {
          project_no:document.fields.details.project_no,client:document.fields.details.client,site_address:document.fields.details.site_address,
          contact_name:document.fields.details.contact,contact_phone:document.fields.details.phone,contact_email:document.fields.details.email
        };
        source.createdProject = opened.created_project === true;
        source.linkedProject = opened.linked_project;
      }
      if (signingTarget) {
        if ((card.workflow_status || card.status) !== (document.workflow_status || document.status) || card.version !== document.version)
          throw new Error("This commercial document changed. Reopen it before saving.");
        await signBoardMove(workflowDocument(document), source, signingTarget, current);
        return;
      }
      if (!createLinkedOrder) { openEditor(document, source); return; }
      if (createLinkedOrder !== "invoice" && !requireProject(source)) return;
      const fromQuote = document.kind === "quote";
      const childKind = fromQuote ? "work_order" : createLinkedOrder === "invoice" ? "invoice" : "purchase_order";
      let fields;
      if (fromQuote) {
        if (!document.last_number) { message("Download the Quote PDF before creating a Work Order.", true); return; }
        const details = {...commercialProjectDetails(source), date: today()};
        ({fields} = await documentRequest("defaults", {workspace_id:workspace, kind:childKind, details}, source));
        copyQuoteRecipient(fields, document);
        fields.order.quote_id = document.id;
        fields.order.quote_reference = document.last_number;
        fields.order.description = document.fields.lines.map(line => line.description).join("\n");
      } else {
        if (!document.version || !document.fields.order.work_order_reference) {
          message("Save this Work Order before creating the linked document.", true); return;
        }
        ({fields} = await documentRequest(childKind === "invoice" ? "invoice-defaults" : "purchase-order-defaults", {workspace_id:workspace,
          work_order_id:document.id, work_order_version:document.version}, source));
        if (!current()) return;
        if (childKind === "purchase_order") {
          fields.details.date = today();
          fields.order.ship_to_address = commercialProjectDetails(source).site_address || "";
        }
      }
      if (!current()) return;
      // Navigation must be allowed to leave this clean editor. Keep its controls
      // disabled and the intent reserved until the deliberate transition ends.
      state.busy=false;ownsBusy=false;
      if (!await window.CeasefireProject.openCommercial(childKind) || !sameScope()
          || state.kind!==childKind || state.editor) return;
      openEditor({id:crypto.randomUUID(), version:0, kind:childKind, status:"Draft", fields, last_number:""}, source, fromQuote ? document : null);
      markDirty();
      if (childKind === "purchase_order" && fields.lines.length) message("Enter supplier prices before issuing this Purchase Order.");
    } catch (error) {
      if(sameScope() && state.editor===editor)message(error.message, true);
    } finally {
      if(state.cardIntent===intent) {
        const owned=sameScope();state.cardIntent=null;
        if(owned && (ownsBusy || !state.busy)){state.busy=false;setDisabled(false);}
      }
    }
  }
  async function saveActiveProject() {
    const target = window.CeasefireProject?.context?.();
    if (!target?.project_token) return false;
    state.syncingProject = true;
    try {
      const result = await window.CeasefireProject.saveAfterDownload(target);
      if (!result?.saved) throw new Error(result?.error || "The project file save could not be confirmed.");
      return true;
    } finally {
      state.syncingProject = false;
    }
  }
  async function move(document, status) {
    if (state.busy || state.cardIntent || document.status === status) return;
    if (document.kind === 'quote') {
      if (!quoteDestinations(document).includes(status)) {
        message('Move the Quote forward one status at a time.', true);
        return;
      }
      await openCard(document, false, status);
      return;
    }
    if (document.kind === 'invoice' && !invoiceDestinations(document).includes(status)) {
      message('Choose a valid next status for this invoice.', true);
      return;
    }
    if (signingSteps[document.kind] && !(document.kind === 'invoice' && ['Paid','Retention','Canceled','Void'].includes(status))) {
      if (!signingDestinations(signingStep(document)).includes(status) && !purchaseRollbackSteps(document.kind,document.status).some(step=>step.from===status)) {
        message("Choose a valid next status for this order.", true);
        return;
      }
      await openCard(document, false, status);
      return;
    }
    state.busy = true;
    try {
      const saved = await documentRequest("status", {
        workspace_id: state.workspace,
        id: document.id,
        version: document.version,
        status
      }, sourceFor(document));
      if (!document.source_file) changed();
      await load();
      if (!document.source_file) await saveActiveProject();
      acceptedQuoteFeedback(document.status, saved);
      renderBoard();
    } catch (error) {
      message(error.message, true);
    } finally {
      state.busy = false;
    }
  }
  async function remove(document) {
    if (state.busy || !window.confirm(`Delete “${documentTitle(document)}”?`)) return;
    state.busy = true;
    try {
      await documentRequest("delete", {
        workspace_id: state.workspace,
        id: document.id,
        version: document.version
      }, sourceFor(document));
      if (!document.source_file) changed();
      await load();
      if (!document.source_file) await saveActiveProject();
      renderBoard();
    } catch (error) {
      message(error.message, true);
    } finally {
      state.busy = false;
    }
  }
  async function openNew(fromEstimate = false) {
    if (state.busy || (window.ClassifireAccess && !window.ClassifireAccess.can('edit'))) return;
    if ((state.kind !== "invoice" || state.model?.registerOnly) && !requireProject()) return;
    const revision=state.revision,workspace=state.workspace,kind=state.kind,context=window.CeasefireProject?.runtimeContext?.(),
      projectDetails=projectDetailsSnapshot(),projectFingerprint=JSON.stringify(projectDetails);
    const current=()=>revision===state.revision && workspace===state.workspace && workspace===currentWorkspace() && kind===state.kind
      && context===window.CeasefireProject?.runtimeContext?.() && projectFingerprint===JSON.stringify(projectDetailsSnapshot());
    state.busy = true;
    try {
      await flushRateDefaults();
      if(!current())return;
      const details = {
        ...commercialProjectDetails(),
        date: today()
      };
      const result = await request("defaults", {
        workspace_id: state.workspace,
        kind: state.kind,
        details,
        project_details:projectDetails
      });
      if(!current())return;
      if (result.rate_defaults) acceptRateDefaults(result.rate_defaults);
      const document = {
        id: crypto.randomUUID(),
        version: 0,
        kind: state.kind,
        status: "Draft",
        fields: result.fields,
        last_number: ""
      };
      if (document.kind === "work_order" && !fromEstimate) {
        const eligible = state.model.documents.filter(item => item.kind === "quote" && item.last_number
          && item.fields.details.project_no.trim() === details.project_no.trim());
        if (eligible.length === 1) {
          const quote = eligible[0];
          copyQuoteRecipient(document.fields, quote);
          document.fields.order.quote_id = quote.id;
          document.fields.order.quote_reference = quote.last_number;
        }
      }
      openEditor(document);
      state.dirty = true;
      const estimateId = window.CeasefireEstimates?.activeId?.() || "estimate-1";
      if ((state.kind === "quote" || fromEstimate) && !(await refreshEstimates([estimateId]))) return;
      if (fromEstimate && state.kind !== "quote") {
        const fields = state.editor.document.fields;
        const eligible = state.model.documents.filter(item => item.kind === "quote" && item.last_number && item.fields.sources?.some(source => source.id === estimateId || source.estimate_id === estimateId));
        if (eligible.length === 1) fields.order.quote_id = eligible[0].id;
        if (state.kind === "work_order") {
          if (eligible.length === 1) {
            copyQuoteRecipient(fields, eligible[0]);
            fields.order.quote_reference = eligible[0].last_number;
          }
          fields.order.description = fields.lines.map(line => line.description).join("\n");
        } else {
          fields.order.ship_to_address = fields.details.site_address;
          const workOrders = state.model.documents.filter(item => item.kind === "work_order" && item.fields.order.work_order_reference && eligible.some(quote => quote.id === item.fields.order.quote_id));
          if (workOrders.length === 1) {
            fields.currency = workOrders[0].fields.currency || "AUD";
            fields.order.work_order_id = workOrders[0].id;
            fields.order.work_order_reference = workOrders[0].fields.order.work_order_reference;
          }
        }
        const draft = copy(state.editor.document);
        state.dirty = false;
        openEditor(draft);
        markDirty();
      }
    } catch (error) {
      message(error.message, true);
    } finally {
      state.busy = false;
    }
  }
  function richEditor(label, value, changedValue, trackDirty = markDirty, collapsed = false) {
    const section = node(collapsed ? "details" : "section", "commercial-rich"),
      toolbar = node("div", "commercial-rich-toolbar"),
      editor = node("div", "commercial-rich-input");
    editor.contentEditable = "true";
    editor.setAttribute("role", "textbox");
    editor.setAttribute("aria-multiline", "true");
    editor.setAttribute("aria-label", label);
    window.CeasefireI18n?.attr(editor, "aria-label", label);
    if(label==='Allowances')editor.dataset.requiredPath='allowances';
    if(label==='Terms & Conditions')editor.dataset.requiredPath='terms';
    editor.innerHTML = value;
    toolbar.setAttribute("role", "group");
    toolbar.setAttribute("aria-label", `${label} formatting`);
    window.CeasefireI18n?.attr(toolbar, "aria-label", "{0} formatting", [window.CeasefireI18n.term(label)]);
    const formats = [
      ["Bold", "bold", "M6 4h8a4 4 0 0 1 0 8H6z M6 12h9a4 4 0 0 1 0 8H6z"],
      ["Italic", "italic", "M19 4h-9 M14 20H5 M15 4 9 20"],
      ["Underline", "underline", "M6 3v7a6 6 0 0 0 12 0V3 M4 21h16"],
      ["Bullets", "insertUnorderedList", "M9 6h12 M9 12h12 M9 18h12 M3 6h.01 M3 12h.01 M3 18h.01"],
      ["Numbered list", "insertOrderedList", "M10 6h11 M10 12h11 M10 18h11 M3 4h1v5 M3 9h2 M2 14a2 2 0 0 1 4 0c0 1-1 2-4 5h4"]
    ];
    for (const [text, command, path] of formats) {
      const control = button("", () => {
        editor.focus();
        document.execCommand("styleWithCSS", false, false);
        document.execCommand(command, false);
        changedValue(editor.innerHTML);
        trackDirty();
      });
      control.classList.add("commercial-format-button");
      control.setAttribute("aria-label", text);
      control.title = text;
      window.CeasefireI18n?.attr(control, "aria-label", text);
      window.CeasefireI18n?.attr(control, "title", text);
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      icon.setAttribute("viewBox", "0 0 24 24");
      icon.setAttribute("aria-hidden", "true");
      icon.setAttribute("focusable", "false");
      const glyph = document.createElementNS("http://www.w3.org/2000/svg", "path");
      glyph.setAttribute("d", path);
      icon.append(glyph);
      control.append(icon);
      control.addEventListener("mousedown", event => event.preventDefault());
      toolbar.append(control);
    }
    editor.addEventListener("input", () => {
      changedValue(editor.innerHTML);
      trackDirty();
    });
    editor.addEventListener("paste", event => {
      event.preventDefault();
      document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
    });
    if (label === "Terms & Conditions") {
      const owner = state.editor;
      const reset = button("", async () => {
        if (state.busy || state.editor !== owner) return;
        state.busy = true;
        setDisabled(true);
        try {
          const {terms} = await request("factory-terms?currency=" + encodeURIComponent(owner.document.fields.currency || "AUD"));
          if (state.editor !== owner) return;
          editor.innerHTML = terms;
          owner.resetTerms = editor.innerHTML;
          changedValue(owner.resetTerms);
          trackDirty();
        } catch (error) {
          if (state.editor === owner) message(error.message, true);
        } finally {
          if (state.editor === owner) { state.busy = false; setDisabled(false); }
        }
      });
      reset.classList.add("icon-only", "commercial-rich-reset");
      reset.append(resetIcon());
      for (const attribute of ["title", "aria-label"]) {
        reset.setAttribute(attribute, "Reset Terms & Conditions");
        window.CeasefireI18n?.attr(reset, attribute, "Reset Terms & Conditions");
      }
      toolbar.append(reset);
    }
    section.append(uiNode(collapsed ? "summary" : "h2", "", label), toolbar, editor);
    return section;
  }
  function displayTerms(fields) {
    const parsed = document.createElement("div"); parsed.innerHTML = fields.terms;
    const registration = fields.currency === 'NZD' || document.documentElement.dataset.currency === 'NZD' ? 'NZBN' : 'ABN';
    const previous = registration === 'NZBN' ? 'ABN' : 'NZBN';
    const reference = fields.company_reference;
    const nodes = document.createTreeWalker(parsed, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const text = nodes.currentNode;
      text.data = text.data.replace(`it holds a valid ${previous} which has been advised to the other Party`,
                                    `it holds a valid ${registration} which has been advised to the other Party`);
      if (reference) {
        text.data = text.data.replaceAll(`${reference.name} (${previous} ${reference.abn})`,
                                         () => `${reference.name} (${registration} ${reference.abn})`);
      }
    }
    const canonical = /^These terms and conditions are between .+, \(we, us or our\) and you, the person or entity stated in the Quote \(you or your\), together the Parties and each a Party\. Together, these terms and conditions and the Quote \(attached to these Terms or the Quote\) form the entire agreement under which we will provide the Goods and Services to you \(Terms\)\.$/;
    for (const block of parsed.querySelectorAll("p,div,li")) {
      if (!canonical.test(block.textContent.replace(/\s+/g, " ").trim()) || block.querySelector("p,div,li")) continue;
      if (block.children.length === 1 && ["B", "STRONG"].includes(block.firstElementChild.tagName) && block.textContent === block.firstElementChild.textContent) continue;
      const bold = document.createElement("b");
      while (block.firstChild) bold.append(block.firstChild);
      block.append(bold);
    }
    return parsed.innerHTML;
  }
  async function createWorkOrder() {
    if (state.busy || state.kind !== "quote" || !state.editor) return;
    const editor = state.editor;
    if (!requireProject(editor.source)) return;
    if (state.dirty || !editor.document.version) {
      message("Save this Quote before creating a Work Order.", true); return;
    }
    await openCard(editor.document, true);
  }
  async function createLinkedFromWorkOrder(kind) {
    if (state.busy || state.kind !== "work_order") return;
    const editor = state.editor;
    if (kind !== "invoice" && !requireProject(editor?.source)) return;
    if (!editor || state.dirty || !editor.document.version) {
      message("Save this Work Order before creating the linked document.", true); return;
    }
    await openCard(editor.document, kind);
  }
  function createInvoiceButton() {
    const control = uiButton("Create Invoice", () => void createLinkedFromWorkOrder("invoice"), true);
    window.CeasefireI18n?.text(control, "Create Invoice");
    return control;
  }
  function isLegacyWorkOrder(document) {
    return document.kind === "work_order" && document.version > 0 &&
      !["details_by","details_date"].some(key => Object.hasOwn(document.fields.order,key));
  }
  async function refreshEditorRecords(editor) {
    if (editor !== state.editor || state.busy || editor.refreshingRecords) return;
    const controls = root().querySelectorAll(".commercial-editor-refresh");
    editor.refreshingRecords = true;
    for (const control of controls) control.disabled = true;
    try { await editor.refreshRecords(); }
    catch (error) { if (editor === state.editor) message(error.message, true); }
    finally {
      editor.refreshingRecords = false;
      if (editor === state.editor && !state.busy) {
        for (const control of controls) control.disabled = false;
      }
    }
  }
  function editorActions(editor, className) {
    const kind = editor.document.kind, actions = node("div", className);
    const fromDashboard=()=>window.ClassifireHomeDashboards?.isReturnRecord(...dashboardRecord(editor));
    const refresh = button("", () => void refreshEditorRecords(editor));
    refresh.classList.add("icon-only", "app-refresh-button", "commercial-editor-refresh");
    const refreshSymbol = node("span", "button-symbol", "↻");
    refreshSymbol.setAttribute("aria-hidden", "true");
    refresh.append(refreshSymbol);
    for (const attribute of ["aria-label", "title"]) {
      refresh.setAttribute(attribute, "Refresh Records");
      window.CeasefireI18n?.attr(refresh, attribute, "Refresh Records");
    }
    actions.append(
      backButton(fromDashboard()?"Back to dashboard":"Back to " + names[kind] + "s",
        () => fromDashboard()?window.ClassifireDashboardNavigation.returnToDashboard():leaveEditor()),
      uiButton("Save", () => void saveEditor(), true),
      pdfDownloadButton(event => void downloadEditor(event.currentTarget))
    );
    if (kind === "quote") actions.append(uiButton("Create WO", () => void createWorkOrder(), true));
    if (kind === "work_order") actions.append(
      createInvoiceButton(),
      uiButton("Create PO", () => void createLinkedFromWorkOrder("purchase_order"), true)
    );
    actions.append(refresh);
    return actions;
  }
  function renderInvoiceEditor(form, fields) {
    const section = node("section", "card commercial-invoice-fields");
    const totalsCard = node("section", "commercial-totals commercial-invoice-totals");
    totalsCard.setAttribute("aria-label", "Invoice totals"); window.CeasefireI18n?.attr(totalsCard, "aria-label", "Invoice totals");
    const owner = state.editor;
    const payments = node("section", "card commercial-invoice-payments");
    const updatePayment = window.ClassifireInvoices.paymentPanel(payments, {
      node, field, today, formatAmount:amountNumberFormat.format, record: payment => saveEditor(null, payment)
    });
    owner.repaintInvoice = () => window.ClassifireInvoices.mount(section, fields, owner.document.status,
      {node,input,field,button,clearPricingPickers,markDirty,textarea,money:value=>money(value,fields.currency),formatPrice:amountNumberFormat.format,scaledDecimal,summary,owner,message,updatePayment,
        totalsCard, changeRecipient:values=>editDocumentDetails(fields,values),
        registrationEditable:()=>!invoiceDetailsLocked(owner.document) && (!window.ClassifireAccess || window.ClassifireAccess.can('edit')),
        removePayment:async payment=>{
          if (state.editor !== owner || state.busy) return;
          const confirmed = await window.CeasefireDialogs.confirm("Remove payment?",
            "The invoice balance will be recalculated.", "Remove", "Cancel");
          if (confirmed && state.editor === owner && !state.busy) await saveEditor(null, {removeId:payment.id});
        },
        project:()=>projectDetailsSnapshot(owner.source),current:()=>state.editor===owner && !state.busy});
    owner.repaintInvoice();
    const signatures = node("section", "card commercial-invoice-signatures");
    for (const step of signingSteps.invoice) {
      const row = node("div", "commercial-signer-row"), pair = node("div","commercial-field-pair");
      for (const [key,label,type] of [[step.key,"Name","text"],[signatureDates[step.key],"Date","date"]]) {
        const control = node("input");
        control.type = type; control.readOnly = true; control.dataset.orderField = key;
        control.value = fields.order[key] || "";
        pair.append(field(label,control));
      }
      row.append(signatureField(fields,step.key,step.label),pair);
      signatures.append(row);
    }
    form.append(section,totalsCard,signatures,payments);
  }
  function quoteWording(fields) {
    return {introduction: fields.introduction, rate_introduction: fields.rate_schedule?.introduction, terms: fields.terms};
  }
  function workflowDocument(document) {
    if (!document.workflow_status) return document;
    const {workflow_status, ...record} = document;
    return {...record, status:workflow_status};
  }
  function openEditor(document, source = null, linkedQuote = null) {
    if (state.dirty) return;
    document = workflowDocument(document);
    if (state.editor && (state.editor.document.id!==document.id || state.editor.source?.file_id!==source?.file_id)) {
      window.ClassifireDashboardNavigation?.recordClosed(...dashboardRecord(state.editor));
    }
    clearPricingPickers();
    state.editor = {
      document: copy(document),
      originalWording: document.kind === "quote" ? quoteWording(document.fields) : null,
      savedStatus: document.version ? document.status : 'Draft',
      quoteLinkLocked: Boolean(linkedQuote || (document.version && document.fields.order.quote_id)),
      projectContext:window.CeasefireProject?.runtimeContext?.(),
      source,
      linkedQuote,
      pendingIssue: null,
      pendingProjectDetails: null,
      generatedScope: null,
      scopeTables: copy(document.fields.scope_tables || []),
      scopeRevision: 0,
      legacyDetailsSignoff: isLegacyWorkOrder(document),
      derivedEstimates: new Map()
    };
    state.dirty = false;
    const host = shell(names[state.kind]),
      form = node("div", "commercial-editor"),
      fields = state.editor.document.fields;
    const lockedNumber=boundWorkOrderProjectNumber(state.editor);
    if (!source || !source.file_id.startsWith('local-')) {
      applyProjectDetails(fields, commercialProjectDetails(source),document);
    }
    if (lockedNumber) fields.details.project_no = lockedNumber;
    const owner = state.editor;
    form.append(editorActions(owner, "commercial-editor-actions"));
    const details = node("section", "card commercial-details");
    details.append(uiNode("h2", "", "Project details"));
    const detailField = (key, label) => {
      const control = input(fields.details[key], value => fields.details[key] = value, key === "date" ? "date" : "text");
      control.dataset.projectDetail=key;
      if (key !== "date" || state.kind === "invoice") control.readOnly = true;
      return field(label, control);
    };
    const detailPair = pairs => {
      const pair = node("div", "commercial-field-pair");
      pairs.forEach(([key,label]) => pair.append(detailField(key,label)));
      return pair;
    };
    const projectIdentifiers = detailPair([["date", state.kind === "invoice" ? "Invoice date" : "Document date"], ["project_no", "Project number"]]);
    details.append(projectIdentifiers);
    if (state.kind === "quote") {
      const identifiers = node("div", "commercial-quote-identifiers");
      const references = node("div", "commercial-field-pair");
      const linkedProject = node("input"), quoteNumber = node("input");
      for (const control of [linkedProject, quoteNumber]) {control.type = 'text';control.readOnly = true;}
      linkedProject.dataset.quoteProject = 'true';linkedProject.placeholder = 'No linked Project';
      quoteNumber.dataset.quoteReference = 'true';quoteNumber.placeholder = 'Assigned on Save';
      for (const [control, source] of [[linkedProject, 'No linked Project'], [quoteNumber, 'Assigned on Save']]) {
        window.CeasefireI18n?.attr(control, 'placeholder', source);
      }
      for (const [label, control] of [['Linked Project', linkedProject], ['Quote No.', quoteNumber]]) {
        const wrapper = field(label, control);
        window.CeasefireI18n?.text(wrapper.firstElementChild, label);
        window.CeasefireI18n?.attr(control, 'aria-label', label);
        references.append(wrapper);
      }
      projectIdentifiers.replaceWith(identifiers);
      identifiers.append(projectIdentifiers, references);
    }
    if (state.kind !== "purchase_order") {
      details.append(detailPair([["client", "Client"], ["contact", "Client contact"]]));
      details.append(detailPair([["phone", "Client phone"], ["email", "Client email"]]));
    }
    const siteAddress=detailField("site_address","Site address");
    siteAddress.classList.add("commercial-site-address");
    details.append(siteAddress);
    const reminders=node("div","commercial-follow-ups");
    function mountFollowUps() {
      const editor=window.ClassifireFollowUpActions.mount(reminders,{actions:owner.document.follow_up?.actions || [],
        readOnly:Boolean(window.ClassifireAccess && !window.ClassifireAccess.can('edit')), onChange() {
          owner.document.follow_up={...owner.document.follow_up,actions:editor.value()};
          markDirty();
        }});
      owner.followUpEditor=editor;
    }
    mountFollowUps();
    owner.mountFollowUps=mountFollowUps;
    if (state.kind === 'purchase_order') {
      const group = orderFieldset('Follow-up');
      group.append(reminders); details.append(group);
    } else details.append(reminders);
    form.append(details);
    if (state.kind === "quote") {
      form.append(field("Introduction", textarea(fields.introduction, value => fields.introduction = value)));
      const estimateControls = node("div", "commercial-estimate-controls");
      const chooser = node("details", "commercial-estimate-picker");
      chooser.append(uiNode("summary", "button secondary", "Select estimates"), node("div", "commercial-estimate-options"));
      const addCustomRow = addButton("Add custom row", () => {
        if (addCustomLine(fields)) form.querySelector(".commercial-lines tbody tr:last-child textarea")?.focus();
      });
      addCustomRow.classList.add("commercial-add-custom-row");
      estimateControls.append(addCustomRow, chooser);
      form.append(estimateControls);
      form.append(node("section", "commercial-lines"), node("div", "commercial-totals"), rateSchedule(fields), node("section", "commercial-scope"), richEditor("Allowances", fields.allowances, value => fields.allowances = value, markDirty, true), richEditor("Terms & Conditions", displayTerms(fields), value => fields.terms = value, markDirty, true));
      for(const [key,label] of [['quoted_by','Quoted by'],['reviewed_by','Reviewed by']]){
        const row=node('section','commercial-signer-row'), pair=node('div','commercial-field-pair commercial-review-person-details');
        row.setAttribute('aria-label',label);window.CeasefireI18n?.attr(row,'aria-label',label);
        for(const [name,caption,type] of [[key,'Name','text'],[signatureDates[key],'Date','date']]){
          const control=node('input');control.type=type;control.readOnly=true;control.dataset.orderField=name;control.value=fields.order[name] || '';
          const wrapper=field(caption,control);window.CeasefireI18n?.text(wrapper.firstElementChild,caption);
          window.CeasefireI18n?.attr(control,'aria-label',caption);pair.append(wrapper);
        }
        row.append(signatureField(fields,key,label),pair);form.append(row);
      }
    } else if (state.kind === "invoice") {
      const number = node("input"), linked = node("input");
      number.readOnly = linked.readOnly = true;
      number.dataset.orderReference = "invoice";
      number.value = document.reference || document.last_number || "";
      number.placeholder = "Assigned on Save";
      window.CeasefireI18n?.attr(number, "placeholder", "Assigned on Save");
      linked.value = fields.order.work_order_reference || "";
      projectIdentifiers.classList.add("commercial-purchase-identifiers");
      projectIdentifiers.append(field("Invoice No.", number), field("Linked Work Order", linked));
      renderInvoiceEditor(form, fields);
    } else {
      const [linkedOrder, reference] = renderOrderFields(form, fields);
      if (state.kind === "purchase_order") {
        projectIdentifiers.classList.add("commercial-purchase-identifiers");
        projectIdentifiers.append(linkedOrder, reference);
      } else {
        const identifiers = node("div", "commercial-work-identifiers");
        const references = node("div", "commercial-field-pair");
        references.append(linkedOrder, reference);
        projectIdentifiers.replaceWith(identifiers);
        identifiers.append(projectIdentifiers, references);
      }
    }
    host.append(form);
    refreshQuoteIdentifiers();
    attachWorkPanels(form);
    if (state.kind === "quote") {
      renderEstimateOptions();
      renderScope();
    }
    renderLines();
    updateRequiredFields();
    form.append(editorActions(owner, "commercial-editor-footer"));
    window.CeasefireProject?.refreshPages?.();
    if (state.kind === "quote" && document.version > 0) void refreshScopePreview();
  }
  const signatureDates = {quoted_by:"quoted_date",details_by:"details_date",requested_by:"requested_date",approved_by:"approval_date",reviewed_by:"review_date",prepared_by:"prepared_date",progress_by:"progress_date",closed_by:"closed_date",claimed_by:"claim_date",sent_by:"sent_date",verified_by:"verified_date"};
  const workOrderUrgencies = ["High Priority","Medium Priority","Low Priority"];
  const certificationChoices = ["Certification issued","Certification not issued"];
  const reviewOutcomes = {
    work_order: {Approved:"OHS Docs", Denied:"Cancelled"},
    purchase_order: {Approved:"Reviewed", Rejected:"Cancelled"}
  };
  const completionOutcomes = {Completed:"Completed", Ongoing:"In progress", "On hold":"On Hold", "Not completed":"In progress"};
  function hasLinkedQuote(draft, source) {
    const id = draft.fields.order.quote_id;
    const related = source ? source.related : state.model.documents;
    return Boolean(id && related?.some(item => item.kind === 'quote' && item.id === id));
  }
  function linkedQuoteSigningHint() {
    const hint = node('p', 'helper');
    window.CeasefireI18n.text(hint, 'Signing sets the linked Quote to {0}.', [window.CeasefireI18n.term('Accepted')]);
    return hint;
  }
  const signingSteps = {
    invoice: [
      {from:"Draft",key:"requested_by",label:"Request Approval",next:["Awaiting Approval"]},
      {from:"Awaiting Approval",key:"approved_by",label:"Approval",next:["Approved"]},
      {from:"Approved",key:"sent_by",label:"Sent",next:["Sent"]}
    ],
    quote: [
      {from:'Draft', key:'quoted_by', label:'Quoted by', next:['Review']},
      {from:'Review', key:'reviewed_by', label:'Reviewed by', next:['Presented']},
      {from:'Presented', key:'accepted_by', label:'Client acceptance', next:['Accepted']}
    ],
    work_order: [
      {from:"Draft", key:"details_by", label:"Requested by", next:["Review"]},
      {from:"Review", key:"reviewed_by", label:"Reviewed by", decision:"approval", outcomes:reviewOutcomes.work_order},
      {from:"OHS Docs", key:"prepared_by", label:"Prepared by", next:["In progress"]},
      {from:"In progress", key:"progress_by", label:"Progress signed by", next:["Claim"]},
      {from:"Claim", key:"claimed_by", label:"Claim signed by", next:["Certify"]},
      {from:"Certify", key:"closed_by", label:"Closed by", decision:"completion", outcomes:completionOutcomes}
    ],
    purchase_order: [
      {from:"Draft", key:"requested_by", label:"Requested by", next:["Requested"]},
      {from:"Requested", key:"reviewed_by", label:"Approved by", decision:"approval", outcomes:reviewOutcomes.purchase_order},
      {from:"Reviewed", key:"sent_by", label:"Sent by", next:["Sent"]},
      {from:"Sent", key:"verified_by", label:"Verified by", next:["Completed"]}
    ]
  };
  function signingStep(document) {
    return signingSteps[document.kind]?.find(step => step.from === (document.workflow_status || document.status));
  }
  function quoteDestinations(draft) {
    const stages = state.model.statuses.quote;
    return stages.slice(0, stages.indexOf(draft.status) + 2);
  }
  function invoiceDestinations(doc) {
    if (['Paid','Canceled','Void'].includes(doc.status)) return [doc.status];
    const stage = doc.workflow_status || doc.status;
    const next = ['Sent','Retention'].includes(stage) ? ['Paid'] : [...signingDestinations(signingStep(doc))];
    if (['Approved','Sent'].includes(stage)) next.push('Retention');
    return [doc.status, ...next, 'Canceled', 'Void'];
  }
  function signingDestinations(step) {
    if (!step) return [];
    return step.next || [...new Set(Object.values(step.outcomes))];
  }
  function purchaseRollbackSteps(kind,status) {
    if (kind !== "purchase_order") return [];
    const steps = signingSteps.purchase_order;
    const reached = status === "Completed" ? steps.length : steps.findIndex(step=>step.from===(status==="Cancelled" ? "Reviewed" : status));
    return steps.slice(0,Math.max(0,reached));
  }
  async function confirmPurchaseRollback(draft,step,intent) {
    const affected = signingSteps.purchase_order.slice(signingSteps.purchase_order.indexOf(step));
    const dialog = node("dialog","modal commercial-board-signing"), heading = statusLabel("h2","Sign and move");
    heading.id = "commercial-rollback-title"; dialog.setAttribute("aria-labelledby",heading.id);
    const stages = node("p"), list = node("ul"), hint = node("p");
    stages.append(statusLabel("span",draft.status)," → ",statusLabel("span",step.from));
    const source = "Clear inputs and signatures from this section onward and return the order to {0}?";
    window.CeasefireI18n.text(hint,source,[window.CeasefireI18n.term(step.from)]);
    for (const item of affected) {
      if (item!==step && !draft.fields.signatures?.[item.key]) continue;
      const row=node("li"), name=draft.fields.order[item.key];
      row.append(statusLabel("span",item.label));
      if (name) row.append(" · ",name);
      list.append(row);
    }
    const actions=node("div","actions"), cancel=uiButton("Cancel",()=>dialog.close()), clear=uiButton("Clear section",()=>dialog.close("clear"),true);
    window.CeasefireI18n.text(cancel,"Cancel");window.CeasefireI18n.text(clear,"Clear section");
    actions.append(cancel,clear);dialog.append(heading,node("strong","",documentTitle(draft)),stages,hint,list,actions);
    document.body.append(dialog);intent.dismiss=()=>dialog.close();
    try {
      dialog.showModal();
      await new Promise(resolve=>dialog.addEventListener("close",resolve,{once:true}));
      return dialog.returnValue==="clear";
    } finally {delete intent.dismiss;dialog.remove();}
  }
  function signerComplete(fields, key) {
    const date = fields.order[signatureDates[key]];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date.startsWith('0000')) return false;
    const parsed = new Date(date + 'T00:00:00Z');
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,10) === date &&
      requirementPresent({path:'signatures.'+key,type:'signature'}, fields) &&
      requirementPresent({path:'order.'+key}, fields);
  }
  function validateSigningStep(editor, key, boardTarget=null) {
    const {kind,fields}=editor.document, steps=signingSteps[kind].map(step=>step.key), index=steps.indexOf(key);
    const signed=step=>Boolean(fields.signatures?.[step]);
    if (signed(key) && steps.slice(index+1).some(signed))
      throw new Error('Clear the later signatures before changing this signature.');
    const predecessors=steps.slice(0,index).filter(step=>step!=='details_by' || !editor.legacyDetailsSignoff);
    if (predecessors.some(step=>!signerComplete(fields,step)))
      throw new Error('Sign the preceding sections first.');
    if (kind === 'quote') {
      if (state.model.statuses.quote.indexOf(editor.document.status) < index)
        throw new Error('Sign the preceding sections first.');
      if (state.model.statuses.quote.indexOf(editor.document.status) > index + 1 &&
          !(key === 'accepted_by' && boardTarget === 'Accepted'))
        throw new Error('Clear the later signatures before changing this signature.');
      return;
    }
    if (kind === 'invoice') {
      if (signingStep(editor.document)?.key !== key) throw new Error('This invoice is not at this approval stage.');
      return;
    }
    if (index>steps.indexOf('reviewed_by') && fields.order.approval!=='Approved')
      throw new Error('An approved review is required before signing this section.');
    if (key==='reviewed_by' && !['Approved',kind==='work_order'?'Denied':'Rejected'].includes(fields.order.approval))
      throw new Error('Choose an approval decision before signing.');
    if (key==='closed_by' && !['Completed','Ongoing','On hold','Not completed'].includes(fields.order.completion))
      throw new Error('Choose a completion status before signing Work Order completion.');
    if (key==='progress_by') {
      const rows=fields.work_tracking?.rows || [];
      if(rows.some(row=>row.completed_percent!=='' && (!Number.isFinite(Number(row.completed_percent)) || Number(row.completed_percent)<1 || Number(row.completed_percent)>100)))
        throw new Error('Enter a percentage from 1 to 100, or leave it blank.');
      if(!rows.some(row=>Number(row.completed_percent)>0))throw new Error('Record a completed percentage before signing work progress.');
    }
  }
  async function signatureProfile() {
    const response = await fetch('/api/scheduler/bootstrap',{cache:'no-store'}), value = await response.json();
    if(!response.ok || typeof value.timezone !== 'string')throw new Error('Personal details could not be loaded. Try again.');
    return value;
  }
  async function signerName() {
    const response = await fetch('/api/certifications/defaults',{cache:'no-store'}), value = await response.json();
    if(!response.ok || typeof value.fields?.name !== 'string')throw new Error('Personal details could not be loaded. Try again.');
    return value.fields.name;
  }
  function signedDate(timezone) {
    const parts = new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
    return ['year','month','day'].map(type=>parts.find(part=>part.type===type).value).join('-');
  }
  async function signingDefaults(order, key, useSettingsSignature = false) {
    const [profile, name] = await Promise.all([signatureProfile(), signerName()]);
    const personalName = name.trim();
    if (key === 'accepted_by') {
      return {profile, name:personalName || profile.user?.name?.trim() || '', date:signedDate(profile.timezone)};
    }
    const signature = useSettingsSignature ? await window.ClassifirePersonalSignature.saved(profile) : null;
    if (signature) return {profile, signature, name:personalName, date:signedDate(profile.timezone)};
    return {
      profile,
      name: order[key]?.trim() || personalName,
      date: order[signatureDates[key]] || (personalName && signedDate(profile.timezone))
    };
  }
  async function chooseSigningAction(fields, key, {profile, name, date, signature:settingsSignature}, current) {
    if (!name || !date) throw new Error("Enter the signer name and date before signing.");
    const signature = settingsSignature || await window.ClassifirePersonalSignature.choose(fields.signatures?.[key] || null, "document", profile);
    if (!signature || !current()) return null;
    const after = await signatureProfile();
    if (!current()) return null;
    if ((profile.user?.id || null) !== (after.user?.id || null))
      throw new Error("Your signature profile changed. Reopen the signature pad.");
    return {key, signature, name, date, ...(key === "closed_by" ? {
      completion:fields.order.completion, certification:fields.order.certification
    } : {})};
  }
  async function boardSigningDialog(draft, source, step, requested, defaults, intent) {
    const order = draft.fields.order;
    const initialFields = {...draft.fields, order:{...order}, details:{...draft.fields.details}};
    const dialog = node("dialog", "modal commercial-board-signing");
    const heading = statusLabel("h2", "Sign and move");
    heading.id = "commercial-board-signing-title";
    dialog.setAttribute("aria-labelledby", heading.id);
    const form = node("form");
    const stages = node("p"), destination = statusLabel("span", requested);
    stages.setAttribute("aria-live","polite");
    stages.append(statusLabel("span", draft.status), " → ", destination);
    form.append(heading, node("strong","",documentTitle(draft)), stages, statusLabel("h3",step.label));
    if (step.key === 'details_by' && hasLinkedQuote(draft, source)) form.append(linkedQuoteSigningHint());
    const detailsHost = node("div","commercial-board-fields"), trackingHost = node("div","commercial-board-fields");
    const failure = node("p","message error");
    failure.setAttribute("role","alert");
    failure.hidden = true;
    let requiredFields, validateTracking, reasonField, certification;
    function translateFields(container) {
      const language = window.CeasefireI18n;
      if (!language) return;
      for (const label of container.querySelectorAll('label.field > span:first-child')) {
        const key = language.source(label);
        language.text(label, key);
        const control = label.nextElementSibling;
        if (control?.hasAttribute("aria-label")) language.attr(control, "aria-label", key);
      }
    }
    function refreshRequirements() {
      const target = step.outcomes?.[order[step.decision]] || requested;
      destination.textContent = stageName(target);
      window.CeasefireI18n?.text(destination, destination.textContent);
      if (reasonField) reasonField.hidden = order.approval !== "Denied" && order.approval !== "Rejected";
      if (certification) certification.required = order.completion === "Completed";
      requiredFields = boardRequiredFields(detailsHost, draft, source, step, target, initialFields);
      translateFields(detailsHost);
      validateTracking = renderBoardTracking(trackingHost, draft, source, step.key, target);
      failure.hidden = true;
    }
    if (step.decision) {
      const key = step.decision, choices = Object.keys(step.outcomes);
      // An empty or incompatible saved decision needs an explicit choice from the signer.
      if (!choices.includes(order[key]) || step.outcomes[order[key]] !== requested) order[key] = "";
      const decision = select(["", ...choices], order[key], value => {
        order[key] = value;
        refreshRequirements();
      }, false);
      decision.required = true;
      bindStatusOptions(decision);
      form.append(field(key === "approval" ? "Approval" : "Completion", decision));
      if (key === "approval" && draft.kind === "purchase_order") {
        const reason = node("textarea");
        reason.rows = 2;
        reason.value = order.rejection_reason || "";
        reason.maxLength = 1000;
        reason.addEventListener("input", () => { order.rejection_reason = reason.value; });
        reasonField = field("Rejection reason", reason);
        form.append(reasonField);
      } else if (key === "completion") {
        const choices = ["", ...certificationChoices];
        if (order.certification && !choices.includes(order.certification)) choices.push(order.certification);
        certification = select(choices, order.certification, value => { order.certification = value; }, false);
        for (const option of certification.options) {
          if (certificationChoices.includes(option.value)) window.CeasefireI18n?.text(option, option.value);
        }
        form.append(field("Certification details", certification));
      }
    }
    if (step.key === "verified_by") {
      const verification = node("textarea");
      verification.rows = 2;
      verification.maxLength = 6000;
      verification.value = order.verification || "";
      verification.addEventListener("input", () => { order.verification = verification.value; });
      form.append(field("Verification method, specification, result and actions", verification));
    }
    form.append(detailsHost, trackingHost);
    refreshRequirements();
    const name = node("input"), date = node("input");
    name.required = date.required = true;
    name.value = defaults.name;
    if (draft.kind === 'invoice') name.readOnly = date.readOnly = true;
    name.maxLength = step.key === 'accepted_by' ? 1000 : 6000;
    date.type = "date";
    date.value = defaults.date;
    const signer = node("div","commercial-field-pair");
    signer.append(field("Name",name), field("Date",date));
    form.append(signer, failure);
    let result = null;
    const cancel = uiButton("Cancel", () => dialog.close());
    window.CeasefireI18n?.text(cancel, "Cancel");
    const submit = uiNode("button","button primary","Sign and move");
    submit.type = "submit";
    window.CeasefireI18n?.text(submit, "Sign and move");
    const actions = node("div","actions");
    actions.append(cancel, submit);
    form.append(actions);
    translateFields(form);
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!name.value.trim()) { name.value = ""; name.reportValidity(); return; }
      if (!requiredFields.validate() || !validateTracking()) return;
      try {
        validateSigningStep({document:draft, legacyDetailsSignoff:isLegacyWorkOrder(draft)}, step.key, requested);
      } catch (error) {
        failure.textContent = error.message;
        window.CeasefireI18n?.text(failure, error.message);
        failure.hidden = false;
        window.CeasefireNotifications.presentInline(failure, {block:"nearest"});
        return;
      }
      result = {name:name.value.trim(), date:date.value};
      dialog.close();
    });
    dialog.append(form);
    document.body.append(dialog);
    intent.dismiss = () => dialog.close();
    try {
      dialog.showModal();
      await new Promise(resolve => dialog.addEventListener("close", resolve, {once:true}));
      return result;
    } finally {
      delete intent.dismiss;
      dialog.remove();
    }
  }
  async function signBoardMove(document, source, target, current) {
    const rollback = purchaseRollbackSteps(document.kind,document.status).find(step=>step.from===target);
    const proposed = copy(document), fields = proposed.fields;
    if (!source || !source.file_id.startsWith("local-")) applyProjectDetails(fields, commercialProjectDetails(source),proposed);
    const projectNo = boundWorkOrderProjectNumber({document:proposed, source});
    if (projectNo) fields.details.project_no = projectNo;
    if (proposed.kind === 'work_order' && !fields.order.estimated_cost && !fields.estimated_cost_cleared) {
      fields.order.estimated_cost = issuedQuoteCost(fields.order, source);
    }
    let action;
    if (document.kind === 'quote' && target !== 'Accepted' && (target === 'Lost' ||
        state.model.statuses.quote.indexOf(target) < state.model.statuses.quote.indexOf(document.status))) {
      if (target === 'Lost') {
        if (!await window.CeasefireDialogs.confirm('Mark Quote as Lost',
              'Clear the client acceptance and mark this Quote as Lost?', 'Mark as Lost', 'Cancel')) return;
      } else {
        const step = signingSteps.quote.find(item => item.from === target);
        const affected = signingSteps.quote.slice(signingSteps.quote.indexOf(step)).map(item => window.CeasefireI18n.translate(item.label));
        if (!await window.CeasefireDialogs.confirm('Clear signatures', {
          i18nSource:'Clear the signatures, names and dates for {0} and move this Quote to {1}?',
          i18nArgs:[affected.join(', '), window.CeasefireI18n.term(target)]
        }, 'Clear and move', 'Cancel')) return;
        action = {key:step.key, clear:true};
      }
    } else if (rollback) {
      if (!await confirmPurchaseRollback(proposed,rollback,state.cardIntent)) return;
      action={key:rollback.key,clear:true};
    } else {
      // A Lost quote can also be accepted, using the same client signing step as a Presented quote.
      const step = document.kind === 'quote' ? signingSteps.quote.find(item => item.next.includes(target)) : signingStep(document);
      const isInvoice = document.kind === 'invoice';
      const defaults = await signingDefaults(isInvoice ? {} : fields.order, step.key, isInvoice);
      if (isInvoice && !defaults.signature) throw new Error('Save your personal signature in Settings before signing an invoice.');
      if (!current()) return;
      const values = await boardSigningDialog(proposed, source, step, target, defaults, state.cardIntent);
      if (!values || !current()) return;
      action = await chooseSigningAction(fields, step.key, {...defaults, ...values}, current);
      if (action && step.key === 'accepted_by') action.title = fields.rate_schedule.acceptance.title;
    }
    if ((!action && !(document.kind === 'quote' && target === 'Lost')) || !current()) return;
    if (!source) await window.CeasefireProjectPane?.beforeProjectSave?.();
    if (!current()) return;
    const saved = await saveDocumentFields(proposed, fields, source, {workspace:state.workspace, signatureAction:action, explicitlySaved:true,
      quoteBoardTarget:document.kind === 'quote' ? target : null});
    if (!current()) return;
    try {
      if (!source) {
        changed();
        if (!await load(state.revision, false, true) || !current()) return;
        await saveActiveProject();
      }
      linkedQuoteFeedback(saved.linked_quote_transition);
      acceptedQuoteFeedback(document.status, saved);
    } finally {
      // Refresh the register in place, including when saving the owner file needs a retry.
      if (current() && await load()) renderCards();
    }
  }
  function resetSectionFields(fields, kind, first) {
    const steps = signingSteps[kind];
    const order = {...fields.order}, signatures = {...fields.signatures};
    if (kind==='invoice') {
      delete signatures[first];
      order[first]=''; order[signatureDates[first]]='';
      return {...fields, order, signatures};
    }
    if(kind==='quote'){
      for(const step of steps.slice(steps.findIndex(item=>item.key===first))) {
        if(step.key==='accepted_by')continue;
        delete signatures[step.key];order[step.key]='';order[signatureDates[step.key]]='';
      }
      return {...fields,order,signatures,rate_schedule:{...fields.rate_schedule,acceptance:{accepted_by:'',title:'',signature:'',date:''}}};
    }
    for (const {key} of steps.slice(steps.findIndex(step => step.key === first))) {
      delete signatures[key];
      for (const name of [key, signatureDates[key], ...(state.model.signature_section_inputs[kind][key] || [])]) {
        if (Object.hasOwn(order,name)) order[name] = '';
      }
    }
    return {...fields, order, signatures, ...(first === 'details_by' ? {estimated_cost_cleared:true} : {})};
  }
  function refreshClearedSection(fields) {
    for (const control of root().querySelectorAll('[data-order-field]')) {
      control.value = fields.order[control.dataset.orderField] || '';
    }
    const reason = root().querySelector('[data-order-field="rejection_reason"]')?.closest('label');
    if (reason) reason.hidden = fields.order.approval !== 'Rejected';
    if (!fields.order.attachments) root().querySelector('.commercial-legacy-file-references')?.remove();
    for (const disclosure of root().querySelectorAll('.commercial-tracking-legacy')) {
      if (!fields.order[disclosure.dataset.legacyField]) disclosure.remove();
    }
  }
  function paintSignature(preview, value, label) {
    preview.replaceChildren();
    if (value) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", `0 0 ${value.ratio * 100} 100`);
      svg.setAttribute("role","img"); svg.setAttribute("aria-label",label+" signature");
      for (const stroke of value.strokes) {
        const path = document.createElementNS(svg.namespaceURI,"polyline");
        path.setAttribute("points",stroke.map(p=>(p[0]*value.ratio*100)+","+(p[1]*100)).join(" "));
        path.setAttribute("fill","none"); path.setAttribute("stroke","currentColor"); path.setAttribute("stroke-width","1.5"); svg.append(path);
      }
      preview.append(svg);
    } else preview.append(uiNode("span","helper","Not signed"));
  }
  function signatureField(fields, key, label) {
    const wrap = node("div","field commercial-signature"), buttonRow = node("div","commercial-signature-actions"), preview=node("div","commercial-signature-preview");
    wrap.dataset.signatureField=key;
    wrap.dataset.signatureLabel=label;
    const value = fields.signatures?.[key];
    paintSignature(preview, value, label);
    const selected = state.editor;
    const sign = button("", async () => {
      if (state.busy || state.editor!==selected) return;
      const isQuote=selected.document.kind==='quote';
      try {validateSigningStep(selected,key);}catch(error){message(error.message,true);return;}
      state.busy=true;setDisabled(true);
      try {
        const isInvoice = selected.document.kind === 'invoice';
        const defaults=await signingDefaults(isQuote || isInvoice ? {} : fields.order,key,isQuote || isInvoice || selected.document.kind==='work_order');
        if (isInvoice && !defaults.signature) throw new Error('Save your personal signature in Settings before signing an invoice.');
        if(state.editor !== selected)return;
        const action=await chooseSigningAction(fields,key,defaults,()=>state.editor===selected);
        if (action && state.editor === selected) {
          paintSignature(preview, action.signature, label);
          const pending = statusLabel("span", "Saving…");
          pending.className = "commercial-signature-saving";
          pending.setAttribute("role", "status");
          preview.append(pending);
          try { await saveEditor(action); }
          finally { if (preview.isConnected) paintSignature(preview, fields.signatures?.[key], label); }
        }
      } catch (error) { message(error.message,true); }
      finally {if(state.editor === selected){state.busy=false;setDisabled(false);}}
    });
    sign.classList.add("icon-only","personal-signature-button");
    sign.title = (value ? "Change " : "Sign ") + label;sign.setAttribute("aria-label",sign.title);
    const signatureAction = value ? "Change {0}" : "Sign {0}";
    for (const attribute of ["title", "aria-label"]) window.CeasefireI18n?.attr(sign, attribute, signatureAction, [window.CeasefireI18n.term(label)]);
    sign.append(node("span"));
    async function reset() {
      if(state.busy || state.editor!==selected)return;
      if(selected.document.kind==='quote' || selected.document.kind==='invoice'){
        if(!value)return;
        const version=selected.document.version;
        const isInvoice=selected.document.kind==='invoice';
        const steps=signingSteps[selected.document.kind], index=steps.findIndex(step=>step.key===key);
        if(isInvoice && selected.document.status!==steps[index].next[0])return;
        const affected=isInvoice ? [steps[index]] : steps.slice(index);
        const detail = {i18nSource:isInvoice ? 'Clear the {0} signature and return this invoice to {1}?' : 'Clear the signatures, names and dates for {0} and move this Quote to {1}?',
          i18nArgs:[affected.map(step=>window.CeasefireI18n.translate(step.label)).join(', '), window.CeasefireI18n.term(steps[index].from)]};
        state.busy=true;setDisabled(true);
        try{
          if(await window.CeasefireDialogs.confirm("Clear signature",detail,"Clear","Cancel") &&
             state.editor===selected && selected.document.version===version)await saveEditor({key,clear:true});
        }finally{if(state.editor===selected){state.busy=false;setDisabled(false);}}
        return;
      }
      const doc = selected.document, steps = signingSteps[doc.kind], start = steps.findIndex(step => step.key === key);
      const status = selected.savedStatus;
      const position = status === 'Cancelled' ? steps.findIndex(step => step.key === 'reviewed_by') + 1
        : steps.findIndex(step => step.from === status);
      const target = position === -1 || start < position ? steps[start].from : status;
      const detail = target === status ? 'Clear inputs and signatures from this section onward? The order will stay in {0}.'
        : 'Clear inputs and signatures from this section onward and return the order to {0}?';
      const targetTerm = window.CeasefireI18n.term(target);
      const detailCopy = key === 'details_by' && value && hasLinkedQuote(doc, selected.source)
        ? {i18nSource:'{0} This sets the linked Quote to {1}.', i18nArgs:[
          window.CeasefireI18n.term(detail,[targetTerm]), window.CeasefireI18n.term('Presented')]}
        : {i18nSource:detail, i18nArgs:[targetTerm]};
      const version = doc.version;
      state.busy = true; setDisabled(true);
      try {
        const confirmed = await window.CeasefireDialogs.confirm('Clear section and later sections?', detailCopy, 'Clear section', 'Cancel');
        if (!confirmed || state.editor !== selected || doc.version !== version) return;
        if (version) await saveEditor({key, clear:true});
        else {
          Object.assign(fields, resetSectionFields(fields,doc.kind,key));
          refreshClearedSection(fields);
          const cost = root().querySelector('[data-order-cost]');
          if (cost) cost.value = formatEstimatedCost(fields.order.estimated_cost);
          markDirty();
        }
      } finally {
        if (state.editor === selected) {state.busy = false; setDisabled(false);}
      }
    }
    const clear = button("", reset);
    clear.classList.add("icon-only");
    clear.title = "Clear " + label;
    clear.setAttribute("aria-label", clear.title);
    window.CeasefireI18n?.attr(clear, "title", clear.title);
    window.CeasefireI18n?.attr(clear, "aria-label", clear.title);
    clear.append(resetIcon());
    buttonRow.append(preview,sign,clear);
    if (selected.document.kind === 'invoice') {
      const step=signingSteps.invoice.find(step=>step.key===key);
      sign.disabled=selected.document.status!==step.from;
      clear.disabled=!value || selected.document.status!==step.next[0];
      sign.toggleAttribute('data-inactive-invoice-step',sign.disabled);
      clear.toggleAttribute('data-inactive-invoice-step',clear.disabled);
    }
    const heading=node('span','',label);window.CeasefireI18n?.text(heading,label);
    wrap.append(heading,buttonRow);
    if (key === 'details_by' && hasLinkedQuote(selected.document, selected.source)) {
      const hint = linkedQuoteSigningHint();
      hint.id = 'commercial-linked-quote-signing-hint';
      sign.setAttribute('aria-describedby',hint.id);
      wrap.append(hint);
    }
    return wrap;
  }
  function attachWorkPanels(form) {
    const editor = state.editor, doc = editor.document, fields = doc.fields;
    const readRelated = () => editor.relatedRecords || editor.source?.related || state.model.documents;
    const staged = new Map();
    function quoteFiles() {
      const quoteId = fields.order.quote_id;
      if (doc.kind !== "work_order" || !quoteId) return [];
      const quote = readRelated().find(row => row.kind === "quote" && row.id === quoteId) ||
        (editor.linkedQuote?.id === quoteId ? editor.linkedQuote : null);
      return quote?.fields.files || [];
    }
    function visibleFiles() {
      const attached = fields.files || [];
      const hidden = new Set([...attached.map(file => file.id), ...(fields.excluded_quote_files || [])]);
      return [...attached, ...quoteFiles().filter(file => !hidden.has(file.id))];
    }
    const source = () => ({file_id:editor.source.file_id,revision:editor.source.revision});
    const readSource = () => (editor.relatedBaseRevision === editor.source?.revision && editor.relatedSource) || source();
    const panelWorkspace=state.workspace,panelContext=window.CeasefireProject?.runtimeContext?.();
    const current = () => state.editor === editor && state.workspace===panelWorkspace && panelWorkspace===currentWorkspace() && panelContext===window.CeasefireProject?.runtimeContext?.();
    editor.refreshRecords=async () => {
      const version=doc.version, revision=editor.source?.revision;
      const unchanged=()=>current() && version===doc.version && revision===editor.source?.revision;
      let latest, linkedSource;
      if (editor.source) {
        // Read newer links without changing the revision that protects unsaved edits.
        const anchor=editor.source.documentId || doc.id;
        let page=await request("register?refresh=1");
        while (unchanged() && page.scan_pending) page=await request("register");
        if (!unchanged()) return;
        const card=page.documents.find(item=>item.source_file===editor.source.file_id && item.id===anchor &&
          (!editor.source.projectId || item.project_id===editor.source.projectId));
        if (!card) throw Error("The linked document is unavailable. Refresh its board.");
        linkedSource=sourceFor(card);
        latest=await request("saved-open",{source:linkedSource,id:anchor});
      } else latest=await request("state?"+new URLSearchParams({workspace:panelWorkspace,compact:"1"}));
      if (!unchanged()) return;
      editor.relatedRecords=editor.source ? latest.related : latest.documents;
      editor.relatedSource=linkedSource;
      editor.relatedBaseRevision=revision;
      if (editor.source) {
        editor.source.quoteTotals=latest.quote_totals; editor.source.quoteRows=latest.quote_rows;
        editor.source.related=latest.related;
      } else {
        state.model.documents=latest.documents;
        state.model.quote_totals=latest.quote_totals; state.model.quote_rows=latest.quote_rows;
      }
      if(editor.refreshLinkOptions) editor.refreshLinkOptions(editor.relatedRecords);
      await editor.panels.refreshRecords();
    };
    const encode = blob => new Promise((resolve,reject)=>{
      const reader=new FileReader(); reader.onerror=()=>reject(new Error("The file could not be read."));
      reader.onload=()=>resolve(reader.result.split(",")[1]); reader.readAsDataURL(blob);
    });
    editor.panels=window.ClassifireWorkOrderPanels.attach(form, {
      fields, kind:doc.kind, id:doc.id, readRelated, visibleFiles, message, richEditor, isCurrent:current,
      canEdit:()=>current() && !state.busy && (!window.ClassifireAccess || window.ClassifireAccess.can('edit')),
      recipientLocked:()=>invoiceDetailsLocked(doc),
      registrationForClient:doc.kind==='invoice' ? ()=>editor.registrationForClient?.() : undefined,
      onRegistration:doc.kind==='invoice' ? (record,account)=>editor.selectInvoiceRegistration(record,account) : undefined,
      registrationInput:()=>editor.invoiceRegistrationInput,
      changeDetails:values=>{if(current() && !state.busy)editDocumentDetails(fields,values);}, projectDetails:projectDetailsSnapshot(editor.source), isSaved:()=>Boolean(doc.version),
      readProjectDetails:()=>projectDetailsSnapshot(editor.source),
      linkedProjectId:()=>editor.source
        ? editor.source.createdProject && editor.source.projectId
        : window.CeasefireProject?.hasCreatedProject?.() && state.model.project_id,
      purchaseOrderCost() {
        return readRelated().filter(row => row.kind === 'purchase_order' && row.status !== 'Cancelled'
            && row.fields.order.work_order_id === doc.id)
          .reduce((total, row) => total + (row.grand_total != null
            ? roundFraction(scaledDecimal(row.grand_total), 10000n) : summary(row.fields).total), 0n);
      },
      readLabour() {
        if (!doc.version) return {amount: '0.00'};
        const query = new URLSearchParams({document:doc.id});
        if (editor.source) {
          query.set('file', editor.source.file_id);
          query.set('project', editor.source.projectId);
          query.set('revision', readSource().revision);
        } else query.set('workspace', panelWorkspace);
        return request('work-order-labour?' + query);
      },
      readActivity() {
        if (!doc.version) return {events:[]};
        const query = new URLSearchParams({document:doc.id});
        if (editor.source) {
          query.set('file',editor.source.file_id); query.set('revision',readSource().revision);
        } else query.set('workspace',panelWorkspace);
        return request('activity?' + query);
      },
      async readRevisions() {
        if (!doc.version) return [];
        const query = new URLSearchParams({document:doc.id});
        if (editor.source) {
          query.set('file',editor.source.file_id); query.set('revision',readSource().revision);
        } else query.set('workspace',panelWorkspace);
        const {items} = await request('revisions?' + query);
        return items.map(({id,filename}) => ({filename, url:'/api/commercial/revisions?' + query + '&pdf=' + encodeURIComponent(id)}));
      },
      async writeActivity(activity) {
        if (!doc.version || !current() || state.busy) throw new Error("Finish the current document operation first.");
        state.busy=true;
        try {
          return await documentRequest('activity',{workspace_id:panelWorkspace,id:doc.id,version:doc.version,activity},editor.source);
        } finally { if(current())state.busy=false; }
      },
      participantSource() {
        if(!current())return null;
        if(editor.source)return editor.source.file_id.startsWith('local-') ? null : {selector:editor.source.file_id,revision:readSource().revision};
        const active=window.CeasefireProject?.context?.();
        const file=window.CeasefireProject?.projectPaneSnapshot?.().file;
        // A visible tab alone does not make an unfiled/history document part
        // of its Project. Require the saved file's recorded commercial owner
        // and current workspace to agree before reading local participants.
        if(!window.CeasefireProject?.hasCreatedProject?.() || !file?.source_project_id || file.source_project_id!==state.model?.project_id
          || state.model?.workspace_id!==panelWorkspace || file.save_token!==active?.project_token || file.revision!==active?.project_revision)return null;
        return active?.project_token ? {selector:'native:'+active.project_token,revision:active.project_revision} : null;
      },
      async writeNotes(notes) {
        if (!current() || state.busy) throw new Error("Finish the current document operation first.");
        if (!doc.version) { fields.notes=copy(notes); markDirty(); return; }
        state.busy=true;
        try {
          const saved = await documentRequest("notes",{workspace_id:state.workspace,id:doc.id,version:doc.version,notes},editor.source);
          if (!current()) return;
          fields.notes=saved.fields.notes || []; doc.version=saved.version; editor.pendingIssue=null;editor.pendingProjectDetails=null;
          void editor.panels.refreshHistory();
          if (!editor.source) changed();
          await load();
          if (!editor.source && !state.dirty) await saveActiveProject();
        } finally { state.busy=false; }
      },
      async upload(files) {
        if (!current() || state.busy) throw new Error("Finish the current document operation first.");
        state.busy=true;
        setDisabled(true);
        try {
          const existing=visibleFiles();
          if(existing.length+files.length>16 || files.some(f=>f.size>12*1024*1024) ||
              [...existing,...files].reduce((n,f)=>n+f.size,0)>32*1024*1024) throw new Error("Choose up to 16 files, 12 MiB per file and 32 MiB per document.");
          const incoming=[];
          for (const file of files) {
            const data={name:file.name,content:await encode(file)};
            const record=editor.source ? await request("saved-attachment",{source:source(),...data,
              ...(editor.source.file_id.startsWith("local-") ? {context_id:editor.source.documentId} : {})}) : await request("attachment",{workspace_id:state.workspace,...data});
            if (!current()) return;
            if (![...existing,...incoming].some(f=>f.id===record.id)) incoming.push(record);
            staged.set(record.id,file);
          }
          if(incoming.length) {fields.files=[...(fields.files || []),...incoming];markDirty();}
        } finally {state.busy=false;if(current())setDisabled(false);}
      },
      async download(file) {
        const fileOwner = (fields.files || []).some(item => item.id === file.id) ? doc.id : fields.order.quote_id;
        let href, objectUrl=false;
        if(staged.has(file.id)) {href=URL.createObjectURL(staged.get(file.id));objectUrl=true;}
        else if(editor.source) {
          const data=await request("saved-read-attachment",{source:readSource(),id:fileOwner,file_id:file.id});
          const raw=atob(data.content), bytes=Uint8Array.from(raw, ch=>ch.charCodeAt(0));
          href=URL.createObjectURL(new Blob([bytes],{type:data.mime}));objectUrl=true;
        } else href=`/api/commercial/attachment/${encodeURIComponent(file.id)}?workspace=${encodeURIComponent(state.workspace)}&document=${encodeURIComponent(fileOwner)}`;
        const link=node("a"); link.href=href; link.download=file.name; link.click();
        if(objectUrl) setTimeout(()=>URL.revokeObjectURL(href),30000);
      },
      removeFile(file) {
        if (!current() || state.busy) return;
        if (quoteFiles().some(item => item.id === file.id))
          fields.excluded_quote_files = [...new Set([...(fields.excluded_quote_files || []), file.id])];
        fields.files=(fields.files || []).filter(f=>f.id!==file.id); staged.delete(file.id); markDirty();
      },
      async openRelated(card) {
        if (!current() || state.busy) return;
        const actor=window.ClassifireAccess?.user?.id;
        const source=editor.source && readSource();
        if ((state.dirty || editor.panels.activityDirty()) && !await leaveEditor()) return;
        if (!await window.CeasefireProject.openCommercial(card.kind)) return;
        if (panelWorkspace!==currentWorkspace() || panelContext!==window.CeasefireProject?.runtimeContext?.() ||
            actor!==window.ClassifireAccess?.user?.id || state.kind!==card.kind || state.busy || state.dirty) return;
        // Same-board navigation does not reload the board. Use the peer from the
        // refreshed editor snapshot, including the exact file revision for saved cards.
        if (card.kind===doc.kind) {
          await openCard(source ? {...card,source_file:source.file_id,source_revision:source.revision} : card);
          return;
        }
        const actual=editor.source ? state.savedCards.find(item=>item.source_file===editor.source.file_id && item.id===card.id)
          : state.model.documents.find(item=>item.id===card.id);
        if(actual) await openCard(actual); else message("The linked document is unavailable. Refresh its board.",true);
      }
    });
  }
  function rateSchedule(fields) {
    const section = node("section", "card commercial-rate-schedule"), schedule = fields.rate_schedule;
    section.append(uiNode("h2", "", "Schedule of Rates"), field("Schedule of Rates introduction", textarea(schedule.introduction, value => fields.rate_schedule.introduction = value)));
    const rates = node("div", "commercial-rate-grid");
    for (const [key, label, unit] of [
      ["ordinary_time", "Ordinary time", "per hour · 7:00am to 3:30pm"],
      ["time_and_half", "Time and a half", "per hour · 3:30pm to 5:30pm and night shifts"],
      ["double_time", "Double time", "per hour · after 5:30pm and weekends"],
      ["site_remobilisation", "Mobilisation", "per occasion"],
      ["equipment", "Equipment", "% added to Hire Rate"],
      ["materials", "Materials", "% added to Cost Rate"]
    ]) {
      const control = input(schedule.rates[key], value => { fields.rate_schedule.rates[key] = value; rememberRate(key, value, control); }, "number");
      control.dataset.rateKey = key;
      control.min = "0";
      control.max = "1000000000";
      control.step = "any";
      control.addEventListener("change", () => { if (control.dataset.rateInvalid !== "true") void flushRateDefaults().catch(() => {}); });
      const row = field(label, control);
      row.append(node("span", "helper", (key === "equipment" || key === "materials" ? "" : (fields.currency || "AUD") + " ") + unit));
      rates.append(row);
    }
    // Acceptance remains in the saved document and PDF, not the quote editor.
    section.append(rates);
    const remembered = node("div", "commercial-rate-defaults-notice"), status = node("p", "helper commercial-rate-defaults-status");
    status.setAttribute("role", "status");
    const retry = uiButton("Retry remembering rates", () => void flushRateDefaults({retry:true}).catch(() => {}));
    retry.classList.add("commercial-rate-defaults-retry"); retry.hidden = true;
    window.CeasefireI18n?.text(retry, "Retry remembering rates");
    remembered.append(status, retry); section.append(remembered);
    // Reading defaults never replaces a saved document's own rate snapshot.
    void loadRateDefaults().catch(error => { rateDefaults.error = error; rateDefaultsNotice(); });
    queueMicrotask(rateDefaultsNotice);
    section.querySelectorAll("h2,.field>span").forEach(element => window.CeasefireI18n?.text(element, element.textContent));
    section.querySelectorAll("input,textarea").forEach(element => window.CeasefireI18n?.attr(element, "aria-label", element.getAttribute("aria-label")));
    return section;
  }
  function issuedQuoteCost(order, source, linkedQuote) {
    if (!order.quote_id) return '';
    let reference = order.quote_reference;
    if (!reference) {
      const quotes = linkedQuote ? [linkedQuote] : source ? source.related : state.model.documents;
      const projectNo = commercialProjectDetails(source).project_no.trim();
      reference = quotes?.find(doc => doc.id === order.quote_id && doc.kind === 'quote'
        && doc.fields.details.project_no.trim() === projectNo)?.last_number;
    }
    const totals = source ? source.quoteTotals : state.model.quote_totals;
    return totals?.[order.quote_id]?.[reference] ?? '';
  }
  const amountNumberFormat = new Intl.NumberFormat('en-AU', {minimumFractionDigits:2, maximumFractionDigits:2});
  const quotePriceFormat = new Intl.NumberFormat('en-AU', {minimumFractionDigits:2, maximumFractionDigits:6});
  const purchasePriceFormat = new Intl.NumberFormat('en-AU', {useGrouping:false, maximumFractionDigits:2});
  function formatEstimatedCost(value) {
    return value && Number.isFinite(Number(value)) ? amountNumberFormat.format(value) : value;
  }
  function renderOrderFields(form, fields) {
    const isWorkOrder = state.kind === "work_order";
    const linkKey = isWorkOrder ? "quote_id" : "work_order_id";
    const projectNo=fields.details.project_no.trim();
    const owner = state.editor;
    let choices;
    let costControl;
    let costEdited = Boolean(fields.order.estimated_cost);
    let progressTable;
    const applyQuoteCost = () => {
      if (costEdited || fields.estimated_cost_cleared) return;
      fields.order.estimated_cost = issuedQuoteCost(fields.order, state.editor.source, state.editor.linkedQuote);
      if (costControl) costControl.value = formatEstimatedCost(fields.order.estimated_cost);
    };
    if (isWorkOrder) {
      applyQuoteCost();
      initializeWorkTracking(fields,state.editor.source);
    }
    const linked = node("select");
    const blank = uiNode("option", "", isWorkOrder ? "Select an issued Quote…" : "No Work Order linked");
    blank.value = "";
    owner.refreshLinkOptions = records => {
      choices = (owner.linkedQuote ? [records.find(item=>item.id===owner.linkedQuote.id) || owner.linkedQuote] : records).filter(item => isWorkOrder
        ? item.kind === "quote" && item.last_number && (!projectNo || item.fields.details.project_no.trim()===projectNo)
        : item.kind === "work_order" && item.fields.order.work_order_reference).filter(item => !owner.document.version || (item.fields.currency || "AUD") === (fields.currency || "AUD"));
      linked.replaceChildren(blank);
      for (const item of choices) {
        const quoteNumber = owner.document.version > 0 && fields.order.quote_id === item.id && fields.order.work_order_reference ? fields.order.quote_reference : item.last_number;
        const option = node("option", "", window.ClassifireDocumentBoard.linkedDocumentLabel(item, undefined, isWorkOrder ? quoteNumber : item.fields.order.work_order_reference));
        option.value = item.id;
        linked.append(option);
      }
      if (fields.order[linkKey] && !choices.some(item => item.id === fields.order[linkKey])) {
        const retained = node("option", "", isWorkOrder ? fields.order.quote_reference : fields.order.work_order_reference);
        retained.value = fields.order[linkKey];
        linked.append(retained);
      }
      linked.value = fields.order[linkKey] || "";
    };
    owner.refreshLinkOptions(owner.source?.related || state.model.documents);
    linked.dataset.orderLink = linkKey;
    linked.disabled = isWorkOrder && state.editor.quoteLinkLocked;
    const reference = input(state.editor.document.reference || (isWorkOrder ? fields.order.work_order_reference : ""), () => {});
    reference.readOnly = true;
    reference.placeholder = "Assigned on Save";
    window.CeasefireI18n?.attr(reference,"placeholder","Assigned on Save");
    reference.dataset.orderReference = "true";
    linked.addEventListener("change", () => {
      fields.order[linkKey] = linked.value;
      const selected = choices.find(item => item.id === linked.value);
      if (!owner.document.version) {
        fields.currency = selected ? selected.fields.currency || "AUD" : window.ClassifireCurrency.code;
        renderTotals();
      }
      if (isWorkOrder) {
        fields.order.quote_reference = selected?.last_number || "";
        delete fields.excluded_quote_files;
        state.editor.panels?.repaintFiles();
        if (selected && !state.editor.recipientEdited) {
          copyQuoteRecipient(fields, selected);
          refreshEditorProjectDetails();
        }
        delete fields.work_tracking;
        for(const key of ['progress_by','claimed_by']) {
          if(fields.signatures)delete fields.signatures[key];
          fields.order[key]='';fields.order[signatureDates[key]]='';
        }
        initializeWorkTracking(fields,state.editor.source);
        if(progressTable)renderWorkProgress(progressTable,fields);
        for(const [key,label] of [['details_by','Requested by'],['progress_by','Progress signed by'],['claimed_by','Claim signed by']]) {
          const signature=form.querySelector(`[data-signature-field="${key}"]`);
          if(signature)signature.replaceWith(signatureField(fields,key,label));
        }
        form.querySelectorAll('[data-order-field="progress_by"],[data-order-field="progress_date"],[data-order-field="claimed_by"],[data-order-field="claim_date"]').forEach(control=>control.value='');
        const linkedNumber=boundWorkOrderProjectNumber(state.editor) || commercialProjectDetails(state.editor.source).project_no;
        fields.details.project_no=linkedNumber;
        const number=root()?.querySelector('[data-project-detail="project_no"]');if(number)number.value=linkedNumber;
        applyQuoteCost();
        updateOrderSectionVisibility(form);
      } else {
        fields.order.work_order_reference = selected?.fields.order.work_order_reference || "";
      }
      markDirty();
    });
    const groups = isWorkOrder ? [
      ["Work order details", [["start_date","Proposed start date"],["end_date","Proposed end date"],["urgency","Category / urgency"],["subject","Subject"],["description","Description of works"],["estimated_cost","Estimated cost (including GST)"],["details_by","Requested by"],["details_date","Details review date"]]],
      ["Work order review", [["approval","Approval"],["reviewed_by","Reviewed by"],["review_date","Review date"]]],
      ["Safety / Insurance Documents", [["prepared_by","Prepared by"],["prepared_date","Date"]]],
      ["Works in Progress", [["completed_percent","% completed"],["progress_by","Progress signed by"],["progress_date","Date"]]],
      ["Work Order Claim", [["claimed_by","Claim signed by"],["claim_date","Date"]]],
      ["Work Order Completion", [["certification","Certification details"],["completion","Completion"],["closed_by","Closed by"],["closed_date","Date"]]]
    ] : [["Purchase order information", [["work_order_reference", "WO Reference"], ["supplier", "Supplier company"], ["payment_terms", "Payment terms"], ["supplier_contact", "Supplier contact"], ["supplier_email", "Supplier email"], ["ship_to_name", "Site contact"], ["site_contact_number", "Site contact number"], ["delivery_method", "Delivery or pickup"], ["ship_to_address", "Ship to address"], ["delivery_date", "Delivery date and time"], ["expense_type", "Type of expense"]]], ["Request", [["requested_by", "Requested by"], ["requested_date", "Request date"]]], ["Approval", [["approval", "Approval"], ["rejection_reason", "Rejection reason"], ["reviewed_by", "Approved by"], ["review_date", "Approval date"]]], ["Sent by", [["sent_by", "Sent by"], ["sent_date", "Sent date"]]], ["Procurement verification", [["verification", "Verification method, specification, result and actions"], ["verified_by", "Verified by"], ["verified_date", "Verification date"]]]];
    for (const [title, items] of groups) {
      const section = node("section", "card commercial-order-fields");
      if(!isWorkOrder && title==='Purchase order information')section.classList.add('commercial-purchase-information');
      if(isWorkOrder && title==='Work order details')section.classList.add('commercial-work-details');
      section.append(uiNode("h2", "", title));
      if (isWorkOrder && title === "Safety / Insurance Documents") {
        const create = uiButton("Create SWMS", async () => {
          if (owner !== state.editor || state.busy || linkedNavigation || !requireProject(owner.source)) return;
          const context = window.CeasefireProject.runtimeContext(), actor = window.ClassifireAccess?.user?.id;
          linkedNavigation = true;
          try {
            if ((state.dirty || owner.panels?.activityDirty()) && !await leaveEditor()) return;
            if (context !== window.CeasefireProject.runtimeContext() || actor !== window.ClassifireAccess?.user?.id) return;
            await window.CeasefireProject.createWorkOrderSWMS(owner.source, create);
          } finally { linkedNavigation = false; }
        }, true);
        create.classList.add("commercial-create-swms");
        window.CeasefireI18n?.text(create, "Create SWMS");
        section.append(create);
      }
      if (isWorkOrder && title === 'Work Order Claim') {
        const create = createInvoiceButton();
        create.classList.add('commercial-create-invoice');
        section.append(create);
        if (fields.order.claim) {
          const history = node('details','commercial-tracking-legacy');
          history.dataset.legacyField = 'claim';
          history.append(statusLabel('summary','Previous notes'),node('p','',fields.order.claim));
          section.append(history);
        }
      }
      const purchaseGroups = new Map();
      if (section.classList.contains('commercial-purchase-information')) {
        for (const [label, keys] of [
          ['Supplier details', ['supplier','payment_terms','supplier_contact','supplier_email']],
          ['Site contact', ['ship_to_name','site_contact_number']],
          ['Delivery details', ['delivery_method','ship_to_address','delivery_date']]
        ]) {
          const group = orderFieldset(label);
          for (const key of keys) purchaseGroups.set(key, group);
          section.append(group);
        }
      }
      let dates,personPair,personDate,rejectionField,workScope;
      for (const [key, label] of items) {
        const fieldHost = purchaseGroups.get(key) || section;
        if (key === 'subject') {
          workScope = node('div','commercial-work-scope');
          const control = input(fields.order.subject, value => fields.order.subject = value);
          control.maxLength = 1000; control.dataset.orderField = key;
          const subject = field(label, control);
          window.CeasefireI18n?.text(subject.firstChild, label);
          window.CeasefireI18n?.attr(control, 'aria-label', label);
          workScope.append(subject); section.append(workScope);
          continue;
        }
        if(key==='completed_percent') {
          progressTable=node('div','commercial-work-tracking');progressTable.dataset.trackingField=key;
          renderWorkProgress(progressTable,fields);section.append(progressTable);
          const legacy=fields.order.progress;
          if(legacy) {
            const disclosure=node('details','commercial-tracking-legacy');
            disclosure.dataset.legacyField = 'progress';
            const summary=uiNode('summary','','Previous notes');window.CeasefireI18n?.text(summary,'Previous notes');
            disclosure.append(summary,node('p','',legacy));section.append(disclosure);
          }
          continue;
        }
        if (["quote_reference", "work_order_reference"].includes(key)) continue;
        if (key === "estimated_cost") {
          costControl = input(formatEstimatedCost(fields.order.estimated_cost), value => {
            if (value === '' && fields.order.estimated_cost) fields.estimated_cost_cleared = true;
            else if (value !== '') delete fields.estimated_cost_cleared;
            fields.order.estimated_cost = costControl.validity.patternMismatch ? value : value.replaceAll(',', '');
            costEdited = value !== '';
          });
          costControl.inputMode = "decimal";
          costControl.pattern = String.raw`-?(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?|\.\d{1,2})`;
          costControl.addEventListener("blur", () => {
            if (!costControl.validity.patternMismatch) costControl.value = formatEstimatedCost(fields.order.estimated_cost);
          });
          costControl.dataset.orderCost = "true";
          costControl.setAttribute("aria-label", label);
          const costFiles=node('div','commercial-work-cost-files');
          const clientPO=input(fields.order.client_po_no || '',value=>fields.order.client_po_no=value);
          clientPO.maxLength=1000;clientPO.dataset.orderField='client_po_no';
          costFiles.append(field('Client PO No.',clientPO),field(label,costControl));section.append(costFiles);
          window.CeasefireI18n?.attr(clientPO,'aria-label','Client PO No.');
          continue;
        }
        if (Object.hasOwn(signatureDates,key)) {
          section.dataset.signingSection = key;
          const row=node('div','commercial-signer-row'),name=input(fields.order[key],value=>fields.order[key]=value);
          name.dataset.orderField=key;
          name.dataset.signingRequired='';
          const nameField=field('Name',name);name.setAttribute('aria-label',label+' name');
          window.CeasefireI18n?.attr(name,'aria-label',label+' name');
          personPair=node('div','commercial-field-pair commercial-review-person-details');personPair.append(nameField);
          personDate=signatureDates[key];
          row.append(signatureField(fields,key,label),personPair);
          section.append(row);
          continue;
        }
        if(!isWorkOrder && key==='delivery_date') {
          const group=node('div','field commercial-delivery-field'),caption=node('span','',label),controls=node('div','commercial-delivery-datetime');
          const id='commercial-delivery-'+state.editor.document.id;
          caption.id=id;group.setAttribute('role','group');group.setAttribute('aria-labelledby',id);
          const date=input(fields.order.delivery_date,value=>fields.order.delivery_date=value,'date');
          const time=input(fields.order.delivery_time,value=>fields.order.delivery_time=value,'time');
          date.dataset.orderField='delivery_date';time.dataset.orderField='delivery_time';
          date.setAttribute('aria-label','Delivery date');time.setAttribute('aria-label','Delivery time');time.step='60';
          for(const control of [date,time])window.CeasefireI18n?.attr(control,'aria-label',control.getAttribute('aria-label'));
          controls.append(date,time);group.append(caption,controls);
          group.hidden=fields.order.delivery_method!=='Delivery';
          fieldHost.append(group);continue;
        }
        if(!isWorkOrder && ['supplier','supplier_contact','ship_to_name'].includes(key)) {
          const owner=state.editor, workspace=state.workspace, context=window.CeasefireProject?.runtimeContext?.();
          const current=()=>state.editor===owner && workspace===state.workspace && workspace===currentWorkspace() && context===window.CeasefireProject?.runtimeContext?.() && !state.busy;
          const account=data=>{
            if(fields.order.supplier_account_id)return data.accounts?.find(item=>item.id===fields.order.supplier_account_id);
            const fold=window.ClassifireCommercialDirectory.fold;
            const rows=(data.accounts || []).filter(item=>fold(item.company)===fold(fields.order.supplier));
            return rows.length===1?rows[0]:null;
          };
          function update(values){if(!current())return;Object.assign(fields.order,values);root().querySelectorAll('[data-order-field]').forEach(control=>control.value=fields.order[control.dataset.orderField] || '');markDirty();owner.panels?.refreshProjectDetails(projectDetailsSnapshot(owner.source));}
          const search=window.ClassifireCommercialDirectory.field(label,{kind:key==='supplier'?'accounts':'contacts',value:fields.order[key],read:()=>fields.order[key],isCurrent:current,message,
            country:()=>fields.currency==='NZD'?'NZ':'AU',
            account:key==='ship_to_name' ? undefined : account,onDirectory:data=>void owner.panels?.refreshDirectory(data),filter: key==='supplier_contact' ? (contact,data)=>!fields.order.supplier || !!account(data) && (contact.account_id===account(data).id || contact.account_id===undefined && window.ClassifireCommercialDirectory.fold(contact.company)===window.ClassifireCommercialDirectory.fold(fields.order.supplier)) : undefined,
            onInput(value){
              if(value===fields.order[key])return;
              if(key==='supplier')update({supplier:value,supplier_account_id:'',supplier_contact:'',supplier_contact_id:'',supplier_email:''});
              else if(key==='supplier_contact')update({supplier_contact:value,supplier_contact_id:'',...(fields.order.supplier_contact_id || !value ? {supplier_email:''}:{})});
              else update({ship_to_name:value,site_contact_id:'',...(fields.order.site_contact_id || !value ? {site_contact_number:''}:{})});
            },onSelect(item,data){
              if(key==='supplier'){
                const different=fields.order.supplier_account_id ? item.id!==fields.order.supplier_account_id : item.company!==fields.order.supplier;
                update({supplier:item.company,supplier_account_id:item.id,...(different?{supplier_contact:'',supplier_contact_id:'',supplier_email:''}:{})});
              }else if(key==='ship_to_name')update({ship_to_name:item.name,site_contact_id:item.id,site_contact_number:item.phone || ''});
              else {
                const company=data.accounts?.find(company=>company.id===item.account_id);
                update({supplier_contact:item.name,supplier_contact_id:item.id,supplier_email:item.email || '',supplier_account_id:item.account_id || '',supplier:company?.company || item.company || ''});
              }
            }});
          if (key==='supplier') owner.supplierSearch=search;
          search.input.dataset.orderField=key;fieldHost.append(search.element);continue;
        }
        const choices = isWorkOrder ? (key === "urgency" ? workOrderUrgencies : key === "approval" ? Object.keys(reviewOutcomes.work_order) : key==='certification' ? certificationChoices : key==='completion' ? Object.keys(completionOutcomes) : null)
          : key === "approval" ? Object.keys(reviewOutcomes.purchase_order) : key === "expense_type" ? ["Labour", "Materials", "Services", "Hire", "Other"] : key === "delivery_method" ? ["Delivery", "Pickup"] : null;
        let control;
        if (choices) {
          const options = ["",...choices];
          if (fields.order[key] && !options.includes(fields.order[key])) options.push(fields.order[key]);
          control = select(options, fields.order[key], value => {
            fields.order[key] = value;
            if(!isWorkOrder && key==='approval' && rejectionField)rejectionField.hidden=value!=='Rejected';
            if(!isWorkOrder && key==='delivery_method') {
              const delivery=section.querySelector('.commercial-delivery-field');
              if(delivery)delivery.hidden=value!=='Delivery';
            }
          });
          for(const option of control.options)if(choices.includes(option.value))window.CeasefireI18n?.text(option,option.value);
        } else control = key.endsWith("_date") ? input(fields.order[key], value => fields.order[key] = value, "date")
          : key==='site_contact_number' ? input(fields.order[key], value => fields.order[key]=value, 'tel') : textarea(fields.order[key], value => fields.order[key] = value);
        if(key==='site_contact_number')control.maxLength=60;
        if (key === 'ship_to_address') {
          control.dataset.addressSearch = '';
          control.autocomplete = 'shipping street-address';
        }
        if(!isWorkOrder && key==='rejection_reason')control.maxLength=1000;
        if(!isWorkOrder && title==='Purchase order information' && control.tagName==='TEXTAREA')control.rows=1;
        control.dataset.orderField=key;
        if (key===personDate || key==='approval' || key==='completion')control.dataset.signingRequired='';
        const item = field(label, control);
        if(!isWorkOrder && key==='rejection_reason'){rejectionField=item;item.hidden=fields.order.approval!=='Rejected';}
        if(isWorkOrder && key==='description')item.classList.add('commercial-work-description');
        if (isWorkOrder && ["start_date","end_date"].includes(key)) {
          if (!dates) { dates = node("div", "commercial-field-pair commercial-proposed-dates"); section.append(dates); }
          dates.append(item);
        } else if(isWorkOrder && key==='description')workScope.append(item);
        else if(key===personDate && personPair)personPair.append(item);
        else fieldHost.append(item);
      }
      if (!isWorkOrder && title === "Request") {
        const summary = node("div", "commercial-purchase-summary");
        section.classList.add("commercial-purchase-request");
        const totals = form.querySelector(".commercial-totals");
        form.append(summary); summary.append(section);
        if (totals) summary.append(totals);
      } else form.append(section);
      section.querySelectorAll('h2,.field>span').forEach(element=>window.CeasefireI18n?.text(element,window.CeasefireI18n.source(element)));
      if (!isWorkOrder && title === "Purchase order information") {
        form.append(node("section", "commercial-lines"), uiButton("Add line item", () => addCustomLine(fields)),
          node("div", "commercial-totals"));
      }
    }
    updateOrderSectionVisibility(form);
    return [field(isWorkOrder ? "Linked Quote" : "Linked Work Order", linked),
            field(isWorkOrder ? "WO Reference" : "Purchase Order No.", reference)];
  }
  function updateOrderSectionVisibility(host) {
    const editor = state.editor;
    const steps = signingSteps[editor.document.kind];
    if (!steps) return;
    const fields = editor.document.fields;
    let visible = true;
    for (const {key} of steps) {
      const section = host.querySelector(`[data-signing-section="${key}"]`);
      if (section) section.hidden = !visible;
      if (key === "details_by" && editor.legacyDetailsSignoff) continue;
      visible = visible && signerComplete(fields, key) && (key !== "reviewed_by" || fields.order.approval === "Approved");
    }
  }
  function initializeWorkTracking(fields, source) {
    if (fields.work_tracking) return;
    const quoteRows = source ? source.quoteRows : state.model.quote_rows;
    const template = quoteRows?.[fields.order.quote_id]?.[fields.order.quote_reference];
    if (template) fields.work_tracking = copy(template);
  }
  function renderWorkProgress(host, fields, dirty = true) {
    host.replaceChildren();
    if (!fields.work_tracking) {
      const text = fields.order.quote_id ? 'The original issued Quote rows are unavailable.' : 'Select an issued Quote to track work.';
      host.append(statusLabel('p',text));
      host.firstElementChild.className = 'helper';
      return;
    }
    const table = node('table'), head = node('thead'), headers = node('tr'), body = node('tbody');
    for (const title of ['Product / Service','Quantity','Notes','% completed'])
      headers.append(statusLabel('th',title));
    head.append(headers);
    fields.work_tracking.rows.forEach((row,index) => {
      const tr = node('tr'), noteCell = node('td'), cell = node('td');
      tr.dataset.trackingLine = row.line_id;
      // Saving refreshes row objects in the open editor. Resolve each edit by
      // its issued line ID so later saves keep the latest percentages and notes.
      const write = (key,value) => {
        const current = fields.work_tracking.rows.find(item => item.line_id === row.line_id);
        if (current) current[key] = value;
      };
      const note = textarea(row.notes || '',value => write('notes',value),dirty);
      note.rows = 1;
      note.maxLength = 2000;
      note.dataset.trackingNotes = row.line_id;
      note.setAttribute('aria-label',`Notes ${index+1}`);
      window.CeasefireI18n?.attr(note,'aria-label','Notes {0}',[index+1]);
      noteCell.append(note);
      const control = input(row.completed_percent,value => write('completed_percent',value),'number',dirty);
      control.min = '1';
      control.max = '100';
      control.step = '0.000001';
      control.setAttribute('aria-label',`% completed ${index+1}`);
      window.CeasefireI18n?.attr(control,'aria-label','% completed {0}',[index+1]);
      cell.append(control);
      tr.append(node('td','',row.description), node('td','',row.quantity), noteCell, cell);
      body.append(tr);
    });
    table.append(head,body);
    host.append(table);
  }
  function renderBoardTracking(host, draft, source, stepKey, target) {
    host.replaceChildren();
    if (draft.kind !== 'work_order') return () => true;
    const requirements = state.model.requirements.save.work_order[target] || [];
    const progress = requirements.find(spec => spec.type === 'completed');
    if (!progress) return () => true;
    const fields = draft.fields;
    initializeWorkTracking(fields, source);
    const rows = fields.work_tracking?.rows || [];
    const editProgress = stepKey === 'progress_by' || !requirementPresent(progress,fields);
    const needsInvoice = requirements.some(spec => spec.type === 'claimed' && !requirementPresent(spec,fields));
    if (!editProgress && !needsInvoice && fields.order.quote_id) return () => true;

    const linked = node('input');
    linked.readOnly = true;
    linked.value = fields.order.quote_reference || '';
    const linkedField = field('Linked Quote', linked);
    window.CeasefireI18n?.text(linkedField.firstElementChild, 'Linked Quote');
    window.CeasefireI18n?.attr(linked, 'aria-label', 'Linked Quote');
    host.append(linkedField);
    const notice = node('p','helper');
    notice.setAttribute('role','alert');
    notice.tabIndex = -1;
    host.append(notice);
    function explain(message) {
      notice.hidden = !message;
      notice.textContent = message;
      if (message) window.CeasefireI18n?.text(notice, message);
    }
    if (!fields.order.quote_id || !rows.length) {
      explain(fields.order.quote_id ? 'The original issued Quote rows are unavailable or changed. Reopen this Work Order.' :
        'Select an issued Quote to track work.');
      return () => { notice.focus(); return false; };
    }
    if (needsInvoice) {
      explain('Record a progress claim on a linked invoice before signing this claim.');
      return () => { notice.focus(); return false; };
    }
    explain('');
    const table = node('div','commercial-work-tracking');
    table.dataset.trackingField = 'completed_percent';
    renderWorkProgress(table,fields,false);
    table.addEventListener('input', () => explain(''));
    host.append(table);
    return () => {
      if (requirementPresent(progress,fields)) return true;
      explain('Record a completed percentage before signing work progress.');
      table.querySelector('input')?.focus();
      return false;
    };
  }
  function renderEstimateOptions() {
    const container = root()?.querySelector(".commercial-estimate-options");
    if (!container) return;
    container.replaceChildren();
    const selected = new Set(linkedIds(state.editor.document.fields.lines));
    for (const estimate of state.editor.source?.estimates || window.CeasefireEstimates?.list?.() || [{
      id: "estimate-1",
      name: "Current estimate"
    }]) {
      const label = node("label", "commercial-check"),
        checkbox = node("input");
      checkbox.type = "checkbox";
      checkbox.checked = selected.has(estimate.id);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) selected.add(estimate.id);else selected.delete(estimate.id);
        void refreshEstimates([...selected]);
      });
      label.append(checkbox, node("span", "", estimate.name));
      container.append(label);
    }
  }
  async function capturedEstimates(options) {
    if (state.editor?.source) return {estimates: state.editor.source.estimates};
    if (!window.CeasefireEstimates?.capture) throw new Error("The project estimate workspace is unavailable.");
    return window.CeasefireEstimates.capture(options);
  }
  async function deriveCaptured(editor, workspace, captured, selectedIds, full = false) {
    // One result per exact captured estimate, confined to this editor. Sharing
    // in-flight work also prevents the read-only preview and a selection change
    // recalculating the same large schedule. Save and issue always revalidate.
    const currency = editor.document.fields.currency || "AUD";
    const available = new Map(captured.estimates.map(item => [item.id, item]));
    const missing = [];
    for (const id of selectedIds) {
      const item = available.get(id);
      if (!item) throw new Error("Choose estimates from the current project.");
      const fingerprint = JSON.stringify([currency, item]);
      let cached = editor.derivedEstimates.get(id);
      if (cached?.fingerprint !== fingerprint) {
        cached = {fingerprint, captured}; editor.derivedEstimates.set(id, cached);
      }
      if (!(full ? cached.full : cached.fullValue || cached.preview)) missing.push({id, cached});
    }
    if (missing.length) {
      const needed = new Set(missing.map(item => item.id));
      const pending = documentRequest("derive", {workspace_id: workspace, ...captured, fields:{currency},
        estimates:captured.estimates.filter(item => needed.has(item.id)), selected_ids: [...needed],
        ...(!full ? {include_scope_tables:false} : {})}, editor.source);
      for (const {id, cached} of missing) {
        const key = full ? "full" : "preview";
        cached[key] = pending.then(result => {
          const group = result.scope_groups.find(item => item.estimate_id === id);
          const value = {
            line: result.lines.find(item => item.estimate_id === id),
            source: result.sources.find(item => item.estimate_id === id),
            scope: group.scope,
            tables: result.scope_tables.slice(group.table_start, group.table_start + group.table_count)
          };
          cached[full ? "fullValue" : "previewValue"] = value;
          if (full) cached.fullError = null;
          return value;
        }).catch(error => {
          if (editor.derivedEstimates.get(id) === cached) {
            delete cached[key];
            if (full) cached.fullError = error;
            else if (!cached.full) editor.derivedEstimates.delete(id);
          }
          throw error;
        });
      }
    }
    const selected = await Promise.all(selectedIds.map(id => {
      const cached = editor.derivedEstimates.get(id);
      return full ? cached.full : cached.fullValue || cached.preview;
    }));
    return {lines: selected.map(item => item.line), sources: selected.map(item => item.source),
      scope: selected.map(item => item.scope).join(""), scope_tables: selected.flatMap(item => item.tables),
      preview_tables:selected.flatMap((item,index) => item.tables.map((table,tableIndex) => ({...table,previewKey:`${selectedIds[index]}/${tableIndex}`})))};
  }
  async function loadScopeTables(estimateId, editor) {
    const cached = editor.derivedEstimates.get(estimateId), workspace = state.workspace;
    const context = window.CeasefireProject?.runtimeContext?.();
    const current = () => state.editor === editor && workspace === state.workspace && workspace === currentWorkspace()
      && context === window.CeasefireProject?.runtimeContext?.() && editor.derivedEstimates.get(estimateId) === cached;
    if (!cached) throw new Error("The selected estimate changed. Select it again to refresh its schedule.");
    try {
      await deriveCaptured(editor, workspace, cached.captured, [estimateId], true);
      if (!current()) return;
      editor.scopeTables = linkedIds(editor.document.fields.lines).flatMap(id => {
        const entry = editor.derivedEstimates.get(id);
        return ((entry?.fullValue || entry?.previewValue)?.tables || []).map((table,index)=>({...table,previewKey:`${id}/${index}`}));
      });
      renderScope();
    } catch (error) {
      if (current()) renderScope();
      throw error;
    }
  }
  async function refreshScopePreview() {
    const editor = state.editor;
    const workspace = state.workspace;
    const context = window.CeasefireProject?.runtimeContext?.();
    const revision = ++editor.scopeRevision;
    const current = () => editor === state.editor && revision === editor.scopeRevision
      && workspace === state.workspace && workspace === currentWorkspace()
      && context === window.CeasefireProject?.runtimeContext?.();
    try {
      const captured = await capturedEstimates({readOnly:true, commercial:true});
      if (!current()) return;
      const derived = await deriveCaptured(editor, workspace, captured, linkedIds(editor.document.fields.lines));
      if (!current()) return;
      editor.scopeTables = derived.preview_tables;
      renderScope();
    } catch (error) {
      if (current()) message("The scope preview could not be refreshed. " + error.message, true);
    }
  }
  async function refreshEstimates(selectedIds) {
    const editor = state.editor;
    if (!editor) return false;
    const workspace = state.workspace;
    const context = window.CeasefireProject?.runtimeContext?.();
    ++editor.scopeRevision;
    state.busy = true;
    setDisabled(true);
    message("Updating linked estimates…");
    try {
      const captured = await capturedEstimates({commercial:true});
      if (editor !== state.editor || workspace !== state.workspace || context !== window.CeasefireProject?.runtimeContext?.()) return;
      const derived = await deriveCaptured(editor, workspace, captured, selectedIds);
      if (editor !== state.editor || workspace !== state.workspace || workspace !== currentWorkspace() || context !== window.CeasefireProject?.runtimeContext?.()) return;
      const fields = editor.document.fields,
        previous = new Map(fields.lines.map(line => [line.estimate_id, line]));
      const customLines = fields.lines.filter(line => !line.estimate_id);
      if (derived.lines.length + customLines.length > summaryItemLimit) throw Error(summaryItemLimitMessage);
      fields.lines = derived.lines.map(line => ({
        ...line,
        size: "",
        comments: "",
        ...(previous.has(line.estimate_id) ? {
          description: previous.get(line.estimate_id).description,
          quantity: previous.get(line.estimate_id).quantity
        } : {})
      })).concat(customLines);
      fields.scope_tables = derived.scope_tables;
      editor.scopeTables = derived.preview_tables;
      fields.sources = derived.sources;
      if (!fields.scope || fields.scope === editor.generatedScope) fields.scope = derived.scope;
      editor.generatedScope = derived.scope;
      markDirty();
      renderEstimateOptions();
      renderLines();
      renderScope();
      message("");
      return true;
    } catch (error) {
      if (editor === state.editor && workspace === state.workspace) {
        message(error.message, true);
        renderEstimateOptions();
      }
      return false;
    } finally {
      if (editor === state.editor && workspace === state.workspace) {
        state.busy = false;
        setDisabled(false);
      }
    }
  }
  function addCustomLine(fields) {
    if (fields.lines.length >= summaryItemLimit) {
      message(summaryItemLimitMessage, true);
      return false;
    }
    fields.lines.push({estimate_id: "", description: "", quantity: "1", unit_price: "0", size: "", comments: ""});
    markDirty();
    renderLines();
    return true;
  }
  function renderLines() {
    const host = root()?.querySelector(".commercial-lines");
    if (!host || !state.editor) return;
    clearPricingPickers();
    host.replaceChildren(uiNode("h2", "", state.kind === "quote" ? "Quote summary" : "Request summary"));
    const owner=state.editor,workspace=state.workspace,context=window.CeasefireProject?.runtimeContext?.();
    const fields = state.editor.document.fields,
      table = node("table"),
      head = node("thead"),
      header = node("tr");
    if(state.kind==='purchase_order')table.classList.add('commercial-po-lines');
    for (const label of ["Product / Service", "Quantity", "Unit price", "Total", ...(state.kind === "purchase_order" ? ["Size", "Comments", "Actions"] : [])]) header.append(uiNode("th", "", label));
    head.append(header);
    table.append(head);
    const body = node("tbody");
    fields.lines.forEach((line, index) => {
      const row = node("tr"),
        description = node("td"),
        quantity = node("td"),
        unit = node("td"),
        total = node("td", "commercial-line-total");
      const descriptionInput = state.kind === "purchase_order" ? input(line.description, value => line.description=value) : textarea(line.description,value=>line.description=value);
      if(state.kind==='purchase_order')descriptionInput.type='search';
      descriptionInput.rows = 1;
      descriptionInput.classList.add("commercial-line-description");
      const resize = () => { if (descriptionInput.tagName === "TEXTAREA") resizeDescription(descriptionInput); };
      descriptionInput.addEventListener("input", resize);
      const descriptionControls = node("div", "commercial-line-description-controls");
      descriptionControls.append(descriptionInput);
      description.append(descriptionControls);
      const quantityInput = input(line.quantity, value => {
        line.quantity = value;
        renderTotals();
      }, "number");
      quantityInput.min = "0";
      quantityInput.step = "any";
      quantity.append(quantityInput);
      const purchasePrice = state.kind === 'purchase_order';
      const isQuote = state.kind === "quote";
      function displayedPrice() {
        const value = line.unit_price;
        if (!/^[+-]?(?:\d+(?:\.\d{0,6})?|\.\d{1,6})(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value))) return value;
        if (isQuote) {
          const symbol = fields.currency === 'NZD' ? 'NZ$' : '$';
          return (Number(value) < 0 ? '-' : '') + symbol + quotePriceFormat.format(Math.abs(Number(value)));
        }
        return purchasePrice ? purchasePriceFormat.format(value) : value;
      }
      const price = input(displayedPrice(), value => {
        if (isQuote) {
          const pastedAmount = value.trim().match(/^([+-]?)(?:(?:(?:NZ|AU)?\$|AUD|NZD)\s*)?(\d{1,3}(?:,\d{3})+|\d+)(\.\d*)?$/i);
          if (pastedAmount) value = pastedAmount[1] + pastedAmount[2].replaceAll(",", "") + (pastedAmount[3] || "");
        }
        line.unit_price = purchasePrice && value !== '' ? purchasePriceFormat.format(value) : value;
        if (purchasePrice && (/\.\d{3}/.test(value) || /e/i.test(value))) price.value = line.unit_price;
        renderTotals();
      }, isQuote ? "text" : "number");
      if (isQuote) {
        price.inputMode = "decimal";
        price.readOnly = !!line.estimate_id;
        if (!price.readOnly) {
          price.addEventListener("focus", () => {
            price.value = line.unit_price;
            price.select();
          });
          price.addEventListener("blur", () => { price.value = displayedPrice(); });
        }
      } else {
        price.min = "-1000000000";
        price.step = purchasePrice ? "0.01" : "any";
      }
      for (const [control, label] of [[descriptionInput,"Product / Service"],[quantityInput,"Quantity"],[price,"Unit price"]]) {
        control.setAttribute("aria-label", label + " " + (index + 1));
        if (window.CeasefireI18n) window.CeasefireI18n.attr(control, "aria-label", "{0} {1}", [window.CeasefireI18n.term(label), index + 1]);
      }
      unit.append(price);
      if(state.kind==='purchase_order' || state.kind==='quote' && !line.estimate_id){
        const cleanup=window.ClassifireCommercialPricing?.attach(descriptionInput,{
        currency:()=>fields.currency || "AUD",
        ...(state.kind==='purchase_order' ? {searchItems:async query=>{
          const data=await request(owner.source ? 'supplier-products' : 'supplier-products?workspace='+encodeURIComponent(workspace));
          const needle=query.trim().toLocaleLowerCase();
          return data.products.map((item,index)=>({...item,searchId:String(index)})).filter(item=>[item.label,item.code].join(' ').toLocaleLowerCase().includes(needle)).slice(0,30).map(item=>({id:item.searchId,name:item.label,description:item.label,unit_price:Number(item.supplier_price ?? 0),supplierPrice:item.supplier_price}));
        }} : {}),
        isCurrent:()=>!state.busy && state.editor===owner && workspace===state.workspace && workspace===currentWorkspace()
          && context===window.CeasefireProject?.runtimeContext?.() && row.isConnected && fields.lines.includes(line),
        onSelect(item){
          line.description = item.description;
          line.unit_price = purchasePrice ? (item.supplierPrice == null ? '' : purchasePriceFormat.format(item.unit_price))
            : String(Number(Number(item.unit_price).toFixed(6)));
          if(state.kind==='purchase_order' && item.supplierPrice==null)message('No supplier price is recorded for this item. Enter its purchase price.');
          descriptionInput.value=line.description;price.value=displayedPrice();
          resize();markDirty();renderTotals();
        }
        });
        if(typeof cleanup==='function')(owner.pricingCleanups ||= []).push(cleanup);
      }
      row.append(description, quantity, unit, total);
      if (state.kind === "quote" && !line.estimate_id) {
        const remove = button("", () => {
          fields.lines.splice(index, 1);
          markDirty();
          renderLines();
        });
        remove.classList.add("icon-only", "commercial-remove-row", "trash-button");
        remove.setAttribute("aria-label", "Remove row"); remove.title = "Remove row";
        window.CeasefireI18n?.attr(remove, "aria-label", "Remove row");
        window.CeasefireI18n?.attr(remove, "title", "Remove row");
        remove.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 6h18M8 6V3h8v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>';
        descriptionControls.append(remove);
      }
      if (state.kind === "purchase_order") {
        const size = node("td"),
          comments = node("td"),
          actions = node("td");
        size.append(input(line.size, value => line.size = value));
        const comment = textarea(line.comments, value => line.comments = value);
        comment.rows = 1; comment.classList.add("commercial-line-comments");
        comment.setAttribute("aria-label", `Comments ${index+1}`);
        comment.addEventListener("input", () => resizeDescription(comment));
        comments.append(comment);
        const remove = button("", () => {
          fields.lines.splice(index, 1);
          markDirty();
          renderLines();
        });
        remove.classList.add("icon-only", "commercial-remove-line", "trash-button");
        remove.setAttribute("aria-label", "Remove line item"); remove.title = "Remove line item";
        remove.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 6h18M8 6V3h8v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/></svg>';
        actions.append(remove);
        row.append(size, comments, actions);
      }
      body.append(row);
    });
    table.append(body);
    const scroll = node("div", "table-scroll");
    scroll.append(table);
    host.append(scroll);
    requestAnimationFrame(() => {
      if (!body.isConnected || !body.getBoundingClientRect().width) return;
      // New textareas share a table. Read all heights together so opening a
      // 500-line quote does not force the whole table to lay out for every row.
      const controls = [...body.querySelectorAll("textarea")];
      controls.forEach(control => { control.style.height = "auto"; });
      const heights = controls.map(control => Math.max(42, control.scrollHeight + 2));
      controls.forEach((control, index) => { control.style.height = heights[index] + "px"; });
    });
    renderTotals();
  }
  function resizeDescription(control) {
    if (!control.isConnected || !control.getBoundingClientRect().width) return;
    control.style.height = "auto";
    control.style.height = `${Math.max(42, control.scrollHeight + 2)}px`;
  }
  function renderTotals() {
    if (!state.editor || state.editor.document.kind === "invoice") return;
    const totals = summary(state.editor.document.fields),
      host = root()?.querySelector(".commercial-totals");
    root()?.querySelectorAll(".commercial-line-total").forEach((cell, index) => cell.textContent = totals.money(totals.rows[index]));
    if (host) {
      host.replaceChildren();
      for (const [label, value] of [["Subtotal", totals.subtotal], ["GST ({0}%)", totals.gst], ["Grand total", totals.total]]) {
        const line = node("p");
        const caption = node("strong", "", label.replace("{0}", totals.gstPercent));
        window.CeasefireI18n?.text(caption, label, [totals.gstPercent]);
        line.append(caption, node("span", "", totals.money(value)));
        host.append(line);
      }
    }
  }
  function renderScope() {
    const host = root()?.querySelector(".commercial-scope");
    if (!host) return;
    const opened = new Set([...host.querySelectorAll("details[open]")].map(item => item.dataset.scopeKey));
    host.replaceChildren(uiNode("h2", "", "Scope of Works"));
    host.append(uiNode("p", "helper", "The PDF includes the complete Full Schedule for every selected estimate."));
    for (const [index, scope] of state.editor.scopeTables.entries()) {
      const details = node("details"),
        table = node("table"),
        head = node("thead"),
        header = node("tr");
      const scopeKey = scope.previewKey || `saved/${index}`;
      details.dataset.scopeKey = scopeKey;
      details.append(node("summary", "", scope.title));
      if (scope.pending) {
        const editor = state.editor, cached = editor.derivedEstimates.get(scope.estimate_id);
        const notice = node("p", "helper", cached?.fullError ? "The schedule could not be loaded. Retry to view its rows." : "Expand to load the complete schedule.");
        const retry = uiButton("Retry loading schedule", () => void load()); retry.hidden = !cached?.fullError;
        let loading = false;
        const load = async () => {
          if (loading) return; loading = true; retry.disabled = true; details.setAttribute("aria-busy", "true");
          notice.textContent = "Loading schedule…";
          try { await loadScopeTables(scope.estimate_id, editor); }
          catch { /* The current editor renders its retry state after failure. */ }
          finally { loading = false; details.removeAttribute("aria-busy"); }
        };
        details.append(notice, retry);
        details.addEventListener("toggle", () => { if (details.open && !cached?.fullError) void load(); });
        details.open = opened.has(scopeKey); host.append(details); continue;
      }
      scope.headers.forEach(text => header.append(node("th", "", text)));
      head.append(header);
      table.append(head);
      const body = node("tbody");
      let populated = false;
      details.addEventListener("toggle", () => {
        if (!details.open || populated) return;
        populated = true;
        const rows = document.createDocumentFragment();
        scope.rows.forEach(values => {
          const row = node("tr");
          values.forEach(value => row.append(node("td", "", value)));
          rows.append(row);
        });
        body.append(rows);
      });
      table.append(body);
      const scroll = node("div", "table-scroll");
      scroll.append(table);
      details.append(scroll);
      details.open = opened.has(scopeKey);
      host.append(details);
    }
  }
  function setDisabled(disabled) {
    if(disabled)state.editor?.panels?.closeSearches();
    root()?.querySelectorAll(".commercial-work-layout button,.commercial-work-layout input,.commercial-work-layout textarea,.commercial-work-layout select").forEach(control => {
      if (control.closest(".commercial-follow-ups")) return;
      control.disabled = disabled || control.matches('[data-inactive-invoice-step],[data-inactive-invoice-control]') ||
        (control.classList.contains("commercial-editor-refresh") && Boolean(state.editor?.refreshingRecords));
    });
    root()?.querySelectorAll(".commercial-rich-input").forEach(control => control.contentEditable = String(!disabled));
    const followUpHost=root()?.querySelector(".commercial-follow-ups");
    if(followUpHost)followUpHost.inert=disabled;
    if (!disabled) state.editor?.panels?.updateActivity?.();
    if (!disabled && state.kind === "work_order" && state.editor?.quoteLinkLocked) {
      const linked = root()?.querySelector('[data-order-link="quote_id"]');
      if (linked) linked.disabled = true;
      const number = root()?.querySelector('input[aria-label="Project number"]');
      if (number) number.readOnly = true;
    }
  }
  function captureDocumentOperation() {
    const editor=state.editor,projectDetails=projectDetailsSnapshot(editor?.source);
    return {editor,workspace:state.workspace,context:window.CeasefireProject?.runtimeContext?.(),projectDetails,
      projectFingerprint:JSON.stringify(projectDetails)};
  }
  function assertDocumentOperation(operation) {
    if(operation.editor!==state.editor || operation.workspace!==state.workspace || operation.workspace!==currentWorkspace()
      || operation.context!==window.CeasefireProject?.runtimeContext?.()
      || operation.projectFingerprint!==JSON.stringify(projectDetailsSnapshot(operation.editor.source)))
      throw new Error("The Project details changed while saving. Reopen this document to use the current Project details.");
  }
  function validateRecipient(editor) {
    const recipient = editor.document.fields.details;
    if (editor.recipientEdited && recipient.client && !recipient.account_id)
      throw new Error("Choose an existing Company for this Client, or add a new Company.");
  }
  async function persist(captured, explicitlySaved, operation, signatureAction = null, payment = null) {
    assertDocumentOperation(operation);
    validateRecipient(operation.editor);
    operation.editor.followUpEditor?.validate();
    const {editor,workspace,projectDetails}=operation, document=editor.document;
    if(editor.billingDirectory)await editor.billingDirectory;
    assertDocumentOperation(operation);
    if(explicitlySaved && document.kind==='invoice' && document.status==='Draft')editor.prepareInvoiceBilling?.();
    const lockedNumber=boundWorkOrderProjectNumber(editor);
    if(!editor.source)applyProjectDetails(document.fields,commercialProjectDetails(),document);
    if(lockedNumber)document.fields.details.project_no=lockedNumber;
    // Quote saves regenerate schedules and source hashes from the captured
    // estimates on the server. Old generated tables can be several MiB.
    let fields = document.kind === 'quote' ? {...document.fields, scope_tables: [], sources: []} : document.fields;
    if (payment && !payment.removeId) {
      const invoice = fields.invoice;
      fields = {...fields, invoice:{...invoice, payments:[...(invoice.payments || []), payment]}};
    }
    const wordingChanges = [];
    if (editor.originalWording) {
      for (const [key, value] of Object.entries(quoteWording(fields))) {
        if (key === "terms" && editor.resetTerms !== undefined && value === editor.resetTerms) wordingChanges.push("reset_terms");
        else if (value !== editor.originalWording[key]) wordingChanges.push(key);
      }
    }
    const saved = await saveDocumentFields(document, fields, editor.source, {
      workspace, signatureAction, explicitlySaved, projectDetails, captured, wordingChanges,
      followUpActions:document.follow_up?.actions, removePaymentId:payment?.removeId
    });
    assertDocumentOperation(operation);
    const {linked_quote_transition, ...stored} = saved;
    adoptSaved(stored);
    if (signatureAction?.clear) refreshClearedSection(editor.document.fields);
    if (state.editor.source) state.editor.source.documentId = saved.id;
    state.dirty = false;
    if (!state.editor.source) changed();
    // A board-wide file scan can take several batches. Finish the document
    // and its owner file first; refresh external cards when returning to them.
    editor.refreshBoard = true;
    if (!editor.source) {
      const needsLocalBillingSource = explicitlySaved && editor.billingPendingKey && !window.CeasefireProject.context().project_token;
      await load(++state.revision, false, !needsLocalBillingSource);
    }
    assertDocumentOperation(operation);
    return saved;
  }
  function saveDocumentFields(document, fields, source, {workspace, signatureAction, explicitlySaved, projectDetails, captured, followUpActions, quoteBoardTarget, wordingChanges, removePaymentId}) {
    if (signatureAction?.clear) {
      fields = resetSectionFields(fields, document.kind, signatureAction.key);
    } else if (signatureAction && signatureAction.key !== 'accepted_by') {
      const {key,signature,name,date}=signatureAction;
      fields={...fields, signatures:{...fields.signatures,[key]:signature},
        order:{...fields.order,[key]:name,[signatureDates[key]]:date}};
    }
    return documentRequest("save", {
      workspace_id: workspace,
      id: document.id,
      version: document.version,
      kind: document.kind,
      status: document.status,
      ...(removePaymentId ? {remove_payment_id:removePaymentId} : {}),
      fields,
      ...(wordingChanges?.length ? {quote_wording: wordingChanges} : {}),
      ...(followUpActions ? {follow_up_actions:followUpActions} : {}),
      ...(signatureAction ? {signature_actions:[signatureAction]} : {}),
      ...(quoteBoardTarget ? {quote_board_target:quoteBoardTarget} : {}),
      ...(!source ? {project_details:projectDetails || projectDetailsSnapshot()} : {}),
      ...(explicitlySaved && !quoteBoardTarget && !source && !window.CeasefireProject.context().project_token ? {retain_unfiled:true} : {}),
      ...captured
    }, source);
  }
  function acceptedQuoteFeedback(previousStatus, saved) {
    if (saved.kind === "quote" && saved.status === "Accepted" && previousStatus !== saved.status)
      window.CeasefireButtonSounds?.quoteAccepted?.();
  }
  function linkedQuoteFeedback(transition) {
    if (transition?.status === "Accepted" && transition.previous_status !== "Accepted")
      window.CeasefireButtonSounds?.quoteAccepted?.();
  }
  function adoptSaved(saved) {
    saved = workflowDocument(saved);
    const fields = state.editor.document.fields;
    state.editor.derivedEstimates.clear();
    ++state.editor.scopeRevision;
    Object.assign(fields, saved.fields);
    if (saved.kind === "quote") {
      state.editor.originalWording = quoteWording(fields);
      delete state.editor.resetTerms;
    }
    if (!saved.fields.signatures) delete fields.signatures;
    if (!saved.fields.estimated_cost_cleared) delete fields.estimated_cost_cleared;
    state.editor.savedStatus = saved.status;
    state.editor.quoteLinkLocked = Boolean(saved.fields.order.quote_id);
    state.editor.scopeTables = copy(fields.scope_tables || []);
    Object.assign(state.editor.document, saved, {
      fields
    });
    state.editor.mountFollowUps?.();
    state.editor.repaintInvoice?.();
    state.editor.panels?.repaintFiles();
    state.editor.pendingIssue=null;
    state.editor.pendingProjectDetails=null;
    state.editor.legacyDetailsSignoff=isLegacyWorkOrder(saved);
    updateOrderSectionVisibility(root());
    for (const wrap of root()?.querySelectorAll('[data-signature-field]') || []) {
      const {signatureField:key,signatureLabel:label}=wrap.dataset;
      for(const name of [key,signatureDates[key]]) {
        const input=root().querySelector(`[data-order-field="${name}"]`);
        if(input)input.value=fields.order[name] || '';
      }
      wrap.replaceWith(signatureField(fields,key,label));
    }
    updateRequiredFields();
    renderLines();
    renderScope();
    const reference = root()?.querySelector("[data-order-reference]");
    if (reference) reference.value = saved.reference || "";
    const cost = root()?.querySelector("[data-order-cost]");
    if (cost) cost.value = formatEstimatedCost(fields.order.estimated_cost);
    void state.editor.panels?.refreshCosts?.();
    void state.editor.panels?.refreshRevisions?.();
    root()?.querySelectorAll('[data-project-detail]').forEach(control=>{control.value=fields.details[control.dataset.projectDetail] || '';});
    refreshQuoteIdentifiers();
    state.editor.panels?.refreshProjectDetails(projectDetailsSnapshot(state.editor.source));
    // Rebuilt controls must stay locked while the owning project file is being written.
    if(state.busy)setDisabled(true);
  }
  async function prepareCompanySelection(editor) {
    if (await window.ClassifireBusinessNumbers?.waitForSelection?.(root()) === false || state.editor !== editor) return false;
    try {
      if (editor.registrationForClient?.()) return await editor.linkRegisteredCompany();
      const picker=editor.supplierSearch || editor.panels?.recipientSearch;
      return !picker?.registrationForClient() || await picker.linkRegisteredCompany();
    }
    catch (error) { message(error.message,true); return false; }
  }
  async function saveEditor(signatureAction = null, payment = null) {
    if (!state.editor || (state.busy && !signatureAction)) return;
    if (!await prepareCompanySelection(state.editor) || (state.busy && !signatureAction)) return;
    // The server validates the resulting signed stage with its new ink and metadata.
    if(!signatureAction || state.editor.document.kind !== 'quote')try {validateReadiness('save');} catch(error) {message(error.message,true);return;}
    const operation=captureDocumentOperation();
    state.busy = true;
    setDisabled(true);
    try {
      if(!operation.editor.source) {
        // Let an invoice PDF finish its in-flight project snapshot before recording a receipt.
        if (payment) {
          state.syncingProject = true;
          try { await window.CeasefireDownloads?.finishCurrentProjectSave?.(); }
          finally { state.syncingProject = false; }
          assertDocumentOperation(operation);
        }
        validateRecipient(operation.editor);
        await window.CeasefireProjectPane?.beforeProjectSave?.();
      }
      await flushRateDefaults();
      assertDocumentOperation(operation);
      const captured = state.kind === "quote" ? await capturedEstimates() : {};
      const saved = await persist(captured, true, operation, signatureAction, payment);
      const source = state.editor.source;
      const inFile = source ? !source.file_id.startsWith("local-") : await saveActiveProject();
      linkedQuoteFeedback(saved.linked_quote_transition);
      const document=operation.editor.document;
      const invoiceSync=document.fields.invoice?.company_sync;
      if(document.kind==='invoice' && invoiceSync && invoiceSync.id!==operation.editor.completedInvoiceSync) {
        const active=window.CeasefireProject.context(),owner=source ? {file_id:source.file_id,revision:source.revision} :
          inFile ? {project_token:active.project_token,revision:active.project_revision} : state.model.localBillingSources?.get(document.id);
        if(!owner)throw new Error('Reopen the saved invoice before updating the billing Company.');
        await request('complete-invoice-billing',{source:owner,id:document.id,version:document.version,sync_key:invoiceSync.id});
        operation.editor.completedInvoiceSync=invoiceSync.id;
        operation.editor.billingPendingKey='';
        if(state.editor===operation.editor)await operation.editor.refreshInvoiceCompany?.();
      }
      message(inFile
        ? "Document saved. Its linked project file is updated." : "Document saved. It is available on the board.");
      return true;
    } catch (error) {
      message(error.message, true);
    } finally {
      state.busy = false;
      setDisabled(false);
    }
  }
  async function downloadEditor(button = root()?.querySelector(".commercial-download-pdf")) {
    if (state.busy || !state.editor) return;
    if (!await prepareCompanySelection(state.editor) || state.busy) return;
    try {validateReadiness('issue');} catch(error) {message(error.message,true);return;}
    const operation=captureDocumentOperation();
    state.busy = true;
    setDisabled(true);
    try {
      if(!operation.editor.source) {
        validateRecipient(operation.editor);
        await window.CeasefireProjectPane?.beforeProjectSave?.();
      }
      await flushRateDefaults();
      assertDocumentOperation(operation);
      if(state.editor.pendingIssue && state.editor.pendingProjectDetails!==JSON.stringify(projectDetailsSnapshot(state.editor.source))) {
        state.editor.pendingIssue=null;state.editor.pendingProjectDetails=null;
      }
      if (!state.editor.pendingIssue) {
        const captured = state.kind === "quote" ? await capturedEstimates() : {},
          saved = await persist(captured, false, operation);
        state.editor.pendingIssue = {
          workspace_id: state.workspace,
          id: saved.id,
          kind: saved.kind,
          version: saved.version,
          request_id: crypto.randomUUID(),
          ...captured
        };
        state.editor.pendingProjectDetails=JSON.stringify(projectDetailsSnapshot(state.editor.source));
      }
      const source = state.editor.source;
      const result = source ? await documentRequest("issue", state.editor.pendingIssue, source) : await window.CeasefireDownloads.save("/api/commercial/issue", state.editor.pendingIssue, {
        button
      });
      if (result?.cancelled) {
        message("Download cancelled.");
        return;
      }
      state.editor.pendingIssue = null;
      state.editor.pendingProjectDetails = null;
      if (!source) changed();
      await load();
      const latest = source ? result.document : state.model.documents.find(document => document.id === state.editor.document.id);
      if (latest) adoptSaved(copy(latest));
      else renderBoard();
      window.CeasefireNotifications?.rememberDownload?.(result);
      message(`PDF saved as ${result?.filename || latest?.last_number || "the numbered document"}.`, false,
        {scrollToMessage: operation.editor === state.editor && state.kind === "invoice"});
    } catch (error) {
      const text = error.message.includes("document workspace belongs to a different project")
        ? "Save the project, then download this document again. " + error.message
        : error.message;
      message(text, true);
    } finally {
      state.busy = false;
      setDisabled(false);
    }
  }
  async function completeProjectSnapshot() {
    if ((state.busy && !state.syncingProject) || state.dirty) throw new Error("Save or discard commercial document edits before saving the project.");
    const workspace = currentWorkspace();
    if (!workspace) return null;
    return request(`snapshot?workspace=${encodeURIComponent(workspace)}`);
  }
  function clearPricingPickers() {
    state.editor?.pricingCleanups?.forEach(cleanup=>cleanup());
    if(state.editor)state.editor.pricingCleanups=[];
  }
  window.CeasefireCommercial = {
    activate, leaveEditor, richEditor,
    async openLinkedProject(bid, button) {
      if (!bid?.source || state.busy || linkedNavigation) return false;
      linkedNavigation=true;
      try {
        const context=window.CeasefireProject?.runtimeContext?.(),actor=window.ClassifireAccess?.user?.id;
        if (!await leaveEditor() || context!==window.CeasefireProject?.runtimeContext?.() || actor!==window.ClassifireAccess?.user?.id) return false;
        await window.CeasefireProject?.openLinkedProject(bid,button);
        return true;
      } finally { linkedNavigation=false; }
    },
    async openLinkedCard(card, expectedRevision) {
      if (!card || !names[card.kind] || typeof card.id !== "string" || !card.source_file || state.busy || linkedNavigation) return false;
      linkedNavigation=true;
      try {
        const context=window.CeasefireProject?.runtimeContext?.(),actor=window.ClassifireAccess?.user?.id;
        if (state.dirty && !await leaveEditor()) return false;
        if (context!==window.CeasefireProject?.runtimeContext?.() || !await window.CeasefireProject.openCommercial(card.kind)) return false;
        if (context!==window.CeasefireProject?.runtimeContext?.() || actor!==window.ClassifireAccess?.user?.id || state.kind!==card.kind || state.busy || state.dirty) return false;
        const actual=state.savedCards.find(item=>item.id===card.id && item.source_file===card.source_file);
        const target = actual || card;
        await openCard(expectedRevision ? {...target,source_revision:expectedRevision} : target);
        return state.editor?.document?.id===card.id && state.editor?.source?.file_id===card.source_file;
      } finally { linkedNavigation=false; }
    },
    projectDetailsChanged() {
      if(state.editor && !state.editor.source)refreshEditorProjectDetails();
      else if(!state.editor && state.model)renderCards();
    },
    projectNumberAssigned(details) {
      const document = state.editor?.document;
      if (!document || state.editor.source || document.fields.details.project_no || !details?.project_no) return;
      document.fields.details.project_no = details.project_no;
      const control = root()?.querySelector('input[aria-label="Project number"]');
      if (control) control.value = details.project_no;
      refreshQuoteIdentifiers();
      if (!document.version) markDirty();
    },
    async openFromEstimate(kind = "quote") {
      if (!names[kind]) return;
      if (state.busy || state.dirty || !requireProject()) return;
      const context = window.CeasefireProject?.runtimeContext?.();
      if (state.kind !== kind || state.model?.workspace_id !== currentWorkspace()) await activate(kind);
      const workspace = currentWorkspace();
      if (context === window.CeasefireProject?.runtimeContext?.() && workspace && state.workspace === workspace && state.kind === kind && state.model?.workspace_id === workspace && !state.busy && !state.dirty) await openNew(true);
    },
    completeProjectSnapshot,
    async prepareProject(value, workspace_id) {
      return {
        value: copy(value || null),
        workspace_id
      };
    },
    applyProject(prepared) {
      clearPricingPickers();
      state.cardIntent?.dismiss?.();
      state.workspace = prepared?.workspace_id || null;
      state.model = null;
      state.boardScope = null;
      state.savedCards = [];
      state.editor = null;
      state.cardIntent = null;
      state.dirty = false;
      state.busy = false;
      state.changed = false;
      state.revision++;
    },
    projectFingerprint() {
      return JSON.stringify({
        workspace: state.workspace,
        documents: state.model?.snapshot,
        editor: state.editor?.document,
        editor_project_details: state.editor ? projectDetailsSnapshot(state.editor.source) : null,
        pending_project_details:state.editor?.pendingProjectDetails,
        dirty: state.dirty
      });
    },
    hasPendingOperation() {
      return state.busy || state.dirty || Boolean(state.editor?.panels?.activityDirty?.()) || Boolean(rateDefaults.saving || rateDefaults.pending.size);
    },
    hasProjectChanges() {
      return state.changed || state.dirty || Boolean(state.editor?.panels?.activityDirty?.());
    },
    markProjectSaved(saved, captured) {
      if (!captured || JSON.stringify(state.model?.snapshot) === JSON.stringify(captured)) state.changed = false;
    }
  };
  window.addEventListener("classifire:member-rate-changed", () => {
    if (state.kind === "work_order") void state.editor?.panels?.refreshCosts?.();
  });
  window.addEventListener("beforeunload", event => {
    if (rateDefaults.saving || rateDefaults.pending.size) { event.preventDefault(); event.returnValue = ""; }
  });
  const openRegisterMenus = () => document.querySelectorAll(":is(.commercial-columns-menu,.record-view-menu,.commercial-card-menu)[open]");
  document.addEventListener("click", event => {
    for (const menu of openRegisterMenus()) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    for (const menu of openRegisterMenus()) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });
  const positionOpenMenus = () => document.querySelectorAll(".commercial-card-menu[open]").forEach(positionCardMenu);
  window.addEventListener("resize", positionOpenMenus);
  window.addEventListener("resize", () => {
    document.querySelectorAll("textarea.commercial-line-description,.commercial-line-comments").forEach(resizeDescription);
  });
  document.addEventListener("scroll", event => {
    if (!event.target.closest?.(".commercial-menu-options")) positionOpenMenus();
  }, true);
})();
