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

  const $ = id => document.getElementById(id), clone = value => JSON.parse(JSON.stringify(value));
  const state = { record: null, draft: null, definition: null, result: null, group: null, baseline: null,
    invalid: new Map(), session: 0, version: 0, busy: false, downloadKind: null, pendingFields: false, open: false, requestRevision: 0, opening: 0, timer: null,
    diagramChange: undefined, diagramRead: 0, diagramReading: null, calculation: null, expandedSettings: new Set(), tabAdvisoryAcknowledgement: null, additionalLabourAdvisory: false };
  let actions = {};
  const project = { value: undefined, records: new Map(), saved: undefined, generation: 0, prepared: null };
  let controlSequence = 0;
  const number = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = window.ClassifireCurrency;
  const numeric = value => typeof value === "number" && Number.isFinite(value);
  const shiftDecimal = (value, places) => { const [coefficient, exponent = "0"] = String(value).split(/e/i); return Number(`${coefficient}e${Number(exponent) + places}`); };
  const keyFor = (global, column) => `${global ? "global" : "row"}:${column}`;
  const fieldLabel = field => window.CeasefirePenetrationPresentation?.labels[field.column] || (field.column === "J" || field.label === "Type" ? "Category"
    : field.column === "T" || ["Item(s)", "Items/Services"].includes(field.label) ? "Description"
    : ["System", "System/Install"].includes(field.label) ? "System/Install Details"
    : field.column === "AN" && ["Multiplier", "Wrap Multiplier"].includes(field.label) ? state.group === "Plastic Pipes" ? "Collar Multiplier" : "Wrap Multiplier"
    : field.column === "X" && field.label === "Board or Batt Type" ? "Board/Batt Type"
    : field.column === "Z" && field.label === "Frame Type" ? "Framing Type" : field.label);
  const manufacturerLabel = (field, value) => field.column === "V" ? String(value).toLowerCase() === "firefly" ? "Firefly" : String(value).toLowerCase() === "trafalgar" ? "Trafalgar" : undefined : undefined;
  const values = global => global ? state.draft.globals : state.draft.rows[0].inputs;
  const fieldGroups = () => (state.definition.groups || [...new Set(state.definition.row_fields.map(field => field.group))]).filter(group => {
    const rule = state.definition.group_visibility?.[group];
    const inputs = state.draft?.rows?.[0]?.inputs, matches = condition => {
      const configured = condition.route_key && state.draft?.globals?.service_routes?.[condition.route_key];
      return (configured || condition.values || []).includes(inputs?.[condition.column]);
    };
    return !rule || (rule.any ? rule.any.some(matches) : matches(rule));
  }).sort((left, right) => Number(/^(other|additional allowances)$/i.test(left) || /^other$/i.test(state.definition.group_labels?.[left] || ""))
    - Number(/^(other|additional allowances)$/i.test(right) || /^other$/i.test(state.definition.group_labels?.[right] || "")));
  const fieldInGroup = (field, group) => !field.hidden && (field.display_groups || [field.group]).includes(group);
  const stamp = (draft = state.draft, token = state.record?.pricing_token) => JSON.stringify({ draft, pricing_token: token });
  const hasUnsavedChanges = () => state.open && !!state.record && (stamp() !== state.baseline || state.invalid.size > 0 || state.diagramChange !== undefined);
  async function request(id, action, payload) {
    const endActivity = window.CeasefireActivity?.begin();
    try {
    const response = await fetch(`/api/libraries/penetration/${encodeURIComponent(id)}/${action}`, payload ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) } : { headers: { Accept: "application/json" } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `The library item request failed (${response.status}).`);
    return data;
    } finally { endActivity?.(); }
  }
  async function projectRequest(value) {
    const endActivity = window.CeasefireActivity?.begin();
    try {
    const response = await fetch("/api/project/library-drafts/prepare", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ library_drafts: value }) });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || "Project library drafts could not be prepared."); return data;
    } finally { endActivity?.(); }
  }
  function portableCurrent() {
    if (!state.open || !state.record?.project_local) return null;
    return { ...clone(state.record.portable), draft: clone(state.draft), ...(state.diagramChange !== undefined ? { diagram: clone(state.diagramChange) } : {}) };
  }
  function projectSnapshot() {
    const value = project.value && clone(project.value), active = portableCurrent();
    if (value && active) value.records = value.records.map(record => record.id === active.id ? active : record);
    return value;
  }
  function projectFingerprint() { return JSON.stringify({ generation: project.generation, value: projectSnapshot(), active: state.open && { id: state.record?.id, session: state.session, draft: state.draft, diagram: state.diagramChange, invalid: [...state.invalid], diagramRead: state.diagramRead } }); }
  function hasProjectChanges() { return JSON.stringify(projectSnapshot()) !== project.saved || !!(state.open && (state.invalid.size || state.diagramReading || !state.record?.project_local && hasUnsavedChanges())); }
  function projectChanged() { window.CeasefireProject?.changed?.(); window.CeasefireLibraries?.projectChanged?.(); }
  async function prepareProject(value) {
    if (!value) return { library_drafts: undefined, records: [] };
    return projectRequest(value);
  }
  function readyRecords(prepared) {
    return new Map(prepared.records.map(record => [record.id, { ...clone(record), project_local: true, portable: clone(prepared.library_drafts.records.find(value => value.id === record.id)) }]));
  }
  function applyProject(prepared) {
    close(); project.generation++; project.prepared = null;
    project.value = prepared.library_drafts && clone(prepared.library_drafts); project.records = readyRecords(prepared); project.saved = JSON.stringify(project.value); projectChanged();
  }
  async function completeProjectSnapshot() {
    if (document.activeElement?.closest?.("#firestopping-library-editor")) document.activeElement.blur();
    clearTimeout(state.timer);
    if (state.diagramReading) throw new Error("Wait for the library diagram to finish loading before saving the project.");
    const calculation = state.calculation;
    if (state.busy && calculation?.session === state.session && calculation.id === state.record?.id) {
      await calculation.promise;
      if (!state.open || state.session !== calculation.session || state.record?.id !== calculation.id) throw new Error("The library editor changed while preparing the project. Save again when ready.");
      clearTimeout(state.timer);
    }
    if (state.busy) throw new Error("Finish the current library item operation before saving the project.");
    if (inputProblem()) throw new Error(inputProblem());
    const captured = projectFingerprint(); let value = projectSnapshot();
    if (state.open && !state.record.project_local && hasUnsavedChanges()) {
      const active = snapshot(true), packed = await request(active.id, "project-draft", active.payload);
      if (captured !== projectFingerprint()) throw new Error("The library draft changed while preparing the project. Save again when ready.");
      if (value && value.source_sha256 !== packed.source_sha256) throw new Error("The library drafts use different calculator sources.");
      value = { version: 1, source_sha256: packed.source_sha256, records: [...(value?.records || []).filter(record => record.id !== packed.record.id), packed.record] };
    }
    const prepared = await prepareProject(value);
    if (captured !== projectFingerprint()) throw new Error("The library draft changed while preparing the project. Save again when ready.");
    project.prepared = { ...prepared, fingerprint: captured };
    return prepared.library_drafts && clone(prepared.library_drafts);
  }
  function markProjectSaved(saved, captured) {
    if (!saved) return;
    const prepared = project.prepared, unchanged = prepared?.fingerprint === projectFingerprint() && JSON.stringify(prepared.library_drafts) === JSON.stringify(captured);
    project.saved = JSON.stringify(saved);
    if (unchanged) {
      project.value = clone(saved);
      if (prepared) project.records = readyRecords({ ...prepared, library_drafts: saved });
    } else {
      // A receipt acknowledges only its captured file. Keep edits retained while
      // the write was in flight, including an editor that has since closed.
      const current = project.value?.records || [], ids = new Set(current.map(record => record.id));
      project.value = { ...clone(saved), records: [...clone(current), ...clone(saved.records.filter(record => !ids.has(record.id)))] };
      if (prepared) for (const [id, record] of readyRecords({ ...prepared, library_drafts: saved })) if (!project.records.has(id)) project.records.set(id, record);
    }
    if (unchanged && state.open && project.records.has(state.record.id)) present(project.records.get(state.record.id));
    project.prepared = null; projectChanged();
  }
  async function calculateProjectDraft(keep = false) {
    // Automatic recalculation must not take focus from an open Document menu
    // (or a field the user is still editing). Explicit Keep still commits blur.
    if (keep) document.activeElement?.blur?.();
    clearTimeout(state.timer);
    if (!state.open || state.busy || state.diagramReading || inputProblem()) return;
    const fingerprint = projectFingerprint(), id = state.record.id, session = state.session, version = state.version, value = projectSnapshot();
    state.busy = true; status(keep ? "Keeping project library draft…" : "Calculating…");
    try {
      const prepared = await prepareProject(value);
      if (fingerprint !== projectFingerprint()) throw new Error("The project library draft changed while calculating. Your latest edits were kept.");
      const record = readyRecords(prepared).get(id);
      if (keep) {
        project.value = clone(prepared.library_drafts); project.records = readyRecords(prepared); close(); projectChanged(); window.CeasefireLibraryEditorNavigation?.returnToLibrary(id);
      } else { state.result = clone(record.result); renderOutputs(); message(); }
    } catch (error) { if (state.open && state.session === session && state.record?.id === id) message(error.message, true); }
    finally { if (state.open && state.session === session && state.record?.id === id) { state.busy = false; status(); if (state.version !== version) scheduleCalculation(); } }
  }
  function node(tag, className = "", text) { const element = document.createElement(tag); if (className) element.className = className; if (text !== undefined) element.textContent = String(text); return element; }
  function display(value, format = "number") {
    if (value === null || value === undefined || value === "") return "—";
    if (!numeric(value)) return String(value);
    return format === "currency" ? money.format(value) : format === "percent" ? `${number.format(shiftDecimal(value, 2))}%` : number.format(value);
  }
  function controlText(field, value, precise = false) {
    if (value === null || value === undefined || value === "") return "";
    if (field.type !== "number" || !numeric(value)) return String(value);
    const adjusted = field.format === "percent" ? shiftDecimal(value, 2) : value;
    return precise ? String(adjusted) : number.format(adjusted).replace(/,/g, "");
  }
  function message(text = "", error = false, args = []) {
    const element = $("library-editor-message");
    if (window.CeasefirePenetrationNavigation?.message) {
      element.hidden = true;
      if (text) {
        if (args.length && window.CeasefireI18n) window.CeasefirePenetrationNavigation.message(text, error, args);
        else window.CeasefirePenetrationNavigation.message(String(text).replace(/\{(\d+)\}/g, (match, index) => args[index] === undefined ? match : String(typeof args[index] === "function" ? args[index]() : args[index])), error);
      }
      return;
    }
    uiText(element, text, args); element.hidden = !text; element.className = `message${error ? " error" : ""}`;
    window.CeasefireNotifications?.show(element);
  }
  const diagramMime = filename => /\.png$/i.test(filename) ? "image/png" : /\.webp$/i.test(filename) ? "image/webp" : "image/jpeg";
  function renderDiagram() {
    const preview = $("library-editor-diagram-preview"), image = $("library-editor-diagram-image"), caption = $("library-editor-diagram-caption"), empty = $("library-editor-diagram-empty"), remove = $("library-editor-diagram-remove");
    const pending = state.diagramChange, saved = state.record?.diagram || {};
    let source = "";
    if (pending && typeof pending === "object") {
      source = `data:${diagramMime(pending.filename)};base64,${pending.content_base64}`;
    } else if (pending === undefined && saved.available && saved.url) {
      source = saved.url;
    } else if (pending === null && saved.available && !saved.custom) {
      source = saved.url;
    }
    preview.hidden = !source; empty.hidden = !!source;
    if (source) {
      image.src = source;
      window.LibraryDetailText.illustrationCaption(document, saved.caption_url, caption);
    } else { image.removeAttribute?.("src"); caption.replaceChildren(); }
    remove.hidden = !(pending !== undefined || saved.custom);
    uiText(remove, pending === null ? "Undo image change" : pending && typeof pending === "object" ? "Discard selected image" : "Remove saved image");
  }
  function queueDiagram(filename, content) {
    if (!state.open || typeof filename !== "string" || !/\.(?:png|jpe?g|webp)$/i.test(filename)) throw new Error("Choose a PNG, JPEG or WebP source diagram.");
    if (typeof content !== "string" || !content || content.length > 20 * 1_048_576) throw new Error("The source diagram must be no larger than 15 MB.");
    state.diagramChange = { filename, content_base64: content }; state.version++; renderDiagram(); status(); projectChanged();
  }
  function fileBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("The source diagram could not be read."));
      reader.onload = () => { const value = String(reader.result || ""), comma = value.indexOf(","); comma < 0 ? reject(new Error("The source diagram could not be read.")) : resolve(value.slice(comma + 1)); };
      reader.readAsDataURL(file);
    });
  }
  async function chooseDiagram(file) {
    if (!file) return;
    if (file.size > 15 * 1_048_576) throw new Error("The source diagram must be no larger than 15 MB.");
    const session = state.session, read = ++state.diagramRead, reading = { session, read }; let content;
    state.diagramReading = reading; status(); projectChanged();
    try { content = await fileBase64(file); }
    finally { if (state.diagramReading === reading) { state.diagramReading = null; status(); projectChanged(); } }
    if (!state.open || session !== state.session || read !== state.diagramRead) return;
    queueDiagram(file.name, content); message(state.record.project_local ? "The source diagram is ready. Save the project to retain this image." : "The source diagram is ready. Save the project to retain it here, or Save Library Item to update the shared library.");
  }
  function status(text) {
    uiText($("library-editor-status"), text || (state.busy ? "Working…" : state.invalid.size ? "Check input" : state.result?.errors?.length ? "Review calculation" : state.record?.project_local ? hasProjectChanges() ? "Unsaved project library draft" : "Saved in this project" : hasUnsavedChanges() ? "Unsaved library changes" : "Saved library item"));
    uiText($("library-editor-save"), state.record?.project_local ? "Keep in project draft" : "Save Library Item");
    uiAttr($("library-editor-save"), "title", state.record?.project_local ? "Keep this project draft; Save the project to store it in its file" : "Save Library Item");
    $("library-editor-refresh-pricing").hidden = !!state.record?.project_local;
    const blocked = !state.record || state.busy || !!state.diagramReading || state.invalid.size > 0;
    for (const id of ["library-editor-recalculate", "library-editor-refresh-pricing"]) $(id).disabled = blocked;
    const incomplete = blocked || !!inputProblem();
    $("library-editor-save").disabled = incomplete;
    $("library-editor-cancel").disabled = state.busy || !!state.diagramReading;
    $("library-editor-diagram-file").disabled = state.busy;
    $("library-editor-diagram-remove").disabled = state.busy || !!state.diagramReading;
    $("library-editor-settings").disabled = !state.record || state.busy;
    for (const [id, kind] of [["library-editor-item-excel", "xlsx"], ["library-editor-item-pdf", "pdf"]]) {
      $(id).disabled = incomplete;
      $(id).setAttribute("aria-busy", String(state.busy && state.downloadKind === kind));
    }
  }
  function changed() {
    state.version++; state.result = null; renderOutputs(); status(); actions.changed?.(); projectChanged();
    for (const parent of [$("library-editor-item-quantity"), $("library-editor-fields")]) for (const control of parent.querySelectorAll("[data-library-editor-field]")) { control.refreshAutomatic?.(); control.refreshDimension?.(); control.refreshMaterialQuantity?.(); }
  }
  function displayedInput(field, global) {
    const raw = values(global)[field.column] ?? null;
    return field.automatic_default && (raw === null || raw === "") ? state.result?.rows?.[0]?.input_defaults?.[field.column] ?? null : raw;
  }
  function dimensionText(first, second) {
    const a = values(false)[first], b = values(false)[second];
    if ([a, b].every(value => value === null || value === undefined || value === "")) return "";
    return `${a ?? ""} x ${b ?? ""}`;
  }
  function parseDimensions(text) {
    if (!text.trim()) return { values: [null, null] };
    const match = text.match(/^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*[x×]\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*$/i);
    if (!match) return { error: "Enter two finite dimensions separated by x, for example 300 x 50." };
    const parsed = [Number(match[1]), Number(match[2])];
    if (parsed.some(value => !Number.isFinite(value) || Math.abs(value) > 1e12)) return { error: "Each dimension must be between -1,000,000,000,000 and 1,000,000,000,000." };
    return { values: parsed };
  }
  function makeDimensionControl(field, paired) {
    const session = state.session, key = keyFor(false, `${field.column}:${paired.column}`), wrapper = node("label", "field");
    const label = `${fieldLabel(field)}${field.units ? ` (${field.units})` : ""}`, control = node("input"), problem = node("small", "penetration-field-error");
    control.type = "text"; control.inputMode = "decimal"; control.autocomplete = "off"; control.maxLength = 100;
    control.placeholder = field.placeholder || "e.g. 300 x 50";
    control.dataset.libraryEditorField = field.column; control.dataset.libraryEditorPaired = paired.column;
    control.dataset.libraryEditorGlobal = "false"; uiAttr(control, "aria-label", "Library item: {0}", [() => (window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field)) + (field.units ? ` (${field.units})` : "")]);
    const showProblem = text => { control.setAttribute("aria-invalid", String(!!text)); uiText(problem, text || ""); problem.hidden = !text; };
    control.refreshDimension = () => {
      const pending = state.invalid.get(key); showProblem(pending?.error);
      if (control !== document.activeElement) control.value = pending ? pending.value : dimensionText(field.column, paired.column);
    };
    control.addEventListener("input", () => {
      if (session !== state.session || !state.open) return;
      const parsed = parseDimensions(control.value);
      if (parsed.error) state.invalid.set(key, { value: control.value, error: parsed.error });
      else {
        state.invalid.delete(key);
        const target = values(false); [target[field.column], target[paired.column]] = parsed.values;
      }
      showProblem(parsed.error); changed();
    });
    control.addEventListener("blur", () => { if (session === state.session) control.refreshDimension(); });
    wrapper.append(uiNode("span", "", "{0}{1}", [() => window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field), field.units ? ` (${field.units})` : field.format === "percent" ? " (%)" : ""]), control, problem); control.refreshDimension(); return wrapper;
  }
  function makeControl(field, global) {
    const session = state.session, key = keyFor(global, field.column), raw = values(global)[field.column] ?? null;
    const manufacturer = !global && manufacturerLabel(field, raw);
    const presentation = window.CeasefirePenetrationPresentation, rowManufacturer = !global && values(false).V;
    // Match known casing variants without changing the stored manufacturer's value.
    const choices = (field.options || []).filter(value => !rowManufacturer || presentation.matchesManufacturer(field, value, rowManufacturer, state.definition));
    const options = [...new Set(choices.map(value => manufacturer && manufacturerLabel(field, value) === manufacturer ? raw : value))];
    const long = field.type === "text" && ["T", "U"].includes(field.column);
    const wrapper = node(field.automatic_default ? "div" : "label", `field${long ? " library-editor-long-text" : ""}`), label = fieldLabel(field) + (field.units ? ` (${field.units})` : field.format === "percent" ? " (%)" : "");
    const control = node(field.type === "select" ? "select" : long ? "textarea" : "input"), problem = node("small", "penetration-field-error");
    if (field.help || field.column === "M") { const help = field.column === "M" ? "Substrate Orientation" : field.help; uiAttr(wrapper, "title", help); uiAttr(control, "title", help); }
    control.dataset.libraryEditorField = field.column; control.dataset.libraryEditorGlobal = String(global); uiAttr(control, "aria-label", "{0}: {1}", [() => window.CeasefireI18n?.translate(global ? "Item allowance" : "Library item") || (global ? "Item allowance" : "Library item"), () => (window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field)) + (field.units ? ` (${field.units})` : field.format === "percent" ? " (%)" : "")]);
    if (field.type === "select") {
      const empty = uiNode("option", "", "Choose…"); empty.value = ""; control.append(empty);
      if (field.library_option_groups && window.CeasefireLibraries?.appendFilterOptions) window.CeasefireLibraries.appendFilterOptions(control,
        field.library_option_groups.map(option => manufacturer && manufacturerLabel(field, option.value) === manufacturer ? { ...option, value: raw } : option), field.library_filter_key);
      else for (const value of options) { const option = node("option", "", manufacturerLabel(field, value) || window.CeasefirePenetrationPresentation?.optionLabel(field, value) || value); option.value = String(value); control.append(option); }
      if (raw !== null && raw !== "" && !options.some(value => String(value) === String(raw))) {
        const outsideBrand = rowManufacturer && !presentation.matchesManufacturer(field, raw, rowManufacturer, state.definition);
        const label = outsideBrand ? `${presentation.optionLabel(field, raw)} (outside selected manufacturer)` : manufacturer || `Saved value: ${raw} (choose a listed value)`;
        const saved = node("option", "", label); saved.value = String(raw); saved.disabled = true; saved.hidden = !!outsideBrand; control.append(saved);
      }
    } else {
      if (long) { control.rows = 3; control.maxLength = 2000; }
      else if (field.type === "number") {
        control.type = "number"; control.step = String(field.step ?? "any");
        control.inputMode = "decimal"; control.autocomplete = "off";
      } else { control.type = "text"; control.maxLength = 2000; }
    }
    const pending = state.invalid.get(key); control.value = pending ? pending.value : controlText(field, displayedInput(field, global));
    if (long) window.CeasefirePenetrationPresentation?.growTextarea(control);
    if (field.enabled_when) control.disabled = field.enabled_when.nonblank && [null, undefined, ""].includes(state.draft.rows[0].inputs[field.enabled_when.column]);
    const showProblem = text => { control.setAttribute("aria-invalid", String(!!text)); uiText(problem, text || ""); problem.hidden = !text; };
    if (!global && field.column === "AF") {
      problem.id = `library-editor-material-quantity-${++controlSequence}`;
      control.setAttribute("aria-describedby", problem.id);
      control.refreshMaterialQuantity = () => {
        const inputs = values(false);
        control.required = !!inputs.AE;
        control.setAttribute("aria-required", String(control.required));
        showProblem(state.invalid.get(key)?.error || presentation.materialQuantityProblem(inputs));
      };
      control.refreshMaterialQuantity();
    } else showProblem(pending?.error);
    control.addEventListener("focus", () => { if (session === state.session && field.type === "number" && !state.invalid.has(key)) { control.value = controlText(field, displayedInput(field, global), true); control.select?.(); } });
    control.addEventListener(field.type === "select" ? "change" : "input", () => {
      if (session !== state.session || !state.open) return;
      let value = control.value, error = "";
      if (field.type === "number") {
        const text = value.trim();
        if (!text) value = null;
        else if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !Number.isFinite(Number(text))) error = "Enter a finite number or leave this field blank.";
        else { value = field.format === "percent" ? shiftDecimal(text, -2) : Number(text); if (!Number.isFinite(value) || Math.abs(value) > 1e12) error = "Enter a value between -1,000,000,000,000 and 1,000,000,000,000."; else if (numeric(field.min) && value < field.min) error = `Enter a value of at least ${field.min}.`; }
      } else if (field.type === "select") {
        value = value === "" ? null : options.find(option => String(option) === value);
        if (value === undefined) error = "Choose a listed value.";
      }
      if (error) state.invalid.set(key, { value: control.value, error }); else {
        state.invalid.delete(key);
        const target = values(global), previous = target[field.column];
        target[field.column] = value;
        if (!global && field.column === "V" && value !== previous) {
          for (const column of presentation.clearIncompatibleProducts(target, state.definition)) state.invalid.delete(keyFor(false, column));
        }
      }
      if (!error && !global && field.column === "P") {
        const orientation = window.CeasefirePenetrationPresentation?.orientation(value);
        if (orientation) values(false).M = orientation;
      }
      showProblem(error); changed();
      if (!error && !global && ["AH", "W"].includes(field.column)) warnAdditionalLabour();
      if (!error && ["J", "K", "Y", "P"].includes(field.column)) renderFields();
    });
    control.addEventListener("blur", () => {
      if (session !== state.session) return;
      if (!state.invalid.has(key)) control.value = controlText(field, displayedInput(field, global));
      if (state.pendingFields) { state.pendingFields = false; renderFields(); }
    });
    wrapper.append(uiNode("span", "", "{0}{1}", [() => window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field), field.units ? ` (${field.units})` : field.format === "percent" ? " (%)" : ""]), control, problem);
    if (field.automatic_default) {
      const tools = node("div", "penetration-automatic-tools"), hint = node("small", "helper"), reset = uiNode("button", "button secondary", "Use automatic");
      hint.id = `library-editor-default-${++controlSequence}`; control.setAttribute("aria-describedby", hint.id);
      reset.type = "button"; uiAttr(reset, "aria-label", "Use automatic {0}", [() => window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field)]);
      control.refreshAutomatic = () => {
        const value = values(global)[field.column], automatic = value === null || value === undefined || value === "";
        const defaults = state.result?.rows?.[0]?.input_defaults;
        if (!automatic) uiText(hint, "Manual allowance.");
        else if (!defaults) uiText(hint, "Automatic value updates after calculation.");
        else if (numeric(defaults[field.column])) uiText(hint, "Automatic: {0}{1}.", [controlText(field, defaults[field.column]), field.units ? ` ${field.units}` : ""]);
        else uiText(hint, "No automatic value for this item. Enter hours if required.");
        reset.disabled = automatic && !state.invalid.has(key);
        if (control !== document.activeElement && !state.invalid.has(key)) control.value = controlText(field, displayedInput(field, global));
      };
      reset.addEventListener("click", () => {
        if (session !== state.session || !state.open) return;
        values(global)[field.column] = null; state.invalid.delete(key); showProblem(""); changed(); control.value = "";
      });
      control.refreshAutomatic(); tools.append(hint, reset); wrapper.append(tools);
    }
    return wrapper;
  }
  const entered = value => value !== null && value !== undefined && value !== "";
  function warnAdditionalLabour() {
    const inputs = state.draft?.rows?.[0]?.inputs || {};
    if (!entered(inputs.AH) || entered(inputs.W)) { state.additionalLabourAdvisory = false; return; }
    if (state.additionalLabourAdvisory) return;
    state.additionalLabourAdvisory = true;
    if (window.CeasefirePenetrationNavigation?.notify) void window.CeasefirePenetrationNavigation.notify("Selection required", "Please select Teams/Crews under Products and Labour", "OK");
    else message("Please select Teams/Crews under Products and Labour", true);
  }
  function tabExitWarning(targetGroup) {
    if (!state.group || targetGroup === state.group) return null;
    const inputs = state.draft?.rows?.[0]?.inputs || {};
    if (state.group === "Bulkhead" && ["BB", "BC", "BD", "BE"].some(column => entered(inputs[column]))) {
      const missing = [["W", "Teams/Crews"], ["X", "Board/Batt Type"], ["Z", "Framing Type"]]
        .filter(([column]) => !entered(inputs[column])).map(([, label]) => `[${label}]`);
      if (missing.length) return { message: `Please select ${missing.join("; ")} under Products and Labour.`, key: JSON.stringify(["bulkhead", ...missing]) };
    }
    if (state.group === "Plastic Pipes" && entered(inputs.Y) && (!entered(inputs.AL) || !entered(inputs.AN))) {
      return { message: "Please enter collar Diameter and Multiplier", key: JSON.stringify(["collar", inputs.AL ?? null, inputs.AN ?? null]) };
    }
    if (state.group === "Additional Allowances" && entered(inputs.AH) && !entered(inputs.W) && !state.additionalLabourAdvisory) {
      return { message: "Please select Teams/Crews under Products and Labour", key: JSON.stringify(["additional-labour", inputs.AH]) };
    }
    const materialSelected = ["X", "Y", "Z", "AA", "AB", "AE"].some(column => entered(inputs[column]));
    if (targetGroup !== "Products and labour" && materialSelected && !entered(inputs.W)) {
      return { message: "Please select Teams/Crews", key: JSON.stringify(["materials", ...["X", "Y", "Z", "AA", "AB", "AE"].map(column => inputs[column] ?? null)]) };
    }
    return null;
  }
  async function selectGroup(group) {
    // The missing products/crew notice must never prevent reaching its fields.
    if (group === "Products and labour") {
      state.tabAdvisoryAcknowledgement = null; state.group = group; renderFields();
      const inputs = state.draft.rows[0].inputs, first = ["W", "X", "Z"].find(column => !entered(inputs[column]));
      if (first) document.querySelectorAll('[data-library-editor-field="' + first + '"]')[0]?.focus();
      return;
    }
    const warning = tabExitWarning(group);
    state.group = group; renderFields();
    if (warning && state.tabAdvisoryAcknowledgement !== warning.key) {
      state.tabAdvisoryAcknowledgement = warning.key;
      if (window.CeasefirePenetrationNavigation?.notify) void window.CeasefirePenetrationNavigation.notify("Selection required", warning.message, "OK");
      else message(warning.message, true);
    } else if (!warning) state.tabAdvisoryAcknowledgement = null;
  }
  function settingCategory(field) {
    return field.column === "register_allowance_hours" ? "Labour allowances" : field.column.startsWith("pipe_labour_") ? "Pipe labour" : "Material waste";
  }
  function settingContext(field) {
    if (field.column === "register_allowance_hours") return "Every Firestopping item";
    const maximum = field.label.match(/up to\s+([\d.]+\s*mm)/i)?.[1];
    if (maximum) return `Collars for pipes up to ${maximum}`;
    return String(field.help || "").replace(/^Applies to\s+/i, "").replace(/\.$/, "") || "Firestopping library item";
  }
  const structuredSettingKey = name => `structured:${name}`;
  function clearStructuredProblems(prefix) {
    for (const key of [...state.invalid.keys()]) if (key.startsWith(`structured:${prefix}`)) state.invalid.delete(key);
  }
  function structuredProblem(name, value, error, control, problem) {
    const key = structuredSettingKey(name);
    if (error) state.invalid.set(key, { value, error }); else state.invalid.delete(key);
    control.setAttribute("aria-invalid", String(!!error)); uiText(problem, error || ""); problem.hidden = !error;
    if (error) changed();
  }
  function updateStructuredSetting(key, value) {
    state.draft.globals[key] = clone(value); changed();
  }
  function renderServiceRoutes() {
    const section = window.CeasefirePenetrationPresentation.settingsSection("SERVICE-TAB ROUTING", state.expandedSettings);
    const scroll = node("div", "table-scroll"), table = node("table", "penetration-settings-table penetration-route-table"), head = node("thead"), header = node("tr");
    for (const label of ["Service Tab", "Service Types"]) { const cell = uiNode("th", "", label); cell.scope = "col"; header.append(cell); }
    head.append(header); table.append(head); const body = node("tbody"), routes = state.draft.globals.service_routes || {};
    for (const route of state.definition.settings?.service_routes || []) {
      const row = node("tr"), label = uiNode("th", "", "{0}", [() => (window.CeasefireI18n?.translate(route.label) || route.label).toUpperCase()]); label.scope = "row";
      const value = node("td"), editor = node("textarea"), problem = node("small", "penetration-field-error");
      editor.rows = 2; editor.maxLength = 10000; editor.value = (routes[route.key] || []).join("; ");
      editor.dataset.libraryEditorServiceRoute = route.key; uiAttr(editor, "aria-label", "{0} service types", [() => window.CeasefireI18n?.translate(route.label) || route.label]);
      const name = `service_routes.${route.key}`, pending = state.invalid.get(structuredSettingKey(name));
      if (pending) editor.value = pending.value;
      editor.addEventListener("input", () => {
        const services = editor.value.split(";").map(item => item.trim()).filter(Boolean), seen = new Set();
        const unique = services.filter(item => { const key = item.toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; });
        const error = unique.length > 1000 ? "Enter at most 1,000 service types." : unique.some(item => item.length > 200) ? "Each service type must contain at most 200 characters." : "";
        structuredProblem(name, editor.value, error, editor, problem);
        if (!error) { const next = clone(state.draft.globals.service_routes); next[route.key] = unique; updateStructuredSetting("service_routes", next); }
      });
      editor.addEventListener("blur", () => { if (!state.invalid.has(structuredSettingKey(name))) renderInputTabs(); });
      editor.setAttribute("aria-invalid", String(!!pending)); uiText(problem, pending?.error || ""); problem.hidden = !pending;
      value.append(editor, problem); row.append(label, value); body.append(row);
    }
    table.append(body); scroll.append(table); section.append(scroll); return section;
  }
  function bandNumber(text, minimum, label, exclusive = false) {
    const value = String(text).trim();
    if (!value || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) || !Number.isFinite(Number(value))) return { error: `Enter a finite ${label}.` };
    const parsed = Number(value);
    if ((exclusive ? parsed <= minimum : parsed < minimum) || parsed > 1e12) return { error: exclusive ? `Enter a ${label} above ${minimum}.` : `Enter a ${label} between ${minimum} and 1,000,000,000,000.` };
    return { value: parsed };
  }
  function renderLabourBands() {
    const section = window.CeasefirePenetrationPresentation.settingsSection("PRECALCULATED TASK-HOUR BANDS", state.expandedSettings);
    for (const definition of state.definition.settings?.labour_bands || []) {
      const rows = state.draft.globals.labour_bands?.[definition.key] || [], details = node("details", "penetration-band-settings");
      window.CeasefirePenetrationPresentation.rememberDisclosure(details, definition.key, state.expandedSettings);
      const summary = node("summary"); summary.append(uiNode("strong", "", definition.label), uiNode("span", "status-label", "{0} bands", [rows.length])); details.append(summary);
      details.append(uiNode("p", "helper", "{0}. {1}", [() => window.CeasefireI18n?.translate(definition.basis) || definition.basis, () => { const source = definition.overflow === "manual" ? "Values above the final band require manual Pipe Labour hours." : "Values above the final band use its hours."; return window.CeasefireI18n?.translate(source) || source; }]));
      const scroll = node("div", "table-scroll"), table = node("table", "penetration-settings-table penetration-band-table"), head = node("thead"), header = node("tr");
      for (const label of ["Up to ({0})", "Hours", "Action"]) { const cell = uiNode("th", "", label, label === "Up to ({0})" ? [definition.units] : []); cell.scope = "col"; header.append(cell); }
      head.append(header); table.append(head); const body = node("tbody");
      rows.forEach((band, index) => {
        const row = node("tr");
        for (const property of ["maximum", "hours"]) {
          const cell = node("td"), control = node("input"), problem = node("small", "penetration-field-error"), name = `labour_bands.${definition.key}.${index}.${property}`;
          const pending = state.invalid.get(structuredSettingKey(name));
          control.type = "number"; control.step = "any"; control.inputMode = "decimal"; control.value = pending?.value ?? String(band[property]); control.dataset.libraryEditorBand = name;
          uiAttr(control, "aria-label", "{0} band {1} {2}", [() => window.CeasefireI18n?.translate(definition.label) || definition.label, index + 1, () => property === "maximum" ? window.CeasefireI18n?.translate("maximum {0}", [definition.units]) || `maximum ${definition.units}` : window.CeasefireI18n?.translate("hours") || "hours"]);
          control.addEventListener("input", () => {
            const parsed = bandNumber(control.value, 0, property === "maximum" ? "band maximum" : "hours", property === "maximum");
            let error = parsed.error || "";
            if (!error && property === "maximum") {
              const currentRows = state.draft.globals.labour_bands[definition.key], previous = currentRows[index - 1]?.maximum, next = currentRows[index + 1]?.maximum;
              if (previous !== undefined && parsed.value <= previous) error = `Enter a maximum above ${previous}.`;
              else if (next !== undefined && parsed.value >= next) error = `Enter a maximum below ${next}.`;
            }
            structuredProblem(name, control.value, error, control, problem);
            if (!error) { const bands = clone(state.draft.globals.labour_bands); bands[definition.key][index][property] = parsed.value; updateStructuredSetting("labour_bands", bands); }
          });
          control.addEventListener("blur", () => { if (!state.invalid.has(structuredSettingKey(name))) control.value = String(state.draft.globals.labour_bands[definition.key][index][property]); });
          control.setAttribute("aria-invalid", String(!!pending)); uiText(problem, pending?.error || ""); problem.hidden = !pending;
          cell.append(control, problem); row.append(cell);
        }
        const action = node("td"), remove = node("button", "button secondary icon-only penetration-band-remove trash-button"); remove.type = "button"; remove.disabled = rows.length === 1;
        uiAttr(remove, "title", "Remove {0} band {1}", [() => window.CeasefireI18n?.translate(definition.label) || definition.label, index + 1]);
        uiAttr(remove, "aria-label", "Remove {0} band {1}", [() => window.CeasefireI18n?.translate(definition.label) || definition.label, index + 1]);
        remove.innerHTML = window.CeasefirePenetrationPresentation.trashIcon;
        remove.addEventListener("click", () => {
          const bands = clone(state.draft.globals.labour_bands); if (bands[definition.key].length === 1) return;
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
        const bands = clone(state.draft.globals.labour_bands), current = bands[definition.key], last = current.at(-1), previous = current.at(-2);
        const increment = previous ? last.maximum - previous.maximum : Math.max(last.maximum * .1, 1);
        if (!(increment > 0) || last.maximum + increment > 1e12) return;
        current.push({ maximum: last.maximum + increment, hours: last.hours }); clearStructuredProblems(`labour_bands.${definition.key}.`); state.expandedSettings.add(definition.key); updateStructuredSetting("labour_bands", bands); renderFields();
      });
      details.append(add); section.append(details);
    }
    return section;
  }
  function renderSettings(fields) {
    const root = node("div", "penetration-settings"), intro = uiNode("p", "message info", "These settings are saved with this Firestopping Library item. Calculations retain the source workbook formulas unless you change a band table.");
    const scroll = node("div", "table-scroll"), table = node("table", "penetration-settings-table"), head = node("thead"), header = node("tr");
    for (const label of ["Setting", "Applies to", "Value"]) { const cell = uiNode("th", "", label); cell.scope = "col"; header.append(cell); }
    head.append(header); table.append(head);
    for (const category of ["Labour allowances", "Pipe labour", "Material waste"]) {
      const matching = fields.filter(field => settingCategory(field) === category); if (!matching.length) continue;
      const body = node("tbody"), groupRow = node("tr", "settings-group-heading"), groupCell = uiNode("th", "", category); groupCell.scope = "rowgroup"; groupCell.colSpan = 3; groupRow.append(groupCell); body.append(groupRow);
      for (const field of matching) {
        const row = node("tr"), label = uiNode("th", "", "{0}{1}", [() => window.CeasefireI18n?.translate(fieldLabel(field)) || fieldLabel(field), field.units ? ` (${field.units})` : field.format === "percent" ? " (%)" : ""]); label.scope = "row";
        const context = uiNode("td", "", settingContext(field)), value = node("td", "penetration-settings-control"); value.append(makeControl(field, true)); row.append(label, context, value); body.append(row);
      }
      table.append(body);
    }
    const allowances = window.CeasefirePenetrationPresentation.settingsSection("Waste & Allowances", state.expandedSettings);
    scroll.append(table);
    allowances.append(scroll);
    root.append(intro, allowances, renderServiceRoutes(), renderLabourBands()); return root;
  }
  function renderInputTabs() {
    const groups = fieldGroups(); if (!groups.includes(state.group)) state.group = groups[0];
    $("library-editor-groups").replaceChildren(...groups.filter(group => group !== "SETTINGS").map(group => {
      const button = uiNode("button", "penetration-group", state.definition.group_labels?.[group] || group); button.type = "button"; button.dataset.libraryEditorGroup = group; button.setAttribute("role", "tab"); button.setAttribute("aria-selected", String(group === state.group));
      button.addEventListener("click", () => selectGroup(group)); return button;
    }));
    $("library-editor-settings").setAttribute("aria-pressed", String(state.group === "SETTINGS"));
  }
  function renderFields() {
    renderInputTabs();
    const quantityField = state.definition.row_fields.find(field => field.column === "O"), quantity = $("library-editor-item-quantity");
    quantity.hidden = !quantityField;
    quantity.replaceChildren(...(quantityField ? [makeControl(quantityField, false)] : []));
    if (quantityField) quantity.children[0].className += " penetration-header-quantity";
    const fields = node("div", "library-editor-fields"), settings = state.group === "SETTINGS";
    const visible = settings ? state.definition.global_fields || [] : state.definition.row_fields.filter(field => field.column !== "O" && fieldInGroup(field, state.group));
    if (settings) $("library-editor-fields").replaceChildren(renderSettings(visible));
    else {
      fields.append(...visible.map(field => {
        const paired = field.paired_column && state.definition.row_fields.find(candidate => candidate.column === field.paired_column);
        return paired ? makeDimensionControl(field, paired) : makeControl(field, false);
      })); $("library-editor-fields").replaceChildren(fields);
    }
  }
  window.addEventListener("classifire:currency-changed", () => { if (state.open && state.record) renderOutputs(); });
  function renderOutputs() {
    const price = state.result ? state.result.rows?.[0]?.outputs?.H : (!hasUnsavedChanges() ? state.record.price?.amount : null);
    $("library-editor-price").textContent = display(price, "currency");
    if (state.record.pricing_label) $("library-editor-pricing-basis").textContent = state.record.pricing_label;
    else uiText($("library-editor-pricing-basis"), "Workbook prices");
    const labels = { materials: "Materials", labour: "Labour", grand_total: "Grand total", total_days: "Total days", labour_hours: "Task Hours" };
    $("library-editor-summary").replaceChildren(...Object.entries(labels).map(([key, label]) => { const line = node("div", key === "grand_total" ? "subtotal" : ""); line.append(uiNode("dt", "", label), node("dd", "", display(state.result?.summary?.[key], ["total_days", "labour_hours"].includes(key) ? "number" : "currency"))); return line; }));
    const errors = state.result?.errors || [];
    if (errors.length) uiText($("library-editor-summary-notes"), "{0}", [() => errors.map(error => { const label = state.definition.row_fields.find(field => field.column === error.cell)?.label || error.cell; return `${window.CeasefireI18n?.translate(label) || label}: ${window.CeasefireI18n?.translate(error.message) || error.message}`; }).join("\n")]);
    else uiText($("library-editor-summary-notes"), "Calculated from this library item's inputs and selected pricing basis.");
    const row = state.result?.rows?.[0], breakdown = $("library-editor-breakdown");
    breakdown.replaceChildren(window.CeasefirePenetrationBreakdown.render(state.definition, row));
  }
  function present(record, handlers = {}) {
    if (!record?.draft || !record.definition || record.draft.rows?.length !== 1) throw new Error("The library item does not contain one editable source row.");
    state.session++; Object.assign(state, { record: clone(record), draft: clone(record.draft), definition: clone(record.definition), result: clone(record.result || null),
      group: record.definition.groups?.[0], baseline: stamp(record.draft, record.pricing_token), invalid: new Map(), version: 0, busy: false, downloadKind: null, pendingFields: false, open: true, diagramChange: undefined, diagramReading: null, calculation: null, expandedSettings: new Set(), tabAdvisoryAcknowledgement: null, additionalLabourAdvisory: false });
    clearTimeout(state.timer); state.requestRevision++;
    actions = { changed: scheduleCalculation, calculate, refreshPricing, save, cancel, ...handlers };
    $("library-editor-identity").textContent = record.title || record.library_id || record.id;
    const scope = $("firestopping-library-editor").querySelectorAll(".library-editor-scope")[0];
    if (scope) uiText(scope, record.project_local ? "These library edits stay within the current project. Use Save to store them in its file." : "Save keeps these edits within the current project. Save Library Item updates the shared library.");
    uiText($("library-editor-pricing-heading"), record.project_local ? "Project library price" : "Library price");
    $("firestopping-project-workspace").hidden = true; $("firestopping-library-editor").hidden = false;
    renderFields(); renderOutputs(); renderDiagram(); status(); message();
  }
  function close() {
    state.session++; state.requestRevision++; state.opening++; clearTimeout(state.timer);
    Object.assign(state, { open: false, record: null, draft: null, result: null, baseline: null, busy: false, downloadKind: null, invalid: new Map(), diagramChange: undefined, diagramReading: null, calculation: null, expandedSettings: new Set(), tabAdvisoryAcknowledgement: null, additionalLabourAdvisory: false });
    $("firestopping-library-editor").hidden = true; $("firestopping-project-workspace").hidden = false;
    projectChanged();
  }
  function inputProblem() { return state.invalid.size ? "Correct the library item input marked invalid before continuing." : window.CeasefirePenetrationPresentation.materialQuantityProblem(state.draft?.rows[0]?.inputs || {}); }
  function snapshot(includeDiagram = false) {
    const payload = { draft: clone(state.draft), revision: state.record.revision, pricing_token: state.record.pricing_token };
    if (includeDiagram && state.diagramChange !== undefined) payload.diagram = clone(state.diagramChange);
    return { id: state.record.id, session: state.session, version: state.version, payload };
  }
  function current(captured) { return state.open && state.session === captured.session && state.record.id === captured.id; }
  function refreshFields() {
    if (document.activeElement?.dataset?.libraryEditorField) {
      state.pendingFields = true;
      for (const parent of [$("library-editor-item-quantity"), $("library-editor-fields")]) for (const control of parent.querySelectorAll("[data-library-editor-field]")) control.refreshAutomatic?.();
      return;
    }
    renderFields();
  }
  function adopt(record, keepDraft = false) {
    state.record = clone(record); state.definition = clone(record.definition);
    if (!keepDraft) state.draft = clone(record.draft);
    state.result = keepDraft ? null : clone(record.result || null);
    $("library-editor-identity").textContent = record.title || record.library_id || record.id;
    refreshFields(); renderOutputs(); renderDiagram(); status();
  }
  async function open(id) {
    if (state.open) {
      if (state.record.id !== id) message("Finish editing {0} or cancel it before opening another library item.", true, [state.record.library_id || state.record.title]);
      window.CeasefireLibraryEditorNavigation?.show(); return;
    }
    if (project.records.has(id)) { present(project.records.get(id)); window.CeasefireLibraryEditorNavigation?.show(); return; }
    const opening = ++state.opening, record = await request(id, "edit");
    if (opening !== state.opening) return;
    present(record); window.CeasefireLibraryEditorNavigation?.show();
  }
  function scheduleCalculation() {
    clearTimeout(state.timer);
    if (!state.busy && !state.invalid.size) state.timer = setTimeout(calculate, 350);
  }
  async function calculate() {
    clearTimeout(state.timer);
    if (!state.open || state.busy || state.invalid.size || state.diagramReading) return;
    const operation = { session: state.session, id: state.record.id, promise: null };
    state.calculation = operation;
    operation.promise = calculateItem();
    try { await operation.promise; }
    finally { if (state.calculation === operation) state.calculation = null; }
  }
  async function calculateItem() {
    if (state.record?.project_local) return calculateProjectDraft();
    clearTimeout(state.timer);
    if (!state.open || state.busy || state.invalid.size) return;
    const captured = snapshot(), revision = ++state.requestRevision;
    state.busy = true; status("Calculating…");
    try {
      const record = await request(captured.id, "calculate", captured.payload);
      if (!current(captured) || revision !== state.requestRevision || state.version !== captured.version || state.invalid.size) return;
      adopt(record); message();
    } catch (error) { if (current(captured) && revision === state.requestRevision) message(error.message, true); }
    finally {
      if (current(captured) && revision === state.requestRevision) { state.busy = false; status(); if (state.version !== captured.version) scheduleCalculation(); }
    }
  }
  async function refreshPricing() {
    if (state.record?.project_local) return;
    document.activeElement?.blur?.(); clearTimeout(state.timer);
    if (!state.open || state.busy || state.invalid.size) return;
    const captured = snapshot(), revision = ++state.requestRevision;
    let reschedule = false; state.busy = true; status("Refreshing pricing…");
    try {
      const record = await request(captured.id, "refresh-pricing", captured.payload);
      if (!current(captured) || revision !== state.requestRevision) return;
      const later = state.version !== captured.version || state.invalid.size > 0;
      adopt(record, later); state.version++; reschedule = later;
      message("Current saved Pricing Library rates are ready to review. Save Library Item to retain them.");
    } catch (error) { if (current(captured) && revision === state.requestRevision) message(error.message, true); }
    finally { if (current(captured) && revision === state.requestRevision) { state.busy = false; status(); if (reschedule) scheduleCalculation(); } }
  }
  async function save() {
    if (state.record?.project_local) return calculateProjectDraft(true);
    document.activeElement?.blur?.(); clearTimeout(state.timer);
    if (!state.open || state.busy || state.diagramReading || inputProblem()) return;
    const captured = snapshot(true), revision = ++state.requestRevision;
    let reschedule = false; state.busy = true; status("Saving library item…");
    try {
      const record = await request(captured.id, "save", captured.payload);
      if (!current(captured) || revision !== state.requestRevision) return;
      const later = state.version !== captured.version || state.invalid.size > 0;
      if (Object.hasOwn(captured.payload, "diagram") && JSON.stringify(state.diagramChange) === JSON.stringify(captured.payload.diagram)) state.diagramChange = undefined;
      adopt(record, later); state.baseline = stamp(record.draft, record.pricing_token);
      window.CeasefireLibraries?.invalidate?.();
      if (Object.hasOwn(captured.payload, "diagram")) window.CeasefirePenetrations?.libraryDiagramChanged?.(captured.id);
      if (later) { reschedule = true; message("The captured library item was saved. Your later edits are still here and have not been saved."); }
      else { close(); window.CeasefireLibraryEditorNavigation?.returnToLibrary(captured.id); }
    } catch (error) { if (current(captured) && revision === state.requestRevision) message("Library item was not saved. {0}", true, [() => window.CeasefireI18n?.translate(error.message) || error.message]); }
    finally { if (current(captured) && revision === state.requestRevision) { state.busy = false; status(); if (reschedule) scheduleCalculation(); } }
  }
  async function downloadItem(kind, button, strict = false) {
    document.activeElement?.blur?.();
    if (!state.open || !state.record || state.busy || state.diagramReading || state.invalid.size) { if (strict) throw new Error("Choose a Firestopping Library item and finish its current edits or operation before downloading."); return; }
    const issue = inputProblem();
    if (issue) { if (strict) throw new Error(issue); message(issue, true); return; }
    if (!state.record.configuration || !state.draft?.rows || state.draft.rows.length !== 1) {
      const error = new Error("This library item has no captured pricing configuration to export."); message(error.message, true); if (strict) throw error; return;
    }
    clearTimeout(state.timer);
    const captured = snapshot(true), item = clone(state.draft.rows[0]);
    // Shared items resolve their retained source image by this record's identity.
    // Project copies carry their own image bytes and never read a shared image.
    if (!state.record.project_local) item.library_item_id = captured.id;
    const payload = { item, globals: clone(state.draft.globals), configuration: clone(state.record.configuration) };
    if (state.diagramChange !== undefined) payload.diagram = clone(state.diagramChange);
    else if (state.record.project_local) payload.diagram = clone(state.record.portable?.diagram ?? null);
    else if (!state.record.diagram?.available) payload.diagram = null;
    const capturedStamp = stamp(), capturedDiagram = JSON.stringify(state.diagramChange);
    state.busy = true; state.downloadKind = kind; status(`Preparing Item Details ${kind.toUpperCase()}…`);
    try {
      const saved = await window.CeasefireDownloads.save(`/api/penetration/item.${kind}`, payload, { button: button || document.activeElement });
      if (!current(captured)) return saved;
      const later = state.version !== captured.version || JSON.stringify(state.record.configuration) !== JSON.stringify(payload.configuration)
        || state.invalid.size > 0 || stamp() !== capturedStamp || JSON.stringify(state.diagramChange) !== capturedDiagram;
      const note = later ? " Your later edits are still here and are not included." : "";
      if (saved.preview) message("Item Details {0} opened for viewing. Use the viewer's Save button to keep a copy.{1}", false, [kind.toUpperCase(), note]);
      else {
        window.CeasefireNotifications?.rememberDownload?.(saved);
        message("{0}", false, [saved.filename]);
      }
      return saved;
    } catch (error) {
      if (current(captured)) message("Item Details were not downloaded. {0}", true, [() => window.CeasefireI18n?.translate(error.message) || error.message]);
      if (strict) throw error;
    } finally {
      if (current(captured)) {
        state.busy = false; state.downloadKind = null; status();
        if (!state.result || state.version !== captured.version) scheduleCalculation();
      }
    }
  }
  function cancel() {
    if (!state.open || state.busy || state.diagramReading) return;
    const id = state.record.id; close(); window.CeasefireLibraryEditorNavigation?.returnToLibrary(id);
  }
  $("library-editor-item-excel").addEventListener("click", () => downloadItem("xlsx"));
  $("library-editor-item-pdf").addEventListener("click", () => downloadItem("pdf"));
  $("library-editor-recalculate").addEventListener("click", () => actions.calculate?.());
  $("library-editor-refresh-pricing").addEventListener("click", () => actions.refreshPricing?.());
  $("library-editor-settings").addEventListener("click", () => selectGroup("SETTINGS"));
  $("library-editor-save").addEventListener("click", () => actions.save?.());
  $("library-editor-cancel").addEventListener("click", () => actions.cancel?.());
  $("library-editor-diagram-file").addEventListener("change", async event => {
    try { await chooseDiagram(event.target.files?.[0]); }
    catch (error) { message(error.message, true); }
    finally { event.target.value = ""; }
  });
  $("library-editor-diagram-remove").addEventListener("click", () => {
    if (!state.open || state.busy || state.diagramReading) return;
    state.diagramChange = state.diagramChange !== undefined ? undefined : null;
    state.version++; renderDiagram(); status(); projectChanged(); message(state.diagramChange === null ? "The saved image will be removed when you save this library item." : "The current saved image is retained.");
  });
  async function documentationExport({ format } = {}, button) {
    if (!["pdf", "xlsx"].includes(format)) throw new Error("Choose an existing Firestopping Library document format.");
    if (state.open && state.record) return downloadItem(format, button, true);
    if (!window.CeasefireLibraryNavigation?.open) throw new Error("The Firestopping Library selector is unavailable.");
    await window.CeasefireLibraryNavigation.open("penetration");
    return { selectionRequired: true };
  }
  window.CeasefireLibraryEditor = { open, present, close, isOpen: () => state.open, hasUnsavedChanges, inputProblem, documentationExport, readDiagramFile: fileBase64 };
  Object.assign(window.CeasefireLibraryEditor, { projectSnapshot, projectFingerprint, hasProjectChanges, prepareProject, applyProject, completeProjectSnapshot, markProjectSaved,
    projectRecords: () => (projectSnapshot()?.records || []).map(({ id, title, library_id }) => ({ id, title, library_id })) });
  Object.assign(window.CeasefireLibraryEditor, { hasPendingOperation: () => !!(state.busy || state.diagramReading) });
})();
