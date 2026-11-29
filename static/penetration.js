(() => {
  "use strict";
  // Bind application-owned copy only; node() remains safe for user and source text.
  const uiText = (element, source, args = []) => {
    if (window.CeasefireI18n) return window.CeasefireI18n.text(element, source, args);
    element.textContent = String(source).replace(/\{(\d+)\}/g, (match, index) => args[index] === undefined ? match : String(typeof args[index] === "function" ? args[index]() : args[index])); return element;
  };
  const uiAttr = (element, name, source, args = []) => {
    if (window.CeasefireI18n) return window.CeasefireI18n.attr(element, name, source, args);
    const value = String(source).replace(/\{(\d+)\}/g, (match, index) => args[index] === undefined ? match : String(typeof args[index] === "function" ? args[index]() : args[index]));
    element.setAttribute(name, value); if (["title", "placeholder"].includes(name)) element[name] = value; return element;
  };
  const uiNode = (tag, cls, source, args = []) => { const element = node(tag, cls); return window.CeasefireI18n?.nodeText ? window.CeasefireI18n.nodeText(element, source, args) : uiText(element, source, args); };
  const uiTerm = (source, args = []) => window.CeasefireI18n?.term ? window.CeasefireI18n.term(source, args) : String(source).replace(/\{(\d+)\}/g, (match, index) => args[index] === undefined ? match : String(typeof args[index] === "function" ? args[index]() : args[index]));

  const $ = id => document.getElementById(id), clone = value => JSON.parse(JSON.stringify(value));
  const settingsTab = $("penetration-settings");
  const cloneOptional = value => value === undefined ? undefined : clone(value);
  const state = { definition: null, draft: null, saved: null, selected: null, group: null, result: null,
    revision: 0, context: 0, requestRevision: 0, invalid: new Map(), removed: [], timer: null,
    loading: false, calculating: false, downloading: false, downloadKind: null, page: 0, pendingFields: false, scheduleView: "schedule",
    creatingLibrary: false, addingLibrary: false, addingSchedule: false, updatingSchedule: false, libraryCapture: null, edit: null, composerEpoch: 0,
    itemAdvisory: "", calculationError: "", expandedSettings: new Set(), multiplierDefaults: new Map(), pendingDeletes: new Set(),
    diagramChange: undefined, diagramRead: 0, diagramReading: null, diagramVersion: 0, takeoffLease: null, takeoffApplying: false,
    schedule: { draft: null, result: null, revision: 0, requestRevision: 0, invalid: new Map(), timer: null, calculating: false }, rowEpochs: new Map(), nextEpoch: 0 };
  const definitions = new Map(), diagramVersions = new Map(), pageSize = 50;
  const classificationKeys = { J: "category", K: "services", L: "type", M: "orientation", N: "frl", P: "substrate" };
  // The workbook's group names also identify fields and saved service routes.
  const inputTabLabels = {
    Penetration: "Details", "Additional Allowances": "Other",
    "Unlagged Pipes": "Unlagged pipes", "Lagged Pipes": "Lagged pipes", "Plastic Pipes": "Plastic pipes",
    "Cables/Bundles": "Bundles", Cabletrays: "Cable trays",
  };
  let technicalFilters = new Map();
  let refreshingFilters = false, filterLoadFailed = false;
  const referenceMetadata = ["technical_reference_ids", "takeoff_reference_ids", "report_reference"];
  const calculationQueues = new Map([state, state.schedule].map(scope => [scope, window.CeasefireCalculationQueue.create()]));
  let controlSequence = 0;
  const number = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const currency = window.ClassifireCurrency;
  const numeric = value => typeof value === "number" && Number.isFinite(value);
  const configuration = () => clone(window.CeasefireProject?.configuration?.() || { inventory: {}, rates: {} });
  const configStamp = () => JSON.stringify(configuration());
  const keyFor = (rowId, column) => JSON.stringify([rowId, column]);
  const fieldLabel = field => window.CeasefirePenetrationPresentation?.labels[field.column] || (field.column === "J" || field.label === "Type" ? "Category"
    : field.column === "T" || ["Item(s)", "Items/Services"].includes(field.label) ? "Description"
    : ["System", "System/Install"].includes(field.label) ? "System/Install Details"
    : ["AN", "AT"].includes(field.column) ? field.column === "AN" && state.group === "Plastic Pipes" ? "Collar Multiplier" : "Multiplier"
    : ["AM", "AS"].includes(field.column) ? "Total Wrap Req"
    : field.column === "X" && field.label === "Board or Batt Type" ? "Board/Batt Type"
    : field.column === "Z" && field.label === "Frame Type" ? "Framing Type" : field.label);
  const manufacturerLabel = (field, value) => field.column === "V" ? String(value).toLowerCase() === "firefly" ? "Firefly" : String(value).toLowerCase() === "trafalgar" ? "Trafalgar" : undefined : undefined;
  const rowById = (id, scope = state) => scope.draft?.rows.find(row => row.id === id);
  const scheduleRow = id => rowById(id, state.schedule);
  const selected = () => rowById(state.selected);
  const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === "object"
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;
  const stable = value => JSON.stringify(ordered(value));
  const canonicalValues = values => ordered(Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === "" ? null : value])));
  const canonicalRow = row => row && ({ id: row.id, inputs: canonicalValues(row.inputs), ...(row.library_item_id ? { library_item_id: row.library_item_id } : {}), ...(row.takeoff_source ? { takeoff_source: clone(row.takeoff_source) } : {}), ...Object.fromEntries(referenceMetadata.filter(key => Object.hasOwn(row, key)).map(key => [key, clone(row[key])])) });
  function canonicalDraft(draft, definition = state.definition) {
    return draft && { globals: canonicalValues({ ...definition.defaults.globals, ...draft.globals }), rows: draft.rows.map(canonicalRow) };
  }
  const draftStamp = (draft, definition = state.definition) => stable(canonicalDraft(draft, definition));
  const rowStamp = row => stable(canonicalRow(row));
  function canonicalSnapshot(snapshot, definition = state.definition) {
    return { draft: canonicalDraft(snapshot.draft, definition), composer: canonicalDraft(snapshot.composer, definition), library_tracking_version: 1 };
  }
  function node(tag, className, text) { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = String(text); return el; }
  function shiftDecimal(value, places) { const [coefficient, exponent = "0"] = String(value).split(/e/i); return Number(`${coefficient}e${Number(exponent) + places}`); }
  function display(value, format = "number") {
    if (value === null || value === undefined || value === "") return "—";
    if (typeof value === "string" && /^#(?:VALUE!|REF!|NUM!|DIV\/0!|N\/A|NAME\?|NULL!|CALC!)/.test(value)) return "Check inputs";
    if (!numeric(value)) return String(value);
    return format === "currency" ? currency.format(value) : format === "percent" ? `${number.format(shiftDecimal(value, 2))}%` : number.format(value);
  }
  async function request(path, payload) {
    const endActivity = window.CeasefireActivity?.begin();
    try {
    const response = await fetch(path, payload === undefined ? { headers: { Accept: "application/json" } } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`); return data;
    } finally { endActivity?.(); }
  }
  function message(text = "", error = false, scope = state, top = true, args = []) {
    if (window.CeasefirePenetrationNavigation?.message) {
      if (top) {
        if (args.length && window.CeasefireI18n) window.CeasefirePenetrationNavigation.message(text, error, args);
        else window.CeasefirePenetrationNavigation.message(String(text).replace(/\{(\d+)\}/g, (match, index) => args[index] === undefined ? match : String(typeof args[index] === "function" ? args[index]() : args[index])), error);
      }
      return;
    }
    const ids = scope === state ? ["penetration-message"] : ["penetration-schedule-message", "penetration-estimator-schedule-message", "penetration-main-schedule-message"];
    for (const id of ids) { const el = $(id); uiText(el, text, args); el.hidden = !text; el.className = `message${error ? " error" : ""}`; window.CeasefireNotifications?.show(el); }
  }
  function buttonBusy(id, value) { $(id).setAttribute("aria-busy", String(value)); }
  const requiredItemFields = () => state.definition?.required_item_fields || [
    { column: "J", label: "Category" }, { column: "K", label: "Service Type" }, { column: "L", label: "Penetration Type" },
    { column: "M", label: "Substrate Orientation" }, { column: "N", label: "FRL" }, { column: "P", label: "Substrate" },
  ];
  const missingItemFields = (inputs = selected()?.inputs || {}) => requiredItemFields().filter(field => !entered(inputs[field.column]) || typeof inputs[field.column] === "string" && !inputs[field.column].trim());
  const { materialQuantityProblem } = window.CeasefirePenetrationPresentation;
  function productQuantityIssue(inputs) {
    if (inputs.AB && !(numeric(inputs.AC) && inputs.AC > 0)) return { column: "AC", message: "Enter a Mastic Qty greater than zero for the selected Mastic Type." };
    if (entered(inputs.AC) && inputs.AC !== 0 && !inputs.AB) return { column: "AB", message: "Choose a Mastic Type for the entered Mastic Qty." };
    const materialProblem = materialQuantityProblem(inputs);
    if (materialProblem) return { column: "AF", message: materialProblem };
  }
  const productQuantityProblem = inputs => productQuantityIssue(inputs)?.message || "";
  const requiredItemProblem = (inputs = selected()?.inputs || {}) => {
    const quantityProblem = productQuantityProblem(inputs);
    if (quantityProblem) return quantityProblem;
    const missing = missingItemFields(inputs);
    if (missing.length) return `Complete ${missing.map(field => field.label).join(", ")} before adding this Firestopping item.`;
    return "";
  };
  function focusRequiredItemField() {
    const inputs = selected()?.inputs || {}, missing = missingItemFields(inputs);
    const quantityIssue = productQuantityIssue(inputs);
    const firstColumn = quantityIssue?.column || missing[0]?.column;
    const group = state.definition.row_fields.find(field => field.column === firstColumn)?.group;
    if (group) { state.group = group; renderFields(); }
    renderItemNotices();
    if (firstColumn) document.querySelectorAll(`[data-penetration-scope="composer"][data-penetration-field="${firstColumn}"]`)[0]?.focus();
  }
  function renderItemNotices() {
    const inputs = selected()?.inputs, target = $("penetration-required-fields");
    if (!inputs) { target.hidden = true; return; }
    const translate = (source, args = []) => window.CeasefireI18n?.translate(source, args) ?? uiTerm(source, args);
    const renderText = () => {
      const notes = new Set();
      const add = message => { if (message) notes.add(translate(message)); };
      for (const [key, pending] of state.invalid) {
        const [id, column] = JSON.parse(key);
        if (id !== state.selected) continue;
        const field = state.definition.row_fields.find(field => field.column === column.split(":")[0]);
        notes.add(translate("{0}: {1}", [field ? translate(fieldLabel(field)) : column, translate(pending.error)]));
      }
      for (const [key, pending] of state.schedule.invalid) {
        if (!pending?.error) continue;
        const [id, column] = JSON.parse(key);
        if (id !== null) continue;
        const setting = settingNoticeLabel(column);
        if (setting) notes.add(translate("{0}: {1}", [setting, translate(pending.error)]));
      }
      add(productQuantityProblem(inputs));
      add(materialQuantityProblem(inputs));
      const missing = missingItemFields(inputs);
      if (missing.length) notes.add(translate("Complete {0} before adding this Firestopping item.", [missing.map(field => translate(field.label)).join(", ")]));
      if (entered(inputs.AH) && !entered(inputs.W)) add("Please select Teams/Crews under Products and Labour");
      add(state.itemAdvisory);
      add(state.calculationError);
      for (const issue of calculationIssues(state)) add(issue);
      return [...notes].join("\n");
    };
    uiText(target, "{0}", [renderText]); target.hidden = !target.textContent;
  }
  const persisted = () => ({ draft: state.schedule.draft, composer: state.draft });
  function hasUnsavedChanges() { return !!state.draft && (stable(canonicalSnapshot(persisted())) !== state.saved || state.invalid.size > 0 || state.schedule.invalid.size > 0 || state.diagramChange !== undefined); }
  function status(text) {
    const statusText = text || (state.schedule.invalid.size ? "Check input" : state.schedule.calculating ? "Calculating…" : state.schedule.result?.errors?.length ? "Review calculation" : hasUnsavedChanges() ? "Unsaved changes" : "Calculated");
    for (const id of ["penetration-status", "penetration-estimator-status"]) uiText($(id), statusText);
    const blocked = !!state.takeoffLease || !state.draft || state.invalid.size > 0, scheduleBlocked = !!state.takeoffLease || !state.schedule.draft || state.schedule.invalid.size > 0;
    $("penetration-recalculate").disabled = blocked || state.calculating;
    for (const id of ["penetration-add", "penetration-estimator-add"]) $(id).disabled = !!state.takeoffLease || !state.draft;
    for (const id of ["penetration-new-item", "penetration-clear"]) $(id).disabled = !!state.takeoffLease || !state.draft || state.creatingLibrary || state.addingLibrary || state.addingSchedule || state.updatingSchedule;
    const requiredProblem = state.draft ? requiredItemProblem() : "";
    const quantityProblem = productQuantityProblem(selected()?.inputs || {});
    renderItemNotices();
    $("penetration-add-to-library").disabled = blocked || !!requiredProblem || state.creatingLibrary;
    $("penetration-add-to-schedule").disabled = blocked || !!requiredProblem || scheduleBlocked || state.diagramChange !== undefined || state.addingSchedule || state.schedule.draft.rows.length >= state.definition.capacity;
    $("penetration-update-schedule").hidden = !state.edit;
    $("penetration-update-schedule").disabled = blocked || scheduleBlocked || !!quantityProblem || state.diagramChange !== undefined || state.updatingSchedule || !validEdit();
    $("penetration-cancel-edit").hidden = !state.edit;
    for (const id of ["penetration-schedule-recalculate", "penetration-estimator-schedule-recalculate"]) $(id).disabled = scheduleBlocked || state.schedule.calculating || state.downloading;
    for (const id of ["penetration-pdf", "penetration-excel"]) $(id).disabled = scheduleBlocked || state.downloading;
    for (const id of ["penetration-item-pdf", "penetration-item-excel"]) $(id).disabled = blocked || state.downloading || state.loading || state.diagramReading !== null || state.creatingLibrary || state.addingLibrary || state.addingSchedule || state.updatingSchedule;
    buttonBusy("penetration-recalculate", state.calculating);
    buttonBusy("penetration-add-to-library", state.creatingLibrary);
    buttonBusy("penetration-add-to-schedule", state.addingSchedule);
    buttonBusy("penetration-update-schedule", state.updatingSchedule);
    for (const id of ["penetration-schedule-recalculate", "penetration-estimator-schedule-recalculate"]) buttonBusy(id, state.schedule.calculating);
    for (const id of ["penetration-pdf", "penetration-item-pdf"]) buttonBusy(id, state.downloading && state.downloadKind === "pdf");
    for (const id of ["penetration-excel", "penetration-item-excel"]) buttonBusy(id, state.downloading && state.downloadKind === "xlsx");
    for (const id of ["penetration-undo", "penetration-estimator-undo"]) $(id).disabled = scheduleBlocked || !state.removed.length;
    for (const id of ["penetration-schedule-body", "penetration-estimator-schedule-body"]) for (const button of $(id).querySelectorAll("[data-penetration-remove]")) {
      const reviewing = state.pendingDeletes.has(button.dataset.penetrationRemove);
      button.disabled = scheduleBlocked || reviewing; button.setAttribute("aria-busy", String(reviewing));
    }
    if ($("penetration-diagram-file")) $("penetration-diagram-file").disabled = state.creatingLibrary;
    if ($("penetration-diagram-remove")) $("penetration-diagram-remove").disabled = state.creatingLibrary;
    if (state.takeoffLease) for (const control of document.querySelectorAll('[data-penetration-field],[data-penetration-custom-manufacturer],[data-penetration-report],[data-penetration-band]')) control.disabled = true;
    window.CeasefireProject?.changed?.();
  }
  async function definitionFor(pricing) {
    const key = JSON.stringify(pricing);
    if (!definitions.has(key)) {
      const pending = request("/api/penetration/definition", { configuration: pricing }).catch(error => { definitions.delete(key); throw error; });
      definitions.set(key, pending);
      if (definitions.size > 4) definitions.delete(definitions.keys().next().value);
    }
    return definitions.get(key);
  }
  function checkDraft(draft, definition, composer = false) {
    if (!draft || typeof draft.globals !== "object" || !draft.globals || Array.isArray(draft.globals) || !Array.isArray(draft.rows) || (composer && draft.rows.length !== 1) || draft.rows.length > definition.capacity) throw new Error("The firestopping inputs are incomplete or exceed their row capacity.");
    const ids = new Set(), libraryIds = new Set();
    for (const row of draft.rows) {
      if (!row || typeof row.id !== "string" || !row.id || ids.has(row.id) || !row.inputs || typeof row.inputs !== "object" || Array.isArray(row.inputs)) throw new Error("The firestopping schedule contains an invalid or repeated row.");
      if (Object.hasOwn(row, "library_item_id") && (typeof row.library_item_id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(row.library_item_id))) throw new Error("The schedule contains an invalid library item ID.");
      if (row.library_item_id && libraryIds.has(row.library_item_id)) throw new Error("The schedule contains a repeated library item ID.");
      if (row.library_item_id) libraryIds.add(row.library_item_id);
      if (Object.hasOwn(row, "report_reference") && (typeof row.report_reference !== "string" || !row.report_reference.trim() || row.report_reference !== row.report_reference.trim() || row.report_reference.length > 1000 || /[\x00-\x1f\x7f]/.test(row.report_reference))) throw new Error("Choose a valid Technical Library report.");
      for (const key of ["technical_reference_ids", "takeoff_reference_ids"]) if (Object.hasOwn(row, key)) {
        if (!Array.isArray(row[key]) || row[key].length > 128 || new Set(row[key]).size !== row[key].length || row[key].some(id => typeof id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,119}$/.test(id))) throw new Error("The schedule contains invalid Technical Library references.");
      }
      ids.add(row.id);
    }
  }
  async function prepareProject(snapshot, pricing = configuration()) {
    const definition = await definitionFor(clone(pricing));
    if (snapshot?.source_sha256 && snapshot.source_sha256 !== definition.source_sha256) throw new Error("The firestopping inputs use a different source workbook version. Their inputs have been retained.");
    const draft = clone(snapshot?.draft || definition.schedule_defaults || { globals: definition.defaults.globals, rows: [] });
    const composer = clone(snapshot?.composer || definition.defaults);
    for (const field of (definition.global_fields || []).filter(field => field.group === "SETTINGS")) {
      const legacy = field.legacy_column && [...draft.rows, ...composer.rows]
        .map(row => row.inputs?.[field.legacy_column]).find(value => value !== null && value !== undefined && value !== "");
      draft.globals[field.column] = draft.globals[field.column] ?? legacy ?? (snapshot && field.column.startsWith("waste_") ? 0 : field.default);
      composer.globals[field.column] = draft.globals[field.column];
    }
    for (const key of definition.settings?.structured_global_keys || []) {
      draft.globals[key] = clone(draft.globals[key] ?? definition.schedule_defaults.globals[key]);
      composer.globals[key] = clone(draft.globals[key]);
    }
    checkDraft(draft, definition); checkDraft(composer, definition, true);
    return { definition, draft, composer, saved: stable(canonicalSnapshot({ draft, composer }, definition)) };
  }
  function prepareDefaults(pricing = configuration()) { return prepareProject(null, pricing); }
  function applyProject(prepared) {
    assertTakeoffWritable();
    ++state.context; ++state.requestRevision; ++state.composerEpoch; clearTimeout(state.timer); clearTimeout(state.schedule.timer);
    const composer = clone(prepared.composer || prepared.definition.defaults);
    Object.assign(state, { definition: prepared.definition, draft: composer, saved: prepared.saved || stable(canonicalSnapshot({ draft: prepared.draft, composer }, prepared.definition)),
      selected: composer.rows[0].id, group: prepared.definition.groups[0], result: null, edit: null, diagramChange: undefined, diagramRead: state.diagramRead + 1, diagramReading: null, diagramVersion: 0,
      revision: 0, invalid: new Map(), removed: [], page: 0, pendingFields: false, calculating: false, expandedSettings: new Set(), rowEpochs: new Map(), itemAdvisory: "", calculationError: "", multiplierDefaults: new Map(), pendingDeletes: new Set(), scheduleView: "schedule" });
    Object.assign(state.schedule, { draft: clone(prepared.draft), result: null, revision: 0, requestRevision: state.schedule.requestRevision + 1, invalid: new Map(), calculating: false });
    for (const row of state.schedule.draft.rows) state.rowEpochs.set(row.id, ++state.nextEpoch);
    render(); message(); message("", false, state.schedule);
  }
  async function initialize() {
    if (state.draft) return;
    const context = state.context, prepared = await prepareDefaults();
    if (state.draft) return;
    if (context !== state.context) throw new Error("The project changed while loading firestopping inputs. Try again.");
    applyProject(prepared);
  }
  function projectSnapshot() { return state.draft ? canonicalSnapshot(persisted()) : undefined; }
  function quoteSnapshot() { return state.schedule.draft ? { draft: canonicalDraft(state.schedule.draft) } : undefined; }
  function quoteFingerprint() { return stable({ context: state.context, ...quoteSnapshot(), invalid: [...state.schedule.invalid] }); }
  function scheduleProblem() { return state.schedule.invalid.size ? "Correct the firestopping schedule input marked invalid before calculating the quote." : (state.schedule.draft?.rows || []).map(row => productQuantityProblem(row.inputs)).find(Boolean) || ""; }
  function inputProblem() { return state.diagramChange !== undefined ? "Add the selected image/diagram to the Firestopping Library or discard it before saving the project." : state.invalid.size || state.schedule.invalid.size ? "Correct the firestopping input marked invalid before saving." : productQuantityProblem(selected()?.inputs || {}) || scheduleProblem(); }
  function projectFingerprint() { return stable({ context: state.context, ...canonicalSnapshot(persisted()), invalid: [...state.invalid].sort(([a], [b]) => a.localeCompare(b)), scheduleInvalid: [...state.schedule.invalid].sort(([a], [b]) => a.localeCompare(b)), edit: state.edit && { id: state.edit.id, epoch: state.edit.epoch }, composerEpoch: state.composerEpoch, pendingDiagram: state.diagramChange === undefined ? null : { filename: state.diagramChange.filename, version: state.diagramVersion } }); }
  async function completeProjectSnapshot() { assertTakeoffWritable(); await initialize(); if (inputProblem()) throw new Error(inputProblem()); return projectSnapshot(); }
  function acceptDraft(scope, draft, captured) {
    // An accepted receipt can normalize blanks without changing the edited row.
    // Advance its comparison value only while the original row and capture match.
    const edit = scope === state.schedule && validEdit() && draftStamp(scope.draft) === draftStamp(captured)
      && rowStamp(captured?.rows.find(row => row.id === state.edit.id)) === state.edit.target ? state.edit : null;
    scope.draft = clone(draft);
    if (edit && scheduleRow(edit.id)) edit.target = rowStamp(scheduleRow(edit.id));
  }
  function markProjectSaved(receipt, captured) {
    assertTakeoffWritable();
    if (!receipt?.draft || !state.draft) return;
    const saved = { draft: receipt.draft, composer: receipt.composer || captured?.composer || state.definition.defaults };
    for (const [key, scope] of [["draft", state.schedule], ["composer", state]]) {
      if (captured && !scope.invalid.size && draftStamp(scope.draft) === draftStamp(captured[key]) && JSON.stringify(scope.draft) !== JSON.stringify(saved[key])) {
        acceptDraft(scope, saved[key], captured[key]); scope.revision++; scope.result = null;
      }
    }
    state.saved = stable(canonicalSnapshot(saved)); state.selected = state.draft.rows[0].id; render();
  }
  function inputValue(field, rowId, scope = state) { return (rowId === null ? scope.draft.globals : rowById(rowId, scope)?.inputs)?.[field.column] ?? null; }
  function displayedInput(field, rowId, scope = state) {
    const raw = inputValue(field, rowId, scope);
    if (rowId !== null && ["J", "K", "L"].includes(field.column)) {
      if (technicalFilters.get(classificationKeys[field.column])?.options.some(option => option.value === raw)) return raw;
      return window.CeasefirePenetrationPresentation?.details(rowById(rowId, scope)?.inputs || {})?.[field.column] ?? raw;
    }
    return field.automatic_default && (raw === null || raw === "")
      ? scope.result?.rows.find(row => row.id === rowId)?.input_defaults?.[field.column] ?? null : raw;
  }
  function controlText(field, value, precise = false) {
    if (value === null || value === undefined || value === "") return "";
    if (field.type !== "number" || !numeric(value)) return String(value);
    const adjusted = field.format === "percent" ? shiftDecimal(value, 2) : value;
    return precise ? String(adjusted) : number.format(adjusted).replace(/,/g, "");
  }
  function changed(rowId, scope = state) {
    assertTakeoffWritable();
    if (scope === state.schedule && rowId) state.removed = state.removed.filter(item => item.row.id !== rowId);
    scope.revision++; scope.result = null;
    if (scope === state) { state.itemAdvisory = ""; state.calculationError = ""; }
    if (scope === state.schedule) renderSchedule();
    renderSummary(scope); renderBreakdown(scope); status(); clearTimeout(scope.timer);
    for (const parent of [$("penetration-item-quantity"), $("penetration-row-fields")]) for (const control of parent.querySelectorAll("[data-penetration-field]")) control.refreshAutomatic?.();
    scope.timer = setTimeout(() => calculate(scope), 350);
  }
  function dimensionText(inputs, first, second) {
    const a = inputs?.[first], b = inputs?.[second];
    if ([a, b].every(value => value === null || value === undefined || value === "")) return "";
    return `${a ?? ""} x ${b ?? ""}`;
  }
  function parseDimensions(text) {
    if (!text.trim()) return { values: [null, null] };
    const match = text.match(/^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*[x×]\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*$/i);
    if (!match) return { error: "Enter two finite dimensions separated by x, for example 300 x 50." };
    const values = [Number(match[1]), Number(match[2])];
    if (values.some(value => !Number.isFinite(value) || Math.abs(value) > 1e12)) return { error: "Each dimension must be between -1,000,000,000,000 and 1,000,000,000,000." };
    return { values };
  }
  function makeDimensionControl(field, paired, rowId, scope = state) {
    const context = state.context, epoch = scope === state ? state.composerEpoch : state.rowEpochs.get(rowId);
    const current = () => context === state.context && (scope === state ? epoch === state.composerEpoch : epoch === state.rowEpochs.get(rowId));
    const key = keyFor(rowId, `${field.column}:${paired.column}`), wrapper = node("label", "field");
    const label = uiNode("span", "", "{0}{1}", [() => window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field), field.units ? ` (${field.units})` : ""]), control = node("input"), problem = node("small", "penetration-field-error");
    const inputs = () => rowById(rowId, scope)?.inputs || {};
    control.type = "text"; control.inputMode = "decimal"; control.autocomplete = "off"; control.maxLength = 100;
    control.placeholder = field.placeholder || "e.g. 300 x 50";
    control.dataset.penetrationScope = scope === state ? "composer" : "schedule";
    control.dataset.penetrationField = field.column; control.dataset.penetrationPaired = paired.column; control.dataset.penetrationRow = rowId;
    uiAttr(control, "aria-label", "{0}: {1}", [() => window.CeasefireI18n?.translate(scope === state ? "Current item" : "Schedule item") || (scope === state ? "Current item" : "Schedule item"), () => label.textContent]);
    if (scope === state) control.setAttribute("aria-errormessage", "penetration-required-fields");
    const showProblem = text => {
      control.setAttribute("aria-invalid", String(!!text));
      if (scope !== state) { uiText(problem, text || ""); problem.hidden = !text; }
    };
    control.refreshDimension = () => {
      const pending = scope.invalid.get(key); showProblem(pending?.error);
      if (control !== document.activeElement) control.value = pending ? pending.value : dimensionText(inputs(), field.column, paired.column);
    };
    control.addEventListener("input", () => {
      if (state.takeoffLease) return;
      if (!current() || !rowById(rowId, scope)) return;
      const parsed = parseDimensions(control.value);
      if (parsed.error) scope.invalid.set(key, { value: control.value, error: parsed.error });
      else {
        scope.invalid.delete(key);
        [inputs()[field.column], inputs()[paired.column]] = parsed.values;
      }
      showProblem(parsed.error); changed(rowId, scope);
    });
    control.addEventListener("blur", () => { if (current()) control.refreshDimension(); });
    wrapper.append(label, control); if (scope !== state) wrapper.append(problem);
    control.refreshDimension(); return wrapper;
  }
  function makeControl(field, rowId, compact = false, scope = state) {
    const itemNotice = scope === state || (rowId === null && field.group === "SETTINGS");
    const context = state.context, epoch = scope === state ? state.composerEpoch : state.rowEpochs.get(rowId);
    const current = () => context === state.context && (scope === state ? epoch === state.composerEpoch : rowId === null || epoch === state.rowEpochs.get(rowId));
    const key = keyFor(rowId, field.column), wrapper = node(field.automatic_default ? "div" : "label", "field"), label = uiNode("span", "", "{0}{1}", [() => window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field), field.units ? ` (${field.units})` : field.format === "percent" ? " (%)" : ""]);
    const long = field.type === "text" && ["T", "U"].includes(field.column);
    const control = node(field.type === "select" ? "select" : long ? "textarea" : "input"), problem = node("small", "penetration-field-error");
    const help = field.column === "M" ? "Substrate Orientation" : ["AN", "AT"].includes(field.column) ? "Enter multiplier for wrap lengths or collars."
      : ["AM", "AS"].includes(field.column) ? "Total wrap length required per side in mm, e.g. 300 (mm)."
      : field.column === "AL" ? state.group === "Lagged Pipes" ? "Enter total outer diameter of the lagged pipe or total bundle." : "Enter total outer diameter of the pipe or bundle."
      : field.help || "";
    if (help) { uiAttr(wrapper, "title", help); uiAttr(label, "title", help); uiAttr(control, "title", help); }
    if (compact) { wrapper.className += " penetration-schedule-quantity"; label.className = "sr-only"; control.dataset.penetrationScheduleQuantity = rowId; }
    const line = rowId === null ? uiTerm(scope === state ? "Current item" : "Schedule") : uiTerm("Item {0}", [scope.draft.rows.findIndex(row => row.id === rowId) + 1]);
    control.dataset.penetrationScope = scope === state ? "composer" : "schedule";
    control.dataset.penetrationField = field.column; control.dataset.penetrationRow = rowId === null ? "" : rowId;
    uiAttr(control, "aria-label", "{0}: {1}", [line, () => label.textContent]);
    if (scope === state && rowId !== null && requiredItemFields().some(item => item.column === field.column)) {
      control.required = true; control.setAttribute("aria-required", "true");
    }
    const pending = scope.invalid.get(key), raw = inputValue(field, rowId, scope);
    const manufacturer = rowId !== null && manufacturerLabel(field, raw);
    const configured = scope.draft.globals.detail_options?.[field.column];
    const classificationKey = rowId !== null && classificationKeys[field.column];
    const facet = technicalFilters.get(classificationKey);
    const awaitingChoices = classificationKey && window.CeasefirePenetrationReferences?.technicalFilters && !facet;
    const presentation = window.CeasefirePenetrationPresentation;
    const rowManufacturer = rowId !== null && rowById(rowId, scope)?.inputs.V;
    const available = awaitingChoices ? [] : facet ? facet.options.map(option => option.value)
      : window.CeasefirePenetrationPresentation?.choiceOptions(field, configured) || configured || field.options || [];
    const choices = field.column === "V" && !configured ? presentation.manufacturerNames(available, state.definition)
      : available.filter(product => !rowManufacturer || presentation.matchesManufacturer(field, product, rowManufacturer, state.definition));
    const options = [...new Set(choices.map(value => manufacturer && manufacturerLabel(field, value) === manufacturer ? raw : value))];
    const projected = displayedInput(field, rowId, scope);
    if (field.column === "V" && rowId !== null) {
      const container = node("div", "field"), customLabel = node("label", "field penetration-custom-manufacturer"), custom = node("input");
      custom.type = "text"; custom.maxLength = 10000;
      custom.dataset.penetrationCustomManufacturer = "";
      customLabel.append(uiNode("span", "", "Manufacturer name"), custom);
      const empty = uiNode("option", "", "Choose…"); empty.value = ""; control.append(empty);
      for (const value of options) {
        const option = node("option", "", manufacturerLabel(field, value) || value);
        option.value = value; control.append(option);
      }
      const other = uiNode("option", "", "Other");
      other.value = "__custom__";
      while (options.includes(other.value)) other.value += "_";
      control.append(other);
      const refresh = () => {
        const value = inputValue(field, rowId, scope) || "";
        const customMode = (value && !options.includes(value)) ||
          (control.value === other.value && custom.value === value);
        control.value = customMode ? other.value : value;
        customLabel.hidden = !customMode;
        if (customMode && custom.value !== value) custom.value = value;
      };
      control.refreshManufacturer = refresh;
      let committed = raw || "";
      const setManufacturer = (value, commit) => {
        if (!current() || state.takeoffLease) return;
        const row = rowById(rowId, scope);
        if (!row) return;
        const edited = (row.inputs.V || "") !== value;
        row.inputs.V = value || null;
        let cleared = [];
        if (commit && committed !== value) {
          committed = value;
          cleared = presentation.clearIncompatibleProducts(row.inputs, state.definition);
          for (const column of cleared) scope.invalid.delete(keyFor(rowId, column));
        }
        if (edited || cleared.length) changed(rowId, scope);
      };
      control.addEventListener("change", () => {
        if (!current() || state.takeoffLease) return;
        customLabel.hidden = control.value !== other.value;
        setManufacturer(customLabel.hidden ? control.value : custom.value, customLabel.hidden);
        if (!customLabel.hidden) custom.focus();
      });
      custom.addEventListener("input", () => setManufacturer(custom.value, false));
      custom.addEventListener("change", () => setManufacturer(custom.value, true));
      container.addEventListener("focusout", event => {
        if (state.pendingFields && current() && !container.contains(event.relatedTarget)) {
          state.pendingFields = false; renderFields(); renderScheduleGlobals();
        }
      });
      wrapper.append(label, control); container.append(wrapper, customLabel); refresh();
      return container;
    }
    if (field.type === "select") {
      const placeholder = awaitingChoices ? (filterLoadFailed ? "Technical records unavailable." : "Loading…") : "Choose…";
      const empty = uiNode("option", "", placeholder); empty.value = ""; control.append(empty);
      if (awaitingChoices) control.disabled = true;
      if (facet) window.CeasefireLibraries.appendFilterOptions(control, facet.options, facet.key);
      else for (const value of options) { const option = node("option", "", manufacturerLabel(field, value) || window.CeasefirePenetrationPresentation?.optionLabel(field, value) || value); option.value = String(value); control.append(option); }
      if (raw !== null && raw !== "" && !options.some(value => String(value) === String(raw) || String(value) === String(projected))) {
        const outsideBrand = rowManufacturer && !presentation.matchesManufacturer(field, raw, rowManufacturer, state.definition);
        const label = outsideBrand ? `${presentation.optionLabel(field, raw)} (outside selected manufacturer)`
          : manufacturer || (projected && String(projected) !== String(raw) ? presentation.optionLabel(field, projected) || projected : `Saved value: ${raw} (choose a listed value)`);
        const option = node("option", "", label); option.value = String(displayedInput(field, rowId, scope)); option.disabled = true; control.append(option);
        if (outsideBrand) option.hidden = true;
      }
    } else {
      if (field.type === "number") {
        control.type = "number"; control.step = String(field.step ?? "any");
        control.inputMode = "decimal"; control.autocomplete = "off";
      } else { if (!long) control.type = "text"; control.maxLength = 2000; }
    }
    control.value = pending ? pending.value : controlText(field, displayedInput(field, rowId, scope));
    if (long) window.CeasefirePenetrationPresentation?.growTextarea(control);
    if (field.enabled_when) {
      const inputs = rowById(rowId, scope)?.inputs || {};
      control.disabled = field.enabled_when.nonblank && [null, undefined, ""].includes(inputs[field.enabled_when.column]);
    }
    if (itemNotice) control.setAttribute("aria-errormessage", "penetration-required-fields");
    control.refreshValidation = () => {
      let error = scope.invalid.get(key)?.error;
      if (field.column === "AF") {
        const inputs = rowById(rowId, scope)?.inputs || {};
        control.required = !!inputs.AE;
        control.setAttribute("aria-required", String(control.required));
        error ||= materialQuantityProblem(inputs);
      }
      control.setAttribute("aria-invalid", String(!!error));
      if (!itemNotice) { uiText(problem, error || ""); problem.hidden = !error; }
    };
    control.refreshValidation();
    control.addEventListener("focus", () => {
      if (!current()) return;
      if (field.type !== "number" || scope.invalid.has(key)) return;
      control.value = controlText(field, displayedInput(field, rowId, scope), true);
      // Replacing the rounded display resets the browser's selection. Select
      // the precise value so keyboard and accessibility replacements stay whole.
      control.select?.();
    });
    const apply = () => {
      if (state.takeoffLease) return;
      if (!current()) return;
      if (rowId !== null && !rowById(rowId, scope)) return;
      // An explicit edit takes ownership even when it repeats the default or
      // leaves a blank. Default tracking is never written into saved projects.
      if (scope === state && rowId !== null && ["AN", "AT", "AY", "BE"].includes(field.column)) state.multiplierDefaults.delete(key);
      let value = control.value, error = "";
      if (field.type === "number") {
        const text = value.trim();
        if (!text) value = null;
        else if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(Number(text))) error = "Enter a finite number or leave this field blank.";
        else {
          value = field.format === "percent" ? shiftDecimal(text, -2) : Number(text);
          if (!Number.isFinite(value) || Math.abs(value) > 1e12) error = "Enter a value between -1,000,000,000,000 and 1,000,000,000,000.";
          else if (numeric(field.min) && value < field.min) error = `Enter a value of at least ${field.min}.`;
        }
      } else if (field.type === "select") {
        value = value === "" ? null : options.find(item => String(item) === value);
        if (value === undefined) error = "Choose a listed value.";
      }
      if (error) scope.invalid.set(key, { value: control.value, error });
      else {
        scope.invalid.delete(key);
        const target = rowId === null ? scope.draft.globals : rowById(rowId, scope).inputs;
        if (rowId !== null && ["J", "K"].includes(field.column)) {
          const category = displayedInput({column: "J"}, rowId, scope);
          const service = displayedInput({column: "K"}, rowId, scope);
          target.J = category; target.K = service;
        }
        target[field.column] = value;
        if (rowId !== null && field.column === "J" && window.CeasefirePenetrationPresentation?.details({ J: value }).K === "N/A") target.K = "N/A";
      }
      if (!error && field.column === "P" && rowId !== null) {
        const orientation = facet ? window.CeasefireLibraries.substrateOrientation(facet.options, value)
          : window.CeasefirePenetrationPresentation?.orientation(value);
        if (orientation && (!facet || technicalFilters.get("orientation")?.options.some(option => option.value === orientation))) rowById(rowId, scope).inputs.M = orientation;
      }
      if (!error && rowId !== null && ["J", "K", "L", "M", "P"].includes(field.column)) applyMultiplierDefaults(rowId, scope);
      control.refreshValidation(); changed(rowId, scope);
      if (!error && field.column === "AE") refreshControls();
      if (!error && rowId === null && field.group === "SETTINGS" && scope === state.schedule) {
        state.draft.globals[field.column] = value; changed(null, state);
      }
      if (scope === state && !error && ["J", "K", "L", "Y", "P"].includes(field.column)) renderFields();
    };
    control.addEventListener(field.type === "select" ? "change" : "input", apply);
    control.addEventListener("blur", () => {
      if (!current()) return;
      if (!scope.invalid.has(key)) control.value = controlText(field, displayedInput(field, rowId, scope));
      refreshControls();
      if (state.pendingFields) { state.pendingFields = false; renderFields(); renderScheduleGlobals(); }
    });
    wrapper.append(label, control); if (!itemNotice) wrapper.append(problem);
    if (field.automatic_default) {
      const tools = node("div", "penetration-automatic-tools"), hint = node("small", "helper"), reset = uiNode("button", "button secondary", "Use automatic");
      hint.id = `penetration-default-${++controlSequence}`; control.setAttribute("aria-describedby", hint.id);
      reset.type = "button"; uiAttr(reset, "aria-label", "Use automatic {0}", [() => window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field)]);
      control.refreshAutomatic = () => {
        const value = inputValue(field, rowId, scope), automatic = value === null || value === "";
        const defaults = scope.result?.rows.find(row => row.id === rowId)?.input_defaults;
        if (!automatic) uiText(hint, "Manual allowance.");
        else if (!defaults) uiText(hint, "Automatic value updates after calculation.");
        else if (numeric(defaults[field.column])) uiText(hint, "Automatic: {0}{1}.", [controlText(field, defaults[field.column]), field.units ? ` ${field.units}` : ""]);
        else uiText(hint, "No automatic value for this item. Enter hours if required.");
        reset.disabled = automatic && !scope.invalid.has(key);
        if (control !== document.activeElement && !scope.invalid.has(key)) control.value = controlText(field, displayedInput(field, rowId, scope));
      };
      reset.addEventListener("click", () => {
        if (!current() || !rowById(rowId, scope)) return;
        rowById(rowId, scope).inputs[field.column] = null; scope.invalid.delete(key); control.refreshValidation();
        changed(rowId, scope); control.value = ""; refreshControls();
      });
      control.refreshAutomatic(); tools.append(hint, reset); wrapper.append(tools);
    }
    return wrapper;
  }
  const diagramMime = filename => /\.png$/i.test(filename) ? "image/png" : /\.webp$/i.test(filename) ? "image/webp" : "image/jpeg";
  const diagramContacts = new Map();
  function savedIllustrationContact(libraryId) {
    if (!diagramContacts.has(libraryId)) {
      const contact = request(`/api/libraries/penetration/${encodeURIComponent(libraryId)}`).then(record => record.illustration_contact_url)
        .catch(() => { diagramContacts.delete(libraryId); return null; });
      diagramContacts.set(libraryId, contact);
    }
    return diagramContacts.get(libraryId);
  }
  function captionLibraryImage(image, caption, libraryId, manufacturer) {
    const display = url => window.LibraryDetailText.illustrationCaption(document, url, caption);
    if (!libraryId) { display(state.definition?.manufacturer_contacts?.[String(manufacturer || "").trim().toLowerCase()]); return; }
    const source = image.src;
    display(null);
    image.onload = () => savedIllustrationContact(libraryId).then(url => {
      if (image.src === source) display(url);
    });
    if (image.complete && image.naturalWidth) image.onload();
  }
  function renderDiagram() {
    const section = $("penetration-diagram"); if (!section) return;
    section.hidden = !state.draft || state.group !== "Penetration";
    if (section.hidden) return;
    const preview = $("penetration-diagram-preview"), image = $("penetration-diagram-image"), caption = $("penetration-diagram-caption"), remove = $("penetration-diagram-remove");
    const pending = state.diagramChange, libraryId = selected()?.library_item_id;
    let source = "";
    if (pending && typeof pending === "object") {
      source = `data:${diagramMime(pending.filename)};base64,${pending.content_base64}`;
    } else if (libraryId) {
      const version = diagramVersions.get(libraryId) || 0;
      source = `/api/libraries/penetration/${encodeURIComponent(libraryId)}/image${version ? `?v=${version}` : ""}`;
    }
    preview.hidden = !source;
    image.onerror = image.onload = null;
    if (source) {
      image.src = source;
      captionLibraryImage(image, caption, pending ? null : libraryId, selected()?.inputs?.V);
      if (libraryId && pending === undefined) image.onerror = () => { preview.hidden = true; };
    } else { image.removeAttribute?.("src"); caption.replaceChildren(); }
    remove.hidden = !(pending && typeof pending === "object");
    $("penetration-diagram-file").disabled = state.creatingLibrary;
  }
  function queueDiagram(filename, content) {
    assertTakeoffWritable();
    if (!state.draft || typeof filename !== "string" || !/\.(?:png|jpe?g|webp)$/i.test(filename)) throw new Error("Choose a PNG, JPEG or WebP image/diagram.");
    if (typeof content !== "string" || !content || content.length > 20 * 1_048_576) throw new Error("The image/diagram must be no larger than 15 MB.");
    state.diagramChange = { filename, content_base64: content }; state.diagramVersion++; renderDiagram(); status();
  }
  function fileBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader(); reader.onerror = () => reject(new Error("The image/diagram could not be read."));
      reader.onload = () => { const value = String(reader.result || ""), comma = value.indexOf(","); comma < 0 ? reject(new Error("The image/diagram could not be read.")) : resolve(value.slice(comma + 1)); };
      reader.readAsDataURL(file);
    });
  }
  async function chooseDiagram(file) {
    assertTakeoffWritable();
    if (!file) return;
    if (file.size > 15 * 1_048_576) throw new Error("The image/diagram must be no larger than 15 MB.");
    const context = state.context, read = ++state.diagramRead;
    state.diagramReading = read; status();
    try {
      const content = await fileBase64(file);
      if (!state.draft || context !== state.context || read !== state.diagramRead) return;
      queueDiagram(file.name, content); message("The image/diagram is ready. Add this item to the Firestopping Library to save it.");
    } finally { if (state.diagramReading === read) { state.diagramReading = null; status(); } }
  }
  function fieldsActive() {
    const data = document.activeElement?.dataset;
    return !!data && (Boolean(data.penetrationField) || "penetrationCustomManufacturer" in data);
  }
  function visibleGroups(inputs) {
    return state.definition.groups.filter(group => {
      const rule = state.definition.group_visibility?.[group];
      const matches = condition => {
        const configured = condition.route_key && state.schedule.draft?.globals?.service_routes?.[condition.route_key];
        return (configured || condition.values || []).includes(inputs?.[condition.column]);
      };
      return !rule || (rule.any ? rule.any.some(matches) : matches(rule));
    }).sort((left, right) => Number(/^(other|additional allowances)$/i.test(left) || /^other$/i.test(state.definition.group_labels?.[left] || ""))
      - Number(/^(other|additional allowances)$/i.test(right) || /^other$/i.test(state.definition.group_labels?.[right] || "")));
  }
  function fieldInGroup(field, group) {
    return !field.hidden && (field.display_groups || [field.group]).includes(group);
  }
  const entered = value => value !== null && value !== undefined && value !== "";
  function applyMultiplierDefaults(rowId, scope = state) {
    if (scope !== state) return;
    const inputs = rowById(rowId, scope)?.inputs;
    if (!inputs) return;
    const groups = visibleGroups(inputs), orientation = /^vertical$/i.test(inputs.M || "") ? 2 : /^horizontal$/i.test(inputs.M || "") ? 1 : null;
    const candidates = { AN: groups.some(group => ["Unlagged Pipes", "Lagged Pipes", "Plastic Pipes", "Cables/Bundles"].includes(group)) ? orientation : null,
      AT: groups.includes("Cabletrays") ? orientation : null, AY: groups.includes("Substrate") ? 2 : null, BE: groups.includes("Bulkhead") ? 2 : null };
    for (const [column, value] of Object.entries(candidates)) {
      if (!state.definition.row_fields.some(field => field.column === column)) continue;
      const key = keyFor(rowId, column), tracked = state.multiplierDefaults.has(key), previous = state.multiplierDefaults.get(key);
      if (tracked && inputs[column] !== previous) state.multiplierDefaults.delete(key);
      const owned = state.multiplierDefaults.has(key);
      if (value === null) {
        if (owned) { delete inputs[column]; state.multiplierDefaults.delete(key); }
      } else if (owned || !entered(inputs[column])) {
        inputs[column] = value; state.multiplierDefaults.set(key, value);
      }
    }
  }
  function tabExitWarning(targetGroup) {
    if (!state.group || targetGroup === state.group) return null;
    const inputs = selected()?.inputs || {};
    if (state.group === "Bulkhead" && ["BB", "BC", "BD", "BE"].some(column => entered(inputs[column]))) {
      const missing = [["W", "Teams/Crews"], ["X", "Board/Batt Type"], ["Z", "Framing Type"]]
        .filter(([column]) => !entered(inputs[column])).map(([, label]) => `[${label}]`);
      if (missing.length) return `Please select ${missing.join("; ")} under Products and Labour.`;
    }
    if (state.group === "Plastic Pipes" && entered(inputs.Y) && (!entered(inputs.AL) || !entered(inputs.AN))) {
      return "Please enter collar Diameter and Multiplier";
    }
    const materialSelected = ["X", "Y", "Z", "AA", "AB", "AE"].some(column => entered(inputs[column]));
    if (targetGroup !== "Products and labour" && materialSelected && !entered(inputs.W) && !entered(inputs.AH)) {
      return "Please select Teams/Crews";
    }
    return null;
  }
  async function selectGroup(group) {
    assertTakeoffWritable();
    if (state.group !== group) window.CeasefireButtonSounds?.navigationOpened?.("cardTab");
    // The missing products/crew notice must never prevent reaching its fields.
    if (group === "Products and labour") {
      state.itemAdvisory = ""; state.group = group; renderFields(); renderItemNotices();
      const inputs = selected()?.inputs || {}, first = ["W", "X", "Z"].find(column => !entered(inputs[column]));
      if (first) document.querySelectorAll('[data-penetration-scope="composer"][data-penetration-field="' + first + '"]')[0]?.focus();
      return;
    }
    if (state.group !== group) state.itemAdvisory = tabExitWarning(group) || "";
    state.group = group; renderFields();
    renderItemNotices();
  }
  function settingCategory(field) {
    return field.column === "register_allowance_hours" ? "Labour allowances" : field.column.startsWith("pipe_labour_") ? "Pipe labour" : "Material waste";
  }
  function settingContext(field) {
    if (field.column === "register_allowance_hours") return "Every Firestopping item";
    const maximum = field.label.match(/up to\s+([\d.]+\s*mm)/i)?.[1];
    if (maximum) return `Collars for pipes up to ${maximum}`;
    return String(field.help || "").replace(/^Applies to\s+/i, "").replace(/\.$/, "") || "Firestopping estimate";
  }
  const structuredSettingKey = name => keyFor(null, `settings.${name}`);
  function labourBandLabel(definition, index, property) {
    return uiTerm("{0} band {1} {2}", [uiTerm(definition.label), index + 1, property === "maximum" ? uiTerm("maximum {0}", [definition.units]) : uiTerm("hours")]);
  }
  function settingNoticeLabel(column) {
    const field = state.definition.global_fields?.find(field => field.group === "SETTINGS" && field.column === column);
    if (field) return uiTerm("{0} · {1}", [uiTerm(fieldLabel(field)), uiTerm(settingContext(field))]);
    if (column.startsWith("settings.labour_bands.")) {
      const [, , band, index, property] = column.split(".");
      const definition = state.definition.settings?.labour_bands?.find(value => value.key === band);
      if (definition) return labourBandLabel(definition, Number(index), property);
    }
    return null;
  }
  function clearStructuredProblems(prefix) {
    for (const scope of [state, state.schedule]) for (const key of [...scope.invalid.keys()]) {
      const [, name] = JSON.parse(key);
      if (String(name).startsWith(`settings.${prefix}`)) scope.invalid.delete(key);
    }
  }
  function structuredProblem(name, value, error, control, problem) {
    assertTakeoffWritable();
    const key = structuredSettingKey(name);
    for (const scope of [state, state.schedule]) {
      if (error) scope.invalid.set(key, { value, error }); else scope.invalid.delete(key);
    }
    control.setAttribute("aria-invalid", String(!!error));
    if (problem) { uiText(problem, error || ""); problem.hidden = !error; }
    if (error) { changed(null, state.schedule); changed(null, state); }
  }
  function updateStructuredSetting(key, value) {
    assertTakeoffWritable();
    state.schedule.draft.globals[key] = clone(value); state.draft.globals[key] = clone(value);
    changed(null, state.schedule); changed(null, state);
  }
  function renderDetailOptions() {
    const section = node("section", "penetration-settings-section");
    section.append(uiNode("h4", "penetration-settings-subheading", "DETAILS DROPDOWN VALUES"), uiNode("p", "helper", "Separate values with a semicolon, e.g. Conduits; Power Cables. Saved item values are retained."));
    for (const column of state.definition.settings?.detail_option_columns || []) {
      const field = state.definition.row_fields.find(value => value.column === column);
      if (!field) continue;
      const label = node("label", "field"), control = node("textarea"), problem = node("small", "penetration-field-error");
      const setting = `detail_options.${column}`, pending = state.schedule.invalid.get(structuredSettingKey(setting));
      control.value = pending?.value ?? (state.schedule.draft.globals.detail_options?.[column] ?? field.options ?? []).join("; ");
      control.rows = 2; control.maxLength = 24400; control.dataset.penetrationDetailOptions = column;
      problem.hidden = !pending; uiText(problem, pending?.error || "");
      control.addEventListener("change", () => {
        if (state.takeoffLease) return;
        const values = [...new Set(control.value.split(";").map(value => value.trim()).filter(Boolean))];
        const error = values.length > 200 || values.some(value => value.length > 120 || /[\x00-\x1f]/.test(value)) ? "Use up to 200 values of at most 120 characters each." : "";
        structuredProblem(setting, control.value, error, control, problem);
        if (!error) updateStructuredSetting("detail_options", { ...state.schedule.draft.globals.detail_options, [column]: values });
      });
      label.append(uiNode("span", "", fieldLabel(field)), control, problem); section.append(label);
    }
    return section;
  }
  function bandNumber(text, minimum, label, exclusive = false) {
    const value = String(text).trim();
    if (!value || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value))) return { error: `Enter a finite ${label}.` };
    const number = Number(value);
    if ((exclusive ? number <= minimum : number < minimum) || number > 1e12) {
      return { error: exclusive ? `Enter a ${label} above ${minimum}.` : `Enter a ${label} between ${minimum} and 1,000,000,000,000.` };
    }
    return { value: number };
  }
  function renderLabourBands() {
    const section = window.CeasefirePenetrationPresentation.settingsSection("PRECALCULATED TASK-HOUR BANDS", state.expandedSettings);
    for (const definition of state.definition.settings?.labour_bands || []) {
      const rows = state.schedule.draft.globals.labour_bands?.[definition.key] || [], details = node("details", "penetration-band-settings");
      window.CeasefirePenetrationPresentation.rememberDisclosure(details, definition.key, state.expandedSettings);
      const summary = node("summary"); summary.append(uiNode("strong", "", definition.label), uiNode("span", "status-label", "{0} bands", [rows.length])); details.append(summary);
      const context = uiNode("p", "helper", "{0}. {1}", [uiTerm(definition.basis), uiTerm(definition.overflow === "manual" ? "Values above the final band require manual Pipe Labour hours." : "Values above the final band use its hours.")]); details.append(context);
      const scroll = node("div", "table-scroll"), table = node("table", "penetration-settings-table penetration-band-table"), head = node("thead"), header = node("tr");
      for (const [label, args] of [["Up to ({0})", [definition.units]], ["Hours", []], ["Action", []]]) { const cell = uiNode("th", "", label, args); cell.scope = "col"; header.append(cell); }
      head.append(header); table.append(head); const body = node("tbody");
      rows.forEach((band, index) => {
        const row = node("tr");
        for (const property of ["maximum", "hours"]) {
          const cell = node("td"), control = node("input"), name = `labour_bands.${definition.key}.${index}.${property}`;
          const pending = state.schedule.invalid.get(structuredSettingKey(name));
          control.type = "number"; control.step = "any"; control.inputMode = "decimal"; control.value = pending?.value ?? String(band[property]); control.dataset.penetrationBand = name;
          uiAttr(control, "aria-label", "{0}", [labourBandLabel(definition, index, property)]);
          control.setAttribute("aria-errormessage", "penetration-required-fields");
          control.addEventListener("input", () => {
      if (state.takeoffLease) return;
            const parsed = bandNumber(control.value, 0, property === "maximum" ? "band maximum" : "hours", property === "maximum");
            let error = parsed.error || "";
            if (!error && property === "maximum") {
              const currentRows = state.schedule.draft.globals.labour_bands[definition.key], previous = currentRows[index - 1]?.maximum, next = currentRows[index + 1]?.maximum;
              if (previous !== undefined && parsed.value <= previous) error = `Enter a maximum above ${previous}.`;
              else if (next !== undefined && parsed.value >= next) error = `Enter a maximum below ${next}.`;
            }
            structuredProblem(name, control.value, error, control);
            if (!error) { const bands = clone(state.schedule.draft.globals.labour_bands); bands[definition.key][index][property] = parsed.value; updateStructuredSetting("labour_bands", bands); }
          });
          control.addEventListener("blur", () => { if (!state.schedule.invalid.has(structuredSettingKey(name))) control.value = String(state.schedule.draft.globals.labour_bands[definition.key][index][property]); });
          control.setAttribute("aria-invalid", String(!!pending));
          cell.append(control); row.append(cell);
        }
        const action = node("td"), remove = node("button", "button secondary icon-only penetration-band-remove trash-button"); remove.type = "button"; remove.disabled = rows.length === 1;
        uiAttr(remove, "title", "Remove {0} band {1}", [uiTerm(definition.label), index + 1]);
        uiAttr(remove, "aria-label", "Remove {0} band {1}", [uiTerm(definition.label), index + 1]);
        remove.innerHTML = window.CeasefirePenetrationPresentation.trashIcon;
        remove.addEventListener("click", () => {
          const bands = clone(state.schedule.draft.globals.labour_bands); if (bands[definition.key].length === 1) return;
          bands[definition.key].splice(index, 1); clearStructuredProblems(`labour_bands.${definition.key}.`); state.expandedSettings.add(definition.key); updateStructuredSetting("labour_bands", bands); renderFields();
        });
        action.append(remove); row.append(action); body.append(row);
      });
      table.append(body); scroll.append(table); details.append(scroll);
      const add = node("button", "button primary icon-only add-icon-action penetration-add-band");
      add.type = "button";
      uiAttr(add, "aria-label", "Add band");
      uiAttr(add, "title", "Add band");
      const plus = node("span", "button-symbol add-symbol", "+");
      plus.setAttribute("aria-hidden", "true");
      add.append(plus);
      add.addEventListener("click", () => {
        const bands = clone(state.schedule.draft.globals.labour_bands), current = bands[definition.key], last = current.at(-1), previous = current.at(-2);
        const increment = previous ? last.maximum - previous.maximum : Math.max(last.maximum * .1, 1);
        if (!(increment > 0) || last.maximum + increment > 1e12) return;
        current.push({ maximum: last.maximum + increment, hours: last.hours }); clearStructuredProblems(`labour_bands.${definition.key}.`); state.expandedSettings.add(definition.key); updateStructuredSetting("labour_bands", bands); renderFields();
      });
      details.append(add); section.append(details);
    }
    return section;
  }
  function renderSettings(fields) {
    const root = node("div", "penetration-settings");
    const scroll = node("div", "table-scroll"), table = node("table", "penetration-settings-table"), head = node("thead"), header = node("tr");
    for (const label of ["Setting", "Applies to", "Value"]) { const cell = uiNode("th", "", label); cell.scope = "col"; header.append(cell); }
    head.append(header); table.append(head);
    for (const category of ["Labour allowances", "Pipe labour", "Material waste"]) {
      const matching = fields.filter(field => settingCategory(field) === category); if (!matching.length) continue;
      const body = node("tbody"), groupRow = node("tr", "settings-group-heading"), groupCell = uiNode("th", "", category); groupCell.scope = "rowgroup"; groupCell.colSpan = 3; groupRow.append(groupCell); body.append(groupRow);
      for (const field of matching) {
        const row = node("tr"), label = uiNode("th", "", "{0}{1}", [() => window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field), field.units ? ` (${field.units})` : field.format === "percent" ? " (%)" : ""]); label.scope = "row";
        const context = uiNode("td", "", settingContext(field)), value = node("td", "penetration-settings-control"); value.append(makeControl(field, null, false, state.schedule)); row.append(label, context, value); body.append(row);
      }
      table.append(body);
    }
    const allowances = window.CeasefirePenetrationPresentation.settingsSection("Waste & Allowances", state.expandedSettings);
    scroll.append(table);
    allowances.append(scroll);
    root.append(allowances, renderLabourBands()); return root;
  }
  function renderInputTabs() {
    const groups = visibleGroups(selected().inputs);
    if (!groups.includes(state.group)) state.group = groups[0];
    const focusedGroup = document.activeElement?.dataset?.penetrationGroup;
    const buttons = groups.filter(group => group !== "SETTINGS").map(group => {
      const label = inputTabLabels[group] || state.definition.group_labels?.[group] || group;
      const button = uiNode("button", "penetration-group", label); button.type = "button"; button.dataset.penetrationGroup = group;
      uiAttr(button, "aria-label", label);
      button.id = "penetration-input-tab-" + state.definition.groups.indexOf(group);
      button.setAttribute("role", "tab"); button.setAttribute("aria-controls", "penetration-row-fields");
      button.addEventListener("click", () => selectGroup(group)); return button;
    });
    if (groups.includes("SETTINGS")) buttons.push(settingsTab);
    const focusedTab = buttons.find(button => button.dataset.penetrationGroup === focusedGroup);
    for (const button of buttons) {
      const active = button.dataset.penetrationGroup === state.group;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = (focusedTab ? button === focusedTab : active) ? 0 : -1;
      if (active) $("penetration-row-fields").setAttribute("aria-labelledby", button.id);
    }
    $("penetration-input-groups").replaceChildren(...buttons);
    focusedTab?.focus({preventScroll:true});
  }
  function renderFields() {
    if (!state.draft) return;
    const row = selected();
    renderInputTabs();
    const shown = window.CeasefirePenetrationPresentation?.details(row.inputs) || row.inputs;
    const identity = [shown.J, shown.K].filter(value => value !== null && value !== undefined && String(value).trim()).join(" · ");
    uiText($("penetration-row-heading"), state.edit ? "Editing schedule item · {0}" : "{0}", [identity || (() => window.CeasefireI18n?.translate("Item details") || "Item details")]);
    const settings = state.group === "SETTINGS";
    const quantityField = state.definition.row_fields.find(field => field.column === "O"), quantity = $("penetration-item-quantity");
    quantity.hidden = !quantityField;
    quantity.replaceChildren(...(quantityField ? [makeControl(quantityField, row.id)] : []));
    if (quantityField) quantity.children[0].className += " penetration-header-quantity";
    const visible = settings ? state.definition.global_fields || [] : state.definition.row_fields.filter(field => field.column !== "O" && fieldInGroup(field, state.group));
    if (settings) $("penetration-row-fields").replaceChildren(renderSettings(visible));
    else {
      const fields = node("div", "penetration-fields");
      if (state.group === "Penetration") fields.className += " penetration-detail-fields";
      if (state.group === "Products and labour") fields.className += " penetration-product-fields";
      if (state.group === "Additional Allowances") fields.className += " penetration-additional-fields";
      for (const group of window.CeasefirePenetrationPresentation.fieldGroups(visible)) {
        const host = group.length > 1 ? node("div", "penetration-field-pair" + (group[0].column === "AB" ? " penetration-mastic-pair" : "")) : fields;
        for (const field of group) {
          const paired = field.paired_column && state.definition.row_fields.find(candidate => candidate.column === field.paired_column);
          host.append(paired ? makeDimensionControl(field, paired, row.id) : makeControl(field, row.id));
        }
        if (host !== fields) fields.append(host);
      }
      $("penetration-row-fields").replaceChildren(fields);
    }
    renderDiagram();
  }
  function refreshControls() {
    for (const parent of [$("penetration-item-quantity"), $("penetration-row-fields"), $("penetration-schedule-body"), $("penetration-estimator-schedule-body")]) for (const control of parent.querySelectorAll("[data-penetration-field]")) {
      if (control.refreshManufacturer) { control.refreshManufacturer(); continue; }
      if (control.dataset.penetrationPaired) { control.refreshDimension?.(); continue; }
      const rowId = control.dataset.penetrationRow || null, key = keyFor(rowId, control.dataset.penetrationField);
      const scope = control.dataset.penetrationScope === "schedule" ? state.schedule : state;
      const pending = scope.invalid.get(key);
      control.refreshValidation();
      control.refreshAutomatic?.();
      if (control === document.activeElement) continue;
      const field = (rowId === null ? state.definition.global_fields : state.definition.row_fields).find(field => field.column === control.dataset.penetrationField);
      if (field) control.value = pending ? pending.value : controlText(field, displayedInput(field, rowId, scope));
    }
  }
  function composerStamp() { return stable({ draft: canonicalDraft(state.draft), invalid: [...state.invalid], epoch: state.composerEpoch }); }
  function validEdit() { return !!state.edit && !!scheduleRow(state.edit.id) && state.rowEpochs.get(state.edit.id) === state.edit.epoch && rowStamp(scheduleRow(state.edit.id)) === state.edit.target; }
  async function confirmReplace(title, detail, action, required, cancel = "Keep editing") {
    if (!required) return true;
    if (!window.CeasefirePenetrationNavigation?.confirm) { message("Finish the current item before replacing it.", true); return false; }
    return window.CeasefirePenetrationNavigation.confirm(title, detail, action, cancel);
  }
  function defaultComposer() {
    const draft = clone(state.definition.defaults);
    for (const field of (state.definition.global_fields || []).filter(field => field.group === "SETTINGS")) draft.globals[field.column] = state.schedule.draft?.globals?.[field.column] ?? field.default;
    for (const key of state.definition.settings?.structured_global_keys || []) draft.globals[key] = clone(state.schedule.draft?.globals?.[key] ?? draft.globals[key]);
    draft.rows[0].inputs = { ...newRow(state).inputs, ...draft.rows[0].inputs }; return draft;
  }
  function composerChanged() { return state.invalid.size > 0 || state.diagramChange !== undefined || draftStamp(state.draft) !== draftStamp(defaultComposer()); }
  function replaceComposer(draft, invalid = new Map(), diagramChange = undefined, multiplierDefaults = []) {
    assertTakeoffWritable();
    ++state.composerEpoch; ++state.requestRevision; clearTimeout(state.timer);
    state.draft = clone(draft); state.invalid = new Map(invalid); state.selected = draft.rows[0].id; state.diagramChange = cloneOptional(diagramChange); state.diagramRead++; state.diagramReading = null; state.diagramVersion++;
    state.multiplierDefaults = new Map(multiplierDefaults);
    state.revision++; state.result = null; state.calculating = false; state.itemAdvisory = ""; state.calculationError = "";
    renderFields(); renderSummary(); renderBreakdown(); renderSchedule(); status();
  }
  async function selectRow(id) {
    assertTakeoffWritable();
    document.activeElement?.blur?.();
    if (!scheduleRow(id) || state.schedule.invalid.size) return;
    const context = state.context, stamp = composerStamp(), epoch = state.rowEpochs.get(id), target = rowStamp(scheduleRow(id));
    const confirmed = await confirmReplace("Edit schedule item?", "Your current item will be kept so Cancel edit can restore it.", "Edit item", composerChanged());
    if (!confirmed || context !== state.context || stamp !== composerStamp() || epoch !== state.rowEpochs.get(id) || target !== rowStamp(scheduleRow(id))) return;
    const before = state.edit?.before || { draft: clone(state.draft), invalid: [...state.invalid], diagramChange: cloneOptional(state.diagramChange), multiplierDefaults: [...state.multiplierDefaults] };
    const draft = { globals: clone(state.schedule.draft.globals), rows: [clone(scheduleRow(id))] };
    state.edit = { id, epoch, before, baseline: draftStamp(draft), target };
    replaceComposer(draft); window.CeasefirePenetrationNavigation?.show?.(); await calculate();
  }
  function newRow(scope = state.schedule) {
    let index = 1; while (rowById(`line-${index}`, scope)) index++;
    const inputs = Object.fromEntries(state.definition.row_fields.filter(field => field.default !== null && field.default !== undefined).map(field => [field.column, clone(field.default)]));
    return { id: `line-${index}`, inputs };
  }
  async function addRow() {
    assertTakeoffWritable();
    document.activeElement?.blur?.(); if (!state.draft) return;
    const context = state.context, stamp = composerStamp();
    if (!await confirmReplace("Start a new item?", "The current item will be replaced. Items already in the schedule are kept.", "New item", composerChanged())) return;
    if (context !== state.context || stamp !== composerStamp()) return;
    state.edit = null; replaceComposer(defaultComposer()); message(); window.CeasefirePenetrationNavigation?.show?.(); await calculate();
  }
  async function clearCurrentItem() {
    assertTakeoffWritable();
    if (!state.draft || state.creatingLibrary || state.addingLibrary || state.addingSchedule || state.updatingSchedule) return;
    document.activeElement?.blur?.();
    const context = state.context, stamp = composerStamp();
    if (!await confirmReplace("Clear calculator?", "Clear everything from the current item calculator?", "Yes", true, "Cancel")) return;
    if (context !== state.context || stamp !== composerStamp()) return;
    const row = selected();
    // Only the current copy is cleared. Its identity and edit recovery stay
    // intact; project settings, schedule rows and their source bindings remain.
    const cleared = { id: row.id, inputs: {} }, libraryId = validEdit() && scheduleRow(state.edit.id).library_item_id;
    if (libraryId) cleared.library_item_id = libraryId;
    replaceComposer({ globals: clone(state.draft.globals), rows: [cleared] });
    message("Current item inputs cleared. Scheduled items and project settings are retained.");
  }
  async function cancelEdit() {
    assertTakeoffWritable();
    document.activeElement?.blur?.(); if (!state.edit) return;
    const context = state.context, stamp = composerStamp(), edit = state.edit;
    if (!await confirmReplace("Cancel schedule edit?", "Changes to this copy will be discarded and your previous current item restored.", "Cancel edit", state.invalid.size > 0 || draftStamp(state.draft) !== edit.baseline)) return;
    if (context !== state.context || stamp !== composerStamp() || edit !== state.edit) return;
    state.edit = null; replaceComposer(edit.before.draft, edit.before.invalid, edit.before.diagramChange, edit.before.multiplierDefaults); message(); await calculate();
  }
  function renderScheduleGlobals() {
    // Old saved global inputs remain portable; the current policy excludes them.
  }
  function libraryDraft(row) {
    const normalized = values => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value === "" ? null : value]));
    return { globals: normalized({ ...state.definition.defaults.globals, ...clone(state.draft.globals) }),
      rows: row ? [{ id: row.id, inputs: normalized(clone(row.inputs)), ...(row.report_reference ? { report_reference: row.report_reference } : {}) }] : [] };
  }
  function librarySignature(context, payload) {
    const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === "object"
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;
    return JSON.stringify(ordered({ context, ...payload }));
  }
  async function addToLibrary() {
    assertTakeoffWritable();
    document.activeElement?.blur?.();
    if (!state.draft || state.invalid.size || state.creatingLibrary) return;
    if (requiredItemProblem()) { focusRequiredItemField(); return; }
    const context = state.context, stamp = composerStamp();
    state.creatingLibrary = true; status();
    try {
      const confirmed = await confirmReplace("Are you sure you want to add this item to the Firestopping Library?", "The current item and its captured price will be saved in the Firestopping Library.", "Yes", true, "Cancel");
      if (!confirmed || context !== state.context || stamp !== composerStamp()) return;
      const row = selected();
      const payload = { draft: libraryDraft(row), configuration: configuration(), ...(state.diagramChange === undefined ? {} : { diagram: clone(state.diagramChange) }) };
      const signature = librarySignature(context, payload);
      // Reuse the key after an uncertain response or a second click on this capture.
      if (state.libraryCapture?.signature !== signature) state.libraryCapture = { signature, key: globalThis.crypto.randomUUID() };
      payload.idempotency_key = state.libraryCapture.key;
      const record = await request("/api/libraries/penetration", payload);
      if (!record.id || !record.library_id || !record.draft || !record.price) throw new Error("The library did not confirm the saved item. Retry to check the same capture.");
      window.CeasefireLibraries?.invalidate?.(); definitions.clear();
      if (context === state.context) {
        const currentPayload = { draft: libraryDraft(rowById(row.id)), configuration: configuration(), ...(state.diagramChange === undefined ? {} : { diagram: clone(state.diagramChange) }) };
        const later = signature !== librarySignature(context, currentPayload);
        if (!later && rowById(row.id)) {
          rowById(row.id).library_item_id = record.id;
          state.diagramChange = undefined; state.diagramRead++; state.diagramVersion++; diagramVersions.set(record.id, (diagramVersions.get(record.id) || 0) + 1);
          state.revision++; state.libraryCapture = null; renderDiagram(); status();
        }
        message("{0} {1} the Firestopping Library at {2}.{3}", false, state, true, [record.library_id, record.created === false ? "is already in" : "was added to", display(record.price.amount, "currency"), later ? " It contains the inputs captured when you clicked Add to Library; later edits are not included." : ""]);
      }
    } catch (error) { if (context === state.context) message("Add to Library was not confirmed. {0}", true, state, true, [() => window.CeasefireI18n?.translate(error.message) || error.message]); }
    finally { state.creatingLibrary = false; renderDiagram(); status(); }
  }
  function appendSchedule(inputs, libraryId) {
    assertTakeoffWritable();
    const problem = requiredItemProblem(inputs); if (problem) throw new Error(problem);
    if (state.schedule.invalid.size) throw new Error("Correct the schedule input marked invalid before adding an item.");
    if (state.schedule.draft.rows.length >= state.definition.capacity) throw new Error("The current schedule is full. Remove a row before adding another item.");
    const row = newRow(); row.inputs = clone(inputs); if (libraryId) row.library_item_id = libraryId; state.schedule.draft.rows.push(row);
    state.rowEpochs.set(row.id, ++state.nextEpoch); state.removed = []; state.page = Math.floor((state.schedule.draft.rows.length - 1) / pageSize);
    changed(row.id, state.schedule); return row;
  }
  function libraryQuantity(id) {
    const rows = state.schedule.draft?.rows.filter(row => row.library_item_id === id) || [];
    if (!rows.length) return undefined;
    if (rows.some(row => state.schedule.invalid.has(keyFor(row.id, "O")))) return null;
    return rows.reduce((sum, row) => sum + (row.inputs.O ?? 0), 0);
  }
  function libraryDiagramChanged(id) {
    if (typeof id !== "string" || !id) return;
    diagramContacts.delete(id);
    diagramVersions.set(id, (diagramVersions.get(id) || 0) + 1);
    renderSchedule();
  }
  const libraryInputs = inputs => stable(Object.fromEntries(Object.entries(inputs).filter(([column, value]) => column !== "O" && value !== null && value !== "")));
  function addLibraryQuantity(id, inputs) {
    assertTakeoffWritable();
    if (state.schedule.invalid.size) throw new Error("Correct the schedule input marked invalid before adding an item.");
    const linked = state.schedule.draft.rows.find(row => row.library_item_id === id);
    // Older projects did not record library identity. Adopt one exact match
    // only. Combining old rows can remove fixed per-row charges such as AJ.
    const row = linked || state.schedule.draft.rows.find(item => !item.library_item_id && libraryInputs(item.inputs) === libraryInputs(inputs));
    const quantity = (row?.inputs.O ?? 0) + 1;
    if (!numeric(quantity) || Math.abs(quantity) > 1e12) throw new Error("The resulting schedule quantity exceeds the supported range.");
    if (!row) {
      return appendSchedule({ ...inputs, O: 1 }, id);
    }
    row.library_item_id = id; row.inputs.O = quantity;
    state.page = Math.floor(state.schedule.draft.rows.indexOf(row) / pageSize);
    changed(row.id, state.schedule); return row;
  }
  async function scheduleReceipt(row, label, context) {
    const epoch = state.rowEpochs.get(row.id);
    await calculate(state.schedule);
    if (context !== state.context || !scheduleRow(row.id) || epoch !== state.rowEpochs.get(row.id)) return { added: true, id: row.id, total: null, message: "The item was added, but its schedule or row has since changed. Review the current schedule." };
    const output = state.schedule.result?.rows?.find(item => item.id === row.id), value = output?.outputs?.H;
    const total = numeric(value) && !output.errors?.length ? value : null;
    const quantity = scheduleRow(row.id).inputs.O;
    const text = `${label} added using the current schedule prices.${row.library_item_id ? ` Quantity: ${quantity ?? 0}.` : ""} ${total === null ? "Recalculated price is unavailable. Review the schedule calculation." : `Recalculated item price: ${display(total, "currency")}.`}`;
    message(text, total === null, state.schedule); return { added: true, id: row.id, quantity, total, message: text };
  }
  async function addToSchedule() {
    assertTakeoffWritable();
    document.activeElement?.blur?.(); if (!state.draft || state.invalid.size || state.diagramChange !== undefined || state.addingSchedule) return;
    if (requiredItemProblem()) { focusRequiredItemField(); return; }
    const context = state.context, epoch = state.composerEpoch, revision = state.revision, edit = state.edit;
    const independentCopy = !!edit && !!selected().library_item_id;
    state.addingSchedule = true; status();
    try {
      if (independentCopy) {
        const stamp = composerStamp();
        const confirmed = await confirmReplace("Add a new schedule item?", "A new item will be added to the schedule and the original will also be retained. Do you want to proceed?", "OK", true, "Cancel");
        if (!confirmed || context !== state.context || epoch !== state.composerEpoch || stamp !== composerStamp() || edit !== state.edit || !validEdit()) return;
      }
      const stamp = composerStamp(), pricing = configStamp();
      const validation = await request("/api/penetration/validate-item", { draft: libraryDraft(selected()), configuration: configuration() });
      if (validation.valid !== true) throw new Error("The item details could not be validated. Nothing was added.");
      if (context !== state.context || epoch !== state.composerEpoch || stamp !== composerStamp() || pricing !== configStamp() || edit !== state.edit) throw new Error("The current item or pricing changed while checking its details. Review it and add it again.");
      const row = appendSchedule(selected().inputs, independentCopy ? null : selected().library_item_id);
      for (const key of referenceMetadata) if (Object.hasOwn(selected(), key)) row[key] = clone(selected()[key]);
      const receipt = await scheduleReceipt(row, "Current item", context);
      if (context === state.context && epoch === state.composerEpoch) message(receipt.message + (revision !== state.revision ? " Later edits to the current item are not included." : ""), receipt.total === null);
      return receipt;
    }
    catch (error) { if (context === state.context) message(error.message, true); }
    finally { state.addingSchedule = false; status(); }
  }
  async function requestAddToSchedule() {
    assertTakeoffWritable();
    document.activeElement?.blur?.();
    if (!state.draft || state.invalid.size || state.diagramChange !== undefined || state.addingSchedule) return;
    const inputs = selected()?.inputs || {};
    if (!entered(inputs.O)) {
      state.itemAdvisory = "Please select a quantity."; renderItemNotices();
      return;
    }
    if (!Object.entries(inputs).some(([column, value]) => column !== "O" && entered(value))) {
      state.itemAdvisory = "Please enter details, products, and/or labour."; renderItemNotices();
      return;
    }
    return addToSchedule();
  }
  async function updateSchedule() {
    assertTakeoffWritable();
    document.activeElement?.blur?.(); if (!validEdit() || state.invalid.size || state.schedule.invalid.size || state.updatingSchedule) return;
    const problem = productQuantityProblem(selected().inputs);
    if (problem) { focusRequiredItemField(); return; }
    const context = state.context, epoch = state.composerEpoch, edit = state.edit, row = scheduleRow(edit.id); row.inputs = clone(selected().inputs);
    if (selected().library_item_id) row.library_item_id = selected().library_item_id; else delete row.library_item_id;
    for (const key of referenceMetadata) {
      if (Object.hasOwn(selected(), key)) row[key] = clone(selected()[key]); else delete row[key];
    }
    state.updatingSchedule = true;
    state.edit = null;
    try { changed(row.id, state.schedule); renderFields(); await calculate(state.schedule);
      if (context === state.context && epoch === state.composerEpoch) message("Schedule item updated using the schedule prices.");
    } finally { state.updatingSchedule = false; status(); }
  }
  async function addLibraryItem(id) {
    assertTakeoffWritable();
    if (typeof id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(id)) throw new Error("The library item ID is invalid.");
    if (state.addingLibrary) throw new Error("A library item is already being added to the schedule.");
    if (window.CeasefireLibraryEditor?.isOpen()) throw new Error("Save or cancel the open library edit before adding an item to the schedule.");
    document.activeElement?.blur?.(); const context = state.context; state.addingLibrary = true;
    try {
      if (!state.draft) {
        const prepared = await prepareDefaults();
        if (context !== state.context) throw new Error("The project changed. Add the library item again when ready.");
        applyProject(prepared);
      }
      const targetContext = state.context;
      if (state.schedule.invalid.size) throw new Error("Correct the schedule input marked invalid before adding an item.");
      const linked = state.schedule.draft.rows.find(row => row.library_item_id === id);
      if (linked) {
        const row = addLibraryQuantity(id, linked.inputs);
        return await scheduleReceipt(row, "Library item", targetContext);
      }
      const record = await request(`/api/libraries/penetration/${encodeURIComponent(id)}/edit`);
      if (targetContext !== state.context) throw new Error("The project changed while opening the library item. Nothing was added.");
      if (window.CeasefireLibraryEditor?.isOpen()) throw new Error("Save or cancel the open library edit before adding an item to the schedule.");
      checkDraft(record.draft, state.definition, true);
      if (record.definition?.source_sha256 !== state.definition.source_sha256) throw new Error("This library item does not match the current Firestopping Estimator calculation source.");
      const row = addLibraryQuantity(id, record.draft.rows[0].inputs);
      if (record.draft.rows[0].report_reference) { row.report_reference = record.draft.rows[0].report_reference; changed(row.id, state.schedule); }
      return await scheduleReceipt(row, record.library_id, targetContext);
    } finally { state.addingLibrary = false; }
  }
  function removeRow(id) {
    assertTakeoffWritable();
    const scope = state.schedule;
    if (scope.invalid.size || !scheduleRow(id)) return;
    const index = scope.draft.rows.findIndex(row => row.id === id), row = clone(scheduleRow(id));
    scope.draft.rows.splice(index, 1); state.rowEpochs.delete(id);
    state.removed.push({ row, index }); if (state.removed.length > 20) state.removed.shift();
    state.page = Math.min(state.page, Math.max(0, Math.ceil(scope.draft.rows.length / pageSize) - 1));
    changed(null, scope); calculate(scope);
  }
  async function requestRemoveRow(id, renderedContext, renderedEpoch, renderedRow) {
    const pending = state.pendingDeletes;
    if (pending.has(id)) return;
    try {
      const requireRendered = () => {
        if (renderedContext !== state.context || renderedEpoch !== state.rowEpochs.get(id) || renderedRow !== rowStamp(scheduleRow(id))) throw new Error("This Firestopping row was replaced or edited. Review its current Delete button. Nothing was deleted.");
      };
      assertTakeoffWritable(); requireRendered(); document.activeElement?.blur?.(); requireRendered();
      if (state.schedule.invalid.size || !scheduleRow(id)) return;
      const context = state.context, epoch = state.rowEpochs.get(id), row = rowStamp(scheduleRow(id)), draft = draftStamp(state.schedule.draft), pricing = configStamp();
      const confirm = window.CeasefirePenetrationNavigation?.confirmDelete;
      if (!confirm) throw new Error("Item deletion confirmation is unavailable. Nothing was deleted.");
      pending.add(id); status();
      if (!await confirm()) return;
      assertTakeoffWritable();
      if (context !== state.context || state.rowEpochs.get(id) !== epoch || rowStamp(scheduleRow(id)) !== row || draftStamp(state.schedule.draft) !== draft || pricing !== configStamp() || state.schedule.invalid.size) {
        throw new Error("The Firestopping Schedule or prices changed while reviewing deletion. Review the current item and try again. Nothing was deleted.");
      }
      removeRow(id);
    } catch (error) { message(error.message, true, state.schedule); }
    finally { pending.delete(id); status(); }
  }
  function undoRemove() {
    assertTakeoffWritable();
    const scope = state.schedule;
    if (scope.invalid.size || !state.removed.length) return;
    const removed = state.removed.pop(); if (scheduleRow(removed.row.id)) return;
    scope.draft.rows.splice(Math.min(removed.index, scope.draft.rows.length), 0, removed.row);
    state.rowEpochs.set(removed.row.id, ++state.nextEpoch); state.page = Math.floor(removed.index / pageSize);
    changed(null, scope); calculate(scope);
  }
  const scheduleReferences = { key: null, rows: {}, pending: null, picker: false, error: "" };
  const referencePageQueue = window.CeasefireCalculationQueue.create();
  const emptyReferences = { reports: [], systems: [] };
  function hasScheduleReferences(row) {
    if (row.report_reference) return true;
    // Explicit (including empty) selections take precedence over inherited links.
    if (row.technical_reference_ids) return row.technical_reference_ids.length > 0;
    if (row.takeoff_reference_ids) return row.takeoff_reference_ids.length > 0;
    return !!(row.takeoff_source || row.library_item_id);
  }
  function referencesPayload(rows) {
    const session = window.CeasefireTakeoffs?.sessionId?.();
    return { draft: { globals: clone(state.schedule.draft.globals), rows: rows.map(canonicalRow) }, ...(session ? { takeoff_session_id: session } : {}) };
  }
  function referenceScope() {
    const rows = state.schedule.draft.rows.slice(state.page * pageSize, (state.page + 1) * pageSize);
    return { context: state.context, takeoffRevision: window.CeasefireTakeoffs?.referenceRevision?.(), payload: referencesPayload(rows.filter(hasScheduleReferences)) };
  }
  function scheduleReferenceKey() { return stable(referenceScope()); }
  function loadScheduleReferences() {
    if (!window.CeasefirePenetrationReferences || !state.schedule.draft) return;
    const scope = referenceScope(), key = stable(scope);
    if (scheduleReferences.key === key || scheduleReferences.pending?.key === key) return;
    if (!scope.payload.draft.rows.length) {
      Object.assign(scheduleReferences, { key, rows: {}, pending: null, error: "" });
      return;
    }
    const pending = { key };
    scheduleReferences.pending = pending; scheduleReferences.error = "";
    void referencePageQueue.run(() => request("/api/penetration/references", scope.payload),
      () => scheduleReferences.pending === pending && scheduleReferenceKey() === key).then(reply => {
      if (!reply || scheduleReferences.pending !== pending || scheduleReferenceKey() !== key) return;
      if (!reply?.row_references || typeof reply.row_references !== "object" || scope.payload.draft.rows.some(row => !reply.row_references[row.id])) throw new Error("The schedule references could not be loaded.");
      scheduleReferences.key = key; scheduleReferences.rows = reply.row_references;
    }).catch(error => {
      if (scheduleReferences.pending === pending && scheduleReferenceKey() === key) { scheduleReferences.key = key; scheduleReferences.rows = {}; scheduleReferences.error = error.message; }
    }).finally(() => {
      if (scheduleReferences.pending !== pending) return;
      scheduleReferences.pending = null;
      if (scheduleReferenceKey() === key) for (const id of ["penetration-schedule-body", "penetration-estimator-schedule-body"]) renderScheduleBody(id);
    });
  }
  function paintScheduleReferences(tr, row, line, reference) {
    const reports = tr.children[9], systems = tr.children[10], api = window.CeasefirePenetrationReferences;
    reports.className = "penetration-schedule-reports"; systems.className = "penetration-schedule-systems";
    reports.replaceChildren(reference && window.CeasefireRegisterReferences ? window.CeasefireRegisterReferences.renderReports(reference.reports) : node("span", "helper", api ? scheduleReferences.error ? "References unavailable" : "Loading…" : "—"));
    const context = state.context, stamp = rowStamp(row), epoch = state.rowEpochs.get(row.id);
    const isCurrent = () => context === state.context && epoch === state.rowEpochs.get(row.id) && rowStamp(scheduleRow(row.id)) === stamp;
    systems.replaceChildren(api ? api.renderSystems(reference, { isCurrent, notify: (text, error) => message(text, error, state.schedule) }) : node("span", "helper", "—"));
    if (!api) return;
    const choose = uiNode("button", "text-button penetration-choose-references", reference?.reports?.length ? "Change reports" : "Choose reports"); choose.type = "button"; choose.dataset.penetrationReferences = row.id;
    uiAttr(choose, "aria-label", "Choose reports for firestopping item {0}", [line]); choose.disabled = !!state.takeoffLease || !!state.edit || state.schedule.invalid.size > 0 || scheduleReferences.picker;
    choose.addEventListener("click", () => chooseScheduleReferences(row.id, choose, isCurrent)); reports.append(node("br"), choose);
  }
  async function chooseScheduleReferences(id, opener, renderedCurrent) {
    if (scheduleReferences.picker) return;
    const context = state.context, epoch = state.rowEpochs.get(id), original = rowStamp(scheduleRow(id));
    const takeoffSession = window.CeasefireTakeoffs?.sessionId?.(), takeoffRevision = window.CeasefireTakeoffs?.referenceRevision?.();
    const isCurrent = () => context === state.context && epoch === state.rowEpochs.get(id) && original === rowStamp(scheduleRow(id)) && takeoffSession === window.CeasefireTakeoffs?.sessionId?.() && takeoffRevision === window.CeasefireTakeoffs?.referenceRevision?.() && !state.takeoffLease && !state.edit && !state.schedule.invalid.size;
    const guard = () => { assertTakeoffWritable(); if (!renderedCurrent() || !isCurrent()) throw new Error("This schedule item changed. Review its current references and try again."); };
    try {
      document.activeElement?.blur?.(); guard(); scheduleReferences.picker = true; renderSchedule();
      const response = await request("/api/penetration/references", referencesPayload([scheduleRow(id)])); guard();
      const reference = response?.row_references?.[id]; if (!reference) throw new Error("The schedule references could not be loaded.");
      await window.CeasefirePenetrationReferences.open({ reference, opener, isCurrent, selectedIds: scheduleRow(id).technical_reference_ids,
        notify: (text, error) => message(text, error, state.schedule),
        apply: async ids => {
          guard(); const proposed = canonicalRow(scheduleRow(id));
          if (ids === undefined) delete proposed.technical_reference_ids; else proposed.technical_reference_ids = ids;
          const checked = await request("/api/penetration/references", referencesPayload([proposed])); guard();
          if (!checked?.row_references?.[id] || checked.row_references[id].missing_ids?.length) throw new Error("A selected Technical Library record is unavailable. Remove it or choose another item.");
          if (ids === undefined) delete scheduleRow(id).technical_reference_ids; else scheduleRow(id).technical_reference_ids = [...ids];
          scheduleReferences.key = null; changed(id, state.schedule);
        } });
    } catch (error) { if (context === state.context) message(error.message, true, state.schedule); }
    finally { scheduleReferences.picker = false; if (context === state.context) renderSchedule(); }
  }
  async function applyTechnicalReference(technicalId) {
    assertTakeoffWritable(); await initialize();
    if (!/^[a-z0-9][a-z0-9_-]{0,119}$/.test(technicalId)) throw new Error("Choose an available Technical Library item.");
    if (state.edit || state.schedule.invalid.size || scheduleReferences.picker || state.loading || state.addingSchedule || state.updatingSchedule) throw new Error("Finish the current schedule edit before assigning a report and system.");
    const rows = state.schedule.draft.rows;
    if (!rows.length) throw new Error("Add items to the Firestopping Schedule before assigning a report and system.");
    const context = state.context, original = quoteFingerprint(), session = window.CeasefireTakeoffs?.sessionId?.(), takeoffRevision = window.CeasefireTakeoffs?.referenceRevision?.();
    const current = () => context === state.context && quoteFingerprint() === original && !state.takeoffLease && !state.edit && !state.schedule.invalid.size
      && session === window.CeasefireTakeoffs?.sessionId?.() && takeoffRevision === window.CeasefireTakeoffs?.referenceRevision?.();
    const guard = () => { if (!current()) throw new Error("The schedule changed during selection. Close this form and choose the current rows again."); };
    scheduleReferences.picker = true;
    const dialog = node("dialog", "library-schedule-target-dialog"), title = uiNode("h3", "", "Assign report and system to schedule items"), choices = node("div", "library-schedule-targets"), problem = node("p", "message error");
    title.id = "library-schedule-target-heading"; dialog.setAttribute("aria-labelledby", title.id); problem.hidden = true; problem.setAttribute("role", "alert");
    const inputs = [];
    rows.forEach((row, index) => { const label = node("label"), control = node("input"); control.type = "checkbox"; control.value = row.id; control.dataset.libraryScheduleTarget = row.id;
      label.append(control, node("span", "", `${index + 1}. ${row.inputs.T || row.inputs.K || "Firestopping item"}`)); choices.append(label); inputs.push(control); });
    const actions = node("div", "actions"), apply = uiNode("button", "button primary", "Apply to selected rows"), cancel = uiNode("button", "button secondary", "Cancel"); apply.type = cancel.type = "button"; apply.disabled = true; actions.append(apply, cancel);
    dialog.append(title, uiNode("p", "helper", "Choose every schedule item that should retain this report and system. Existing references are retained."), choices, problem, actions); document.body.append(dialog); dialog.showModal();
    return new Promise(resolve => {
      let busy = false, finished = false;
      const finish = receipt => { if (finished) return; finished = true; dialog.close(); dialog.remove(); scheduleReferences.picker = false; if (context === state.context) renderSchedule(); resolve(receipt); };
      for (const control of inputs) control.addEventListener("change", () => { apply.disabled = busy || !inputs.some(input => input.checked); });
      cancel.addEventListener("click", () => { if (!busy) finish({applied:false}); });
      dialog.addEventListener("cancel", event => { event.preventDefault(); if (!busy) finish({applied:false}); });
      apply.addEventListener("click", async () => {
        if (busy) return; busy = true; apply.disabled = cancel.disabled = true; problem.hidden = true;
        try {
          guard(); const ids = inputs.filter(input => input.checked).map(input => input.value);
          if (!ids.length) throw new Error("Select at least one schedule item.");
          const originals = ids.map(id => scheduleRow(id)), existing = await request("/api/penetration/references", referencesPayload(originals)); guard();
          const proposed = originals.map(row => { const value = canonicalRow(row), currentIds = row.technical_reference_ids ?? existing.row_references?.[row.id]?.systems?.map(system => system.id) ?? [];
            value.technical_reference_ids = [...new Set([...currentIds, technicalId])]; return value; });
          const checked = await request("/api/penetration/references", referencesPayload(proposed)); guard();
          if (proposed.some(row => !checked.row_references?.[row.id] || checked.row_references[row.id].missing_ids?.length || !checked.row_references[row.id].systems?.some(system => system.id === technicalId))) throw new Error("The selected Technical Library item is unavailable. Refresh the Library and try again.");
          for (const row of proposed) { scheduleRow(row.id).technical_reference_ids = [...row.technical_reference_ids]; state.rowEpochs.set(row.id, ++state.nextEpoch); }
          scheduleReferences.key = null; changed(null, state.schedule); finish({applied:true, row_ids:ids, technical_id:technicalId});
        } catch (error) { problem.textContent = error.message; problem.hidden = false; }
        finally { busy = false; if (!finished) { cancel.disabled = false; apply.disabled = !inputs.some(input => input.checked); } }
      });
    });
  }
  function renderScheduleBody(bodyId) {
    const body = $(bodyId), previous = [...body.children];
    const existing = new Map(previous.filter(row => row.dataset.penetrationContext === String(state.context)
      && row.dataset.penetrationEpoch === String(state.rowEpochs.get(row.dataset.penetrationId)))
      .map(row => [row.dataset.penetrationId, row]));
    const quantityField = state.definition.row_fields.find(field => field.column === "O");
    const references = scheduleReferences.key === scheduleReferenceKey() ? scheduleReferences.rows : {};
    const results = new Map((state.schedule.result?.rows || []).map(row => [row.id, row]));
    const rows = state.schedule.draft.rows.slice(state.page * pageSize, (state.page + 1) * pageSize).map((row, index) => {
      const line = state.page * pageSize + index + 1, result = results.get(row.id), tr = existing.get(row.id) || node("tr"); tr.dataset.penetrationId = row.id; tr.dataset.penetrationContext = String(state.context);
      tr.dataset.penetrationEpoch = String(state.rowEpochs.get(row.id));
      tr.className = row.id === state.edit?.id ? "penetration-selected-row" : "";
      const invalid = [...state.schedule.invalid.keys()].some(key => JSON.parse(key)[0] === row.id);
      if (!tr.children.length) {
        for (let column = 0; column < 11; column++) tr.append(node("td"));
        tr.children[8].className = "penetration-schedule-diagram";
        if (quantityField) tr.children[6].append(makeControl(quantityField, row.id, true, state.schedule));
      }
      const diagramCell = tr.children[8], diagramId = row.library_item_id, diagramVersion = diagramId ? diagramVersions.get(diagramId) || 0 : 0;
      const diagramStamp = diagramId ? `${diagramId}:${diagramVersion}` : "";
      if (diagramCell.dataset.libraryDiagram !== diagramStamp) {
        diagramCell.dataset.libraryDiagram = diagramStamp;
        if (diagramId) {
          const image = node("img"); image.src = `/api/libraries/penetration/${encodeURIComponent(diagramId)}/thumbnail${diagramVersion ? `?v=${diagramVersion}` : ""}`; image.alt = `${row.inputs.T || row.inputs.K || "Firestopping item"} image/diagram`; image.loading = "lazy"; image.decoding = "async";
          image.addEventListener("error", () => { if (diagramCell.dataset.libraryDiagram === diagramStamp) diagramCell.replaceChildren(); });
          diagramCell.replaceChildren(image);
        } else diagramCell.replaceChildren();
      }
      const shown = window.CeasefirePenetrationPresentation.details(row.inputs);
      const values = [line, window.CeasefirePenetrationPresentation.serviceLabel(shown.K) || "—", window.CeasefirePenetrationPresentation.serviceSize(row.inputs, row.takeoff_source), shown.L || "—", row.inputs.M || "—", row.inputs.N || "—", null, display(result?.outputs.H, "currency"), null];
      values.forEach((value, column) => { if (column !== 6 && column !== 8) tr.children[column].textContent = String(value); });
      paintScheduleReferences(tr, row, line, hasScheduleReferences(row) ? references[row.id] : emptyReferences);
      if (!quantityField) tr.children[6].textContent = display(row.inputs.O);
      for (const control of tr.children[6].querySelectorAll("[data-penetration-field]")) uiAttr(control, "aria-label", "Item {0}: {1}", [line, uiTerm(fieldLabel(quantityField))]);
      const actions = node("td", "penetration-item-actions"), edit = uiNode("button", "button secondary", "Edit"); edit.type = "button"; uiAttr(edit, "aria-label", "Edit firestopping item {0}", [line]); edit.addEventListener("click", () => selectRow(row.id));
      const remove = node("button", "button secondary penetration-remove trash-button"), icon = node("span"); icon.setAttribute("aria-hidden", "true");
      icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/></svg>';
      const deletion = node("td", "penetration-item-actions penetration-item-delete");
      const deleteContext = state.context, deleteEpoch = state.rowEpochs.get(row.id), deleteRow = rowStamp(row);
      remove.append(icon); remove.type = "button"; remove.dataset.penetrationRemove = row.id; uiAttr(remove, "title", "Delete item {0}", [line]); uiAttr(remove, "aria-label", "Delete firestopping item {0}", [line]); remove.disabled = !!state.takeoffLease || state.schedule.invalid.size > 0 || state.pendingDeletes.has(row.id); remove.setAttribute("aria-busy", String(state.pendingDeletes.has(row.id))); remove.addEventListener("click", () => requestRemoveRow(row.id, deleteContext, deleteEpoch, deleteRow));
      actions.append(edit); deletion.append(remove);
      if (tr.children[11]) tr.children[11].replaceChildren(edit); else tr.append(actions);
      if (tr.children[12]) tr.children[12].replaceChildren(remove); else tr.append(deletion);
      return tr;
    });
    // Keeping unchanged rows attached preserves the active quantity editor and
    // its selection while inputs and server results update around it.
    if (rows.length !== previous.length || rows.some((row, index) => row !== previous[index])) body.replaceChildren(...rows);
  }
  function renderScheduleCount(countId) {
    const quantity = state.schedule.draft.rows.length;
    const count = $(countId); count.replaceChildren(uiNode("span", "", "{0} {1} · Capacity {2}", [quantity, () => window.CeasefireI18n?.translate(quantity === 1 ? "item" : "items") || (quantity === 1 ? "item" : "items"), state.definition.capacity]));
    if (state.schedule.draft.rows.length > pageSize) {
      const previous = uiNode("button", "button secondary", "Previous rows"), next = uiNode("button", "button secondary", "Next rows"); previous.type = next.type = "button";
      previous.disabled = state.page === 0; next.disabled = (state.page + 1) * pageSize >= state.schedule.draft.rows.length;
      previous.addEventListener("click", () => { state.page--; renderSchedule(); }); next.addEventListener("click", () => { state.page++; renderSchedule(); });
      count.append(previous, uiNode("span", "", "Showing {0}–{1} · All rows calculated", [state.page * pageSize + 1, Math.min((state.page + 1) * pageSize, state.schedule.draft.rows.length)]), next);
    }
  }
  window.addEventListener("classifire:currency-changed", () => {
    if (!state.definition || !state.draft) return;
    if (state.schedule.draft) {
      for (const id of ["penetration-schedule-body", "penetration-estimator-schedule-body"]) renderScheduleBody(id);
    }
    for (const scope of [state, state.schedule]) { renderSummary(scope); renderBreakdown(scope); }
  });
  function renderSchedule() {
    if (!state.schedule.draft) return;
    window.CeasefireLibraries?.scheduleChanged?.();
    window.CeasefireProject?.scheduleChanged?.();
    for (const id of ["penetration-schedule-body", "penetration-estimator-schedule-body"]) renderScheduleBody(id);
    refreshControls();
    for (const id of ["penetration-row-count", "penetration-estimator-row-count"]) renderScheduleCount(id);
    renderScheduleColumns();
    loadScheduleReferences();
  }
  const scheduleColumnChoosers = new Map();
  function renderScheduleColumns() {
    const api = window.CeasefireScheduleColumns;
    if (!api) return;
    const ids = ["item", "services", "size", "type", "orientation", "frl", "quantity", "total", "diagram", "report", "system", "actions", "delete"];
    const widths = [60, 132, 96, 120, 104, 80, 90, 90, 96, 190, 100, 72, 56], tables = [];
    for (const id of ["penetration-schedule-body", "penetration-estimator-schedule-body"]) {
      const body = $(id), table = body.closest?.("table");
      if (!table) continue;
      const section = table.closest(".penetration-schedule"), toolbar = section?.querySelector(".penetration-schedule-recalculate-tools");
      if (!toolbar) continue;
      const headings = [...table.querySelectorAll("thead th")];
      const columns = headings.map((heading, index) => ({ id: ids[index], label: heading.getAttribute("data-i18n") || heading.textContent }));
      for (const row of table.querySelectorAll("tr")) [...row.children].forEach((cell, index) => { cell.dataset.scheduleColumn = ids[index]; });
      table.scheduleColumnLayout = columns.map((column, index) => ({ id: column.id, width: widths[index] })); table.dataset.columnChoices = "true";
      if (!table.querySelector("colgroup")) table.prepend(document.createElement("colgroup"));
      let chooser = scheduleColumnChoosers.get(id);
      if (!chooser) { chooser = api.create(); scheduleColumnChoosers.set(id, chooser); toolbar.append(chooser.host); }
      tables.push(table);
      chooser.bind("penetration:SCHEDULE", columns, hidden => { for (const table of tables) api.applyTable(table, hidden); });
    }
    for (const table of tables) api.applyTable(table, api.hidden("penetration:SCHEDULE"));
  }
  function calculationIssues(scope) {
    const errors = scope.result?.errors || [], issues = [];
    const addIssue = text => { if (!issues.includes(text)) issues.push(text); };
    for (const error of errors) {
      const row = scope.draft?.rows.find(value => value.id === error.row_id), inputs = row?.inputs || {};
      const item = row ? `Item ${scope.draft.rows.indexOf(row) + 1}: ` : "";
      if (!String(error.message).startsWith("#")) { addIssue(item + String(error.message).replace(/#(?:VALUE!|REF!|NUM!|DIV\/0!|N\/A|NAME\?|NULL!)/g, "an unavailable calculation value")); continue; }
      // These messages describe the entered state; calculation and saved inputs
      // retain the workbook's exact values and error codes.
      if (row && errors.some(value => value.row_id === row.id && !String(value.message).startsWith("#"))) continue;
      const required = [];
      if (row && ["X", "Y", "Z", "AA", "AB", "AE"].some(key => inputs[key] != null && inputs[key] !== "") && !(inputs.O > 0)) required.push("Item QTY");
      if (row && inputs.Y && inputs.pipe_labour_hours == null && !(numeric(inputs.AL) && inputs.AL > 0)) required.push("Diameter for automatic Pipe Labour, or manual Pipe Labour hours");
      if (row && (inputs.Y || inputs.AA) && !(inputs.AN > 0)) required.push(inputs.Y ? "Collar Multiplier" : "Wrap Multiplier");
      if (row && !inputs.W) required.push("Teams/Crews");
      if (required.length) addIssue(item + "Enter " + required.join(", ") + ".");
    }
    if (errors.length && !issues.length) {
      const columns = [...new Set(errors.filter(error => error.row_id).map(error => String(error.cell).replace(/\d+.*$/, "")))];
      const names = columns.map(column => state.definition.output_fields.find(field => field.column === column)?.label).filter(Boolean);
      addIssue(`Review ${names.length ? names.join(", ") : "the item inputs and selected pricing options"}; the entered values do not produce a valid calculation.`);
    }
    return issues;
  }
  function renderSummary(scope = state) {
    const prefixes = scope === state ? ["penetration"] : ["penetration-schedule", "penetration-main-schedule"];
    const labels = { materials: "Materials", labour: "Labour", grand_total: "Grand total", total_days: "Total days", labour_hours: "Task Hours" };
    const issues = scope === state ? [] : calculationIssues(scope);
    for (const prefix of prefixes) {
      $(`${prefix}-summary`).replaceChildren(...Object.entries(labels).map(([key, label]) => {
        const value = scope.result?.summary?.[key], invalid = typeof value === "string" && value.startsWith("#");
        const line = node("div", key === "grand_total" ? "subtotal" : ""); line.append(uiNode("dt", "", label), invalid ? uiNode("dd", "", scope === state ? "Check inputs" : "Review required inputs below") : node("dd", "", display(value, ["total_days", "labour_hours"].includes(key) ? "number" : "currency"))); return line;
      }));
      if (issues.length) $(`${prefix}-summary-notes`).textContent = issues.join("\n");
      else uiText($(`${prefix}-summary-notes`), scope === state ? "Current item only. Add it to the schedule to include it in the quote." : "Totals include every schedule item and are included once in the quote.");
    }
  }
  function renderBreakdown(scope = state) {
    if (scope === state.schedule) {
      const { renderSchedule } = window.CeasefirePenetrationBreakdown;
      $("penetration-schedule-breakdown").replaceChildren(renderSchedule(state.definition, scope.result));
      $("penetration-main-schedule-breakdown").replaceChildren(renderSchedule(state.definition, scope.result, { hideZeroSubtotal: true }));
    }
    else $("penetration-breakdown").replaceChildren(window.CeasefirePenetrationBreakdown.render(state.definition, state.result?.rows.find(row => row.id === state.selected)));
  }
  function selectScheduleView(view, { focus = false, userActivated = false } = {}) {
    if (!["schedule", "breakdown"].includes(view)) return;
    if (userActivated && state.scheduleView !== view) window.CeasefireButtonSounds?.navigationOpened?.("cardTab");
    state.scheduleView = view;
    for (const key of ["schedule", "breakdown"]) {
      const selected = key === view, tab = $("penetration-schedule-tab-" + key);
      tab.setAttribute("aria-selected", String(selected)); tab.tabIndex = selected ? 0 : -1;
      $("penetration-schedule-panel-" + key).hidden = !selected;
      if (selected && focus) { tab.focus(); tab.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }
    }
  }
  function render() {
    if (!state.draft) return;
    $("penetration-loading").hidden = true; $("penetration-workspace").hidden = false; $("penetration-schedule-workspace").hidden = false; $("penetration-schedule-breakdown-card").hidden = false;
    renderSchedule(); renderFields(); renderScheduleGlobals(); selectScheduleView(state.scheduleView);
    for (const scope of [state, state.schedule]) { renderSummary(scope); renderBreakdown(scope); }
    status();
  }
  async function calculate(scope = state) {
    if (state.takeoffLease) return;
    clearTimeout(scope.timer);
    try { await initialize(); } catch (error) { message(error.message, true, scope); return; }
    if (scope.invalid.size) { status(); return; }
    const context = state.context, revision = scope.revision, requestRevision = ++scope.requestRevision;
    const filtersAtStart = technicalFilters;
    const pricing = configuration(), pricingKey = JSON.stringify(pricing), draft = clone(scope.draft);
    scope.calculating = true; status();
    try {
      const data = await calculationQueues.get(scope).run(() => request("/api/penetration/calculate", { draft, configuration: pricing }),
        () => context === state.context && revision === scope.revision && requestRevision === scope.requestRevision && pricingKey === configStamp() && !scope.invalid.size && !state.takeoffLease);
      if (!data) return;
      if (context !== state.context || revision !== scope.revision || requestRevision !== scope.requestRevision || pricingKey !== configStamp() || scope.invalid.size) return;
      if (filtersAtStart !== technicalFilters && hasClassificationWarning(data)) return calculate(scope);
      const fieldsChanged = JSON.stringify([state.definition.row_fields, state.definition.global_fields, state.definition.settings]) !== JSON.stringify([data.definition?.row_fields || state.definition.row_fields, data.definition?.global_fields || state.definition.global_fields, data.definition?.settings || state.definition.settings]);
      if (data.draft) acceptDraft(scope, data.draft, draft);
      state.definition = data.definition || state.definition; scope.result = data; scope.calculating = false;
      if (scope === state) state.calculationError = "";
      renderSchedule(); renderSummary(scope); renderBreakdown(scope);
      if (fieldsChanged && fieldsActive()) state.pendingFields = true; else if (fieldsChanged) { renderFields(); renderScheduleGlobals(); } else refreshControls();
      // A response finishing in the background must not dismiss an advisory
      // just displayed by tab navigation or another application operation.
      status(); message("", false, scope, false);
    } catch (error) {
      if (context === state.context && revision === scope.revision && requestRevision === scope.requestRevision) {
        scope.result = null; renderSchedule(); renderSummary(scope); renderBreakdown(scope);
        if (scope === state) state.calculationError = error.message;
        else message(error.message, true, scope);
      }
    } finally { if (context === state.context && requestRevision === scope.requestRevision) { scope.calculating = false; status(); } }
  }
  async function calculateSchedule() { return calculate(state.schedule); }
  function hasClassificationWarning(result) {
    return result?.errors?.some(error => error.message === "Saved classification is outside the current choices.");
  }
  async function refreshTechnicalFilters() {
    if (refreshingFilters || !window.CeasefirePenetrationReferences?.technicalFilters) return;
    refreshingFilters = true;
    filterLoadFailed = false;
    try {
      const filters = await window.CeasefirePenetrationReferences.technicalFilters();
      technicalFilters = new Map(filters.map(facet => [facet.key, facet]));
    } catch {
      filterLoadFailed = true;
    } finally {
      refreshingFilters = false;
    }
    // Only these selects depend on the catalogue. Keep the current input,
    // its selection and any edits made while the catalogue was loading.
    for (const control of $("penetration-row-fields").querySelectorAll("select[data-penetration-field]")) {
      const column = control.dataset.penetrationField;
      if (!classificationKeys[column]) continue;
      if (control === document.activeElement) { state.pendingFields = true; continue; }
      const field = state.definition.row_fields.find(field => field.column === column);
      control.closest(".field").replaceWith(makeControl(field, control.dataset.penetrationRow));
    }
    status();
    // A cold server can validate saved classifications against its built-in
    // list before it finishes publishing the full catalogue.
    for (const scope of [state, state.schedule]) {
      if (!filterLoadFailed && !scope.calculating && hasClassificationWarning(scope.result)) void calculate(scope);
    }
  }
  async function pricingChanged() {
    assertTakeoffWritable();
    if (!state.draft) return;
    const context = state.context, pricing = configuration(), key = JSON.stringify(pricing);
    for (const scope of [state, state.schedule]) { ++scope.requestRevision; scope.result = null; renderSummary(scope); renderBreakdown(scope); }
    renderSchedule();
    try {
      const definition = await definitionFor(pricing);
      if (context !== state.context || key !== configStamp()) return;
      state.definition = definition;
      if (fieldsActive()) state.pendingFields = true; else { renderFields(); renderScheduleGlobals(); }
      await Promise.all([calculate(), calculateSchedule()]);
    } catch (error) { if (context === state.context && key === configStamp()) message(error.message, true); }
  }
  async function openScope(scope) {
    assertTakeoffWritable();
    state.loading = true;
    try {
      await initialize();
      if (scope === state) void refreshTechnicalFilters();
      render(); await calculate(scope); return !!scope.result;
    }
    catch (error) {
      uiText($("penetration-loading"), "The firestopping workspace could not be loaded. Reopen it to try again.");
      if (scope === state.schedule) { $("penetration-schedule-workspace").hidden = false; $("penetration-schedule-breakdown-card").hidden = false; }
      message(error.message, true, scope); return false;
    }
    finally { state.loading = false; status(); }
  }
  function open() { return openScope(state); }
  function openSchedule() { return openScope(state.schedule); }
  async function download(kind, button = $(kind === "pdf" ? "penetration-pdf" : "penetration-excel"), strict = false) {
    if (state.downloading) { if (strict) throw new Error("Finish the current Firestopping download first."); return; }
    document.activeElement?.blur?.();
    try {
      if (!state.schedule.draft || state.schedule.invalid.size) throw new Error("Correct the schedule input marked invalid before downloading.");
      if (scheduleProblem()) throw new Error(scheduleProblem());
      const snapshot = projectSnapshot();
      const pricing = configuration(), details = clone(window.CeasefireProject?.details?.() || {}), captured = projectFingerprint(), pricingKey = JSON.stringify(pricing);
      state.downloading = true; state.downloadKind = kind; status();
      const takeoffSession = window.CeasefireTakeoffs?.sessionId?.();
      const saved = await window.CeasefireDownloads.save(`/api/penetration/${kind === "pdf" ? "report.pdf" : "register.xlsx"}`, { draft: snapshot.draft, configuration: pricing, project_details: details, ...(takeoffSession ? { takeoff_session_id: takeoffSession } : {}) }, { button });
      const changed = captured !== projectFingerprint() || pricingKey !== configStamp() || JSON.stringify(details) !== JSON.stringify(window.CeasefireProject?.details?.() || {});
      message("File saved to {0}.{1}", false, state.schedule, true, [saved.path, changed ? " It uses the inputs and prices captured when you clicked Download; later changes are not included." : ""]);
      return saved;
    } catch (error) { message("The schedule file was not saved. {0}", true, state.schedule, true, [() => window.CeasefireI18n?.translate(error.message) || error.message]); if (strict) throw error; }
    finally { state.downloading = false; state.downloadKind = null; status(); }
  }
  async function downloadItem(kind, button = $(kind === "pdf" ? "penetration-item-pdf" : "penetration-item-excel"), strict = false) {
    if (state.downloading) { if (strict) throw new Error("Finish the current Firestopping download first."); return; }
    document.activeElement?.blur?.();
    try {
      if (!state.draft || state.invalid.size || state.takeoffLease || state.loading || state.diagramReading !== null || state.creatingLibrary || state.addingLibrary || state.addingSchedule || state.updatingSchedule) throw new Error("Finish the current item input or operation before downloading.");
      const item = selected();
      if (!item || state.draft.rows.length !== 1) throw new Error("Choose exactly one current Firestopping item.");
      const problem = productQuantityProblem(item.inputs);
      if (problem) throw new Error(problem);
      const takeoffSession = window.CeasefireTakeoffs?.sessionId?.();
      const payload = { item: clone(item), globals: clone(state.draft.globals), configuration: configuration(), ...(takeoffSession ? { takeoff_session_id: takeoffSession } : {}),
        ...(state.diagramChange === undefined ? {} : { diagram: clone(state.diagramChange) }) };
      const captured = stable(payload);
      state.downloading = true; state.downloadKind = kind; status();
      const saved = await window.CeasefireDownloads.save(`/api/penetration/item.${kind}`, payload, { button });
      const currentSession = window.CeasefireTakeoffs?.sessionId?.();
      const current = { item: selected(), globals: state.draft?.globals, configuration: configuration(), ...(currentSession ? { takeoff_session_id: currentSession } : {}),
        ...(state.diagramChange === undefined ? {} : { diagram: state.diagramChange }) };
      message(saved.preview ? "Item Details {0} opened for viewing. Use the viewer's Save button to keep a copy.{1}" : "File saved to {0}.{1}", false, state, true,
        [saved.preview ? kind.toUpperCase() : saved.path, captured !== stable(current) ? " It uses the item, image/diagram and prices captured when you clicked Download; later changes are not included." : ""]);
      return saved;
    } catch (error) { message("The current item file was not saved. {0}", true, state, true, [() => window.CeasefireI18n?.translate(error.message) || error.message]); if (strict) throw error; }
    finally { state.downloading = false; state.downloadKind = null; status(); }
  }
  async function documentationExport({ scope, format } = {}, button) {
    if (!["schedule", "current_item"].includes(scope) || !["pdf", "xlsx"].includes(format)) throw new Error("Choose an existing Firestopping document.");
    await initialize();
    const source = $(scope === "schedule" ? format === "pdf" ? "penetration-pdf" : "penetration-excel" : format === "pdf" ? "penetration-item-pdf" : "penetration-item-excel");
    if (source.disabled) throw new Error("Correct the Firestopping inputs or finish the current operation before downloading.");
    return (scope === "schedule" ? download : downloadItem)(format, button || source, true);
  }
  for (const id of ["penetration-add", "penetration-estimator-add"]) $(id).addEventListener("click", addRow);
  for (const id of ["penetration-undo", "penetration-estimator-undo"]) $(id).addEventListener("click", undoRemove);
  $("penetration-add-to-library").addEventListener("click", addToLibrary);
  $("penetration-new-item").addEventListener("click", addRow);
  $("penetration-clear").addEventListener("click", clearCurrentItem);
  $("penetration-recalculate").addEventListener("click", () => calculate());
  settingsTab.addEventListener("click", () => selectGroup("SETTINGS"));
  $("penetration-input-groups").addEventListener("keydown", event => {
    const tabs = [...event.currentTarget.children], index = tabs.indexOf(event.target);
    if (index < 0) return;
    const next = {ArrowRight:(index + 1) % tabs.length, ArrowLeft:(index + tabs.length - 1) % tabs.length,
      Home:0, End:tabs.length - 1}[event.key];
    if (next === undefined) return;
    event.preventDefault();
    for (const tab of tabs) tab.tabIndex = tab === tabs[next] ? 0 : -1;
    tabs[next].focus();
    tabs[next].scrollIntoView({block:"nearest", inline:"nearest"});
  });
  $("penetration-diagram-file").addEventListener("change", async event => {
    const input = event.target, file = input.files?.[0]; input.value = "";
    try { await chooseDiagram(file); } catch (error) { message(error.message, true); }
  });
  $("penetration-diagram-remove").addEventListener("click", () => {
    if (state.diagramChange === undefined) return;
    state.diagramChange = undefined; state.diagramRead++; state.diagramReading = null; state.diagramVersion++; renderDiagram(); message("The pending image/diagram was discarded."); status();
  });
  for (const id of ["penetration-schedule-recalculate", "penetration-estimator-schedule-recalculate"]) $(id).addEventListener("click", calculateSchedule);
  $("penetration-add-to-schedule").addEventListener("click", requestAddToSchedule);
  $("penetration-update-schedule").addEventListener("click", updateSchedule);
  $("penetration-cancel-edit").addEventListener("click", cancelEdit);
  $("penetration-pdf").addEventListener("click", event => download("pdf", event.currentTarget));
  $("penetration-excel").addEventListener("click", event => download("xlsx", event.currentTarget));
  $("penetration-item-pdf").addEventListener("click", event => downloadItem("pdf", event.currentTarget));
  $("penetration-item-excel").addEventListener("click", event => downloadItem("xlsx", event.currentTarget));
  const scheduleViews = ["schedule", "breakdown"];
  scheduleViews.forEach((view, index) => {
    const tab = $("penetration-schedule-tab-" + view);
    tab.addEventListener("click", () => selectScheduleView(view, { userActivated: true }));
    tab.addEventListener("keydown", event => {
      const next = { ArrowRight: (index + 1) % 2, ArrowLeft: (index + 1) % 2, Home: 0, End: 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault(); selectScheduleView(scheduleViews[next], { focus: true, userActivated: true });
    });
  });
  selectScheduleView(state.scheduleView);
  function assertTakeoffWritable() {
    if (state.takeoffLease && !state.takeoffApplying) throw new Error("A confirmed Takeoff library link is still applying. Recover its outcome before editing, saving or replacing the Firestopping Schedule.");
  }
  function takeoffScheduleFingerprint() { return stable({project:projectFingerprint(),configuration:configuration(),source:state.definition?.source_sha256}); }
  async function captureTakeoffSchedule() {
    assertTakeoffWritable(); await initialize(); if(inputProblem())throw new Error(inputProblem());
    if(state.creatingLibrary||state.addingLibrary||state.addingSchedule||state.updatingSchedule||state.loading||state.downloading)throw new Error("Finish the current Firestopping operation before reviewing a Takeoff library link.");
    return {draft:clone(canonicalDraft(state.schedule.draft)),configuration:configuration(),source_sha256:state.definition.source_sha256,fingerprint:takeoffScheduleFingerprint()};
  }
  function reserveTakeoffSchedule(capture) {
    assertTakeoffWritable();document.activeElement?.blur?.();
    if(!capture||capture.fingerprint!==takeoffScheduleFingerprint()||stable(capture.draft)!==stable(canonicalDraft(state.schedule.draft))||stable(capture.configuration)!==stable(configuration()))throw new Error("The Firestopping draft or frozen prices changed during link review. Review again.");
    const reservation={capture:clone(capture),context:state.context,disabled:new Map(),appliedFingerprint:null,reply:null};
    for(const control of document.querySelectorAll('[data-penetration-field],[data-penetration-custom-manufacturer],[data-penetration-band]'))reservation.disabled.set(control,control.disabled);
    state.takeoffLease=reservation;clearTimeout(state.timer);clearTimeout(state.schedule.timer);++state.requestRevision;++state.schedule.requestRevision;state.calculating=false;state.schedule.calculating=false;
    try{status();return reservation;}catch(error){state.takeoffLease=null;for(const [control,disabled]of reservation.disabled)if(control.isConnected)control.disabled=disabled;try{status();}catch{}throw error;}
  }
  function validateTakeoffScheduleReservation(reservation) {
    if(!reservation||state.takeoffLease!==reservation||state.context!==reservation.context||takeoffScheduleFingerprint()!==(reservation.appliedFingerprint||reservation.capture.fingerprint))throw new Error("The leased Firestopping destination changed. Keep the pending link and recover its recorded outcome before continuing.");
  }
  function applyTakeoffSchedule(reply,reservation) {
    validateTakeoffScheduleReservation(reservation);
    if(!reply?.draft||reply.source_sha256!==reservation.capture.source_sha256)throw new Error("The commercial link response uses a different Firestopping source or has no complete schedule.");
    if(reservation.appliedFingerprint){if(reservation.reply!==stable(reply))throw new Error("The retry returned a different commercial destination.");renderSchedule();renderSummary(state.schedule);renderBreakdown(state.schedule);status();return;}
    checkDraft(reply.draft,state.definition);const draft=clone(reply.draft);
    state.takeoffApplying=true;
    try {state.schedule.draft=draft;++state.schedule.requestRevision;state.schedule.revision++;state.schedule.result=null;state.removed=[];for(const row of draft.rows)state.rowEpochs.set(row.id,++state.nextEpoch);reservation.appliedFingerprint=takeoffScheduleFingerprint();reservation.reply=stable(reply);renderSchedule();renderSummary(state.schedule);renderBreakdown(state.schedule);status();}
    finally{state.takeoffApplying=false;}
  }
  function releaseTakeoffSchedule(reservation) {
    if(state.takeoffLease!==reservation&&(!reservation?.released||state.takeoffLease))throw new Error("This Firestopping destination lease is no longer current.");
    if(!reservation.released){for(const [control,disabled]of reservation.disabled)if(control.isConnected)control.disabled=disabled;state.takeoffLease=null;reservation.released=true;}
    status();if(!reservation.recalculated){reservation.recalculated=true;void calculate(state.schedule);}
  }
  async function editScheduleRow(id,libraryId){assertTakeoffWritable();await initialize();const row=scheduleRow(id);if(!row||row.library_item_id!==libraryId)throw new Error("The retained linked schedule row was removed or replaced. Review its association before opening another item.");return selectRow(id);}
  window.CeasefirePenetrations = { open, openSchedule, projectSnapshot, projectFingerprint, quoteSnapshot, quoteFingerprint, scheduleProblem, completeProjectSnapshot, prepareProject, prepareDefaults, applyProject, markProjectSaved, hasUnsavedChanges, pricingChanged, inputProblem, addLibraryItem, libraryQuantity, libraryDiagramChanged, applyTechnicalReference, documentationExport,
    captureTakeoffSchedule,reserveTakeoffSchedule,validateTakeoffScheduleReservation,applyTakeoffSchedule,releaseTakeoffSchedule,editScheduleRow,hasTakeoffReservation:()=>!!state.takeoffLease,hasUnfinishedChanges:()=>!!state.takeoffLease };
  Object.assign(window.CeasefirePenetrations, { hasPendingOperation: () => !!(state.takeoffLease || state.creatingLibrary || state.addingSchedule || state.updatingSchedule || state.addingLibrary || state.loading || state.downloading || scheduleReferences.picker) });
})();
