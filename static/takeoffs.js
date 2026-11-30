"use strict";

(() => {
  const $ = id => document.getElementById(id), clone = value => JSON.parse(JSON.stringify(value));
  const G = window.CeasefireTakeoffGeometry;
  const A = window.CeasefireTakeoffAnnotations;
  const S = window.CeasefireTakeoffSignatures;
  const X = window.CeasefireTakeoffGraphics;
  const drawingFontStyles = ["9px CeasefireDrawing", "700 9px CeasefireDrawing", "italic 9px CeasefireDrawing", "italic 700 9px CeasefireDrawing"];
  const loadDrawingFonts = () => Promise.all(drawingFontStyles.map(font => document.fonts.load(font)));
  // Historical implicit appearance retains the delivered defaults; new notes
  // capture the shared chosen defaults explicitly when they are created.
  const calloutDefaults = () => ({ stroke_enabled: true, stroke_color: "#FF3300", fill_color: "#FFDD33", font_color: "#000000", stroke_width: 4, fill_enabled: true, opacity: .75 });
  const state = { session: null, saved: null, opening: null, active: false, mode: "steel", document: null, page: 1,
    graphicIds: [],
    get graphicSelected() { return this.graphicIds.length === 1 ? this.graphicIds[0] : null; },
    set graphicSelected(id) { this.graphicIds = id ? [id] : []; },
    zoom: 1, tool: "select", points: [], countEntries: [], countGeneration: 0, countDefaultLength: null, countDefaultItem: null, countFields: null, countQueue: Promise.resolve(), countFinishing: false, countContinuation: null, countSelection: new Map(), traceCursor: null, markupMenu: null, selected: new Set(), hovered: null, hidden: new Set(), collapsed: new Set(),
    search: "", filter: "", sort: "mark", group: "", offset: 0, showDeleted: false, deletedOffset: 0, deletedHistory: null, calibration: "", calibrationContext: null, calibrationSelections: new Map(), busy: false, queue: Promise.resolve(),
    registerColumnFilters: new Map(), registerFilterSession: null,
    renderId: 0, searchId: 0, viewport: null, pageRotations: new Map(), pdfs: new Map(), pdfLoads: new Map(), thumbnailTasks: new Map(), thumbnailPages: new Map(), pdfWarnings: new Map(), pdfLibrary: null, resultMap: new Map(),
    formDirty: false, settingsDirty: false, settingsOpen: false, settingsEditor: null, gesture: null, controlPoint: null, controlMenu: false, planActive: false, planController: null, modal: false, issues: [], searchHits: [], pending: null, bindings: [], ui: null,
    physicalUI: null, physicalScope: "defect_reports", physicalDetailsOpen: false, physicalPlacing: false, physicalSelected: new Set(), physicalVisible: new Set(), physicalHidden: new Set(), physicalHovered: null, physicalPreviews: new Map() };
  const units = new Intl.NumberFormat("en-AU", { maximumFractionDigits: 3 });
  const displayValues = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lengthUnits = new Intl.NumberFormat("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  // Presentation only: snapshots, evidence digests and calculator inputs retain full precision.
  const formatLength = value => Number.isFinite(value) ? lengthUnits.format(value) : "—";
  const labels = { steel: "Steel", duct: "Duct", wall: "Walls/Floors", slab: "Walls/Floors", walls_floors: "Walls/Floors", physical: "Penetrations" };
  const registerLabels = { steel: "STEEL", duct: "DUCT", wall: "WALLS / FLOORS", slab: "WALLS / FLOORS", walls_floors: "WALLS / FLOORS" };
  const steelTargets = [["steel_vermiculite", "Steel Spray Schedule"], ["steel_intumescent", "Steel Intumescent Schedule"], ["steel_board", "Steel Board Schedule"]];
  const steelCalculators = steelTargets.map(([id]) => id);
  const thicknessKeys = { steel_vermiculite: "estimating_thickness_mm", steel_intumescent: "intumescent_thickness_mm", steel_board: "total_thickness_mm", ductwork: "duct_thickness_mm" };
  const physicalUnfinished = () => !!state.physicalUI?.hasUnfinishedChanges();
  const isArea = (mode = state.mode) => mode === "wall" || mode === "slab";
  // The combined workspace never changes a stored wall/slab measurement type.
  const workspaceMode = (mode = state.mode) => isArea(mode) ? "walls_floors" : mode;
  const inWorkspace = (mode, current = state.mode) => workspaceMode(mode) === workspaceMode(current);
  const surfaceType = item => item.mode === "wall" ? "Wall" : "Floor";
  const areaFields = [["level", "Level"], ["substrate", "Substrate"], ["treatment", "Treatment"], ["system", "Protection system"], ["product", "Protection product"], ["frl", "FRL / fire rating"], ["surface_citation", "True-surface source citation", "textarea"]];
  const surfaceHelp = "Trace one actual treatment surface in true projection. A wall plan footprint is not its wall-face surface. No height, second face or multiplier is inferred. Use elevations for wall faces and a stated soffit/top view for slabs. Distorted or perspective views cannot establish calibrated surface areas.";
  const fields = {
    steel: [["mark", "Member mark"], ["level", "Level"], ["member_type", "Member type", ["Beam", "Column"]], ["section", "Steel section"], ["product", "Product", []], ["fire_period_min", "Fire period (min)", []], ["sides", "Exposed sides", "number"], ["critical_temperature", "Crit. Temp (°C)", []], ["exposure", "Exposure", []], ["zone", "Zone"], ["group", "Group"], ["notes", "Notes"]],
    duct: [["mark", "Item"], ["level", "Level"], ["duct_size", "WxH (mm)"], ["product", "Product", []], ["exposure", "Exposure", []], ["frl", "FRL", []], ["orientation", "Orientation", ["Horizontal", "Vertical", "Both"]], ["wall_penetrations", "Wall penetrations", "number"], ["floor_penetrations", "Floor penetrations", "number"], ["zone", "Zone"], ["group", "Group"], ["notes", "Notes"]],
    wall: [["mark", "Surface ID"], ["layers", "Number of layers", "number"], ["surface_basis", "Surface basis", [["wall-face", "Wall face (true elevation)"]]], ...areaFields],
    slab: [["mark", "Surface ID"], ["layers", "Number of layers", "number"], ["surface_basis", "Surface basis", [["slab-soffit", "Slab soffit"], ["slab-top", "Slab top"]]], ...areaFields],
  };
  const numericOptionFields = new Set(["fire_period_min", "critical_temperature"]);
  const ductSizePattern = "\\s*(?:\\d+(?:\\.\\d*)?|\\.\\d+)\\s*[xX×]\\s*(?:\\d+(?:\\.\\d*)?|\\.\\d+)\\s*";
  function formatDuctSize(values) { return values.width_mm == null && values.height_mm == null ? "" : `${values.width_mm ?? ""} x ${values.height_mm ?? ""}`; }
  function parseDuctSize(value) {
    const text = String(value ?? "").trim();
    if (!text) return { width_mm: null, height_mm: null };
    if (!new RegExp(`^${ductSizePattern}$`).test(text)) throw new Error("WxH (mm): enter two positive dimensions, for example 100x100.");
    const [width_mm, height_mm] = text.split(/[xX×]/).map(part => Number(part.trim()));
    if (![width_mm, height_mm].every(number => Number.isFinite(number) && number > 0 && number <= 1e12)) throw new Error("WxH (mm): enter positive finite dimensions no greater than 1,000,000,000,000 mm.");
    return { width_mm, height_mm };
  }
  const snapshot = () => state.session?.snapshot;
  const physicalGraph = (value = snapshot()) => state.physicalScope === "service_plans" ? value?.service_plans : value?.physical;
  const physicalSnapshot = (value = snapshot()) => value ? { ...value, physical: physicalGraph(value) || null } : value;
  const documents = () => snapshot()?.documents || [];
  const items = () => snapshot()?.items || [];
  const annotations = () => snapshot()?.annotations?.callouts || [];
  const signatures = () => snapshot()?.signatures?.records || [];
  const signatureMode = () => state.mode === "physical" ? state.physicalScope : state.mode;
  const signatureInWorkspace = (value, mode = state.mode, scope = state.physicalScope) => mode === "physical" ? value.mode === scope : inWorkspace(value.mode, mode);
  const selectedSignature = () => signatures().find(value => value.id === state.signatureSelected && signatureInWorkspace(value) && value.document_id === state.document && value.page === state.page);
  const selectedAnnotation = () => annotations().find(value => value.id === state.annotationSelected && inWorkspace(value.mode) && value.document_id === state.document && value.page === state.page);
  const documentById = id => documents().find(doc => doc.id === id);
  const currentDocument = () => documentById(state.document);
  const pageMetadata = () => currentDocument()?.pages?.find(page => page.page === state.page);
  const graphicsUI = X && window.CeasefireTakeoffGraphicsUI({ state, G, X, node, svg, button, clone, snapshot, documents, pageMetadata, currentDocument, pageDisplayKey, signatureMode, signatureInWorkspace, selectedSignature, selectedAnnotation, command, safely, message, renderSelection, renderOverlay, flushSettings, requireFinishedEdits, cancelTrace, setTool, ask, drawingPoint, drawingClickOpensSettings, countMarkerSettingsIntent, bindSetting, markSettingsEdited, appearanceField, appendAppearanceFields, formField, currentVisibilityControl, renderPhysicalDetails, renderViewportPanel, toggleSettings, openStampMenu, activePageCalibrations, displayRotation: () => state.viewport?.rotation || 0, pdfMeasureResult: id => (state.session?.pdf_measure_results || []).find(result => result.id === id), formatLength });
  const initialPagesUI = window.CeasefireTakeoffInitialPages?.({ state, G, S, svg, snapshot, currentDocument, pageMetadata, pageRotation, pageDisplayKey, signatureMode, drawingPoint, flushSettings, requireFinishedEdits, cancelTrace, setTool, command, safely, message, renderOverlay, renderSelection });
  const selectedItems = () => items().filter(item => state.selected.has(item.id) && inWorkspace(item.mode));
  const editableFields = (mode, calculator = state.ui?.target?.value) => (fields[mode] || []).filter(([key]) => !["zone", "group", "notes"].includes(key) && (key !== "sides" || calculator === "steel_board"));
  const isStandalone = item => ["count-only", "length-only"].includes(item?.purpose);
  const isSurface = item => isArea(item?.mode) && !isStandalone(item);
  const isCount = item => ["count", "count-only"].includes(item?.geometry?.kind);
  const standaloneFields = [["mark", "Item"], ["level", "Level"], ["duct_size", "WxH (mm)"], ["frl", "FRL", []], ["orientation", "Orientation", ["Horizontal", "Vertical", "Both"]]];
  const pyrocreteFactorFields = [["input_method", "Section factor basis", ["Section", "Hp/A", "ESA/M"]], ["factor", "Hp/A (m⁻¹)", "number"]];
  const isPyrocreteFactorField = name => name === "input_method" || name === "factor";
  const itemFields = item => isStandalone(item) ? standaloneFields : [...editableFields(item.mode, "steel_board"), ...(item.mode === "steel" ? pyrocreteFactorFields : [])];
  function showPyrocreteFactorFields(controls, calculator, product) {
    const active = calculator === "steel_vermiculite" && product.trim().toUpperCase() === "PYROCRETE 60";
    const basis = controls.find(field => field.control.name === "input_method");
    if (active && basis && !basis.control.value) basis.control.value = "Section";
    for (const field of controls) {
      if (field.control.name === "input_method") field.wrapper.hidden = !active;
      if (field.control.name === "factor") {
        field.wrapper.hidden = !active || basis?.control.value === "Section";
        const label = basis?.control.value === "ESA/M" ? "ESA/M (m²/t)" : "Hp/A (m⁻¹)";
        window.CeasefireI18n.text(field.wrapper.firstElementChild, label);
        window.CeasefireI18n.attr(field.control, "aria-label", label);
      }
      if (field.control.name === "sides") field.wrapper.hidden = !active && calculator !== "steel_board";
    }
  }
  // Register selection covers the complete row; drawing selection may cover
  // only named physical members of that row. Length groups are not move groups.
  const selectedCountMemberIds = item => !isCount(item) || !state.selected.has(item.id) ? [] : item.member_ids.filter(id => !state.countSelection.has(item.id) || state.countSelection.get(item.id).has(id));
  const countBatchItems = item => isStandalone(item) ? [item] : items().filter(value => isCount(value) && !isStandalone(value) && value.count_id === item.count_id);
  const settingsSelectedItems = () => { const selected = [...state.selected].map(id => items().find(item => item.id === id && inWorkspace(item.mode))).filter(Boolean); const batches = new Set(selected.filter(item => isCount(item) && !isStandalone(item)).map(item => item.count_id)); return selected.concat(items().filter(item => !selected.includes(item) && isCount(item) && batches.has(item.count_id))); };
  const commonItemFields = (selected, definitions) => definitions(selected[0]).filter(([key]) => selected.every(item => definitions(item).some(([name]) => name === key)) && !(key === "surface_basis" && new Set(selected.map(item => item.mode)).size > 1));
  function bulkSelectionFields(selected = settingsSelectedItems()) {
    const definitions = item => isStandalone(item) ? standaloneFields : editableFields(item.mode);
    const choices = selected.length ? commonItemFields(selected, definitions) : editableFields(state.mode);
    return [...(!isArea() && !selected.some(isStandalone) ? [["quantity", "Quantity", "number"]] : []), ...choices];
  }
  function syncBulkFields() {
    const control = state.ui?.bulkField; if (!control?.replaceChildren) return;
    const previous = control.value, choices = bulkSelectionFields();
    control.replaceChildren(...choices.map(([key, label]) => uiOption(key, label)));
    control.value = choices.some(([key]) => key === previous) ? previous : choices[0]?.[0] || "";
  }
  function appearanceOf(item) {
    const appearance = { stroke_color: "#FF0000", fill_enabled: true, fill_color: "#FF0000", stroke_width: 5, opacity: 1, display_values: false, marker_shape: "circle", marker_size: 25, ...item.appearance };
    const mode = colourMode(item.geometry?.document_id), original = mode?.originals.find(row => row.item_id === item.id);
    if (item.mode === "steel" && original?.colour && item.version === original.item_version && nativeDrawingThickness(item, original.calculator_id, true).value === original.thickness_mm) {
      for (const key of ["stroke_color", "fill_color", "font_color"]) appearance[key] = original.colour;
    }
    return appearance;
  }
  const markupDefaultsKey = "ceasefire.takeoff-markup-defaults.v2";
  const markupDefaultFields = ["stroke_enabled", "stroke_color", "stroke_width", "fill_color", "fill_enabled", "opacity", "display_values"];
  function validatedMarkupDefaults(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (!["stroke_color", "fill_color"].every(key => typeof value[key] === "string" && /^#[0-9a-f]{6}$/i.test(value[key]))) return null;
    if ((value.stroke_enabled !== undefined && typeof value.stroke_enabled !== "boolean") || typeof value.fill_enabled !== "boolean" || !Number.isFinite(value.stroke_width) || value.stroke_width < 0.25 || value.stroke_width > 100 || !Number.isFinite(value.opacity) || value.opacity < 0 || value.opacity > 1 || (value.display_values !== undefined && typeof value.display_values !== "boolean")) return null;
    return Object.fromEntries(markupDefaultFields.filter(key => value[key] !== undefined).map(key => [key, key.endsWith("color") ? value[key].toUpperCase() : value[key]]));
  }
  function readMarkupDefaults() {
    try {
      const saved = JSON.parse(window.localStorage?.getItem(markupDefaultsKey) || "null");
      if (saved?.version === 1) return validatedMarkupDefaults(saved.appearance);
      const legacy = JSON.parse(window.localStorage?.getItem("ceasefire.takeoff-markup-defaults.v1") || "null"), appearance = legacy?.version === 1 && validatedMarkupDefaults(legacy.appearance);
      return appearance ? { ...appearance, stroke_width: 5, fill_enabled: true, display_values: false } : null;
    } catch { return null; }
  }
  let markupDefaults = readMarkupDefaults();
  const newMarkupAppearance = (mode = null) => ({ stroke_width: 5, fill_enabled: true, marker_size: 25, ...markupDefaults, display_values: isArea(mode) });
  const uuid = () => crypto.randomUUID();
  const snapshotKey = value => { if (!value) return null; const copy = clone(value); delete copy.companion_folder; return JSON.stringify(copy); };
  function node(tag, className = "", text) { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = String(text); return el; }
  // Only application-owned text is bound. Project names, source evidence and
  // markup content keep their original bytes and are passed to node() directly.
  function uiNode(tag, className, source, args = []) { return window.CeasefireI18n.nodeText(node(tag, className), source, args); }
  function uiText(source, args = []) { return window.CeasefireI18n.translate(source, args); }
  function uiButton(label, ...args) {
    const control = button(label, ...args);
    for (const attribute of ["title", "aria-label"]) if (control.getAttribute?.(attribute) != null) window.CeasefireI18n.attr(control, attribute, label);
    if (!control.children.length) window.CeasefireI18n.text(control, label);
    else for (const child of control.childNodes || control.children) if (child.nodeType === 3 && child.textContent === label || child.nodeType === 1 && child.getAttribute("aria-hidden") !== "true" && !child.children.length && child.textContent === label) window.CeasefireI18n.text(child, label);
    return control;
  }
  function option(value, label = value) { const el = node("option", "", label); el.value = value; return el; }
  function uiOption(value, source, args = []) { const el = uiNode("option", "", source, args); el.value = value; return el; }
  const buttonIcons = {
    "First page": "M4 5v14M17 5l-7 7 7 7", "‹ Page": "M15 5l-7 7 7 7", "Page ›": "M9 5l7 7-7 7", "Last page": "M20 5v14M7 5l7 7-7 7",
    "Discard item edits": "M20 7a8 8 0 0 0-13-2L3 9m0-6v6h6M4 17a8 8 0 0 0 13 2l4-4m0 6v-6h-6",
    "Undo last edit": "M9 4 4 9l5 5M4 9h9a7 7 0 0 1 7 7v4",
    "Select": "M5 3l14 10-7 1-3 7z",
    "Select PDF text": "M6 3c4 0 6 2 6 5v8c0 3-2 5-6 5M18 3c-4 0-6 2-6 5M12 16c0 3 2 5 6 5",
    "Pan": "M8 12V5a1.5 1.5 0 0 1 3 0v6-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v7c0 4-3 6-7 6-3 0-4-2-6-4l-3-4a1.5 1.5 0 0 1 2-2l2 1z",
    "Settings": "M10 2h4l1 3 2.8-1.3 2.5 2.5L19 9l3 1v4l-3 1 1.3 2.8-2.5 2.5L15 19l-1 3h-4l-1-3-2.8 1.3-2.5-2.5L5 15l-3-1v-4l3-1-1.3-2.8 2.5-2.5L9 5z",
    "Close settings": "M6 9l6 6 6-6",
    "Apply item edits": "M5 3h12l3 3v15H4V3zM8 3v6h8V3M8 21v-7h8v7M10 17h4",
    "Trace length": "M1 6v12M23 6v12M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4",
    "Re-trace geometry": "M1 6v12M23 6v12M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4",
    "Delete item": "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
    "Delete signature": "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
    "Count": "M5 3v18M10 3v18M15 3v18M20 3v18M2 7l21 10",
    "Count steel lengths": "M5 3v18M10 3v18M15 3v18M20 3v18M2 7l21 10",
    "Length": "M1 6v12M23 6v12M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4",
    "Trace surface": "M7 3h14v14H7zM3 3v14M1 5l2-2 2 2M1 15l2 2 2-2M7 21h14M9 19l-2 2 2 2M19 19l2 2-2 2",
    "Add exclusion": "M21 10V3H7v14h6M3 3v14M1 5l2-2 2 2M1 15l2 2 2-2M7 21h11M9 19l-2 2 2 2M15 12l8 8M23 12l-8 8",
    "Scale": "M2 7h20v10H2zM6 7v5M10 7v3M14 7v5M18 7v3",
    "Viewport": "M7 3H3v4M17 3h4v4M3 17v4h4M21 17v4h-4M7 7h10v10H7z",
    "Add viewport": "+",
    "Delete viewport": "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
    "Remove exclusion": "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
    "Remove document": "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7",
    "Close viewports": "M6 9l6 6 6-6",
    "Update linked rows": "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z M12 6v6h6",
    "Detach links": "M15 7h2a5 5 0 0 1 0 10h-2M9 17H7A5 5 0 0 1 7 7h2",
    "Select filtered items": "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z M7 12l3 3 7-7",
    "Clear selection": "M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z",
    "Export CSV": "M14 2H4v20h16V8l-6-6zm0 0v6h6M8 11v4m-2-2 2 2 2-2",
    "Export XLSX": "M14 2H4v20h16V8l-6-6zm0 0v6h6M8 11v4m-2-2 2 2 2-2",
    "Fit page": "M9 9L3 3m0 5V3h5M15 9l6-6m-5 0h5v5M9 15l-6 6m0-5v5h5M15 15l6 6m-5 0h5v-5",
    "Rotate page": "M12 6l6 6-6 6-6-6zM13 3a9 9 0 0 1 7 15m0-4v4h3M11 21A9 9 0 0 1 4 6m0 4V6H1",
    "Upload PDFs": "M14 3H5v18h14V8l-5-5zm0 0v5h5M12 18v-7m-3 3 3-3 3 3",
    "Search": "M15.5 15.5L21 21M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
    "Stop search": "M15.5 15.5L21 21M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M7 7l6 6M13 7l-6 6",
  };
  function button(label, fn, cls = "button secondary", iconName = label) {
    const icon = buttonIcons[iconName], schedule = label === "Preview transfer", download = /^(?:Export (?:CSV|XLSX)|Download (?:XLSX|PDF))$/.test(label), el = node("button", cls);
    el.type = "button";
    if (download) {
      const format = label.split(" ").at(-1), symbol = node("span", "download-format-icon"); symbol.setAttribute("aria-hidden", "true"); symbol.append(node("span", "download-arrow", "⇩"), node("span", "download-format", format));
      el.className = `button icon-only schedule-download-button takeoff-download-button ${format === "PDF" ? "calculator-export-pdf" : "calculator-export-excel"}`; el.title = label; el.setAttribute("aria-label", label); el.append(symbol, node("span", "sr-only", label));
    } else if (["Set as default", "Signatures", "Redraw signature"].includes(label)) {
      const kind = label === "Set as default" ? "default" : "signature";
      el.classList.add("icon-only", "takeoff-icon-button", `takeoff-${kind}-button`);
      el.title = label; el.setAttribute("aria-label", label);
      const symbol = node("span", `takeoff-action-icon takeoff-${kind}-icon`); symbol.setAttribute("aria-hidden", "true");
      el.append(symbol, node("span", "sr-only", label));
    } else if (["OCR", "Visual Search"].includes(iconName)) {
      el.classList.add("icon-only", "takeoff-icon-button"); el.title = label; el.setAttribute("aria-label", label);
      const symbol = node("span", `takeoff-search-image-icon ${iconName === "OCR" ? "ocr" : "visual"}`); symbol.setAttribute("aria-hidden", "true");
      el.append(symbol, node("span", "sr-only", label));
    } else if (icon || schedule) {
      el.classList.add("icon-only", "takeoff-icon-button"); el.title = label; el.setAttribute("aria-label", label);
      if (label === "Apply item edits") el.classList.add("save-button");
      if (["Delete item", "Delete signature", "Delete viewport", "Remove exclusion", "Remove document"].includes(iconName)) el.classList.add("trash-button");
      if (label === "Undo last edit") el.classList.add("takeoff-undo-button");
      const symbol = node("span", "button-symbol takeoff-button-symbol"); symbol.setAttribute("aria-hidden", "true");
      if (icon === "+") {
        symbol.className = "button-symbol add-symbol"; symbol.textContent = "+";
      } else if (schedule) {
        el.classList.add("takeoff-preview-transfer");
        const image = node("img", "takeoff-transfer-icon"); image.src = "/icons/takeoff-transfer.png"; image.alt = ""; image.setAttribute("aria-hidden", "true"); symbol.append(image);
      } else if (label === "Undo last edit") {
        symbol.textContent = "↶";
      } else {
        const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", focusable: "false" })) svg.setAttribute(key, value);
        if (iconName === "Settings") {
          const centre = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          for (const [key, value] of Object.entries({ cx: "12", cy: "12", r: "4.5" })) centre.setAttribute(key, value);
          svg.append(centre); symbol.classList.add("gear-symbol");
        }
        path.setAttribute("d", icon); svg.append(path);
        if (label === "Trace surface" || label === "Add exclusion") {
          const area = document.createElementNS("http://www.w3.org/2000/svg", "text");
          for (const [key, value] of Object.entries({ x: "14", y: "11", "text-anchor": "middle", "font-family": "Arial, sans-serif", "font-size": "7", "font-weight": "600", fill: "currentColor", stroke: "none" })) area.setAttribute(key, value);
          area.textContent = "m²"; svg.append(area);
        }
        symbol.append(svg);
      }
      el.append(symbol, node("span", "sr-only", label));
    } else el.textContent = label;
    el.addEventListener("click", () => void safely(fn)); return el;
  }
  function select(options, change, value) {
    const el = node("select"), groups = new Map();
    for (const [v, text, group, groupFormat] of options) {
      let host = el;
      if (typeof group === "string" && group.trim()) { if (!groups.has(group)) { const section = node("optgroup"); window.CeasefireI18n.attr(section, "label", groupFormat || group, groupFormat ? [group] : []); groups.set(group, section); el.append(section); } host = groups.get(group); }
      host.append(option(v, text));
    }
    if (value !== undefined) el.value = value; if (change) el.addEventListener("change", () => void safely(() => change(el.value))); return el;
  }
  function uiSelect(options, change, value) { const control = select(options, change, value), choices = control.options || control.children; for (let index = 0; index < options.length; index++) window.CeasefireI18n.text(choices[index], options[index][1]); return control; }
  function documentChevron() {
    const wrapper = node("span", "calculator-document-chevron"); wrapper.setAttribute("aria-hidden", "true");
    const chevron = svg("svg", {viewBox:"0 0 24 24", fill:"none", stroke:"currentColor", "stroke-width":1.8, "stroke-linecap":"round", "stroke-linejoin":"round", focusable:"false"});
    chevron.append(svg("path", {d:"m6 9 6 6 6-6"})); wrapper.append(chevron); return wrapper;
  }
  function registerDocumentMenu() {
    const root = node("div", "calculator-document-menu takeoff-document-menu"), toggle = node("button", "button secondary calculator-document-toggle"), list = node("div", "calculator-document-actions");
    toggle.type = "button"; window.CeasefireI18n.attr(toggle, "aria-label", "Takeoff register document actions"); toggle.setAttribute("aria-expanded", "false"); toggle.setAttribute("aria-controls", "takeoff-register-document-actions");
    const image = node("img", "calculator-document-icon"); image.src = "/icons/document.png"; image.alt = ""; image.setAttribute("aria-hidden", "true");
    toggle.append(image, uiNode("span", "", "Document"), documentChevron());
    list.id = "takeoff-register-document-actions"; list.hidden = true; list.setAttribute("role", "group"); window.CeasefireI18n.attr(list, "aria-label", "Takeoff register document actions"); root.append(toggle, list);
    const close = focus => { list.hidden = true; toggle.setAttribute("aria-expanded", "false"); if (focus) toggle.focus(); };
    const choices = () => [...list.children].filter(control => !control.disabled && !control.hidden);
    const open = () => { if (toggle.disabled) return; list.hidden = false; toggle.setAttribute("aria-expanded", "true"); };
    toggle.addEventListener("click", () => list.hidden ? open() : close(false));
    root.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); close(true); return; }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      event.preventDefault(); open(); const controls = choices(); if (!controls.length) return;
      const index = controls.indexOf(document.activeElement), next = event.key === "Home" ? 0 : event.key === "End" ? controls.length - 1 : event.key === "ArrowDown" ? (index + 1) % controls.length : index < 0 ? controls.length - 1 : (index - 1 + controls.length) % controls.length; controls[next].focus();
    });
    root.addEventListener("focusout", event => { if (!root.contains(event.relatedTarget)) close(false); });
    document.body.addEventListener("pointerdown", event => { if (!root.contains(event.target)) close(false); });
    for (const [confirmation, label] of [["confirmed", "Confirmed items"], ["unconfirmed", "Unconfirmed items"], ["all", "All items"]]) {
      const action = button(label, () => { close(false); return downloadTakeoff("schedule-xlsx", confirmation, action); }, "button secondary calculator-document-action"), symbol = node("span", "download-format-icon"); symbol.setAttribute("aria-hidden", "true"); symbol.append(node("span", "download-arrow", "⇩"), node("span", "download-format", "XLSX")); action.replaceChildren(symbol, uiNode("span", "", label)); list.append(action);
    }
    const markups = button("Markups", () => { close(false); return documentationExport({ action: "markups" }, markups); }, "button secondary calculator-document-action");
    const icon = node("span", "download-format-icon"); icon.setAttribute("aria-hidden", "true");
    icon.append(node("span", "download-arrow", "⇩"), node("span", "download-format", "PDF"));
    markups.replaceChildren(icon, uiNode("span", "", "Markups")); list.append(markups);
    return { root, toggle, list, close };
  }
  function currentVisibilityControl(kind, id) {
    const sessionId = state.session?.session_id, mode = state.mode;
    const hidden = () => kind === "graphic" ? state.graphicHidden ||= new Set() : kind === "annotation" ? state.annotationHidden ||= new Set() : kind === "signature" ? state.signatureHidden ||= new Set() : state.hidden;
    const control = uiButton("Visibility", () => {
      const current = kind === "graphic" ? graphicsUI.selected()?.id === id : kind === "annotation" ? selectedAnnotation()?.id === id : kind === "signature" ? selectedSignature()?.id === id : selectedItems().length === 1 && state.selected.has(id);
      if (!current || sessionId !== state.session?.session_id || mode !== state.mode) throw new Error("The current item changed. Open its Item Details again.");
      const values = hidden(); values.has(id) ? values.delete(id) : values.add(id);
      control.refresh();
      if (kind !== "annotation") renderRegister();
      renderOverlay();
    });
    const eye = node("img"); eye.src = "/icons/takeoff-visibility.png"; eye.alt = ""; eye.width = 24; eye.height = 24;
    control.replaceChildren(eye); control.classList.add("icon-only", "takeoff-icon-button", "takeoff-current-visibility", "takeoff-visibility-button"); window.CeasefireI18n.attr(control, "aria-label", "Visibility");
    control.refresh = () => { const isHidden = hidden().has(id); control.setAttribute("aria-pressed", String(isHidden)); window.CeasefireI18n.attr(control, "title", "Visibility: {0} current {1}", [isHidden ? "show" : "hide", kind === "annotation" ? "Call-out" : "item"]); };
    control.refresh(); return control;
  }
  function releaseMessageSpace() {
    if (state.ui?.messageSlot?.style) state.ui.messageSlot.style.minHeight = "";
  }
  function message(text = "", error = false) {
    if (!state.ui) return;
    releaseMessageSpace();
    const notice = state.ui.message; notice.textContent = ""; window.CeasefireI18n.nodeText(notice, text); notice.hidden = !text; notice.className = `message${error ? " error" : ""}`; notice.setAttribute("role", error ? "alert" : "status");
    if (state.linkedRecovery) notice.append(uiButton("Retry linked change", recoverLinkedOperation));
    window.CeasefireNotifications?.show(notice, {
      persistent: !!(state.linkedRecovery || state.pageError),
      scrollToMessage: error,
    });
  }
  function setProgress(text = "", args = []) {
    if (!state.ui?.progress) return;
    window.CeasefireI18n.text(state.ui.progress, text, args);
    // The source identity already appears in the document selector. Keep the
    // render status available to assistive technology without repeating it.
    state.ui.progress.classList.toggle("sr-only", !text || text.endsWith(" · Original source"));
  }
  async function safely(fn) { try { return await fn(); } catch (error) { message(error.message || String(error), true); } }
  async function api(path, data, method = data === undefined ? "GET" : "POST") {
    const endActivity = window.CeasefireActivity?.begin();
    try {
    const response = await fetch(`/api/takeoffs${path}`, { method, ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }) });
    let result; try { result = await response.json(); } catch { const error = new Error(`The takeoff server returned an unreadable response (${response.status}).`); error.uncertainOutcome = true; throw error; }
    if (!response.ok) throw new Error(result.error || `Takeoff request failed (${response.status}).`);
    return result;
    } finally { endActivity?.(); }
  }
  function accept(reply) {
    if (!reply?.session_id || !reply.snapshot || !Number.isInteger(reply.revision)) throw new Error("The takeoff response is incomplete.");
    const selectedMembers = new Set(selectedItems().filter(isCount).flatMap(selectedCountMemberIds));
    state.session = reply; state.resultMap = new Map((reply.item_results || []).map(item => [item.id, item])); state.issues = reply.issues || [];
    state.selected = new Set([...state.selected].filter(id => items().some(item => item.id === id && !isCount(item))));
    state.countSelection.clear();
    // A shared details edit can regroup rows. Carry only the previously
    // selected physical members into their new rows, never all batch members.
    for (const item of items().filter(isCount)) {
      const retained = new Set(item.member_ids.filter(member => selectedMembers.has(member)));
      if (retained.size) { state.selected.add(item.id); state.countSelection.set(item.id, retained); }
    }
    if (!currentDocument()) { state.document = documents()[0]?.id || null; state.page = 1; }
    state.bindings = snapshot().transfers || [];
    invalidateSearchContext();
    invalidateLinkedThickness();
    state.physicalUI?.render(physicalSnapshot());
    window.CeasefireProject?.changed?.();
  }
  function syncRegisterDeleteControls() {
    for (const host of new Set([state.ui?.tableWrap, state.ui?.deletedRecords].filter(Boolean)))
      for (const control of host.querySelectorAll("[data-takeoff-delete-item]")) control.disabled = state.busy || state.modal || control.dataset.locked === "true";
  }
  function setModal(value) { state.modal = value; syncRegisterDeleteControls(); }
  function workspaceControls(selector) {
    // The heading is above the main tabs but keeps its original operation locks.
    return [...new Set([state.ui?.root, state.ui?.heading].filter(Boolean)
      .flatMap(host => [...(host.querySelectorAll?.(selector) || [])]))];
  }
  function working(value) {
    window.CeasefireActivity?.set("takeoff-operation", value);
    state.busy = value;
    if (state.ui) {
      state.ui.root.setAttribute("aria-busy", String(value));
      // Navigation and drawing actions must visibly wait for scale inspection
      // or a mutation, rather than accepting a click that the handler ignores.
      for (const control of workspaceControls("[data-mode],[data-tool]")) if (control.dataset.mode || control.dataset.tool) control.disabled = value || !!control.dataset.mode && !labels[control.dataset.mode];
      refreshNavigation();
      for (const control of state.ui.pageControls?.querySelectorAll("button,input") || []) control.disabled = value;
      for (const control of state.ui.searchResults?.querySelectorAll("button") || []) control.disabled = value;
      if (state.ui.documentSelect) state.ui.documentSelect.disabled = value || !documents().length;
      if (state.ui.ocrButton) state.ui.ocrButton.disabled = value || !state.document;
      state.visualSearch?.sync();
      for (const control of state.ui.tableWrap?.querySelectorAll("input,select") || []) if (!control.closest(".takeoff-register-editor")) control.disabled = value || control.dataset.countReadOnly === "true";
      syncRegisterDeleteControls();
      if (state.ui.status) {
        state.ui.status.hidden = !value;
        if (value) window.CeasefireI18n.text(state.ui.status, "Working…");
      }
      renderViewportPanel();
      updatePresentationTools();
    }
    if (!value) { scheduleLinkedThickness(); if (state.thicknessFilterNeedsRender) updateLinkedThicknessPresentation(); }
    window.CeasefireProject?.changed?.();
  }
  function command(op, values = {}, guard) {
    const sessionId = state.session?.session_id;
    const task = state.queue.then(async () => {
      requireSettledLinkedChange();
      if (sessionId !== state.session?.session_id) throw new Error("The project changed. Repeat this action in the current project.");
      if (guard && !guard()) return null;
      working(true);
      try {
        const reply = await api(`/sessions/${sessionId}/commands`, { expected_revision: state.session.revision, request_id: uuid(), op, ...values });
        if (sessionId !== state.session?.session_id) throw new Error("The project changed while this operation was running.");
        accept(reply); renderData(); return reply;
      } finally { working(false); }
    });
    state.queue = task.catch(() => {}); return task;
  }
  async function ensureSession() {
    if (state.session) return state.session;
    const generation = state.generation || 0;
    const pending = state.opening ||= api("/sessions", {});
    let reply;
    try { reply = await pending; } finally { if (state.opening === pending) state.opening = null; }
    if (generation !== (state.generation || 0)) { void discardPreparedSession(reply.session_id); throw new Error("The project changed before the takeoff workspace opened."); }
    if (!state.session) { accept(reply); state.saved = snapshotKey(reply.snapshot); }
    return state.session;
  }
  function formField(definition, initial = "") {
    const [key, title, kind] = definition, wrapper = node("label", "field"); wrapper.append(uiNode("span", "", title));
    if (isPyrocreteFactorField(key)) wrapper.hidden = true;
    const numeric = kind === "number" || Array.isArray(kind) && numericOptionFields.has(key);
    if (kind === "checkbox") wrapper.classList.add("takeoff-checkbox-field");
    const reviewChoice = key === "confirmation" && title === "Status" && Array.isArray(kind) && JSON.stringify(kind.map(value => Array.isArray(value) ? value[0] : value)) === '["unconfirmed","confirmed"]';
    const control = Array.isArray(kind) ? select([...(reviewChoice ? [] : [["", "Choose…"]]), ...kind.map(value => Array.isArray(value) ? value : [value, value])]) : node(kind === "textarea" ? "textarea" : "input");
    if (Array.isArray(kind)) {
      const choices = control.options || control.children, offset = reviewChoice ? 0 : 1;
      if (!reviewChoice) window.CeasefireI18n.text(choices[0], "Choose…");
      // These enum labels are application-owned; product/section choices and
      // retained custom values remain verbatim source data.
      if (["member_type", "orientation", "surface_basis", "confirmation"].includes(key)) kind.forEach((value, index) => window.CeasefireI18n.text(choices[index + offset], Array.isArray(value) ? value[1] : value));
    }
    if (!Array.isArray(kind) && kind !== "textarea") control.type = ["number", "color", "checkbox"].includes(kind) ? kind : "text";
    if (kind === "number") control.step = "any";
    if (["wall_penetrations", "floor_penetrations"].includes(key)) { control.min = "0"; control.step = "1"; }
    if (key === "layers") { control.min = "1"; control.max = "1000000000000"; control.step = "1"; }
    if (Array.isArray(kind) && initial !== "" && initial != null && !kind.some(value => (Array.isArray(value) ? value[0] : value) === initial)) control.append(option(initial, `${initial} (retained)`));
    control.name = key; control.value = initial ?? ""; if (kind === "checkbox") control.checked = !!initial; control.dataset.field = key; window.CeasefireI18n.attr(control, "aria-label", title); wrapper.append(control);
    if (key === "duct_size") { control.placeholder = "100x100"; control.pattern = ductSizePattern; }
    const field = { wrapper, control, read: () => { if (kind === "checkbox") return control.checked; if (!numeric) return Array.isArray(kind) ? control.value : control.value.trim(); if (control.validity?.badInput) throw new Error(`${title}: enter a valid number.`); if (control.value.trim() === "") { if (key === "layers") throw new Error("Number of layers: enter a positive whole number."); return null; } const value = Number(control.value); if (!Number.isFinite(value)) throw new Error(`${title}: enter a finite number.`); if (["wall_penetrations", "floor_penetrations"].includes(key) && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`${title}: enter a non-negative whole number.`); if (key === "layers" && (!Number.isSafeInteger(value) || value < 1 || value > 1e12)) throw new Error("Number of layers: enter a positive whole number."); return value; } };
    if (key === "section" && !Array.isArray(kind)) sectionSearch(field, initial ?? "");
    return field;
  }
  function sectionSearch(field, initial) {
    const { control, wrapper } = field, host = node("div", "takeoff-section-search"), popup = node("div", "takeoff-section-popup"), list = node("div", "takeoff-section-options"), status = node("p", "takeoff-section-status"), toggle = node("button", "takeoff-section-toggle");
    let committed = String(initial), values = [], loaded = false, query = "", matches = [], active = -1, pendingCommit = false;
    const normalize = value => String(value).toLocaleLowerCase("en-AU").replace(/×/g, "x").replace(/\s/g, "");
    const listId = `takeoff-sections-${uuid()}`;
    control.setAttribute("role", "combobox"); control.setAttribute("aria-autocomplete", "list"); control.setAttribute("aria-haspopup", "listbox"); control.setAttribute("aria-controls", listId); control.setAttribute("aria-expanded", "false"); control.autocomplete = "off";
    list.id = listId; list.setAttribute("role", "listbox"); window.CeasefireI18n.attr(list, "aria-label", "Steel section choices");
    status.setAttribute("role", "status"); popup.hidden = true; popup.append(list, status);
    toggle.type = "button"; toggle.tabIndex = -1; window.CeasefireI18n.attr(toggle, "aria-label", "Show Steel section choices"); toggle.setAttribute("aria-controls", listId); toggle.setAttribute("aria-expanded", "false");
    const arrow = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "aria-hidden": "true", focusable: "false" })) arrow.setAttribute(key, value);
    path.setAttribute("d", "m6 9 6 6 6-6"); arrow.append(path); toggle.append(arrow);
    wrapper.append(host); host.append(control, toggle, popup);
    const close = () => { popup.hidden = true; control.setAttribute("aria-expanded", "false"); toggle.setAttribute("aria-expanded", "false"); control.removeAttribute?.("aria-activedescendant"); active = -1; };
    const setActive = index => {
      active = index;
      [...list.children].forEach((option, position) => { const current = position === index; option.setAttribute("aria-selected", String(current)); option.classList.toggle("active", current); if (current) { control.setAttribute("aria-activedescendant", option.id); option.scrollIntoView?.({ block: "nearest" }); } });
    };
    const choose = value => {
      if (control.disabled || control.readOnly) return;
      pendingCommit = false; committed = value; control.value = value; query = ""; close(); control.focus();
      control.dispatchEvent(new Event("change", { bubbles: true }));
    };
    const render = () => {
      const text = normalize(query), retained = committed && !values.includes(committed) ? [{ value: committed, label: `${committed} (retained)` }] : [];
      const candidates = [...retained, ...values.map(value => ({ value, label: value }))].filter(option => !text || normalize(option.value).includes(text));
      matches = candidates.slice(0, 100); active = -1; control.removeAttribute?.("aria-activedescendant");
      list.replaceChildren(...matches.map((value, index) => {
        const option = node("div", "takeoff-section-option", value.label); option.id = `${listId}-${index}`; option.setAttribute("role", "option"); option.setAttribute("aria-selected", "false"); option.dataset.section = value.value;
        option.addEventListener("pointerdown", event => event.preventDefault()); option.addEventListener("click", event => { event.preventDefault(); choose(value.value); }); return option;
      }));
      window.CeasefireI18n.text(status, !loaded ? "Loading steel sections…" : !candidates.length ? "No matching sections. Refine the search." : candidates.length > matches.length ? "Showing {0} of {1} sections. Type to narrow the list." : "{0} sections", !loaded || !candidates.length ? [] : candidates.length > matches.length ? [matches.length, candidates.length] : [candidates.length]);
    };
    const open = (filter = "") => { if (control.disabled || control.readOnly) return; query = filter; popup.hidden = false; control.setAttribute("aria-expanded", "true"); toggle.setAttribute("aria-expanded", "true"); render(); popup.scrollIntoView?.({ block: "nearest" }); };
    const exact = () => { if (values.includes(control.value)) return control.value; const matches = values.filter(value => normalize(value) === normalize(control.value)); return matches.length === 1 ? matches[0] : undefined; };
    const commitTyped = () => {
      if (control.value === committed) { close(); return true; }
      if (!loaded) { pendingCommit = true; close(); return false; }
      const value = control.value.trim() === "" ? "" : exact();
      if (value === undefined) { control.value = committed; close(); return false; }
      committed = value; control.value = value; close(); return true;
    };
    control.addEventListener("input", () => { pendingCommit = false; open(control.value); });
    control.addEventListener("click", () => { if (popup.hidden) open(); });
    control.addEventListener("keydown", event => {
      if (event.key === "Escape" && !popup.hidden) { event.preventDefault(); event.stopPropagation(); pendingCommit = false; control.value = committed; close(); return; }
      if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
        if (popup.hidden && ["Home", "End"].includes(event.key)) return;
        event.preventDefault(); if (popup.hidden) open(); if (!matches.length) return;
        setActive(event.key === "Home" ? 0 : event.key === "End" ? matches.length - 1 : event.key === "ArrowDown" ? (active + 1) % matches.length : active < 0 ? matches.length - 1 : (active + matches.length - 1) % matches.length); return;
      }
      if (event.key === "Enter" && !popup.hidden) { event.preventDefault(); if (active >= 0) choose(matches[active].value); else if (commitTyped()) control.dispatchEvent(new Event("change", { bubbles: true })); }
    });
    toggle.addEventListener("pointerdown", event => event.preventDefault()); toggle.addEventListener("click", () => { control.focus(); popup.hidden ? open() : close(); });
    host.addEventListener("focusout", event => { if (!host.contains(event.relatedTarget)) { if (!pendingCommit) control.value = committed; close(); } });
    const setLocked = () => { toggle.disabled = !!control.disabled || !!control.readOnly; if (toggle.disabled) close(); };
    field.sectionSearch = { commitTyped, setLocked, setOptions(options) { values = [...new Set(options.map(String))]; loaded = true; setLocked(); if (pendingCommit) { pendingCommit = false; if (commitTyped()) field.sectionSearch.onChange?.(); } else if (!popup.hidden) render(); }, close };
    control.addEventListener("change", () => { if (commitTyped()) field.sectionSearch.onChange?.(); });
    field.read = () => { if (control.value === committed) return committed; const value = control.value.trim() === "" ? "" : exact(); if (value === undefined) throw new Error("Steel section: choose an exact section from the list."); committed = value; control.value = value; return value; };
  }
  function appearanceField(definition, initial) {
    if (definition[0] === "stroke_enabled") initial = initial !== false;
    const key = definition[0], field = formField(definition, key === "opacity" ? initial * 100 : initial);
    if (["stroke_width", "marker_size", "opacity"].includes(key)) {
      field.control.min = "1"; field.control.max = "100"; field.control.step = "any"; field.control.required = true;
      const read = field.read, retained = String(field.control.value);
      field.read = () => {
        // Historical values outside today's editing range are retained verbatim.
        if (String(field.control.value) === retained) return initial;
        const value = read();
        if (!(value >= 1 && value <= 100)) throw new Error(`${definition[1]}: enter a value from 1 to 100.`);
        return key === "opacity" ? value / 100 : value;
      };
    }
    return field;
  }
  function appendAppearanceFields(container, fields) {
    const group = node("div", "takeoff-appearance-fields");
    const ordered = (type, keys) => fields.filter(field => field.control.type === type).sort((a, b) => keys.indexOf(a.control.name) - keys.indexOf(b.control.name));
    const left = [...ordered("color", ["stroke_color", "fill_color", "font_color"]), ...fields.filter(field => !["color", "number", "checkbox"].includes(field.control.type))];
    const right = ordered("number", ["stroke_width", "opacity", "font_size", "marker_size"]);
    // Keep the same controls and listeners, with row-wise keyboard navigation.
    // Empty cells retain the left/right columns when an editor has fewer colours.
    for (let row = 0; row < Math.max(left.length, right.length); row++) {
      for (const column of [left, right]) {
        const wrapper = column[row]?.wrapper || node("div", "takeoff-appearance-gap");
        if (!column[row]) wrapper.setAttribute("aria-hidden", "true");
        group.append(wrapper);
      }
    }
    for (const field of fields.filter(field => field.control.type === "checkbox")) group.append(field.wrapper);
    container.append(group);
  }
  async function ask(title, definitions, detail = "", action = "Apply", setup, splitFields = false) {
    if (state.modal) throw new Error("Finish the current review first.");
    setModal(true); const sessionId = state.session?.session_id;
    const dialog = node("dialog", "takeoff-dialog"), form = node("form"); form.method = "dialog";
    const heading = uiNode("h2", "", title); heading.id = `takeoff-dialog-${uuid()}`; dialog.setAttribute("aria-labelledby", heading.id); form.append(heading);
    if (detail) form.append(uiNode("p", "helper", detail));
    const controls = definitions.map(def => { const field = formField(def, def[3]); if (def[4]) field.control.required = true; form.append(field.wrapper); return field; });
    if (splitFields) {
      const common = controls.filter(field => !isPyrocreteFactorField(field.control.name));
      const choices = common.filter(field => field.control.name !== "section" && (field.control.tagName === "SELECT" || field.control.getAttribute("role") === "combobox"));
      const entries = common.filter(field => !choices.includes(field));
      const section = entries.find(field => field.control.name === "section"), mark = entries.find(field => field.control.name === "mark");
      if (section && mark) { entries.splice(entries.indexOf(section), 1); entries.splice(entries.indexOf(mark) + 1, 0, section); }
      if (choices.length) {
        dialog.classList.add("takeoff-dialog-columns");
        const grid = node("div", "takeoff-entry-grid");
        for (let row = 0; row < Math.max(entries.length, choices.length); row++) {
          for (const column of [entries, choices]) {
            const field = column[row]?.wrapper || node("div", "takeoff-entry-gap");
            if (!column[row]) field.setAttribute("aria-hidden", "true");
            grid.append(field);
          }
        }
        const factor = controls.find(field => field.control.name === "factor");
        const basis = controls.find(field => field.control.name === "input_method");
        if (factor && basis) grid.append(basis.wrapper, factor.wrapper);
        form.append(grid);
      }
    }
    const actions = node("div", "actions"), cancel = uiNode("button", "button secondary", "Cancel"), apply = uiNode("button", "button primary", action); cancel.type = "button"; cancel.addEventListener("click", () => dialog.close("cancel")); apply.type = "submit"; apply.value = "confirm"; actions.append(cancel, apply); form.append(actions); dialog.append(form); document.body.append(dialog);
    try {
      // Show the form immediately. Exact calculator choices load separately;
      // submission stays disabled until their current request has completed.
      let setupError = null, readinessManaged = false;
      apply.disabled = !!setup;
      const accepted = await new Promise(resolve => {
        dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
        dialog.showModal();
        if (setup) Promise.resolve().then(() => setup(controls, ready => { readinessManaged = true; if (dialog.open) apply.disabled = !ready; })).then(() => { if (dialog.open && !readinessManaged) apply.disabled = false; }).catch(error => { if (dialog.open) { setupError = error; dialog.close("setup-error"); } });
      });
      if (setupError) throw setupError;
      const result = accepted ? Object.fromEntries(controls.filter(field => !field.wrapper.hidden || !isPyrocreteFactorField(field.control.name)).map(field => [field.control.name, field.read()])) : null;
      if (result && sessionId !== state.session?.session_id) throw new Error("The project changed during review. Repeat the action.");
      return result;
    } finally { setModal(false); dialog.remove(); }
  }
  async function confirm(title, detail, action) { return (await ask(title, [], detail, action)) !== null; }
  function syncToolShortcuts() {
    const registry = window.CeasefireTakeoffShortcuts, tools = state.ui?.tools;
    if (!registry || !tools) return {};
    const drawingOnly = state.mode === "physical" || isArea();
    const controls = { ...tools, trace: drawingOnly ? tools.pdfTrace : tools.trace, count: drawingOnly ? tools.pdfCount : state.mode === "steel" ? tools.countLength : tools.count, callout: state.mode === "physical" ? tools.count : tools.callout,
      measure: tools["graphic-measure"], polygon: isArea() ? tools.polygon : tools["graphic-area"], exclusion: isArea() ? tools.exclusion : tools["graphic-area-exclusion"] };
    for (const name of Object.keys(registry.actions)) registry.decorate(controls[name], name);
    return controls;
  }
  function build() {
    if (state.ui) return;
    const root = $("takeoffs-workspace"); if (!root) return;
    const ui = state.ui = { root };
    state.drawingFonts ||= loadDrawingFonts().then(() => { if (state.viewport) renderOverlay(); });
    ui.title = uiNode("h1", "takeoff-workspace-title workspace-title-accent", "Steel");
    ui.documentMenu = registerDocumentMenu();
    ui.physicalDocumentHost = node("div", "takeoff-physical-document-host"); ui.physicalDocumentHost.hidden = true;
    const headingActions = node("div", "actions takeoff-document-tools"); headingActions.append(ui.documentMenu.root, ui.physicalDocumentHost, buildPDFToolsMenu());
    const headingCopy = node("div", "takeoff-heading-copy");
    headingCopy.append(ui.title);
    ui.heading = node("div", "takeoff-workspace-heading"); ui.heading.append(headingCopy, headingActions);
    ui.message = node("div", "message"); ui.message.id = "takeoff-message"; ui.message.hidden = true;
    ui.messageSlot = node("div", "takeoff-message-slot"); ui.messageSlot.append(ui.message);
    // A deliberate window resize may release retired space; never do so in
    // the middle of a captured drawing gesture.
    window.addEventListener?.("resize", () => { if (ui.message.hidden && !state.gesture) releaseMessageSpace(); });
    const toolbar = node("div", "takeoff-toolbar takeoff-tool-rail"); ui.toolRail = toolbar; toolbar.setAttribute("role", "toolbar"); window.CeasefireI18n.attr(toolbar, "aria-label", "Drawing tools"); toolbar.setAttribute("aria-orientation", "vertical");
    const markupRail = node("aside", "takeoff-toolbar takeoff-markup-rail"); ui.markupRail = markupRail; markupRail.setAttribute("role", "toolbar"); window.CeasefireI18n.attr(markupRail, "aria-label", "PDF markup tools"); markupRail.setAttribute("aria-orientation", "vertical");
    ui.upload = node("input"); ui.upload.type = "file"; ui.upload.accept = ".pdf,application/pdf"; ui.upload.multiple = true; ui.upload.hidden = true; ui.upload.id = "takeoff-upload";
    ui.upload.addEventListener("change", () => { const files = [...ui.upload.files]; ui.upload.value = ""; void safely(() => upload(files)); });
    toolbar.append(uiButton("Upload PDFs", () => { if (!state.busy) ui.upload.click(); }, "button primary"), ui.upload);
    ui.tools = {};
    for (const [tool, title] of [["select", "Select"], ["pan", "Pan"], ["settings", "Settings"], ["viewport", "Viewport"], ["calibrate", "Calibrate"], ["trace", "Trace length"], ["count", "Count"], ["countLength", "Count steel lengths"], ["polygon", "Trace surface"], ["exclusion", "Add exclusion"], ["measure", "Length"]]) { const el = uiButton(title, () => tool === "count" ? activateCountTool() : tool === "countLength" ? toggleDrawingTool("count") : tool === "exclusion" ? startExclusion() : tool === "settings" ? toggleSettings() : tool === "viewport" ? toggleViewportPanel() : toggleDrawingTool(tool)); if (!["viewport", "settings"].includes(tool)) el.dataset.tool = tool === "countLength" ? "count" : tool; else { el.setAttribute("aria-expanded", "false"); el.setAttribute("aria-controls", tool === "settings" ? "takeoff-markup-settings" : "takeoff-viewports"); } ui.tools[tool] = el; toolbar.append(el); }
    ui.countAnchor = node("div", "takeoff-count-anchor"); ui.tools.count.after(ui.countAnchor); ui.countAnchor.append(ui.tools.count);
    for (const [key, title, asset, action] of [["markups", "Markups", "takeoff-colour-wheel.png", toggleThicknessColours], ["legend", "Legend", "takeoff-legend.png", toggleLegend]]) {
      const control = uiButton(title, action), image = node("img"); image.src = `/icons/${asset}`; image.alt = ""; image.setAttribute("aria-hidden", "true"); image.width = 28; image.height = 28;
      control.classList.add("icon-only", "takeoff-icon-button"); control.replaceChildren(image); window.CeasefireI18n.attr(control, "aria-label", title); window.CeasefireI18n.attr(control, "title", title); control.setAttribute("aria-pressed", "false"); ui.tools[key] = control;
    }
    ui.presentationTools = node("div", "takeoff-toolbar takeoff-presentation-tools");
    ui.presentationTools.setAttribute("role", "group"); window.CeasefireI18n.attr(ui.presentationTools, "aria-label", "Colour and legend controls");
    ui.presentationTools.append(ui.tools.markups, ui.tools.legend);
    if (X && graphicsUI) {
      const measure = uiButton("Measure", () => graphicsUI.activate("measure")); measure.dataset.tool = "graphic-measure";
      const measureIcon = node("img", "takeoff-measure-icon"); measureIcon.src = "/icons/takeoff-measure.png"; measureIcon.alt = ""; measureIcon.setAttribute("aria-hidden", "true"); measureIcon.width = 28; measureIcon.height = 28;
      measure.classList.add("icon-only", "takeoff-icon-button", "takeoff-graphic-tool"); measure.replaceChildren(measureIcon);
      window.CeasefireI18n.attr(measure, "aria-label", "Measure"); window.CeasefireI18n.attr(measure, "title", "Measure length on the PDF"); ui.tools["graphic-measure"] = measure;
      ui.tools.viewport.after(measure);
      ui.tools.pdfTrace = uiButton("Trace length", () => graphicsUI.activate("measure"));
      ui.tools.pdfTrace.dataset.tool = "graphic-measure";
      ui.tools.pdfCount = uiButton("Count steel lengths", () => toggleDrawingTool("pdf-count"));
      window.CeasefireI18n.attr(ui.tools.pdfCount, "aria-label", "Count"); window.CeasefireI18n.attr(ui.tools.pdfCount, "title", "Count");
      ui.tools.pdfCount.dataset.tool = "pdf-count";
      measure.after(ui.tools.pdfTrace, ui.tools.pdfCount);
      for (const [kind, label] of [["area", "Area"], ["area-exclusion", "Area exclusion"]]) {
        const control = uiButton(kind === "area" ? "Trace surface" : "Add exclusion", () => graphicsUI.activate(kind)); control.dataset.tool = `graphic-${kind}`;
        control.classList.add("icon-only", "takeoff-icon-button", "takeoff-graphic-tool");
        window.CeasefireI18n.attr(control, "aria-label", label); window.CeasefireI18n.attr(control, "title", label); ui.tools[`graphic-${kind}`] = control; toolbar.append(control);
      }
    }
    const visibility = uiButton("Visibility", () => { state.markupsHidden = !state.markupsHidden; visibility.setAttribute("aria-pressed", String(state.markupsHidden)); renderOverlay(); });
    const eye = node("img"); eye.src = "/icons/takeoff-visibility.png"; eye.alt = ""; eye.width = 24; eye.height = 24;
    visibility.replaceChildren(eye); visibility.classList.add("icon-only", "takeoff-icon-button", "takeoff-visibility-button"); window.CeasefireI18n.attr(visibility, "aria-label", "Visibility"); window.CeasefireI18n.attr(visibility, "title", "Visibility: show or hide all markups; double-click restores individually hidden items"); visibility.setAttribute("aria-pressed", "false");
    visibility.addEventListener("dblclick", event => {
      event.preventDefault(); state.hidden.clear(); state.annotationHidden?.clear(); state.signatureHidden?.clear(); state.graphicHidden?.clear();
      state.physicalHidden.clear(); state.physicalUI?.restoreHidden?.(); state.markupsHidden = false; visibility.setAttribute("aria-pressed", "false");
      renderRegister(); renderSettingsPanel(); renderOverlay(); message("Restored individually hidden drawing items.");
    });
    ui.tools.visibility = visibility; ui.tools.settings.after(visibility);
    ui.tools.callout = uiButton("Call-out", () => toggleDrawingTool("callout")); ui.tools.callout.dataset.tool = "callout";
    const calloutIcon = node("img"); calloutIcon.src = "/icons/takeoff-callout.png"; calloutIcon.alt = ""; calloutIcon.width = 25; calloutIcon.height = 25; calloutIcon.setAttribute("aria-hidden", "true");
    ui.tools.callout.classList.add("icon-only", "takeoff-icon-button"); ui.tools.callout.replaceChildren(calloutIcon); window.CeasefireI18n.attr(ui.tools.callout, "aria-label", "Call-out"); window.CeasefireI18n.attr(ui.tools.callout, "title", "Call-out"); markupRail.append(ui.tools.callout);
    ui.tools.signature = uiButton("Signatures", armSignature); ui.tools.signature.dataset.tool = "signature"; markupRail.append(ui.tools.signature);
    if (X && graphicsUI) for (const kind of ["cloud", "textbox", "stamp", "polyline", "arrow", "rectangle", "circle", "polygon"]) {
      const control = uiButton(X.labels[kind], () => graphicsUI.activate(kind)); control.classList.add("icon-only", "takeoff-icon-button", "takeoff-graphic-tool"); control.dataset.tool = `graphic-${kind}`; control.replaceChildren(X.icon(kind)); window.CeasefireI18n.attr(control, "title", X.labels[kind]); window.CeasefireI18n.attr(control, "aria-label", X.labels[kind]); ui.tools[`graphic-${kind}`] = control; markupRail.append(control);
    }
    const scaleAnchor = node("div", "takeoff-scale-anchor"); ui.scaleToggle = uiButton("Scale", () => toggleScaleControls()); ui.scaleToggle.setAttribute("aria-expanded", "false"); ui.scaleToggle.setAttribute("aria-controls", "takeoff-scale-controls"); ui.scaleToggle.setAttribute("aria-describedby", "takeoff-active-scale");
    ui.scaleStatus = uiNode("span", "takeoff-active-scale", "No Scale Selected"); ui.scaleStatus.id = "takeoff-active-scale"; scaleAnchor.append(ui.scaleToggle, ui.scaleStatus); ui.scaleAnchor = scaleAnchor;
    ui.drawingPdf = uiButton("Download PDF", () => downloadTakeoff("marked-pdf"));
    ui.calibration = uiSelect([["", "No Scale Selected"]], async value => { await chooseCalibration(value); toggleScaleControls(false); }); ui.calibration.id = "takeoff-calibration"; window.CeasefireI18n.attr(ui.calibration, "aria-label", "Drawing calibration"); ui.editCalibration = uiButton("Edit calibration", editCalibration);
    const navigation = node("div", "takeoff-navigation"); ui.navigation = navigation; navigation.setAttribute("role", "group"); window.CeasefireI18n.attr(navigation, "aria-label", "Drawing navigation");
    const documentControls = node("div", "takeoff-navigation-group takeoff-document-controls takeoff-source-documents"); window.CeasefireI18n.attr(documentControls, "aria-label", "Source documents");
    ui.documentSelect = select([], async value => { try { if (value && value !== state.document) await navigateDocument(value); } finally { ui.documentSelect.value = state.document || ""; } }); window.CeasefireI18n.attr(ui.documentSelect, "aria-label", "Drawing document");
    const sourceLabel = uiNode("label", "sr-only", "Source documents"); sourceLabel.htmlFor = "takeoff-document-select"; ui.documentSelect.id = "takeoff-document-select";
    ui.removeDocument = uiButton("Remove document", removeDocument); documentControls.append(sourceLabel, ui.documentSelect, ui.removeDocument); navigation.append(documentControls);
    const pageControls = ui.pageControls = node("div", "takeoff-toolbar takeoff-viewer-controls takeoff-page-controls"); pageControls.setAttribute("role", "group"); window.CeasefireI18n.attr(pageControls, "aria-label", "Page and zoom controls");
    const pageNavigation = node("div", "takeoff-page-navigation"); pageNavigation.setAttribute("role", "group"); window.CeasefireI18n.attr(pageNavigation, "aria-label", "Page navigation");
    const previousPage = uiButton("‹ Page", () => navigatePage(state.page - 1)); window.CeasefireI18n.attr(previousPage, "title", "Previous page (Ctrl+Left)"); previousPage.setAttribute("aria-keyshortcuts", "Control+ArrowLeft");
    pageNavigation.append(uiButton("First page", () => navigatePage(1)), previousPage);
    ui.page = node("input", "takeoff-page-input"); ui.page.type = "number"; ui.page.min = "1"; ui.page.step = "1"; ui.page.value = "1"; window.CeasefireI18n.attr(ui.page, "aria-label", "Page number"); ui.page.addEventListener("change", () => void safely(() => navigatePage(Number(ui.page.value))));
    const nextPage = uiButton("Page ›", () => navigatePage(state.page + 1)); window.CeasefireI18n.attr(nextPage, "title", "Next page (Ctrl+Right)"); nextPage.setAttribute("aria-keyshortcuts", "Control+ArrowRight");
    ui.pageCount = node("span", "helper", "/ 0"); pageNavigation.append(ui.page, ui.pageCount, nextPage, uiButton("Last page", () => navigatePage(currentDocument()?.pages.length || 1)));
    ui.tools.text = uiButton("Select PDF text", () => setTool("text")); ui.tools.text.dataset.tool = "text";
    ui.rotate = uiButton("Rotate page", rotatePage); window.CeasefireI18n.attr(ui.rotate, "title", "Rotate page right (Ctrl+Down); left (Ctrl+Up)"); ui.rotate.setAttribute("aria-keyshortcuts", "Control+ArrowDown Control+ArrowUp"); window.CeasefireI18n.attr(ui.rotate, "aria-description", "Rotate the displayed page 90 degrees clockwise. Original measurements stay unchanged.");
    const fit = uiButton("Fit page", () => fitPage(true)); window.CeasefireI18n.attr(fit, "title", "Fit page (Ctrl+0)"); fit.setAttribute("aria-keyshortcuts", "Control+0");
    const zoomOut = button("−", () => zoomBy(1 / 1.25)), zoomIn = button("+", () => zoomBy(1.25)); window.CeasefireI18n.attr(zoomOut, "title", "Zoom out (Ctrl+-)"); window.CeasefireI18n.attr(zoomIn, "title", "Zoom in (Ctrl++)"); zoomOut.setAttribute("aria-keyshortcuts", "Control+-"); zoomIn.setAttribute("aria-keyshortcuts", "Control+Plus");
    pageControls.append(pageNavigation, ui.tools.select, ui.tools.pan, ui.tools.text, zoomOut, zoomIn, fit, ui.rotate);
    ui.zoom = node("span", "helper", "100%"); pageControls.append(ui.zoom);
    ui.search = node("input"); ui.search.type = "search"; ui.search.maxLength = 200; window.CeasefireI18n.attr(ui.search, "placeholder", "Search PDF text…"); window.CeasefireI18n.attr(ui.search, "aria-label", "Search original document text"); ui.search.setAttribute("aria-controls", "takeoff-text-search-results"); ui.search.setAttribute("aria-expanded", "false");
    ui.search.addEventListener("input", scheduleSearch); ui.search.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); void safely(runSearch); } else if (event.key === "ArrowDown" && state.searchHits.length) { event.preventDefault(); showSearchResults(); ui.searchResults.querySelector("button")?.focus(); } else if (event.key === "Escape") hideSearchResults(); });
    ui.search.addEventListener("pointerdown", () => { if (state.searchHits.length || state.searchToken && !state.searchComplete) showSearchResults(); });
    const searchControls = node("div", "takeoff-toolbar takeoff-search-controls"); searchControls.setAttribute("role", "search"); window.CeasefireI18n.attr(searchControls, "aria-label", "Drawing search"); ui.searchScope = uiSelect([["document", "This document"], ["all", "All documents"]], () => scheduleSearch()); window.CeasefireI18n.attr(ui.searchScope, "aria-label", "Text search scope");
    const searchAnchor = ui.searchAnchor = node("div", "takeoff-search-anchor"); ui.searchResults = node("div", "takeoff-search-results"); ui.searchResults.id = "takeoff-text-search-results"; ui.searchResults.hidden = true; ui.searchResults.setAttribute("role", "region"); window.CeasefireI18n.attr(ui.searchResults, "aria-label", "PDF text search results");
    ui.searchResults.addEventListener("keydown", event => { const buttons = [...ui.searchResults.querySelectorAll("button")], index = buttons.indexOf(document.activeElement); if (["ArrowDown", "ArrowUp"].includes(event.key) && buttons.length) { event.preventDefault(); buttons[(index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length].focus(); } else if (event.key === "Escape") { event.preventDefault(); hideSearchResults(); ui.search.focus(); } });
    ui.searchOcr = node("input"); ui.searchOcr.type = "checkbox"; ui.searchOcr.checked = true; ui.searchOcr.addEventListener("change", () => scheduleSearch());
    const ocrOption = node("label", "takeoff-search-ocr"); window.CeasefireI18n.attr(ocrOption, "title", "Recognize drawing labels locally. Results are approximate; recognition may take up to 60 seconds per page and covers at most eight pages per search."); ocrOption.append(ui.searchOcr, uiNode("span", "", "Include drawing labels"));
    searchAnchor.append(ui.search, ui.searchResults); searchControls.append(searchAnchor, ui.searchScope, ocrOption, uiButton("Search", runSearch), uiButton("Stop search", () => cancelSearch(true, "Search stopped; input, results and highlights cleared.")));
    installDrawingSearchTools(searchControls);
    document.addEventListener("pointerdown", event => { if (state.active && !searchControls.contains(event.target)) hideSearchResults(); }, { capture: true });
    const viewerTop = ui.viewerTop = node("div", "takeoff-toolbar takeoff-viewer-controls takeoff-viewer-top"); viewerTop.append(scaleAnchor, navigation, searchControls);
    const scaleControls = ui.scaleControls = node("div", "takeoff-toolbar takeoff-scale-controls"); scaleControls.id = "takeoff-scale-controls"; scaleControls.hidden = true; scaleControls.setAttribute("role", "group"); window.CeasefireI18n.attr(scaleControls, "aria-label", "Drawing scale"); scaleControls.append(ui.calibration, ui.tools.calibrate, ui.editCalibration); scaleAnchor.append(scaleControls);
    scaleControls.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); toggleScaleControls(false); ui.scaleToggle.focus(); } });
    ui.progress = node("p", "takeoff-progress"); ui.progress.setAttribute("role", "status"); ui.physicalOverlayStatus = node("p", "helper"); ui.physicalOverlayStatus.hidden = true;
    const workspace = node("div", "takeoff-workspace-split"); ui.workspace = workspace;
    const layout = node("div", "takeoff-drawing-layout"); ui.layout = layout; const drawingPane = node("div", "takeoff-drawing-pane"); ui.drawingPane = drawingPane;
    ui.viewport = node("div", "takeoff-viewport"); ui.viewport.id = "takeoff-viewport"; ui.viewport.tabIndex = 0; ui.viewport.dataset.scrollActive = "false"; window.CeasefireI18n.attr(ui.viewport, "aria-label", "Drawing. Click or focus to scroll inside; Escape releases page scrolling. Drag a selected control point to recalculate, or remove it with Control+Z. Right-click a markup to delete it.");
    ui.pageWrap = node("div", "takeoff-page"); ui.pageWrap.hidden = true; ui.canvas = node("canvas"); window.CeasefireI18n.attr(ui.canvas, "aria-label", "Original PDF page"); ui.overlay = document.createElementNS("http://www.w3.org/2000/svg", "svg"); ui.overlay.classList.add("takeoff-overlay"); window.CeasefireI18n.attr(ui.overlay, "aria-label", "Takeoff markups");
    ui.pageWrap.append(ui.canvas, ui.overlay); ui.panSpace = node("div", "takeoff-pan-space"); ui.panSpace.append(ui.pageWrap); ui.empty = node("div", "takeoff-empty"); ui.empty.append(uiNode("strong", "", "Your drawing workspace"), uiNode("p", "", "Upload the original PDFs, choose a scale or calibrate a known distance, then trace each physical object. Edit and confirm items in the register before adding them to a schedule.")); ui.viewport.append(ui.panSpace, ui.empty);
    ui.viewportPanel = node("aside", "takeoff-viewports"); ui.viewportPanel.id = "takeoff-viewports"; ui.viewportPanel.hidden = true; window.CeasefireI18n.attr(ui.viewportPanel, "aria-label", "Viewports");
    ui.settingsPanel = node("aside", "takeoff-markup-settings"); ui.settingsPanel.id = "takeoff-markup-settings"; ui.settingsPanel.hidden = true; window.CeasefireI18n.attr(ui.settingsPanel, "aria-label", "Markup settings");
    ui.physicalDetails = node("div", "takeoff-physical-details"); ui.physicalDetails.id = "takeoff-physical-details"; ui.physicalDetails.hidden = true;
    ui.physicalDetails.append(uiButton("Close Item Details", () => setPhysicalDetailsOpen(false), "button secondary", "Close settings"));
    layout.append(toolbar, ui.viewportPanel, ui.settingsPanel, ui.physicalDetails, drawingPane, markupRail);
    const register = ui.register = node("section", "takeoff-register");
    const heading = ui.registerHeading = node("div", "section-heading");
    ui.registerTitle = uiNode("h2", "", "STEEL");
    ui.status = node("span", "status-label");
    ui.status.hidden = true;
    ui.registerLayout = uiSelect([["below", "Register below drawing"], ["beside", "Register beside drawing"]], value => {
      workspace.classList.toggle("beside", value === "beside");
      ui.registerResize?.refresh();
    });
    window.CeasefireI18n.attr(ui.registerLayout, "aria-label", "Register position");
    heading.append(ui.registerTitle, ui.status, ui.registerLayout); register.append(heading);
    const controls = node("div", "takeoff-register-controls"); ui.filter = node("input"); ui.filter.type = "search"; window.CeasefireI18n.attr(ui.filter, "placeholder", "Filter register…"); window.CeasefireI18n.attr(ui.filter, "aria-label", "Filter register"); ui.filter.addEventListener("input", () => { state.filter = ui.filter.value.toLowerCase(); state.offset = 0; renderRegister(); renderOverlay(); });
    ui.statusFilter = uiSelect([["", "All statuses"], ["unconfirmed", "Draft"], ["confirmed", "Approved"]], () => { renderRegister(); renderOverlay(); }); window.CeasefireI18n.attr(ui.statusFilter, "aria-label", "Filter status");
    ui.sort = uiSelect([["mark", "Sort: Mark"], ["level", "Sort: Level"], ["length", "Sort: Length"], ["state", "Sort: Status"]], value => { state.sort = value; renderRegister(); }); window.CeasefireI18n.attr(ui.sort, "aria-label", "Sort register");
    ui.group = uiSelect([["", "No grouping"], ["level", "Group by level"], ["group", "Group by label"], ["state", "Group by confirmation"]], value => { state.group = value; renderRegister(); }); window.CeasefireI18n.attr(ui.group, "aria-label", "Group register");
    ui.selectFiltered = uiButton("Select filtered items", async () => {
      if (!await discardEditor()) return;
      const list = visibleItems(), deselect = list.length > 0 && list.every(item => state.selected.has(item.id));
      for (const item of list) { deselect ? state.selected.delete(item.id) : state.selected.add(item.id); state.countSelection.delete(item.id); }
      renderSelection();
    });
    ui.selectFiltered.setAttribute("aria-pressed", "false");
    const showDeleted = node("label", "takeoff-check"), deletedCheck = node("input"); deletedCheck.type = "checkbox"; deletedCheck.checked = false;
    window.CeasefireI18n.attr(deletedCheck, "aria-label", "Show deleted records");
    deletedCheck.addEventListener("change", () => { state.showDeleted = deletedCheck.checked; state.deletedOffset = 0; renderRegister(); });
    showDeleted.append(deletedCheck, uiNode("span", "", "Show deleted records")); ui.showDeleted = deletedCheck;
    ui.registerExtraControls = [ui.statusFilter, ui.sort, ui.group, ui.selectFiltered, uiButton("Undo last edit", () => undoLastEdit()), showDeleted];
    controls.append(ui.filter, ...ui.registerExtraControls);
    ui.bulk = node("div", "takeoff-bulk"); ui.bulk.hidden = true; ui.selectionCount = node("strong"); ui.bulkField = select([]); window.CeasefireI18n.attr(ui.bulkField, "aria-label", "Bulk edit field"); ui.bulkValue = node("input"); window.CeasefireI18n.attr(ui.bulkValue, "aria-label", "Bulk edit value"); window.CeasefireI18n.attr(ui.bulkValue, "placeholder", "New value (blank clears)");
    ui.bulk.append(ui.selectionCount, ui.bulkField, ui.bulkValue, uiButton("Apply to selected", bulkEdit), uiButton("Confirm", confirmSelected), uiButton("Unconfirm", () => selectedCommand("unconfirm_items")), uiButton("Delete", deleteSelected));
    // Historical operations remain available to integrations, outside this toolbar.
    ui.split = uiButton("Split", splitSelected); ui.merge = uiButton("Merge", mergeSelected);
    const exports = node("div", "takeoff-register-controls"); ui.target = uiSelect(steelTargets, refreshRegisterOptions); window.CeasefireI18n.attr(ui.target, "aria-label", "Destination schedule");
    ui.transferControls = [ui.target, uiButton("Preview transfer", () => transfer(false)), uiButton("Update linked rows", () => transfer(true)), uiButton("Detach links", detachSelected)];
    ui.areaNotice = uiNode("p", "helper takeoff-area-notice", "Area records export as m². Existing steel and duct calculators do not accept surface areas. Split/merge is unavailable for surfaces; group separate physical surfaces without changing their identities.");
    exports.append(...ui.transferControls, ui.areaNotice);
    ui.tableWrap = node("div", "takeoff-register-table"); ui.pagination = node("div", "takeoff-register-controls"); ui.deletedRecords = node("section", "takeoff-deleted-records"); ui.deletedRecords.hidden = true; register.append(controls, ui.bulk, exports, ui.tableWrap, ui.pagination, ui.deletedRecords);
    ui.physicalContainer = node("div", "takeoff-physical-container"); ui.physicalContainer.hidden = true;
    ui.controlStatus = node("p", "helper takeoff-control-status"); ui.controlStatus.hidden = true; ui.controlStatus.setAttribute("role", "status");
    const bottomControls = node("div", "takeoff-viewer-bottom"); bottomControls.append(pageControls, ui.presentationTools);
    const viewer = node("div", "takeoff-viewer"); viewer.append(ui.viewport, viewerTop, bottomControls);
    drawingPane.append(viewer, ui.progress, ui.controlStatus, ui.physicalOverlayStatus);
    const registerPane = node("div", "takeoff-register-pane"); registerPane.id = "takeoff-register-pane";
    registerPane.append(register, ui.physicalContainer);
    workspace.append(layout, registerPane); root.append(ui.messageSlot, workspace);
    ui.registerResize = window.CeasefireTakeoffPaneResize?.mountRegister(workspace, registerPane);
    const pages = $("takeoff-pages");
    if (pages?.parentNode) pages.parentNode.insertBefore(ui.heading, pages);
    else root.prepend(ui.heading);
    ui.paneResize = window.CeasefireTakeoffPaneResize?.mount(layout, [ui.viewportPanel, ui.settingsPanel, ui.physicalDetails]);
    const alignHeading = () => {
      if (ui.headingInsetFrame) return;
      ui.headingInsetFrame = requestAnimationFrame(() => {
        ui.headingInsetFrame = null;
        if (!root.isConnected || !ui.viewport.getClientRects().length) return;
        const workspaceBox = workspace.getBoundingClientRect(), drawingBox = ui.viewport.getBoundingClientRect();
        const inset = getComputedStyle(root).direction === "rtl" ? workspaceBox.right - drawingBox.right : drawingBox.left - workspaceBox.left;
        const value = `${Math.max(0, Math.round(inset * 100) / 100)}px`;
        if (root.style.getPropertyValue("--takeoff-heading-inset") !== value) root.style.setProperty("--takeoff-heading-inset", value);
      });
    };
    if (typeof ResizeObserver === "function") {
      ui.topControlsObserver = new ResizeObserver(() => {
        layout.style.setProperty("--takeoff-top-controls-height", `${viewerTop.offsetHeight}px`);
        layout.style.setProperty("--takeoff-rendered-viewer-height", `${viewer.offsetHeight}px`);
      });
      ui.topControlsObserver.observe(viewerTop);
      ui.topControlsObserver.observe(viewer);
      ui.headingInsetObserver = new ResizeObserver(alignHeading);
      for (const element of [workspace, layout, ui.viewport]) ui.headingInsetObserver.observe(element);
    }
    if (typeof MutationObserver === "function") {
      ui.headingInsetChanges = new MutationObserver(alignHeading);
      ui.headingInsetChanges.observe(layout, { attributes: true, subtree: true, attributeFilter: ["hidden", "class"] });
      ui.headingInsetChanges.observe(document.documentElement, { attributes: true, attributeFilter: ["dir"] });
    }
    alignHeading();
    viewer.addEventListener("keydown", event => {
      const blocked = !state.active || state.busy || state.modal || state.countFinishing || state.physicalPlacing || state.navigationBusy || !state.viewport || !!document.querySelector?.("dialog[open], [role=dialog][aria-modal=true]");
      if (window.CeasefireTakeoffShortcuts?.dispatchViewer(event, {
        rotateLeft: () => void safely(() => rotatePage(-1)), rotateRight: () => void safely(() => rotatePage(1)),
        previousPage: state.page > 1 ? () => void safely(() => navigatePage(state.page - 1)) : null,
        nextPage: state.page < (currentDocument()?.pages.length || 1) ? () => void safely(() => navigatePage(state.page + 1)) : null,
        zoomOut: () => void safely(() => zoomBy(1 / 1.25)), zoomIn: () => void safely(() => zoomBy(1.25)),
      }, blocked)) return;
      if (event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.key === "0" && !event.target?.isContentEditable && !event.target?.closest?.("input,textarea,select,[contenteditable=true]")) {
        event.preventDefault(); event.stopPropagation(); if (!state.busy && !state.modal && state.viewport) void safely(() => fitPage(true));
      }
    }, { capture: true });
    syncToolShortcuts();
    layout.addEventListener("keydown", event => {
      window.CeasefireTakeoffShortcuts?.dispatch(event, syncToolShortcuts(), !state.active || state.busy || state.modal || state.countFinishing || state.physicalPlacing || state.navigationBusy || !!document.querySelector?.("dialog[open], [role=dialog][aria-modal=true]"));
    }, { capture: true });
    ui.viewport.addEventListener("pointerdown", activatePlan, { capture: true }); ui.viewport.addEventListener("focusin", activatePlan);
    bindCountSettingsDismissal(ui);
    ui.overlay.addEventListener("click", drawingPointer); ui.viewport.addEventListener("pointerdown", beginPan); ui.overlay.addEventListener("pointerdown", event => void safely(() => beginSelectionGesture(event)));
    ui.overlay.addEventListener("click", event => { if (graphicsUI?.isTool()) { event.stopImmediatePropagation(); void safely(() => graphicsUI.point(event)); } else if (state.tool === "signature") { event.stopImmediatePropagation(); drawingPointer(event); } }, { capture: true });
    ui.overlay.addEventListener("dblclick", event => void safely(() => finishTraceFromDoubleClick(event)));
    ui.overlay.addEventListener("pointerdown", event => { void safely(() => { if (initialPagesUI?.begin(event)) return; graphicsUI?.beginStampBox?.(event); }); }, { capture: true });
    ui.viewport.addEventListener("contextmenu", planContextMenu, { capture: true });
    ui.overlay.addEventListener("pointermove", tracePointerMove);
    ui.viewport.addEventListener("pointermove", event => { state.pastePointer = { key: pageDisplayKey(), client: [event.clientX, event.clientY] }; });
    ui.viewport.addEventListener("pointerleave", () => { state.pastePointer = null; });
    ui.overlay.addEventListener("pointerleave", () => { if (state.traceCursor && !state.gesture) { state.traceCursor = null; renderOverlay(); } });
    ui.viewport.addEventListener("wheel", event => { if (event.ctrlKey || event.metaKey) { event.preventDefault(); const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? ui.viewport.clientHeight : 1); if (Number.isFinite(delta) && delta) void safely(() => zoomBy(Math.exp(-Math.max(-300, Math.min(300, delta)) * 0.002), [event.clientX, event.clientY])); } else handoffPlanWheel(event); }, { passive: false });
    ui.viewport.addEventListener("keydown", planKeydown);
    // Copy/paste remains available from the drawing controls with Settings shut.
    root.addEventListener("keydown", event => {
      if (!event.defaultPrevented && !ui.viewport.contains(event.target) && (event.ctrlKey || event.metaKey) && ["c", "v"].includes(event.key.toLowerCase())) planKeydown(event);
    });
    ui.viewport.addEventListener("click", event => {
      if ([ui.viewport, ui.panSpace, ui.pageWrap, ui.canvas, ui.overlay].includes(event.target) && !event.ctrlKey && !event.metaKey && !event.shiftKey && Date.now() >= (state.suppressSelectionClickUntil || 0)) void safely(clearDrawingSelection);
    });
  }
  function buildPDFToolsMenu() {
    const root = node("div", "calculator-document-menu takeoff-pdf-tools-menu"), toggle = uiButton("Tools", () => close(!list.hidden), "button secondary calculator-document-toggle"), list = node("div", "calculator-document-actions");
    toggle.replaceChildren(uiNode("span", "", "Tools"), documentChevron()); toggle.setAttribute("aria-expanded", "false"); toggle.setAttribute("aria-controls", "takeoff-pdf-tools-actions"); list.id = "takeoff-pdf-tools-actions"; list.hidden = true; list.setAttribute("role", "group"); window.CeasefireI18n.attr(list, "aria-label", "PDF Tools"); root.append(toggle, list);
    function close(hide = true) { list.hidden = hide; toggle.setAttribute("aria-expanded", String(!hide)); }
    for (const [operation, label] of [["merge", "Merge PDF Files"], ["organise", "Organise Pages"], ["extract", "Extract Pages"]]) list.append(uiButton(label, () => { close(); return openPDFTools(operation); }, "button secondary calculator-document-action"));
    if (initialPagesUI) { const initial = uiButton("Initial Pages", () => { close(); return initialPagesUI.activate(); }, "button secondary calculator-document-action"); initial.dataset.tool = "initial-pages"; list.append(initial); }
    const paths = ["M3 3h7v9H3zM14 3h7v9h-7zM7 16h10v6H7zM6 12v3h6m6-3v3h-6v1", "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z", "M13 3H4v18h13M13 3v5h5M14 14h8m-3-3 3 3-3 3", "M14 3H5v18h14V8l-5-5zM14 3v5h5M8 16c2-7 3-7 2 0 3-4 3-4 2 0l4-2"];
    [...list.children].forEach((control, index) => {
      const icon = svg("svg", {viewBox:"0 0 24 24", width:24, height:24, fill:"none", stroke:"currentColor", "stroke-width":1.8, "stroke-linecap":"round", "stroke-linejoin":"round", "aria-hidden":"true"});
      icon.append(svg("path", {d:paths[index]})); control.replaceChildren(icon, node("span", "", control.textContent));
    });
    root.addEventListener("keydown", event => {
      if (event.key === "Escape") { event.preventDefault(); close(); toggle.focus(); return; }
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) || toggle.disabled) return;
      event.preventDefault(); close(false); const controls = [...list.children].filter(control => !control.disabled && !control.hidden); if (!controls.length) return;
      const index = controls.indexOf(document.activeElement), next = event.key === "Home" ? 0 : event.key === "End" ? controls.length - 1 : event.key === "ArrowDown" ? (index + 1) % controls.length : index < 0 ? controls.length - 1 : (index - 1 + controls.length) % controls.length; controls[next].focus();
    });
    root.addEventListener("focusout", event => { if (!root.contains(event.relatedTarget)) close(); }); document.addEventListener("pointerdown", event => { if (!root.contains(event.target)) close(); });
    return root;
  }
  async function openPDFTools(operation) {
    await flushSettings(); requireFinishedEdits(); await ensureSession();
    if (!documents().length) throw new Error("Upload source PDFs before opening Tools.");
    const sessionId = state.session.session_id, revision = state.session.revision; let result;
    setModal(true);
    try {
      await window.CeasefireTakeoffPDFTools.open({ operation, documents: clone(documents()), expectedRevision: revision, defaultAction: "download",
        savePDF: async (payload, button) => {
          if (sessionId !== state.session?.session_id || revision !== state.session.revision) throw new Error("The project changed. Open Tools again.");
          return window.CeasefireDownloads.save(`/api/takeoffs/sessions/${sessionId}/pdf-tools`, payload, { button });
        },
        requestPDF: async payload => {
          if (sessionId !== state.session?.session_id || revision !== state.session.revision) throw new Error("The project changed. Open Tools again.");
          const path = `/api/takeoffs/sessions/${sessionId}/pdf-tools`, documentationHeaders = await window.CeasefireDocumentation?.downloadHeaders?.(path, payload) || {};
          let completedResponse = null;
          try {
            if (sessionId !== state.session?.session_id || revision !== state.session.revision) throw new Error("The project changed. Open Tools again.");
            const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", ...documentationHeaders }, body: JSON.stringify(payload) });
            if (!response.ok) { const error = await response.json(); throw new Error(error.error || "PDF Tools could not prepare this file."); }
            completedResponse = response.clone();
            const filename = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1] || `ceasefire-${operation}.pdf`; return { blob: await response.blob(), filename };
          } finally { await window.CeasefireDocumentation?.downloadCompleted?.(documentationHeaders, completedResponse); }
        }, onResult: value => { result = value; } });
    } finally { setModal(false); window.CeasefireProject?.changed?.(); }
    if (!result) return;
    if (sessionId !== state.session?.session_id || revision !== state.session.revision) throw new Error("The project changed. Open Tools again.");
    if (result.action === "add-source") { await upload([new File([result.blob], result.filename, { type: "application/pdf" })]); }
    else if (result.saved) message(result.filename);
    else throw new Error("The PDF file save could not be confirmed.");
  }
  async function open() {
    build(); state.active = true;
    const opening = state.openingWorkspace = Symbol();
    refreshNavigation();
    try {
      await ensureSession();
      if (state.openingWorkspace !== opening) return false;
      renderData(); scheduleLinkedThickness(true);
      return !state.document || await renderPage() === true;
    } finally {
      if (state.openingWorkspace === opening) {
        state.openingWorkspace = null;
        refreshNavigation();
      }
    }
  }
  function workspaceNavigationLocked() {
    // Restored PDFs must finish rendering before switching modes. An empty
    // workspace can share its pending session request with the first selection.
    return state.busy || state.physicalPlacing || state.navigationBusy || Boolean(state.openingWorkspace && state.document);
  }
  function refreshNavigation() {
    for (const host of [$("takeoff-navigation-menu"), $("takeoff-pages")]) {
      for (const choice of host?.querySelectorAll("[data-mode]") || []) {
        choice.disabled = workspaceNavigationLocked() || !labels[choice.dataset.mode];
        choice.setAttribute("aria-pressed", String(inWorkspace(choice.dataset.mode) && (!choice.dataset.physicalScope || choice.dataset.physicalScope === state.physicalScope)));
      }
    }
  }
  async function selectWorkspace(mode, scope) {
    if (mode === "walls_floors") mode = isArea() ? state.mode : "wall";
    if (!labels[mode] || scope && (mode !== "physical" || !["defect_reports", "service_plans"].includes(scope)) || workspaceNavigationLocked()) return false;
    state.navigationBusy = true; refreshNavigation();
    try {
      build(); await ensureSession();
      const sessionId = state.session?.session_id;
      if (!await discardEditor() || sessionId !== state.session?.session_id) return false;
      if (state.ui.message.hidden) releaseMessageSpace();
      state.visualFocusGeneration = (state.visualFocusGeneration || 0) + 1;
      invalidateLinkedThickness(); resetPlanInteraction(); cancelTrace();
      if (scope && scope !== state.physicalScope) {
        state.physicalUI?.destroy(); state.physicalUI = null;
        state.physicalScope = scope; state.physicalSelected.clear(); state.physicalVisible.clear(); state.physicalHovered = null; state.physicalPreviews.clear(); state.physicalDetailsOpen = false;
      }
      state.ui.documentMenu?.close(false); state.mode = mode; state.offset = 0; state.selected.clear(); syncSurfaceDetailsSelection(); renderData();
      return true;
    } finally { state.navigationBusy = false; refreshNavigation(); }
  }
  function setPhysicalDetailsOpen(open, countMarkerKey = null) {
    if (state.physicalDetailsOpen !== !!open) state.lastDrawingClick = null;
    state.physicalDetailsOpen = !!open;
    state.physicalCountPaneSource = open ? countMarkerKey : null;
    if (open) { state.viewportsOpen = false; state.settingsOpen = false; state.settingsEditor = null; renderViewportPanel(); }
    renderPhysicalDetails();
  }
  function renderPhysicalDetails() {
    if (!state.ui?.physicalDetails) return;
    const open = state.mode === "physical" && state.physicalDetailsOpen;
    const changingCountPane = state.ui.physicalDetails.hidden === open && (open ? physicalCountPaneKey() : state.ui.physicalCountPaneAnchored);
    const paper = changingCountPane && state.ui.pageWrap?.getBoundingClientRect();
    state.ui.physicalDetails.hidden = !open; state.ui.layout.classList.toggle("with-physical-details", open);
    if (paper) { preserveCountPagePosition(paper); state.ui.physicalCountPaneAnchored = open; }
    if (state.mode === "physical" && !selectedSignature() && !graphicsUI?.selected()) { state.ui.tools.settings.setAttribute("aria-controls", "takeoff-physical-details"); state.ui.tools.settings.setAttribute("aria-expanded", String(open)); state.ui.tools.settings.classList.toggle("takeoff-tool-active", open); }
    else state.ui.tools.settings.setAttribute("aria-controls", "takeoff-markup-settings");
  }
  function requireFinishedEdits() { if (physicalUnfinished() || state.physicalPlacing) throw new Error("Apply or discard unfinished physical edits and finish their review first."); if (state.formDirty || state.settingsDirty || state.gesture || state.points.length || state.pendingViewport) throw new Error("Apply or discard the unfinished item/settings edits and finish or cancel the current drawing operation first."); if (state.calibrationTarget) cancelTrace(); }
  async function discardEditor() { await state.physicalUI?.completePendingEdits?.(); await flushSettings(); if (physicalUnfinished()) throw new Error("Apply or discard unfinished physical edits and finish their review first."); if (!state.formDirty && !state.settingsDirty && !state.gesture && !state.points.length && !state.pendingViewport && !state.signatureDraft) { if (state.retraceId || state.exclusionItemId || state.calibrationTarget) cancelTrace(); return true; } if (!await confirm("Discard unfinished edits?", "The item form, settings or current drawing has unapplied changes. Saved takeoff items are retained.", "Discard edits")) return false; state.formDirty = false; state.settingsDirty = false; state.settingsEditor = null; cancelTrace(); return true; }
  function renderData() {
    if (!state.ui) return;
    state.visualSearch?.sync();
    if (state.ui.ocrButton) state.ui.ocrButton.disabled = !state.document || state.busy;
    scheduleLinkedThickness();
    refreshNavigation();
    const physical = state.mode === "physical";
    state.ui.heading.dataset.takeoffMode = state.mode;
    state.ui.heading.dataset.physicalScope = state.physicalScope;
    state.ui.documentMenu.root.hidden = physical;
    state.ui.physicalDocumentHost.hidden = !physical;
    if (physical) state.ui.documentMenu.close(false);
    window.CeasefireI18n.text(state.ui.title, physical ? state.physicalScope === "service_plans" ? "Service Plans" : "Defect Reports" : state.mode === "duct" ? "Duct" : labels[state.mode]);
    state.ui.tools.markups.hidden = state.mode !== "steel";
    state.ui.tools.legend.hidden = !["steel", "duct"].includes(state.mode);
    state.ui.presentationTools.hidden = !["steel", "duct"].includes(state.mode);
    for (const tool of ["graphic-area", "graphic-area-exclusion"]) if (state.ui.tools[tool]) state.ui.tools[tool].hidden = isArea();
    updatePresentationTools();
    state.ui.tools.count.dataset.tool = physical ? "count" : "count-only";
    state.ui.tools.callout.hidden = physical;
    const drawingOnly = physical || isArea();
    for (const key of ["pdfTrace", "pdfCount"]) if (state.ui.tools[key]) state.ui.tools[key].hidden = !drawingOnly;
    const countLabel = physical ? "Call-out" : "Count";
    state.ui.tools.count.setAttribute("aria-label", countLabel); state.ui.tools.count.title = countLabel;
    if (physical) { const image = node("img"); image.src = "/icons/takeoff-callout.png"; image.alt = ""; image.width = 25; image.height = 25; image.setAttribute("aria-hidden", "true"); state.ui.tools.count.replaceChildren(image); }
    else if (state.ui.tools.count.querySelector("img")) { const replacement = uiButton("Count", activateCountTool); state.ui.tools.count.replaceChildren(...replacement.childNodes); }
    if (state.ui.tools.settings) state.ui.tools.settings.hidden = false;
    if (physical && !selectedSignature() && !graphicsUI?.selected()) { state.settingsOpen = false; state.settingsEditor = null; } renderSettingsPanel();
    renderPhysicalDetails();
    state.ui.physicalContainer.hidden = !physical; state.ui.physicalOverlayStatus.hidden = true; state.ui.register.hidden = physical;
    if (physical) ensurePhysicalUI();
    const registerHeading = physical ? state.physicalUI.registerHeading : state.ui.registerHeading;
    if (state.ui.registerLayout.parentNode !== registerHeading) registerHeading.append(state.ui.registerLayout);
    // Page/view scales are shared source metadata, even in the physical draft.
    for (const control of [state.ui.calibration, state.ui.editCalibration, state.ui.cancelTrace, state.ui.tools.calibrate, state.ui.tools.viewport]) if (control) control.hidden = false;
    if (physical) {
      for (const tool of ["trace", "countLength", "measure", "polygon", "exclusion"]) state.ui.tools[tool].hidden = true;
      state.ui.tools.count.hidden = false; state.ui.countAnchor.hidden = false; (state.ui.tools.pdfCount || state.ui.tools["graphic-measure"] || state.ui.tools.viewport).after(state.ui.countAnchor);
      state.physicalUI.render(physicalSnapshot()); renderRail(); renderCalibrations(); renderOverlay(); working(state.busy); return;
    }
    state.ui.tools.trace.after(state.ui.countAnchor);
    window.CeasefireI18n.text(state.ui.registerTitle, registerLabels[state.mode] || labels[state.mode]);
    for (const control of state.ui.registerExtraControls || []) control.hidden = false;
    for (const control of [state.ui.statusFilter, state.ui.sort, state.ui.group]) control.hidden = usesColumnFilters();
    const area = isArea();
    for (const control of state.ui.transferControls) { control.hidden = area; control.disabled = area; }
    if (!area) window.CeasefireI18n.attr(state.ui.transferControls[1], "title", state.mode === "duct" ? "Add to Duct Schedule" : "Add to Steel Schedule");
    state.ui.areaNotice.hidden = !area;
    state.ui.tools.trace.hidden = area;
    state.ui.tools.count.hidden = state.mode !== "duct"; state.ui.countAnchor.hidden = state.mode !== "duct"; state.ui.tools.countLength.hidden = state.mode !== "steel"; state.ui.tools.measure.hidden = true;
    (area ? state.ui.tools.pdfCount : state.mode === "steel" ? state.ui.tools.countLength : state.ui.countAnchor).after(state.ui.tools.callout);
    for (const tool of ["polygon", "exclusion"]) state.ui.tools[tool].hidden = !area;
    const sortChoices = [["mark", "Sort: Mark"], ["level", "Sort: Level"], [area ? "area" : "length", area ? "Sort: Total area" : "Sort: Length"], ["state", "Sort: Status"]];
    if (!sortChoices.some(([key]) => key === state.sort)) state.sort = "mark";
    state.ui.sort.replaceChildren(...sortChoices.map(([key, label]) => uiOption(key, label))); state.ui.sort.value = state.sort;
    const targets = area ? [] : state.mode === "steel" ? steelTargets : [["ductwork", "Ductwork Schedule"]];
    const target = state.ui.target.value; state.ui.target.replaceChildren(...targets.map(([id, label]) => uiOption(id, label))); if (targets.some(([id]) => id === target)) state.ui.target.value = target;
    if (state.mode === "steel" && state.ui.target.value !== target) { registerFilters().delete("thickness"); invalidateLinkedThickness(); }
    syncBulkFields();
    renderRail(); renderCalibrations(); renderRegister(); renderSettingsPanel(); renderOverlay(); working(state.busy);
  }
  async function refreshRegisterOptions() {
    // A thickness predicate belongs to the previously selected schedule.
    registerFilters().delete("thickness");
    invalidateLinkedThickness(); scheduleLinkedThickness();
    renderSettingsPanel();
    renderRegister();
  }
  function physicalRequest(path, values, { mutate = false, expected, sessionId = state.session?.session_id } = {}) {
    const task = state.queue.then(async () => {
      requireSettledLinkedChange();
      if (!sessionId || sessionId !== state.session?.session_id) throw new Error("The project changed. Repeat the physical action in the current project.");
      working(true);
      try {
        const reply = await api(`/sessions/${sessionId}/${path}`, { expected_revision: expected ?? state.session.revision, ...(mutate ? { request_id: uuid() } : {}), ...values });
        if (sessionId !== state.session?.session_id) throw new Error("The project changed while the physical request was running.");
        if (mutate) { accept(reply); renderData(); }
        return reply;
      } finally { working(false); }
    });
    state.queue = task.catch(() => {}); return task;
  }
  function normalizePhysicalImages(inventory) {
    const records = (inventory.items || []).map(item => ({
      ...item, id: item.image_id || item.asset_id, sha256: item.image_sha256,
      name: `${item.source_name || documentById(item.document_id)?.name || "Source PDF"} · page ${item.page}`,
      issues: [...(item.issues || []), ...(!item.has_rendition ? ["This occurrence has no retained display bitmap. Inspect the original source and resolve the extraction issue."] : [])],
    }));
    for (const extraction of inventory.extractions || []) {
      const doc = documentById(extraction.document_id), pages = extraction.page_results || (extraction.coverage?.pages || []).filter(page => typeof page === "object");
      const documentId = extraction.document_id, documentHash = extraction.document_sha256 || extraction.source_sha256 || doc?.sha256;
      if (pages.length) for (const page of pages) records.push({ coverage_only: true, document_id: documentId, document_sha256: documentHash, page: page.page, name: `${doc?.name || extraction.source_name || "Source PDF"} · page ${page.page} extraction coverage`, coverage: `Status: ${page.status || "unknown"}. ${page.occurrence_ids?.length ?? page.occurrence_count ?? "Unknown"} image occurrences recorded. No physical quantity is derived.`, issues: [...(page.issues || [])] });
      else records.push({ coverage_only: true, document_id: documentId, document_sha256: documentHash, page: extraction.first_page, name: `${doc?.name || "Source PDF"} extraction coverage`, coverage: JSON.stringify(extraction.coverage || { status: extraction.status || "Coverage unavailable", first_page: extraction.first_page, page_count: extraction.page_count }), issues: extraction.issues || [] });
      if (extraction.issues?.length && pages.length) records.push({ coverage_only: true, document_id: documentId, document_sha256: documentHash, page: extraction.first_page || pages[0].page, name: `${doc?.name || "Source PDF"} extraction issues`, coverage: "These extraction issues require source review.", issues: extraction.issues });
    }
    return records;
  }
  async function physicalSource(reference) {
    if (state.busy) throw new Error("Wait for the drawing to finish loading, then select the record again.");
    const sessionId = state.session?.session_id, scope = state.physicalScope;
    const doc = documentById(reference.document_id);
    if (!doc || doc.sha256 !== reference.document_sha256) throw new Error("This physical evidence source is missing or its exact source hash no longer matches.");
    if (!Number.isInteger(reference.page) || reference.page < 1 || reference.page > doc.pages.length) throw new Error("This physical evidence page is unavailable.");
    if (!await navigateDocument(reference.document_id, reference.page)) return;
    if (sessionId !== state.session?.session_id || scope !== state.physicalScope || state.document !== doc.id || state.page !== reference.page || documentById(doc.id)?.sha256 !== reference.document_sha256 || !state.viewport) return;
    if (reference.region?.length >= 3 && reference.region.every(point => Array.isArray(point))) await focusGeometry({ geometry: { points: reference.region } });
    else if (Array.isArray(reference.point) && reference.point.length === 2 && reference.point.every(Number.isFinite) && state.viewport) {
      const point = G.transform(reference.point, state.viewport.transform); positionPage(state.ui.viewport.clientWidth / 2 - point[0], state.ui.viewport.clientHeight / 2 - point[1]);
    }
    renderOverlay();
  }
  function hoverPhysical(id) {
    state.physicalHovered = id;
    for (const hit of state.ui?.overlay.querySelectorAll("[data-physical-id]") || []) hit.previousElementSibling?.classList.toggle("hovered", hit.dataset.physicalId === id);
  }
  async function exportPhysical(format, confirmation = null, button = document.activeElement) {
    const sessionId = state.session?.session_id, scope = state.physicalScope, revision = state.session?.revision;
    const saved = await window.CeasefireDownloads.save(`/api/takeoffs/sessions/${sessionId}/physical/export/${format === "xlsx" ? "register-xlsx" : format}`, { scope, ...(format === "pdf" || format === "xlsx" || confirmation !== null ? { expected_revision: revision } : {}), ...(confirmation !== null ? { confirmation } : {}) }, { button });
    if (sessionId !== state.session?.session_id || scope !== state.physicalScope || revision !== state.session?.revision) return saved;
    message(saved.filename);
    return saved;
  }
  function ensurePhysicalUI() {
    if (state.physicalUI) return;
    state.drawingFonts ||= loadDrawingFonts().then(() => { if (state.mode === "physical") renderOverlay(); });
    if (!window.CeasefireTakeoffPhysical?.mount) throw new Error("The physical draft workspace could not be loaded.");
    const scope = state.physicalScope;
    state.physicalUI = window.CeasefireTakeoffPhysical.mount(state.ui.physicalContainer, {
      ask, confirm, notify: message, changed: () => window.CeasefireProject?.changed?.(), source: physicalSource,
      scope: () => scope, inspectorContainer: state.ui.physicalDetails, documentMenuContainer: state.ui.physicalDocumentHost,
      libraryCommand: async (op, values) => { const reply = await command(op, values); return { ...reply, snapshot: physicalSnapshot(reply.snapshot) }; },
      libraryPreview: previewLibraryLink,
      registerReferences: async (entity_ids, options = {}) => {
        const sessionId = state.session?.session_id, revision = state.session?.revision, projectId = snapshot()?.project_id;
        if (!sessionId || state.physicalScope !== scope) throw new Error("Choose the current physical register again.");
        const reply = await api(`/sessions/${sessionId}/register-references`, { expected_revision: revision, scope, entity_ids, ...options });
        if (sessionId !== state.session?.session_id || revision !== state.session?.revision || scope !== state.physicalScope
            || reply.project_id !== projectId || reply.revision !== revision || reply.scope !== scope) throw new Error("The Takeoffs draft changed. Read its current register references again.");
        return reply;
      },
      libraryApply: applyLibraryLink,
      transferConfirmedLibraryRegister,
      removeUnconfirmedLibraryRegister,
      editLibraryRow: async (rowId, libraryId) => {
        await flushSettings(); requireFinishedEdits();
        if (state.busy || state.linkedRecovery) throw new Error("Finish or recover the current Takeoff operation before editing linked pricing.");
        return window.CeasefirePenetrations.editScheduleRow(rowId, libraryId);
      },
      renderDrawingAppearance: renderPhysicalAppearance,
      revealDrawing: () => {
        if (state.mode !== "physical") return;
        setPhysicalDetailsOpen(true); state.ui.physicalDetails.scrollTop = 0;
        revealDrawingPanel(state.ui.viewport, true);
      },
      selectionChanged: ({ selected, openDetails = true }) => { if (openDetails && state.mode === "physical") setPhysicalDetailsOpen(selected.length > 0); },
      fieldOptionsRevision: () => window.CeasefireLibraries.metadataRevision(),
      fieldOptions: async () => {
        const filters = await window.CeasefireLibraries.technicalFilters();
        const choices = {option_details: {}};
        for (const [key, facet] of Object.entries({ substrate: "substrate", orientation: "orientation", service: "category", service_type: "services", frl: "frl" })) {
          let field = filters.find(value => value.key === facet);
          // Older catalogues can omit orientation. Keep their existing physical entry choices.
          if (!field && key === "orientation") field = {options: ["Horizontal", "Vertical"].map(value => ({value}))};
          if (!Array.isArray(field?.options) || field.options.some(option => typeof option?.value !== "string" || !option.value.trim())) throw new Error(`The Technical Library ${facet} choices are unavailable.`);
          choices[key] = field.options.map(option => option.value);
          choices.option_details[key] = clone(field.options);
        }
        return choices;
      },
      preview: async commands => {
        const sessionId = state.session?.session_id, reply = await physicalRequest("physical/preview", { commands, scope }, { sessionId });
        if (scope !== state.physicalScope) throw new Error("The penetration workspace changed during preview.");
        state.physicalPreviews.set(reply.preview_id, { sessionId, revision: reply.revision, scope });
        while (state.physicalPreviews.size > 20) state.physicalPreviews.delete(state.physicalPreviews.keys().next().value);
        return reply;
      },
      apply: async previewId => {
        const preview = state.physicalPreviews.get(previewId);
        if (!preview || preview.sessionId !== state.session?.session_id || preview.scope !== state.physicalScope) throw new Error("The physical preview belongs to a previous project or workspace. Review the current draft again.");
        const reply = await physicalRequest("physical/apply", { preview_id: previewId, scope }, { mutate: true, expected: preview.revision, sessionId: preview.sessionId });
        return { ...reply, snapshot: physicalSnapshot(reply.snapshot) };
      },
      imageContext: () => ({ document_id: state.document, page: state.page }),
      images: async extractionId => {
        const sessionId = state.session?.session_id; if (!sessionId || !extractionId) return [];
        let offset = 0, inventory = null;
        do {
          const reply = await api(`/sessions/${sessionId}/images?extraction_id=${encodeURIComponent(extractionId)}&offset=${offset}&limit=100`);
          if (sessionId !== state.session?.session_id) throw new Error("The project changed while loading retained images.");
          if (reply.extraction_id !== extractionId || !Number.isInteger(reply.total) || reply.total < 0 || reply.total > 512 || reply.offset !== offset || !Array.isArray(reply.items) || reply.items.length > 100 || offset + reply.items.length > reply.total) throw new Error("The selected image extraction returned invalid or excessive inventory coverage.");
          if (!inventory) inventory = { ...reply, items: [] };
          if (reply.total !== inventory.total || reply.revision !== inventory.revision) throw new Error("The retained image inventory changed during loading. Refresh it again.");
          inventory.items.push(...reply.items); offset += reply.items.length;
          if (Boolean(reply.has_more) !== (offset < reply.total) || reply.has_more && !reply.items.length) throw new Error("The selected image extraction returned incomplete pagination.");
          if (!reply.has_more) break;
        } while (offset < 512);
        if (offset !== inventory.total) throw new Error("The retained image inventory is incomplete. No partial inventory has been shown.");
        return normalizePhysicalImages(inventory);
      },
      imageUrl: image => `/api/takeoffs/sessions/${state.session.session_id}/images/${encodeURIComponent(image.extraction_id)}/${encodeURIComponent(image.asset_id || image.id)}/file`,
      extract: async () => {
        if (!state.document || !state.viewport) throw new Error("Open a successfully rendered original PDF page before extracting its embedded images.");
        const reply = await physicalRequest("images/extract", { document_id: state.document, first_page: state.page, page_count: 1 }, { mutate: true });
        return { ...reply, snapshot: physicalSnapshot(reply.snapshot) };
      },
      drawingPdf: () => uiButton("Download PDF", () => downloadTakeoff("marked-pdf")),
      export: exportPhysical, downloadMarkup, documentationExport, undo: async () => { const reply = await command("undo"); return { ...reply, snapshot: physicalSnapshot(reply.snapshot) }; }, history: showAudit,
      selection: async (ids, reference, focus, openDetails = true) => { state.physicalSelected = new Set(ids); if (ids.length) { state.signatureSelected = null; state.graphicSelected = null; state.settingsOpen = false; state.settingsEditor = null; renderSettingsPanel(); } if (openDetails && ids.length && state.mode === "physical") { setPhysicalDetailsOpen(true); state.ui.physicalDetails.scrollTop = 0; } if (reference && focus) await physicalSource(reference); else renderOverlay(); },
      hover: hoverPhysical,
      placeMarker: id => armPhysicalMarker(id),
      drawingOwner: physicalDrawingOwner,
      viewChanged: (ids, selected, hidden) => { state.physicalVisible = new Set(ids); state.physicalSelected = new Set(selected); state.physicalHidden = new Set(hidden); if (state.mode === "physical" && state.physicalUI) renderOverlay(); },
    });
  }
  const scaleDenominators = [2, 5, 10, 15, 20, 25, 30, 40, 50, 75, 100, 125, 150, 200, 250, 300, 500, 1000];
  function activePageCalibrations() {
    const all = snapshot()?.calibrations || [], superseded = new Set(all.map(value => value.supersedes_id).filter(Boolean));
    return all.filter(value => value.document_id === state.document && value.page === state.page && !value.deleted && !superseded.has(value.id));
  }
  function inViewport(point, region) { return point[0] >= region[0] && point[1] >= region[1] && point[0] <= region[0] + region[2] && point[1] <= region[1] + region[3]; }
  function toggleScaleControls(open = state.ui.scaleControls.hidden) {
    state.ui.scaleControls.hidden = !open; state.ui.scaleToggle.setAttribute("aria-expanded", String(open)); state.ui.scaleToggle.classList.toggle("takeoff-tool-active", open);
    if (open) state.ui.calibration.focus();
  }
  function activateCountTool() {
    if (state.busy || state.physicalPlacing) return;
    if (state.tool === (state.mode === "physical" ? "count" : "count-only")) { toggleDrawingTool(state.tool); return; }
    if (state.mode === "physical" && state.physicalScope === "defect_reports") {
      ensurePhysicalUI(); toggleScaleControls(false); setTool("count");
      state.physicalPlacementTarget = { kind: "defect", sessionId: state.session?.session_id, documentId: state.document, page: state.page, controller: state.physicalUI };
      setProgress("Click the drawing to locate a defect and open Add Defect. The location is a source annotation; it does not create a barrier or service quantity.");
    } else { setTool(state.mode === "physical" ? "count" : "count-only"); state.ui.tools.count.classList.add("takeoff-tool-active"); }
  }
  async function armPhysicalMarker(id) {
    if (state.mode !== "physical") throw new Error("Open the Penetrations workspace before placing a barrier marker.");
    requireFinishedEdits(); ensurePhysicalUI();
    if (!state.viewport) throw new Error("Open a successfully rendered PDF page before placing the marker.");
    const controller = state.physicalUI, sessionId = state.session?.session_id, scope = state.physicalScope;
    const barrier = physicalGraph()?.barriers?.find(value => value.id === id && !value.deleted);
    if (!barrier || barrier.marker) throw new Error("Choose an active barrier without a count marker.");
    await controller.select(id, false, false);
    if (state.mode !== "physical" || scope !== state.physicalScope || controller !== state.physicalUI || sessionId !== state.session?.session_id) return;
    setTool("count");
    state.physicalPlacementTarget = { id, sessionId, documentId: state.document, page: state.page, controller };
    message("Click the PDF to place this barrier's count marker, or choose Select to leave it unplaced.");
  }
  function renderCalibrations() {
    const calibrations = activePageCalibrations();
    const context = JSON.stringify([state.session?.session_id, state.document, state.page]);
    // The active drawing choice belongs to one document/page, rather than the
    // last page visited. Retained calibrations themselves stay in the snapshot.
    if (state.calibrationContext !== context) {
      state.calibrationContext = context;
      state.calibration = state.calibrationSelections.get(context) || "";
      state.viewportSelection = "";
    }
    state.ui.calibration.replaceChildren(uiOption("", "No Scale Selected"), ...calibrations.map(calibration => option(calibration.id, `${calibration.region ? "Viewport: " : ""}${calibration.name}${calibration.scale_denominator ? ` · 1:${calibration.scale_denominator}` : ""}`)), ...scaleDenominators.map(value => option(`scale:${value}`, `1:${value}`)));
    // Losing an active selection must not silently switch scope from a deleted
    // viewport (or revised scale) to another calibration on the same page.
    if (state.calibration && !calibrations.some(calibration => calibration.id === state.calibration)) { state.calibration = ""; state.calibrationSelections.set(context, ""); }
    // A saved/reopened drawing has no remembered UI choice. Its sole active
    // page scale is unambiguous, whether printed, preset or manually measured.
    // Never infer a viewport choice or choose between multiple page scales.
    const pageScales = calibrations.filter(calibration => !calibration.region);
    if (!state.calibration && !state.calibrationSelections.has(context) && pageScales.length === 1) state.calibration = pageScales[0].id;
    if (state.calibration) state.calibrationSelections.set(context, state.calibration);
    state.ui.calibration.value = state.calibration;
    if (state.ui.scaleToggle) { const active = state.ui.calibration.selectedOptions[0]?.textContent || "No Scale Selected"; window.CeasefireI18n.attr(state.ui.scaleToggle, "title", "Scale · {0}", [active]); state.ui.scaleStatus.textContent = active; }
    state.viewportSelection = calibrations.some(value => value.id === state.calibration && value.region) ? state.calibration : "";
    renderViewportPanel();
  }
  async function toggleViewportPanel() {
    if (state.mode === "physical") { state.physicalDetailsOpen = false; renderPhysicalDetails(); }
    if (state.settingsOpen) { if (!await discardEditor()) return; state.settingsOpen = false; state.settingsEditor = null; renderSettingsPanel(); renderRegister(); }
    state.viewportsOpen = !state.viewportsOpen; renderViewportPanel();
  }
  async function toggleSettings() {
    state.lastDrawingClick = null;
    if (state.mode === "physical" && !selectedSignature() && !graphicsUI?.selected()) { ensurePhysicalUI(); setPhysicalDetailsOpen(!state.physicalDetailsOpen); return; }
    if (!await discardEditor()) return;
    state.settingsOpen = !state.settingsOpen; state.settingsEditor = null; state.viewportsOpen = false;
    renderViewportPanel(); renderRegister(); renderSettingsPanel();
    if (!state.settingsOpen) state.ui.viewport.focus();
  }
  function markSettingsEdited(editor, key) {
    if (state.settingsEditor !== editor) return;
    state.settingsRevision = (state.settingsRevision || 0) + 1; editor.touched.set(key, state.settingsRevision); state.settingsDirty = true;
    clearTimeout(editor.timer);
    editor.timer = setTimeout(() => {
      editor.timer = null;
      // An unfinished numeric token is not a committed value. Let the user
      // finish typing; blur/change or an explicit save still validates it.
      const active = document.activeElement;
      const validity = active?.validity;
      if (state.ui?.settingsPanel?.contains?.(active) && validity && (validity.badInput || validity.patternMismatch || validity.rangeUnderflow || validity.rangeOverflow || validity.valueMissing)) return;
      void safely(() => applySettings(editor));
    }, 450);
    window.CeasefireProject?.changed?.();
  }
  function settingsSelectionKey() {
    return JSON.stringify([state.session?.session_id, selectedItems().flatMap(item => isCount(item) ? selectedCountMemberIds(item).map(id => `member:${id}`) : [`item:${item.id}`]).sort()]);
  }
  function bindSetting(editor, field, key) {
    const changed = () => { if (!editor.touched.has(key)) markSettingsEdited(editor, key); void safely(() => applySettings(editor)); };
    if (field.sectionSearch) field.sectionSearch.onChange = changed;
    else { field.control.addEventListener("input", () => markSettingsEdited(editor, key)); field.control.addEventListener("change", changed); }
  }
  async function flushSettings() {
    const editor = state.settingsEditor;
    if (editor && (editor.touched.size || editor.applying)) await applySettings(editor);
  }
  async function loadSettingsOptions(editor) {
    const item = settingsSelectedItems()[0]; if (!item || isSurface(item)) return;
    const calculator = isStandalone(item) ? "firestopping" : state.ui.target.value, request = editor.optionRequest = (editor.optionRequest || 0) + 1;
    const product = editor.fields.find(field => field.control.name === "product")?.control.value || "", member = editor.fields.find(field => field.control.name === "member_type")?.control.value || "", exposure = editor.fields.find(field => field.control.name === "exposure")?.control.value || "";
    showPyrocreteFactorFields(editor.fields, calculator, product);
    const choices = await loadCalculatorOptions(calculator, product, member, exposure);
    if (state.settingsEditor !== editor || request !== editor.optionRequest || (!isStandalone(item) && calculator !== state.ui.target.value)) return;
    populateCalculatorOptions(editor.fields, choices, calculator);
  }
  function renderSettingsPanel() {
    const panel = state.ui?.settingsPanel; if (!panel) return;
    const openingCount = panel.hidden && state.settingsOpen && (graphicsUI?.selected()?.kind === "count" || selectedItems().some(isCount));
    const closingCount = !panel.hidden && !state.settingsOpen && state.ui.countPaneAnchored;
    const paper = (openingCount || closingCount) && state.ui.pageWrap?.getBoundingClientRect();
    panel.hidden = !state.settingsOpen; state.ui.layout.classList.toggle("with-settings", !!state.settingsOpen);
    if (paper) { preserveCountPagePosition(paper); state.ui.countPaneAnchored = state.settingsOpen; }
    state.ui.tools.settings.setAttribute("aria-expanded", String(!!state.settingsOpen)); state.ui.tools.settings.classList.toggle("takeoff-tool-active", !!state.settingsOpen);
    if (!state.settingsOpen) return;
    if (graphicsUI?.selected()) { graphicsUI.settings(panel); return; }
    if (selectedSignature()) { renderSignatureSettings(panel); return; }
    if (selectedAnnotation()) { renderAnnotationSettings(panel); return; }
    if (selectedLegend()) { renderLegendSettings(panel); return; }
    const selected = settingsSelectedItems(), key = settingsSelectionKey();
    const existing = state.settingsEditor;
    if (existing?.key === key && (state.settingsDirty || existing.applying || existing.revision === state.session.revision)) { const sides = existing.fields.find(field => field.control.name === "sides"); if (sides) sides.wrapper.hidden = state.ui.target.value !== "steel_board"; existing.visibility?.refresh(); refreshItemSettingsTools(existing); void safely(() => loadSettingsOptions(existing)); return; }
    const countsOnly = selected.length > 0 && selected.every(isCount);
    const heading = node("div", "takeoff-viewports-heading"); heading.append(uiButton("Close settings", toggleSettings), uiNode("h3", "", countsOnly ? "Count Settings" : "Settings")); panel.replaceChildren(heading);
    if (!selected.length) { state.settingsEditor = null; panel.append(uiNode("p", "helper", "Select one or more drawing markups or register items. Settings show the first selected item; only fields you edit are applied to the selection.")); if (state.annotationHidden?.size) panel.append(uiButton("Show hidden Call-outs", () => { state.annotationHidden.clear(); renderSettingsPanel(); renderOverlay(); })); return; }
    if (existing) clearTimeout(existing.timer);
    const first = selected[0];
    if (selected.some(item => (item.purpose || "standard") !== (first.purpose || "standard"))) { state.settingsEditor = null; panel.append(uiNode("p", "helper", "Select counts, measurements or calculator items separately to edit their details.")); return; }
    const editor = { key, sessionId: state.session.session_id, revision: state.session.revision, ids: selected.map(item => item.id), touched: new Map(), fields: [], appearance: [], quantity: null, lengths: [] }; state.settingsEditor = editor;
    if (countsOnly && state.selected.size === 1) {
      const members = selectedCountMemberIds(selected[0]);
      if (members.length === 1) editor.countMarkerKey = `count:${selected[0].id}:${members[0]}`;
    }
    const content = node("div", "takeoff-settings-fields"); panel.append(content);
    content.append(uiNode("h4", "", "Markup appearance"));
    const appearance = appearanceOf(first);
    for (const def of [...(countsOnly ? [["marker_shape", "Marker shape", ["circle", "square", "triangle", "diamond"]], ["marker_size", "Marker Size", "number"]] : []), ["stroke_enabled", "Line Enabled", "checkbox"], ["stroke_color", "Line Colour", "color"], ["stroke_width", "Line Width", "number"], ["fill_color", "Fill Colour", "color"], ["fill_enabled", "Fill Enabled", "checkbox"], ["opacity", "Opacity", "number"], ["display_values", "Display Values", "checkbox"]]) {
      const field = appearanceField(def, appearance[def[0]]); field.control.required = def[2] !== "checkbox";
      bindSetting(editor, field, `appearance:${def[0]}`); editor.appearance.push(field);
    }
    appendAppearanceFields(content, editor.appearance);
    const appearanceActions = node("div", "actions takeoff-appearance-actions");
    appearanceActions.append(uiButton("Set as default", () => setMarkupDefaults(editor)));
    if (selectedItems().length === 1) { editor.visibility = currentVisibilityControl("item", selectedItems()[0].id); appearanceActions.append(editor.visibility); }
    content.append(appearanceActions);
    if (countsOnly) content.append(uiNode("p", "helper", "Marker size uses physical PDF points. Colour, shape, fill and opacity change appearance only."));
    content.append(uiNode("h4", "", "Item details"));
    // Hide this legacy source field only in the inspector. Untouched citations
    // remain in the item and its evidence; unrelated edits send touched fields only.
    editor.fields = commonItemFields(selected, itemFields).filter(([key]) => !["surface_citation", "surface_basis"].includes(key)).map(def => { const field = formField(def, def[0] === "duct_size" ? formatDuctSize(first.fields) : (def[0] === "layers" ? first.fields.layers ?? 1 : first.fields[def[0]])); bindSetting(editor, field, `fields:${def[0]}`); if (def[0] === "sides") field.wrapper.hidden = state.ui.target.value !== "steel_board"; if (["product", "member_type", "exposure"].includes(def[0])) field.control.addEventListener("change", () => void safely(() => loadSettingsOptions(editor))); content.append(field.wrapper); return field; });
    bindPyrocreteBasis(editor.fields, () => state.ui.target.value, () => markSettingsEdited(editor, "fields:input_method"));
    if (selected.some(isCount)) {
      const counted = selected.filter(item => isCount(item) && !isStandalone(item));
      counted.forEach((item, index) => {
        if (counted.length > 1) content.append(uiNode("h4", "", "Length group {0}", [index + 1]));
        const quantity = formField(["count_quantity", "Count/QTY", "number"], item.quantity), length = formField(["length_mm", "Manual Length (mm)", "number"], item.measurement.length_m * 1000);
        quantity.control.readOnly = true; length.control.required = true; length.control.min = "0.000001"; length.control.max = "1000000000000000";
        const entry = { key: `length:${item.id}`, memberIds: [...item.member_ids], field: length, quantity, itemId: item.id }; editor.lengths.push(entry); bindSetting(editor, length, entry.key);
        content.append(quantity.wrapper, length.wrapper);
        const row = node("div", "takeoff-count-length"), result = itemResult(item); row.dataset.itemId = item.id;
        row.append(uiNode("p", "helper", "{0} markers · Manual base: {1} m each{2} · Total: {3} m", [item.quantity, formatLength(item.measurement.length_m), result.additions_length_m ? ` + additions: ${formatLength(result.additions_length_m)} m each` : "", formatLength(result.total_length_m)]), uiButton("Delete item", async () => { await flushSettings(); const current = items().filter(value => isCount(value) && value.member_ids.some(id => entry.memberIds.includes(id))); if (current.some(value => value.member_ids.some(id => !entry.memberIds.includes(id)))) throw new Error("The length groups combined. Select the current group before deleting it."); await deleteItems(current.map(value => value.id)); })); content.append(row);
      });
    }
    if (isStandalone(first)) {
      const total = selected.reduce((sum, item) => sum + item.quantity, 0), row = node("div", "takeoff-standalone-settings");
      const quantity = formField(["total_count", first.purpose === "count-only" ? "Total Count/QTY" : "Length (m)", "number"], first.purpose === "count-only" ? total : itemResult(first).length_m); quantity.control.readOnly = true;
      if (first.purpose === "length-only") quantity.control.value = Number.isFinite(itemResult(first).length_m) ? itemResult(first).length_m.toFixed(2) : "";
      row.append(quantity.wrapper); const remove = uiButton("Delete item", async () => { await flushSettings(); await deleteItems(selected.map(item => item.id)); }); remove.classList.add("takeoff-delete-left"); row.append(remove); content.append(row);
    } else if (!isCount(first) && !isSurface(first)) { editor.quantity = formField(["quantity", "Count/QTY", "number"], first.quantity); bindSetting(editor, editor.quantity, "quantity"); content.append(editor.quantity.wrapper); }
    if (selected.length === 1 && !isCount(first)) renderItemSettingsTools(content, first, editor);
    void safely(() => loadSettingsOptions(editor));
  }
  async function setMarkupDefaults(editor) {
    const key = editor?.key, sessionId = editor?.sessionId;
    if (!editor || state.settingsEditor !== editor) throw new Error("Open the current markup settings before setting a default.");
    await flushSettings();
    const current = state.settingsEditor;
    if (!current || current.key !== key || current.sessionId !== sessionId || sessionId !== state.session?.session_id || key !== settingsSelectionKey()) throw new Error("The project or selection changed. Set the default from its current settings.");
    const values = Object.fromEntries(current.appearance.filter(field => markupDefaultFields.includes(field.control.name)).map(field => [field.control.name, field.read()]));
    const appearance = validatedMarkupDefaults(values);
    if (!appearance) throw new Error("Choose valid line and fill colours, Line Width from 1 to 100, and Opacity from 1 to 100 percent. Untouched historical values are retained.");
    markupDefaults = appearance;
    let stored = false;
    try { window.localStorage.setItem(markupDefaultsKey, JSON.stringify({ version: 1, appearance })); stored = true; } catch { /* This launch still uses the chosen visual default. */ }
    message(stored ? "Default appearance saved for new measurements." : "Default appearance set for new measurements in this window. Browser storage is unavailable.");
  }
  async function applySettings(editor) {
    if (editor?.kind === "graphic") return graphicsUI.apply(editor);
    if (editor?.kind === "signature") return applySignatureSettings(editor);
    if (editor?.kind === "annotation") return applyAnnotationSettings(editor);
    if (!editor || state.settingsEditor !== editor) return;
    clearTimeout(editor.timer); editor.timer = null;
    if (editor.applying) return editor.applying;
    const run = Promise.resolve().then(async () => {
      while (state.settingsEditor === editor && editor.touched.size) {
        await state.queue;
        if (state.settingsEditor !== editor || editor.sessionId !== state.session?.session_id || editor.key !== settingsSelectionKey()) throw new Error("The selection changed before settings finished updating. Select the item again.");
        if (state.modal || state.gesture || state.points.length || state.pendingViewport || state.formDirty) throw new Error("Finish the current drawing operation or item edit before settings can update. Your settings are retained.");
        const captured = new Map(editor.touched), changes = {}, selected = settingsSelectedItems(), lengthChanges = [];
        for (const [group, controls] of [["fields", editor.fields], ["appearance", editor.appearance]]) for (const field of controls) if (captured.has(`${group}:${field.control.name}`)) {
          if (group === "fields" && field.control.name === "duct_size") {
            if (selected.every(item => formatDuctSize(item.fields) === field.control.value)) continue;
            const dimensions = parseDuctSize(field.read());
            if (selected.some(item => Object.entries(dimensions).some(([key, value]) => (item.fields[key] ?? null) !== value))) Object.assign(changes.fields ||= {}, dimensions);
            continue;
          }
          let value = field.read(); if (group === "appearance" && field.control.name.endsWith("color")) value = value.toUpperCase();
          if (selected.some(item => (group === "appearance" ? appearanceOf(item)[field.control.name] : item.fields[field.control.name] ?? "") !== (value ?? ""))) (changes[group] ||= {})[field.control.name] = value;
        }
        if (captured.has("quantity")) { const value = editor.quantity.read(); if (selected.some(item => item.quantity !== value)) changes.quantity = value; }
        for (const entry of editor.lengths || []) if (captured.has(entry.key)) {
          const entered = entry.field.read(), length = entered / 1000;
          if (!(entered > 0) || !Number.isFinite(entered) || entered > 1e15) throw new Error("Manual Length (mm): enter a positive finite length.");
          const current = items().filter(item => isCount(item) && item.member_ids.some(id => entry.memberIds.includes(id)));
          if (entry.memberIds.some(id => !current.some(item => item.member_ids.includes(id)))) throw new Error("A count member changed. Select its current row again.");
          if (current.some(item => item.measurement.length_m !== length)) lengthChanges.push({ member_ids: [...entry.memberIds], length_m: length });
        }
        const guard = () => {
          if (state.settingsEditor !== editor || editor.sessionId !== state.session?.session_id || editor.key !== settingsSelectionKey()) throw new Error("The project or selection changed before settings could update.");
          return true;
        };
        // Capture values before either request; edits arriving while it runs
        // retain their revisions and are sent by the following loop iteration.
        if (Object.keys(changes).length) await command("bulk_update", { item_ids: selected.map(item => item.id), changes }, guard);
        if (lengthChanges.length) await command("update_count_lengths", { groups: lengthChanges }, guard);
        if (state.settingsEditor !== editor) return;
        for (const [key, revision] of captured) if (editor.touched.get(key) === revision) editor.touched.delete(key);
        state.settingsDirty = editor.touched.size > 0;
      }
    });
    editor.applying = run;
    try {
      await run;
      if (state.settingsEditor === editor) {
        state.settingsDirty = editor.touched.size > 0;
        // Preserve controls/focus during ordinary typing. Length regrouping
        // is refreshed after this edit settles so quantities remain truthful.
        const countRows = settingsSelectedItems().filter(item => isCount(item) && !isStandalone(item));
        if (countRows.length !== editor.lengths.length || editor.lengths.some(entry => !countRows.some(item => item.id === entry.itemId && JSON.stringify(item.member_ids) === JSON.stringify(entry.memberIds)))) editor.revision = -1;
        else {
          editor.revision = state.session.revision;
          for (const entry of editor.lengths) {
            const item = countRows.find(value => value.id === entry.itemId), summary = state.ui.settingsPanel?.querySelector?.(`[data-item-id="${entry.itemId}"] p`), result = itemResult(item);
            if (summary) window.CeasefireI18n.text(summary, "{0} markers · Manual base: {1} m each{2} · Total: {3} m", [item.quantity, formatLength(item.measurement.length_m), result.additions_length_m ? ` + additions: ${formatLength(result.additions_length_m)} m each` : "", formatLength(result.total_length_m)]);
          }
        }
        window.CeasefireProject?.changed?.(); message("Settings updated.");
      }
    } finally {
      editor.applying = null;
      if (!editor.touched.size) { clearTimeout(editor.timer); editor.timer = null; }
      if (state.settingsEditor === editor) renderSettingsPanel();
    }
  }
  async function changeCountLength(item) {
    requireFinishedEdits(); const current = items().find(value => value.id === item.id);
    if (!isCount(current)) throw new Error("This count group changed. Select its current row.");
    const revision = state.session.revision;
    const data = await ask("Change counted member length", [["length_mm", "Manual Length (mm)", "number", current.measurement.length_m * 1000, true]], "This changes every marker in this row. Review and existing calculator links become stale; calculator inputs are preserved until an explicit update.", "Apply length", controls => { controls[0].control.min = "0.000001"; controls[0].control.max = "1000000000000000"; });
    if (!data) return;
    if (state.session.revision !== revision || !items().some(value => value.id === item.id)) throw new Error("The count changed during length review. Repeat the change.");
    if (!(data.length_mm > 0) || !Number.isFinite(data.length_mm) || data.length_mm > 1e15) throw new Error("Enter a positive finite manual length.");
    await command("update_item", { item_id: item.id, changes: { measurement: { method: "manual", length_m: data.length_mm / 1000 } } });
    state.settingsEditor = null; renderSelection();
  }
  function renderViewportPanel() {
    const panel = state.ui?.viewportPanel; if (!panel) return;
    panel.hidden = !state.viewportsOpen; state.ui.layout.classList.toggle("with-viewports", !!state.viewportsOpen);
    state.ui.tools.viewport.setAttribute("aria-expanded", String(!!state.viewportsOpen));
    state.ui.tools.viewport.classList.toggle("takeoff-tool-active", !!state.viewportsOpen);
    if (!state.viewportsOpen) return;
    const viewports = activePageCalibrations().filter(value => value.region);
    if (!viewports.some(value => value.id === state.viewportSelection)) state.viewportSelection = "";
    const heading = node("div", "takeoff-viewports-heading"); heading.append(uiButton("Close viewports", toggleViewportPanel), uiNode("h3", "", "Viewports"));
    const list = node("div", "takeoff-viewport-list"); window.CeasefireI18n.attr(list, "aria-label", "Viewports on this page");
    for (const viewport of viewports) {
      const row = node("div", `takeoff-viewport-row${viewport.id === state.viewportSelection ? " selected" : ""}`); row.dataset.calibrationId = viewport.id;
      const name = button(viewport.name, () => selectViewport(viewport.id), "takeoff-viewport-name"); name.title = viewport.name; window.CeasefireI18n.attr(name, "aria-label", "Select viewport {0}", [viewport.name]); name.setAttribute("aria-pressed", String(viewport.id === state.viewportSelection));
      const scale = uiSelect([["manual", viewport.scale_denominator ? "Calibrate a known dimension" : "Custom scale"], ...scaleDenominators.map(value => [String(value), `1:${value}`])], value => changeViewportScale(viewport.id, value), viewport.scale_denominator ? String(viewport.scale_denominator) : "manual"); window.CeasefireI18n.attr(scale, "aria-label", "Scale for viewport {0}", [viewport.name]);
      const more = button("⋯", () => editViewport(viewport.id), "takeoff-viewport-more"); window.CeasefireI18n.attr(more, "aria-label", "Edit viewport {0}", [viewport.name]); window.CeasefireI18n.attr(more, "title", "Edit viewport {0}", [viewport.name]);
      for (const control of [name, scale, more]) control.disabled = state.busy;
      row.append(name, scale, more); list.append(row);
    }
    if (!viewports.length) list.append(uiNode("p", "helper", "No viewports on this page. Add a viewport around a detail with its own scale."));
    const actions = node("div", "takeoff-viewport-actions"), add = uiButton("Add viewport", () => { requireFinishedEdits(); setTool("viewport"); }), remove = uiButton("Delete viewport", deleteViewport);
    add.disabled = state.busy || !state.viewport; remove.disabled = state.busy || !state.viewportSelection;
    actions.append(add, remove); panel.replaceChildren(heading, list, actions);
  }
  function currentViewport(id) {
    const value = activePageCalibrations().find(value => value.id === id && value.region);
    if (!value) throw new Error("This viewport changed or belongs to another page. Select its current row.");
    return value;
  }
  function selectViewport(id) {
    requireFinishedEdits(); const value = currentViewport(id);
    state.viewportSelection = value.id; state.calibration = value.id; renderCalibrations(); renderOverlay();
  }
  async function changeViewportScale(id, value) {
    try {
      requireFinishedEdits(); const viewport = currentViewport(id);
      if (value === "manual") {
        state.calibration = viewport.id; state.viewportSelection = viewport.id;
        renderCalibrations();
        setTool("calibrate", { viewportId: viewport.id });
        message(`Click both ends of a known dimension inside ${viewport.name}.`); return;
      }
      if (Number(value) === viewport.scale_denominator) return;
      await chooseCalibration(`scale:${value}`, viewport.id);
    } finally { renderCalibrations(); }
  }
  async function editViewport(id) {
    requireFinishedEdits(); const viewport = currentViewport(id);
    const value = await ask("Edit viewport", [["name", "Viewport name", "text", viewport.name, true]], "Rename this page detail. Its original revision is retained, and dependent items become unconfirmed. To change its scale, use the dropdown in its row.", "Apply viewport edits");
    if (!value || value.name === viewport.name) return;
    currentViewport(id);
    const reply = await command("update_calibration", { calibration_id: id, changes: { name: value.name } });
    state.calibration = reply.revised_calibration_id; state.viewportSelection = state.calibration; renderCalibrations(); renderOverlay();
  }
  async function deleteViewport() {
    requireFinishedEdits(); const viewport = currentViewport(state.viewportSelection);
    const count = items().filter(item => item.measurement?.calibration_id === viewport.id).length;
    if (!await confirm(`Delete viewport ${viewport.name}?`, `${count} directly linked items will lose their usable scale. Affected items must be assigned an applicable calibration and confirmed again. Existing calculator row values are preserved, but their source links become stale. The original viewport and audit history are retained; Undo can restore the operation.`, "Delete viewport")) return;
    currentViewport(viewport.id);
    await command("delete_viewport", { calibration_id: viewport.id });
    if (state.calibration === viewport.id) state.calibration = "";
    state.viewportSelection = ""; renderCalibrations(); renderOverlay();
  }
  async function chooseCalibration(value, targetId = state.calibration) {
    try {
      requireFinishedEdits();
      if (!value.startsWith("scale:")) { if (value && !activePageCalibrations().some(entry => entry.id === value)) throw new Error("Choose a current calibration for this page."); state.calibration = value; state.calibrationSelections.set(JSON.stringify([state.session?.session_id, state.document, state.page]), value); renderOverlay(); return; }
      if (!state.viewport) throw new Error("Open a successfully rendered page before applying a scale.");
      const denominator = Number(value.slice(6)), existing = activePageCalibrations().find(entry => entry.id === targetId);
      if (targetId && !existing) throw new Error("The selected calibration changed. Select its current revision.");
      const scope = existing?.region ? `viewport ${existing.name}` : "this page";
      if (!await confirm(`Apply drawing scale 1:${denominator}?`, `Apply 1:${denominator} to ${scope}. This uses the PDF's original physical sheet dimensions, including its UserUnit. Use only an original-size, uniformly scaled drawing. If the PDF was resized or scanned, calibrate a known dimension instead. Existing dependent confirmations will be invalidated.`, "Apply scale")) return;
      if (existing) {
        const reply = await command("update_calibration", { calibration_id: existing.id, changes: { scale_denominator: denominator, uniform_scale: true } });
        state.calibration = reply.revised_calibration_id;
      } else {
        const [x0, y0, x1] = pageMetadata().view, id = uuid();
        await command("add_calibration", { calibration: { id, document_id: state.document, page: state.page, name: `Page ${state.page} scale`, points: [[x0, y0], [x1, y0]], scale_denominator: denominator, uniform_scale: true } });
        state.calibration = id;
      }
      renderOverlay();
    } finally { renderCalibrations(); }
  }
  async function createViewport() {
    if (state.points.length !== 2) throw new Error("Choose two opposite corners of the rectangular viewport before finishing.");
    const region = G.region(...state.points);
    if (!(region[2] > 0 && region[3] > 0)) throw new Error("Select two opposite corners of a nonzero viewport.");
    const details = await ask("Create viewport", [["name", "Viewport name", "text", "", true], ["scale", "Scale", [["manual", "Calibrate a known dimension"], ...scaleDenominators.map(value => [String(value), `1:${value}`])], "", true]], "This rectangular detail has its own scale. Viewports cannot overlap. Preset scales assume an original-size, uniformly scaled PDF; use a known dimension for resized sheets or scans.", "Create viewport");
    if (!details) return cancelTrace();
    const docId = state.document, page = state.page;
    if (details.scale === "manual") {
      state.points = []; state.pendingViewport = { region, name: details.name, document_id: docId, page };
      setTool("calibrate"); renderOverlay(); return;
    }
    const id = uuid(), [x, y, width] = region;
    await command("add_calibration", { calibration: { id, document_id: docId, page, name: details.name, points: [[x, y], [x + width, y]], region, scale_denominator: Number(details.scale), uniform_scale: true } });
    state.calibration = id; state.viewportSelection = id; cancelTrace(); renderCalibrations();
  }
  function renderRail() {
    const key = JSON.stringify([state.session?.session_id, documents().map(doc => [doc.id, doc.name, doc.pages.length, doc.size]), state.document, state.page]);
    if (state.railKey !== key) {
      state.railKey = key;
      const choices = documents().map(doc => { const el = option(doc.id, `${doc.name} · ${doc.pages.length} pages · ${units.format(doc.size / 1048576)} MiB`); el.className = "takeoff-document"; el.setAttribute("aria-selected", String(doc.id === state.document)); return el; });
      state.ui.documentSelect.replaceChildren(...(choices.length ? choices : [uiOption("", "No PDFs uploaded")]));
    }
    state.ui.documentSelect.value = state.document || ""; state.ui.documentSelect.disabled = !documents().length;
    const sourceDocument = currentDocument();
    if (sourceDocument) window.CeasefireI18n.attr(state.ui.documentSelect, "title", "{0} · {1} pages · {2} MiB", [sourceDocument.name, sourceDocument.pages.length, units.format(sourceDocument.size / 1048576)]);
    else window.CeasefireI18n.attr(state.ui.documentSelect, "title", "Upload a PDF to choose a drawing document");
    state.ui.removeDocument.disabled = !currentDocument();
    updatePresentationTools();
  }
  async function navigateDocument(id, page = 1) { if (state.busy || !await discardEditor()) return false; resetPlanInteraction(); state.document = id; state.page = page; renderRail(); renderCalibrations(); await renderPage(); return true; }
  async function navigatePage(page) { const doc = currentDocument(); if (!doc || !Number.isInteger(page) || page < 1 || page > doc.pages.length) throw new Error("Choose a page within this document."); if (!await discardEditor()) return; resetPlanInteraction(); state.page = page; renderRail(); renderCalibrations(); await renderPage(); }
  function boundedPdf(promise, label, abort, timeout = 30000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const error = new Error(`${label} timed out after ${timeout / 1000} seconds. Retry the page or supply a simpler source PDF.`);
        error.name = "PdfTimeoutError";
        try { abort?.(); } catch { /* The timeout must remain actionable even if cleanup fails. */ }
        reject(error);
      }, timeout);
      Promise.resolve(promise).then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
    });
  }
  function destroyPdfResources(task, pdfWorker, worker) {
    // A stalled worker cannot acknowledge PDF.js's asynchronous destroy.
    // Terminate the OS worker immediately; never await that acknowledgement.
    try { Promise.resolve(task.destroy()).catch(() => {}); } catch { /* Already destroyed. */ }
    try { pdfWorker.destroy(); } finally { worker.terminate(); }
  }
  function discardPdf(id, sessionId = state.session?.session_id, expectedPdf) {
    const key = `${sessionId}/${id}`, entry = state.pdfs.get(key);
    if (entry && (!expectedPdf || entry.document === expectedPdf)) { state.pdfs.delete(key); entry.destroy(); }
  }
  function pdfPage(pdf, id, page, sessionId) {
    if (sessionId !== state.session?.session_id) { const error = new Error("The project changed before loading the drawing page."); error.name = "RenderingCancelledException"; return Promise.reject(error); }
    return boundedPdf(pdf.getPage(page), `Loading PDF page ${page}`, () => discardPdf(id, sessionId, pdf));
  }
  async function recordPdfFailure(docId, page, error, sessionId = state.session?.session_id, visible = true, guard = () => true) {
    if (sessionId !== state.session?.session_id || !guard()) return;
    if (visible && docId === state.document && page === state.page && state.ui) {
      const notice = `This page could not be rendered completely. Review and confirmation are blocked. ${error.message}`;
      state.pageError = { document_id: docId, page, notice };
      clearPdfTextLayer(); cancelQueuedZoom(); state.displayPage = null; state.displayKey = null; state.viewport = null; state.ui.pageWrap.hidden = true; state.ui.empty.hidden = false;
      state.ui.empty.replaceChildren(uiNode("strong", "", "Drawing unavailable"), node("p", "", error.message));
      setProgress(`Page ${page} blocked: ${error.message}`);
      message(notice, true);
    }
    await command("record_render", { document_id: docId, page, success: false, warnings: [...documentWarnings(docId), error.message] }, guard).catch(() => {});
  }
  function documentWarnings(id) {
    // Older projects recorded discarded font hints as failures. A fresh successful
    // page render can replace that proof, while retained content warnings still block it.
    const retained = (snapshot()?.render_checks || []).filter(check => check.document_id === id).flatMap(check => check.warnings || [])
      .filter(text => text.startsWith("PDF warning:") && !/^PDF warning: (?:Warning: )?TT: undefined function: \d+$/.test(text));
    return [...new Set([...(state.pdfWarnings.get(id) || []), ...retained])].slice(0, 20);
  }
  function notePdfWarning(id, text, sessionId = state.session?.session_id) {
    if (!id || sessionId !== state.session?.session_id) return;
    const warning = `PDF warning: ${String(text).slice(0, 500)}`, warnings = documentWarnings(id);
    if (warnings.includes(warning) || warnings.length >= 20) return;
    warnings.push(warning); state.pdfWarnings.set(id, warnings);
    // A worker may report omitted content during thumbnail decoding, after the
    // main page finished. Invalidate every prior proof for this document.
    const pages = new Set((snapshot()?.render_checks || []).filter(check => check.document_id === id).map(check => check.page));
    if (id === state.document) pages.add(state.page);
    for (const page of pages) void command("record_render", { document_id: id, page, success: false, warnings }).catch(() => {});
    if (id === state.document) message(`PDF content could not be verified. Review and confirmation are blocked. ${warnings.join(" ")}`, true);
  }
  function installPdfDiagnostics() {
    if (state.consoleRestore) return;
    const originals = { warn: console.warn, error: console.error }, wrappers = {};
    for (const method of ["warn", "error"]) {
      wrappers[method] = (...args) => {
        // Main-thread PDF.js paths (font outlines, canvas images) also warn.
        // Do not attribute unrelated application warnings to a drawing.
        if (String(new Error().stack || "").includes("/vendor/pdfjs/")) {
          // Display warnings concern the active canvas. Worker diagnostics
          // carry their owning document explicitly; never contaminate other
          // retained documents merely because their PDF cache is still open.
          notePdfWarning(state.document, args.map(String).join(" "));
        }
        originals[method].apply(console, args);
      };
      console[method] = wrappers[method];
    }
    state.consoleRestore = () => { for (const method of ["warn", "error"]) if (console[method] === wrappers[method]) console[method] = originals[method]; state.consoleRestore = null; };
  }
  async function pdfLibrary() {
    installPdfDiagnostics();
    state.pdfLibrary ||= import("/vendor/pdfjs/build/pdf.mjs").then(lib => { lib.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/build/pdf.worker.mjs"; return lib; }).catch(error => { state.pdfLibrary = null; throw error; });
    return state.pdfLibrary;
  }
  async function pdfDocument(id) {
    const sessionId = state.session.session_id, key = `${sessionId}/${id}`;
    if (state.pdfs.has(key)) return state.pdfs.get(key).promise;
    if (state.pdfLoads.has(key)) return state.pdfLoads.get(key);
    const loading = loadPdfDocument(id, sessionId, key); state.pdfLoads.set(key, loading);
    try { return await loading; } finally { if (state.pdfLoads.get(key) === loading) state.pdfLoads.delete(key); }
  }
  async function loadPdfDocument(id, sessionId, key) {
    const lib = await pdfLibrary();
    const worker = new Worker("/takeoff-pdf-worker.mjs", { type: "module" });
    const onWarning = event => {
      if (typeof event.data?.ceasefire_pdf_warning !== "string") return;
      event.stopImmediatePropagation(); notePdfWarning(id, event.data.ceasefire_pdf_warning, sessionId);
    };
    worker.addEventListener("message", onWarning);
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => done(new Error("The PDF worker did not start within 20 seconds.")), 20000);
        const ready = event => { if (event.data?.ceasefire_pdf_ready === true) { event.stopImmediatePropagation(); done(); } };
        const failed = () => done(new Error("The PDF worker could not start."));
        function done(error) { clearTimeout(timer); worker.removeEventListener("message", ready); worker.removeEventListener("error", failed); error ? reject(error) : resolve(); }
        worker.addEventListener("message", ready); worker.addEventListener("error", failed);
      });
      if (sessionId !== state.session?.session_id) throw new Error("The project changed while opening the drawing.");
    } catch (error) { worker.removeEventListener("message", onWarning); worker.terminate(); throw error; }
    const pdfWorker = new lib.PDFWorker({ port: worker });
    const task = lib.getDocument({ worker: pdfWorker, url: `/api/takeoffs/sessions/${sessionId}/documents/${encodeURIComponent(id)}/file`,
      cMapUrl: "/vendor/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/vendor/pdfjs/standard_fonts/", wasmUrl: "/vendor/pdfjs/wasm/", iccUrl: "/vendor/pdfjs/iccs/",
      disableFontFace: true, useWasm: false, useWorkerFetch: true, stopAtErrors: true, enableXfa: false,
      maxImageSize: 64000000, canvasMaxAreaInBytes: 64000000, disableAutoFetch: true, disableStream: true });
    let destroyed = false;
    const entry = { promise: null, destroy: () => { if (destroyed) return; destroyed = true; worker.removeEventListener("message", onWarning); destroyPdfResources(task, pdfWorker, worker); } };
    entry.promise = boundedPdf(task.promise, "Opening PDF", () => entry.destroy());
    task.onPassword = () => { void entry.destroy(); message("Password-protected PDFs are not supported. Supply an authorised unlocked copy.", true); };
    state.pdfs.set(key, entry);
    while (state.pdfs.size > 2) { const oldest = [...state.pdfs.keys()].find(candidate => candidate !== key && candidate !== `${sessionId}/${state.document}`); if (!oldest) break; const evicted = state.pdfs.get(oldest); state.pdfs.delete(oldest); void evicted.destroy(); }
    try { const pdf = await entry.promise; entry.document = pdf; return pdf; } catch (error) { if (state.pdfs.get(key) === entry) state.pdfs.delete(key); entry.destroy(); throw error; }
  }
  async function releaseDocuments() { clearPdfTextLayer(); cancelQueuedZoom(); state.displayPage = null; state.displayKey = null; state.pageRotations.clear(); const tasks = [...state.pdfs.values()]; state.pdfs.clear(); state.pdfLoads.clear(); for (const task of state.thumbnailTasks.values()) task.cancel(); state.thumbnailTasks.clear(); state.thumbnailPages.clear(); state.pdfWarnings.clear(); state.consoleRestore?.(); await Promise.allSettled(tasks.map(task => task.destroy())); }
  async function autoCalibratePage(docId, page, sessionId, renderId) {
    const key = JSON.stringify([sessionId, docId, page]);
    state.autoScalePages ||= new Set();
    if (state.autoScalePages.has(key)) return;
    const task = state.queue.then(async () => {
      if (sessionId !== state.session?.session_id || renderId !== state.renderId || docId !== state.document || page !== state.page) return;
      if (activePageCalibrations().length) { state.autoScalePages.add(key); return; }
      working(true);
      try {
        const reply = await api(`/sessions/${sessionId}/auto-calibrate`, { expected_revision: state.session.revision, request_id: uuid(), document_id: docId, page });
        if (sessionId !== state.session?.session_id) return;
        accept(reply); state.autoScalePages.add(key);
        if (renderId === state.renderId && reply.auto_calibration?.status === "applied") {
          state.calibration = reply.auto_calibration.calibration_id;
          message("Page scale set from the PDF title block. Use Scale to review or change it.");
        }
        renderData();
      } finally { working(false); }
    });
    state.queue = task.catch(() => {});
    try { await task; } catch (error) {
      // Scale detection must not turn a successfully rendered page into a PDF failure.
      if (sessionId === state.session?.session_id && renderId === state.renderId) message(`Automatic scale could not be set. Use Scale to calibrate this page. ${error.message}`, true);
    }
  }
  function sourcePageKey() { return JSON.stringify([state.session?.session_id, state.document, state.page]); }
  function pageRotation() { return state.pageRotations.get(sourcePageKey()) || 0; }
  function pageDisplayKey() { return JSON.stringify([state.session?.session_id, state.document, state.page, pageRotation()]); }
  function pageViewport(page, scale, rotation = pageRotation()) {
    return page.getViewport({ scale, rotation: ((page.rotate || 0) + rotation) % 360 });
  }
  async function rotatePage(direction = 1) {
    if (state.busy || !state.document) return;
    const key = sourcePageKey();
    await flushSettings();
    if (key !== sourcePageKey()) throw new Error("The drawing changed. Rotate its current page again.");
    requireFinishedEdits();
    // This is a viewing preference, keyed to this session and original page.
    // Geometry, calibration, quantities and the retained PDF stay untouched.
    state.pageRotations.set(key, (pageRotation() + (direction === -1 ? -90 : 90) + 360) % 360);
    await renderPage();
  }
  function cancelQueuedZoom() {
    if (state.zoomFrame != null) { if (window.cancelAnimationFrame) window.cancelAnimationFrame(state.zoomFrame); else clearTimeout(state.zoomFrame); }
    clearTimeout(state.zoomTimer); state.zoomFrame = null; state.zoomTimer = null;
  }
  function displayViewport(viewport, anchor) {
    state.viewport = viewport;
    // Keep the last verified bitmap visible while PDF.js refines its resolution.
    // The paper and overlay always use the same displayed PDF transform.
    state.ui.canvas.style.width = `${viewport.width}px`; state.ui.canvas.style.height = `${viewport.height}px`;
    state.ui.overlay.setAttribute("viewBox", `0 0 ${viewport.width} ${viewport.height}`);
    state.ui.overlay.setAttribute("width", String(viewport.width)); state.ui.overlay.setAttribute("height", String(viewport.height));
    positionPdfTextLayer(viewport);
    state.ocrLayer?.reposition?.();
    if (anchor) { const point = G.transform(anchor.point, viewport.transform); positionPage(anchor.offset[0] - point[0], anchor.offset[1] - point[1]); }
    else positionPage(Math.max(24, (state.ui.viewport.clientWidth - viewport.width) / 2), Math.max(24, (state.ui.viewport.clientHeight - viewport.height) / 2));
    state.ui.zoom.textContent = `${Math.round(state.zoom * 100)}%`; renderOverlay();
  }
  function clearPdfTextSelection() {
    const selection = window.getSelection?.(), container = state.pdfText?.container;
    const recognized = state.ui?.pageWrap?.querySelector?.(".takeoff-ocr-text-layer");
    if ([container, recognized].some(layer => layer && (layer.contains(selection?.anchorNode) || layer.contains(selection?.focusNode)))) selection.removeAllRanges();
  }
  function clearPdfTextLayer() {
    clearPdfTextSelection(); state.pdfTextGeneration = (state.pdfTextGeneration || 0) + 1;
    state.pdfText?.task?.cancel(); state.pdfText?.container?.remove(); state.pdfText = null;
  }
  function positionPdfTextLayer(viewport = state.viewport) {
    const text = state.pdfText;
    if (!text?.container || !viewport || text.key !== state.displayKey) return;
    // PDF.js text spans use unrotated, top-left page coordinates. Compose that
    // basis with the exact bitmap transform, including CropBox and UserUnit.
    // Scaling this one container keeps native selections intact during zoom.
    const { pageX, pageY, pageWidth, pageHeight } = text.dims, [a, b, c, d, e, f] = viewport.transform;
    text.container.style.width = `${pageWidth}px`; text.container.style.height = `${pageHeight}px`;
    text.container.style.transform = `matrix(${a},${b},${-c},${-d},${a * pageX + c * (pageY + pageHeight) + e},${b * pageX + d * (pageY + pageHeight) + f})`;
  }
  function pdfTextProgress() {
    if (state.tool !== "text") return;
    const text = state.pdfText;
    setProgress(state.ui.pageWrap.querySelector?.(".takeoff-ocr-text-layer span") ? "Drag over recognized text to select it, then press Ctrl+C to copy. OCR can contain mistakes; check the original drawing."
      : text?.status === "empty" ? "This page has no selectable PDF text yet. Use OCR to recognize scanned text."
      : text?.status === "error" ? "PDF text selection is unavailable on this page. The original drawing remains visible."
      : text?.status === "ready" ? "Drag over PDF text to select it, then press Ctrl+C to copy (⌘C on Mac)."
      : "Loading selectable PDF text…");
  }
  async function ensurePdfTextLayer() {
    if (!state.ui || !state.displayPage || !state.viewport || state.displayKey !== pageDisplayKey()) return;
    const key = state.displayKey;
    if (state.pdfText?.key === key) { positionPdfTextLayer(); pdfTextProgress(); return state.pdfText.promise; }
    clearPdfTextLayer();
    const generation = state.pdfTextGeneration, page = state.displayPage;
    const text = state.pdfText = { key, status: "loading", dims: page.getViewport({ scale: 1, rotation: 0 }).rawDims };
    const current = () => generation === state.pdfTextGeneration && state.pdfText === text && key === state.displayKey && key === pageDisplayKey();
    pdfTextProgress();
    text.promise = (async () => {
      try {
        const lib = await pdfLibrary(); if (!current()) return;
        const content = await boundedPdf(page.getTextContent(), "Reading selectable PDF text", () => text.task?.cancel());
        if (!current()) return;
        const container = text.container = node("div", "takeoff-text-layer"); window.CeasefireI18n.attr(container, "aria-label", "Original PDF text");
        const task = text.task = new lib.TextLayer({ textContentSource: content, container, viewport: page.getViewport({ scale: 1, rotation: 0 }) });
        await boundedPdf(task.render(), "Preparing selectable PDF text", () => task.cancel());
        if (!current()) { task.cancel(); return; }
        text.divs = task.textDivs.filter((div, index) => task.textContentItemsStr[index]);
        text.status = content.items.some(item => item.str?.trim()) ? "ready" : "empty";
        container.dataset.textState = text.status; positionPdfTextLayer(); state.ui.pageWrap.append(container); pdfTextProgress();
        void state.ocrLayer?.render();
      } catch (error) {
        if (!current()) return;
        text.task?.cancel(); text.container?.remove(); text.container = null; text.status = "error"; pdfTextProgress();
      }
    })();
    return text.promise;
  }
  async function renderPage(anchor = null, { refine = false } = {}) {
    const endActivity = window.CeasefireActivity?.begin();
    try {
    invalidateSearchContext();
    if (state.visualSample && state.visualSample.key !== pageDisplayKey()) state.visualSample.cancel();
    cancelQueuedZoom();
    if (!state.ui || !state.document) { clearPdfTextLayer(); ++state.renderId; state.pending?.cancel?.(); state.pending = null; state.displayPage = null; state.displayKey = null; state.viewport = null; if (state.ui) { state.ui.pageWrap.hidden = true; state.ui.empty.hidden = false; } return; }
    const contextKey = JSON.stringify([state.session?.session_id, state.document, state.page, state.mode, pageRotation()]);
    if (state.planContextKey !== contextKey) { resetPlanInteraction(); state.planContextKey = contextKey; }
    const renderId = ++state.renderId, docId = state.document, pageNumber = state.page, sessionId = state.session.session_id, displayKey = pageDisplayKey(), zoom = state.zoom, rotation = pageRotation();
    const retainDisplay = refine && state.displayKey === displayKey && !!state.viewport;
    // Refining the same page must preserve a page number the user is typing.
    if (!retainDisplay || document.activeElement !== state.ui.page) state.ui.page.value = String(pageNumber);
    state.ui.pageCount.textContent = `/ ${currentDocument().pages.length}`; setProgress(`Rendering ${currentDocument().name}, page ${pageNumber}…`);
    state.zoomAnchor = anchor;
    if (!retainDisplay) { clearPdfTextLayer(); state.viewport = null; state.displayPage = null; state.displayKey = null; if (!anchor) state.ui.pageWrap.hidden = true; state.ui.overlay.replaceChildren(); }
    updatePresentationTools();
    state.ui.empty.hidden = true;
    state.pending?.cancel?.(); state.pending = null;
    for (const task of state.thumbnailTasks.values()) task.cancel(); state.thumbnailTasks.clear();
    try {
      const pdf = await pdfDocument(docId), page = await pdfPage(pdf, docId, pageNumber, sessionId);
      if (renderId !== state.renderId) return;
      const viewport = pageViewport(page, zoom, rotation);
      const ratio = Math.min(window.devicePixelRatio || 1, 2, 16384 / Math.max(viewport.width, viewport.height), Math.sqrt(16000000 / (viewport.width * viewport.height)));
      if (!(ratio > 0) || viewport.width > 40000 || viewport.height > 40000) throw new Error("This zoom is too large to display safely. Use Fit page.");
      const canvas = node("canvas"); canvas.width = Math.max(1, Math.floor(viewport.width * ratio)); canvas.height = Math.max(1, Math.floor(viewport.height * ratio)); canvas.style.width = `${viewport.width}px`; canvas.style.height = `${viewport.height}px`; window.CeasefireI18n.attr(canvas, "aria-label", "Original PDF page");
      const render = page.render({ canvasContext: canvas.getContext("2d"), viewport, transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0] }); state.pending = render;
      await boundedPdf(render.promise, `Rendering PDF page ${pageNumber}`, () => { render.cancel(); discardPdf(docId, sessionId, pdf); }); if (renderId !== state.renderId || sessionId !== state.session?.session_id) return;
      state.ui.canvas.replaceWith(canvas); state.ui.canvas = canvas; state.viewport = viewport; state.displayPage = page; state.displayKey = displayKey; state.ui.overlay.setAttribute("viewBox", `0 0 ${viewport.width} ${viewport.height}`); state.ui.overlay.setAttribute("width", String(viewport.width)); state.ui.overlay.setAttribute("height", String(viewport.height));
      state.ui.pageWrap.hidden = false;
      positionPdfTextLayer(viewport);
      if (retainDisplay) {
        // Panning/scrolling while the new bitmap renders must not snap back to
        // the position at which that render started. Its CSS size is unchanged.
      } else if (anchor) {
        const position = G.transform(anchor.point, viewport.transform);
        positionPage(anchor.offset[0] - position[0], anchor.offset[1] - position[1]);
      } else positionPage(Math.max(24, (state.ui.viewport.clientWidth - viewport.width) / 2), Math.max(24, (state.ui.viewport.clientHeight - viewport.height) / 2));
      state.ui.zoom.textContent = `${Math.round(state.zoom * 100)}%`; setProgress(`${currentDocument().name} · Page ${pageNumber} · Original source`); renderOverlay();
      const warnings = documentWarnings(docId);
      const previous = snapshot()?.render_checks?.find(check => check.document_id === docId && check.page === pageNumber);
      const alreadyVerified = retainDisplay && !warnings.length && previous?.success === true && !previous.warnings.length && previous.sha256 === documentById(docId)?.sha256;
      if (!alreadyVerified) await command("record_render", { document_id: docId, page: pageNumber, success: warnings.length === 0, warnings }, () => renderId === state.renderId);
      if (warnings.length) message(`PDF content could not be verified. Review and confirmation are blocked. ${warnings.join(" ")}`, true);
      else if (state.pageError?.document_id === docId && state.pageError.page === pageNumber) { if (window.CeasefireI18n.source(state.ui.message) === state.pageError.notice) message(); state.pageError = null; }
      if (!warnings.length) await autoCalibratePage(docId, pageNumber, sessionId, renderId);
      if (renderId === state.renderId && state.tool === "text") void ensurePdfTextLayer();
      if (renderId === state.renderId && state.searchHits.length) void updateSearchGeometry();
      if (renderId === state.renderId) void state.ocrLayer?.render();
      state.visualSearch?.sync();
      void renderThumbnails(pdf, renderId, docId);
      return renderId === state.renderId;
    } catch (error) {
      if (renderId !== state.renderId || error.name === "RenderingCancelledException") return;
      await recordPdfFailure(docId, pageNumber, error, sessionId, true, () => renderId === state.renderId);
    } finally { if (renderId === state.renderId) { state.pending = null; state.zoomAnchor = null; } }
    } finally { endActivity?.(); }
  }
  async function renderThumbnails(pdf, renderId, docId) {
    const sessionId = state.session?.session_id, buttons = [...state.ui.thumbnails?.querySelectorAll("[data-page]") || []];
    for (const el of buttons) {
      if (renderId !== state.renderId) return;
      if (el.dataset.previewReady === "true") continue;
      let render, canvas;
      try {
        const page = await pdfPage(pdf, docId, Number(el.dataset.page), sessionId); if (renderId !== state.renderId) return;
        const natural = page.getViewport({ scale: 1 });
        if (![natural.width, natural.height].every(value => Number.isFinite(value) && value > 0)) throw new Error("The source page has invalid dimensions.");
        const viewport = page.getViewport({ scale: Math.min(110 / natural.width, 145 / natural.height) });
        // Cancellation is asynchronous inside PDF.js. Never let two render
        // tasks share a canvas, even when the previous task was cancelled.
        canvas = node("canvas"); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
        render = page.render({ canvasContext: canvas.getContext("2d"), viewport }); state.thumbnailTasks.set(canvas, render); state.thumbnailPages.set(canvas, { document_id: docId, page: Number(el.dataset.page) });
        await boundedPdf(render.promise, `Rendering PDF preview ${el.dataset.page}`, () => { render.cancel(); discardPdf(docId, sessionId, pdf); });
        if (renderId === state.renderId && el.isConnected) { el.querySelector("canvas").replaceWith(canvas); el.dataset.previewReady = "true"; }
      } catch (error) {
        if (renderId === state.renderId && error.name !== "RenderingCancelledException") { el.append(uiNode("small", "", "Preview unavailable")); if (error.name === "PdfTimeoutError") { await recordPdfFailure(docId, Number(el.dataset.page), error, sessionId, false, () => renderId === state.renderId); return; } notePdfWarning(docId, `Page ${el.dataset.page} preview failed: ${error.message}`); }
      } finally { if (canvas && state.thumbnailTasks.get(canvas) === render) state.thumbnailTasks.delete(canvas); if (canvas) state.thumbnailPages.delete(canvas); }
    }
  }
  async function fitPage(snapToHeader = false) {
    if (state.gesture) throw new Error("Finish or cancel the current selection or move before fitting the page.");
    // Only the explicit Fit page action scrolls the browser. Automatic fits
    // after uploads keep the user's current position in the workspace.
    if (snapToHeader) revealDrawingPanel(state.ui.viewport, false, 0);
    if (!state.document) return; const docId = state.document, pageNumber = state.page, sessionId = state.session?.session_id, renderId = state.renderId, fitId = state.fitId = (state.fitId || 0) + 1;
    const current = () => fitId === state.fitId && renderId === state.renderId;
    try {
      const pdf = await pdfDocument(docId), page = await pdfPage(pdf, docId, pageNumber, sessionId), viewport = pageViewport(page, 1);
      if (!current() || docId !== state.document || pageNumber !== state.page || sessionId !== state.session?.session_id) return;
      const gutter = Math.max(25, (state.ui.viewerTop?.offsetHeight || 0) + 20, (state.ui.pageControls?.offsetHeight || 0) + 20);
      state.zoom = Math.max(0.05, Math.min((state.ui.viewport.clientWidth - 50) / viewport.width, Math.max(50, state.ui.viewport.clientHeight - gutter * 2) / viewport.height));
      const expectedRender = state.renderId + 1;
      if (state.displayKey === pageDisplayKey() && state.viewport) { cancelQueuedZoom(); displayViewport(pageViewport(page, state.zoom), null); await renderPage(null, { refine: true }); }
      else await renderPage();
      if (fitId === state.fitId && expectedRender === state.renderId && docId === state.document && pageNumber === state.page && sessionId === state.session?.session_id && state.displayKey === pageDisplayKey()) return { fitId, renderId: expectedRender, displayKey: state.displayKey };
    } catch (error) { await recordPdfFailure(docId, pageNumber, error, sessionId, true, current); }
  }
  async function zoomBy(factor, cursor) {
    if (state.gesture) return;
    if (!state.document || !Number.isFinite(factor) || factor <= 0) return;
    let anchor = state.zoomAnchor;
    if (state.viewport) {
      const frame = state.ui.viewport.getBoundingClientRect();
      const screen = cursor || [frame.left + state.ui.viewport.clientWidth / 2, frame.top + state.ui.viewport.clientHeight / 2];
      anchor = { point: drawingPoint({ clientX: screen[0], clientY: screen[1] }), offset: [screen[0] - frame.left - (state.ui.viewport.clientLeft || 0), screen[1] - frame.top - (state.ui.viewport.clientTop || 0)] };
    }
    if (!anchor) return;
    const zoom = Math.max(0.05, Math.min(8, state.zoom * factor));
    if (zoom === state.zoom) return;
    state.panCleanup?.();
    if (!state.displayPage || state.displayKey !== pageDisplayKey()) { state.zoom = zoom; await renderPage(anchor); return; }
    const viewport = pageViewport(state.displayPage, zoom);
    if (![viewport.width, viewport.height].every(value => Number.isFinite(value) && value > 0 && value <= 40000)) return;
    state.zoom = zoom; state.zoomAnchor = anchor;
    // Invalidate an older refinement immediately, before the next animation
    // frame. Rapid wheel/pinch events share one preview and one settled render.
    ++state.renderId; state.pending?.cancel?.(); state.pending = null; clearTimeout(state.zoomTimer);
    if (state.zoomFrame != null) return;
    const key = state.displayKey;
    const preview = () => {
      state.zoomFrame = null;
      if (key !== pageDisplayKey() || key !== state.displayKey || !state.displayPage) return;
      displayViewport(pageViewport(state.displayPage, state.zoom), state.zoomAnchor); state.zoomAnchor = null;
      state.zoomTimer = setTimeout(() => { state.zoomTimer = null; if (key === pageDisplayKey() && key === state.displayKey) void safely(() => renderPage(null, { refine: true })); }, 120);
    };
    state.zoomFrame = window.requestAnimationFrame ? window.requestAnimationFrame(preview) : setTimeout(preview, 0);
  }
  function toggleDrawingTool(tool) {
    if (state.busy) return;
    if (state.tool === tool && !["select", "pan", "text"].includes(tool)) {
      if (state.modal || state.countFinishing || state.physicalPlacing) throw new Error("Finish the current count or dialog first.");
      cancelTrace(); setProgress("Drawing cancelled. Recorded items are unchanged."); return;
    }
    setTool(tool);
  }
  function setTool(tool, target = {}) {
    state.lastDrawingClick = null;
    if (state.busy) return;
    if (state.modal || state.countFinishing || state.physicalPlacing) throw new Error("Finish the current count or dialog first.");
    if (tool === "count-only" && !["steel", "duct"].includes(state.mode)) throw new Error("Count-only items belong to Steel or Duct.");
    if (tool === "measure" && !isArea()) throw new Error("Length measurements belong to Walls or Slabs.");
    if (tool === "count" && !["steel", "duct", "physical"].includes(state.mode)) throw new Error("Count is available for steel members, duct runs and penetration barriers.");
    if (tool === "count" && state.mode === "physical") { if (physicalGraph()?.version === 1) throw new Error("Legacy physical records remain read-only. Use Service Plans for new barrier markers."); if (physicalUnfinished()) throw new Error("Apply or discard unfinished physical edits before placing a marker."); }
    if (state.gesture) throw new Error("Finish or cancel the current selection or move first.");
    if (!state.viewport && tool !== "select" && tool !== "pan") throw new Error("Open a successfully rendered page first.");
    if (state.points.length) throw new Error("Finish or cancel the current trace first.");
    if (state.mode === "physical" && !["select", "pan", "text", "calibrate", "viewport", "count", "pdf-count", "signature", "initial-pages"].includes(tool) && !(tool.startsWith("graphic-") && (X?.tools || X?.kinds)?.includes(tool.slice(8)))) throw new Error("Choose a source annotation or PDF markup tool for this physical draft.");
    if (isArea() && ["trace", "cite"].includes(tool) || !isArea() && ["polygon", "exclusion"].includes(tool)) throw new Error("Choose a drawing tool for the current takeoff mode.");
    if (!["select", "pan", "text"].includes(tool) && (state.formDirty || state.settingsDirty)) throw new Error("Apply or discard the unfinished item edits or settings before using a drawing tool.");
    if (["trace", "measure", "polygon"].includes(tool) && !state.calibration && !activePageCalibrations().length) throw new Error("Choose or create the applicable calibration before tracing.");
    if (state.pendingViewport && tool !== "calibrate") throw new Error("Calibrate or cancel the unfinished viewport first.");
    if (tool === "exclusion" && !target.exclusionItemId) throw new Error("Select one surface before adding an exclusion.");
    state.controlPoint = null; state.controlMenu = false; state.markupMenu = null; state.traceCursor = null; state.retraceId = target.retraceId || null; state.exclusionItemId = target.exclusionItemId || null; state.calibrationTarget = target.viewportId || null;
    if (tool !== "text") clearPdfTextSelection();
    state.physicalPlacementTarget = null; state.tool = tool; if (tool !== "signature") state.signatureDraft = null; state.doubleClickEndpointValid = false; state.ui.viewport.dataset.tool = tool;
    if (tool === "calibrate" && state.ui.scaleControls) toggleScaleControls(false);
    if (["count", "count-only", "pdf-count"].includes(tool)) { resetCountDraft(); state.settingsOpen = false; state.settingsEditor = null; state.viewportsOpen = false; renderSettingsPanel(); renderViewportPanel(); }
    for (const el of state.ui.root.querySelectorAll("[data-tool]")) if (el.tagName === "BUTTON") el.classList.toggle("takeoff-tool-active", el.dataset.tool === tool);
    // Select-only handles must not intercept the first pan or trace pointer.
    renderOverlay();
    state.ui.viewport.focus();
    setProgress(({ "count-only": "Click once for each item. Double-click or Enter finishes the count. These counts stay in this register.", measure: "Click along the length, then double-click or Enter to finish the measurement.", count: "Click once for each steel member and enter its length manually. Double-click or Enter finishes without adding a marker. All members in this count share the same details; start another Count for different details. Right-click cancels the unfinished count.", viewport: "Click the first corner, then double-click the opposite corner to finish a rectangular viewport and choose its scale. A single click adjusts the opposite corner; Enter finishes two chosen corners. Right-click cancels; Backspace removes the last corner.", calibrate: state.pendingViewport || state.calibrationTarget ? "Click both endpoints of a known dimension inside the selected viewport." : "Click the two endpoints of a known distance on this drawing.", trace: "Click each vertex along one object. Double-click or Enter completes it. Right-click cancels; Backspace removes the last point.", polygon: `${surfaceHelp} Click each boundary vertex, then double-click or Enter. The final edge closes automatically.`, exclusion: "Trace the excluded opening strictly inside the selected surface. Double-click or Enter closes the boundary.", cite: "Click opposite corners around the source dimension or schedule entry. Enter its stated length next.", pan: "Drag the drawing to pan.", select: "Select a markup or register row to view its source and edit it in the register." })[tool] || "");
    if (tool === "count" && state.mode === "physical") setProgress("Click the drawing to place one barrier marker. Enter or select its substrate details, then add its services in Item Details. Each marker's callout updates from those records; drawing scale does not change service quantities.");
    if (tool === "callout") setProgress("Click the drawing to add a free Call-out, then type its Item Details. It does not add a register item or quantity.");
    if (tool === "pdf-count") setProgress(state.mode === "physical"
      ? "Click each marker and enter its item. Enter or double-click finishes the count."
      : "Click each marker and enter its length manually. Enter or double-click finishes the count. These marks stay on the PDF and do not add register rows.");
    if (tool === "text") void ensurePdfTextLayer();
  }
  function cancelTrace() { state.visualSample?.cancel(); graphicsUI?.cancel?.(true); initialPagesUI?.cancel(); state.signatureDraft = null; clearPdfTextSelection(); state.physicalPlacementTarget = null; cancelSelectionGesture(); resetCountDraft(); state.pendingViewport = null; state.calibrationTarget = null; state.retraceId = null; state.exclusionItemId = null; state.points = []; state.traceCursor = null; state.markupMenu = null; state.doubleClickEndpointValid = false; state.tool = "select"; if (state.ui) { state.ui.viewport.dataset.tool = "select"; for (const el of state.ui.root?.querySelectorAll("button[data-tool]") || []) el.classList.toggle("takeoff-tool-active", el.dataset.tool === "select"); renderOverlay(); } window.CeasefireProject?.changed?.(); }
  function resetCountDraft() {
    for (const entry of state.countEntries) clearTimeout(entry.timer);
    state.countGeneration++; state.countEntries = []; state.countDefaultLength = null; state.countDefaultItem = null; state.countFields = null; state.countLastClick = null; state.countFinishing = false; state.countQueue = Promise.resolve(); state.countContinuation = null;
  }
  function refreshCountDraft() { state.points = state.countEntries.map(entry => entry.point); renderOverlay(); window.CeasefireProject?.changed?.(); }
  function removePendingCount(entry) {
    clearTimeout(entry?.timer); state.countEntries = state.countEntries.filter(value => value !== entry);
    if (state.tool === "count-only") { state.countLastClick = null; state.traceCursor = null; state.doubleClickEndpointValid = false; }
    refreshCountDraft();
  }
  function currentCountEntry(entry) { return entry.generation === state.countGeneration && ["count", "pdf-count"].includes(state.tool) && entry.sessionId === state.session?.session_id && entry.documentId === state.document && entry.page === state.page && state.countEntries.includes(entry); }
  function isItemCount() { return state.tool === "pdf-count" && state.mode === "physical"; }
  function queueCountMarker(entry) {
    clearTimeout(entry.timer);
    const task = state.countQueue.then(async () => {
      if (!currentCountEntry(entry) || entry.length_m != null || entry.item != null) return;
      const revision = state.session?.revision;
      if (isItemCount()) {
        let item = state.countDefaultItem;
        if (item == null) {
          const answer = await ask("Count", [["item", "Item", "text", "", true], ["reuse", "Use this item for additional counts", "checkbox", false]], "", "Place marker", controls => {
            controls[0].control.maxLength = 200;
            controls[0].control.pattern = ".*\\S.*";
          });
          if (!currentCountEntry(entry)) return;
          if (revision !== state.session?.revision) throw new Error("The count changed before it could finish.");
          if (!answer) { removePendingCount(entry); return; }
          item = answer.item.trim();
          if (!item) throw new Error("Enter an item for each count marker.");
          if (answer.reuse) state.countDefaultItem = item;
        }
        entry.item = item;
        refreshCountDraft();
        return;
      }
      if (state.countDefaultLength != null) { entry.length_m = state.countDefaultLength; refreshCountDraft(); return; }
      const creation = state.tool !== "pdf-count" && !state.countFields && !state.countContinuation, calculator = state.ui.target.value;
      const data = await ask("Counted member length", [...(creation ? creationFields(state.mode).filter(([key]) => key !== "quantity") : []), ["length_mm", "Manual Length (mm)", "number", "", true], ["reuse", "Use this length for additional counts", "checkbox", false]], "Enter the real length. Marker positions and drawing scale never calculate this length.", "Place marker", async (controls, ready) => { const length = controls.find(field => field.control.name === "length_mm").control; length.min = "0.000001"; length.max = "1000000000000000"; if (creation) await configureSteelCreation(controls, calculator, ready); }, ["steel", "duct"].includes(state.mode));
      if (!currentCountEntry(entry)) return;
      if (revision !== state.session?.revision) throw new Error("The count changed during length entry. Cancel and restart this count.");
      if (!data) { removePendingCount(entry); return; }
      if (!(data.length_mm > 0) || !Number.isFinite(data.length_mm) || data.length_mm > 1e15) throw new Error("Manual Length (mm): enter a positive finite length no greater than 1,000,000,000,000,000 mm.");
      if (creation) { const { length_mm, reuse, duct_size, ...values } = data; state.countFields = { ...values, ...(state.mode === "duct" ? { ...parseDuctSize(duct_size), shape: "rectangular" } : {}) }; }
      entry.length_m = data.length_mm / 1000; state.countDefaultLength = data.reuse ? entry.length_m : null; refreshCountDraft();
    });
    state.countQueue = task.catch(error => { message(error.message, true); }); return task;
  }
  function stageCountMarker(point, event) {
    if (state.countFinishing) return;
    if (state.countEntries.length >= 10000) throw new Error("A count supports at most 10,000 markers.");
    const detail = isItemCount() ? { item: state.countDefaultItem } : { length_m: state.countDefaultLength };
    const entry = { point: [...point], ...detail, generation: state.countGeneration, sessionId: state.session?.session_id, documentId: state.document, page: state.page, timeStamp: event.timeStamp, client: [event.clientX, event.clientY] };
    state.countEntries.push(entry); state.countLastClick = entry; refreshCountDraft();
    // A double-click finishes the count. Defer its first click's marker dialog
    // so it can be removed without an extra marker or a modal stealing focus.
    entry.timer = setTimeout(() => { if (currentCountEntry(entry)) void safely(() => queueCountMarker(entry)); }, 500);
  }
  async function finishCount() {
    if (state.countFinishing || state.busy || state.modal || !["count", "pdf-count"].includes(state.tool)) return;
    const generation = state.countGeneration, tool = state.tool; state.countFinishing = true;
    try {
      for (const entry of [...state.countEntries]) await queueCountMarker(entry);
      if (generation !== state.countGeneration || state.tool !== tool) return;
      if (!state.countEntries.length) { cancelTrace(); return; }
      const named = isItemCount();
      if (named && state.countEntries.some(entry => !entry.item?.trim())) throw new Error("Enter an item for each count marker.");
      if (!named && state.countEntries.some(entry => !(entry.length_m > 0) || !Number.isFinite(entry.length_m))) throw new Error("Every count marker requires a positive manual length.");
      const continuation = state.countContinuation;
      if (continuation) continuationTarget(continuation);
      const sessionId = state.session.session_id, revision = state.session.revision, mode = state.mode, documentId = state.document, page = state.page, sourceHash = currentDocument()?.sha256;
      const fields = clone(state.countFields || {}), draft = JSON.stringify([state.countEntries, state.countFields]);
      const current = () => generation === state.countGeneration && sessionId === state.session?.session_id && mode === state.mode && documentId === state.document && page === state.page && sourceHash === currentDocument()?.sha256 && state.tool === tool;
      const createGuard = () => { if (!current() || revision !== state.session.revision || state.formDirty || state.settingsDirty || draft !== JSON.stringify([state.countEntries, state.countFields])) throw new Error("The count or source changed before it could finish. Start the count again."); return true; };
      if (tool === "pdf-count") {
        const geometry = { points: state.countEntries.map(entry => [...entry.point]) };
        if (named) geometry.item_names = state.countEntries.map(entry => entry.item);
        else geometry.lengths_m = state.countEntries.map(entry => entry.length_m);
        const graphic = { mode: signatureMode(), document_id: documentId, source_sha256: sourceHash, page,
          kind: "count", geometry, text: "", appearance: X.defaults() };
        const reply = await command("create_graphic", { graphic }, createGuard);
        if (!reply || !current()) return;
        cancelTrace(); state.selected.clear(); state.countSelection.clear();
        await graphicsUI.select(reply.created_graphic_id, true);
        message("Count placed on the PDF. No register rows were added."); return;
      }
      const markers = state.countEntries.map(entry => ({ point: [...entry.point], length_m: entry.length_m }));
      const reply = continuation
        ? await command("continue_count", { item_id: continuation.itemId, markers }, () => { if (state.formDirty || state.settingsDirty || generation !== state.countGeneration) throw new Error("The count changed before it could finish."); continuationTarget(continuation); return true; })
        : await command("add_count_items", { mode, document_id: documentId, page, markers, fields, appearance: newMarkupAppearance() }, createGuard);
      if (!reply || !current()) return;
      cancelTrace(); state.countSelection.clear(); state.selected = new Set(reply.regrouped_item_ids || reply.created_item_ids); state.settingsOpen = true; state.settingsEditor = null; state.viewportsOpen = false; renderViewportPanel(); renderSelection();
      message(continuation ? "Count continued with the same details. Confirm changed rows before updating their linked schedules." : "Count recorded in the main register. Marker quantity cannot be typed.");
    } finally { if (generation === state.countGeneration) state.countFinishing = false; }
  }
  function drawingPointer(event) {
    if (state.mode === "physical" && state.tool === "count" && event.detail > 1) return;
    // Re-rendering a hit shape after the first click can suppress the browser's
    // dblclick event. Its second click still carries detail=2 on the overlay.
    if (["count", "pdf-count", "count-only", "viewport"].includes(state.tool) && event.detail === 2) { void safely(() => finishTraceFromDoubleClick(event)); return; }
    if (event.detail > 1) return;
    state.doubleClickEndpointValid = false;
    if (state.busy || state.modal || state.countFinishing || state.physicalPlacing || !state.viewport || !["calibrate", "trace", "measure", "count-only", "count", "pdf-count", "cite", "polygon", "exclusion", "viewport", "callout", "signature"].includes(state.tool) || event.button !== 0) return;
    if (state.formDirty || state.settingsDirty) { message("Apply or discard the unfinished item edits or settings before continuing the drawing tool.", true); return; }
    if (["polygon", "exclusion"].includes(state.tool) && state.points.length >= areaTraceLimit()) { message("A surface supports at most 1,000 total vertices across its outer boundary and all exclusions. Finish or cancel this trace.", true); return; }
    event.preventDefault(); const rect = state.ui.overlay.getBoundingClientRect(); const p = G.inverse([(event.clientX - rect.left) * state.viewport.width / rect.width, (event.clientY - rect.top) * state.viewport.height / rect.height], state.viewport.transform);
    const view = pageMetadata()?.view; if (view && (p[0] < view[0] || p[1] < view[1] || p[0] > view[2] || p[1] > view[3])) return;
    if (state.tool === "callout") { void safely(() => createFreeCallout(p)); return; }
    if (state.tool === "signature") { void safely(() => createSignature(p)); return; }
    if (state.tool === "count-only") { state.points.push(p); state.countEntries.push({ point: [...p] }); state.countLastClick = { timeStamp: event.timeStamp, client: [event.clientX, event.clientY] }; renderOverlay(); window.CeasefireProject?.changed?.(); return; }
    if (state.tool === "count") { void safely(() => state.mode === "physical" ? placePhysicalMarker(p) : stageCountMarker(p, event)); return; }
    if (state.tool === "pdf-count") { void safely(() => stageCountMarker(p, event)); return; }
    if (state.pendingViewport && !inViewport(p, state.pendingViewport.region)) { message("Both calibration points must be inside the viewport.", true); return; }
    if (state.calibrationTarget) { const target = activePageCalibrations().find(value => value.id === state.calibrationTarget); if (!target?.region || !inViewport(p, target.region)) { message("Both calibration points must be inside the selected viewport.", true); return; } }
    if (state.tool === "viewport") {
      state.points = state.points.length ? [state.points[0], p] : [p];
      state.doubleClickEndpointValid = true; state.traceCursor = null;
      renderOverlay(); window.CeasefireProject?.changed?.(); return;
    }
    if (["trace", "measure", "polygon"].includes(state.tool) && !state.points.length && !state.retraceId) {
      const calibrations = activePageCalibrations(), scoped = calibrations.filter(value => value.region && inViewport(p, value.region));
      if (scoped.length > 1) { message("This point is on more than one viewport boundary. Start clearly inside one viewport.", true); return; }
      if (scoped.length) state.calibration = scoped[0].id;
      else if (!calibrations.some(value => value.id === state.calibration && !value.region)) {
        const pageScales = calibrations.filter(value => !value.region);
        if (pageScales.length !== 1) { message("Select the applicable page calibration before starting outside a viewport.", true); return; }
        state.calibration = pageScales[0].id;
      }
      renderCalibrations();
    }
    if (["trace", "measure", "polygon", "exclusion"].includes(state.tool)) {
      const calibration = (snapshot()?.calibrations || []).find(value => value.id === state.calibration);
      if (calibration?.region && !inViewport(p, calibration.region)) { message("This trace cannot leave its viewport. Split the object at the scale boundary.", true); return; }
      state.doubleClickEndpointValid = true;
      if (state.points.length && Math.hypot(p[0] - state.points.at(-1)[0], p[1] - state.points.at(-1)[1]) < 1e-8) return;
    }
    state.points.push(p); state.traceCursor = null; renderOverlay(); window.CeasefireProject?.changed?.();
    if (state.points.length === 2 && state.tool === "calibrate") void safely(addCalibration);
    else if (state.points.length === 2 && state.tool === "cite") void safely(finishCitation);
  }
  async function finishTraceFromDoubleClick(event) {
    if (graphicsUI?.isTool()) { event.preventDefault(); if (!state.busy && !state.modal && state.points.length > 1) await graphicsUI.finish(); return; }
    if (state.mode === "physical" && state.tool === "count") return;
    if (state.tool === "count-only") {
      event.preventDefault(); if (state.busy || state.modal || state.countFinishing) return;
      const entry = state.countLastClick; if (entry && event.timeStamp - entry.timeStamp <= 700 && Math.hypot(event.clientX - entry.client[0], event.clientY - entry.client[1]) < 5) { state.points.pop(); state.countEntries.pop(); }
      state.countLastClick = null; await finishStandaloneCount(); return;
    }
    if (["count", "pdf-count"].includes(state.tool)) {
      event.preventDefault(); if (state.busy || state.modal || state.countFinishing) return;
      const entry = state.countLastClick;
      if (entry && currentCountEntry(entry) && event.timeStamp - entry.timeStamp <= 700 && Math.hypot(event.clientX - entry.client[0], event.clientY - entry.client[1]) < 5) removePendingCount(entry);
      state.countLastClick = null; await finishCount(); return;
    }
    if (!["trace", "measure", "polygon", "exclusion", "viewport"].includes(state.tool)) return;
    event.preventDefault();
    if (!state.doubleClickEndpointValid || state.busy || state.modal || !state.viewport) return;
    state.doubleClickEndpointValid = false;
    await finishTrace();
  }
  function positionPage(left, top) {
    if (!state.viewport || ![left, top].every(Number.isFinite)) return;
    const { viewport: frame, panSpace, pageWrap } = state.ui;
    // Rebase the scrollable workspace around the requested screen position.
    // Page coordinates and PDF transforms never change when the paper is panned.
    const x = Math.max(frame.clientWidth, left + frame.clientWidth), y = Math.max(frame.clientHeight, top + frame.clientHeight);
    panSpace.style.width = `${Math.max(x + state.viewport.width + frame.clientWidth, x - left + frame.clientWidth * 2)}px`;
    panSpace.style.height = `${Math.max(y + state.viewport.height + frame.clientHeight, y - top + frame.clientHeight * 2)}px`;
    pageWrap.style.left = `${x}px`; pageWrap.style.top = `${y}px`;
    frame.scrollLeft = x - left; frame.scrollTop = y - top;
    // Browsers can quantize scroll offsets. Absorb the actual scroll remainder
    // in the paper position so sequential zoom frames retain the cursor anchor.
    pageWrap.style.left = `${left + frame.scrollLeft}px`; pageWrap.style.top = `${top + frame.scrollTop}px`;
  }
  function beginPan(event) {
    if (state.tool !== "pan" || event.button !== 0 || !state.viewport) return;
    state.panCleanup?.();
    event.preventDefault(); const element = state.ui.viewport, frame = element.getBoundingClientRect(), page = state.ui.pageWrap.getBoundingClientRect();
    const initial = [event.clientX, event.clientY, page.left - frame.left - element.clientLeft, page.top - frame.top - element.clientTop], displayKey = pageDisplayKey(), transform = JSON.stringify(state.viewport.transform);
    const move = next => { if (next.pointerId !== event.pointerId || displayKey !== pageDisplayKey() || transform !== JSON.stringify(state.viewport?.transform) || state.tool !== "pan") return; next.preventDefault(); positionPage(initial[2] + next.clientX - initial[0], initial[3] + next.clientY - initial[1]); };
    const done = next => { if (next && next.pointerId !== event.pointerId) return; element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", done); element.removeEventListener("pointercancel", done); element.removeEventListener("lostpointercapture", done); state.panCleanup = null; if (element.hasPointerCapture?.(event.pointerId)) element.releasePointerCapture(event.pointerId); };
    state.panCleanup = done; element.addEventListener("pointermove", move); element.addEventListener("pointerup", done); element.addEventListener("pointercancel", done); element.addEventListener("lostpointercapture", done); element.setPointerCapture(event.pointerId);
  }
  function drawableItems() {
    return visibleItems().filter(item => item.geometry && (item.measurement || item.purpose === "count-only") && !state.hidden.has(item.id) && item.geometry.document_id === state.document && item.geometry.page === state.page);
  }
  async function clearDrawingSelection() {
    state.lastDrawingClick = null;
    const savingSettings = state.settingsEditor?.applying;
    if (state.tool !== "select" || state.busy && !savingSettings || state.modal || state.gesture || state.physicalPlacing || !(state.selected.size || state.physicalSelected.size || state.legendSelected || state.annotationSelected || state.signatureSelected || state.graphicIds.length || state.settingsOpen)) return;
    const intent = () => JSON.stringify([pageDisplayKey(),signatureMode(),state.tool,state.graphicIds,state.signatureSelected,state.annotationSelected,state.legendSelected,[...state.selected],[...state.physicalSelected],state.settingsOpen,state.settingsEditor?.key]), before=intent();
    if (!await discardEditor() || before!==intent()) return;
    state.selected.clear(); state.countSelection.clear(); state.legendSelected = null; state.annotationSelected = null; state.graphicSelected = null; state.signatureSelected = null; state.graphicSelected = null; state.controlPoint = null; state.controlMenu = false; state.markupMenu = null; state.hovered = null;
    state.settingsOpen = false; state.settingsEditor = null;
    if (state.mode === "physical") { await state.physicalUI?.clearSelection(); state.physicalHovered = null; }
    renderSelection();
  }
  function drawingPoint(event) {
    const rect = state.ui.overlay.getBoundingClientRect();
    return G.inverse([(event.clientX - rect.left) * state.viewport.width / rect.width, (event.clientY - rect.top) * state.viewport.height / rect.height], state.viewport.transform);
  }
  function tracePointerMove(event) {
    if (graphicsUI?.isTool()) { if (state.viewport && !state.busy && !state.modal && !state.gesture && state.points.length) { state.traceCursor = drawingPoint(event); renderOverlay(); } return; }
    if (!state.viewport || state.busy || state.modal || state.gesture || !state.points.length || !["polygon", "exclusion", "trace", "measure", "viewport"].includes(state.tool)) return;
    const point = drawingPoint(event), view = pageMetadata()?.view;
    if (view && (point[0] < view[0] || point[1] < view[1] || point[0] > view[2] || point[1] > view[3])) { if (state.tool === "viewport") { state.traceCursor = null; renderOverlay(); } return; }
    const calibration = (snapshot()?.calibrations || []).find(value => value.id === state.calibration);
    if (state.tool !== "viewport" && calibration?.region && !inViewport(point, calibration.region)) { state.traceCursor = null; renderOverlay(); return; }
    state.traceCursor = point; renderOverlay();
  }
  function handoffPlanWheel(event) {
    if (!state.planActive || !event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.target?.isContentEditable || event.target?.closest?.("input,textarea,select,[contenteditable=true]")) return false;
    const viewport = state.ui?.viewport, outer = document.scrollingElement;
    const deltaY = Number(event.deltaY), deltaX = Number(event.deltaX || 0);
    if (!viewport || !outer || !Number.isFinite(deltaY) || !Number.isFinite(deltaX) || !deltaY && !deltaX) return false;
    const unitX = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientWidth : 1;
    const unitY = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    const innerLeft = Math.max(0, Math.min(Math.max(0, viewport.scrollWidth - viewport.clientWidth), viewport.scrollLeft + deltaX * unitX));
    const innerTop = Math.max(0, Math.min(Math.max(0, viewport.scrollHeight - viewport.clientHeight), viewport.scrollTop + deltaY * unitY));
    if (innerLeft !== viewport.scrollLeft || innerTop !== viewport.scrollTop) {
      // Consume both raw axes together: native wheel gestures may lock to the
      // first dominant axis and lose diagonal or circular trackpad movement.
      const beforeLeft = viewport.scrollLeft, beforeTop = viewport.scrollTop;
      viewport.scrollLeft = innerLeft; viewport.scrollTop = innerTop;
      // Browser dimensions are rounded, but its actual scroll limit can be
      // fractional. Only consume the wheel when an axis really moved after
      // native clamping; otherwise the outer page must receive the edge input.
      if (viewport.scrollLeft !== beforeLeft || viewport.scrollTop !== beforeTop) { event.preventDefault(); return true; }
    }
    if (!deltaY || Math.abs(deltaX) > Math.abs(deltaY)) return false;
    const outerMax = Math.max(0, outer.scrollHeight - outer.clientHeight);
    const next = Math.max(0, Math.min(outerMax, outer.scrollTop + deltaY * unitY));
    if (next === outer.scrollTop) return false;
    // Chromium may keep its wheel target latched to the plan at its edge.
    // When neither drawing axis can move, hand vertical input back to the page.
    event.preventDefault(); outer.scrollTop = next; return true;
  }
  function deactivatePlan() {
    state.planActive = false; state.planController?.abort(); state.planController = null;
    if (state.ui?.viewport?.dataset) state.ui.viewport.dataset.scrollActive = "false";
  }
  function activatePlan(event) {
    if (!state.ui?.viewport || event?.target?.isContentEditable || event?.target?.closest?.("input,textarea,select,[contenteditable=true]")) return;
    // A new press is independent of the synthetic click after the previous pointer capture.
    if (event.type === "pointerdown" && event.button === 0 && !state.gesture && state.tool === "select") state.suppressSelectionClickUntil = 0;
    state.planActive = true; state.ui.viewport.dataset.scrollActive = "true";
    if (event?.type === "pointerdown" && !event.target?.closest?.("button,a")) state.ui.viewport.focus({ preventScroll: true });
    if (state.planController) return;
    const controller = state.planController = new AbortController();
    const outside = next => { if (!state.ui?.viewport.contains(next.target)) { deactivatePlan(); if (state.controlMenu || state.markupMenu) { state.controlMenu = false; state.markupMenu = null; renderOverlay(); } } };
    document.addEventListener("pointerdown", outside, { capture: true, signal: controller.signal });
    document.addEventListener("focusin", outside, { signal: controller.signal });
  }
  function preserveCountPagePosition(paper) {
    const frame = state.ui.viewport, bounds = frame.getBoundingClientRect();
    positionPage(paper.left - bounds.left - frame.clientLeft, paper.top - bounds.top - frame.clientTop);
  }
  function physicalCountPaneKey() {
    if (state.mode !== "physical" || !state.physicalDetailsOpen || state.physicalAppearancePart !== "marker" || state.physicalSelected.size !== 1) return null;
    const id = state.physicalSelected.values().next().value;
    const barrier = physicalGraph()?.barriers?.find(value => value.id === id && !value.deleted);
    return barrier?.marker?.document_id === state.document && barrier?.marker?.page === state.page ? `physical:${id}:marker` : null;
  }
  function visiblePhysicalCountPaneKey() {
    const key = state.physicalCountPaneSource;
    return key && key === physicalCountPaneKey() ? key : null;
  }
  function bindCountSettingsDismissal(ui) {
    let outsidePress = null;
    document.addEventListener("pointerdown", event => {
      outsidePress = null;
      if (!state.active || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || state.modal) return;
      const editor = state.settingsOpen && state.settingsEditor, physicalKey = visiblePhysicalCountPaneKey();
      const activeKey = editor?.countMarkerKey || physicalKey;
      if (!activeKey || (physicalKey ? ui.physicalDetails : ui.settingsPanel).contains(event.target) ||
          ui.tools.settings.contains(event.target) || event.target.closest?.("dialog,[aria-modal=true]")) return;
      const hit = event.target.closest?.("[data-count-marker-index],.takeoff-count-hit,.takeoff-physical-marker-hit");
      const key = hit?.dataset.physicalId ? `physical:${hit.dataset.physicalId}:marker`
        : hit?.dataset.countMemberId ? `count:${hit.dataset.countItemId}:${hit.dataset.countMemberId}`
        : hit && `graphic:${hit.closest("[data-graphic-id]")?.dataset.graphicId}:${hit.dataset.countMarkerIndex}`;
      if (key !== activeKey) outsidePress = {editor, physicalKey, pointerId:event.pointerId, x:event.clientX, y:event.clientY};
    }, true);
    document.addEventListener("pointerup", event => {
      const press = outsidePress;
      outsidePress = null;
      if (!press || event.pointerId !== press.pointerId || Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 4) return;
      // Finish the click before resizing the drawing. A drag or a click in a settings dialog keeps its normal behavior.
      void safely(async () => {
        if (press.physicalKey) {
          if (visiblePhysicalCountPaneKey() !== press.physicalKey) return;
          await state.physicalUI?.completePendingEdits?.();
          if (visiblePhysicalCountPaneKey() === press.physicalKey && !physicalUnfinished()) setPhysicalDetailsOpen(false);
          return;
        }
        if (state.settingsEditor !== press.editor) return;
        if (press.editor.touched.size || press.editor.applying) await flushSettings();
        if (state.settingsEditor !== press.editor) return;
        state.settingsOpen = false;
        state.settingsEditor = null;
        renderSettingsPanel();
      });
    }, true);
  }
  function resetPlanInteraction() {
    if (["annotation", "signature"].includes(state.gesture?.kind)) { state.gesture.cleanup?.(); state.gesture = null; }
    state.annotationSelected = null; state.graphicSelected = null; state.signatureSelected = null; state.graphicSelected = null;
    state.lastDrawingClick = null;
    state.physicalPlacementTarget = null;
    state.panCleanup?.();
    if (state.signatureDraft || ["signature", "initial-pages"].includes(state.tool)) cancelTrace();
    if (state.countContinuation) cancelTrace();
    deactivatePlan(); state.controlPoint = null; state.controlMenu = false; state.markupMenu = null; state.traceCursor = null;
    state.planContextKey = JSON.stringify([state.session?.session_id, state.document, state.page, state.mode, pageRotation()]);
    if (state.ui?.controlStatus) { state.ui.controlStatus.hidden = true; state.ui.controlStatus.textContent = ""; }
  }
  function pointReference(item, index, exclusionId = null) {
    return { sessionId: state.session?.session_id, revision: state.session?.revision, itemId: item.id, mode: item.mode,
      documentId: item.geometry.document_id, page: item.geometry.page, geometry: JSON.stringify(item.geometry), index, exclusionId };
  }
  function pointTarget(reference) {
    if (!reference || reference.sessionId !== state.session?.session_id || reference.revision !== state.session?.revision || reference.mode !== state.mode || reference.documentId !== state.document || reference.page !== state.page || !state.selected.has(reference.itemId) || state.hidden.has(reference.itemId)) throw new Error("The control point selection changed. Select the point again on the current drawing.");
    const item = items().find(value => value.id === reference.itemId);
    if (!item?.geometry || !item.measurement || JSON.stringify(item.geometry) !== reference.geometry || !visibleItems().some(value => value.id === item.id)) throw new Error("The source geometry or visible selection changed. Select the control point again.");
    const ring = reference.exclusionId ? item.geometry.exclusions?.find(value => value.id === reference.exclusionId) : item.geometry;
    if (!ring || !Number.isInteger(reference.index) || reference.index < 0 || reference.index >= ring.points.length) throw new Error("This control point is no longer available.");
    return { item, ring, minimum: item.geometry.kind === "polygon" ? 3 : 2 };
  }
  function pointRemovalReason(reference) {
    try {
      const { item, ring, minimum } = pointTarget(reference);
      if (!reference.exclusionId && item.length_additions?.some(addition => addition.anchor?.point_index === reference.index)) return "Remove the Rise/Drop at this point before deleting the control point. Its additional length must not be lost.";
      if (item.measurement.method === "cited") return "A cited source region retains its dimension markers; its cited length is not inferred from control points.";
      if (ring.points.length <= minimum) return `This ${minimum === 3 ? "closed boundary" : "length trace"} needs at least ${minimum} control points. The markup will not be deleted.`;
      return "";
    } catch (error) { return error.message; }
  }
  async function removeControlPoint(reference) {
    if (state.busy || state.modal) throw new Error("Finish the current operation before deleting a control point.");
    requireFinishedEdits(); const { item } = pointTarget(reference), reason = pointRemovalReason(reference);
    if (reason) throw new Error(reason);
    const geometry = clone(item.geometry), ring = reference.exclusionId ? geometry.exclusions.find(value => value.id === reference.exclusionId) : geometry;
    ring.points.splice(reference.index, 1);
    await command("update_item", { item_id: item.id, changes: { geometry } }, () => { requireFinishedEdits(); pointTarget(reference); return true; });
    state.controlPoint = null; state.controlMenu = false; renderOverlay(); state.ui?.viewport.focus({ preventScroll: true });
    message("Control point deleted. The revised quantity requires confirmation. Undo last edit restores the previous geometry.");
  }
  function selectControlPoint(reference, menu = false) {
    state.lastDrawingClick = null;
    pointTarget(reference); state.markupMenu = null; state.controlPoint = reference; state.controlMenu = menu; renderOverlay();
    const selector = `[data-control-item-id="${reference.itemId}"][data-point-index="${reference.index}"][data-exclusion-id="${reference.exclusionId || ""}"]`;
    const menuItem = menu && state.ui.overlay.querySelector(".takeoff-control-menu button:not(:disabled)");
    (menuItem || state.ui.overlay.querySelector(selector))?.focus({ preventScroll: true });
  }
  function pointGeometry(reference, point) {
    const { item } = pointTarget(reference), geometry = clone(item.geometry);
    if (!Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite)) throw new Error("Choose a finite point on the drawing.");
    const ring = reference.exclusionId ? geometry.exclusions.find(value => value.id === reference.exclusionId) : geometry;
    ring.points[reference.index] = [...point]; return geometry;
  }
  async function moveControlPoint(reference, point) {
    if (state.busy || state.modal) throw new Error("Finish the current operation before moving a control point.");
    requireFinishedEdits(); const { item, ring } = pointTarget(reference), geometry = pointGeometry(reference, point);
    if (ring.points[reference.index].every((value, axis) => value === point[axis])) return;
    await command("update_item", { item_id: item.id, changes: { geometry } }, () => { requireFinishedEdits(); pointTarget(reference); return true; });
    state.controlPoint = null; state.controlMenu = false;
    message(isCount(item) ? "Count marker moved. Its manually entered length and quantity are unchanged. Confirm the revised source before transfer. Undo last edit restores its position." : item.measurement.method === "cited" ? "Source region updated. Its source-stated length is unchanged; confirm the revised source before transfer." : "Control point moved and measurements recalculated. Confirm the revised quantity before transfer. Undo last edit restores the previous geometry.");
  }
  function beginControlPointDrag(event, reference) {
    event.stopPropagation();
    if (event.button !== 0 || state.tool !== "select" || state.busy || state.modal || !state.viewport || state.gesture) return;
    requireFinishedEdits(); const { ring } = pointTarget(reference), initial = drawingPoint(event), origin = [...ring.points[reference.index]], element = state.ui.viewport;
    const gesture = { kind: "point", reference, initial, current: initial, origin, point: origin, geometry: pointGeometry(reference, origin), pointerId: event.pointerId, startClient: [event.clientX, event.clientY], moved: false };
    const current = () => { if (state.gesture !== gesture || state.tool !== "select") return false; try { pointTarget(reference); return true; } catch { return false; } };
    const move = next => {
      if (next.pointerId !== gesture.pointerId || !current()) return;
      if (!gesture.moved && Math.hypot(next.clientX - gesture.startClient[0], next.clientY - gesture.startClient[1]) < 4) return;
      const position = drawingPoint(next);
      gesture.current = position; gesture.point = origin.map((value, axis) => value + position[axis] - initial[axis]);
      gesture.geometry = pointGeometry(reference, gesture.point); gesture.moved = true; next.preventDefault(); renderOverlay(); window.CeasefireProject?.changed?.();
    };
    const finish = next => {
      if (next.pointerId !== gesture.pointerId) return;
      const valid = current();
      try { if (valid) move(next); } finally { state.gesture = null; gesture.cleanup(); }
      next.preventDefault(); state.suppressSelectionClickUntil = Date.now() + 500;
      if (!gesture.moved) {
        if (gesture.countSelectionBefore) {
          state.selected = gesture.countSelectionBefore;
          if (valid) void safely(() => selectItem(reference.itemId, event.ctrlKey || event.metaKey || event.shiftKey, false, false, false)); else renderOverlay();
        } else if (valid) selectControlPoint(reference); else renderOverlay();
        window.CeasefireProject?.changed?.(); return;
      }
      void safely(async () => {
        if (!valid) throw new Error("The drawing or item changed during the point drag. Select its current control point again.");
        await moveControlPoint(reference, gesture.point);
      }).finally(() => { if (gesture.countSelectionBefore) renderSelection(); else renderOverlay(); window.CeasefireProject?.changed?.(); });
    };
    const cancel = next => { if (next.pointerId === gesture.pointerId) cancelSelectionGesture(); };
    gesture.cleanup = () => { element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", finish); element.removeEventListener("pointercancel", cancel); element.removeEventListener("lostpointercapture", cancel); if (element.hasPointerCapture?.(gesture.pointerId)) element.releasePointerCapture(gesture.pointerId); };
    state.controlPoint = reference; state.controlMenu = false; state.markupMenu = null; state.gesture = gesture;
    activatePlan(event); element.addEventListener("pointermove", move); element.addEventListener("pointerup", finish); element.addEventListener("pointercancel", cancel); element.addEventListener("lostpointercapture", cancel); element.setPointerCapture(event.pointerId);
    event.preventDefault(); renderOverlay(); window.CeasefireProject?.changed?.();
  }
  function markupTarget(reference) {
    const item = items().find(value => value.id === reference?.itemId);
    if (!item || reference.sessionId !== state.session?.session_id || reference.revision !== state.session?.revision || reference.mode !== state.mode || reference.documentId !== state.document || reference.page !== state.page || !drawableItems().some(value => value.id === item.id) || reference.geometry !== JSON.stringify(item.geometry)) throw new Error("The markup or drawing changed. Open its menu again.");
    return item;
  }
  function openMarkupMenu(item, event) {
    if (state.tool !== "select") return;
    event.preventDefault(); event.stopPropagation();
    if (state.busy || state.modal) return;
    requireFinishedEdits(); const reference = pointReference(item, 0);
    markupTarget(reference); state.controlPoint = null; state.controlMenu = false;
    state.selected = new Set([item.id]);
    state.markupMenu = { reference, point: event.type === "contextmenu" ? G.transform(drawingPoint(event), state.viewport.transform) : G.transform(item.geometry.points[0], state.viewport.transform) };
    activatePlan(event); renderSelection(); state.ui.overlay.querySelector('.takeoff-markup-menu button')?.focus({ preventScroll: true });
  }
  async function deleteMarkup(reference) {
    if (state.busy || state.modal) throw new Error("Finish the current operation before deleting a markup.");
    requireFinishedEdits(); const item = markupTarget(reference);
    return deleteItems([item.id], { title: "Delete markup?", action: "Delete markup", guard: () => !!markupTarget(reference) });
  }
  function appendPlanMenu(overlay, point, menu, requestedHeight = 58) {
    const bounds = overlay.getBoundingClientRect(), frame = state.ui.viewport.getBoundingClientRect(), scaleX = state.viewport.width / bounds.width, scaleY = state.viewport.height / bounds.height;
    const viewer = state.ui.viewport.parentElement, upper = viewer?.querySelector?.(".takeoff-viewer-top")?.getBoundingClientRect(), lower = viewer?.querySelector?.(".takeoff-page-controls")?.getBoundingClientRect();
    const visibleTop = Math.max(frame.top, upper?.height ? upper.bottom + 6 : frame.top), visibleBottom = Math.min(frame.top + state.ui.viewport.clientHeight, lower?.height ? lower.top - 6 : frame.top + state.ui.viewport.clientHeight);
    const left = Math.max(0, (frame.left - bounds.left) * scaleX), top = Math.max(0, (visibleTop - bounds.top) * scaleY), right = Math.min(state.viewport.width, (frame.left + state.ui.viewport.clientWidth - bounds.left) * scaleX), bottom = Math.min(state.viewport.height, (visibleBottom - bounds.top) * scaleY);
    const width = Math.min(245, Math.max(1, right - left)), height = Math.min(requestedHeight, Math.max(1, bottom - top));
    const container = svg("foreignObject", { x: Math.max(left, Math.min(point[0] + 9, right - width)), y: Math.max(top, Math.min(point[1] + 9, bottom - height)), width, height });
    menu.addEventListener("pointerdown", event => event.stopPropagation()); menu.addEventListener("click", event => event.stopPropagation()); container.append(menu); overlay.append(container);
  }
  function renderMarkupMenu(overlay) {
    if (!state.markupMenu || state.markupMenu.annotation || state.markupMenu.physical || state.markupMenu.pdf || state.gesture) return;
    const { reference, point } = state.markupMenu;
    try { markupTarget(reference); } catch { state.markupMenu = null; return; }
    const menu = node("div", "takeoff-control-menu takeoff-markup-menu"); menu.setAttribute("role", "menu"); window.CeasefireI18n.attr(menu, "aria-label", "Markup actions");
    const memberId = state.markupMenu.memberId;
    if (memberId) { const resume = uiButton("Continue count", () => continueCount(reference, memberId)); resume.setAttribute("role", "menuitem"); menu.append(resume); }
    const remove = button(memberId ? "Delete count marker" : "Delete markup", () => memberId ? deleteCountMarker(reference, memberId) : deleteMarkup(reference)); remove.setAttribute("role", "menuitem"); menu.append(remove); appendPlanMenu(overlay, point, menu, memberId ? 104 : 58);
  }
  function continueCount(reference, memberId) {
    if (state.busy || state.modal) throw new Error("Finish the current operation before continuing a count.");
    requireFinishedEdits(); const item = markupTarget(reference);
    if (!isCount(item) || item.member_ids[reference.index] !== memberId) throw new Error("This marker changed. Open its menu again.");
    setTool(isStandalone(item) ? "count-only" : "count"); state.countContinuation = { ...reference, countId: item.count_id, batch: JSON.stringify(countBatchItems(item)) };
    message(isStandalone(item) ? "Continue this count by placing more markers. Double-click or Enter finishes; right-click cancels the new markers." : "Continue this Count by placing additional markers. Enter their lengths manually; the existing Count details apply. Double-click or Enter finishes; right-click cancels the new markers.");
  }
  function continuationTarget(reference) {
    // Re-rendering on zoom records render evidence and advances the revision.
    // Permit that without accepting changed Count members or technical details.
    const item = markupTarget({ ...reference, revision: state.session?.revision });
    if (!isCount(item) || item.count_id !== reference.countId || JSON.stringify(countBatchItems(item)) !== reference.batch) throw new Error("This Count changed. Cancel the new markers and choose Continue count again.");
    return item;
  }
  function copyLengthMarkups() {
    state.pdfMarkupClipboard = null;
    state.annotationClipboard = null;
    state.physicalClipboard = null;
    requireFinishedEdits();
    const selected = [...state.selected].map(id => items().find(item => item.id === id)).filter(Boolean);
    const area = isArea(), label = area ? "surface" : "Length";
    if (!selected.length || selected.length > 100 || selected.some(item => !inWorkspace(item.mode) || !item.geometry || (area ? !isSurface(item) || item.geometry.kind !== "polygon" : !["steel", "duct"].includes(item.mode) || item.geometry.kind != null) || item.measurement?.method !== "calibrated")) throw new Error("Select up to 100 calibrated surfaces, or Steel/Duct Length markups, to copy together.");
    if (state.markupsHidden || selected.some(item => item.geometry.document_id !== state.document || item.geometry.page !== state.page || state.hidden.has(item.id))) throw new Error("Copy only visible markups on the current drawing page.");
    state.lengthClipboard = { sessionId: state.session.session_id, mode: workspaceMode(), area, sources: selected.map(item => ({ item_id: item.id, version: item.version })) };
    message(`Copied ${selected.length} ${label} markup${selected.length === 1 ? "" : "s"}. Move the pointer onto the drawing and press Ctrl+V to place the first vertex there.`);
  }
  async function pasteLengthMarkups() {
    requireFinishedEdits();
    const copied = state.lengthClipboard, key = pageDisplayKey(), pointer = state.pastePointer;
    if (!copied || copied.sessionId !== state.session?.session_id || copied.mode !== workspaceMode()) throw new Error("Copy a calibrated markup in this project's current drawing workspace first.");
    if (!state.viewport || !pointer || pointer.key !== key) throw new Error("Move the pointer onto the drawing before pasting.");
    const point = drawingPoint({ clientX: pointer.client[0], clientY: pointer.client[1] });
    const calibrations = activePageCalibrations(), scoped = calibrations.filter(value => value.region && inViewport(point, value.region));
    if (scoped.length > 1) throw new Error("Place the copy clearly inside one calibrated viewport.");
    const pageScales = calibrations.filter(value => !value.region), selectedScale = pageScales.find(value => value.id === state.calibration);
    const calibration = scoped[0] || selectedScale || (pageScales.length === 1 ? pageScales[0] : null);
    if (!calibration) throw new Error("Choose the drawing's applicable calibration before pasting.");
    const reply = await command("duplicate_items", { sources: copied.sources, document_id: state.document, page: state.page, point, calibration_id: calibration.id }, () => {
      requireFinishedEdits();
      if (copied !== state.lengthClipboard || key !== pageDisplayKey() || copied.mode !== workspaceMode()) throw new Error("The drawing or copied selection changed before paste. Copy and paste again.");
      return true;
    });
    if (!reply) return;
    state.selected = new Set(reply.created_item_ids); state.countSelection.clear(); state.controlPoint = null; state.controlMenu = false; state.markupMenu = null; state.settingsEditor = null; renderSelection();
    message(`Pasted ${reply.created_item_ids.length} new unconfirmed ${copied.area ? "surface" : "Length"} markup${reply.created_item_ids.length === 1 ? "" : "s"} as separate register items. The register now uses the destination drawing scale.`);
  }
  const pdfPasteContext = () => JSON.stringify([pageDisplayKey(),signatureMode(),currentDocument()?.sha256,state.viewport?.transform,state.renderId,state.tool]);
  const pdfSelectionIntent = () => JSON.stringify([state.graphicIds,state.graphicSelected,state.signatureSelected,state.annotationSelected,state.legendSelected,[...state.selected],[...state.physicalSelected],state.settingsOpen,state.settingsEditor?.key]);
  const clipboardIntent = () => [state.pdfMarkupClipboard,state.annotationClipboard,state.physicalClipboard,state.lengthClipboard];
  async function copyPdfMarkup() {
    const before=pdfPasteContext(), previousClipboard=clipboardIntent(), id=graphicsUI?.selected()?.id || selectedSignature()?.id;
    await flushSettings(); requireFinishedEdits();
    const graphic=graphicsUI?.selected(), signature=selectedSignature(), record=graphic || signature;
    if(!record || record.id!==id || before!==pdfPasteContext() || previousClipboard.some((value,index)=>value!==clipboardIntent()[index]) || state.tool!=="select" || state.markupsHidden || (graphic?state.graphicHidden:state.signatureHidden)?.has(id)) throw new Error("Select a visible PDF markup on this page to copy.");
    state.annotationClipboard=null;state.lengthClipboard=null;state.physicalClipboard=null;
    state.pdfMarkupClipboard={sessionId:state.session.session_id,mode:signatureMode(),kind:graphic?"graphic":"signature",record:clone(record)};
    message("PDF markup copied. Move the pointer onto the drawing and press Ctrl+V.");
  }
  async function pastePdfMarkup() {
    const copied=state.pdfMarkupClipboard, before=pdfPasteContext(), pointer=state.pastePointer, selection=pdfSelectionIntent();
    await flushSettings();requireFinishedEdits();
    if(!copied || copied!==state.pdfMarkupClipboard || copied.sessionId!==state.session?.session_id || copied.mode!==signatureMode() || before!==pdfPasteContext() || selection!==pdfSelectionIntent() || state.tool!=="select" || !state.viewport || pointer?.key!==pageDisplayKey()) throw new Error("Copy a PDF markup here and move the pointer onto the current drawing first.");
    const source=currentDocument(), old=copied.record, view=pageMetadata()?.view;
    if(!source || !documents().some(value=>value.id===old.document_id && value.sha256===old.source_sha256) || !view) throw new Error("The copied markup's original PDF is unavailable. Copy it again.");
    const point=drawingPoint({clientX:pointer.client[0],clientY:pointer.client[1]}), points=copied.kind==="signature"?old.quad_pdf:X.coordinates(old), bounds=G.bounds(points), center=[(bounds[0]+bounds[2])/2,(bounds[1]+bounds[3])/2];
    const translated=points.map(p=>p.map((n,axis)=>n+point[axis]-center[axis]));
    if(translated.some(p=>p.some((n,axis)=>!Number.isFinite(n) || n<view[axis] || n>view[axis+2]))) throw new Error("Place the whole copied markup inside the PDF page.");
    // Explicit content allowlist: new copies never carry identity or Initial Pages links.
    const value={mode:copied.mode,document_id:source.id,source_sha256:source.sha256,page:state.page,appearance:clone(old.appearance)};
    if(copied.kind==="signature") {value.quad_pdf=translated;value.strokes=clone(old.strokes);}
    else {value.kind=old.kind;value.geometry=old.geometry.quad_pdf?{...clone(old.geometry),quad_pdf:translated}:{points:translated};value.text=old.text;if(old.text_content)value.text_content=clone(old.text_content);if(old.stamp_image)value.stamp_image=clone(old.stamp_image);}
    if (value.kind === "area") {
      const delta = point.map((n, axis) => n - center[axis]);
      value.geometry.exclusions = (old.geometry.exclusions || []).map(exclusion => ({ ...clone(exclusion), id: uuid(), points: exclusion.points.map(p => p.map((n, axis) => n + delta[axis])) }));
      if (value.geometry.exclusions.some(exclusion => exclusion.points.some(p => p.some((n, axis) => !Number.isFinite(n) || n < view[axis] || n > view[axis + 2])))) throw new Error("Place the whole copied Area inside the PDF page.");
    }
    if (["measure", "area"].includes(value.kind)) {
      if (!activePageCalibrations().some(calibration => calibration.id === state.calibration && (value.kind !== "area" || calibration.uniform_scale === true))) throw new Error(`Choose the current page's ${value.kind === "area" ? "uniform " : ""}scale before pasting ${value.kind === "area" ? "an Area" : "a Measure"}.`);
      value.calibration_id = state.calibration;
    }
    const revision=state.session.revision;
    const reply=await command(copied.kind==="signature"?"create_signature":"create_graphic",{[copied.kind]:value},()=>{requireFinishedEdits();return copied===state.pdfMarkupClipboard && before===pdfPasteContext() && revision===state.session?.revision && state.pastePointer===pointer && selection===pdfSelectionIntent() && (!["measure", "area"].includes(value.kind) || value.calibration_id === state.calibration);});
    if(!reply || before!==pdfPasteContext() || copied!==state.pdfMarkupClipboard || selection!==pdfSelectionIntent() || state.settingsDirty || state.formDirty) return;
    state.selected.clear();state.countSelection.clear();state.annotationSelected=null;state.legendSelected=null;state.graphicSelected=null;state.signatureSelected=null;state.settingsOpen=false;state.settingsEditor=null;
    const emptySelection=pdfSelectionIntent();await state.physicalUI?.clearSelection?.();
    if(before!==pdfPasteContext() || emptySelection!==pdfSelectionIntent() || state.settingsDirty || state.formDirty) return;
    if(copied.kind==="signature")state.signatureSelected=reply.created_signature_id;else state.graphicSelected=reply.created_graphic_id;
    renderSelection();message("Pasted an independent PDF markup with a new identity.");
  }
  async function openStampMenu(id, point) {
    const before=pdfPasteContext();await flushSettings();requireFinishedEdits();
    if(before!==pdfPasteContext() || state.tool!=="select") return;
    const value=graphicsUI?.records().find(v=>v.id===id && v.kind==="stamp" && signatureInWorkspace(v) && v.document_id===state.document && v.page===state.page);
    if(!value) return;
    if (!state.graphicIds.includes(id)) await graphicsUI.select(id, false);
    if (before !== pdfPasteContext() || !state.graphicIds.includes(id)) return;
    state.controlPoint=null;state.controlMenu=false;state.markupMenu={pdf:{id,context:before,revision:state.session.revision,version:value.version,selection:JSON.stringify(state.graphicIds),point:G.transform(point,state.viewport.transform)}};renderOverlay();
    state.ui.overlay.querySelector('.takeoff-stamp-actions button')?.focus({preventScroll:true});
  }
  function renderStampMenu(overlay) {
    const reference=state.markupMenu?.pdf;if(!reference || state.gesture)return;
    const valid=()=>reference.context===pdfPasteContext() && reference.revision===state.session?.revision && reference.selection===JSON.stringify(state.graphicIds) && graphicsUI?.records().some(v=>v.id===reference.id && v.kind==="stamp" && v.version===reference.version && signatureInWorkspace(v) && v.document_id===state.document && v.page===state.page);
    if(!valid()){state.markupMenu=null;return;}
    const menu=node("div","takeoff-control-menu takeoff-markup-menu takeoff-stamp-actions");menu.setAttribute("role","menu");window.CeasefireI18n.attr(menu, "aria-label", "Stamp actions");
    const action = (label, run) => {
      const item = uiButton(label, async () => {
        if (!valid()) throw new Error("The Stamp changed. Open its menu again.");
        state.markupMenu = null;
        await run();
      });
      item.setAttribute("role", "menuitem");
      return item;
    };
    menu.append(action("Continue Stamp", () => graphicsUI.continueStamp(reference.id)), action("Delete", graphicsUI.remove));
    appendPlanMenu(overlay, reference.point, menu, 170);
  }
  function planContextMenu(event) {
    if (state.points.length || !["select", "pan", "text"].includes(state.tool)) { event.preventDefault(); event.stopImmediatePropagation(); cancelTrace(); }
  }
  function planKeydown(event) {
    if (event.target?.isContentEditable || event.target?.closest?.("input,textarea,select,[contenteditable=true]")) return;
    if (graphicsUI?.handleKeydown?.(event)) return;
    if (event.key === "Escape") { event.preventDefault(); cancelTrace(); resetPlanInteraction(); renderOverlay(); return; }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && !event.repeat && !event.isComposing && state.tool === "select") {
      const key = event.key.toLowerCase();
      if (key === "c" && (graphicsUI?.selected() || selectedSignature())) { event.preventDefault(); if (!state.busy && !state.modal) void safely(copyPdfMarkup); return; }
      if (key === "v" && state.pdfMarkupClipboard) { event.preventDefault(); if (!state.busy && !state.modal) void safely(pastePdfMarkup); return; }
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && !event.repeat && !event.isComposing && state.tool === "select" && state.mode !== "physical") {
      const key = event.key.toLowerCase();
      if (key === "c" && selectedAnnotation()) { event.preventDefault(); if (!state.busy && !state.modal) void safely(copyFreeCallout); return; }
      if (key === "v" && state.annotationClipboard) { event.preventDefault(); if (!state.busy && !state.modal) void safely(pasteFreeCallout); return; }
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && state.tool === "select" && state.mode === "physical") {
      const key = event.key.toLowerCase();
      if (key === "c" && state.physicalSelected.size) { event.preventDefault(); if (!state.busy && !state.modal) void safely(copyPhysicalCallout); return; }
      if (key === "v" && state.physicalClipboard) { event.preventDefault(); if (!state.busy && !state.modal) void safely(pastePhysicalCallout); return; }
    }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && !event.repeat && !event.isComposing && state.tool === "select" && (["steel", "duct"].includes(state.mode) || isArea())) {
      const key = event.key.toLowerCase();
      if (key === "c" && state.selected.size) { event.preventDefault(); if (!state.busy && !state.modal) void safely(copyLengthMarkups); return; }
      if (key === "v" && state.lengthClipboard) { event.preventDefault(); if (!state.busy && !state.modal) void safely(pasteLengthMarkups); return; }
    }
    const undoPoint = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z";
    if (["Delete", "Backspace"].includes(event.key) && state.graphicIds.length && state.tool === "select" && !state.points.length) { event.preventDefault(); if (!state.busy && !state.modal) void safely(graphicsUI.remove); return; }
    if (undoPoint && graphicsUI?.selected() && !state.points.length) { event.preventDefault(); if (!state.busy && !state.modal) void safely(undoLastEdit); return; }
    if (event.key === "Enter" && graphicsUI?.isTool()) { event.preventDefault(); void safely(graphicsUI.finish); return; }
    if (["Delete", "Backspace"].includes(event.key) && selectedSignature() && state.tool === "select" && !state.points.length) { event.preventDefault(); if (!state.busy && !state.modal) void safely(deleteSignature); return; }
    if (undoPoint) {
      // Native undo can restore an earlier page-number edit even while the
      // drawing has focus. Drawing undo never delegates to that input history.
      event.preventDefault();
      if ((selectedAnnotation() || selectedSignature()) && !state.points.length) { if (!state.busy && !state.modal) void safely(undoLastEdit); return; }
      if (state.points.length) {
        if (state.busy || state.modal || state.countFinishing || state.formDirty || state.settingsDirty) { message("Apply or discard unfinished edits before changing the trace.", true); return; }
        if (["count", "count-only", "pdf-count"].includes(state.tool)) { removePendingCount(state.countEntries.at(-1)); return; }
        state.points.pop(); state.traceCursor = null; state.doubleClickEndpointValid = false; renderOverlay(); window.CeasefireProject?.changed?.(); return;
      }
      if (state.tool !== "select" || state.mode === "physical") return;
      const selected = selectedItems(), item = selected.length === 1 && drawableItems().find(value => value.id === selected[0].id);
      if (isCount(item)) { void safely(undoLastEdit); return; }
      const reference = state.controlPoint || (item ? pointReference(item, item.geometry.points.length - 1) : null);
      if (!reference) { if (selected.length > 1) message("Choose one control point before deleting from multiple selected markups."); return; }
      void safely(() => removeControlPoint(reference)); return;
    }
    if (event.key === "Enter" && ["trace", "measure", "count-only", "count", "pdf-count", "polygon", "exclusion", "viewport"].includes(state.tool)) { event.preventDefault(); void safely(finishTrace); }
    if (event.key === "Backspace" && state.points.length) { event.preventDefault(); if (state.busy || state.modal || state.countFinishing || state.formDirty || state.settingsDirty) return; if (["count", "count-only", "pdf-count"].includes(state.tool)) { removePendingCount(state.countEntries.at(-1)); return; } state.points.pop(); state.traceCursor = null; state.doubleClickEndpointValid = false; renderOverlay(); window.CeasefireProject?.changed?.(); }
  }
  function cancelSelectionGesture() {
    const gesture = state.gesture; if (!gesture) return;
    state.lastDrawingClick = null;
    state.gesture = null; gesture.cleanup();
    if (gesture.countSelectionBefore) state.selected = gesture.countSelectionBefore;
    if (gesture.countMarkerSelectionBefore) { state.selected = gesture.countMarkerSelectionBefore.items; state.countSelection = gesture.countMarkerSelectionBefore.members; }
    if (gesture.moved) state.suppressSelectionClickUntil = Date.now() + 500;
    renderOverlay(); window.CeasefireProject?.changed?.();
  }
  function beginSelectionGesture(event) {
    if (state.tool !== "select" || event.button !== 0 || state.busy || state.modal || !state.viewport || state.gesture) return;
    if (state.mode === "physical" && (event.target !== state.ui.overlay || state.physicalPlacing || !graphicsUI?.visibleStamps().length)) return;
    if (event.target.closest?.(".takeoff-control-point,.takeoff-control-menu,.takeoff-count-hit,.takeoff-drawing-legend,.takeoff-legend-handle,.takeoff-free-callout")) return;
    state.controlPoint = null; state.controlMenu = false; state.markupMenu = null;
    const hit = event.target.closest?.("[data-item-id]"), id = hit?.dataset.itemId;
    // An unselected markup retains ordinary click-to-select behavior.
    if (id && !state.selected.has(id)) return;
    // Let a markup click flush its pending auto-settings before changing selection.
    // A move cannot start until that edit has finished.
    if (state.settingsDirty && !state.formDirty && !state.points.length && !state.pendingViewport) return;
    if (state.formDirty || state.settingsDirty || state.points.length || state.pendingViewport) {
      event.preventDefault(); state.suppressSelectionClickUntil = Date.now() + 500;
      throw new Error("Apply or discard unfinished item/settings edits before selecting or moving markups.");
    }
    const visible = drawableItems(), selected = selectedItems(), visibleIds = new Set(visible.map(item => item.id));
    if (id && selected.some(item => isCount(item) && state.countSelection.has(item.id))) throw new Error("Drag a selected Count marker to move the selected markers.");
    if (id && selected.some(item => !visibleIds.has(item.id))) throw new Error("Move only markups visible on this drawing page. Deselect hidden items or items on other pages first.");
    if (id && selected.length > 100) throw new Error("Move at most 100 selected markups in one operation.");
    const initial = drawingPoint(event), element = state.ui.viewport;
    const gesture = { kind: id ? "move" : "marquee", ids: id ? selected.map(item => item.id) : [], initial, current: initial, delta: [0, 0], startClient: [event.clientX, event.clientY], moved: false,
      additive: event.ctrlKey || event.metaKey || event.shiftKey, sessionId: state.session.session_id, revision: state.session.revision, documentId: state.document, page: state.page, mode: state.mode, pointerId: event.pointerId };
    const current = () => state.gesture === gesture && state.session?.session_id === gesture.sessionId && state.session.revision === gesture.revision && state.document === gesture.documentId && state.page === gesture.page && state.mode === gesture.mode;
    const move = next => {
      if (next.pointerId !== gesture.pointerId || !current()) return;
      const distance = Math.hypot(next.clientX - gesture.startClient[0], next.clientY - gesture.startClient[1]);
      if (!gesture.moved && distance < 4) return;
      state.lastDrawingClick = null;
      gesture.moved = true; gesture.current = drawingPoint(next); gesture.delta = [gesture.current[0] - gesture.initial[0], gesture.current[1] - gesture.initial[1]];
      next.preventDefault(); renderOverlay(); window.CeasefireProject?.changed?.();
    };
    const finish = next => {
      if (next.pointerId !== gesture.pointerId) return;
      const valid = current(); move(next); state.gesture = null; gesture.cleanup();
      if (!gesture.moved) { renderOverlay(); window.CeasefireProject?.changed?.(); if (valid) { state.suppressSelectionClickUntil = Date.now() + 500; if (id) void safely(() => selectDrawingItem(id, next, gesture.additive)); else if (!gesture.additive) void safely(clearDrawingSelection); } return; }
      state.suppressSelectionClickUntil = Date.now() + 500; next.preventDefault();
      void safely(async () => {
        if (!valid || state.busy || state.formDirty || state.settingsDirty) throw new Error("The drawing or item state changed during the gesture. Repeat the selection or move.");
        if (gesture.kind === "marquee") {
          const box = G.bounds([gesture.initial, gesture.current]);
          if (!gesture.additive) { state.selected.clear(); state.countSelection.clear(); }
          let enclosed = 0, markers = 0;
          for (const item of state.mode === "physical" ? [] : drawableItems()) {
            if (isCount(item)) {
              const members = item.member_ids.filter((member, index) => G.enclosed([item.geometry.points[index]], box));
              if (!members.length) continue;
              state.countSelection.set(item.id, new Set([...selectedCountMemberIds(item), ...members])); state.selected.add(item.id); markers += members.length;
            } else if (G.enclosed(item.geometry.points, box)) { state.selected.add(item.id); enclosed++; }
          }
          const stamps = graphicsUI?.visibleStamps().filter(stamp => G.enclosed(X.coordinates(stamp), box)) || [];
          if (stamps.length && !state.selected.size) {
            const existing = gesture.additive ? graphicsUI.visibleStamps().filter(stamp => state.graphicIds.includes(stamp.id)) : [];
            await graphicsUI.select([...new Set([...existing, ...stamps].map(stamp => stamp.id))], false);
            return;
          }
          if (!gesture.additive || state.selected.size) state.graphicSelected = null;
          renderSelection(); message(`${markers} Count marker${markers === 1 ? "" : "s"} and ${enclosed} other markup${enclosed === 1 ? "" : "s"} selected${gesture.additive ? " in addition to the existing selection" : ""}.`);
        } else {
          await command("move_items", { item_ids: gesture.ids, delta_pdf: gesture.delta }, () => { if (state.session?.session_id !== gesture.sessionId || state.session.revision !== gesture.revision) throw new Error("The takeoff changed before the move could apply. Repeat the move."); return true; });
          message(`Moved ${gesture.ids.length} markup${gesture.ids.length === 1 ? "" : "s"}. Source evidence references remain pinned; confirm the revised geometry before transfer.`);
        }
      }).finally(() => { renderOverlay(); window.CeasefireProject?.changed?.(); });
    };
    const cancel = next => { if (next.pointerId === gesture.pointerId) cancelSelectionGesture(); };
    gesture.cleanup = () => { element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", finish); element.removeEventListener("pointercancel", cancel); element.removeEventListener("lostpointercapture", cancel); if (element.hasPointerCapture?.(gesture.pointerId)) element.releasePointerCapture(gesture.pointerId); };
    state.gesture = gesture; element.addEventListener("pointermove", move); element.addEventListener("pointerup", finish); element.addEventListener("pointercancel", cancel); element.addEventListener("lostpointercapture", cancel); element.setPointerCapture(event.pointerId);
    event.preventDefault(); window.CeasefireProject?.changed?.();
  }
  async function addCalibration() {
    const points = clone(state.points), docId = state.document, page = state.page;
    if (!G.length(points)) throw new Error("Choose two distinct calibration points.");
    const scoped = activePageCalibrations().filter(value => value.region && points.every(point => inViewport(point, value.region)));
    const existing = state.calibrationTarget ? currentViewport(state.calibrationTarget) : !state.pendingViewport && scoped.length === 1 ? scoped[0] : null;
    const scope = state.pendingViewport || existing;
    const result = await ask("Calibrate this drawing", [["name", "Calibration name", "text", scope?.name || `Page ${page} scale`, true], ["distance_m", "Known real distance (metres)", "number", "", true], ["uniform", "Uniform scale confirmed", ["Yes — the drawing has the same horizontal and vertical scale"], "", true]], "Use a stated dimension. This calibration belongs only to this page and this drawing scale. Distorted photographs and stretched scans cannot be calibrated with two points. Calibrating inside an existing viewport revises that viewport and invalidates its dependent confirmations.", "Create calibration");
    if (!result) return cancelTrace(); if (!(result.distance_m > 0)) throw new Error("Enter a known positive distance in metres.");
    if (existing) {
      const reply = await command("update_calibration", { calibration_id: existing.id, changes: { name: result.name, points, distance_m: result.distance_m, scale_denominator: null, uniform_scale: true } });
      state.calibration = reply.revised_calibration_id;
    } else {
      const id = uuid(); await command("add_calibration", { calibration: { id, document_id: docId, page, name: result.name, points, distance_m: result.distance_m, uniform_scale: true, ...(scope ? { region: scope.region } : {}) } }); state.calibration = id;
    }
    cancelTrace(); renderCalibrations();
  }
  async function finishStandaloneCount() {
    if (state.countFinishing || state.busy || state.modal || state.tool !== "count-only") return;
    if (!state.points.length) return cancelTrace();
    const markers = state.points.map(point => ({ point: [...point] })), continuation = state.countContinuation;
    const generation = state.countGeneration, revision = state.session.revision, sessionId = state.session.session_id, mode = state.mode, documentId = state.document, page = state.page, sourceHash = currentDocument()?.sha256, draft = JSON.stringify(state.points);
    if (continuation) continuationTarget(continuation);
    state.countFinishing = true;
    try {
      const details = continuation ? null : await ask("Add count", [...creationFields(mode).filter(([key]) => key !== "quantity").map(field => [...field.slice(0, 4), ["mark", "level"].includes(field[0])]), ["length_mm", "Manual Length (mm)", "number", "", false]], "", "Add count", async (controls, ready) => { const length = controls.find(field => field.control.name === "length_mm").control; length.min = "0.000001"; length.max = "1000000000000000"; await configureSteelCreation(controls, state.ui.target.value, ready); }, ["steel", "duct"].includes(mode));
      if (!continuation && !details) return cancelTrace();
      const hasLength = details?.length_mm != null && details.length_mm !== "";
      if (hasLength && (!(details.length_mm > 0) || !Number.isFinite(details.length_mm) || details.length_mm > 1e15)) throw new Error("Manual Length (mm): enter a positive finite length no greater than 1,000,000,000,000,000 mm.");
      const values = details ? { ...details, ...(mode === "duct" ? { ...parseDuctSize(details.duct_size), shape: "rectangular" } : {}) } : null; if (values) { delete values.duct_size; delete values.length_mm; }
      const current = () => generation === state.countGeneration && sessionId === state.session?.session_id && mode === state.mode && documentId === state.document && page === state.page && sourceHash === currentDocument()?.sha256 && state.tool === "count-only";
      const guard = () => { if (!current() || revision !== state.session.revision || draft !== JSON.stringify(state.points) || state.formDirty || state.settingsDirty) throw new Error("The count or source changed. Start the count again."); return true; };
      const reply = continuation ? await command("continue_standalone_count", { item_id: continuation.itemId, markers }, () => !!continuationTarget(continuation)) : await command(hasLength ? "add_count_items" : "add_standalone_count", { mode, document_id: documentId, page, markers: hasLength ? markers.map(marker => ({ ...marker, length_m: details.length_mm / 1000 })) : markers, fields: values, appearance: newMarkupAppearance() }, guard);
      if (!reply || !current()) return;
      const ids = continuation ? [continuation.itemId] : reply.created_item_ids; cancelTrace(); state.selected = new Set(ids); state.settingsOpen = true; state.settingsEditor = null; renderSelection();
    } finally { if (generation === state.countGeneration) state.countFinishing = false; }
  }
  function renderStandaloneRegister(list, container) {
    const table = node("table", "takeoff-standalone-register"), head = node("thead"), heading = node("tr"), body = node("tbody");
    for (const label of ["Select", "Hide", "View/Edit", "Status", ...standaloneFields.map(def => def[1]), isArea() ? "Length (m)" : "Total Count/QTY", "Delete"]) heading.append(uiNode("th", "", label));
    head.append(heading); table.append(head, body);
    for (const item of list) {
      const row = node("tr", state.selected.has(item.id) ? "selected" : ""); row.dataset.itemId = item.id; row.dataset.purpose = item.purpose;
      for (const [label, set] of [["Select", state.selected], ["Hide", state.hidden]]) { const cell = node("td"), check = node("input"); check.type = "checkbox"; check.checked = set.has(item.id); check.setAttribute("aria-label", `${label} ${item.fields.mark || item.id}`); check.addEventListener("change", () => void safely(async () => { if (label === "Select") await selectItem(item.id, true, false); else { check.checked ? set.add(item.id) : set.delete(item.id); renderSelection(); } })); cell.append(check); row.append(cell); }
      const actions = node("td"); actions.append(uiButton("View", () => viewItem(item), "takeoff-row-link"), uiButton("Edit item", () => openItemSettings(item), "text-button")); row.append(actions, uiNode("td", "", reviewStatus(item).label));
      const controls = [];
      for (const def of standaloneFields) { const field = formField(def, def[0] === "duct_size" ? formatDuctSize(item.fields) : item.fields[def[0]]); controls.push(field); field.control.addEventListener("change", () => void safely(async () => { await flushSettings(); requireFinishedEdits(); await command("update_item", { item_id: item.id, changes: { fields: def[0] === "duct_size" ? parseDuctSize(field.read()) : { [def[0]]: field.read() } } }); })); const cell = node("td"); cell.append(field.control); row.append(cell); }
      row.append(node("td", "", item.purpose === "count-only" ? String(item.quantity) : formatLength(itemResult(item).length_m)), registerDeleteCell(item)); body.append(row);
      const sessionId = state.session?.session_id; void loadCalculatorOptions("firestopping").then(choices => { if (table.isConnected && sessionId === state.session?.session_id) populateCalculatorOptions(controls, choices, "firestopping"); }).catch(error => { if (table.isConnected) message(error.message, true); });
    }
    container.append(uiNode("h3", "", "Length measurements"), table);
  }
  async function createDrawnItem(measurement, geometry, evidence = []) {
    if (isArea()) {
      const details = await ask("Add surface", [["surface_type", "Surface Type", [["wall", "Wall"], ["slab", "Floor"]], state.mode, true], ...editableFields(state.mode).filter(([key]) => !["surface_basis", "treatment", "surface_citation"].includes(key)).map(([key, label, type]) => [key, label, type || "text", key === "layers" ? 1 : "", ["mark", "layers"].includes(key)])], "", "Add surface");
      if (!details) return cancelTrace();
      const { surface_type: mode, ...enteredFields } = details;
      if (!isArea(mode)) throw new Error("Choose Wall or Floor for Surface Type.");
      if (!Number.isSafeInteger(enteredFields.layers) || enteredFields.layers < 1 || enteredFields.layers > 1e12) throw new Error("Number of layers: enter a positive whole number.");
      const id = uuid();
      await command("create_item", { item: { id, mode, geometry, measurement, quantity: 1, fields: enteredFields, evidence, appearance: newMarkupAppearance(mode) } });
      state.selected = new Set([id]); cancelTrace(); state.settingsOpen = true; renderSelection(); return;
    }
    const mode = state.mode, calculator = state.ui.target.value;
    const details = await ask(`Add ${labels[mode].toLowerCase()} object`, creationFields(mode), "", "Add item", (controls, ready) => configureSteelCreation(controls, calculator, ready), ["steel", "duct"].includes(mode));
    if (!details) return cancelTrace(); if (!Number.isInteger(details.quantity) || details.quantity < 1) throw new Error("Enter an explicit positive whole quantity.");
    const { quantity, duct_size, ...enteredFields } = details;
    if (mode === "duct") Object.assign(enteredFields, parseDuctSize(duct_size));
    const id = uuid(); await command("create_item", { item: { id, mode, geometry, measurement, quantity, fields: { ...enteredFields, ...(mode === "duct" ? { shape: "rectangular" } : {}) }, evidence, appearance: newMarkupAppearance() } }); state.selected = new Set([id]); cancelTrace(); renderSelection();
  }
  function creationFields(mode) {
    if (mode === "duct") return [...editableFields(mode).map(([key, label, type]) => [key, label, type || "text", "", key === "mark"]), ["quantity", "Count/QTY", "number", "", true]];
    return [...["mark", "level", "member_type", "section", "fire_period_min", "exposure", "sides", "product", "critical_temperature"].filter(key => key !== "sides" || state.ui?.target?.value === "steel_board").map(key => {
      const [name, label, type] = fields.steel.find(field => field[0] === key);
      return [name, key === "product" ? "Product" : label, type || "text", "", key === "mark"];
    }), ["quantity", "Count/QTY", "number", "", true], ...(state.ui?.target?.value === "steel_vermiculite" ? pyrocreteFactorFields : [])];
  }
  const calculatorFieldColumns = { firestopping: { frl: "N" }, steel_vermiculite: { product: "B", exposure: "C", critical_temperature: "D", section: "F", fire_period_min: "H" }, steel_intumescent: { product: "B", exposure: "C", critical_temperature: "D", section: "F", fire_period_min: "H" }, steel_board: { product: "C", section: "D", sides: "G", fire_period_min: "H", member_type: "I", critical_temperature: "J" }, ductwork: { product: "C", frl: "E", exposure: "H", orientation: "I" } };
  async function loadCalculatorOptions(calculator, product = "", member = "", exposure = "") {
    if (calculator === "firestopping") {
      const configuration = clone(window.CeasefireProject?.configuration?.() || { inventory: {}, rates: {} });
      const response = await fetch("/api/penetration/definition", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ configuration }) });
      const definition = await response.json(), field = definition.row_fields?.find(value => value.column === "N");
      if (!response.ok || field?.type !== "select" || !Array.isArray(field.options) || !field.options.length || field.options.some(value => typeof value !== "string")) throw new Error(definition.error || "The Firestopping FRL choices could not be loaded.");
      return { columns: [field] };
    }
    const requested = api(`/options?calculator=${encodeURIComponent(calculator)}&product=${encodeURIComponent(product)}&member_type=${encodeURIComponent(member)}&exposure=${encodeURIComponent(exposure)}`);
    if (calculator !== "steel_board") return requested;
    // Physical steel exposure remains required by takeoff review. Board's
    // separate exposure_layout field is not a replacement for that property.
    const [choices, steel] = await Promise.all([requested, api("/options?calculator=steel_vermiculite")]);
    const physicalExposure = steel.columns.find(column => column.column === "C");
    if (!Array.isArray(physicalExposure?.options)) throw new Error("The steel Exposure choices are unavailable.");
    return { ...choices, physical_exposure_options: physicalExposure.options };
  }
  function populateCalculatorOptions(controls, choices, calculator) {
    for (const field of controls) {
      const column = calculator === "steel_board" && field.control.name === "exposure" && choices.physical_exposure_options ? { options: choices.physical_exposure_options } : choices.columns.find(column => column.column === calculatorFieldColumns[calculator]?.[field.control.name]);
      if (!column || !field.control.isConnected) continue;
      const values = column.options || [];
      if (field.sectionSearch) field.sectionSearch.setOptions(values);
      else if (field.control.tagName === "SELECT") {
        let current = field.control.value;
        if (column.aliases) current = column.aliases[current.replace(/ \(web depth verified\)$/, "")] ?? current;
        field.control.replaceChildren(option("", "Choose…"), ...values.map(value => option(value)));
        if (current && !values.map(String).includes(current)) field.control.append(option(current, `${current} (retained)`));
        field.control.value = current;
      }
      else { let list = field.wrapper.querySelector("datalist"); if (!list) { list = node("datalist"); list.id = `takeoff-choices-${uuid()}`; field.wrapper.append(list); field.control.setAttribute("list", list.id); } list.replaceChildren(...values.map(value => option(value))); }
    }
  }
  function bindPyrocreteBasis(controls, calculator, sourceChanged) {
    const basis = controls.find(field => field.control.name === "input_method");
    const product = controls.find(field => field.control.name === "product");
    const section = controls.find(field => field.control.name === "section");
    if (!basis || !product || !section?.sectionSearch) return;
    const refresh = () => showPyrocreteFactorFields(controls, calculator(), product.control.value);
    const useSection = () => {
      if (calculator() === "steel_vermiculite" && product.control.value === "PYROCRETE 60"
          && section.control.value && basis.control.value !== "Section") {
        basis.control.value = "Section";
        refresh();
        sourceChanged?.();
      }
    };
    let previousSection = section.control.value;
    const onSectionChange = section.sectionSearch.onChange;
    section.sectionSearch.onChange = () => {
      if (section.control.value !== previousSection) useSection();
      previousSection = section.control.value;
      onSectionChange?.();
    };
    basis.control.addEventListener("change", refresh);
    product.control.addEventListener("change", useSection);
  }
  async function configureSteelCreation(controls, calculator, ready = () => {}) {
    const sessionId = state.session?.session_id; let request = 0;
    const refresh = async () => {
      const id = ++request, product = controls.find(field => field.control.name === "product")?.control.value || "", member = controls.find(field => field.control.name === "member_type")?.control.value || "", exposure = controls.find(field => field.control.name === "exposure")?.control.value || "";
      showPyrocreteFactorFields(controls, calculator, product);
      ready(false);
      const choices = await loadCalculatorOptions(calculator, product, member, exposure);
      if (id !== request || sessionId !== state.session?.session_id) return;
      populateCalculatorOptions(controls, choices, calculator); ready(true);
    };
    for (const key of ["product", "member_type", "exposure"]) controls.find(field => field.control.name === key)?.control.addEventListener("change", () => void safely(refresh));
    bindPyrocreteBasis(controls, () => calculator);
    await refresh();
  }
  async function finishTrace() {
    if (state.mode === "physical" && state.tool === "count") { cancelTrace(); return; }
    if (state.formDirty || state.settingsDirty) throw new Error("Apply or discard the unfinished item edits or settings before completing the trace.");
    if (state.tool === "count-only") return finishStandaloneCount();
    if (["count", "pdf-count"].includes(state.tool)) return finishCount();
    if (state.tool === "viewport") return createViewport();
    if (["polygon", "exclusion"].includes(state.tool)) return finishAreaTrace();
    if (!["trace", "measure"].includes(state.tool) || state.points.length < 2 || !G.length(state.points)) throw new Error("Trace at least two distinct points along one object.");
    if (!state.calibration) throw new Error("Choose the correct calibration.");
    const measurement = { method: "calibrated", calibration_id: state.calibration }, geometry = { document_id: state.document, page: state.page, points: clone(state.points) };
    if (state.retraceId) { const id = state.retraceId; await command("update_item", { item_id: id, changes: { geometry, measurement } }); cancelTrace(); state.selected = new Set([id]); renderSelection(); }
    else if (state.tool === "measure") {
      const details = await ask("Add length measurement", [["mark", "Item", "text", "", true], ["level", "Level", "text", ""]], "Measured length follows this page's calibration.", "Add measurement");
      if (!details) return cancelTrace(); const id = uuid(); await command("create_item", { item: { id, mode: state.mode, purpose: "length-only", geometry, measurement, quantity: 1, fields: details, appearance: newMarkupAppearance() } }); state.selected = new Set([id]); cancelTrace(); state.settingsOpen = true; renderSelection();
    } else await createDrawnItem(measurement, geometry);
  }
  async function finishAreaTrace() {
    G.ring(state.points);
    if (state.tool === "exclusion") {
      const item = items().find(value => value.id === state.exclusionItemId);
      if (!item || !isSurface(item) || !item.geometry || item.geometry.document_id !== state.document || item.geometry.page !== state.page) throw new Error("The surface changed. Cancel this trace and select the surface again.");
      const details = await ask("Add excluded opening", [["note", "Exclusion source / reason", "textarea", "", true]], "This opening is subtracted once from the selected treatment surface. The server checks its geometry. Review and confirmation will be invalidated.", "Add exclusion");
      if (!details) return cancelTrace();
      const geometry = clone(item.geometry); geometry.exclusions.push({ id: uuid(), points: clone(state.points), note: details.note });
      await command("update_item", { item_id: item.id, changes: { geometry } }); cancelTrace(); renderSelection(); return;
    }
    if (!state.calibration) throw new Error("Choose the applicable surface calibration.");
    const measurement = { method: "calibrated", calibration_id: state.calibration };
    const previous = state.retraceId ? items().find(item => item.id === state.retraceId) : null;
    if (previous && !isArea(previous.mode)) throw new Error("A linear item cannot become a surface.");
    const geometry = { kind: "polygon", document_id: state.document, page: state.page, points: clone(state.points), exclusions: previous?.geometry ? clone(previous.geometry.exclusions) : [] };
    if (previous?.geometry && (previous.geometry.document_id !== state.document || previous.geometry.page !== state.page) && geometry.exclusions.length) throw new Error("Remove existing exclusions before replacing the source page. Their coordinates cannot be moved to another drawing automatically.");
    if (previous) { await command("update_item", { item_id: previous.id, changes: { geometry, measurement } }); cancelTrace(); state.selected = new Set([previous.id]); renderSelection(); }
    else if (state.tool === "measure") {
      const details = await ask("Add length measurement", [["mark", "Item", "text", "", true], ["level", "Level", "text", ""]], "Measured length follows this page's calibration.", "Add measurement");
      if (!details) return cancelTrace(); const id = uuid(); await command("create_item", { item: { id, mode: state.mode, purpose: "length-only", geometry, measurement, quantity: 1, fields: details, appearance: newMarkupAppearance() } }); state.selected = new Set([id]); cancelTrace(); state.settingsOpen = true; renderSelection();
    } else await createDrawnItem(measurement, geometry);
  }
  function areaTraceLimit() {
    const item = items().find(value => value.id === (state.tool === "exclusion" ? state.exclusionItemId : state.retraceId));
    if (!item?.geometry || !isSurface(item)) return 1000;
    return 1000 - item.geometry.exclusions.reduce((total, exclusion) => total + exclusion.points.length, 0) - (state.tool === "exclusion" ? item.geometry.points.length : 0);
  }
  async function startExclusion() {
    requireFinishedEdits(); const selected = selectedItems();
    if (selected.length !== 1 || !isSurface(selected[0])) throw new Error("Select one wall or slab surface to add an exclusion.");
    const item = selected[0];
    if (!item.geometry) throw new Error("This surface has no source boundary. Use Attach source on current page before adding exclusions.");
    if (item.geometry.exclusions.length >= 64) throw new Error("A surface supports up to 64 exclusions.");
    if (item.geometry.points.length + item.geometry.exclusions.reduce((total, exclusion) => total + exclusion.points.length, 0) > 997) throw new Error("An exclusion needs at least three vertices within the surface's 1,000 total-vertex limit.");
    await selectItem(item.id); setTool("exclusion", { exclusionItemId: item.id });
  }
  async function editAreaBoundary(item, exclusionId) {
    requireFinishedEdits(); if (!item.geometry) throw new Error("Attach source geometry before editing its vertices."); const exclusion = exclusionId ? item.geometry.exclusions.find(value => value.id === exclusionId) : null;
    if (exclusionId && !exclusion) throw new Error("This exclusion no longer exists.");
    const definitions = [["points", "Source vertices (x, y per line)", "textarea", (exclusion?.points || item.geometry.points).map(point => point.join(", ")).join("\n"), true]];
    if (exclusion) definitions.push(["note", "Exclusion source / reason", "textarea", exclusion.note, true]);
    const changed = await ask(exclusion ? "Edit excluded opening" : "Edit surface vertices", definitions, "Coordinates are original unrotated PDF coordinates, independent of zoom and screen pixels. Enter at least three distinct points in boundary order; closure is automatic. A surface has a maximum of 1,000 total vertices across all boundaries. The server rejects crossings, invalid holes and points outside the source page. Applying resets review and confirmation.", "Apply geometry");
    if (!changed) return;
    const geometry = clone(item.geometry), points = G.parseVertices(changed.points);
    if (exclusion) { const target = geometry.exclusions.find(value => value.id === exclusionId); target.points = points; target.note = changed.note; } else geometry.points = points;
    await command("update_item", { item_id: item.id, changes: { geometry } });
  }
  async function removeAreaExclusion(item, exclusion) {
    requireFinishedEdits(); if (!item.geometry) throw new Error("This surface has no source boundary or exclusions.");
    if (!await confirm("Remove excluded opening?", `The opening “${exclusion.note}” will no longer be subtracted from this surface. Review and confirmation are invalidated. Undo can restore it.`, "Remove exclusion")) return;
    const geometry = clone(item.geometry); geometry.exclusions = geometry.exclusions.filter(value => value.id !== exclusion.id);
    await command("update_item", { item_id: item.id, changes: { geometry } });
  }
  async function finishCitation() {
    const points = clone(state.points), region = G.region(points[0], points[1]); if (!(region[2] > 0 && region[3] > 0)) throw new Error("Mark a source region with width and height.");
    const data = await ask("Record a cited length", [["length_m", "Source-stated length (metres)", "number", "", true], ["citation", "Exact source reference / dimension", "textarea", "", true]], "Record what the marked source says. A plan-only column or riser needs an explicit height reference; no height is inferred.", "Use cited length");
    if (!data) return cancelTrace(); if (!(data.length_m > 0)) throw new Error("Enter a positive source-stated length.");
    const measurement = { method: "cited", length_m: data.length_m, citation: data.citation }, geometry = { document_id: state.document, page: state.page, points }, evidence = { document_id: state.document, page: state.page, region, note: data.citation };
    if (state.retraceId) { const id = state.retraceId, item = items().find(value => value.id === id); await command("update_item", { item_id: id, changes: { measurement, geometry, evidence: [...item.evidence, evidence] } }); cancelTrace(); state.selected = new Set([id]); renderSelection(); }
    else await createDrawnItem(measurement, geometry, [evidence]);
  }
  function svg(tag, attributes) { const el = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, String(value)); return el; }
  function countSymbol(point, appearance, attributes = {}) {
    const scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]) / (pageMetadata()?.user_unit || 1), radius = appearance.marker_size * scale / 2, [x, y] = point;
    if (appearance.marker_shape === "square") return svg("rect", { x: x - radius, y: y - radius, width: radius * 2, height: radius * 2, ...attributes });
    if (["triangle", "diamond"].includes(appearance.marker_shape)) {
      const points = appearance.marker_shape === "triangle" ? [[x, y - radius], [x + radius, y + radius], [x - radius, y + radius]] : [[x, y - radius], [x + radius, y], [x, y + radius], [x - radius, y]];
      return svg("polygon", { points: points.map(value => value.join(",")).join(" "), ...attributes });
    }
    return svg("circle", { cx: x, cy: y, r: radius, ...attributes });
  }
  function setCountMarkerSelection(item, memberId, additive = false, toggle = true) {
    const members = new Set(additive ? selectedCountMemberIds(item) : []);
    if (!additive) { state.selected.clear(); state.countSelection.clear(); }
    if (additive && toggle && members.has(memberId)) members.delete(memberId); else members.add(memberId);
    if (members.size) { state.selected.add(item.id); state.countSelection.set(item.id, members); }
    else { state.selected.delete(item.id); state.countSelection.delete(item.id); }
    state.controlPoint = null; state.controlMenu = false; state.markupMenu = null;
  }
  async function selectCountMarker(itemId, memberId, additive = false, openSettings = true) {
    if (state.busy || state.modal || state.gesture || !await discardEditor()) return;
    const item = drawableItems().find(value => value.id === itemId);
    if (!isCount(item) || !item.member_ids.includes(memberId)) throw new Error("This marker changed. Select its current position again.");
    state.graphicSelected = null; state.signatureSelected = null; state.annotationSelected = null; state.legendSelected = null;
    setCountMarkerSelection(item, memberId, additive);
    if (openSettings !== null) { state.settingsOpen = openSettings; state.viewportsOpen = false; state.settingsEditor = null; }
    renderViewportPanel(); renderSelection();
  }
  function beginCountMarkerDrag(event, item, index, memberId) {
    if (event.button !== 0 || state.tool !== "select") return;
    event.stopPropagation();
    if (state.busy || state.modal || !state.viewport || state.gesture) return;
    requireFinishedEdits(); const reference = pointReference(item, index), currentItem = markupTarget(reference);
    if (!isCount(currentItem) || currentItem.member_ids[index] !== memberId) throw new Error("This marker changed. Select its current position again.");
    const previous = { items: new Set(state.selected), members: new Map([...state.countSelection].map(([id, members]) => [id, new Set(members)])) };
    const additive = event.ctrlKey || event.metaKey || event.shiftKey;
    if (!selectedCountMemberIds(item).includes(memberId)) setCountMarkerSelection(item, memberId, additive, false);
    const selected = selectedItems().filter(isCount), visibleIds = new Set(drawableItems().map(value => value.id));
    if (selected.some(value => !visibleIds.has(value.id))) { state.selected = previous.items; state.countSelection = previous.members; throw new Error("Move only Count markers visible on this drawing page. Deselect hidden markers or markers on other pages first."); }
    const markers = selected.flatMap(value => selectedCountMemberIds(value).map(member => ({ item_id: value.id, member_id: member })));
    if (markers.length > 10000) { state.selected = previous.items; state.countSelection = previous.members; throw new Error("Move at most 10,000 Count markers in one operation."); }
    const references = selected.map(value => pointReference(value, 0)), initial = drawingPoint(event), element = state.ui.viewport;
    const gesture = { kind: "count-markers", markers, references, membersByItem: new Map(selected.map(value => [value.id, new Set(selectedCountMemberIds(value))])), initial, current: initial, delta: [0, 0], pointerId: event.pointerId, startClient: [event.clientX, event.clientY], moved: false, countMarkerSelectionBefore: previous };
    const current = () => {
      if (state.gesture !== gesture || state.tool !== "select") return false;
      try { references.forEach(markupTarget); return true; } catch { return false; }
    };
    const move = next => {
      if (next.pointerId !== gesture.pointerId || !current()) return;
      if (!gesture.moved && Math.hypot(next.clientX - gesture.startClient[0], next.clientY - gesture.startClient[1]) < 4) return;
      state.lastDrawingClick = null;
      const position = drawingPoint(next); gesture.current = position; gesture.delta = position.map((value, axis) => value - initial[axis]); gesture.moved = true;
      next.preventDefault(); renderOverlay(); window.CeasefireProject?.changed?.();
    };
    const finish = next => {
      if (next.pointerId !== gesture.pointerId) return;
      const valid = current();
      try { if (valid) move(next); } finally { state.gesture = null; gesture.cleanup(); }
      next.preventDefault(); state.suppressSelectionClickUntil = Date.now() + 500;
      if (!gesture.moved || !valid) {
        state.selected = previous.items; state.countSelection = previous.members;
        if (valid) void safely(() => selectCountMarker(item.id, memberId, additive, countMarkerSettingsIntent(next, `count:${item.id}:${memberId}`))); else { renderSelection(); message("The drawing or count changed during the drag. Select the current markers and try again.", true); }
        window.CeasefireProject?.changed?.(); return;
      }
      void safely(async () => {
        requireFinishedEdits(); references.forEach(markupTarget);
        if (gesture.delta.some(value => value !== 0)) await command("move_count_markers", { markers, delta_pdf: gesture.delta }, () => { requireFinishedEdits(); references.forEach(markupTarget); return true; });
        message(`Moved ${markers.length} Count marker${markers.length === 1 ? "" : "s"}. Manual lengths and quantities are unchanged. Undo last edit restores their positions.`);
      }).finally(() => { renderSelection(); window.CeasefireProject?.changed?.(); });
    };
    const cancel = next => { if (next.pointerId === gesture.pointerId) cancelSelectionGesture(); };
    gesture.cleanup = () => { element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", finish); element.removeEventListener("pointercancel", cancel); element.removeEventListener("lostpointercapture", cancel); if (element.hasPointerCapture?.(gesture.pointerId)) element.releasePointerCapture(gesture.pointerId); };
    state.controlPoint = null; state.controlMenu = false; state.markupMenu = null; state.gesture = gesture;
    activatePlan(event); element.addEventListener("pointermove", move); element.addEventListener("pointerup", finish); element.addEventListener("pointercancel", cancel); element.addEventListener("lostpointercapture", cancel); element.setPointerCapture(event.pointerId);
    event.preventDefault(); renderOverlay(); window.CeasefireProject?.changed?.();
  }
  function renderCountMarkers(overlay, item, geometry) {
    const appearance = appearanceOf(item), scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]) / (pageMetadata()?.user_unit || 1), selectedMembers = new Set(selectedCountMemberIds(item));
    geometry.points.forEach((source, index) => {
      const point = G.transform(source, state.viewport.transform), memberId = item.member_ids[index];
      const chosen = selectedMembers.has(memberId);
      const shape = countSymbol(point, appearance, { class: `takeoff-markup takeoff-count-marker${chosen ? " selected" : ""}${state.hovered === item.id ? " hovered" : ""}`, stroke: appearance.stroke_enabled === false ? "none" : appearance.stroke_color, "data-line-enabled": appearance.stroke_enabled !== false, "stroke-width": appearance.stroke_width * scale, fill: appearance.fill_enabled ? appearance.fill_color : "none", opacity: appearance.opacity });
      if (chosen) {
        const radius = Math.max(6, appearance.marker_size * scale / 2) + 5;
        const attrs = { x: point[0] - radius, y: point[1] - radius, width: radius * 2, height: radius * 2, rx: 3, "pointer-events": "none", "aria-hidden": "true" };
        overlay.append(svg("rect", { ...attrs, class: "takeoff-count-selection-underlay" }), svg("rect", { ...attrs, class: "takeoff-count-selection", "data-selected-member-id": memberId }));
      }
      const hit = countSymbol(point, appearance, { class: "takeoff-hit takeoff-count-hit", fill: "transparent", stroke: "transparent", "stroke-width": Math.max(8, appearance.stroke_width * scale), tabindex: 0, role: "button", "aria-pressed": String(chosen), "aria-label": `Count marker ${index + 1} · ${item.fields.mark || item.id}${isStandalone(item) ? "" : ` · ${formatLength(item.measurement.length_m)} m`}` });
      hit.dataset.itemId = item.id; hit.dataset.countItemId = item.id; hit.dataset.countMemberId = memberId;
      hit.addEventListener("pointerdown", event => void safely(() => beginCountMarkerDrag(event, item, index, memberId)));
      hit.addEventListener("click", event => { if (state.tool !== "select" || Date.now() < (state.suppressSelectionClickUntil || 0)) return; event.stopPropagation(); void safely(() => selectCountMarker(item.id, memberId, event.ctrlKey || event.metaKey || event.shiftKey, countMarkerSettingsIntent(event, `count:${item.id}:${memberId}`))); });
      const menu = event => { if (state.tool !== "select" || state.busy || state.modal) return; event.preventDefault(); event.stopPropagation(); void safely(() => { requireFinishedEdits(); const reference = pointReference(item, index); markupTarget(reference); if (!selectedCountMemberIds(item).includes(memberId)) setCountMarkerSelection(item, memberId); state.controlPoint = null; state.controlMenu = false; state.markupMenu = { reference, memberId, point }; renderSelection(); state.ui.overlay.querySelector('.takeoff-markup-menu button')?.focus({ preventScroll: true }); }); };
      hit.addEventListener("contextmenu", menu);
      hit.addEventListener("keydown", event => { if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") menu(event); else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); void safely(() => selectCountMarker(item.id, memberId, event.ctrlKey || event.metaKey || event.shiftKey)); } });
      hit.addEventListener("pointerenter", () => hover(item.id)); hit.addEventListener("pointerleave", () => hover(null));
      overlay.append(shape, hit);
      if (appearance.display_values && !isStandalone(item) && Number.isFinite(item.measurement?.length_m)) renderValueLabel(overlay, point, item.measurement.length_m * 1000, "mm", item.id, { kind: "cited-count", offset: [appearance.marker_size * scale / 2 + 5, -8], anchor: "start" });
    });
  }
  async function deleteCountMarker(reference, memberId) {
    requireFinishedEdits(); const item = markupTarget(reference);
    if (!isCount(item) || item.member_ids[reference.index] !== memberId) throw new Error("This marker changed. Open its menu again.");
    if (item.quantity === 1 && (snapshot().transfers || []).some(binding => binding.item_id === item.id)) {
      return deleteItems([item.id], { title: "Delete last count marker?", action: "Delete marker and linked rows", guard: () => {
        const current = markupTarget(reference);
        if (!isCount(current) || current.quantity !== 1 || current.member_ids[reference.index] !== memberId) throw new Error("This marker changed. Open its menu again.");
        return true;
      } });
    }
    await command("delete_count_marker", { item_id: item.id, member_id: memberId }, () => { requireFinishedEdits(); markupTarget(reference); return true; });
    state.markupMenu = null; state.settingsEditor = null; renderSelection();
    message("Marker removed and quantity recalculated. Undo last edit restores it. Existing calculator values are preserved until an explicit update.");
  }
  function surfaceScale(calibrationId, geometry) {
    const calibration = activePageCalibrations().find(value => value.id === calibrationId);
    if (!calibration || calibration.uniform_scale !== true || calibration.document_id !== geometry.document_id || calibration.page !== geometry.page) return null;
    const length = G.length(calibration.points), scale = calibration.distance_m / length;
    return scale > 0 && Number.isFinite(scale) ? scale : null;
  }
  function surfacePreview(geometry, calibrationId) {
    const metrics = G.surfaceMetrics(geometry), scale = surfaceScale(calibrationId, geometry);
    const area = scale == null ? null : metrics.area * scale * scale;
    return { ...metrics, area_m2: Number.isFinite(area) && area > 0 && area <= 1e16 ? area : null };
  }
  function renderSurfaceLabel(overlay, geometry, calibrationId, options = {}) {
    if (geometry.points.length < 3) return;
    let preview;
    try { preview = surfacePreview(geometry, calibrationId); } catch { return; }
    const area = options.preview ? preview.area_m2 : options.area;
    if (!Number.isFinite(area) || !preview.label) return;
    const point = G.transform(preview.label, state.viewport.transform), label = svg("text", { x: point[0], y: point[1], class: options.preview ? "takeoff-area-preview" : "takeoff-area-label" });
    if (options.itemId) label.dataset.areaItemId = options.itemId;
    label.dataset.areaValue = area;
    label.dataset.areaBasis = options.excluded ? "excluded" : "measured-net";
    window.CeasefireI18n.text(label, "{0} Sqm{1}{2}", [displayValues.format(area), options.excluded ? " excluded" : "", options.preview ? " · Preview" : ""]);
    overlay.append(label);
  }
  function renderValueLabel(overlay, point, value, unit, itemId, options = {}) {
    const offset = options.offset || [0, -10], label = svg("text", { x: point[0] + offset[0], y: point[1] + offset[1], class: "takeoff-value-label", "text-anchor": options.anchor || "middle", "data-value-item-id": itemId, "data-value": value, "data-value-kind": options.kind || "segment" });
    const style = appearanceOf(items().find(item => item.id === itemId) || {}); label.setAttribute("fill", style.font_color || style.stroke_color);
    label.textContent = `${displayValues.format(value)} ${unit}`;
    const title = svg("title", {}); title.textContent = `${displayValues.format(value)} ${unit}${options.kind === "cited-count" ? " · Cited length per counted member" : " · Calibrated source segment"}`; label.append(title); overlay.append(label);
  }
  function renderMeasurementValues(overlay, item, geometry) {
    if (!appearanceOf(item).display_values || item.measurement?.method !== "calibrated") return;
    const scale = surfaceScale(item.measurement.calibration_id, geometry); if (scale == null) return;
    const rings = [geometry.points, ...(geometry.kind === "polygon" ? (geometry.exclusions || []).map(value => value.points) : [])];
    for (const ring of rings) {
      const points = geometry.kind === "polygon" ? [...ring, ring[0]] : ring;
      for (let index = 1; index < points.length; index++) {
        const a = points[index - 1], b = points[index], value = Math.hypot(b[0] - a[0], b[1] - a[1]) * scale * 1000;
        if (!(value > 0) || !Number.isFinite(value)) continue;
        renderValueLabel(overlay, G.transform([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], state.viewport.transform), value, "mm", item.id);
      }
    }
  }
  function renderMarquee(overlay, convert) {
    if (state.gesture?.kind !== "marquee" || !state.gesture.moved) return;
    const [left, top, right, bottom] = G.bounds([state.gesture.initial, state.gesture.current].map(convert));
    overlay.append(svg("rect", { x:left, y:top, width:right-left, height:bottom-top, class:"takeoff-marquee" }));
  }
  function renderOverlay() {
    if (!state.ui) return;
    state.ui.tools?.visibility?.setAttribute("aria-pressed", String(state.markupsHidden));
    updatePresentationTools();
    if (!state.viewport) return;
    const overlay = state.ui.overlay; overlay.replaceChildren(); const convert = p => G.transform(p, state.viewport.transform);
    renderSearchHighlights(overlay);
    if (state.markupsHidden) return;
    renderViewportRegions(overlay);
    // Keep the existing hint and its exact height until pointer capture ends:
    // collapsing it mid-gesture moves the canvas under the pointer.
    if (state.ui.controlStatus && !state.gesture) state.ui.controlStatus.hidden = true;
    if (state.mode === "physical") { renderPhysicalOverlay(overlay); renderSignatures(overlay); graphicsUI?.paint(overlay); renderPendingTrace(overlay); renderMarquee(overlay,convert); renderStampMenu(overlay); return; }
    for (const item of drawableItems()) {
      const pointDrag = state.gesture?.kind === "point" && state.gesture.moved && state.gesture.reference.itemId === item.id;
      let geometry = pointDrag ? state.gesture.geometry : state.gesture?.kind === "move" && state.gesture.moved && state.gesture.ids.includes(item.id) ? G.translateGeometry(item.geometry, state.gesture.delta) : item.geometry;
      if (isCount(item) && state.gesture?.kind === "count-markers" && state.gesture.moved) {
        const moving = state.gesture.membersByItem.get(item.id);
        if (moving) geometry = { ...item.geometry, points: item.geometry.points.map((point, index) => moving.has(item.member_ids[index]) ? point.map((value, axis) => value + state.gesture.delta[axis]) : point) };
      }
      if (isCount(item)) { renderCountMarkers(overlay, item, geometry); continue; }
      const points = geometry.points.map(convert), className = `takeoff-markup ${reviewStatus(item).key}${state.selected.has(item.id) ? " selected" : ""}${state.hovered === item.id ? " hovered" : ""}`, appearance = appearanceOf(item);
      // PDF.js' transform includes UserUnit. Stored widths are physical PDF points.
      const pixelWidth = appearance.stroke_width * Math.hypot(state.viewport.transform[0], state.viewport.transform[1]) / (pageMetadata()?.user_unit || 1);
      const attributes = { class: className, stroke: appearance.stroke_enabled === false ? "none" : appearance.stroke_color, "data-line-enabled": appearance.stroke_enabled !== false, "stroke-width": pixelWidth, opacity: appearance.opacity, fill: appearance.fill_enabled && (geometry.kind === "polygon" || item.measurement?.method === "cited") ? appearance.fill_color : "none", "fill-opacity": 0.12 };
      let shape, hit; if (geometry.kind === "polygon") { const path = pointDrag ? [geometry.points, ...geometry.exclusions.map(value => value.points)].map(ring => ring.map(convert).map((p, index) => `${index ? "L" : "M"}${p[0]},${p[1]}`).join(" ") + " Z").join(" ") : G.polygonPath(geometry, state.viewport.transform); const attrs = { d: path, "fill-rule": "evenodd", "clip-rule": "evenodd" }; shape = svg("path", { ...attrs, ...attributes }); hit = svg("path", { ...attrs, class: "takeoff-hit takeoff-area-hit" }); }
      else if (item.measurement?.method === "cited") { const box = G.region(points[0], points[points.length - 1]); const attrs = { x: box[0], y: box[1], width: box[2], height: box[3] }; shape = svg("rect", { ...attrs, ...attributes }); hit = svg("rect", { ...attrs, class: "takeoff-hit takeoff-area-hit" }); }
      else { const coords = points.map(p => p.join(",")).join(" "); shape = svg("polyline", { points: coords, ...attributes, class: `${className} takeoff-length-markup` }); hit = svg("polyline", { points: coords, class: "takeoff-hit" }); }
      hit.dataset.itemId = item.id; hit.setAttribute("aria-label", `${item.fields.mark || item.id} · ${reviewStatus(item).label}`); hit.setAttribute("tabindex", "0"); hit.setAttribute("role", "button"); hit.setAttribute("aria-pressed", String(state.selected.has(item.id)));
      hit.addEventListener("click", event => { if (state.tool !== "select" || Date.now() < (state.suppressSelectionClickUntil || 0)) return; event.stopPropagation(); void safely(() => selectDrawingItem(item.id, event)); });
      hit.addEventListener("keydown", event => { if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") { event.preventDefault(); event.stopPropagation(); void safely(() => openMarkupMenu(item, event)); } else if (event.key === "Enter" || event.key === " " && isSurface(item)) { event.preventDefault(); event.stopPropagation(); void safely(() => selectItem(item.id, event.ctrlKey || event.metaKey || event.shiftKey, false, true)); } });
      hit.addEventListener("contextmenu", event => { if (state.tool === "select") { event.preventDefault(); event.stopPropagation(); void safely(() => openMarkupMenu(item, event)); } });
      hit.addEventListener("pointerenter", () => hover(item.id)); hit.addEventListener("pointerleave", () => hover(null));
      const label = svg("text", { x: points[0][0] + 6, y: points[0][1] - 7, class: "takeoff-label" }); label.textContent = item.fields.mark || item.id.slice(0, 8); overlay.append(shape, hit, label);
      renderLengthAdditionMarkers(overlay, item, geometry);
      renderMeasurementValues(overlay, item, geometry);
      if (geometry.kind === "polygon") renderSurfaceLabel(overlay, geometry, item.measurement?.calibration_id, { area: itemResult(item).net_area_m2, itemId: item.id, preview: pointDrag });
    }
    renderPendingTrace(overlay);
    renderFreeCallouts(overlay);
    renderSignatures(overlay); graphicsUI?.paint(overlay);
    renderMarquee(overlay,convert);
    renderControlPoints(overlay);
    renderMarkupMenu(overlay); renderStampMenu(overlay);
    renderDrawingLegend(overlay);
  }
  function renderLengthAdditionMarkers(overlay, item, geometry) {
    const stacks = new Map();
    for (const addition of item.length_additions || []) {
      const index = addition.anchor?.point_index, canonical = Number.isInteger(index) && geometry.points[index];
      if (!canonical) continue;
      const point = G.transform(canonical, state.viewport.transform), offset = stacks.get(index) || 0;
      stacks.set(index, offset + 1);
      const baseline = point[1]+17+offset*16, top = baseline-9, bottom = baseline-1, head = addition.kind === "riser" ? top : bottom, shoulder = head+(addition.kind === "riser" ? 3 : -3), x = point[0]+14;
      const path = `M${x},${top} L${x},${bottom} M${x-3},${shoulder} L${x},${head} L${x+3},${shoulder}`;
      for (const [stroke, width] of [["#ffffff", 4], ["#1e3344", 1.5]]) overlay.append(svg("path", { d: path, stroke, "stroke-width": width, "stroke-linecap": "round", "stroke-linejoin": "round", fill: "none", "pointer-events": "none", "data-addition-arrow": addition.kind }));
      const label = svg("text", { x: point[0] + 22, y: baseline, class: "takeoff-label takeoff-rise-drop", "pointer-events": "none", "data-addition-id": addition.id });
      window.CeasefireI18n.text(label, "{0} {1} mm", [addition.kind === "riser" ? "Rise" : "Drop", units.format(addition.length_mm)]);
      const title = svg("title", {}); window.CeasefireI18n.text(title, "{0} at control point {1}: {2} mm per {3}", [addition.kind === "riser" ? "Rise" : "Drop", index + 1, addition.length_mm, item.mode === "steel" ? "member" : "run"]);
      label.append(title); overlay.append(label);
    }
  }
  function renderControlPoints(overlay) {
    if (state.tool !== "select" || state.gesture && state.gesture.kind !== "point" || !state.viewport) return;
    if (state.controlPoint) { try { pointTarget(state.controlPoint); } catch { state.controlPoint = null; state.controlMenu = false; } }
    const selected = drawableItems().filter(item => state.selected.has(item.id) && !isCount(item)), maximum = 10000;
    const total = selected.reduce((count, item) => count + item.geometry.points.length + (item.geometry.exclusions || []).reduce((sum, exclusion) => sum + exclusion.points.length, 0), 0);
    let shown = 0, menuPoint = null;
    for (const item of selected) {
      const geometry = state.gesture?.kind === "point" && state.gesture.reference.itemId === item.id ? state.gesture.geometry : item.geometry;
      const base = pointReference(item, 0), rings = [{ points: geometry.points, id: null, note: null }, ...(geometry.exclusions || [])];
      for (const ring of rings) for (const [index, point] of ring.points.entries()) {
        if (shown >= maximum) break;
        const reference = { ...base, index, exclusionId: ring.id }, position = G.transform(point, state.viewport.transform), active = state.controlPoint?.itemId === item.id && state.controlPoint.index === index && state.controlPoint.exclusionId === ring.id;
        const label = `Control point ${index + 1} for ${item.fields.mark || item.id}${ring.id ? `, excluded opening ${ring.note}` : ""}`;
        const handle = svg("circle", { cx: position[0], cy: position[1], r: 5, class: `takeoff-control-point${active ? " active" : ""}`, "data-cursor-role": "move", role: "button", tabindex: 0, "aria-label": label, "aria-pressed": String(active) });
        handle.dataset.controlItemId = item.id; handle.dataset.pointIndex = String(index); handle.dataset.exclusionId = ring.id || "";
        const title = svg("title", {}); window.CeasefireI18n.text(title, "{0}. Drag to move and recalculate. Select, then Ctrl+Z deletes this point. Right-click for its menu.", [label]); handle.append(title);
        handle.addEventListener("focus", () => {
          try { pointTarget(reference); } catch { return; }
          const prior = state.controlPoint;
          if (state.controlMenu && (prior?.itemId !== reference.itemId || prior.index !== reference.index || prior.exclusionId !== reference.exclusionId)) { state.controlMenu = false; overlay.querySelector(".takeoff-control-menu")?.parentElement?.remove(); }
          state.controlPoint = reference;
          for (const point of overlay.querySelectorAll(".takeoff-control-point")) { const chosen = point === handle; point.classList.toggle("active", chosen); point.setAttribute("aria-pressed", String(chosen)); }
        });
        handle.addEventListener("pointerdown", event => { event.stopPropagation(); void safely(() => beginControlPointDrag(event, reference)); });
        handle.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); if (Date.now() >= (state.suppressSelectionClickUntil || 0)) void safely(() => selectControlPoint(reference)); });
        handle.addEventListener("keydown", event => { if (event.key === "ContextMenu" || event.shiftKey && event.key === "F10") { event.preventDefault(); event.stopPropagation(); void safely(() => selectControlPoint(reference, true)); } else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); void safely(() => selectControlPoint(reference)); } });
        handle.addEventListener("contextmenu", event => { event.preventDefault(); event.stopPropagation(); void safely(() => selectControlPoint(reference, true)); });
        overlay.append(handle); shown++; if (active) menuPoint = position;
      }
      if (shown >= maximum) break;
    }
    if (state.ui.controlStatus && total && !state.gesture) { state.ui.controlStatus.hidden = false; state.ui.controlStatus.textContent = total > maximum ? `Showing ${maximum} of ${total} control points. Select fewer markups to inspect every point. Drag a point to move it, or remove it with Ctrl+Z or its right-click menu.` : `${total} control points. Drag a point to update its measurement; Ctrl+Z or right-click deletes that point. Right-click the markup to delete the whole item. Undo last edit restores committed changes.`; }
    if (state.controlMenu && state.controlPoint && menuPoint) {
      const reference = state.controlPoint, reason = pointRemovalReason(reference), { item } = pointTarget(reference);
      const canAddLength = !reference.exclusionId && ["steel", "duct"].includes(item.mode) && (item.geometry.kind || "polyline") === "polyline" && item.measurement?.method === "calibrated";
      const menu = node("div", "takeoff-control-menu"); menu.setAttribute("role", "menu"); window.CeasefireI18n.attr(menu, "aria-label", "Control point actions");
      if (canAddLength) { const insert = uiButton("Insert Rise / Drop", () => editLengthAddition(item, null, reference)); insert.setAttribute("role", "menuitem"); menu.append(insert); }
      const remove = uiButton("Delete control point", () => removeControlPoint(reference)); remove.setAttribute("role", "menuitem"); remove.disabled = !!reason; if (reason) remove.title = reason; menu.append(remove); if (reason) menu.append(node("p", "helper", reason));
      appendPlanMenu(overlay, menuPoint, menu, (reason ? 178 : 58) + (canAddLength ? 48 : 0));
    }
  }
  function renderViewportRegions(overlay) {
    const regions = activePageCalibrations().filter(value => value.region);
    if (state.pendingViewport) regions.push(state.pendingViewport);
    for (const calibration of regions) {
      const [x, y, w, h] = calibration.region, points = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(point => G.transform(point, state.viewport.transform));
      const shape = svg("polygon", { points: points.map(point => point.join(",")).join(" "), class: `takeoff-viewport-region${calibration.id === state.calibration ? " active" : ""}` });
      shape.dataset.calibrationId = calibration.id || "pending";
      const box = G.bounds(points), label = svg("text", { x: box[0] + 5, y: box[1] + 15, class: "takeoff-viewport-label" });
      label.textContent = `${calibration.name}${calibration.scale_denominator ? ` · 1:${calibration.scale_denominator}` : " · calibrated"}`; overlay.append(shape, label);
    }
  }
  function renderPendingTrace(overlay) {
    initialPagesUI?.paint(overlay);
    if (state.mode === "physical" && state.physicalPlacementTarget?.pendingPoint) {
      const point = G.transform(state.physicalPlacementTarget.pendingPoint, state.viewport.transform);
      overlay.append(svg("circle", { cx: point[0], cy: point[1], r: 5, class: "takeoff-pending takeoff-defect-pending", "aria-label": "Pending defect source location" }));
      return;
    }
    if (!state.points.length) return;
    if (["count", "count-only", "pdf-count"].includes(state.tool)) {
      const appearance = appearanceOf({ geometry: { kind: "count" } });
      for (const entry of state.countEntries) {
        const pending = state.tool !== "count-only" && entry.length_m == null && entry.item == null;
        overlay.append(countSymbol(G.transform(entry.point, state.viewport.transform), appearance, { class: "takeoff-count-pending", stroke: pending ? "#b46812" : appearance.stroke_color, "stroke-width": 2, fill: pending ? "#fff" : appearance.fill_color, opacity: 0.65 }));
      }
      return;
    }
    if (state.tool === "viewport") {
      const sourceCorners = [state.points[0], state.traceCursor || state.points[1]].filter(Boolean);
      if (sourceCorners.length === 2) {
        const [x, y, width, height] = G.region(...sourceCorners);
        const boundary = [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(point => G.transform(point, state.viewport.transform));
        overlay.append(svg("polygon", { points: boundary.map(point => point.join(",")).join(" "), class: "takeoff-pending takeoff-viewport-preview" }));
      }
      for (const point of sourceCorners.map(point => G.transform(point, state.viewport.transform))) overlay.append(svg("circle", { cx: point[0], cy: point[1], r: 4, class: "takeoff-pending" }));
      return;
    }
    const sourcePoints = [...state.points];
    if (state.traceCursor && ["trace", "measure", "polygon", "exclusion"].includes(state.tool) && sourcePoints.length < (state.tool === "trace" ? 10000 : areaTraceLimit()) && Math.hypot(state.traceCursor[0] - sourcePoints.at(-1)[0], state.traceCursor[1] - sourcePoints.at(-1)[1]) > 1e-8) sourcePoints.push(state.traceCursor);
    const points = sourcePoints.map(point => G.transform(point, state.viewport.transform));
    if (state.tool === "cite" && points.length === 2) {
      const box = G.region(...points); overlay.append(svg("rect", { x: box[0], y: box[1], width: box[2], height: box[3], class: "takeoff-pending" }));
    } else overlay.append(svg(["polygon", "exclusion"].includes(state.tool) && points.length >= 3 ? "polygon" : "polyline", { points: points.map(point => point.join(",")).join(" "), class: "takeoff-pending" }));
    for (const point of state.points.map(point => G.transform(point, state.viewport.transform))) overlay.append(svg("circle", { cx: point[0], cy: point[1], r: 4, class: "takeoff-pending" }));
    if (["polygon", "exclusion"].includes(state.tool) && points.length >= 3) {
      const exclusions = state.tool === "polygon" && state.retraceId ? items().find(item => item.id === state.retraceId)?.geometry.exclusions || [] : [];
      renderSurfaceLabel(overlay, { points: sourcePoints, document_id: state.document, page: state.page, exclusions }, state.calibration, { preview: true, excluded: state.tool === "exclusion" });
    }
  }
  async function createFreeCallout(point) {
    requireFinishedEdits();
    const source = currentDocument(), scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]), context = JSON.stringify([state.session?.session_id, state.mode, state.document, state.page]);
    if (!A || !source || !["steel", "duct", "wall", "slab"].includes(state.mode)) throw new Error("Choose a drawing workspace for a free Call-out.");
    await loadDrawingFonts();
    if (context !== JSON.stringify([state.session?.session_id, state.mode, state.document, state.page]) || state.tool !== "callout") return;
    const anchor = G.transform(point, state.viewport.transform), width = Math.min(238, state.viewport.width / scale - 12), height = Math.min(120, state.viewport.height / scale - 12);
    const label_position = G.inverse([Math.max(0, Math.min(state.viewport.width - width * scale, anchor[0] + 20)), Math.max(0, Math.min(state.viewport.height - height * scale, anchor[1] - 60))], state.viewport.transform);
    const annotation = { mode: state.mode, document_id: source.id, source_sha256: source.sha256, page: state.page, point: [...point], label_position, width, height, appearance: A.defaults(), content: { version: 1, blocks: [{ kind: "paragraph", runs: [{ text: "" }] }] } };
    const reply = await command("create_annotation", { annotation }, () => context === JSON.stringify([state.session?.session_id, state.mode, state.document, state.page]));
    if (!reply) return;
    cancelTrace(); state.selected.clear(); state.signatureSelected = null; state.graphicSelected = null; state.annotationSelected = reply.created_annotation_id; state.settingsOpen = true; state.settingsEditor = null; state.viewportsOpen = false; renderViewportPanel(); renderSelection();
    state.ui.settingsPanel.querySelector("[contenteditable]")?.focus();
  }
  function annotationSelectionKey() { return JSON.stringify([state.session?.session_id, state.mode, state.document, state.page, selectedAnnotation()?.id]); }
  async function selectFreeCallout(id, openSettings = false) {
    if (state.tool !== "select" || !await discardEditor()) return;
    const annotation = annotations().find(value => value.id === id && inWorkspace(value.mode) && value.document_id === state.document && value.page === state.page);
    if (!annotation) return;
    state.selected.clear(); state.countSelection.clear(); state.legendSelected = null; state.markupMenu = null; state.signatureSelected = null; state.graphicSelected = null; state.annotationSelected = id; state.settingsOpen = openSettings || state.settingsOpen; state.settingsEditor = null; state.viewportsOpen = false; renderViewportPanel(); renderSelection();
  }
  async function copyFreeCallout() {
    await flushSettings(); requireFinishedEdits();
    const annotation = selectedAnnotation(); if (!annotation) throw new Error("Select a Call-out to copy.");
    state.lengthClipboard = null;
    state.pdfMarkupClipboard = null; state.physicalClipboard = null;
    state.annotationClipboard = { sessionId: state.session.session_id, mode: state.mode, annotation: clone(annotation) };
    message("Call-out copied. Move the pointer onto the drawing and press Ctrl+V.");
  }
  async function pasteFreeCallout() {
    await flushSettings(); requireFinishedEdits();
    const clipboard = state.annotationClipboard, pointer = state.pastePointer, source = currentDocument();
    if (!clipboard || clipboard.sessionId !== state.session?.session_id || clipboard.mode !== state.mode || pointer?.key !== pageDisplayKey() || !source) throw new Error("Copy a Call-out here and move the pointer onto the drawing first.");
    const annotation = clone(clipboard.annotation), point = drawingPoint({ clientX: pointer.client[0], clientY: pointer.client[1] }), view = pageMetadata().view;
    if (point[0] < view[0] || point[1] < view[1] || point[0] > view[2] || point[1] > view[3]) throw new Error("Place the pointer inside the original PDF page.");
    const delta = point.map((value, axis) => value - annotation.point[axis]);
    annotation.point = point; annotation.label_position = annotation.label_position.map((value, axis) => value + delta[axis]);
    // Clamp only the projected label anchor. The retained source point remains
    // exactly the pointer's original PDF coordinate, including after rotation.
    const scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]), label = G.transform(annotation.label_position, state.viewport.transform);
    if (annotation.width * scale > state.viewport.width || annotation.height * scale > state.viewport.height) throw new Error("This Call-out is larger than the destination page. Resize the original before copying it here.");
    annotation.label_position = G.inverse([Math.max(0, Math.min(state.viewport.width - annotation.width * scale, label[0])), Math.max(0, Math.min(state.viewport.height - annotation.height * scale, label[1]))], state.viewport.transform);
    annotation.document_id = source.id; annotation.source_sha256 = source.sha256; annotation.page = state.page;
    delete annotation.id; delete annotation.version;
    const context = pageDisplayKey(), revision = state.session.revision;
    const reply = await command("create_annotation", { annotation }, () => context === pageDisplayKey() && revision === state.session?.revision);
    if (reply) { state.signatureSelected = null; state.graphicSelected = null; state.annotationSelected = reply.created_annotation_id; state.settingsEditor = null; state.settingsOpen = false; renderSelection(); message("Pasted an independent Call-out with a new identity."); }
  }
  function renderAnnotationMenu(overlay) {
    const selection = state.markupMenu?.annotation;
    if (!selection || state.gesture) return;
    const annotation = annotations().find(value => value.id === selection.id);
    if (!annotation || selection.context !== pageDisplayKey() || selection.revision !== state.session?.revision) { state.markupMenu = null; return; }
    const menu = node("div", "takeoff-control-menu takeoff-markup-menu"); menu.setAttribute("role", "menu"); window.CeasefireI18n.attr(menu, "aria-label", "Call-out actions");
    const hide = uiButton("Hide", async () => { await flushSettings(); requireFinishedEdits(); if (selection.context !== pageDisplayKey() || !annotations().some(value => value.id === selection.id)) throw new Error("Select the current Call-out again."); state.markupMenu = null; state.annotationHidden ||= new Set(); state.annotationHidden.add(selection.id); state.annotationSelected = null; state.graphicSelected = null; state.signatureSelected = null; state.graphicSelected = null; state.settingsEditor = null; renderSelection(); });
    const remove = uiButton("Delete", async () => { await flushSettings(); requireFinishedEdits(); if (selection.context !== pageDisplayKey() || !annotations().some(value => value.id === selection.id)) throw new Error("Select the current Call-out again."); state.markupMenu = null; await command("delete_annotation", { annotation_id: selection.id }); state.annotationSelected = null; state.graphicSelected = null; state.signatureSelected = null; state.graphicSelected = null; state.settingsEditor = null; renderSelection(); });
    hide.setAttribute("role", "menuitem"); remove.setAttribute("role", "menuitem"); menu.append(hide, remove); appendPlanMenu(overlay, selection.point, menu, 104);
  }
  async function openAnnotationMenu(id, sourcePoint) {
    const context = pageDisplayKey(), mode = state.mode;
    await flushSettings(); requireFinishedEdits();
    if (context !== pageDisplayKey() || mode !== state.mode || state.tool !== "select" || state.busy || state.modal || !annotations().some(value => value.id === id && inWorkspace(value.mode, mode) && value.document_id === state.document && value.page === state.page)) return;
    state.controlPoint = null; state.controlMenu = false; state.markupMenu = { annotation: { id, context, revision: state.session.revision, point: G.transform(sourcePoint, state.viewport.transform) } }; renderOverlay();
    state.ui?.overlay?.querySelector?.('.takeoff-markup-menu button:not(:disabled)')?.focus({ preventScroll: true });
  }
  async function closeAnnotationSettings(editor) {
    try { await flushSettings(); }
    catch (error) {
      if (state.settingsEditor !== editor) throw error;
      clearTimeout(editor.timer); editor.timer = null;
      if (!await confirm("Discard pending Call-out edits?", `${error.message} Discard only the pending edits to close Settings? Previously saved Call-out details are retained.`, "Discard edits")) return;
      if (state.settingsEditor !== editor || editor.sessionId !== state.session?.session_id || editor.key !== annotationSelectionKey()) throw new Error("The Call-out changed before its pending edits could be discarded.");
      editor.touched.clear(); state.settingsDirty = false; state.settingsEditor = null; window.CeasefireProject?.changed?.();
    }
    await toggleSettings();
  }
  function renderAnnotationSettings(panel) {
    const annotation = selectedAnnotation(); if (!annotation) return;
    const key = annotationSelectionKey(), existing = state.settingsEditor;
    if (existing?.kind === "annotation" && existing.key === key && (state.settingsDirty || existing.applying || existing.revision === state.session.revision)) { existing.visibility?.refresh(); return; }
    if (existing) clearTimeout(existing.timer);
    const editor = { kind: "annotation", key, sessionId: state.session.session_id, revision: state.session.revision, id: annotation.id, touched: new Map(), fields: [], appearance: [] }; state.settingsEditor = editor;
    const heading = node("div", "takeoff-viewports-heading"); heading.append(uiButton("Close settings", () => closeAnnotationSettings(editor)), uiNode("h3", "", "Call-out Settings"));
    const controls = node("div", "takeoff-settings-fields"); panel.replaceChildren(heading, controls); controls.append(uiNode("h4", "", "Markup appearance"));
    for (const definition of [["stroke_enabled", "Line Enabled", "checkbox"], ["stroke_color", "Line Colour", "color"], ["stroke_width", "Line Width", "number"], ["fill_color", "Fill Colour", "color"], ["fill_enabled", "Fill Enabled", "checkbox"], ["font_color", "Font Colour", "color"], ["opacity", "Opacity", "number"]]) {
      const field = appearanceField(definition, annotation.appearance[definition[0]]); editor.appearance.push(field); bindSetting(editor, field, `appearance:${definition[0]}`);
    }
    appendAppearanceFields(controls, editor.appearance);
    const actions = node("div", "actions takeoff-appearance-actions");
    actions.append(uiButton("Set as default", async () => { await applyAnnotationSettings(editor); A.setDefaults(Object.fromEntries(editor.appearance.map(field => [field.control.name, field.read()]))); message("Default appearance saved for new Call-outs in every drawing workspace."); }));
    editor.visibility = currentVisibilityControl("annotation", annotation.id); actions.append(editor.visibility); controls.append(actions);
    controls.append(uiNode("h4", "", "Item Details"));
    editor.rich = A.richEditor(annotation.content, () => markSettingsEdited(editor, "content")); controls.append(editor.rich.wrap);
    controls.append(uiNode("p", "helper", "Free Call-outs are drawing notes. They do not add register entries or quantities."));
  }
  async function applyAnnotationSettings(editor) {
    if (state.settingsEditor !== editor) return;
    clearTimeout(editor.timer); editor.timer = null; if (editor.applying) return editor.applying;
    const pending = Promise.resolve().then(async () => {
      while (state.settingsEditor === editor && editor.touched.size) {
        await state.queue;
        if (state.settingsEditor !== editor || editor.sessionId !== state.session?.session_id || editor.key !== annotationSelectionKey()) throw new Error("The Call-out changed before its Item Details finished updating.");
        const touched = new Map(editor.touched), changes = {}, annotation = selectedAnnotation();
        if (touched.has("content")) { changes.content = editor.rich.read(); A.layout(changes.content, annotation.width, annotation.height); }
        for (const field of editor.appearance) if (touched.has(`appearance:${field.control.name}`)) (changes.appearance ||= { ...annotation.appearance })[field.control.name] = field.read();
        const reply = await command("update_annotation", { annotation_id: editor.id, changes }, () => state.settingsEditor === editor && editor.sessionId === state.session?.session_id && editor.key === annotationSelectionKey());
        if (!reply) return;
        for (const [key, revision] of touched) if (editor.touched.get(key) === revision) editor.touched.delete(key);
        editor.revision = reply.revision; state.settingsDirty = editor.touched.size > 0;
      }
    });
    editor.applying = pending;
    try { await pending; } finally { editor.applying = null; window.CeasefireProject?.changed?.(); }
  }
  // Bounded vector signatures share source coordinates and command history,
  // while remaining independent of register quantities and manual review.
  const signatureSelectionKey = () => JSON.stringify([pageDisplayKey(), signatureMode(), selectedSignature()?.id]);
  async function armSignature() {
    if (state.tool === "signature") { if (state.busy || state.modal) return; cancelTrace(); message("Signature placement cancelled."); return; }
    await flushSettings(); requireFinishedEdits();
    if (!S || !state.viewport || !currentDocument()) throw new Error("Open a rendered PDF page before inserting a signature.");
    const context = signatureSelectionKey(); let chosen;
    setModal(true);
    try { chosen = await S.choose(); } finally { setModal(false); }
    if (!chosen) return;
    if (context !== signatureSelectionKey()) throw new Error("The drawing changed. Choose Signatures again.");
    setTool("signature"); state.signatureDraft = clone(chosen); window.CeasefireProject?.changed?.();
    message("Click anywhere on this page to place your signature. Escape cancels placement.");
  }
  async function createSignature(point) {
    const draft = state.signatureDraft; if (!draft || !S || !state.viewport) return;
    requireFinishedEdits(); S.template(draft);
    const context = pageDisplayKey(), mode = signatureMode(), viewport = state.viewport;
    const scale = Math.hypot(viewport.transform[0], viewport.transform[1]);
    let width = Math.max(180, 10 * draft.ratio), height = width / draft.ratio;
    const fit = Math.min(1, viewport.width / (width * scale), viewport.height / (height * scale)); width *= fit; height *= fit;
    if (width < 10 || height < 10) throw new Error("The signature cannot fit on this page. Draw it with less extreme proportions.");
    const anchor = G.transform(point, viewport.transform), x = Math.max(0, Math.min(viewport.width - width * scale, anchor[0])), y = Math.max(0, Math.min(viewport.height - height * scale, anchor[1]));
    const quad = [[x, y], [x + width * scale, y], [x + width * scale, y + height * scale], [x, y + height * scale]].map(value => G.inverse(value, viewport.transform));
    const signature = { mode, document_id: state.document, source_sha256: currentDocument().sha256, page: state.page, quad_pdf: quad, strokes: clone(draft.strokes), appearance: { stroke_color: "#000000", stroke_width: 2, opacity: 1 } };
    const reply = await command("create_signature", { signature }, () => context === pageDisplayKey() && mode === signatureMode() && state.signatureDraft === draft && state.tool === "signature");
    if (!reply) return;
    cancelTrace(); state.selected.clear(); state.countSelection.clear(); state.annotationSelected = null; state.graphicSelected = null; state.legendSelected = null; await state.physicalUI?.clearSelection?.(); state.physicalDetailsOpen = false;
    state.signatureSelected = reply.created_signature_id; state.settingsOpen = true; state.settingsEditor = null; state.viewportsOpen = false; renderViewportPanel(); renderPhysicalDetails(); renderSelection();
    message("Signature placed. Drag it to move, use the corner to resize, or edit it in Settings.");
  }
  async function selectSignature(id, openSettings = true) {
    if (state.tool !== "select" || state.busy || state.modal || state.gesture) return;
    await flushSettings(); requireFinishedEdits();
    const signature = signatures().find(value => value.id === id && signatureInWorkspace(value) && value.document_id === state.document && value.page === state.page);
    if (!signature) throw new Error("Select a current signature on this page.");
    state.selected.clear(); state.countSelection.clear(); state.annotationSelected = null; state.graphicSelected = null; state.legendSelected = null; state.controlPoint = null; state.markupMenu = null; await state.physicalUI?.clearSelection?.();
    state.signatureSelected = id; state.physicalDetailsOpen = false; state.settingsOpen = openSettings || state.settingsOpen; state.settingsEditor = null; renderPhysicalDetails(); renderSelection();
    if (!openSettings) state.ui.viewport.focus();
  }
  function renderSignatureSettings(panel) {
    const signature = selectedSignature(); if (!signature) return;
    state.ui.tools.settings.setAttribute("aria-controls", "takeoff-markup-settings");
    const key = signatureSelectionKey(), existing = state.settingsEditor;
    if (existing?.kind === "signature" && existing.key === key && (state.settingsDirty || existing.applying || existing.revision === state.session.revision)) { existing.visibility.refresh(); return; }
    if (existing) clearTimeout(existing.timer);
    const editor = { kind: "signature", key, sessionId: state.session.session_id, revision: state.session.revision, id: signature.id, touched: new Map(), appearance: [] }; state.settingsEditor = editor;
    const heading = node("div", "takeoff-viewports-heading"); heading.append(uiButton("Close settings", toggleSettings), uiNode("h3", "", "Signature Settings"));
    const controls = node("div", "takeoff-settings-fields"); panel.replaceChildren(heading, controls);
    for (const definition of [["stroke_color", "Ink Colour", "color"], ["stroke_width", "Line Width", "number"], ["opacity", "Opacity", "number"]]) {
      const field = appearanceField(definition, signature.appearance[definition[0]]); editor.appearance.push(field); bindSetting(editor, field, `appearance:${definition[0]}`);
    }
    appendAppearanceFields(controls, editor.appearance);
    const actions = node("div", "actions takeoff-appearance-actions"); editor.visibility = currentVisibilityControl("signature", signature.id); actions.append(editor.visibility, uiButton("Redraw signature", redrawSignature), uiButton("Delete signature", deleteSignature)); controls.append(actions);
  }
  async function applySignatureSettings(editor) {
    if (state.settingsEditor !== editor) return;
    clearTimeout(editor.timer); editor.timer = null; if (editor.applying) return editor.applying;
    const pending = Promise.resolve().then(async () => {
      while (state.settingsEditor === editor && editor.touched.size) {
        await state.queue;
        if (editor.sessionId !== state.session?.session_id || editor.key !== signatureSelectionKey()) throw new Error("The signature changed. Select it again.");
        if (state.modal || state.gesture || state.points.length) throw new Error("Finish the drawing operation before editing the signature.");
        const touched = new Map(editor.touched), appearance = {};
        for (const field of editor.appearance) if (touched.has(`appearance:${field.control.name}`)) appearance[field.control.name] = field.read();
        const reply = await command("update_signature", { signature_id: editor.id, changes: { appearance } }, () => state.settingsEditor === editor && editor.key === signatureSelectionKey());
        if (!reply) return;
        for (const [name, revision] of touched) if (editor.touched.get(name) === revision) editor.touched.delete(name);
        editor.revision = reply.revision; state.settingsDirty = editor.touched.size > 0;
      }
    }); editor.applying = pending;
    try { await pending; } finally { editor.applying = null; window.CeasefireProject?.changed?.(); }
  }
  async function redrawSignature() {
    await flushSettings(); requireFinishedEdits(); const signature = selectedSignature(); if (!signature) return;
    const key = signatureSelectionKey(), revision = state.session.revision, quad = signature.quad_pdf;
    const ratio = Math.hypot(...quad[1].map((n, axis) => n - quad[0][axis])) / Math.hypot(...quad[3].map((n, axis) => n - quad[0][axis]));
    let chosen; setModal(true); try { chosen = await S.choose({ version: 1, ratio: Math.max(.1, Math.min(20, ratio)), strokes: signature.strokes }); } finally { setModal(false); }
    if (!chosen) return;
    if (revision !== state.session?.revision || key !== signatureSelectionKey()) throw new Error("The signature changed while the pad was open. Select it again.");
    // Fit the replacement ink inside the retained source rectangle, adding
    // whitespace rather than stretching a differently proportioned signature.
    const sx = Math.min(1, chosen.ratio / ratio), sy = Math.min(1, ratio / chosen.ratio);
    const strokes = chosen.strokes.map(stroke => stroke.map(([x, y]) => [x * sx + (1 - sx) / 2, y * sy + (1 - sy) / 2]));
    await command("update_signature", { signature_id: signature.id, changes: { strokes } }, () => key === signatureSelectionKey());
  }
  async function deleteSignature() {
    await flushSettings(); requireFinishedEdits(); const signature = selectedSignature(); if (!signature) return;
    await command("delete_signature", { signature_id: signature.id }); state.signatureSelected = null; state.graphicSelected = null; state.settingsEditor = null; renderSelection(); message("Signature deleted. Undo last edit restores it.");
  }
  function renderSignatures(overlay) {
    if (!S) return;
    const scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]) / (pageMetadata()?.user_unit || 1);
    for (const signature of signatures().filter(value => signatureInWorkspace(value) && value.document_id === state.document && value.page === state.page && !state.signatureHidden?.has(value.id))) {
      const gesture = state.gesture?.kind === "signature" && state.gesture.id === signature.id ? state.gesture : null, quad = gesture?.quad || signature.quad_pdf;
      const corners = quad.map(value => G.transform(value, state.viewport.transform)), selected = state.signatureSelected === signature.id;
      const group = svg("g", { class: `takeoff-signature${selected ? " selected" : ""}`, "data-signature-id": signature.id, role: "button", tabindex: 0, "aria-label": "Signature", "aria-pressed": String(selected) });
      const ink = { fill: "none", stroke: signature.appearance.stroke_color, "stroke-width": signature.appearance.stroke_width * scale, opacity: signature.appearance.opacity, "stroke-linecap": "round", "stroke-linejoin": "round", "pointer-events": "none" };
      for (const stroke of S.project(signature.strokes, quad)) {
        const points = stroke.map(value => G.transform(value, state.viewport.transform));
        group.append(points.length === 1 ? svg("circle", { cx: points[0][0], cy: points[0][1], r: signature.appearance.stroke_width * scale / 2, fill: signature.appearance.stroke_color, opacity: signature.appearance.opacity, "pointer-events": "none" }) : svg("polyline", { ...ink, points: points.map(value => value.join(",")).join(" ") }));
      }
      group.append(svg("polygon", { points: corners.map(value => value.join(",")).join(" "), fill: "transparent", stroke: selected ? "#1264c4" : "none", "stroke-width": 1.5, "data-signature-part": "move" }));
      group.addEventListener("click", event => { event.stopPropagation(); if (state.tool === "select" && Date.now() >= (state.suppressSelectionClickUntil || 0)) void safely(() => selectSignature(signature.id, drawingClickOpensSettings(event, `signature:${signature.id}`))); });
      group.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); event.stopPropagation(); void safely(() => selectSignature(signature.id)); } });
      group.addEventListener("pointerdown", event => void safely(() => beginSignatureDrag(event, signature)));
      if (selected && state.tool === "select") group.append(svg("rect", { x: corners[2][0] - 5, y: corners[2][1] - 5, width: 10, height: 10, fill: "white", stroke: "#1264c4", "data-signature-part": "resize", class: "takeoff-signature-resize", "aria-label": "Resize signature" }));
      overlay.append(group);
    }
  }
  function beginSignatureDrag(event, signature) {
    if (state.tool !== "select" || event.button !== 0 || state.busy || state.modal || state.gesture) return;
    event.stopPropagation(); if (state.signatureSelected !== signature.id) return;
    requireFinishedEdits();
    const element = state.ui.viewport, initial = drawingPoint(event), key = signatureSelectionKey(), revision = state.session.revision, transform = JSON.stringify(state.viewport.transform), original = clone(signature.quad_pdf), resize = event.target.dataset.signaturePart === "resize";
    const gesture = { kind: "signature", id: signature.id, initial, current: initial, quad: original, moved: false }; state.gesture = gesture;
    const current = () => state.gesture === gesture && key === signatureSelectionKey() && revision === state.session?.revision && transform === JSON.stringify(state.viewport?.transform);
    const view = pageMetadata().view;
    const move = next => {
      if (next.pointerId !== event.pointerId || !current()) return;
      if (!gesture.moved && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 4) return;
      gesture.moved = true; gesture.current = drawingPoint(next); let quad;
      if (resize) {
        const u = original[1].map((v, axis) => v - original[0][axis]), v = original[3].map((n, axis) => n - original[0][axis]), d = gesture.current.map((n, axis) => n - original[0][axis]);
        const ul = Math.hypot(...u), vl = Math.hypot(...v), a = Math.max(10 / ul, d.reduce((n, x, axis) => n + x * u[axis], 0) / (ul * ul)), b = Math.max(10 / vl, d.reduce((n, x, axis) => n + x * v[axis], 0) / (vl * vl));
        quad = [[0, 0], [a, 0], [a, b], [0, b]].map(([x, y]) => original[0].map((n, axis) => n + x * u[axis] + y * v[axis]));
      } else {
        const dx = Math.max(view[0] - Math.min(...original.map(p => p[0])), Math.min(view[2] - Math.max(...original.map(p => p[0])), gesture.current[0] - initial[0]));
        const dy = Math.max(view[1] - Math.min(...original.map(p => p[1])), Math.min(view[3] - Math.max(...original.map(p => p[1])), gesture.current[1] - initial[1])); quad = original.map(([x, y]) => [x + dx, y + dy]);
      }
      if (quad.every(([x, y]) => x >= view[0] && y >= view[1] && x <= view[2] && y <= view[3])) gesture.quad = quad;
      next.preventDefault(); renderOverlay(); window.CeasefireProject?.changed?.();
    };
    const finish = next => {
      if (next.pointerId !== event.pointerId) return;
      const valid = current(); gesture.cleanup(); state.gesture = null;
      state.suppressSelectionClickUntil = Date.now() + 500;
      if (!gesture.moved && valid) { void safely(() => selectSignature(signature.id, drawingClickOpensSettings(next, `signature:${signature.id}`))); renderOverlay(); return; }
      if (gesture.moved) { state.suppressSelectionClickUntil = Date.now() + 500; if (valid && JSON.stringify(original) !== JSON.stringify(gesture.quad)) void safely(() => command("update_signature", { signature_id: signature.id, changes: { quad_pdf: gesture.quad } }, () => key === signatureSelectionKey() && revision === state.session?.revision)); }
      renderOverlay(); window.CeasefireProject?.changed?.();
    };
    const cancel = () => { gesture.cleanup(); if (state.gesture === gesture) state.gesture = null; renderOverlay(); };
    gesture.cleanup = () => { element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", finish); element.removeEventListener("pointercancel", cancel); element.removeEventListener("lostpointercapture", cancel); if (element.hasPointerCapture?.(event.pointerId)) element.releasePointerCapture(event.pointerId); };
    element.addEventListener("pointermove", move); element.addEventListener("pointerup", finish); element.addEventListener("pointercancel", cancel); element.addEventListener("lostpointercapture", cancel); element.setPointerCapture?.(event.pointerId); event.preventDefault();
  }
  function renderFreeCallouts(overlay) {
    if (state.mode === "physical" || !A) return;
    const scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]);
    for (const annotation of annotations().filter(value => inWorkspace(value.mode) && value.document_id === state.document && value.page === state.page && !state.annotationHidden?.has(value.id))) {
      const gesture = state.gesture?.kind === "annotation" && state.gesture.id === annotation.id ? state.gesture : null;
      const point = G.transform(gesture?.point || annotation.point, state.viewport.transform), rawLabel = G.transform(gesture?.label || annotation.label_position, state.viewport.transform), appearance = annotation.appearance;
      const width = gesture?.width || annotation.width, height = gesture?.height || annotation.height;
      const label = [Math.max(0, Math.min(state.viewport.width - width * scale, rawLabel[0])), Math.max(0, Math.min(state.viewport.height - height * scale, rawLabel[1]))];
      const selected = state.annotationSelected === annotation.id, group = svg("g", { class: `takeoff-free-callout${selected ? " selected" : ""}`, "data-annotation-id": annotation.id, role: "button", tabindex: 0, "aria-label": `Call-out · ${A.text(annotation.content) || "Empty Item Details"}`, "aria-pressed": String(selected) });
      group.append(svg("line", { x1: point[0], y1: point[1], x2: Math.max(label[0], Math.min(point[0], label[0] + width * scale)), y2: Math.max(label[1], Math.min(point[1], label[1] + height * scale)), stroke: appearance.stroke_enabled === false ? "none" : appearance.stroke_color, "data-line-enabled": appearance.stroke_enabled !== false, "stroke-width": appearance.stroke_width * scale / (pageMetadata()?.user_unit || 1), "pointer-events": "none" }));
      group.append(svg("rect", { x: label[0], y: label[1], width: width * scale, height: height * scale, rx: Math.min(3 * scale, height * scale / 8), fill: appearance.fill_enabled ? appearance.fill_color : "transparent", "fill-opacity": appearance.opacity, stroke: appearance.stroke_enabled === false ? "none" : appearance.stroke_color, "data-line-enabled": appearance.stroke_enabled !== false, "stroke-width": appearance.stroke_width * scale / (pageMetadata()?.user_unit || 1), "data-annotation-part": "label", "pointer-events": "all" }));
      try {
        const layout = A.layout(annotation.content, width, height), text = svg("text", { "font-family": "CeasefireDrawing", "font-size": layout.size * scale, fill: appearance.font_color, "pointer-events": "none" });
        layout.lines.forEach((line, index) => { for (const run of line) { const span = svg("tspan", { x: label[0] + (layout.padding + run.x) * scale, y: label[1] + (layout.padding + layout.size + index * layout.size * 1.3) * scale, "font-weight": run.bold ? "700" : "400", "font-style": run.italic ? "italic" : "normal", "text-decoration": run.underline ? "underline" : "none" }); span.textContent = run.text; text.append(span); } }); group.append(text);
      } catch (error) { const warning = svg("text", { x: label[0] + 6, y: label[1] + 20, fill: appearance.font_color }); window.CeasefireI18n.text(warning, "Item Details cannot fit: resize or shorten"); group.append(warning); }
      // Keep the original source anchor visible and draggable when rotation or
      // page-edge clamping places its upright label over the anchor, as in PDF.
      if (selected) group.append(svg("circle", { cx: point[0], cy: point[1], r: Math.max(3 * scale, 5) + 4, fill: "none", stroke: "white", "stroke-width": 5, "pointer-events": "none" }), svg("circle", { cx: point[0], cy: point[1], r: Math.max(3 * scale, 5) + 4, fill: "none", stroke: "#1264c4", "stroke-width": 2, "stroke-dasharray": "3 2", "pointer-events": "none", class: "takeoff-annotation-selection" }));
      group.append(svg("circle", { cx: point[0], cy: point[1], r: Math.max(3 * scale, 5), fill: appearance.stroke_color, "data-annotation-part": "point" }));
      const choose = event => {
        if (state.tool !== "select") return;
        if (Date.now() < (state.suppressSelectionClickUntil || 0)) {
          const completed = state.annotationCompletedClick;
          if (!completed || completed.context !== pageDisplayKey() || completed.until !== state.suppressSelectionClickUntil || completed.id === annotation.id) return;
          // A completed gesture suppresses its bounced click, not a real click
          // on another note. Keep quick identity changes responsive.
          state.suppressSelectionClickUntil = 0; state.annotationCompletedClick = null;
        }
        event.stopPropagation(); const open = drawingClickOpensSettings(event, `annotation:${annotation.id}`); if (open) state.suppressSelectionClickUntil = Date.now() + 500; void safely(() => selectFreeCallout(annotation.id, open));
      };
      group.addEventListener("click", choose);
      group.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); event.stopPropagation(); state.lastDrawingClick = null; void safely(() => selectFreeCallout(annotation.id, event.key === "Enter")); } else if ((event.key === "ContextMenu" || event.shiftKey && event.key === "F10") && state.tool === "select" && !state.busy && !state.modal) { event.preventDefault(); event.stopPropagation(); const sourcePoint = G.inverse([label[0] + width * scale / 2, label[1] + height * scale / 2], state.viewport.transform); void safely(() => openAnnotationMenu(annotation.id, sourcePoint)); } });
      group.addEventListener("contextmenu", event => { if (state.tool !== "select" || state.busy || state.modal) return; event.preventDefault(); event.stopPropagation(); const sourcePoint = drawingPoint(event); void safely(() => openAnnotationMenu(annotation.id, sourcePoint)); });
      group.addEventListener("pointerdown", event => void safely(() => beginAnnotationDrag(event, annotation)));
      if (selected && state.tool === "select") for (const [corner, x, y] of [["nw", label[0], label[1]], ["ne", label[0] + width * scale, label[1]], ["sw", label[0], label[1] + height * scale], ["se", label[0] + width * scale, label[1] + height * scale]]) group.append(svg("rect", { x: x - 5, y: y - 5, width: 10, height: 10, fill: "white", stroke: "#1264c4", "data-annotation-part": "resize", "data-corner": corner, class: "takeoff-annotation-resize", "aria-label": `Resize Call-out ${corner}` }));
      overlay.append(group);
    }
    renderAnnotationMenu(overlay);
  }
  async function beginAnnotationDrag(event, annotation) {
    if (state.tool !== "select" || event.button !== 0 || state.busy || state.modal || state.gesture) return;
    event.stopPropagation();
    if (state.annotationSelected !== annotation.id) return;
    state.annotationCompletedClick = null;
    // Capture synchronously: waiting for an editor request here could miss the
    // pointer-up event and leave a stale drawing gesture behind.
    if (state.settingsDirty || state.settingsEditor?.applying) throw new Error("Finish updating Item Details before moving the Call-out.");
    requireFinishedEdits();
    const element = state.ui.viewport, initial = drawingPoint(event), context = pageDisplayKey(), revision = state.session.revision;
    const geometryStamp = value => JSON.stringify(value && [value.id, value.mode, value.document_id, value.source_sha256, value.page, value.point, value.label_position, value.width, value.height]);
    const original = geometryStamp(annotation), transform = JSON.stringify(state.viewport.transform);
    const part = event.target.dataset.annotationPart, corner = event.target.dataset.corner;
    const scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]), rawLabel = G.transform(annotation.label_position, state.viewport.transform);
    const box = { x: Math.max(0, Math.min(state.viewport.width - annotation.width * scale, rawLabel[0])), y: Math.max(0, Math.min(state.viewport.height - annotation.height * scale, rawLabel[1])), width: annotation.width * scale, height: annotation.height * scale };
    const gesture = { kind: "annotation", id: annotation.id, initial, current: initial, point: [...annotation.point], label: [...annotation.label_position], width: annotation.width, height: annotation.height, moved: false }; state.gesture = gesture;
    const unchanged = () => context === pageDisplayKey() && revision === state.session?.revision && state.annotationSelected === annotation.id && original === geometryStamp(selectedAnnotation()) && transform === JSON.stringify(state.viewport?.transform);
    const valid = () => state.gesture === gesture && unchanged();
    const move = next => {
      if (next.pointerId !== event.pointerId || !valid()) return;
      const current = drawingPoint(next), delta = current.map((value, index) => value - initial[index]); gesture.current = current;
      gesture.moved ||= Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) > 3; if (!gesture.moved) return;
      if (part === "resize") {
        const start = G.transform(initial, state.viewport.transform), end = G.transform(current, state.viewport.transform), dx = end[0] - start[0], dy = end[1] - start[1], minimum = 10 * scale;
        let left = box.x, top = box.y, right = box.x + box.width, bottom = box.y + box.height;
        if (corner.includes("w")) left = Math.max(0, Math.min(right - minimum, left + dx)); else right = Math.min(state.viewport.width, Math.max(left + minimum, right + dx));
        if (corner.includes("n")) top = Math.max(0, Math.min(bottom - minimum, top + dy)); else bottom = Math.min(state.viewport.height, Math.max(top + minimum, bottom + dy));
        gesture.width = (right - left) / scale; gesture.height = (bottom - top) / scale;
        // Keep the exact PDF anchor when resizing leaves the top-left corner in place.
        gesture.label = left === rawLabel[0] && top === rawLabel[1]
          ? annotation.label_position : G.inverse([left, top], state.viewport.transform);
      } else { gesture.label = annotation.label_position.map((value, index) => value + delta[index]); if (part === "point") gesture.point = annotation.point.map((value, index) => value + delta[index]); }
      state.lastDrawingClick = null; next.preventDefault(); renderOverlay(); window.CeasefireProject?.changed?.();
    };
    const cleanup = () => { element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", end); element.removeEventListener("pointercancel", cancel); try { element.releasePointerCapture(event.pointerId); } catch { /* Capture was already released. */ } };
    const cancel = () => { cleanup(); if (state.gesture === gesture) state.gesture = null; renderOverlay(); window.CeasefireProject?.changed?.(); };
    const end = next => {
      if (next.pointerId !== event.pointerId) return;
      const current = valid(); cleanup(); if (state.gesture === gesture) state.gesture = null;
      // Selection rendering replaces the captured SVG hit before the browser
      // dispatches click. Complete stationary intent here and ignore that
      // bounced click, as for measurement and physical drawing gestures.
      next.preventDefault(); state.suppressSelectionClickUntil = Date.now() + 500;
      if (!current) { renderOverlay(); return; }
      if (!gesture.moved) { state.annotationCompletedClick = { id: annotation.id, context, until: state.suppressSelectionClickUntil }; const open = drawingClickOpensSettings(next, `annotation:${annotation.id}`); void safely(() => selectFreeCallout(annotation.id, open)); return; }
      void safely(async () => { await command("update_annotation", { annotation_id: annotation.id, changes: { point: gesture.point, label_position: gesture.label, width: gesture.width, height: gesture.height } }, unchanged); renderSelection(); });
    };
    event.preventDefault(); element.addEventListener("pointermove", move); element.addEventListener("pointerup", end); element.addEventListener("pointercancel", cancel); element.setPointerCapture(event.pointerId); gesture.cleanup = cleanup;
  }
  async function placePhysicalMarker(point) {
    requireFinishedEdits(); ensurePhysicalUI();
    const source = currentDocument(), sessionId = state.session?.session_id, revision = state.session?.revision, scope = state.physicalScope, controller = state.physicalUI;
    if (!source || !state.viewport) throw new Error("Open the original PDF before placing a barrier marker.");
    const marker = { document_id: source.id, document_sha256: source.sha256, page: state.page, point: [...point], appearance: { marker_size: 10 } };
    if (A) marker.callout = { appearance: A.defaults() };
    const current = () => { if (sessionId !== state.session?.session_id || revision !== state.session?.revision || scope !== state.physicalScope || controller !== state.physicalUI || state.mode !== "physical" || state.document !== marker.document_id || state.page !== marker.page || documentById(marker.document_id)?.sha256 !== marker.document_sha256) throw new Error("The drawing or physical draft changed. Place the marker again."); };
    state.physicalPlacing = true; working(state.busy);
    try {
      const selected = controller.selectedBarrier(), selectedDefect = physicalGraph()?.defects?.find(entity => state.physicalSelected.has(entity.id) && !entity.deleted);
      const placement = state.physicalPlacementTarget;
      if (placement?.kind === "defect") {
        if (scope !== "defect_reports" || placement.controller !== controller || placement.sessionId !== sessionId || placement.documentId !== marker.document_id || placement.page !== marker.page) throw new Error("The defect placement belongs to a previous drawing. Select Call-out again.");
        const evidence = defectLocationEvidence(marker); placement.pendingPoint = [...point]; renderOverlay(); current();
        const id = await controller.create("defect", undefined, undefined, evidence, current, marker);
        if (id && controller === state.physicalUI && scope === state.physicalScope) { cancelTrace(); setPhysicalDetailsOpen(true); renderOverlay(); }
        return;
      }
      const explicitTarget = placement?.controller === controller && placement.sessionId === sessionId && placement.documentId === state.document && placement.page === state.page && selected?.id === placement.id && !selected.marker;
      let reuse = explicitTarget;
      if (!explicitTarget && selected && !selected.marker) {
        const choice = await ask("Place barrier marker", [["barrier", "Barrier", [["existing", `Use selected ${selected.display_id}`], ["new", "Create a new substrate"]], "existing", true]], "One marker locates one barrier and its services. Reusing a barrier does not create additional services or quantities.", "Continue");
        if (!choice) return; current(); reuse = choice.barrier === "existing";
      }
      current();
      const id = reuse ? await controller.setMarker(selected.id, marker) && selected.id : await controller.create("barrier", selected?.defect_id || selectedDefect?.id, marker, undefined, current);
      if (id && controller === state.physicalUI && scope === state.physicalScope) { cancelTrace(); await controller.selectDrawing(id, false, false); setPhysicalDetailsOpen(true); renderOverlay(); }
    } finally {
      if (state.physicalPlacementTarget?.kind === "defect") { delete state.physicalPlacementTarget.pendingPoint; renderOverlay(); }
      state.physicalPlacing = false; working(state.busy); window.CeasefireProject?.changed?.();
    }
  }
  function defectLocationEvidence(marker) {
    const view = pageMetadata()?.view, point = marker.point;
    if (!view || view.length !== 4 || !view.every(Number.isFinite) || view[2] <= view[0] || view[3] <= view[1] || point.length !== 2 || !point.every(Number.isFinite) || point.some((value, axis) => value < view[axis] || value > view[axis + 2])) throw new Error("Place the defect inside its original PDF page.");
    // This small source-location annotation is never a measured physical area.
    // Its size follows the marker on screen and remains inside the page crop.
    const radius = 5 / Math.hypot(state.viewport.transform[0], state.viewport.transform[1]);
    const [left, bottom, right, top] = [Math.max(view[0], point[0] - radius), Math.max(view[1], point[1] - radius), Math.min(view[2], point[0] + radius), Math.min(view[3], point[1] + radius)];
    if (!(radius > 0) || !Number.isFinite(radius) || right <= left || top <= bottom) throw new Error("The drawing transform cannot locate this defect.");
    return { document_id: marker.document_id, document_sha256: marker.document_sha256, page: marker.page, region: [[left, bottom], [right, bottom], [right, top], [left, top]], note: `Defect source-location annotation at PDF point ${JSON.stringify(point)}. Annotation size does not represent physical size or quantity.` };
  }
  function physicalDrawingLocator(entity, documentId = state.document) {
    if (entity.marker) return entity.marker;
    if (Object.hasOwn(entity, "annotation")) return entity.annotation;
    if (physicalGraph()?.version !== 2 || !physicalGraph().defects.some(value => value.id === entity.id)) return null;
    // Older defects retain their source region unchanged. Its centre provides
    // a display anchor until an explicit annotation/layout edit is saved.
    const source = (entity.evidence || []).find(reference => reference.document_id === documentId && reference.document_sha256 === documentById(documentId)?.sha256 && reference.region?.length >= 3);
    if (!source) return null;
    const point = [0, 1].map(axis => source.region.reduce((total, vertex) => total + vertex[axis], 0) / source.region.length);
    return { document_id: source.document_id, document_sha256: source.document_sha256, page: source.page, point };
  }
  function physicalDrawingOwner(id) {
    const graph = physicalGraph(), entries = new Map([...(graph?.defects || []), ...(graph?.barriers || []), ...(graph?.openings || []), ...(graph?.services || [])].map(entity => [entity.id, entity]));
    const annotationOwners = new Set((graph?.defects || []).map(entity => entity.id));
    let entity = entries.get(id);
    for (let depth = 0; entity && !entity.deleted && depth < 4; depth++) {
      if (physicalDrawingLocator(entity) && !inheritedLibraryBarrierMarker(entity, annotationOwners)) return entity.id;
      entity = entries.get(entity.opening_id || entity.barrier_id || entity.defect_id);
    }
    return null;
  }
  function physicalDrawingKind(entity) { return physicalGraph()?.defects?.some(value => value.id === entity.id) ? "defect" : physicalGraph()?.services?.some(value => value.id === entity.id) ? "service" : "barrier"; }
  function physicalDrawingEntity(id) { return [...(physicalGraph()?.barriers || []), ...(physicalGraph()?.defects || []), ...(physicalGraph()?.services || []).filter(value => value.annotation)].find(value => value.id === id && !value.deleted); }
  function physicalMarkerReference(entity) {
    return { id: entity.id, kind: physicalDrawingKind(entity), sessionId: state.session?.session_id, scope: state.physicalScope, documentId: state.document, page: state.page, revision: entity.revision, marker: JSON.stringify(physicalDrawingLocator(entity)) };
  }
  function physicalMarkerTarget(reference) {
    const collection = reference.kind === "defect" ? "defects" : reference.kind === "service" ? "services" : "barriers", entity = physicalGraph()?.[collection]?.find(value => value.id === reference.id && !value.deleted), locator = entity && physicalDrawingLocator(entity);
    if (!locator || state.mode !== "physical" || reference.sessionId !== state.session?.session_id || reference.scope !== state.physicalScope || reference.documentId !== state.document || reference.page !== state.page || reference.revision !== entity.revision || reference.marker !== JSON.stringify(locator)) throw new Error("The source annotation or drawing changed. Select the current marker again.");
    return entity;
  }
  async function choosePhysicalDrawing(entity, event, callout = false) {
    const controller = state.physicalUI, reference = physicalMarkerReference(entity);
    await state.physicalUI?.completePendingEdits?.();
    if (state.physicalUI !== controller) throw new Error("The physical draft changed. Select its current marker again.");
    entity = physicalMarkerTarget({ ...reference, revision: physicalDrawingEntity(entity.id)?.revision });
    const multiple = event.ctrlKey || event.metaKey || event.shiftKey;
    const key = `physical:${entity.id}:${callout ? "callout" : "marker"}`;
    const isCount = !callout && physicalDrawingKind(entity) === "barrier";
    const intent = isCount ? countMarkerSettingsIntent(event, key, visiblePhysicalCountPaneKey())
      : !(callout && event.type === "keydown") && drawingClickOpensSettings(event, key);
    const openDetails = intent === true;
    state.physicalAppearancePart = callout ? "callout" : "marker";
    await controller.selectDrawing(entity.id, multiple, false, openDetails);
    if (isCount && intent === false) setPhysicalDetailsOpen(false);
    else if (openDetails || !callout && !state.physicalSelected.size) setPhysicalDetailsOpen(state.physicalSelected.size > 0, isCount ? key : null);
    renderOverlay();
  }
  function renderPhysicalAppearance(container, entity) {
    const locator = physicalDrawingLocator(entity); if (!locator) return;
    const sessionId = state.session?.session_id, controller = state.physicalUI, context = pageDisplayKey(), scope = state.physicalScope;
    const part = state.physicalAppearancePart || "marker", callout = part === "callout";
    const defaults = callout ? calloutDefaults() : appearanceOf({ appearance: locator.appearance });
    const appearance = { ...defaults, ...(callout ? locator.callout?.appearance : locator.appearance) }, fields = node("div", "takeoff-settings-fields"); window.CeasefireI18n.attr(fields, "aria-label", callout ? "Callout Settings" : "Marker Settings"); fields.append(uiNode("h3", "", callout ? "Callout Settings" : "Marker Settings")); container.append(fields);
    const definitions = [["fill_color", "Fill Colour", "color"], ["fill_enabled", "Fill Enabled", "checkbox"], ["stroke_enabled", "Line Enabled", "checkbox"], ["stroke_color", "Line Colour", "color"], ["stroke_width", "Line Width", "number"], ...(callout ? [["font_color", "Font Colour", "color"], ["opacity", "Opacity", "number"]] : [["marker_size", "Marker Size", "number"], ["opacity", "Opacity", "number"]])];
    const styleFields = [];
    for (const def of definitions) {
      const field = appearanceField(def, appearance[def[0]]); styleFields.push(field);
      field.control.addEventListener("change", () => void safely(async () => {
        const value = field.read(); await controller.completePendingEdits(); requireFinishedEdits();
        if (sessionId !== state.session?.session_id || controller !== state.physicalUI || scope !== state.physicalScope || context !== pageDisplayKey() || !state.physicalSelected.has(entity.id)) throw new Error("Select the current source annotation again.");
        const current = physicalDrawingEntity(entity.id), marker = clone(physicalDrawingLocator(current)); if (!marker) throw new Error("Select the current source annotation again.");
        if (callout) {
          if (!marker.callout?.offset) { const pdfScale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]), point = G.transform(marker.point, state.viewport.transform), box = physicalCalloutBox(current, point, Math.max(pdfScale/(pageMetadata()?.user_unit || 1), 1.2), pdfScale); marker.callout = { ...marker.callout, offset: G.inverse([box.x, box.y], state.viewport.transform).map((number, axis) => number-marker.point[axis]), width: box.width/pdfScale, height: box.height/pdfScale }; }
          marker.callout.appearance = { ...defaults, ...marker.callout.appearance, [def[0]]: value };
        } else marker.appearance = { ...defaults, ...marker.appearance, [def[0]]: value };
        await (physicalDrawingKind(entity) !== "barrier" ? controller.setAnnotation(entity.id, marker) : controller.setMarker(entity.id, marker));
      }));
    }
    appendAppearanceFields(fields, styleFields);
    if (callout && A) { const actions = node("div", "actions takeoff-appearance-actions"); actions.append(uiButton("Set as default", () => { A.setDefaults(Object.fromEntries(styleFields.map(field => [field.control.name, field.read()]))); message("Default appearance saved for new Call-outs in every drawing workspace."); })); fields.append(actions); }
  }
  async function copyPhysicalCallout() {
    await state.physicalUI.completePendingEdits(); requireFinishedEdits();
    if (state.physicalSelected.size !== 1) throw new Error("Select one callout to copy.");
    const id = [...state.physicalSelected][0], entity = physicalDrawingEntity(id), locator = physicalDrawingLocator(entity);
    if (!locator) throw new Error("Select a callout with a source marker.");
    const scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]), point = G.transform(locator.point, state.viewport.transform), box = physicalCalloutBox(entity, point, Math.max(scale/(pageMetadata()?.user_unit || 1), 1.2), scale);
    const copied = state.physicalUI.copyDrawing(id), root = copied.records[0].entity;
    if (!root.marker && !root.annotation) root.annotation = clone(locator);
    if (!root.marker?.callout?.offset && !root.annotation?.callout?.offset) (root.marker || root.annotation).callout = { ...(root.marker || root.annotation).callout, offset: G.inverse([box.x, box.y], state.viewport.transform).map((value, axis) => value-locator.point[axis]), width: box.width/scale, height: box.height/scale };
    state.pdfMarkupClipboard = null; state.annotationClipboard = null; state.lengthClipboard = null;
    state.physicalClipboard = { sessionId: state.session.session_id, copied, offset: G.inverse([box.x, box.y], state.viewport.transform).map((value, axis) => value-locator.point[axis]) };
    message("Callout and linked records copied. Move the pointer onto the drawing and press Ctrl+V.");
  }
  async function pastePhysicalCallout() {
    const clipboard = state.physicalClipboard, pointer = state.pastePointer;
    if (!clipboard || clipboard.sessionId !== state.session?.session_id || pointer?.key !== pageDisplayKey()) throw new Error("Copy a callout here and move the pointer onto the drawing first.");
    const point = drawingPoint({ clientX: pointer.client[0], clientY: pointer.client[1] }).map((value, axis) => value-clipboard.offset[axis]);
    await state.physicalUI.pasteDrawing(clipboard.copied, { document_id: state.document, document_sha256: currentDocument().sha256, page: state.page, point });
  }
  async function choosePhysicalEvidence(entity, reference, event) {
    const controller = state.physicalUI, source = JSON.stringify(reference);
    const context = JSON.stringify([state.session?.session_id, state.physicalScope, state.document, state.page]);
    await controller?.completePendingEdits?.();
    const current = ["barriers", "defects", "openings", "services"].flatMap(key => physicalGraph()?.[key] || []).find(value => value.id === entity.id && !value.deleted);
    if (!controller || state.physicalUI !== controller || state.tool !== "select" || state.mode !== "physical" ||
      context !== JSON.stringify([state.session?.session_id, state.physicalScope, state.document, state.page]) ||
      !current?.evidence?.some(value => JSON.stringify(value) === source)) throw new Error("The source evidence or drawing changed. Select its current region again.");
    const openDetails = drawingClickOpensSettings(event, `physical-evidence:${entity.id}`);
    await controller.selectDrawing(entity.id, event.ctrlKey || event.metaKey || event.shiftKey, false, openDetails);
    if (openDetails || !state.physicalSelected.size) setPhysicalDetailsOpen(state.physicalSelected.size > 0);
    renderOverlay();
  }
  function physicalCalloutLines(summary, width, fontSize = 9, fontFamily = "CeasefireDrawing") {
    const context = (state.calloutMeasure ||= document.createElement("canvas").getContext("2d")), lines = [];
    // Use the bundled font's 1000 units/em for PDF line breaks. Native font
    // hinting at screen sizes can round each advance to a different pixel.
    const advance = new Map();
    context.fontKerning = "none";
    function textWidth(value) {
      const weight = lines.length ? 400 : 700;
      context.font = `${weight} 1000px ${fontFamily}`;
      let units = 0;
      for (const glyph of value) {
        const key = weight + glyph;
        if (!advance.has(key)) advance.set(key, context.measureText(glyph).width);
        units += advance.get(key);
      }
      return units * fontSize / 1000;
    }
    for (const paragraph of String(summary).split(/\r?\n/).filter(Boolean)) {
      let line = "";
      for (const word of paragraph.split(/\s+/)) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && textWidth(candidate) > width) { lines.push(line); line = ""; }
        let part = "";
        for (const character of word) {
          if (part && textWidth(part + character) > width) { if (line) { lines.push(line); line = ""; } lines.push(part); part = ""; }
          part += character;
        }
        line += `${line ? " " : ""}${part}`;
      }
      if (line) lines.push(line);
    }
    return lines;
  }
  function physicalCalloutBox(entity, point, scale, markerScale) {
    const locator = physicalDrawingLocator(entity), stored = locator.callout;
    if (stored?.offset) {
      const anchor = G.transform(locator.point.map((value, axis) => value + stored.offset[axis]), state.viewport.transform);
      return { x: anchor[0], y: anchor[1], width: stored.width * markerScale, height: stored.height * markerScale };
    }
    const width = Math.min(238 * scale, state.viewport.width), padding = Math.min(6 * scale, width / 12), lines = physicalCalloutLines(state.physicalUI.summary(entity.id), width - 2 * padding, 9 * scale), height = Math.min((Math.min(lines.length, 30) * 12 + 12) * scale, state.viewport.height);
    const x = Math.max(0, Math.min(point[0] + 17 * scale, state.viewport.width - width)), below = point[1] + 18 * scale;
    return { x, y: below + height <= state.viewport.height ? below : Math.max(0, point[1] - 18 * scale - height), width, height };
  }
  async function beginPhysicalDrag(event, entity, kind, box, corner) {
    if (event.button !== 0 || state.tool !== "select") return;
    event.stopPropagation(); if (state.busy && !state.physicalUI?.isAutoApplying?.() || state.modal || state.gesture || !state.viewport) return;
    entity = physicalDrawingEntity(entity.id);
    if (!entity || !physicalDrawingLocator(entity)) return;
    let reference = physicalMarkerReference(entity), preparing = true, ready;
    const controller = state.physicalUI, initial = drawingPoint(event), element = state.ui.viewport, viewport = JSON.stringify([state.viewport.width, state.viewport.height, state.viewport.transform]);
    physicalMarkerTarget(reference);
    const gesture = { kind, id: entity.id, reference, initial, current: initial, delta: [0, 0], box: box && { ...box }, originalBox: box && { ...box }, corner, startClient: [event.clientX, event.clientY], pointerId: event.pointerId, moved: false };
    const current = () => {
      if (state.gesture !== gesture || state.tool !== "select" || state.physicalUI !== controller || !state.viewport || viewport !== JSON.stringify([state.viewport.width, state.viewport.height, state.viewport.transform])) return false;
      try {
        // Routine field saves may advance the barrier revision, but must never
        // replace this gesture's source identity or original marker geometry.
        const revision = preparing ? physicalDrawingEntity(entity.id)?.revision : reference.revision;
        physicalMarkerTarget({ ...reference, revision }); return true;
      } catch { return false; }
    };
    const move = next => {
      if (gesture.released || next.pointerId !== gesture.pointerId || !current()) return;
      if (!gesture.moved && Math.hypot(next.clientX - gesture.startClient[0], next.clientY - gesture.startClient[1]) < 4) return;
      state.lastDrawingClick = null;
      gesture.current = drawingPoint(next); gesture.delta = gesture.current.map((value, axis) => value - initial[axis]); gesture.moved = true;
      if (box) {
        const start = G.transform(initial, state.viewport.transform), end = G.transform(gesture.current, state.viewport.transform), dx = end[0] - start[0], dy = end[1] - start[1];
        if (kind === "physical-callout") gesture.box = { ...box, x: box.x + dx, y: box.y + dy };
        else {
          const left = corner.includes("w") ? Math.min(box.x + dx, box.x + box.width - 48) : box.x, right = corner.includes("e") ? Math.max(box.x + box.width + dx, box.x + 48) : box.x + box.width;
          const top = corner.includes("n") ? Math.min(box.y + dy, box.y + box.height - 28) : box.y, bottom = corner.includes("s") ? Math.max(box.y + box.height + dy, box.y + 28) : box.y + box.height;
          gesture.box = { x: left, y: top, width: right - left, height: bottom - top };
        }
      }
      next.preventDefault(); renderOverlay(); window.CeasefireProject?.changed?.();
    };
    const finish = next => {
      if (next.pointerId !== gesture.pointerId) return;
      const valid = current(); try { if (valid) move(next); } finally { gesture.released = true; gesture.cleanup(); }
      next.preventDefault(); state.suppressSelectionClickUntil = Date.now() + 500;
      if (!valid) { cancelSelectionGesture(); message("The barrier or drawing changed during the drag. Select it again.", true); return; }
      void safely(async () => {
        // Preserve an already released pointer's intent until the field save
        // finishes. The gesture preview never changes canonical marker data.
        if (!await ready.catch(() => false) || state.gesture !== gesture) return;
        if (!current()) throw new Error("The barrier or drawing changed during the drag. Select it again.");
        state.gesture = null;
        requireFinishedEdits(); const currentEntity = physicalMarkerTarget(reference), marker = clone(physicalDrawingLocator(currentEntity));
        if (!gesture.moved) { await choosePhysicalDrawing(currentEntity, next, kind !== "physical-marker"); return; }
        if (kind === "physical-marker") {
          marker.point = marker.point.map((value, axis) => value + gesture.delta[axis]); const view = pageMetadata()?.view;
          if (!view || marker.point[0] < view[0] || marker.point[1] < view[1] || marker.point[0] > view[2] || marker.point[1] > view[3]) throw new Error("Keep the source marker inside its original PDF page.");
        } else {
          const anchor = G.inverse([gesture.box.x, gesture.box.y], state.viewport.transform), pdfScale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]);
          marker.callout = { ...marker.callout, offset: anchor.map((value, axis) => value - marker.point[axis]), width: gesture.box.width / pdfScale, height: gesture.box.height / pdfScale };
        }
        await (reference.kind !== "barrier" ? controller.setAnnotation(entity.id, marker) : controller.setMarker(entity.id, marker));
        await controller.selectDrawing(entity.id, false, false, false);
      }).finally(() => { if (state.gesture === gesture) cancelSelectionGesture(); renderOverlay(); window.CeasefireProject?.changed?.(); });
    };
    const cancel = next => { if (next.pointerId === gesture.pointerId) cancelSelectionGesture(); };
    gesture.cleanup = () => { element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", finish); element.removeEventListener("pointercancel", cancel); element.removeEventListener("lostpointercapture", cancel); if (element.hasPointerCapture?.(gesture.pointerId)) element.releasePointerCapture(gesture.pointerId); };
    // Capture and subscribe before any await: a fast release must not disappear
    // while a blur-triggered or already running automatic save is in flight.
    state.gesture = gesture; element.addEventListener("pointermove", move); element.addEventListener("pointerup", finish); element.addEventListener("pointercancel", cancel); element.addEventListener("lostpointercapture", cancel); event.preventDefault();
    try { element.setPointerCapture(event.pointerId); } catch { cancelSelectionGesture(); return; }
    ready = (async () => {
      await controller.completePendingEdits();
      if (state.gesture !== gesture) return false;
      if (!current()) throw new Error("The barrier or drawing changed during the drag. Select it again.");
      // Check other unfinished work without mistaking this reserved gesture
      // for an unrelated drawing operation; this guard is synchronous.
      state.gesture = null; try { requireFinishedEdits(); } finally { state.gesture = gesture; }
      entity = physicalDrawingEntity(entity.id);
      reference = physicalMarkerReference(entity); gesture.reference = reference; preparing = false; return true;
    })();
    try { await ready; } catch (error) { if (state.gesture === gesture) cancelSelectionGesture(); throw error; }
  }
  function renderPhysicalMarker(overlay, entity, selectedIds) {
    const locator = physicalDrawingLocator(entity), defect = physicalDrawingKind(entity) !== "barrier";
    const selected = selectedIds.has(entity.id), gesture = state.gesture?.id === entity.id ? state.gesture : null, moved = gesture?.kind === "physical-marker" && gesture.moved;
    const sourcePoint = locator.point.map((value, axis) => value + (moved ? gesture.delta[axis] : 0)), point = G.transform(sourcePoint, state.viewport.transform);
    const pdfScale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]), markerScale = pdfScale / (pageMetadata()?.user_unit || 1), radius = Math.max(4, (locator.appearance?.marker_size || 25) * markerScale / 2), scale = Math.max(markerScale, 1.2);
    const markerAppearance = appearanceOf({ appearance: locator.appearance }), calloutAppearance = { ...calloutDefaults(), ...locator.callout?.appearance };
    const summary = state.physicalUI.summary(entity.id);
    let box = physicalCalloutBox(entity, point, scale, pdfScale);
    if (moved && locator.callout?.offset) { const old = G.transform(locator.point, state.viewport.transform); box.x += point[0] - old[0]; box.y += point[1] - old[1]; }
    if (gesture?.box && gesture.moved) box = gesture.box;
    const { x, y, width, height } = box, padding = Math.min(6 * scale, width / 12, height / 8);
    let fontSize = 9 * scale, lines = physicalCalloutLines(summary, width - 2 * padding, fontSize);
    for (let step = 0; step < 30 && lines.length * fontSize * 1.3 > height - 2 * padding; step++) { fontSize *= 0.9; lines = physicalCalloutLines(summary, width - 2 * padding, fontSize); }
    const lineHeight = fontSize * 1.3;
    const leader = svg("path", { d: `M${point[0]} ${point[1]}L${Math.max(x, Math.min(point[0], x + width))} ${Math.max(y, Math.min(point[1], y + height))}`, stroke: calloutAppearance.stroke_enabled === false ? "none" : calloutAppearance.stroke_color, "data-line-enabled": calloutAppearance.stroke_enabled !== false, "stroke-width": calloutAppearance.stroke_width * markerScale, fill: "none", "pointer-events": "none" });
    const callout = svg("g", { class: `takeoff-physical-callout${selected ? " selected" : ""}`, "data-physical-id": entity.id, role: "button", tabindex: 0, "aria-pressed": String(selected), "aria-label": `Callout ${entity.display_id} · ${summary}` });
    callout.append(svg("rect", { class: "takeoff-physical-callout-frame", "pointer-events": "all", x, y, width, height, rx: 3 * scale, fill: calloutAppearance.fill_enabled ? calloutAppearance.fill_color : "none", "fill-opacity": calloutAppearance.opacity, stroke: calloutAppearance.stroke_enabled === false ? "none" : calloutAppearance.stroke_color, "data-line-enabled": calloutAppearance.stroke_enabled !== false, "stroke-width": calloutAppearance.stroke_width * markerScale }));
    const text = svg("text", { fill: calloutAppearance.font_color, "font-family": "CeasefireDrawing", "font-kerning": "none", "font-size": fontSize });
    lines.forEach((line, index) => { const span = svg("tspan", { x: x + padding, y: y + padding + fontSize + index * lineHeight, "font-weight": index === 0 ? "700" : "400" }); span.textContent = line; text.append(span); }); callout.append(text);
    const shape = svg("circle", { cx: point[0], cy: point[1], r: radius, class: `takeoff-physical-marker${selected ? " selected" : ""}`, fill: markerAppearance.fill_enabled ? markerAppearance.fill_color : "none", stroke: markerAppearance.stroke_enabled === false ? "none" : markerAppearance.stroke_color, "data-line-enabled": markerAppearance.stroke_enabled !== false, opacity: markerAppearance.opacity, "stroke-width": markerAppearance.stroke_width * markerScale, "pointer-events": "none" });
    if (selected) {
      const halo = { cx: point[0], cy: point[1], r: radius + 5, "pointer-events": "none", "aria-hidden": "true", "data-selected-physical-id": entity.id };
      overlay.append(svg("circle", { ...halo, class: "takeoff-physical-selection-underlay" }), svg("circle", { ...halo, class: "takeoff-physical-selection" }));
    }
    const hit = svg("circle", { cx: point[0], cy: point[1], r: Math.max(radius, 9), class: "takeoff-physical-marker-hit", fill: "transparent", stroke: "none", "pointer-events": "all", role: "button", tabindex: 0, "aria-label": `${defect ? "Source annotation" : "Count marker"} ${entity.display_id} · ${summary}`, "aria-pressed": String(selected), "data-physical-id": entity.id });
    for (const target of [hit, callout]) {
      const choose = event => { if (state.tool !== "select") return; event.stopPropagation(); if (event.type === "click" && Date.now() < (state.suppressSelectionClickUntil || 0)) return; void safely(() => choosePhysicalDrawing(entity, event, target === callout)); };
      target.addEventListener("click", choose);
      target.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(event); } });
      target.addEventListener("contextmenu", event => { if (state.tool !== "select") return; event.preventDefault(); event.stopPropagation(); void safely(() => { requireFinishedEdits(); const reference = physicalMarkerReference(entity); physicalMarkerTarget(reference); state.markupMenu = { physical: true, reference, point }; renderOverlay(); }); });
    }
    hit.addEventListener("pointerdown", event => void safely(() => beginPhysicalDrag(event, entity, "physical-marker")));
    callout.addEventListener("pointerdown", event => void safely(() => beginPhysicalDrag(event, entity, "physical-callout", box)));
    overlay.append(leader, callout, shape, hit);
    if (selected && state.tool === "select") for (const [corner, cx, cy] of [["nw", x, y], ["ne", x + width, y], ["sw", x, y + height], ["se", x + width, y + height]]) {
      const handle = svg("rect", { x: cx - 5, y: cy - 5, width: 10, height: 10, class: "takeoff-physical-callout-handle", "data-corner": corner, role: "button", tabindex: 0, "aria-label": `Resize callout ${corner}` });
      handle.addEventListener("pointerdown", event => void safely(() => beginPhysicalDrag(event, entity, "physical-resize", box, corner))); overlay.append(handle);
    }
  }
  function renderPhysicalMarkerMenu(overlay) {
    if (!state.markupMenu?.physical || state.gesture) return;
    const { reference, point } = state.markupMenu;
    try { physicalMarkerTarget(reference); } catch { state.markupMenu = null; return; }
    const defect = reference.kind === "defect", service = reference.kind === "service", menu = node("div", "takeoff-control-menu takeoff-markup-menu"); menu.setAttribute("role", "menu"); window.CeasefireI18n.attr(menu, "aria-label", defect ? "Defect annotation actions" : service ? "Service annotation actions" : "Barrier marker actions");
    const remove = button(defect ? "Delete" : service ? "Remove service annotation" : "Remove count marker", async () => { requireFinishedEdits(); physicalMarkerTarget(reference); state.markupMenu = null; await (defect ? state.physicalUI.deleteDrawing(reference.id) : service ? state.physicalUI.setAnnotation(reference.id, null) : state.physicalUI.setMarker(reference.id, null)); renderOverlay(); }); remove.setAttribute("role", "menuitem"); menu.append(remove); appendPlanMenu(overlay, point, menu);
  }
  function samePhysicalLocator(left, right) {
    if (left === right) return true;
    if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) return false;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length && keys.every(key => Object.hasOwn(right, key) && samePhysicalLocator(left[key], right[key]));
  }
  function inheritedLibraryBarrierMarker(entity, renderedAnnotationIds) {
    const graph = physicalGraph();
    if (state.physicalScope !== "defect_reports" || graph?.version !== 2 || entity.deleted || !entity.marker || !renderedAnnotationIds.has(entity.defect_id)) return false;
    const parent = graph.defects.find(value => value.id === entity.defect_id && !value.deleted);
    if (!parent?.annotation || !samePhysicalLocator(entity.marker, parent.annotation)) return false;
    return (snapshot()?.library_assignments?.records || []).some(record => {
      const selection = record.barrier_selection;
      return record.scope === "defect_reports" && selection?.version === 1 && selection.choice === "new" && selection.defect_id === parent.id && selection.barrier_id === entity.id;
    });
  }
  function physicalEntityHidden(entity) {
    return state.physicalHidden.has(entity.id) || inheritedLibraryBarrierMarker(entity, state.physicalHidden);
  }
  function physicalPageAnnotations(includeHidden = false) {
    return [...(physicalGraph()?.defects || []), ...(physicalGraph()?.services || []).filter(entity => entity.annotation)].filter(entity => { const locator = physicalDrawingLocator(entity); return !entity.deleted && (includeHidden || !state.physicalHidden.has(entity.id)) && (state.physicalVisible.has(entity.id) || state.physicalSelected.has(entity.id)) && locator?.document_id === state.document && locator.page === state.page; });
  }
  function renderPhysicalOverlay(overlay) {
    if (!state.physicalUI) return;
    const seen = new Set(), regions = [];
    for (const [kind, collection] of [["Barrier", "barriers"], ["Defect", "defects"], ["Opening", "openings"], ["Service", "services"]]) for (const entity of physicalGraph()?.[collection] || []) {
      if (entity.deleted || state.physicalHidden.has(entity.id) || !state.physicalVisible.has(entity.id) && !state.physicalSelected.has(entity.id)) continue;
      for (const reference of entity.evidence || []) {
        if (reference.document_id !== state.document || reference.page !== state.page || !Array.isArray(reference.region) || !reference.region.every(point => Array.isArray(point)) || reference.region.length < 3) continue;
        const key = `${entity.id}/${JSON.stringify(reference.region)}`; if (seen.has(key)) continue; seen.add(key); regions.push({ entity, kind, reference });
      }
    }
    regions.sort((a, b) => Number(state.physicalSelected.has(b.entity.id)) - Number(state.physicalSelected.has(a.entity.id)));
    for (const { entity, kind, reference } of regions.slice(0, 500)) {
      const annotation = ["Defect", "Service"].includes(kind) && physicalDrawingLocator(entity);
      if (annotation && annotation.document_id === state.document && annotation.page === state.page) continue;
      const path = G.polygonPath({ kind: "polygon", points: reference.region, exclusions: [] }, state.viewport.transform), first = G.transform(reference.region[0], state.viewport.transform);
      const shape = svg("path", { d: path, class: `takeoff-shape takeoff-physical-shape${state.physicalSelected.has(entity.id) ? " selected" : ""}${state.physicalHovered === entity.id ? " hovered" : ""}` });
      const hit = svg("path", { d: path, class: "takeoff-hit takeoff-area-hit", role: "button", tabindex: 0, "aria-label": `${kind}: ${entity.fields.label || entity.id} · unapproved draft evidence` }); hit.dataset.physicalId = entity.id;
      const choose = event => { if (state.tool !== "select") return; event.stopPropagation(); void safely(() => choosePhysicalEvidence(entity, reference, event)); };
      hit.addEventListener("click", choose);
      hit.addEventListener("keydown", event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(event); } });
      hit.addEventListener("pointerenter", () => state.physicalUI?.hover(entity.id)); hit.addEventListener("pointerleave", () => state.physicalUI?.hover(null));
      const label = svg("text", { x: first[0] + 6, y: first[1] - 7, class: "takeoff-label" }); label.textContent = `${kind}: ${entity.fields.label || entity.id.slice(0, 8)}`; overlay.append(shape, hit, label);
    }
    const markers = (physicalGraph()?.barriers || []).filter(entity => !entity.deleted && !physicalEntityHidden(entity) && entity.marker?.document_id === state.document && entity.marker.page === state.page);
    const annotations = physicalPageAnnotations();
    // The parent's summary already includes its imported barriers/services.
    // Hiding that callout must not resurrect its untouched inherited copy.
    const annotationOwnerIds = new Set(physicalPageAnnotations(true).map(entity => entity.id)), drawnMarkers = markers.filter(entity => !inheritedLibraryBarrierMarker(entity, annotationOwnerIds));
    const selectedIds = new Set(state.physicalSelected); for (const service of physicalGraph()?.services || []) if (state.physicalSelected.has(service.id) && !physicalDrawingLocator(service)) selectedIds.add(service.barrier_id);
    const drawings = [...annotations, ...drawnMarkers].sort((a, b) => Number(selectedIds.has(a.id)) - Number(selectedIds.has(b.id)));
    for (const entity of drawings) renderPhysicalMarker(overlay, entity, selectedIds);
    renderPhysicalMarkerMenu(overlay);
    state.ui.physicalOverlayStatus.textContent = `${drawnMarkers.length} barrier count markers and ${annotations.length} source annotations on this page. ` + (regions.length > 500 ? `Showing 500 of ${regions.length} linked source regions. Select a register record to prioritize its evidence.` : `${regions.length} linked physical source regions.`) + " These are unapproved draft associations; markers do not multiply service quantities.";
  }
  function itemResult(item) { return state.resultMap.get(item.id) || {}; }
  const presentation = () => snapshot()?.drawing_presentation;
  const colourMode = (documentId = state.document) => presentation()?.colour_modes.find(value => value.document_id === documentId);
  const currentLegend = () => presentation()?.legends.find(value => value.document_id === state.document && value.page === state.page && value.mode === state.mode);
  const selectedLegend = () => { const value = currentLegend(); return value?.visible && value.id === state.legendSelected ? value : null; };
  function eligibleLegendItems() {
    if (!["steel", "duct"].includes(state.mode) || !currentDocument() || !state.viewport || state.markupsHidden) return [];
    return items().filter(item => item.mode === state.mode && !item.deleted && !state.hidden.has(item.id) && item.geometry?.document_id === state.document && item.geometry.page === state.page &&
      (isCount(item) || !!item.measurement && (item.geometry.kind || "polyline") === "polyline"));
  }
  function canToggleLegend() {
    return !state.busy && ["steel", "duct"].includes(state.mode) && !!currentDocument() && !!state.viewport && (!!currentLegend()?.visible || eligibleLegendItems().length > 0);
  }
  function updatePresentationTools() {
    syncToolShortcuts();
    if (!state.ui?.tools?.markups) return;
    for (const [name, active] of [["markups", !!colourMode()], ["legend", !!currentLegend()?.visible]]) {
      state.ui.tools[name].setAttribute("aria-pressed", String(active)); state.ui.tools[name].classList.toggle("takeoff-tool-active", active);
    }
    state.ui.tools.legend.disabled = !canToggleLegend();
  }
  async function toggleThicknessColours() {
    requireFinishedEdits(); if (state.mode !== "steel" || !state.document) throw new Error("Open a Steel drawing first.");
    const sessionId = state.session.session_id, documentId = state.document, calculatorId = state.ui.target.value;
    const active = colourMode(), drafts = {}; let fingerprint;
    if (!active) {
      const draft = await window.CeasefireCalculators.captureTakeoffTarget(calculatorId);
      drafts[calculatorId] = { inputs: draft.inputs, schedule_rows: draft.schedule_rows };
      for (const id of steelCalculators.filter(id => id !== calculatorId && (snapshot().transfers || []).some(binding => binding.calculator_id === id))) {
        try { const native = window.CeasefireCalculators.readTakeoffTarget(id); drafts[id] = { inputs: native.inputs, schedule_rows: native.schedule_rows }; } catch { /* Unavailable native drafts remain explicitly missing. */ }
      }
      fingerprint = draft.fingerprint;
      if (draft.fingerprint !== window.CeasefireCalculators.projectFingerprint()) throw new Error("The calculator changed. Click Markups again.");
    }
    await command("toggle_thickness_colours", { document_id: documentId, calculator_id: calculatorId, calculator_drafts: drafts }, () => {
      requireFinishedEdits(); if (sessionId !== state.session?.session_id || documentId !== state.document || state.mode !== "steel" || !active && fingerprint !== window.CeasefireCalculators.projectFingerprint()) throw new Error("The drawing or calculator changed. Click Markups again."); return true;
    });
    const missing = colourMode()?.originals.filter(row => row.thickness_mm == null).length || 0;
    const outOfRange = colourMode()?.palette_version >= 2 && colourMode().originals.some(row => row.calculator_id === "steel_intumescent" && row.thickness_mm > 10);
    updatePresentationTools(); invalidateLinkedThickness(); scheduleLinkedThickness(true); renderOverlay();
    message(active ? "Original markup colours restored." : outOfRange ? "Some DFT values exceed the 10,000 µm colour scale. Available thickness colours were applied; original colours were retained for unavailable or out-of-range values." : missing ? `Markup is incomplete due to missing thickness values (${missing} markup${missing === 1 ? "" : "s"}). Available thickness colours were applied.` : "Thickness colours applied. Click Markups again to restore the original colours.", missing > 0 || outOfRange);
  }
  async function toggleLegend() {
    requireFinishedEdits(); if (!["steel", "duct"].includes(state.mode) || !state.viewport) throw new Error("Open a Steel or Duct drawing first.");
    if (!canToggleLegend()) throw new Error("Create or show a Length or Count markup on this drawing page before enabling Legend.");
    const context = pageDisplayKey();
    const existing = currentLegend(), scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]);
    const legend = existing ? { ...clone(existing), visible: !existing.visible } : { id: uuid(), mode: state.mode, document_id: state.document, page: state.page,
      point: G.inverse([Math.min(24, state.viewport.width / 4), Math.min(24, state.viewport.height / 4)], state.viewport.transform), width: Math.max(20, Math.min(460, state.viewport.width*.8)/scale), height: Math.max(20, Math.min(240, state.viewport.height*.5)/scale), visible: true,
      appearance: { stroke_color: "#404040", fill_color: "#FFFFFF", font_color: "#202020", stroke_width: 1, fill_enabled: true, opacity: .94 } };
    if (!existing) {
      const font = 11, rows = drawingLegendRows(legend), canvas = document.createElement("canvas"), measure = canvas.getContext("2d");
      measure.fontKerning = "none"; measure.font = `${font}px CeasefireDrawing`;
      const contentWidth = Math.max(80, ...rows.map(row => measure.measureText(row.text).width + 30));
      legend.width = Math.min(Math.max(120, contentWidth), Math.max(120, Math.min(460, state.viewport.width * .8 / scale)));
      const lines = rows.reduce((sum, row) => sum + physicalCalloutLines(row.text, legend.width - 30, font, "CeasefireDrawing").length, 0);
      legend.height = Math.max(40, (lines + 3) * font * 1.3 + 16);
    }
    await command("set_legend", { legend }, () => { requireFinishedEdits(); if (context !== pageDisplayKey()) throw new Error("The drawing changed. Click Legend again."); if (legend.visible && !eligibleLegendItems().length) throw new Error("The eligible Length or Count markups changed. Show a current markup before enabling Legend."); return true; });
    if (context !== pageDisplayKey()) return;
    state.legendSelected = legend.visible ? legend.id : null; updatePresentationTools(); renderOverlay();
  }
  function dftMicronText(millimetres, nativeMicrons) {
    const native = Number.isFinite(nativeMicrons) && nativeMicrons > 0;
    const [mantissa, exponent = "0"] = String(native ? nativeMicrons : millimetres).toLowerCase().split("e");
    const point = mantissa.includes(".") ? mantissa.indexOf(".") : mantissa.length;
    const digits = mantissa.replace(".", ""), position = point + Number(exponent) + (native ? 0 : 3);
    // Shift decimal text for display; multiplying a binary float can turn
    // 1.007 mm into 1006.9999999999999 µm. Stored values are never rewritten.
    const text = position <= 0 ? `0.${"0".repeat(-position)}${digits}` : position >= digits.length ? digits + "0".repeat(position - digits.length) : `${digits.slice(0, position)}.${digits.slice(position)}`;
    return text.replace(/^0+(?=\d)/, "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  }
  function drawingLegendRows(legend) {
    const groups = new Map();
    for (const item of items().filter(item => item.mode === legend.mode && item.geometry?.document_id === legend.document_id && item.geometry.page === legend.page)) {
      const original = colourMode(legend.document_id)?.originals.find(value => value.item_id === item.id);
      const appearance = appearanceOf(item), thickness = nativeDrawingThickness(item, original?.calculator_id || state.ui?.target?.value, !!original), field = item.fields;
      let description = field.mark || item.id.slice(0, 8);
      if (item.mode === "steel") description += ` · ${field.section || "Section missing"}${item.quantity > 1 ? ` · ${item.quantity} members` : ""}`;
      else description += ` · ${formatDuctSize(field) || "WxH missing"} mm · ${formatLength(itemResult(item).total_length_m)} m`;
      const micronValue = thickness.calculatorId === "steel_intumescent" && thickness.value != null ? dftMicronText(thickness.value, thickness.microns) : null;
      const outside = colourMode(legend.document_id)?.palette_version >= 2 && thickness.value > 10;
      description += ` · ${thickness.value == null ? "Thickness missing/unavailable" : thickness.calculatorId === "steel_intumescent" ? `${micronValue} µm${outside ? " (outside 0–10,000 µm colour scale)" : ""}` : `${thickness.value} mm`}`;
      if (!groups.has(appearance.stroke_color)) groups.set(appearance.stroke_color, []); groups.get(appearance.stroke_color).push(description);
    }
    return [...groups].map(([colour, texts]) => ({ colour, text: texts.join("; ") }));
  }
  function renderDrawingLegend(overlay) {
    const legend = currentLegend(); if (!legend?.visible || !state.viewport) return;
    const scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]), origin = G.transform(legend.point, state.viewport.transform);
    const original = { x: origin[0], y: origin[1], width: legend.width*scale, height: legend.height*scale }, box = state.gesture?.kind === "legend" ? state.gesture.box : original;
    const { x, y, width, height } = box, style = legend.appearance, selected = selectedLegend(), rows = drawingLegendRows(legend);
    const group = svg("g", { class: "takeoff-drawing-legend", role: "button", tabindex: 0, "aria-label": `${labels[legend.mode]} Legend`, "aria-pressed": String(!!selected), "data-legend-id": legend.id });
    group.append(svg("rect", { x, y, width, height, fill: style.fill_enabled ? style.fill_color : "none", "fill-opacity": style.opacity, stroke: style.stroke_enabled === false ? "none" : style.stroke_color, "data-line-enabled": style.stroke_enabled !== false, "stroke-width": style.stroke_width*scale }));
    let font = 11*scale, wrapped;
    for (let attempt = 0; attempt < 45; attempt++) { wrapped = rows.map(row => ({ ...row, lines: physicalCalloutLines(row.text, Math.max(10, width-30*scale), font, "CeasefireDrawing") })); if ((wrapped.reduce((sum, row) => sum+row.lines.length, 0)+3)*font*1.3 < height-12*scale) break; font *= .9; }
    const heading = svg("text", { x: x+8*scale, y: y+8*scale+font, fill: style.font_color || "#202020", "font-size": font, "font-family": "CeasefireDrawing", "font-kerning": "none", "font-weight": "700", "pointer-events": "none" }); window.CeasefireI18n.text(heading, "{0} Legend", [window.CeasefireI18n.term(labels[legend.mode])]); group.append(heading);
    let lineY = y+8*scale+font*2.5;
    for (const row of wrapped) {
      group.append(svg("rect", { x: x+8*scale, y: lineY-font*.8, width: font, height: font, fill: row.colour, "pointer-events": "none" }));
      for (const line of row.lines) { const text = svg("text", { x: x+12*scale+font, y: lineY, fill: style.font_color || "#202020", "font-size": font, "font-family": "CeasefireDrawing", "font-kerning": "none", "pointer-events": "none" }); text.textContent = line; group.append(text); lineY += font*1.3; }
    }
    const choose = event => { event.preventDefault(); event.stopPropagation(); if (state.tool !== "select") return; state.selected.clear(); state.countSelection.clear(); state.legendSelected = legend.id; if (event.type === "dblclick") { state.settingsOpen = true; state.settingsEditor = null; renderSettingsPanel(); } renderOverlay(); };
    group.addEventListener("click", choose); group.addEventListener("dblclick", choose); group.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) choose(event); });
    group.addEventListener("pointerdown", event => beginLegendDrag(event, legend, box)); overlay.append(group);
    if (selected && state.tool === "select") for (const [corner, cx, cy] of [["nw", x, y], ["ne", x+width, y], ["sw", x, y+height], ["se", x+width, y+height]]) {
      const handle = svg("rect", { x: cx-5, y: cy-5, width: 10, height: 10, class: "takeoff-legend-handle takeoff-physical-callout-handle", "data-corner": corner, role: "button", tabindex: 0, "aria-label": `Resize legend ${corner}` });
      handle.addEventListener("pointerdown", event => beginLegendDrag(event, legend, box, corner)); overlay.append(handle);
    }
  }
  function beginLegendDrag(event, legend, box, corner = "") {
    if (event.button !== 0 || state.tool !== "select" || state.busy || state.modal || state.gesture) return;
    event.stopPropagation(); event.preventDefault();
    void safely(() => {
      requireFinishedEdits(); state.legendSelected = legend.id; state.selected.clear(); state.countSelection.clear();
      const key = pageDisplayKey(), revision = state.session.revision, initial = [event.clientX, event.clientY], element = state.ui.viewport;
      const gesture = { kind: "legend", box: { ...box }, moved: false, pointerId: event.pointerId };
      const move = next => {
        if (next.pointerId !== gesture.pointerId) return;
        const dx = next.clientX-initial[0], dy = next.clientY-initial[1]; if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
        gesture.moved = true;
        const left = corner.includes("w") ? Math.min(box.x+dx, box.x+box.width-48) : box.x, top = corner.includes("n") ? Math.min(box.y+dy, box.y+box.height-48) : box.y;
        const right = corner.includes("e") ? Math.max(box.x+box.width+dx, box.x+48) : box.x+box.width, bottom = corner.includes("s") ? Math.max(box.y+box.height+dy, box.y+48) : box.y+box.height;
        gesture.box = corner ? { x: left, y: top, width: right-left, height: bottom-top } : { ...box, x: box.x+dx, y: box.y+dy }; renderOverlay();
      };
      const finish = next => { if (next.pointerId !== gesture.pointerId) return; move(next); gesture.cleanup(); state.gesture = null; state.suppressSelectionClickUntil = Date.now() + 500;
        if (gesture.moved) void safely(async () => { if (key !== pageDisplayKey() || revision !== state.session.revision) throw new Error("The drawing changed during the legend drag. Try again."); const scale = Math.hypot(state.viewport.transform[0], state.viewport.transform[1]); await command("set_legend", { legend: { ...clone(legend), point: G.inverse([gesture.box.x, gesture.box.y], state.viewport.transform), width: gesture.box.width/scale, height: gesture.box.height/scale } }); });
        else if (drawingClickOpensSettings(next, `legend:${legend.id}`)) { state.settingsOpen = true; state.settingsEditor = null; renderSettingsPanel(); }
        renderOverlay(); };
      const cancel = next => { if (next.pointerId === gesture.pointerId) cancelSelectionGesture(); };
      gesture.cleanup = () => { element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", finish); element.removeEventListener("pointercancel", cancel); element.removeEventListener("lostpointercapture", cancel); if (element.hasPointerCapture?.(gesture.pointerId)) element.releasePointerCapture(gesture.pointerId); };
      state.gesture = gesture; element.addEventListener("pointermove", move); element.addEventListener("pointerup", finish); element.addEventListener("pointercancel", cancel); element.addEventListener("lostpointercapture", cancel); element.setPointerCapture(gesture.pointerId); renderOverlay();
    });
  }
  function renderLegendSettings(panel) {
    const legend = selectedLegend(), context = pageDisplayKey(), heading = node("div", "takeoff-viewports-heading"); heading.append(uiButton("Close settings", toggleSettings), uiNode("h3", "", "Legend Settings")); panel.replaceChildren(heading);
    const fields = node("div", "takeoff-settings-fields"), appearance = []; panel.append(fields);
    for (const def of [["stroke_enabled", "Line Enabled", "checkbox"], ["stroke_color", "Line Colour", "color"], ["stroke_width", "Line Width", "number"], ["fill_color", "Fill Colour", "color"], ["fill_enabled", "Fill Enabled", "checkbox"], ["font_color", "Font Colour", "color"], ["opacity", "Opacity", "number"]]) {
      const field = appearanceField(def, ({ opacity: .94, ...legend.appearance })[def[0]]); appearance.push(field);
      field.control.addEventListener("change", () => void safely(async () => { requireFinishedEdits(); const current = selectedLegend(); if (context !== pageDisplayKey() || !current || current.id !== legend.id) throw new Error("Select the current legend again."); const value = field.read(); await command("set_legend", { legend: { ...clone(current), appearance: { ...current.appearance, [def[0]]: value } } }, () => { if (context !== pageDisplayKey() || selectedLegend()?.id !== legend.id) throw new Error("Select the current legend again."); return true; }); }));
    }
    appendAppearanceFields(fields, appearance);
  }
  let linkedThickness = null, linkedThicknessTimer = null, linkedThicknessGeneration = 0;
  function thicknessContext() {
    const calculatorId = state.ui?.target?.value, bridge = window.CeasefireCalculators;
    if (!state.session || ![...steelCalculators, "ductwork"].includes(calculatorId) || typeof bridge?.projectFingerprint !== "function") return null;
    const fingerprint = bridge.projectFingerprint(), sessionId = state.session.session_id, revision = state.session.revision;
    return { calculatorId, fingerprint, sessionId, revision, key: JSON.stringify([sessionId, revision, calculatorId, fingerprint]) };
  }
  function invalidateLinkedThickness() {
    ++linkedThicknessGeneration; clearTimeout(linkedThicknessTimer); linkedThicknessTimer = null; linkedThickness = null;
  }
  function scheduleLinkedThickness(force = false) {
    if (!["steel", "duct"].includes(state.mode) || !state.active || !state.ui || state.ui.root.closest?.("[hidden]") || state.busy || window.CeasefireCalculators?.hasPendingOperation?.()) return;
    const context = thicknessContext();
    if (!context || !items().some(item => item.mode === state.mode && (snapshot().transfers || []).some(binding => binding.item_id === item.id && (state.mode === "steel" ? steelCalculators.includes(binding.calculator_id) : binding.calculator_id === context.calculatorId)))) return;
    if (!force && linkedThickness?.key === context.key) return;
    clearTimeout(linkedThicknessTimer);
    const generation = ++linkedThicknessGeneration;
    linkedThickness = { key: context.key, pending: true, results: {} };
    linkedThicknessTimer = setTimeout(() => { linkedThicknessTimer = null; void refreshLinkedThickness(context, generation); }, 150);
  }
  async function refreshLinkedThickness(context, generation) {
    const stillCurrent = () => generation === linkedThicknessGeneration && context.key === thicknessContext()?.key;
    try {
      const draft = window.CeasefireCalculators.readTakeoffTarget(context.calculatorId);
      if (!stillCurrent() || draft.fingerprint !== context.fingerprint) return;
      const drafts = { [context.calculatorId]: { inputs: draft.inputs, schedule_rows: draft.schedule_rows } };
      if (state.mode === "steel") for (const id of steelCalculators.filter(id => id !== context.calculatorId && (snapshot().transfers || []).some(binding => binding.calculator_id === id))) {
        try { const native = window.CeasefireCalculators.readTakeoffTarget(id); if (native.fingerprint === context.fingerprint) drafts[id] = { inputs: native.inputs, schedule_rows: native.schedule_rows }; } catch { /* Withhold unavailable native results. */ }
      }
      const response = await api(`/sessions/${context.sessionId}/linked-results`, { expected_revision: context.revision,
        calculator_drafts: drafts });
      if (!stillCurrent()) return;
      if (response.project_id !== snapshot().project_id || response.revision !== context.revision || !response.linked_results || typeof response.linked_results !== "object" || Array.isArray(response.linked_results)) throw new Error("The linked calculator result response is incomplete.");
      linkedThickness = { key: context.key, pending: false, results: response.linked_results };
    } catch (error) {
      if (!stillCurrent()) return;
      linkedThickness = { key: context.key, pending: false, results: {}, error: error.message };
    }
    if (stillCurrent()) { updateLinkedThicknessPresentation(); renderOverlay(); updatePresentationTools(); }
  }
  function calculatorDraftChanged() {
    const context = thicknessContext();
    if (!linkedThickness || context?.key === linkedThickness.key) return;
    invalidateLinkedThickness(); scheduleLinkedThickness();
    updateLinkedThicknessPresentation();
  }
  function nativeDrawingThickness(item, preferred = state.ui?.target?.value, strict = false) {
    if (!linkedThickness || linkedThickness.pending || linkedThickness.key !== thicknessContext()?.key) return { value: null };
    const records = linkedThickness.results[item.id] || [], ids = item.mode === "duct" ? ["ductwork"] : strict ? [preferred] : [...new Set([preferred, "steel_vermiculite", "steel_board", "steel_intumescent"])];
    for (const id of ids) {
      const record = records.find(value => value.calculator_id === id && value.status === "Current"), value = record?.[thicknessKeys[id]];
      if (Number.isFinite(value) && value > 0) return { value, calculatorId: id, microns: Number.isFinite(record.intumescent_dft_um) && record.intumescent_dft_um > 0 ? record.intumescent_dft_um : undefined };
    }
    return { value: null };
  }
  function linkedThicknessFor(item, metric = "thickness") {
    const surface = metric === "duct_surface";
    const calculatorId = state.ui?.target?.value, binding = (snapshot()?.transfers || []).find(value => value.item_id === item.id && value.calculator_id === calculatorId);
    if (!binding) return { text: surface ? "" : "—", filter: "", detail: `No linked ${calculatorName(calculatorId)} schedule row. Transfer this confirmed item to obtain its calculated ${surface ? "duct surface" : "thickness"}.` };
    const unavailable = reason => ({ text: "Unavailable", filter: "", detail: `${calculatorName(calculatorId)} · ${binding.sheet} row ${binding.row}: ${reason}` });
    if (binding.status !== "current" || binding.item_version !== item.version || reviewStatus(item).key !== "confirmed") return unavailable("The source link needs confirmation and an explicit linked-row update.");
    const context = thicknessContext();
    if (!context || linkedThickness?.key !== context.key || linkedThickness.pending) return { text: "Checking…", filter: "", detail: "Checking the current calculator draft and source link." };
    if (linkedThickness.error) return unavailable(linkedThickness.error);
    const records = linkedThickness.results[item.id], result = Array.isArray(records) ? records.find(value => value.calculator_id === calculatorId && value.binding_id === binding.id && value.row === binding.row && value.sheet === binding.sheet) : null;
    const value = surface ? result?.duct_surface_m2 : result?.[thicknessKeys[calculatorId]];
    if ((surface ? result?.duct_surface_status : result?.status) !== "Current" || !Number.isFinite(value) || value <= 0 || result.calculator_source_sha256 !== binding.source_sha256 || !/^[0-9a-f]{64}$/.test(result.calculator_draft_sha256 || "")) return unavailable(result?.reason || `The existing calculator has no usable ${surface ? "duct surface" : "thickness"} result.`);
    // Keep the native numeric result; this is not a new thickness calculation.
    const sprayBasis = result.estimating_thickness_basis ? `${result.estimating_thickness_basis}.` : `Estimating thickness. Published thickness: ${result.published_thickness_mm ?? "unavailable"} mm.`;
    const basis = surface ? "Duct surface from the current Ductwork calculator row." : calculatorId === "steel_vermiculite" ? sprayBasis : calculatorId === "steel_intumescent" ? `Dry film thickness: ${result.intumescent_dft_um} µm. ${result.intumescent_thickness_status}. ${result.intumescent_thickness_source}.` : calculatorId === "ductwork" ? result.duct_thickness_basis : `Total board thickness. Stack: ${result.board_stack_mm}; layers: ${result.board_layers ?? "unavailable"}.`;
    return { value, text: surface ? formatLength(value) : String(value), filter: String(value), detail: `${calculatorName(calculatorId)} · ${binding.sheet} row ${binding.row}. ${basis} Calculator source SHA-256: ${result.calculator_source_sha256}. Current draft SHA-256: ${result.calculator_draft_sha256}.` };
  }
  function updateLinkedThicknessCell(cell, item) {
    const thickness = linkedThicknessFor(item); cell.textContent = thickness.text; cell.title = thickness.detail;
    if (["Unavailable", "Checking…"].includes(thickness.text)) window.CeasefireI18n.text(cell, thickness.text);
    window.CeasefireI18n.attr(cell, "aria-label", "Thickness (mm): {0}. {1}", [thickness.text, thickness.detail]);
  }
  function updateLinkedDuctSurfaceCell(cell, item) {
    const surface = linkedThicknessFor(item, "duct_surface"); cell.textContent = surface.text; cell.title = surface.detail;
    if (["Unavailable", "Checking…"].includes(surface.text)) window.CeasefireI18n.text(cell, surface.text);
    window.CeasefireI18n.attr(cell, "aria-label", "Duct surface (m²): {0}. {1}", [surface.text, surface.detail]);
  }
  function updateLinkedReportCell(cell, item) {
    const calculatorId = state.ui?.target?.value, binding = (snapshot()?.transfers || []).find(value => value.item_id === item.id && value.calculator_id === calculatorId);
    const record = binding && linkedThickness?.key === thicknessContext()?.key && !linkedThickness.pending
      ? (linkedThickness.results[item.id] || []).find(value => value.calculator_id === calculatorId && value.binding_id === binding.id && value.row === binding.row && value.sheet === binding.sheet) : null;
    const references = binding?.status === "current" && binding.item_version === item.version && reviewStatus(item).key === "confirmed"
      && record?.status === "Current" && record.calculator_source_sha256 === binding.source_sha256 && /^[0-9a-f]{64}$/.test(record.calculator_draft_sha256 || "") ? record.report_references || [] : [];
    cell.replaceChildren(window.CeasefireRegisterReferences?.renderReports(references) || node("span", "", "—"));
  }
  function updateLinkedThicknessPresentation() {
    if (!["steel", "duct"].includes(state.mode) || !state.ui || state.ui.root.closest?.("[hidden]")) return;
    const active = document.activeElement, editing = ["INPUT", "SELECT", "TEXTAREA"].includes(active?.tagName) && state.ui.tableWrap?.contains?.(active);
    const filtered = ["thickness", "duct_surface"].some(key => registerFilters().has(key));
    if (!filtered) state.thicknessFilterNeedsRender = false;
    if (filtered && !editing && !state.busy) { state.thicknessFilterNeedsRender = false; renderRegister(); return; }
    // An async derived result must not replace an input the user is typing in.
    for (const cell of state.ui.tableWrap?.querySelectorAll("[data-thickness-item-id]") || []) {
      const item = items().find(value => value.id === cell.dataset.thicknessItemId); if (item) updateLinkedThicknessCell(cell, item);
    }
    for (const cell of state.ui.tableWrap?.querySelectorAll("[data-duct-surface-item-id]") || []) {
      const item = items().find(value => value.id === cell.dataset.ductSurfaceItemId); if (item) updateLinkedDuctSurfaceCell(cell, item);
    }
    for (const cell of state.ui.tableWrap?.querySelectorAll("[data-report-item-id]") || []) {
      const item = items().find(value => value.id === cell.dataset.reportItemId); if (item) updateLinkedReportCell(cell, item);
    }
    if (filtered) {
      state.thicknessFilterNeedsRender = true;
      if (editing && state.thicknessFilterEditor !== active) {
        state.thicknessFilterEditor = active; const sessionId = state.session?.session_id;
        active.addEventListener("blur", () => {
          if (state.thicknessFilterEditor === active) state.thicknessFilterEditor = null;
          setTimeout(() => { if (sessionId === state.session?.session_id && state.thicknessFilterNeedsRender) updateLinkedThicknessPresentation(); }, 0);
        }, { once: true });
      }
    }
  }
  function reviewStatus(item) {
    const issues = itemResult(item).issues || [];
    return item.state === "confirmed" && !issues.length ? { key: "confirmed", label: "Approved" } : { key: "unconfirmed", label: "Draft" };
  }
  function issueText(value) { return typeof value === "string" ? value : value?.message || value?.detail || value?.code || JSON.stringify(value); }
  const registerFilterColumns = {
    steel: { confirmation: "Status", mark: "Member mark", level: "Level", member_type: "Member type", section: "Steel section", product: "Product", fire_period_min: "Fire period (min)", critical_temperature: "Crit. Temp (°C)", exposure: "Exposure", thickness: "Thickness (mm)" },
    duct: { confirmation: "Status", mark: "Item", level: "Level", duct_size: "WxH (mm)", frl: "FRL", orientation: "Orientation", product: "Product", duct_surface: "Duct surface (m²)", thickness: "Thickness (mm)" },
    wall: { confirmation: "Status", mark: "Surface ID", surface_type: "Surface type", level: "Level", surface_basis: "Surface basis", substrate: "Substrate", treatment: "Treatment", system: "Protection system", product: "Protection product", frl: "FRL / fire rating" },
    slab: { confirmation: "Status", mark: "Surface ID", surface_type: "Surface type", level: "Level", surface_basis: "Surface basis", substrate: "Substrate", treatment: "Treatment", system: "Protection system", product: "Protection product", frl: "FRL / fire rating" },
  };
  const usesColumnFilters = () => Object.hasOwn(registerFilterColumns, state.mode);
  function registerFilters() {
    const sessionId = state.session?.session_id || null;
    if (state.registerFilterSession !== sessionId) { state.registerColumnFilters.clear(); state.registerFilterSession = sessionId; }
    const mode = workspaceMode();
    if (!state.registerColumnFilters.has(mode)) state.registerColumnFilters.set(mode, new Map());
    return state.registerColumnFilters.get(mode);
  }
  function registerFilterValue(item, key) {
    if (key === "surface_type") return surfaceType(item);
    if (key === "thickness") return linkedThicknessFor(item).filter;
    if (key === "duct_surface") return linkedThicknessFor(item, "duct_surface").filter;
    if (key === "surface_basis") {
      const value = String(item.fields?.[key] ?? "").trim(), choices = fields[item.mode]?.find(field => field[0] === key)?.[2];
      return Array.isArray(choices) ? choices.find(choice => choice[0] === value)?.[1] || value : value;
    }
    return String(key === "confirmation" ? reviewStatus(item).label : key === "duct_size" ? formatDuctSize(item.fields || {}) : item.fields?.[key] ?? "").trim();
  }
  function registerColumnValues(key) {
    // Stable choices across other column filters and register searches; selected
    // values remain available to clear even after an item is edited or deleted.
    return [...new Set([...items().filter(item => inWorkspace(item.mode)).map(item => registerFilterValue(item, key)), ...(registerFilters().get(key) || [])])]
      .sort((a, b) => a.localeCompare(b, "en-AU", { numeric: true }));
  }
  function setRegisterColumnFilter(key, selected, allValues = registerColumnValues(key)) {
    if (!usesColumnFilters() || !Object.hasOwn(registerFilterColumns[state.mode], key)) return;
    const filters = registerFilters();
    if (selected === null || allValues.length > 0 && allValues.every(value => selected.has(value))) filters.delete(key);
    else filters.set(key, new Set(selected));
    state.offset = 0; renderRegister(); renderOverlay();
  }
  async function openRegisterColumnFilter(key, anchor) {
    if (state.modal || !usesColumnFilters() || !Object.hasOwn(registerFilterColumns[state.mode], key)) return;
    const sessionId = state.session?.session_id, mode = state.mode, values = registerColumnValues(key), selected = new Set(registerFilters().get(key) ?? values);
    const label = registerFilterColumns[mode][key], dialog = node("dialog", "takeoff-column-filter"), heading = uiNode("h2", "", "Filter {0}", [window.CeasefireI18n.term(label)]);
    heading.id = `takeoff-column-filter-${uuid()}`; dialog.setAttribute("aria-labelledby", heading.id);
    const search = node("input"); search.type = "search"; window.CeasefireI18n.attr(search, "placeholder", "Search values…"); window.CeasefireI18n.attr(search, "aria-label", "Search {0} values", [window.CeasefireI18n.term(label)]);
    const allLabel = node("label", "takeoff-column-filter-choice"), all = node("input"); all.type = "checkbox"; window.CeasefireI18n.attr(all, "aria-label", "Select all values"); allLabel.append(all, uiNode("span", "", "Select all"));
    const choices = node("div", "takeoff-column-filter-values"); choices.setAttribute("role", "group"); window.CeasefireI18n.attr(choices, "aria-label", "{0} values", [window.CeasefireI18n.term(label)]);
    let matching = values;
    const updateAll = () => { const count = matching.filter(value => selected.has(value)).length; all.checked = !!matching.length && count === matching.length; all.indeterminate = count > 0 && count < matching.length; all.disabled = !matching.length; };
    const renderChoices = () => {
      const query = search.value.trim().toLowerCase(); matching = values.filter(value => (value || "(Blanks)").toLowerCase().includes(query) || (!value || key === "confirmation") && window.CeasefireI18n.translate(value || "(Blanks)").toLowerCase().includes(query)); choices.replaceChildren();
      for (const value of matching) {
        const choice = node("label", "takeoff-column-filter-choice"), check = node("input"), owned = !value || key === "confirmation"; check.type = "checkbox"; check.checked = selected.has(value); check.setAttribute("aria-label", value || "(Blanks)");
        if (owned) window.CeasefireI18n.attr(check, "aria-label", value || "(Blanks)");
        check.addEventListener("change", () => { check.checked ? selected.add(value) : selected.delete(value); updateAll(); });
        choice.append(check, (owned ? uiNode : node)("span", "", value || "(Blanks)")); choices.append(choice);
      }
      if (!matching.length) choices.append(uiNode("p", "takeoff-column-filter-empty", "No matching values"));
      updateAll();
    };
    search.addEventListener("input", renderChoices);
    all.addEventListener("change", () => { for (const value of matching) all.checked ? selected.add(value) : selected.delete(value); renderChoices(); });
    const actions = node("div", "takeoff-column-filter-actions");
    actions.append(uiButton("Apply filter", () => dialog.close("apply"), "button primary"), uiButton("Reset filter", () => dialog.close("reset")), uiButton("Cancel", () => dialog.close("cancel")));
    dialog.append(heading, search, allLabel, choices, actions); renderChoices();
    setModal(true); anchor.setAttribute("aria-expanded", "true"); document.body.append(dialog);
    try {
      const result = await new Promise(resolve => {
        dialog.addEventListener("close", () => resolve(dialog.returnValue), { once: true }); dialog.showModal();
        const bounds = anchor.getBoundingClientRect(), box = dialog.getBoundingClientRect();
        dialog.style.left = `${Math.max(8, Math.min(bounds.left, window.innerWidth - box.width - 8))}px`;
        dialog.style.top = `${Math.max(8, Math.min(bounds.bottom + 4, window.innerHeight - box.height - 8))}px`;
        search.focus();
      });
      if (["apply", "reset"].includes(result) && sessionId === state.session?.session_id && state.mode === mode) setRegisterColumnFilter(key, result === "reset" ? null : selected, values);
    } finally { setModal(false); anchor.setAttribute("aria-expanded", "false"); dialog.remove(); }
  }
  function registerColumnFilterButton(key) {
    const active = registerFilters().has(key), label = registerFilterColumns[state.mode][key];
    const control = button(`Filter ${label}`, () => openRegisterColumnFilter(key, control), `takeoff-column-filter-button${active ? " active" : ""}`);
    const icon = svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true", class: "takeoff-column-filter-icon" }); icon.append(svg("path", { d: "M3 5h18l-7 8v6l-4 2v-8z", fill: active ? "currentColor" : "none", stroke: "currentColor", "stroke-width": 1.8, "stroke-linejoin": "round" }));
    control.replaceChildren(icon); window.CeasefireI18n.attr(control, "aria-label", "Filter {0}", [window.CeasefireI18n.term(label)]); control.setAttribute("aria-haspopup", "dialog"); control.setAttribute("aria-expanded", "false"); control.setAttribute("aria-pressed", String(active)); window.CeasefireI18n.attr(control, "title", active ? "{0}: filter applied" : "Filter {0}", [window.CeasefireI18n.term(label)]);
    return control;
  }
  function visibleItems() {
    const result = items().filter(item => inWorkspace(item.mode) && (!state.filter || [item.id, ...(isArea(item.mode) ? [surfaceType(item)] : []), ...Object.values(item.fields || {})].join(" ").toLowerCase().includes(state.filter)));
    if (usesColumnFilters()) {
      const filters = registerFilters();
      return result.filter(item => [...filters].every(([key, values]) => values.has(registerFilterValue(item, key))))
        .sort((a, b) => String(a.fields?.mark || "").localeCompare(String(b.fields?.mark || ""), "en-AU", { numeric: true }));
    }
    const filter = state.ui?.statusFilter.value;
    return result.filter(item => !filter || reviewStatus(item).key === filter).sort((a, b) => ["length", "area"].includes(state.sort) ? (itemResult(a)[state.sort === "area" ? "total_area_m2" : "length_m"] || 0) - (itemResult(b)[state.sort === "area" ? "total_area_m2" : "length_m"] || 0) : String(state.sort === "state" ? reviewStatus(a).label : a.fields[state.sort] || "").localeCompare(String(state.sort === "state" ? reviewStatus(b).label : b.fields[state.sort] || ""), "en-AU", { numeric: true }));
  }
  function itemGroup(item) { if (isStandalone(item)) return null; return !usesColumnFilters() && state.group ? (state.group === "state" ? reviewStatus(item).label : item.fields[state.group] || "Ungrouped") : null; }
  function groupedItems(list = visibleItems()) { const standard = list.filter(item => !isStandalone(item)), standalone = list.filter(isStandalone); return [...(!usesColumnFilters() && state.group ? standard.sort((a, b) => String(itemGroup(a)).localeCompare(String(itemGroup(b)))) : standard), ...standalone]; }
  function syncSurfaceDetailsSelection() {
    if (state.mode === "physical") return;
    if (!selectedItems().length && !selectedAnnotation() && !selectedSignature() && !selectedLegend() && !graphicsUI?.selected()) state.settingsOpen = false;
    if (state.settingsOpen) state.viewportsOpen = false;
    else { if (state.settingsEditor) clearTimeout(state.settingsEditor.timer); state.settingsEditor = null; }
    renderViewportPanel();
  }
  function drawingClickOpensSettings(event, id) {
    // SVG hits are replaced by selection rendering. Remember the completed
    // stationary click, rather than relying on dblclick on the old SVG node.
    if (event.type === "keydown") { state.lastDrawingClick = null; return true; }
    if (event.ctrlKey || event.metaKey || event.shiftKey) { state.lastDrawingClick = null; return false; }
    const context = JSON.stringify([state.session?.session_id, state.session?.revision, pageDisplayKey(), state.mode, state.physicalScope, id]);
    const now = Date.now(), previous = state.lastDrawingClick;
    state.lastDrawingClick = { context, at: now, x: event.clientX, y: event.clientY };
    const double = previous?.context === context && now - previous.at >= 0 && now - previous.at <= 500 &&
      [event.clientX, event.clientY, previous.x, previous.y].every(Number.isFinite) && Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 4;
    if (double) state.lastDrawingClick = null;
    return double;
  }
  function countMarkerSettingsIntent(event, key, visibleKey = state.settingsOpen && state.settingsEditor?.countMarkerKey) {
    if (!drawingClickOpensSettings(event, key)) return null;
    return event.type === "keydown" || visibleKey !== key;
  }
  async function selectDrawingItem(id, event, multiple = event.ctrlKey || event.metaKey || event.shiftKey) {
    const item = items().find(value => value.id === id), context = JSON.stringify([state.session?.session_id, state.mode, state.document, state.page]);
    const geometry = JSON.stringify(item?.geometry);
    if (!item || !await discardEditor()) return;
    if (state.tool !== "select" || context !== JSON.stringify([state.session?.session_id, state.mode, state.document, state.page]) ||
      geometry !== JSON.stringify(items().find(value => value.id === id)?.geometry)) throw new Error("The markup or drawing changed. Select its current position again.");
    await selectItem(id, multiple, false, true, drawingClickOpensSettings(event, `item:${id}`));
    if (!state.settingsOpen) state.ui.viewport.focus({ preventScroll: true });
  }
  async function selectItem(id, multiple = false, focus = true, fromDrawing = false, openSettings = true) {
    if (!await discardEditor()) return;
    state.annotationSelected = null; state.graphicSelected = null; state.signatureSelected = null; state.graphicSelected = null;
    state.legendSelected = null; state.controlPoint = null; state.controlMenu = false; state.markupMenu = null;
    const item = items().find(value => value.id === id); if (!item) return;
    const modeChanged = state.mode !== item.mode;
    state.mode = item.mode; state.offset = Math.floor(Math.max(0, groupedItems().findIndex(candidate => candidate.id === id)) / 100) * 100; if (!multiple) { state.selected.clear(); state.countSelection.clear(); } state.countSelection.delete(id); if (multiple && state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
    if (openSettings && state.selected.has(id) && (fromDrawing || isSurface(item) || isCount(item) || isStandalone(item))) state.settingsOpen = true;
    syncSurfaceDetailsSelection();
    if (state.selected.has(id) && state.group) state.collapsed.delete(itemGroup(item));
    if (focus && !item.geometry) message("This draft has no source markup yet. Inspect its fields, then attach source geometry before review or confirmation.", true);
    if (focus && item.geometry) { const changed = state.document !== item.geometry.document_id || state.page !== item.geometry.page; state.document = item.geometry.document_id; state.page = item.geometry.page; state.hidden.delete(id); if (changed) { renderRail(); renderCalibrations(); await renderPage(); } await focusGeometry(item); }
    if (modeChanged) renderData(); else renderSelection();
  }
  async function focusGeometry(item) {
    if (!state.viewport || !item.geometry) return;
    const viewport = state.ui.viewport, firstBox = G.bounds(item.geometry.points.map(p => G.transform(p, state.viewport.transform)));
    const desired = Math.max(0.05, Math.min(4, state.zoom * Math.min((viewport.clientWidth - 90) / Math.max(40, firstBox[2] - firstBox[0]), (viewport.clientHeight - 90) / Math.max(40, firstBox[3] - firstBox[1]))));
    if (Math.abs(desired - state.zoom) > 0.05) { state.zoom = desired; await renderPage(); }
    if (!state.viewport) return;
    const box = G.bounds(item.geometry.points.map(p => G.transform(p, state.viewport.transform)));
    positionPage(viewport.clientWidth / 2 - (box[0] + box[2]) / 2, viewport.clientHeight / 2 - (box[1] + box[3]) / 2);
  }
  function hover(id) { state.hovered = id; for (const row of state.ui?.tableWrap.querySelectorAll("[data-item-id]") || []) row.classList.toggle("hovered", row.dataset.itemId === id); for (const hit of state.ui?.overlay.querySelectorAll("[data-item-id]") || []) hit.previousElementSibling?.classList.toggle("hovered", hit.dataset.itemId === id); }
  function renderSelection() { syncSurfaceDetailsSelection(); renderRegister(); renderSettingsPanel(); renderOverlay(); }
  function revealDrawingPanel(panel, focus, gap = 12) {
    if (!panel || panel.hidden) return;
    const bounds = panel.getBoundingClientRect?.(), header = document.querySelector?.(".app-top-bar")?.getBoundingClientRect?.();
    if (bounds && window.scrollBy) window.scrollBy({ top: bounds.top - Math.max(0, header?.bottom || 0) - gap, behavior: "auto" });
    if (focus) panel.focus?.({ preventScroll: true });
  }
  async function viewItem(item) {
    const sessionId = state.session?.session_id;
    if (!await discardEditor()) return;
    if (sessionId !== state.session?.session_id) throw new Error("The project changed. Choose the item again.");
    await selectItem(item.id, false, true);
    if (!state.selected.has(item.id) || !item.geometry) return;
    await focusGeometry(item);
    revealDrawingPanel(state.ui.viewport, true);
  }
  async function openItemSettings(item) {
    const sessionId = state.session?.session_id;
    if (!await discardEditor()) return;
    if (sessionId !== state.session?.session_id) throw new Error("The project changed. Choose the item again.");
    await selectItem(item.id, false, false);
    if (!state.selected.has(item.id)) return;
    state.settingsOpen = true; state.viewportsOpen = false; state.settingsEditor = null;
    renderViewportPanel(); renderSettingsPanel(); renderRegister();
    state.ui.settingsPanel.scrollTop = 0;
    state.ui.settingsPanel.setAttribute("tabindex", "-1");
    revealDrawingPanel(state.ui.settingsPanel, true);
  }
  function renderDeletedHistory() {
    const container = state.ui.deletedRecords; container.hidden = !state.showDeleted;
    if (!state.showDeleted || !state.session) return;
    const filterContext = JSON.stringify([state.session.session_id, state.session.revision, workspaceMode(), state.filter]);
    if (state.deletedFilterContext !== filterContext) { state.deletedFilterContext = filterContext; state.deletedOffset = 0; }
    const context = { sessionId: state.session.session_id, revision: state.session.revision, mode: workspaceMode(), query: state.filter, offset: state.deletedOffset };
    const key = JSON.stringify(context), current = () => state.showDeleted && key === JSON.stringify({ sessionId: state.session?.session_id, revision: state.session?.revision, mode: workspaceMode(), query: state.filter, offset: state.deletedOffset });
    const draw = reply => {
      if (!current()) return;
      const heading = uiNode("h3", "", "Deleted records"), notice = uiNode("p", "helper", "Read-only history. Deleted records do not contribute to quantities or schedules.");
      const table = node("table"), head = node("thead"), row = node("tr"), body = node("tbody");
      for (const title of ["Retained ID", "Item", "Level", "Details", "Deleted at revision", "Delete"]) row.append(uiNode("th", "", title));
      head.append(row); table.append(head, body);
      for (const record of reply.records || []) {
        const item = record.item, fields = item.fields || {}, line = node("tr", "takeoff-deleted-record"); line.dataset.deletedItemId = item.id;
        for (const value of [item.id, fields.mark || "", fields.level || "", Object.entries(fields).filter(([name]) => !["mark", "level"].includes(name)).map(([name, value]) => `${name.replaceAll("_", " ")}: ${value ?? ""}`).join("\n"), record.deletion_revision]) line.append(node("td", "", String(value ?? "")));
        line.append(registerDeleteCell(item, true)); body.append(line);
      }
      const total = reply.total || 0, paging = node("div", "takeoff-register-controls");
      const previous = uiButton("Previous deleted records", () => { state.deletedOffset = Math.max(0, state.deletedOffset - 100); renderDeletedHistory(); }); previous.disabled = !context.offset;
      const next = uiButton("Next deleted records", () => { state.deletedOffset += 100; renderDeletedHistory(); }); next.disabled = context.offset + 100 >= total;
      paging.append(previous, uiNode("span", "helper", "{0}–{1} of {2} deleted records", [total ? context.offset + 1 : 0, Math.min(context.offset + 100, total), total]), next);
      container.replaceChildren(heading, notice, table, paging);
      if (!total) container.append(uiNode("p", "helper", "No deleted records match this workspace and filter."));
    };
    if (state.deletedHistory?.key === key) { if (state.deletedHistory.reply) draw(state.deletedHistory.reply); return; }
    const request = state.deletedHistory = { key };
    container.replaceChildren(uiNode("p", "helper", "Loading deleted records…"));
    void api(`/sessions/${context.sessionId}/deleted-items`, { expected_revision: context.revision, mode: context.mode, query: context.query, offset: context.offset, limit: 100 }).then(reply => {
      if (state.deletedHistory !== request || !current()) return;
      if (reply.revision !== context.revision || reply.mode !== context.mode || reply.read_only !== true || !Array.isArray(reply.records) || reply.records.length > 100 || !Number.isSafeInteger(reply.total) || reply.total < reply.records.length || reply.records.some(record => record.read_only !== true || !record.item?.id)) throw new Error("The deleted-record history response is incomplete. Reload the current records.");
      request.reply = reply; draw(reply);
    }).catch(error => {
      if (state.deletedHistory !== request || !current()) return;
      state.deletedHistory = null; container.replaceChildren(node("p", "takeoff-warning", error.message));
    });
  }
  function registerDeleteCell(item, retainedHistory = false) {
    const cell = node("td", "takeoff-row-delete"), label = `Delete ${item.fields?.mark || item.id}`;
    const sessionId = state.session?.session_id, projectId = snapshot()?.project_id, revision = state.session?.revision, stamp = JSON.stringify(item);
    const guard = () => {
      if (retainedHistory || sessionId !== state.session?.session_id || projectId !== snapshot()?.project_id || revision !== state.session?.revision || stamp !== JSON.stringify(items().find(current => current.id === item.id))) throw new Error("The takeoff row changed. Review its current Delete button again.");
      return true;
    };
    const control = button(label, () => deleteItems([item.id], { title: "Are you sure you want to delete this item?", action: "Yes", guard }), "button secondary icon-only takeoff-row-delete-button trash-button");
    const icon = node("span"); icon.setAttribute("aria-hidden", "true");
    icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/></svg>';
    control.replaceChildren(icon); control.setAttribute("aria-label", label); control.title = retainedHistory ? "Deleted records are retained read-only; Undo restores the original item." : label;
    control.dataset.takeoffDeleteItem = item.id; control.dataset.locked = String(retainedHistory);
    control.disabled = retainedHistory || state.busy || state.modal;
    cell.append(control); return cell;
  }
  function renderRegister() {
    if (!state.ui || state.mode === "physical") return;
    const matches = visibleItems();
    state.ui.selectFiltered.setAttribute("aria-pressed", String(matches.length > 0 && matches.every(item => state.selected.has(item.id))));
    const list = visibleItems(), selected = selectedItems();
    syncBulkFields();
    const individualMeasuredDuct = selected.length && selected.every(item => item.mode === "duct" && item.quantity === 1 && item.measurement?.method === "calibrated" && !item.length_additions?.length);
    const steelGroups = selected.length && selected.every(item => item.mode === "steel" && !isCount(item) && Number.isInteger(item.quantity) && item.quantity > 0);
    const quantityOption = state.ui.bulkField.querySelector('option[value="quantity"]');
    if (quantityOption) { quantityOption.disabled = selected.some(isCount); if (quantityOption.disabled && state.ui.bulkField.value === "quantity") state.ui.bulkField.value = "mark"; }
    state.ui.split.disabled = !(selected.length === 1 && (individualMeasuredDuct || steelGroups && selected[0].quantity > 1));
    state.ui.merge.disabled = !(individualMeasuredDuct && selected.length === 2 || steelGroups && selected.length >= 2);
    window.CeasefireI18n.attr(state.ui.split, "title", isArea() ? "Surface splitting is unavailable. Group separate physical surfaces without changing their identities." : state.mode === "steel" ? "Partition an explicit repeated-member quantity without changing individual member lengths." : "Split measured segments of one individual duct run.");
    window.CeasefireI18n.attr(state.ui.merge, "title", isArea() ? "Surface merging is unavailable. Group separate physical surfaces without changing their identities." : state.mode === "steel" ? "Combine compatible repeated-member groups while retaining every physical member identity." : "Merge adjoining measured segments of one individual duct run.");
    state.ui.bulk.hidden = !selected.length; window.CeasefireI18n.text(state.ui.selectionCount, "{0} selected", [selected.length]);
    const table = node("table"), head = node("thead"), header = node("tr"), body = node("tbody"); window.CeasefireI18n.attr(table, "aria-label", "{0} editable takeoff register", [window.CeasefireI18n.term(labels[state.mode])]);
    const area = isArea(), columns = area ? ["mark", "surface_type", "level", "surface_basis", "substrate", "treatment", "system", "product", "frl", "layers"] : state.mode === "steel" ? ["mark", "level", "member_type", "section", "product", "fire_period_min", "critical_temperature", "exposure", ...(state.ui.target?.value === "steel_board" ? ["sides"] : [])] : ["mark", "level", "duct_size", "frl", "exposure", "wall_penetrations", "floor_penetrations", "orientation", "product"];
    const headings = ["Select", "Hide", "View/Edit", "Status", ...columns.map(key => area && key === "mark" ? "Surface ID" : key === "surface_type" ? "Surface type" : fields[state.mode].find(field => field[0] === key)?.[1] || key), ...(area ? ["Gross (m²)", "Excluded (m²)", "Net (m²)", "Total (m²)"] : ["Qty", "Length each (m)", "Total (m)"]), ...(state.mode === "duct" ? ["Duct surface (m²)"] : []), ...(["steel", "duct"].includes(state.mode) ? ["Thickness (mm)", "Report"] : []), "Delete"];
    for (const title of headings) {
      const cell = uiNode("th", "", title);
      if (usesColumnFilters()) { const filterColumns = registerFilterColumns[state.mode], key = Object.keys(filterColumns).find(key => filterColumns[key] === title); if (key) cell.append(registerColumnFilterButton(key)); }
      if (title === "Select" || title === "Hide") {
        const input = node("input"), set = title === "Select" ? state.selected : state.hidden, count = list.filter(item => set.has(item.id)).length; input.type = "checkbox"; input.checked = !!list.length && count === list.length; input.indeterminate = count > 0 && count < list.length; input.disabled = !list.length || state.busy; window.CeasefireI18n.attr(input, "aria-label", title === "Select" ? "Select all matching items" : "Hide all matching items"); window.CeasefireI18n.attr(input, "title", "{0} all {1} matching items across register pages", [title, list.length]);
        input.addEventListener("change", () => void safely(async () => { const checked = input.checked; if (title === "Select" && !await discardEditor()) { renderRegister(); return; } for (const item of list) { checked ? set.add(item.id) : set.delete(item.id); if (title === "Select") state.countSelection.delete(item.id); } renderSelection(); })); cell.append(input);
      }
      header.append(cell);
    }
    head.append(header); table.append(head, body);
    let lastGroup = null;
    const optionRequests = new Map(), calculator = state.ui.target?.value, sessionId = state.session?.session_id;
    const grouped = groupedItems(list);
    state.offset = Math.max(0, Math.min(state.offset, Math.max(0, Math.floor((grouped.length - 1) / 100) * 100)));
    for (const item of grouped.slice(state.offset, state.offset + 100).filter(item => item.purpose !== "length-only")) {
      const group = itemGroup(item);
      if (group !== null && group !== lastGroup) { const row = node("tr", "takeoff-group-row"), cell = node("td"); cell.colSpan = headings.length; cell.append(button(`${state.collapsed.has(group) ? "▸" : "▾"} ${group}`, () => { state.collapsed.has(group) ? state.collapsed.delete(group) : state.collapsed.add(group); renderRegister(); }, "takeoff-group-toggle")); row.append(cell); body.append(row); lastGroup = group; }
      if (group && state.collapsed.has(group)) continue;
      const row = node("tr", state.selected.has(item.id) ? "selected" : ""); row.dataset.itemId = item.id; row.addEventListener("pointerenter", () => hover(item.id)); row.addEventListener("pointerleave", () => hover(null));
      if (item.purpose) row.dataset.purpose = item.purpose;
      const checkCell = node("td"), check = node("input"); check.type = "checkbox"; check.checked = state.selected.has(item.id); window.CeasefireI18n.attr(check, "aria-label", "Select {0}", [item.fields.mark || item.id]); check.addEventListener("change", () => void safely(async () => { await selectItem(item.id, true, false); check.checked = state.selected.has(item.id); })); checkCell.append(check);
      const showCell = node("td"), show = node("input"); show.type = "checkbox"; show.checked = state.hidden.has(item.id); window.CeasefireI18n.attr(show, "aria-label", "Hide {0} on drawing", [item.fields.mark || item.id]); show.addEventListener("change", () => { show.checked ? state.hidden.add(item.id) : state.hidden.delete(item.id); renderRegister(); renderOverlay(); }); showCell.append(show);
      const linkCell = node("td"), edit = uiButton("Edit item", () => openItemSettings(item), "text-button"); edit.setAttribute("aria-controls", "takeoff-markup-settings");
      linkCell.append(uiButton("View", () => viewItem(item), "takeoff-row-link"), edit); const reviewCell = node("td"); reviewCell.append(uiNode("span", `takeoff-state ${reviewStatus(item).key}`, reviewStatus(item).label)); row.append(checkCell, showCell, linkCell, reviewCell);
      const rowFields = [];
      for (const key of [...columns, ...(area ? [] : ["quantity"])]) {
        if (key === "surface_type") { row.append(uiNode("td", "", surfaceType(item))); continue; }
        const initial = key === "quantity" ? item.quantity : key === "duct_size" ? formatDuctSize(item.fields) : key === "layers" ? item.fields.layers ?? 1 : item.fields[key];
        const def = key === "quantity" ? [key, "Quantity", "number"] : fields[item.mode].find(field => field[0] === key), field = formField(def, initial); rowFields.push(field);
        if (isCount(item)) { field.control.readOnly = true; field.control.disabled = true; field.control.dataset.countReadOnly = "true"; window.CeasefireI18n.attr(field.control, "title", key === "quantity" ? "Quantity is derived from count markers." : "Edit shared Count details using Edit item."); field.sectionSearch?.setLocked(); }
        else field.control.addEventListener("change", () => void safely(async () => { if (field.sectionSearch && !field.sectionSearch.commitTyped()) return; try { await flushSettings(); requireFinishedEdits(); if (sessionId !== state.session?.session_id) throw new Error("The project changed. Choose the item again."); } catch (error) { field.control.value = initial ?? ""; throw error; } if (field.control.value === String(initial ?? "")) return; const value = field.read(); if (def[2] === "number" && value !== null && !Number.isFinite(value)) throw new Error("Enter a finite number."); await command("update_item", { item_id: item.id, changes: key === "quantity" ? { quantity: value } : { fields: key === "duct_size" ? parseDuctSize(field.control.value) : { [key]: value } } }); }));
        const cell = node("td"); cell.append(field.sectionSearch ? field.wrapper : field.control); row.append(cell);
      }
      const result = itemResult(item);
      for (const key of area ? ["gross_area_m2", "excluded_area_m2", "net_area_m2", "total_area_m2"] : ["length_m", "total_length_m"]) row.append(node("td", "", area ? Number.isFinite(result[key]) ? units.format(result[key]) : "—" : formatLength(result[key])));
      if (["steel", "duct"].includes(state.mode)) {
        if (state.mode === "duct") { const surface = node("td", "takeoff-linked-duct-surface"); surface.dataset.ductSurfaceItemId = item.id; updateLinkedDuctSurfaceCell(surface, item); row.append(surface); }
        const cell = node("td", "takeoff-linked-thickness"); cell.dataset.thicknessItemId = item.id;
        updateLinkedThicknessCell(cell, item); row.append(cell);
        const reports = node("td"); reports.dataset.reportItemId = item.id; updateLinkedReportCell(reports, item); row.append(reports);
      }
      if (!item.geometry) reviewCell.append(uiNode("span", "takeoff-row-issue", "Source markup missing"));
      if (!isStandalone(item) && item.mode === "duct" && item.fields.shape !== "rectangular") reviewCell.append(uiNode("span", "takeoff-row-issue", "Retained non-rectangular duct; calculator transfer unavailable."));
      for (const issue of result.issues || []) reviewCell.append(node("span", "takeoff-row-issue", issueText(issue)));
      row.append(registerDeleteCell(item)); body.append(row);
      if (!area && calculator && rowFields.some(field => field.control.tagName === "SELECT" && ["frl", "fire_period_min"].includes(field.control.name))) {
        const url = `/options?calculator=${encodeURIComponent(calculator)}&product=${encodeURIComponent(item.fields.product || "")}&member_type=${encodeURIComponent(item.fields.member_type || "")}`;
        if (!optionRequests.has(url)) optionRequests.set(url, loadCalculatorOptions(calculator, item.fields.product || "", item.fields.member_type || ""));
        void optionRequests.get(url).then(choices => { if (table.isConnected && sessionId === state.session?.session_id && calculator === state.ui.target.value) populateCalculatorOptions(rowFields, choices, calculator); }).catch(error => { if (table.isConnected) message(`Calculator choices could not be loaded. ${error.message}`, true); });
      }
    }
    state.ui.pagination.replaceChildren(uiButton("Previous 100", () => { state.offset = Math.max(0, state.offset - 100); renderRegister(); }), uiNode("span", "helper", "{0}–{1} of {2} matching items", [list.length ? state.offset + 1 : 0, Math.min(state.offset + 100, list.length), list.length]), uiButton("Next 100", () => { if (state.offset + 100 < list.length) state.offset += 100; renderRegister(); }));
    state.ui.tableWrap.replaceChildren(table);
    const standaloneRows = grouped.slice(state.offset, state.offset + 100).filter(item => item.purpose === "length-only");
    if (standaloneRows.length) renderStandaloneRegister(standaloneRows, state.ui.tableWrap);
    if (!list.length) state.ui.tableWrap.append(area
      ? uiNode("p", "takeoff-register-empty", "No matching surfaces. Calibrate the applicable drawing scale, then Trace surface. {0}", [window.CeasefireI18n.term(surfaceHelp)])
      : uiNode("p", "takeoff-register-empty", "No matching items. Calibrate and trace a member/run, or cite a source-stated length."));
    renderDeletedHistory();
  }
  function renderItemSettingsTools(content, item, editor) {
    editor.tools = node("section", "takeoff-settings-tools"); content.append(editor.tools);
    refreshItemSettingsTools(editor);
  }
  function refreshItemSettingsTools(editor) {
    if (!editor.tools || editor.toolsRevision === state.session.revision) return;
    const selected = settingsSelectedItems(); if (selected.length !== 1 || isCount(selected[0])) return;
    renderItemSettingsActions(editor.tools, selected[0]); editor.toolsRevision = state.session.revision;
  }
  function renderItemSettingsActions(panel, item) {
    const result = itemResult(item), area = isSurface(item);
    panel.replaceChildren();
    const sessionId = state.session?.session_id;
    const currentAction = action => async () => { await flushSettings(); requireFinishedEdits(); if (sessionId !== state.session?.session_id) throw new Error("The project changed. Choose the item again."); const current = items().find(value => value.id === item.id); if (!current) throw new Error("This item is no longer available."); return action(current); };
    if (item.purpose === "length-only") {
      panel.append(uiNode("p", "takeoff-calibration-summary", "Length: {0} m · {1}", [formatLength(result.length_m), snapshot().calibrations.find(value => value.id === item.measurement?.calibration_id)?.name || "Missing calibration"]));
      for (const issue of result.issues || []) panel.append(node("p", "takeoff-warning", issueText(issue)));
      return;
    }
    if (!item.geometry) panel.append(uiNode("p", "takeoff-warning", "Source markup is missing. You can inspect and edit this draft, but review and confirmation remain blocked."));
    if (item.mode === "duct") {
      if (item.fields.shape !== "rectangular") panel.append(uiNode("p", "takeoff-warning", "Retained {0} duct. {1}Its original shape and dimensions are preserved; this record cannot transfer to the rectangular duct calculator.", [item.fields.shape || "unspecified-shape", item.fields.diameter_mm != null ? `Original diameter: ${item.fields.diameter_mm} mm. ` : ""]));
      if (item.fields.shape == null || item.fields.shape === "") panel.append(uiButton("Use rectangular duct", currentAction(useRectangularDuct)));
    }
    const actions = node("div", "actions"); actions.append(uiButton("Delete item", currentAction(current => deleteItems([current.id]))));
    panel.append(actions); for (const issue of result.issues || []) panel.append(node("p", "takeoff-warning", issueText(issue)));
    if (!area) renderLengthAdditions(panel, item, currentAction);
    if (area) {
      const entries = item.geometry?.exclusions || [], exclusions = node("div", "takeoff-exclusions"); exclusions.append(uiNode("h3", "", "{0} EXCLUDED OPENINGS", [entries.length]));
      for (const exclusion of entries) { const entry = node("div", "takeoff-exclusion"), act = action => currentAction(current => { const retained = current.geometry?.exclusions?.find(value => value.id === exclusion.id); if (!retained) throw new Error("This exclusion is no longer available."); return action(current, retained); }); entry.append(node("p", "helper", exclusion.note), node("p", "takeoff-identity", exclusion.id), uiButton("Edit exclusion", act((current, retained) => editAreaBoundary(current, retained.id)), "text-button"), uiButton("Remove exclusion", act(removeAreaExclusion), "text-button")); exclusions.append(entry); }
      panel.append(exclusions);
    }
    for (const evidence of item.evidence || []) panel.append(button(`${documentById(evidence.document_id)?.name || "Missing source"} · p${evidence.page}${evidence.fields?.length ? " · " + evidence.fields.join(", ") : ""}: ${evidence.note}`, () => navigateDocument(evidence.document_id, evidence.page), "text-button record-title-link"));
  }
  async function useRectangularDuct(item) {
    requireFinishedEdits(); const current = currentLengthItem(item);
    if (current.mode !== "duct" || current.fields.shape != null && current.fields.shape !== "") throw new Error("Only an older duct with no recorded shape can be explicitly set to rectangular. Existing shapes are preserved.");
    await command("update_item", { item_id: current.id, changes: { fields: { shape: "rectangular" } } }, () => !!currentLengthItem(item));
  }
  function lengthSummary(item, result) {
    const format = value => Number.isFinite(value) ? `${formatLength(value)} m` : "—";
    const additions = item.length_additions || [], base = result.base_length_m ?? (additions.length ? null : result.length_m), added = result.additions_length_m ?? (additions.length ? null : 0);
    return `Base: ${format(base)} + riser/drop: ${format(added)} = ${format(result.length_m)} per ${item.mode === "steel" ? "member" : "run"} · Quantity ${item.quantity} · Total: ${format(result.total_length_m)}`;
  }
  function renderLengthAdditions(panel, item, currentAction) {
    const additions = item.length_additions || [], section = node("section", "takeoff-length-additions");
    section.append(uiNode("h3", "", "RISES / DROPS"));
    for (const addition of additions) {
      const card = node("div", "takeoff-exclusion");
      card.append(uiNode("strong", "", "{0} · {1} mm each", [addition.kind === "riser" ? "Rise" : "Drop", formatLength(addition.length_mm)]));
      if (addition.note) card.append(node("p", "helper", addition.note));
      if (addition.anchor) card.append(uiNode("p", "helper", "Control point {0}", [addition.anchor.point_index + 1]));
      const act = action => currentAction(current => { const retained = current.length_additions?.find(value => value.id === addition.id); if (!retained) throw new Error("This rise or drop is no longer available."); return action(current, retained); });
      card.append(uiButton("Edit addition", act(editLengthAddition), "text-button"), uiButton("Remove addition", act(removeLengthAddition), "text-button"));
      section.append(card);
    }
    if (!additions.length) section.append(uiNode("p", "helper", "No riser or drop lengths added."));
    panel.append(section);
  }
  function currentLengthItem(item) {
    const current = items().find(value => value.id === item.id);
    if (!current || current.version !== item.version) throw new Error("This item changed. Inspect the current item and repeat the length edit.");
    if (isArea(current.mode) || !["steel", "duct"].includes(current.mode)) throw new Error("Riser/drop additions belong to length items only.");
    return current;
  }
  function parsedLengthAddition(values, id) {
    if (!["riser", "drop"].includes(values.kind)) throw new Error("Choose Rise or Drop.");
    if (!Number.isFinite(values.length_mm) || values.length_mm <= 0) throw new Error("Enter a positive finite additional length in millimetres.");
    const doc = documentById(values.document_id);
    if (!doc || !Number.isInteger(values.page) || values.page < 1 || values.page > doc.pages.length) throw new Error("Choose an existing source document and page.");
    return { id, kind: values.kind, length_mm: values.length_mm, ...(values.note !== undefined ? { note: values.note } : {}), document_id: doc.id, page: values.page, ...(values.anchor ? { anchor: clone(values.anchor) } : {}) };
  }
  async function editLengthAddition(item, addition, reference) {
    requireFinishedEdits(); const current = currentLengthItem(item), entries = current.length_additions || [];
    if (!addition && entries.length >= 100) throw new Error("An item supports at most 100 riser/drop additions.");
    let anchor = addition?.anchor;
    if (!addition) {
      const target = pointTarget(reference);
      if (target.item.id !== current.id || reference.exclusionId || (current.geometry.kind || "polyline") !== "polyline" || current.measurement.method !== "calibrated") throw new Error("Choose a control point on a traced steel member or duct run.");
      anchor = { point_index: reference.index, point: [...target.ring.points[reference.index]] };
    }
    const values = await ask(addition ? "Edit rise / drop" : "Insert Rise / Drop", [["kind", "Type", [["riser", "Rise"], ["drop", "Drop"]], addition?.kind || "", true], ["length_mm", "Additional length (mm)", "number", addition?.length_mm ?? "", true]], `Enter the additional length for each ${item.mode === "steel" ? "member" : "run"} (quantity ${item.quantity}). The drawing reference is retained automatically. This makes the item unconfirmed; Undo restores the previous edit.`, addition ? "Apply length" : "Add length");
    if (!values) return; currentLengthItem(item);
    if (reference) pointTarget(reference);
    const next = parsedLengthAddition({ ...values, document_id: addition?.document_id || current.geometry.document_id, page: addition?.page || current.geometry.page, ...(addition?.note !== undefined ? { note: addition.note } : {}), anchor }, addition?.id || uuid());
    await command("update_item", { item_id: item.id, changes: { length_additions: addition ? entries.map(value => value.id === addition.id ? next : value) : [...entries, next] } }, () => { currentLengthItem(item); if (reference) pointTarget(reference); return true; });
    state.controlPoint = null; state.controlMenu = false; renderOverlay();
  }
  async function removeLengthAddition(item, addition) {
    requireFinishedEdits(); const current = currentLengthItem(item);
    if (!await confirm("Remove riser / drop?", `${addition.kind === "riser" ? "Riser" : "Drop"}: ${addition.length_mm} mm per ${item.mode === "steel" ? "member" : "run"}. The item becomes unconfirmed and its calculated length decreases. Undo can restore this addition.`, "Remove addition")) return;
    await command("update_item", { item_id: item.id, changes: { length_additions: (current.length_additions || []).filter(value => value.id !== addition.id) } }, () => !!currentLengthItem(item));
  }
  function itemCalibrations(item) {
    if (!item.geometry) throw new Error("Attach source geometry before selecting its calibration.");
    const all = snapshot().calibrations, superseded = new Set(all.map(value => value.supersedes_id).filter(Boolean));
    return all.filter(value => value.document_id === item.geometry.document_id && value.page === item.geometry.page && !value.deleted && !superseded.has(value.id));
  }
  async function changeLength(item) {
    if (item.purpose === "count-only") throw new Error("Count-only items derive their quantity from markers and have no length basis.");
    if (isCount(item)) return changeCountLength(item);
    if (item.purpose === "length-only") {
      const sessionId = state.session?.session_id, geometry = JSON.stringify(item.geometry), version = item.version;
      const current = () => {
        requireFinishedEdits();
        if (sessionId !== state.session?.session_id) throw new Error("The project changed. Choose the measurement again.");
        const retained = items().find(value => value.id === item.id);
        if (!retained || retained.purpose !== "length-only" || retained.version !== version || JSON.stringify(retained.geometry) !== geometry) throw new Error("This measurement changed. Inspect it and choose its calibration again.");
        return retained;
      };
      const retained = current(), calibrations = itemCalibrations(retained);
      if (!calibrations.length) throw new Error("Create a current calibration on this measurement's source page first.");
      const selected = calibrations.some(value => value.id === retained.measurement?.calibration_id) ? retained.measurement.calibration_id : "";
      const data = await ask("Change length calibration", [["calibration_id", "Source page calibration", calibrations.map(value => [value.id, value.name]), selected, true]], "The existing source line and item identity are retained. Its length is recalculated from this source-page scale and confirmation is cleared.", "Apply calibration");
      if (!data) return;
      const validate = () => { if (!itemCalibrations(current()).some(value => value.id === data.calibration_id)) throw new Error("Choose a current calibration on this measurement's source page."); return true; };
      validate();
      await command("update_item", { item_id: retained.id, changes: { measurement: { method: "calibrated", calibration_id: data.calibration_id } } }, validate);
      return;
    }
    requireFinishedEdits(); const calibrations = itemCalibrations(item), current = calibrations.some(value => value.id === item.measurement?.calibration_id) ? item.measurement.calibration_id : "";
    const data = await ask("Change length basis", [["method", "Length basis", ["calibrated", "cited"], item.measurement?.method, true], ["calibration_id", "Page calibration (for measured geometry)", calibrations.map(value => [value.id, value.name]), current], ["length_m", "Cited length (metres)", "number", item.measurement?.length_m || ""], ["citation", "Source citation", "textarea", item.measurement?.citation || ""]], "This makes the item unconfirmed. Only current calibrations on this item's source page are available. A cited region cannot become a measured run: re-trace its geometry first.");
    if (!data) return;
    if (data.method === "calibrated" && item.measurement?.method === "cited") throw new Error("Re-trace this object's actual geometry before using a calibration.");
    if (data.method === "calibrated" && !calibrations.some(value => value.id === data.calibration_id)) throw new Error("Choose a current calibration on this item's source page.");
    const measurement = data.method === "calibrated" ? { method: "calibrated", calibration_id: data.calibration_id } : { method: "cited", length_m: data.length_m, citation: data.citation };
    await command("update_item", { item_id: item.id, changes: { measurement } });
  }
  async function changeAreaCalibration(item) {
    requireFinishedEdits(); const calibrations = itemCalibrations(item), current = calibrations.some(value => value.id === item.measurement?.calibration_id) ? item.measurement.calibration_id : "";
    const changed = await ask("Change surface calibration", [["calibration_id", "Surface page calibration", calibrations.map(value => [value.id, value.name]), current, true]], "This applies one current source-page scale to the complete surface and all its exclusions. Areas are recalculated by the server and the item becomes unconfirmed. Historical calibration revisions remain retained in project evidence.", "Apply calibration");
    if (!changed) return;
    if (!calibrations.some(value => value.id === changed.calibration_id)) throw new Error("Choose a current calibration on this item's source page.");
    await command("update_item", { item_id: item.id, changes: { measurement: { method: "calibrated", calibration_id: changed.calibration_id } } });
  }
  async function retrace(item) { if (isCount(item)) throw new Error("Count markers retain manually entered lengths. Start a new count for different source evidence."); if (!await discardEditor()) return; await selectItem(item.id); if (!state.calibration) { state.calibration = item.measurement?.calibration_id || ""; renderCalibrations(); } if (!state.calibration) throw new Error("Choose a calibration before re-tracing this item."); setTool(isSurface(item) ? "polygon" : "trace", { retraceId: item.id }); message(`Trace the replacement geometry, then double-click the final point or press Enter. The same item ID is retained and its confirmation is invalidated.${isSurface(item) ? " Existing exclusions keep their source coordinates and must still lie strictly inside the new boundary." : ""}`); }
  async function replaceSource(item) {
    if (isCount(item)) throw new Error("Start a new count on the replacement source page.");
    requireFinishedEdits(); if (!state.viewport) throw new Error("Open the revised source document page first.");
    if (isSurface(item) && item.geometry?.exclusions.length && (item.geometry.document_id !== state.document || item.geometry.page !== state.page)) throw new Error("Remove the existing exclusions before moving this surface to a revised source page. Exclusion coordinates cannot be mapped between drawings automatically; the old boundaries remain in audit history.");
    const choice = await ask("Replace this object's primary source", [["method", isSurface(item) ? "Replacement surface basis" : "Replacement length basis", isSurface(item) ? ["calibrated"] : ["calibrated", "cited"], "", true]], `The current page is ${currentDocument().name}, page ${state.page}. The same physical item ID is retained; its old references remain in evidence and history. The new geometry and measurement will invalidate review, confirmation and linked transfers. Upload revised drawings as new documents first.`, "Mark replacement source");
    if (!choice) return; if (choice.method === "calibrated" && !state.calibration) throw new Error("Select a calibration on the replacement page first.");
    setTool(isSurface(item) ? "polygon" : choice.method === "calibrated" ? "trace" : "cite", { retraceId: item.id });
  }
  async function addEvidence(item) { requireFinishedEdits(); const data = await ask("Link supporting source evidence", [["document_id", "Source document", documents().map(value => [value.id, value.name]), state.document, true], ["page", "Page", "number", state.page, true], ["field", "Source field (blank applies to the whole object)", [["quantity", "Physical quantity"], ...(isSurface(item) ? [["net_area_m2", "Surface area basis"]] : [["length_m", "Length basis"]]), ...fields[item.mode].map(value => [value[0], value[1]])], ""], ["note", "Evidence note / exact reference", "textarea", "", true]], "Supporting evidence does not create another physical object or add quantities. Use the cited page to corroborate this object's fields."); if (data) await command("update_item", { item_id: item.id, changes: { evidence: [...item.evidence, { document_id: data.document_id, page: data.page, note: data.note, ...(data.field ? { fields: data.field === "duct_size" ? ["width_mm", "height_mm"] : [data.field] } : {}) }] } }); }
  async function bulkEdit() { requireFinishedEdits(); const selected = settingsSelectedItems(); if (!selected.length) return; const key = state.ui.bulkField.value; if (key === "quantity" && selected.some(isCount)) throw new Error("Count quantities come from markers and cannot be edited manually."); if (isArea() && key === "quantity") throw new Error("Each surface is one physical object. Create separate evidenced items for other surfaces."); const definition = bulkSelectionFields(selected).find(value => value[0] === key); if (!definition) throw new Error("Choose a bulk edit field supported by every selected item."); const raw = state.ui.bulkValue.value.trim(), dimensions = key === "duct_size" ? parseDuctSize(raw) : null, value = definition[2] === "number" || numericOptionFields.has(key) ? raw === "" ? null : Number(raw) : raw; if (typeof value === "number" && !Number.isFinite(value)) throw new Error("Enter a finite number."); if (!await confirm(`Change ${selected.length} items?`, `${definition[1]} will become ${raw || "blank"} for all selected items, including filtered-out selections. Review and confirmation are invalidated. Undo can restore this edit.`, "Apply bulk change")) return; await command("bulk_update", { item_ids: selected.map(item => item.id), changes: key === "quantity" ? { quantity: value } : { fields: dimensions || { [key]: value } } }); }
  async function selectedCommand(op) { await flushSettings(); requireFinishedEdits(); const selected = selectedItems(); if (!selected.length) throw new Error("Select at least one item."); await command(op, { item_ids: selected.map(item => item.id) }); }
  async function confirmSelected() {
    await flushSettings();
    requireFinishedEdits();
    const selected = selectedItems();
    if (!selected.length) throw new Error("Select items to confirm.");
    const detail = isArea() ? "Inspect the original true-surface view, every boundary and excluded opening, calibration, gross/excluded/net m², substrate, treatment and fire rating. A wall footprint never establishes wall-face area; no second face or height is inferred. Confirmation permits register export only and does not certify technical suitability." : "";
    if (await confirm(`Confirm ${selected.length} items?`, detail, "Confirm items")) {
      await selectedCommand("confirm_items");
    }
  }
  async function deleteSelected() { requireFinishedEdits(); const selected = selectedItems(); if (!selected.length) return; return deleteItems(selected.map(item => item.id), { title: `Delete ${selected.length} objects?`, action: "Delete objects" }); }
  function uncertainLinkedOutcome(error) { return error instanceof TypeError || error.uncertainOutcome === true; }
  function requireSettledLinkedChange() {
    if (state.linkedRecovery) throw new Error("Recover the pending linked change to finish the current takeoff operation before editing, saving or replacing the project.");
  }
  function finishLinkedOperation(pending, reply) {
    if (pending.sessionId !== state.session?.session_id) throw new Error("The project changed while applying the linked operation.");
    const restored = reply?.snapshot;
    if (!restored || reply.session_id !== pending.sessionId || reply.revision !== pending.payload.expected_revision + 1 ||
        restored.revision !== reply.revision || restored.project_id !== snapshot().project_id || restored.version !== snapshot().version ||
        ![1, 2].includes(restored.version) || typeof restored.audit_head !== "string" ||
        !["items", "documents", "calibrations", "transfers"].every(key => Array.isArray(restored[key])) ||
        !Array.isArray(reply.item_results) || !Array.isArray(reply.issues) ||
        restored.items.some(item => !item?.id || !item.fields || !Array.isArray(item.evidence)) ||
        restored.documents.some(doc => !doc?.id || !Array.isArray(doc.pages)) ||
        reply.item_results.some(result => !result?.id)) throw new Error("The linked edit response is incomplete.");
    if (!pending.calculatorsApplied) {
      if (pending.type === "library") window.CeasefirePenetrations.applyTakeoffSchedule(reply.penetration, pending.reservation);
      else if (pending.type === "calculator-transfer") window.CeasefireCalculators.applyTakeoffTarget(pending.calculatorId, reply.transfer, pending.reservation);
      else if (pending.type !== "calculator-refresh") window.CeasefireCalculators.applyTakeoffTargets(reply.calculators, pending.reservation);
      pending.calculatorsApplied = true;
    }
    accept(reply); renderData();
  }
  function releaseLinkedOperation(pending) {
    if (pending.reservation) { if (pending.type === "library") window.CeasefirePenetrations.releaseTakeoffSchedule(pending.reservation); else window.CeasefireCalculators.releaseTakeoffTarget(pending.reservation); }
    for (const [control, disabled] of pending.lockedControls) if (control.isConnected !== false) control.disabled = disabled;
    working(false);
  }
  async function recoverLinkedOperation() {
    const pending = state.linkedRecovery;
    if (!pending || pending.retrying) return;
    pending.retrying = true;
    try {
      const reply = await api(`/sessions/${pending.sessionId}/${pending.endpoint}`, pending.payload);
      finishLinkedOperation(pending, reply); releaseLinkedOperation(pending); state.linkedRecovery = null;
      message("The linked change is complete. The takeoff and its schedule rows are in sync.");
    } catch (error) {
      message(`The linked change still needs a response. Keep this page open and retry when the connection is available. ${error.message}`, true);
    } finally { pending.retrying = false; }
  }
  async function previewLibraryLink(values) {
    const sessionId = state.session?.session_id, revision = state.session?.revision, scope = state.physicalScope;
    const capture = await window.CeasefirePenetrations.captureTakeoffSchedule();
    if (sessionId !== state.session?.session_id || revision !== state.session?.revision || scope !== state.physicalScope) throw new Error("The project changed while preparing the library link. Review it again.");
    const reply = await physicalRequest("library/preview", { ...values, draft: capture.draft, configuration: capture.configuration }, { sessionId, expected: revision });
    if (sessionId !== state.session?.session_id || revision !== state.session?.revision || scope !== state.physicalScope) throw new Error("The project changed during library review. Review the current link again.");
    state.libraryPreviews ||= new Map();
    state.libraryPreviews.set(reply.preview_id, { capture, sessionId, revision, scope });
    while (state.libraryPreviews.size > 20) state.libraryPreviews.delete(state.libraryPreviews.keys().next().value);
    return reply;
  }
  function applyLibraryLink(previewId) {
    return applyLibraryOperation(state.libraryPreviews?.get(previewId), "library/apply", { preview_id: previewId });
  }
  async function transferConfirmedLibraryRegister(scope) {
    const sessionId = state.session?.session_id, revision = state.session?.revision;
    if (scope !== state.physicalScope) throw new Error("Select the current physical register again.");
    const capture = await window.CeasefirePenetrations.captureTakeoffSchedule();
    return applyLibraryOperation({ capture, sessionId, revision, scope }, "library/transfer-confirmed", { scope });
  }
  async function removeUnconfirmedLibraryRegister(scope, entity_ids) {
    const sessionId = state.session?.session_id, revision = state.session?.revision;
    if (scope !== state.physicalScope) throw new Error("Select the current physical register again.");
    const capture = await window.CeasefirePenetrations.captureTakeoffSchedule();
    return applyLibraryOperation({ capture, sessionId, revision, scope }, "library/remove-unconfirmed", { scope, entity_ids });
  }
  function applyLibraryOperation(preview, endpoint, values) {
    const task = state.queue.then(async () => {
      if (!preview || preview.sessionId !== state.session?.session_id || preview.revision !== state.session?.revision || preview.scope !== state.physicalScope) throw new Error("The project or library link changed. Review it again.");
      if (state.formDirty || state.settingsDirty || state.gesture || state.points.length || state.pendingViewport || state.linkedRecovery) throw new Error("Finish the current edits before confirming the library link.");
      const bridge = window.CeasefirePenetrations;
      const pending = { type: "library", sessionId: preview.sessionId, endpoint, reservation: null, lockedControls: [],
        payload: { expected_revision: preview.revision, request_id: uuid(), ...values, draft: preview.capture.draft, configuration: preview.capture.configuration } };
      try {
        pending.reservation = bridge.reserveTakeoffSchedule(preview.capture);
        working(true);
        pending.lockedControls = workspaceControls("input,select,textarea,button").map(control => [control, control.disabled]);
        for (const [control] of pending.lockedControls) control.disabled = true;
        let reply;
        try { reply = await api(`/sessions/${pending.sessionId}/${pending.endpoint}`, pending.payload); }
        catch (error) {
          if (!uncertainLinkedOutcome(error)) throw error;
          try { reply = await api(`/sessions/${pending.sessionId}/${pending.endpoint}`, pending.payload); }
          catch { state.linkedRecovery = pending; throw new Error("The confirmed link needs a response. Keep this page open and choose Retry linked change."); }
        }
        pending.responseReceived = true;
        try { finishLinkedOperation(pending, reply); }
        catch (error) { state.linkedRecovery = pending; throw new Error(`The library link response needs recovery. Keep this page open and choose Retry linked change. ${error.message}`); }
        return { ...reply, snapshot: physicalSnapshot(reply.snapshot) };
      } finally {
        if (!state.linkedRecovery) {
          try { releaseLinkedOperation(pending); }
          catch (error) {
            if (pending.responseReceived) state.linkedRecovery = pending;
            throw error;
          }
        }
      }
    });
    state.queue = task.catch(() => {}); return task;
  }
  function linkedCalculatorOperation(endpoint, calculatorIds, values = {}, guard) {
    const sessionId = state.session?.session_id, revision = state.session?.revision;
    const task = state.queue.then(async () => {
      requireFinishedEdits();
      if (sessionId !== state.session?.session_id || revision !== state.session?.revision) throw new Error("The takeoff changed. Review the current item and repeat this action.");
      if (guard && !guard()) return null;
      working(true); let reservation;
      const lockedControls = workspaceControls("input,select,textarea,button").map(control => [control, control.disabled]);
      for (const [control] of lockedControls) control.disabled = true;
      let pending;
      try {
        const bridge = window.CeasefireCalculators, captured = await bridge.captureTakeoffTargets(calculatorIds);
        if (sessionId !== state.session?.session_id || revision !== state.session?.revision) throw new Error("The project changed before linked deletion. No calculator rows were changed.");
        requireFinishedEdits();
        if (guard && !guard()) return null;
        reservation = bridge.reserveTakeoffTargets(calculatorIds, captured.fingerprint);
        const payload = { expected_revision: revision, request_id: uuid(), calculators: captured.calculators, ...values };
        pending = { sessionId, endpoint, payload, reservation, lockedControls };
        let reply;
        try { reply = await api(`/sessions/${sessionId}/${endpoint}`, payload); }
        catch (error) {
          // The same request identity recovers a committed response after a
          // connection failure. It cannot perform the deletion twice.
          if (!uncertainLinkedOutcome(error)) throw error;
          try { reply = await api(`/sessions/${sessionId}/${endpoint}`, payload); }
          catch (retryError) {
            // Keep the exact request and calculator lease until its outcome is
            // recovered. Neither side may be edited or saved independently.
            state.linkedRecovery = pending;
            throw new Error("The linked change needs a response. Keep this page open and choose Retry linked change when the connection is available.");
          }
        }
        try { finishLinkedOperation(pending, reply); }
        catch (error) {
          state.linkedRecovery = pending;
          throw new Error(`The linked response could not be applied. Keep this page open and choose Retry linked change. ${error.message}`);
        }
        return reply;
      } finally {
        if (!state.linkedRecovery) releaseLinkedOperation({ reservation, lockedControls });
      }
    });
    state.queue = task.catch(() => {}); return task;
  }
  async function deleteItems(ids, options = {}) {
    options.guard?.();
    await flushSettings();
    options.guard?.();
    requireFinishedEdits();
    if (state.busy || state.modal) throw new Error("Finish the current operation before deleting an item.");
    const selected = ids.map(id => items().find(item => item.id === id));
    if (!selected.length || selected.some(item => !item)) throw new Error("Choose existing takeoff items to delete.");
    const sessionId = state.session.session_id, revision = state.session.revision;
    const bindings = (snapshot().transfers || []).filter(binding => ids.includes(binding.item_id));
    const calculators = [...new Set(bindings.map(binding => binding.calculator_id))];
    const detail = `Delete ${selected.map(item => item.fields.mark || item.id).join(", ")}? ${bindings.length ? `This also removes ${bindings.length} linked schedule row${bindings.length === 1 ? "" : "s"}. A manually changed linked row blocks deletion so it can be reviewed first.` : "There are no linked schedule rows."} Source documents are retained. Undo last edit restores the item${bindings.length ? " and linked rows" : ""}.`;
    if (!await confirm(options.title || (selected.length === 1 ? "Delete item?" : `Delete ${selected.length} items?`), detail, options.action || "Delete item")) return;
    const guard = () => {
      requireFinishedEdits();
      if (sessionId !== state.session?.session_id || revision !== state.session.revision) throw new Error("The takeoff changed during deletion review. Review it again.");
      return options.guard ? options.guard() : true;
    };
    guard();
    if (calculators.length) await linkedCalculatorOperation("linked-delete", calculators, { item_ids: ids }, guard);
    else await command("delete_items", { item_ids: ids }, guard);
    state.markupMenu = null; state.controlPoint = null; state.controlMenu = false; renderSelection();
    message(`Item${selected.length === 1 ? "" : "s"} deleted${bindings.length ? " with the linked schedule rows" : ""}. Undo last edit restores ${bindings.length ? "both" : "the takeoff"}.`);
  }
  async function undoLastEdit() {
    await flushSettings();
    requireFinishedEdits();
    if (state.busy || state.modal) throw new Error("Finish the current operation before undoing an edit.");
    const linked = state.session?.linked_undo;
    if (!linked) return command("undo");
    const reply = await linkedCalculatorOperation("linked-undo", linked.calculator_ids);
    message("Deleted takeoff items and their linked schedule rows restored. Unrelated calculator edits were preserved."); return reply;
  }
  async function splitSelected() {
    if (isArea()) throw new Error("Surface splitting is unavailable. Group separate physical surfaces without changing their identities.");
    requireFinishedEdits(); const selected = selectedItems(); if (selected.length !== 1) throw new Error("Select one repeated steel group or calibrated duct run to split.");
    const item = selected[0];
    if (item.mode === "steel") {
      if (!Number.isInteger(item.quantity) || item.quantity < 2) throw new Error("A steel split requires at least two explicitly counted physical members.");
      const data = await ask("Partition repeated steel members", [["first_quantity", "Physical members in the first group", "number", 1, true]], `${item.quantity} physical members will be divided into two groups. Each member keeps its original identity, per-member length, drawing geometry and evidence. This does not cut a member or infer new quantities. Both groups require review again.`, "Partition members");
      if (!data) return;
      if (!Number.isInteger(data.first_quantity) || data.first_quantity <= 0 || data.first_quantity >= item.quantity) throw new Error(`Enter a whole number from 1 to ${item.quantity - 1}.`);
      await command("split_steel_group", { item_id: item.id, quantities: [data.first_quantity, item.quantity - data.first_quantity] }); return;
    }
    if (item.quantity !== 1 || item.measurement?.method !== "calibrated") throw new Error("Duct splitting requires one individually traced run. Cited source lengths need individually evidenced replacements.");
    const data = await ask("Split this physical run", [["percentage", "Split position (% of traced length)", "number", 50, true]], "Use a real branch or change of dimensions, orientation or system. Two new IDs replace this item and require review.", "Split run"); if (!data) return;
    const parts = G.split(item.geometry.points, data.percentage / 100).map(points => ({ mode: item.mode, geometry: { ...item.geometry, points }, measurement: clone(item.measurement), quantity: item.quantity, fields: clone(item.fields), evidence: clone(item.evidence) })); await command("split_item", { item_id: item.id, parts });
  }
  async function mergeSelected() {
    if (isArea()) throw new Error("Surface merging is unavailable. Group separate physical surfaces without changing their identities.");
    requireFinishedEdits(); const selected = selectedItems();
    if (selected.length >= 2 && selected.every(item => item.mode === "steel")) {
      if (await confirm("Merge repeated-member groups?", "Only groups with identical fields, per-member length basis and source geometry can be combined. Every physical member identity and evidence reference is retained. This does not join geometric segments. The combined group requires review again.", "Merge steel groups")) await command("merge_steel_groups", { item_ids: selected.map(item => item.id) });
      return;
    }
    if (selected.length !== 2) throw new Error("Select compatible steel groups or exactly two adjoining segments of one duct run.");
    const [a, b] = selected; if (a.mode !== "duct" || a.quantity !== 1 || b.quantity !== 1) throw new Error("Duct merging applies only to segments of one individual run. Use Group for separate objects.");
    if (a.measurement.method !== "calibrated" || b.measurement.method !== "calibrated" || a.measurement.calibration_id !== b.measurement.calibration_id || a.geometry.document_id !== b.geometry.document_id || a.geometry.page !== b.geometry.page) throw new Error("Merge requires two calibrated segments on the same page and calibration.");
    const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.001; let left = clone(a.geometry.points), right = clone(b.geometry.points); if (same(left[0], right[0])) left.reverse(); else if (same(left[0], right[right.length - 1])) { left.reverse(); right.reverse(); } else if (same(left[left.length - 1], right[right.length - 1])) right.reverse();
    if (!same(left[left.length - 1], right[0])) throw new Error("Segments must share an endpoint; merging must not invent connecting geometry.");
    if (!await confirm("Merge one physical object?", "Only use this when both segments are genuinely the same object with matching size, system and physical quantity. Grouping is the correct choice for separate objects. The replacement gets a new ID and requires review.", "Merge segments")) return;
    await command("merge_items", { item_ids: selected.map(item => item.id), item: { mode: a.mode, geometry: { ...a.geometry, points: [...left, ...right.slice(1)] }, measurement: clone(a.measurement), quantity: a.quantity, fields: clone(a.fields), evidence: [...a.evidence, ...b.evidence] } });
  }
  async function removeDocument() { requireFinishedEdits(); const doc = currentDocument(); if (!doc) return; if (await confirm(`Remove ${doc.name}?`, "A source document cannot be removed while takeoff objects depend on it. Original evidence remains recoverable through project history.", "Remove document")) { await command("delete_document", { document_id: doc.id }); await renderPage(); } }
  async function upload(files) {
    if (!files.length || state.busy) return;
    if (state.modal || state.countFinishing) throw new Error("Finish the current takeoff operation before uploading PDFs.");
    await state.physicalUI?.completePendingEdits?.(); await flushSettings(); requireFinishedEdits();
    await ensureSession(); if (files.length + documents().length > 100) throw new Error("A project supports up to 100 PDFs.");
    const sessionId = state.session.session_id; working(true); let done = 0, uploadedDocument = null;
    try {
      for (const file of files) {
        if (!/\.pdf$/i.test(file.name) || !file.size || file.size > 250 * 1024 * 1024) throw new Error(`${file.name}: choose a PDF of at most 250 MiB.`);
        if (sessionId !== state.session?.session_id) throw new Error("The project changed during upload.");
        const initialized = await api(`/sessions/${sessionId}/uploads`, { filename: file.name, size: file.size }); const uploadId = initialized.upload_id;
        if (!uploadId) throw new Error("The server did not create an upload session.");
        for (let offset = 0; offset < file.size; offset += 8 * 1024 * 1024) {
          setProgress(`Uploading ${file.name}: ${Math.round(offset / file.size * 100)}% (${done + 1}/${files.length})`);
          const response = await fetch(`/api/takeoffs/sessions/${sessionId}/uploads/${uploadId}?offset=${offset}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file.slice(offset, offset + 8 * 1024 * 1024) });
          if (!response.ok) { const error = await response.json(); throw new Error(error.error || "Upload chunk failed."); }
        }
        setProgress(`Checking original PDF and page metadata: ${file.name}…`);
        const before = new Set(documents().map(doc => doc.id));
        const reply = await api(`/sessions/${sessionId}/uploads/${uploadId}/complete`, { expected_revision: state.session.revision }); accept(reply); done++; uploadedDocument ||= documents().find(doc => !before.has(doc.id))?.id; renderData();
      }
      message(`${done} original PDF${done === 1 ? "" : "s"} retained. Save the project to preserve its document bundle.`);
    } catch (error) { throw new Error(`${done ? `${done} PDF(s) imported before this failure. ` : ""}${error.message}`); }
    finally {
      if (uploadedDocument && sessionId === state.session?.session_id) { state.document = uploadedDocument; state.page = 1; state.calibration = ""; }
      working(false); renderData(); if (state.document) await fitPage();
    }
  }
  function drawingSearchVisible() { return state.active && !!state.ui && !state.ui.root.closest("[hidden]"); }
  function drawingSearchContext() {
    const doc = currentDocument();
    return { enabled: drawingSearchVisible(), mode: state.mode === "physical" ? state.physicalScope : state.mode,
      canCreateCallouts: state.mode === "physical" && state.physicalScope === "service_plans",
      busy: state.busy || state.modal, session_id: state.session?.session_id, project_id: snapshot()?.project_id, revision: state.session?.revision,
      document_id: doc?.id, document_sha256: doc?.sha256, page: state.page,
      documents: documents().map(value => ({ id: value.id, sha256: value.sha256, name: value.name, pages: value.pages.map(page => page.page) })) };
  }
  async function renderOriginalSearchPage(documentId, pageNumber, { signal, maxPixels = 2400000 } = {}) {
    const sessionId = state.session?.session_id, source = documentById(documentId), hash = source?.sha256;
    if (!source || !Number.isInteger(pageNumber) || !source.pages.some(page => page.page === pageNumber) || !Number.isFinite(maxPixels) || maxPixels < 20000 || maxPixels > 2400000) throw new Error("Choose a retained source page for Visual Search.");
    const current = () => { if (signal?.aborted) throw new DOMException("Visual Search cancelled.", "AbortError"); if (state.session?.session_id !== sessionId || documentById(documentId)?.sha256 !== hash) throw new Error("The source changed during Visual Search."); };
    current(); const pdf = await pdfDocument(documentId), page = await pdfPage(pdf, documentId, pageNumber, sessionId); current();
    const natural = page.getViewport({ scale: 1, rotation: 0 });
    if (![natural.width, natural.height].every(value => Number.isFinite(value) && value > 0)) throw new Error("The source page dimensions are invalid.");
    const scale = Math.min(2.5, 8192 / Math.max(natural.width, natural.height), Math.sqrt((maxPixels - 10000) / (natural.width * natural.height)));
    const viewport = page.getViewport({ scale, rotation: 0 }), canvas = node("canvas"); canvas.width = Math.max(1, Math.ceil(viewport.width)); canvas.height = Math.max(1, Math.ceil(viewport.height));
    if (canvas.width * canvas.height > maxPixels) throw new Error("The source page exceeds the bounded Visual Search render.");
    const task = page.render({ canvasContext: canvas.getContext("2d"), viewport }), stop = () => task.cancel(); signal?.addEventListener("abort", stop, { once: true });
    try { await boundedPdf(task.promise, "Rendering original page for Visual Search", stop); current(); return { canvas, viewport: { width: viewport.width, height: viewport.height, transform: [...viewport.transform] } }; }
    finally { signal?.removeEventListener("abort", stop); }
  }
  async function selectVisualSample() {
    if (state.busy || state.modal) throw new Error("Finish the current operation before selecting a Visual Search example.");
    await state.physicalUI?.completePendingEdits?.(); requireFinishedEdits();
    if (!drawingSearchContext().enabled || !state.viewport || state.displayKey !== pageDisplayKey()) throw new Error("Open a drawing before selecting an example.");
    state.visualSample?.cancel(); cancelTrace();
    const key = pageDisplayKey(), source = currentDocument(), page = state.page, viewport = state.viewport, layer = node("div", "takeoff-visual-selection"), box = node("div", "takeoff-visual-selection-box");
    layer.setAttribute("role", "region"); window.CeasefireI18n.attr(layer, "aria-label", "Drag a rectangle around one symbol. Press Escape to cancel."); layer.tabIndex = 0; layer.append(box); state.ui.pageWrap.append(layer); layer.focus(); setProgress("Drag a rectangle around one symbol. Press Escape to cancel.");
    return new Promise(resolve => {
      let start = null, pointerId = null, settled = false;
      const position = event => { const rect = layer.getBoundingClientRect(); return [Math.max(0, Math.min(rect.width, event.clientX - rect.left)) * viewport.width / rect.width, Math.max(0, Math.min(rect.height, event.clientY - rect.top)) * viewport.height / rect.height]; };
      const finish = result => { if (settled) return; settled = true; layer.remove(); if (state.visualSample?.key === key) state.visualSample = null; resolve(result); };
      state.visualSample = { key, cancel: () => finish(null) };
      layer.addEventListener("keydown", event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(null); } });
      layer.addEventListener("pointerdown", event => { event.stopPropagation(); event.preventDefault(); if (event.button !== 0 || start) return; start = position(event); pointerId = event.pointerId; layer.setPointerCapture(pointerId); });
      layer.addEventListener("pointermove", event => { event.stopPropagation(); if (!start || event.pointerId !== pointerId) return; const end = position(event); box.style.left = `${Math.min(start[0], end[0]) / viewport.width * 100}%`; box.style.top = `${Math.min(start[1], end[1]) / viewport.height * 100}%`; box.style.width = `${Math.abs(end[0] - start[0]) / viewport.width * 100}%`; box.style.height = `${Math.abs(end[1] - start[1]) / viewport.height * 100}%`; });
      layer.addEventListener("pointerup", event => { event.stopPropagation(); if (!start || event.pointerId !== pointerId) return; if (key !== pageDisplayKey() || source.sha256 !== currentDocument()?.sha256) { finish(null); return; } const end = position(event), x0 = Math.min(start[0], end[0]), y0 = Math.min(start[1], end[1]), x1 = Math.max(start[0], end[0]), y1 = Math.max(start[1], end[1]); if (x1 - x0 < 8 || y1 - y0 < 8) { setProgress("Select an example at least eight screen pixels wide and high."); finish(null); return; } finish({ document_id: source.id, document_sha256: source.sha256, page, region: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(point => G.inverse(point, viewport.transform)) }); });
      layer.addEventListener("pointercancel", () => finish(null));
    });
  }
  function installDrawingSearchTools(searchControls) {
    state.ocrLayer = window.CeasefireTakeoffOcrLayer?.create({
      getContext: () => { const source = currentDocument(); return drawingSearchVisible() && source && state.viewport && state.displayKey === pageDisplayKey() ? { sessionId: state.session?.session_id, documentId: source.id, sha256: source.sha256, pageNumber: state.page, host: state.ui.pageWrap, viewport: state.viewport, sourcePage: state.displayPage, tool: state.tool } : null; },
      getPages: async scope => { const sessionId = state.session?.session_id, selected = scope === "all" ? documents() : [currentDocument()].filter(Boolean); return selected.flatMap(source => source.pages.filter(metadata => scope !== "page" || metadata.page === state.page).map(metadata => ({ documentId: source.id, sha256: source.sha256, name: source.name, pageNumber: metadata.page, load: async () => { if (state.session?.session_id !== sessionId || documentById(source.id)?.sha256 !== source.sha256) throw new Error("The source changed during OCR."); return pdfPage(await pdfDocument(source.id), source.id, metadata.page, sessionId); } }))); },
      setProgress,
      onResult: async () => { await state.ocrLayer?.render(); cancelSearch(false); pdfTextProgress(); },
    });
    const openOcr = () => { requireFinishedEdits(); cancelSearch(false); state.visualSearch?.close(); return state.ocrLayer?.open(); };
    if (state.ocrLayer) { state.ui.ocrButton = uiButton("OCR", openOcr); searchControls.append(state.ui.ocrButton); }
    state.visualSearch = window.CeasefireTakeoffVisualSearch?.mount(searchControls, {
      context: drawingSearchContext, selectSample: selectVisualSample, render: renderOriginalSearchPage,
      iconButton: (label, action, icon) => uiButton(label, action, "button secondary", icon),
      focus: focusVisualSearchHit,
      create: async (kind, hits) => { requireFinishedEdits(); ensurePhysicalUI(); return state.physicalUI.createFromVisualSearch(kind, hits); }, notify: message,
    });
    document.addEventListener("keydown", event => { if (drawingSearchVisible() && (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "o") { event.preventDefault(); event.stopPropagation(); void safely(openOcr); } }, { capture: true });
    if (typeof MutationObserver === "function") new MutationObserver(() => { if (!drawingSearchVisible()) { state.visualSample?.cancel(); state.visualSearch?.close(); state.ocrLayer?.close(); } }).observe($("view-takeoffs") || state.ui.root, { attributes: true, attributeFilter: ["hidden"] });
  }
  async function focusVisualSearchHit(hit) {
    requireFinishedEdits();
    if (state.busy || state.modal || !drawingSearchContext().enabled) throw new Error("Open a drawing and finish the current operation before viewing a match.");
    if (documentById(hit.document_id)?.sha256 !== hit.document_sha256) throw new Error("The source for this result has changed.");
    const generation = state.visualFocusGeneration = (state.visualFocusGeneration || 0) + 1, sessionId = state.session?.session_id, projectId = snapshot()?.project_id;
    state.document = hit.document_id; state.page = hit.page;
    const displayKey = pageDisplayKey(), fitted = await fitPage();
    if (!fitted || generation !== state.visualFocusGeneration || sessionId !== state.session?.session_id || projectId !== snapshot()?.project_id || !drawingSearchContext().enabled || state.busy || state.modal || !state.viewport ||
        state.document !== hit.document_id || state.page !== hit.page || documentById(hit.document_id)?.sha256 !== hit.document_sha256 || displayKey !== pageDisplayKey() || state.displayKey !== displayKey || fitted.displayKey !== displayKey || fitted.renderId !== state.renderId || fitted.fitId !== state.fitId) return;
    await focusSearchRegion(hit.region, () => generation === state.visualFocusGeneration && sessionId === state.session?.session_id && projectId === snapshot()?.project_id && drawingSearchContext().enabled && !state.busy && !state.modal && fitted.fitId === state.fitId && displayKey === pageDisplayKey() && state.displayKey === displayKey && state.document === hit.document_id && state.page === hit.page && documentById(hit.document_id)?.sha256 === hit.document_sha256);
  }
  async function focusSearchRegion(points, current) {
    if (!current() || !state.viewport || !Array.isArray(points) || !points.length || points.some(point => !Array.isArray(point) || point.length !== 2 || !point.every(Number.isFinite))) return;
    const viewer = state.ui.viewport, initial = G.bounds(points.map(point => G.transform(point, state.viewport.transform)));
    const availableWidth = Math.max(120, viewer.clientWidth - 160), availableHeight = Math.max(120, viewer.clientHeight - 220);
    const desired = Math.max(.05, Math.min(8, state.zoom * Math.min(availableWidth / Math.max(32, initial[2] - initial[0]), availableHeight / Math.max(32, initial[3] - initial[1]))));
    cancelQueuedZoom();
    if (Math.abs(desired - state.zoom) > .01) {
      state.zoom = desired; const rendering = renderPage(), renderId = state.renderId;
      await rendering;
      if (renderId !== state.renderId) return;
    }
    if (!current() || !state.viewport) return;
    const bounds = G.bounds(points.map(point => G.transform(point, state.viewport.transform)));
    positionPage(viewer.clientWidth / 2 - (bounds[0] + bounds[2]) / 2, viewer.clientHeight / 2 - (bounds[1] + bounds[3]) / 2);
    viewer.focus({ preventScroll: true });
  }
  const textSearch = () => window.CeasefireTakeoffSearch;
  function searchContextKey() {
    if (!state.ui || !state.session) return "";
    const scope = state.ui.searchScope.value, docs = scope === "all" ? documents() : [currentDocument()].filter(Boolean);
    return JSON.stringify([state.session.session_id, scope, scope === "all" ? null : state.document, !!state.ui.searchOcr.checked, docs.map(doc => [doc.id, doc.sha256, doc.pages.length])]);
  }
  function hideSearchResults(dismiss = true) { if (dismiss) state.searchDismissed = true; if (state.ui) { state.ui.searchResults.hidden = true; state.ui.search.setAttribute("aria-expanded", "false"); } }
  function showSearchResults(explicit = true) { if (explicit) state.searchDismissed = false; if (state.ui && !state.searchDismissed) { state.ui.searchResults.hidden = false; state.ui.search.setAttribute("aria-expanded", "true"); } }
  function cancelSearch(clearInput = false, notice = "") {
    clearTimeout(state.searchTimer); state.searchTimer = null; ++state.searchId;
    const token = state.searchToken; if (token) { token.cancelled = true; token.ocrAbort?.abort(); token.nativeReady?.(); void token.cancelReader?.(); for (const cancel of token.waiters) cancel(); token.waiters.clear(); }
    state.ocrSearch?.cancel(); if (clearInput) { state.ocrSearch?.dispose(); state.ocrSearch = null; }
    state.searchToken = null; state.searchPromise = null; state.searchNativePromise = null; state.searchContext = null; state.searchQuery = ""; state.searchHits = []; state.searchActiveId = null; state.searchActivePage = null; state.searchComplete = false; state.searchSummary = "";
    if (state.ui) { if (clearInput) { state.ui.search.value = ""; state.searchDismissed = false; } state.ui.searchResults.replaceChildren(); hideSearchResults(false); renderOverlay(); if (notice) setProgress(notice); }
  }
  function scheduleSearch(options) {
    if (!options?.preserveDismissal) state.searchDismissed = false;
    cancelSearch(false);
    if (!textSearch().normalize(state.ui.search.value)) { setProgress("Text search cleared; results and highlights removed."); return; }
    state.searchTimer = setTimeout(() => { state.searchTimer = null; void safely(() => startSearch()); }, 220);
  }
  function invalidateSearchContext() {
    if (state.searchActivePage && state.searchActivePage !== state.document + ":" + state.page) { state.searchActiveId = null; state.searchActivePage = null; }
    if (!state.searchContext) return;
    if (state.searchContext !== searchContextKey() || (state.searchToken && !state.searchToken.nativeFinished && !state.searchToken.finished && state.searchToken.document !== state.document)) {
      cancelSearch(false, "Drawing changed; the previous text search was cancelled.");
      if (state.ui?.search.value.trim()) scheduleSearch({ preserveDismissal: true });
    }
  }
  function searchCurrent(token) {
    return !token.cancelled && token.id === state.searchId && token.context === searchContextKey() && token.query === textSearch().normalize(state.ui.search.value) && (token.nativeFinished || token.finished || token.document === state.document);
  }
  function waitSearch(promise, token) {
    return new Promise((resolve, reject) => {
      const cancel = () => { const error = new Error("Text search cancelled."); error.name = "SearchCancelled"; reject(error); };
      token.waiters.add(cancel);
      Promise.resolve(promise).then(value => { token.waiters.delete(cancel); resolve(value); }, error => { token.waiters.delete(cancel); reject(error); });
      if (!searchCurrent(token)) cancel();
    });
  }
  async function readSearchText(page, token, doc, pdf) {
    // Stop cancels the PDF.js text stream without destroying the viewer worker.
    const reader = token.reader = page.streamTextContent().getReader(), content = { items: [] }; let size = 0, drained = false, cancellation = null, released = false;
    const release = () => { if (!released) { released = true; try { reader.releaseLock(); } catch (_) {} } };
    // PDF.js requires an Error cancellation reason before it closes its worker
    // stream controller. Share one cancellation across Stop, timeout and cleanup.
    const cancelReader = token.cancelReader = () => {
      if (drained) return Promise.resolve();
      if (!cancellation) {
        const reason = new Error("Text search cancelled."); reason.name = "SearchCancelled";
        try { cancellation = Promise.resolve(reader.cancel(reason)).catch(() => {}); } catch (_) { cancellation = Promise.resolve(); }
        void cancellation.then(release);
      }
      return cancellation;
    };
    try {
      while (searchCurrent(token)) {
        const chunk = await waitSearch(boundedPdf(reader.read(), "Searching PDF page " + page.pageNumber, () => { void cancelReader(); discardPdf(doc.id, token.session, pdf); }), token);
        if (chunk.done) { drained = true; break; }
        for (const item of chunk.value.items) { size += item.str?.length || 0; if (size > textSearch().MAX_PAGE_TEXT) throw new Error("PDF page text exceeds the bounded search limit; coverage is incomplete."); content.items.push(item); }
      }
      return content;
    } finally {
      if (token.reader === reader) { token.reader = null; token.cancelReader = null; }
      if (drained) release(); else void cancelReader();
    }
  }
  function renderSearchResults() {
    if (!state.ui) return;
    const focused = state.ui.searchResults.contains(document.activeElement) ? document.activeElement.dataset.searchHitId : null;
    const children = state.searchHits.map(hit => {
      const el = button("", () => selectSearchHit(hit, true), "takeoff-search-result");
      el.append(node("span", "", hit.document_name + " · p" + hit.page + ": "));
      for (const part of hit.textParts || [{ text: hit.text, matched: false }]) el.append(node(part.matched ? "mark" : "span", part.matched ? "takeoff-search-word" : "", part.text));
      if (hit.source === "local-ocr") el.append(node("small", "takeoff-search-provenance", "Local OCR · approximate · confidence " + Math.round(hit.confidence) + "%"));
      el.disabled = state.busy;
      el.dataset.searchHitId = hit.id; el.setAttribute("aria-current", hit.id === state.searchActiveId ? "true" : "false"); return el;
    });
    if (!children.length) children.push(uiNode("p", "takeoff-search-empty", state.searchComplete ? "No matches found. Drawing labels may still require visual inspection." : state.searchToken?.nativeFinished ? "Recognizing drawing labels locally…" : "Searching PDF text…"));
    state.ui.searchResults.replaceChildren(...children); showSearchResults(false);
    if (focused) children.find(el => el.dataset.searchHitId === focused)?.focus({ preventScroll: true });
  }
  function sourceTextQuads(spans) {
    const text = state.pdfText, viewport = state.viewport, paper = state.ui.pageWrap.getBoundingClientRect();
    if (!text?.divs || !viewport) return [];
    const quads = [];
    for (const span of spans) {
      const div = text.divs[span.item], child = div?.firstChild;
      if (!child || child.nodeType !== 3 || span.end > child.length) return [];
      const range = document.createRange(); range.setStart(child, span.start); range.setEnd(child, span.end);
      const bounds = [...range.getClientRects()].filter(box => box.width > 0 && box.height > 0);
      if (!bounds.length) return [];
      for (const box of bounds) quads.push([[box.left, box.top], [box.right, box.top], [box.right, box.bottom], [box.left, box.bottom]].map(([x, y]) => G.inverse([x - paper.left, y - paper.top], viewport.transform)));
    }
    return quads;
  }
  async function updateSearchGeometry() {
    const run = state.searchId, key = state.displayKey, hits = state.searchHits.filter(hit => hit.document_id === state.document && hit.page === state.page);
    if (!hits.length || !state.viewport) return;
    if (hits.every(hit => hit.source === "local-ocr")) { renderOverlay(); return; }
    await ensurePdfTextLayer();
    if (run !== state.searchId || key !== state.displayKey || state.pdfText?.key !== key) return;
    for (const hit of hits) {
      if (hit.source === "local-ocr") continue;
      const context = sourceTextQuads(hit.context), matching = sourceTextQuads(hit.matching);
      if (context.length) { hit.contextQuads = context; hit.points = context.flat(); }
      hit.matchQuads = matching; hit.geometry = matching.length ? "rendered-text-bounds" : "text-run-fallback";
    }
    renderOverlay();
  }
  function renderSearchHighlights(overlay) {
    const hits = state.searchHits.filter(hit => hit.document_id === state.document && hit.page === state.page);
    if (!hits.length) return;
    // Composite sentence context once. Repeated/overlapping hits must not build
    // opaque yellow over the retained text, even for a dense 500-hit page.
    const contextGroup = svg("g", { class: "takeoff-search-contexts" }), seenContext = new Set(); overlay.append(contextGroup);
    for (const [kind, selector] of [["context", hit => hit.contextQuads], ["match", hit => hit.matchQuads]]) for (const hit of hits) for (const points of selector(hit) || []) {
      if (kind === "context") { const key = JSON.stringify(points); if (seenContext.has(key)) continue; seenContext.add(key); }
      const shape = svg("polygon", { points: points.map(point => G.transform(point, state.viewport.transform).join(",")).join(" "), class: "takeoff-search-" + kind + (hit.id === state.searchActiveId ? " active" : ""), "data-search-hit-id": hit.id, "data-search-geometry": hit.geometry || "text-run-fallback", "data-search-source": hit.source || "pdf-text" });
      (kind === "context" ? contextGroup : overlay).append(shape);
    }
  }
  async function selectSearchHit(hit, navigate = false) {
    const run = state.searchId;
    if (!state.searchHits.includes(hit)) return;
    if (navigate && (state.document !== hit.document_id || state.page !== hit.page) && !await navigateDocument(hit.document_id, hit.page)) return;
    if (run !== state.searchId || !state.searchHits.includes(hit) || state.document !== hit.document_id || state.page !== hit.page) return;
    state.searchActiveId = hit.id; state.searchActivePage = state.document + ":" + state.page;
    await updateSearchGeometry(); if (run !== state.searchId || !state.searchHits.includes(hit) || state.document !== hit.document_id || state.page !== hit.page || !state.viewport) return;
    const points = hit.matchQuads?.flat().length ? hit.matchQuads.flat() : hit.points;
    if (navigate) await focusSearchRegion(points, () => run === state.searchId && state.searchHits.includes(hit) && state.document === hit.document_id && state.page === hit.page);
    else if (points.length) { const box = G.bounds(points.map(point => G.transform(point, state.viewport.transform))); positionPage(state.ui.viewport.clientWidth / 2 - (box[0] + box[2]) / 2, state.ui.viewport.clientHeight / 2 - (box[1] + box[3]) / 2); }
    if (run !== state.searchId || !state.searchHits.includes(hit) || state.document !== hit.document_id || state.page !== hit.page) return;
    renderOverlay(); renderSearchResults();
    if (navigate) hideSearchResults();
    setProgress((state.searchSummary ? state.searchSummary + " " : "") + "Current-page match " + (state.searchHits.filter(value => value.document_id === state.document && value.page === state.page).indexOf(hit) + 1) + ". Search advances on this page and wraps." + (hit.source === "local-ocr" ? " Local OCR: approximate word bounds, confidence " + Math.round(hit.confidence) + "%. Verify against the drawing." : hit.geometry === "text-run-fallback" ? " Exact word bounds unavailable; yellow text-run context only." : ""));
  }
  async function startSearch() {
    clearTimeout(state.searchTimer); state.searchTimer = null;
    const query = textSearch().normalize(state.ui.search.value); if (!query || !state.session) return;
    if (query.length > textSearch().MAX_QUERY) { cancelSearch(false); throw new Error("Search is limited to " + textSearch().MAX_QUERY + " characters."); }
    cancelSearch(false); state.searchQuery = query; state.searchContext = searchContextKey();
    const token = state.searchToken = { id: state.searchId, context: state.searchContext, query, session: state.session.session_id, document: state.document, page: state.page, includeOcr: state.ui.searchOcr.checked, waiters: new Set(), cancelled: false, finished: false, nativeFinished: false, ocrAbort: new AbortController() };
    state.searchNativePromise = new Promise(resolve => { token.nativeReady = resolve; });
    renderSearchResults(); state.searchPromise = searchDocuments(token); return state.searchPromise;
  }
  async function searchDocuments(token) {
    const docs = state.ui.searchScope.value === "all" ? documents() : [currentDocument()].filter(Boolean), total = docs.reduce((sum, doc) => sum + doc.pages.length, 0);
    let checked = 0, empty = 0, failed = 0, limited = false, ocrChecked = 0, ocrFailed = 0;
    const ocrPages = [], ocrNotes = new Set(), cleanup = (page, doc, number) => {
      if (page && !(doc.id === state.document && number === state.page) && ![...state.thumbnailPages.values()].some(active => active.document_id === doc.id && active.page === number)) page.cleanup();
    };
    try {
      outer: for (const doc of docs) {
        let pdf;
        try { pdf = await waitSearch(pdfDocument(doc.id), token); }
        catch (error) { if (!searchCurrent(token)) return; failed += doc.pages.length; if (error.name === "PdfTimeoutError") await recordPdfFailure(doc.id, doc.id === state.document ? state.page : 1, error, token.session, false, () => searchCurrent(token)); continue; }
        for (const metadata of doc.pages) {
          if (!searchCurrent(token)) return;
          let timedOut = false, page;
          try {
            page = await waitSearch(pdfPage(pdf, doc.id, metadata.page, token.session), token); const content = await readSearchText(page, token, doc, pdf);
            if (!searchCurrent(token)) return;
            checked++; if (!content.items.some(item => item.str?.trim())) empty++;
            const cached = await waitSearch(state.ocrLayer?.getCached({ sha256: doc.sha256, pageNumber: metadata.page }), token);
            if (!searchCurrent(token)) return;
            const cachedCurrent = cached && !cached.partial && JSON.stringify(cached.options) === JSON.stringify(state.ocrLayer?.options);
            if (cachedCurrent) ocrChecked++;
            if (cached?.partial) ocrNotes.add("Some retained OCR pages are partial; coverage is incomplete.");
            if (token.includeOcr && !cachedCurrent) {
              const priority = doc.id === token.document ? metadata.page === token.page ? 0 : 1 : 2;
              ocrPages.push({ doc, metadata, priority }); ocrPages.sort((a, b) => a.priority - b.priority);
              if (ocrPages.length > textSearch().OCR_LIMITS.pages) ocrPages.pop();
            }
            const index = textSearch().indexText(content.items), hits = textSearch().find(index, token.query, 500 - state.searchHits.length);
            for (const hit of hits) state.searchHits.push({ ...hit, id: doc.id + ":" + metadata.page + ":" + hit.start + ":" + hit.end, document_id: doc.id, document_name: doc.name, page: metadata.page });
            const retainedHits = cached ? textSearch().findOcr(cached, token.query, hits, 500 - state.searchHits.length) : [];
            for (const hit of retainedHits) state.searchHits.push({ ...hit, id: "ocr:" + doc.id + ":" + metadata.page + ":" + JSON.stringify(hit.matchQuads), document_id: doc.id, document_name: doc.name, page: metadata.page });
            if (hits.length || retainedHits.length) { renderSearchResults(); renderOverlay(); }
          } catch (error) {
            if (!searchCurrent(token)) return;
            failed++; if (error.name === "PdfTimeoutError") { timedOut = true; failed += doc.pages.length - metadata.page; await recordPdfFailure(doc.id, metadata.page, error, token.session, false, () => searchCurrent(token)); }
          } finally { cleanup(page, doc, metadata.page); }
          setProgress("Text search: " + checked + "/" + total + " pages inspected · " + state.searchHits.length + " matches · " + empty + " without searchable text · " + failed + " failed");
          if (state.searchHits.length >= 500) { limited = true; break outer; }
          if (timedOut) break;
        }
      }
      if (!searchCurrent(token)) return;
      // Publish native results before loading the local recognition engine.
      // Explicit result navigation remains available throughout the OCR pass.
      token.nativeFinished = true; token.nativeReady();
      state.searchSummary = "PDF text: " + checked + "/" + total + " pages inspected · " + state.searchHits.length + " matches.";
      renderSearchResults();
      if (token.includeOcr && !limited) {
        state.ocrSearch ||= textSearch().createOcrSearch(); const budget = textSearch().createOcrBudget();
        for (const { doc, metadata } of ocrPages) {
          if (!searchCurrent(token)) return;
          let page;
          try {
            const pdf = await waitSearch(pdfDocument(doc.id), token);
            page = await waitSearch(pdfPage(pdf, doc.id, metadata.page, token.session), token);
            const content = await readSearchText(page, token, doc, pdf);
            const publishOcr = result => {
              if (!searchCurrent(token)) return;
              // Replace this page's provisional readings as later orientations
              // improve them, retaining native matches and every other page.
              const retained = state.searchHits.filter(hit => !(hit.document_id === doc.id && hit.page === metadata.page && hit.source === "local-ocr"));
              const previous = state.searchHits.filter(hit => hit.document_id === doc.id && hit.page === metadata.page && hit.source === "local-ocr");
              const nativeHits = retained.filter(hit => hit.document_id === doc.id && hit.page === metadata.page);
              const hits = textSearch().findOcr(result, token.query, nativeHits, 500 - retained.length);
              state.searchHits = retained;
              const readings = hits.map(hit => ({ ...hit, id: "ocr:" + doc.id + ":" + metadata.page + ":" + JSON.stringify(hit.matchQuads), document_id: doc.id, document_name: doc.name, page: metadata.page }));
              state.searchHits.push(...textSearch().reconcileOcrHits(previous, readings));
              if (state.searchActiveId && !state.searchHits.some(hit => hit.id === state.searchActiveId)) { state.searchActiveId = null; state.searchActivePage = null; }
              renderSearchResults(); renderOverlay();
              if (result.inProgress) setProgress(state.searchSummary + " Local OCR: " + doc.name + " · p" + metadata.page + " · " + result.processedTiles + "/" + result.totalTiles + " passes inspected · " + state.searchHits.length + " matches so far. Recognition is still running; coverage is incomplete. Results are approximate.");
            };
            const result = await waitSearch(state.ocrSearch.recognizePage(page, { sha256: doc.sha256, items: content.items, signal: token.ocrAbort.signal, budget, options: state.ocrLayer?.options,
              onProgress: detail => { if (searchCurrent(token)) setProgress(state.searchSummary + " Local OCR: " + doc.name + " · p" + metadata.page + " · " + (detail.status || "recognizing drawing labels") + (Number.isFinite(detail.progress) ? " " + Math.round(detail.progress * 100) + "%" : "") + ". Recognition is still running; coverage is incomplete. Results are approximate."); },
              onPartial: publishOcr
            }), token);
            if (!searchCurrent(token)) return;
            ocrChecked++;
            await waitSearch(state.ocrLayer?.retain(result), token);
            if (!searchCurrent(token)) return;
            if (result.limitedResolution) ocrNotes.add("Recognition resolution was bounded.");
            if (result.partial) ocrNotes.add("Some recognition passes did not finish; OCR coverage is incomplete.");
            for (const reason of result.partialReasons || []) ocrNotes.add(reason);
            publishOcr(result);
            if (state.searchHits.length >= 500) { limited = true; break; }
          } catch (error) {
            if (!searchCurrent(token)) return;
            ocrFailed++; ocrNotes.add(error.message || "Local OCR failed; coverage is incomplete.");
            // Recognition failures are search limitations, not PDF evidence failures.
            if (["OcrLimitError", "OcrTimeoutError", "OcrRecognitionError", "OcrBusyError"].includes(error.name)) break;
          } finally { cleanup(page, doc, metadata.page); }
        }
      }
      if (!searchCurrent(token)) return;
      token.finished = true; state.searchComplete = true; renderSearchResults(); await updateSearchGeometry();
      if (!searchCurrent(token)) return;
      const fallback = state.searchHits.filter(hit => hit.document_id === state.document && hit.page === state.page && hit.geometry === "text-run-fallback").length;
      state.searchSummary = "Text search complete: " + checked + "/" + total + " pages inspected · " + state.searchHits.length + " matches · " + empty + " without searchable text · " + failed + " failed." + (token.includeOcr ? " Local OCR: " + ocrChecked + "/" + total + " pages inspected · " + ocrFailed + " failed. Approximate recognition requires visual verification." + (ocrChecked < total ? " OCR coverage is incomplete; current-page labels are prioritized, with at most eight pages and 150 seconds per search." : "") + (ocrNotes.size ? " " + [...ocrNotes].join(" ") : "") : " Drawing-label recognition is off; previously retained OCR text is still searched. Other scanned labels require visual inspection.") + (limited ? " Stopped at 500 matches; coverage is incomplete." : "") + (fallback ? " " + fallback + " matches have text-run context only; exact word bounds unavailable." : "") + (state.searchHits.some(hit => hit.contextTruncated) ? " Long sentence context is bounded to 800 characters." : "");
      setProgress(state.searchSummary);
    } finally { token.finished = true; token.nativeReady(); }
  }
  async function runSearch() {
    const query = textSearch().normalize(state.ui.search.value); if (!query) { cancelSearch(true); return; }
    showSearchResults();
    const context = searchContextKey(), documentId = state.document, page = state.page;
    const pending = state.searchQuery !== query || state.searchContext !== context ? startSearch() : state.searchPromise;
    // A Search button press belongs to the captured query/run/page. Native text
    // layout can outlive cancellation; it must not activate the next typed query.
    const run = state.searchId, current = () => run === state.searchId && query === textSearch().normalize(state.ui.search.value) && context === searchContextKey() && documentId === state.document && page === state.page;
    if (!state.searchNativePromise) { await pending; return; }
    await state.searchNativePromise;
    if (!current()) return;
    if (!state.searchHits.some(hit => hit.document_id === documentId && hit.page === page)) await pending;
    else void pending?.catch(error => { if (current()) message(error.message, true); });
    if (!current() || !state.searchToken?.nativeFinished) return;
    await updateSearchGeometry();
    if (!current() || !state.searchToken?.nativeFinished) return;
    const hits = state.searchHits.filter(hit => hit.document_id === state.document && hit.page === state.page).sort((a, b) => {
      const box = hit => G.bounds((hit.matchQuads?.flat().length ? hit.matchQuads.flat() : hit.points).map(point => G.transform(point, state.viewport?.transform || [1, 0, 0, -1, 0, 0]))), x = box(a), y = box(b);
      return x[1] - y[1] || x[0] - y[0] || a.start - b.start;
    });
    if (!hits.length) { showSearchResults(); setProgress(state.searchSummary + " No searchable matches on the current page." + (state.searchHits.length ? " Choose another page/document explicitly from the results dropdown." : " Scanned pages require visual inspection.")); return; }
    const wrap = state.ui.pageWrap.getBoundingClientRect(), viewer = state.ui.viewport.getBoundingClientRect(), centre = state.viewport ? G.inverse([viewer.left + viewer.width / 2 - wrap.left, viewer.top + viewer.height / 2 - wrap.top], state.viewport.transform) : [0, 0];
    const active = state.searchActivePage === state.document + ":" + state.page ? state.searchActiveId : null;
    await selectSearchHit(textSearch().choose(hits, active, centre));
  }
  async function transfer(updateLinked) {
    await flushSettings();
    if (isArea() && !selectedItems().some(isStandalone)) throw new Error("Area records export as m² and cannot transfer to the existing steel or duct calculators.");
    requireFinishedEdits(); const selected = selectedItems(); if (!selected.length) throw new Error("Select confirmed items to transfer.");
    if (selected.some(isStandalone)) throw new Error("Count-only and length-only measurements cannot transfer to any calculator. Select calculator items separately.");
    const calculatorId = state.ui.target.value, sessionId = state.session.session_id, revision = state.session.revision;
    const current = () => { requireFinishedEdits(); if (sessionId !== state.session?.session_id || revision !== state.session.revision || calculatorId !== state.ui.target.value) throw new Error("Takeoffs or the destination changed during transfer review. Preview again."); };
    const target = await window.CeasefireCalculators.captureTakeoffTarget(calculatorId); current();
    if (updateLinked && selected.every(item => item.state === "confirmed")) {
      const refresh = await api(`/sessions/${sessionId}/calculator-refresh-preview`, { expected_revision: revision, calculator_id: calculatorId, inputs: target.inputs, schedule_rows: target.schedule_rows, item_ids: selected.map(item => item.id) }); current();
      if (refresh.changes.length) {
        const details = refresh.changes.map(change => {
          const item = selected.find(value => value.id === change.item_id);
          return `${item?.fields.mark || change.item_id} · calculator row ${change.row}\n` + change.details.map(detail => `${fields[item.mode].find(field => field[0] === detail.field)?.[1] || detail.field}: ${detail.before ?? "(blank)"} → ${detail.after ?? "(blank)"}`).join("\n");
        }).join("\n\n");
        const accepted = await confirm(`Refresh ${refresh.changes.length} linked Takeoffs rows?`, details + "\n\nThese details changed in the calculator. Copy them into Takeoffs, keeping drawing geometry, measured lengths and physical quantities unchanged. Refreshed items return to Draft for review and confirmation. Calculator inputs remain unchanged.", "Refresh from calculator");
        if (!accepted) return; current();
        const reservation = window.CeasefireCalculators.reserveTakeoffTarget(calculatorId, target.fingerprint); working(true);
        const pending = { type: "calculator-refresh", sessionId, endpoint: "calculator-refresh-apply", reservation,
          lockedControls: workspaceControls("input,select,textarea,button").map(control => [control, control.disabled]),
          payload: { expected_revision: revision, request_id: uuid(), preview_id: refresh.preview_id, inputs: target.inputs, schedule_rows: target.schedule_rows } };
        for (const [control] of pending.lockedControls) control.disabled = true;
        try {
          let result;
          try { result = await api(`/sessions/${sessionId}/${pending.endpoint}`, pending.payload); }
          catch (error) {
            if (!uncertainLinkedOutcome(error)) throw error;
            try { result = await api(`/sessions/${sessionId}/${pending.endpoint}`, pending.payload); }
            catch { state.linkedRecovery = pending; throw new Error("The calculator refresh needs a response. Keep this page open and choose Retry linked change."); }
          }
          try { finishLinkedOperation(pending, result); }
          catch (error) { state.linkedRecovery = pending; throw new Error(`The calculator refresh response needs recovery. Keep this page open and choose Retry linked change. ${error.message}`); }
          message(`${refresh.changes.length} linked Takeoffs rows refreshed from the calculator. Review and confirm the changed details, then save the project to retain them.`);
        } finally { if (!state.linkedRecovery) releaseLinkedOperation(pending); }
        return;
      }
    }
    const preview = await api(`/sessions/${sessionId}/transfer-preview`, { expected_revision: revision, calculator_id: calculatorId, inputs: target.inputs, schedule_rows: target.schedule_rows, item_ids: selected.map(item => item.id), update_linked: updateLinked }); current();
    const skipped = preview.skipped?.length || 0, actionable = new Set(preview.changes.map(change => change.item_id)), transferring = selected.filter(item => actionable.has(item.id));
    if (!transferring.length) { message(`All ${skipped} selected item${skipped === 1 ? " is" : "s are"} already linked to ${calculatorName(calculatorId)}. No rows were added or changed.`); return; }
    const sourceResults = transferring.filter(item => item.state === "confirmed").map(item => clone(itemResult(item)));
    const choices = await api(`/options?calculator=${encodeURIComponent(calculatorId)}`);
    const removed = preview.changes.filter(change => change.action === "remove").length;
    current();
    const title = removed ? uiText("Update {0} linked items?", [transferring.length]) : `${updateLinked ? "Update" : "Transfer"} ${transferring.length} confirmed items?`;
    const detail = transferSummary(preview, selected, sourceResults, choices.columns);
    const accepted = await confirm(title, detail, updateLinked ? "Update linked rows" : "Add to schedule");
    if (!accepted) return;
    current();
    if (sessionId !== state.session?.session_id || preview.revision !== state.session.revision) throw new Error("Takeoffs changed during transfer review. Preview again.");
    const reservation = window.CeasefireCalculators.reserveTakeoffTarget(calculatorId, target.fingerprint); working(true);
    const pending = { type: "calculator-transfer", calculatorId, sessionId, endpoint: "transfer-apply", reservation,
      lockedControls: workspaceControls("input,select,textarea,button").map(control => [control, control.disabled]),
      payload: { expected_revision: revision, request_id: uuid(), preview_id: preview.preview_id, inputs: target.inputs, schedule_rows: target.schedule_rows } };
    for (const [control] of pending.lockedControls) control.disabled = true;
    try {
      let result;
      try { result = await api(`/sessions/${sessionId}/${pending.endpoint}`, pending.payload); }
      catch (error) {
        if (!uncertainLinkedOutcome(error)) throw error;
        try { result = await api(`/sessions/${sessionId}/${pending.endpoint}`, pending.payload); }
        catch { state.linkedRecovery = pending; throw new Error("The linked update needs a response. Keep this page open and choose Retry linked change."); }
      }
      try { finishLinkedOperation(pending, result); }
      catch (error) { state.linkedRecovery = pending; throw new Error(`The linked update response needs recovery. Keep this page open and choose Retry linked change. ${error.message}`); }
      message(`${removed ? uiText("{0} unconfirmed linked items removed from the calculator draft.", [removed]) : "Confirmed quantities applied to the calculator draft."}${skipped ? ` Skipped ${skipped} already-linked item${skipped === 1 ? "" : "s"}; their rows were unchanged.` : ""} Save the project to retain both the schedule and its source links.`);
    } finally { if (!state.linkedRecovery) releaseLinkedOperation(pending); }
  }
  function calculatorName(id) { return { steel_vermiculite: "Steel Spray", steel_intumescent: "Steel Intumescent", steel_board: "Steel Board", ductwork: "Ductwork" }[id] || id; }
  function boundInputDetails(binding, columns) {
    const labels = new Map(columns.map(column => [column.column, column.label]));
    return Object.entries(binding.values || {}).filter(([, value]) => value !== null && value !== undefined && value !== "").map(([address, value]) => { const label = labels.get(address.replace(/\d+$/, "")) || address; return `${label}: ${typeof value === "number" && /\b(length|lineal|girth)\b/i.test(label) ? formatLength(value) : String(value)}`; }).join("\n");
  }
  function transferSummary(preview, selected, results, columns) {
    const objects = new Map(selected.map(item => [item.id, item])), quantities = new Map(results.map(result => [result.id, result]));
    const sections = preview.changes.map(change => {
      const item = objects.get(change.item_id);
      const source = { append: "Add: {0}", update: "Update: {0}", unchanged: "Keep unchanged: {0}", remove: "Remove unconfirmed item: {0}" }[change.action] || "Item {0}";
      return uiText(source, [item?.fields.mark || uiText("Item {0}", [selected.indexOf(item) + 1])]);
    });
    const removed = preview.changes.filter(change => change.action === "remove").length;
    if (removed) sections.unshift(uiText("{0} unconfirmed linked item(s) will be removed from {1}. You can confirm and add them again.", [removed, calculatorName(preview.calculator_id)]));
    if (preview.skipped?.length) sections.unshift(`Skipped ${preview.skipped.length} already-linked item${preview.skipped.length === 1 ? "" : "s"} in ${calculatorName(preview.calculator_id)}: ${preview.skipped.map(entry => objects.get(entry.item_id)?.fields.mark || entry.item_id).join(", ")}. Their existing rows will remain unchanged.`);
    for (const change of preview.normalizations || []) {
      const item = objects.get(change.item_id), label = fields[item?.mode]?.find(field => field[0] === change.field)?.[1] || change.field;
      sections.push(`Existing calculator adjustment for ${item?.fields.mark || change.item_id}: ${label}\n${change.before} → ${change.after}\nReason: ${change.reason}`);
    }
    for (const warning of preview.warnings || []) sections.push(typeof warning === "string" ? warning : `${warning.status || "Calculator note"}${warning.item_id ? ` · ${objects.get(warning.item_id)?.fields.mark || warning.item_id}` : ""}\n${warning.message || warning.reason || "Review the calculator notes before applying."}`);
    return sections.join("\n\n────────────────────\n\n");
  }
  async function detachSelected() { if (isArea()) throw new Error("Area records have no calculator transfer links."); requireFinishedEdits(); const selected = selectedItems(); if (!selected.length) throw new Error("Select linked items to detach."); if (await confirm(`Detach links for ${selected.length} items?`, "The existing calculator values remain as manual schedule entries and remain in totals. Review or remove those manual rows before adding successor items. Future takeoff edits will no longer update detached rows.", "Detach links")) await command("detach_transfers", { item_ids: selected.map(item => item.id), calculator_id: state.ui.target.value }); }
  function linkedRowLabel(binding) {
    const calculator = calculatorName(binding.calculator_id);
    const current = items().find(item => item.id === binding.item_id), mark = current?.fields.mark || binding.values?.[`A${binding.row}`] || `Source ${binding.item_id.slice(0, 8)}`;
    return `${calculator} · ${binding.sheet} row ${binding.row} · ${mark} · ${current ? "retained source link" : "source replaced or deleted"}`;
  }
  async function manageLinkedRows(itemId) {
    if (isArea() && !itemId) throw new Error("Area records have no calculator transfer links.");
    requireFinishedEdits();
    const bindings = (snapshot()?.transfers || []).filter(binding => itemId ? binding.item_id === itemId : binding.calculator_id === state.ui.target.value).sort((a, b) => a.row - b.row);
    if (!bindings.length) { message("There are no retained links for this destination or source."); return; }
    let offset = 0;
    for (;;) {
      const choices = bindings.slice(offset, offset + 100).map(binding => [binding.id, linkedRowLabel(binding)]);
      if (offset) choices.unshift(["previous", "Previous 100 linked rows"]);
      if (offset + 100 < bindings.length) choices.push(["next", "Next 100 linked rows"]);
      const chosen = await ask("Linked calculator rows", [["link_id", "Linked row or page", choices, "", true]], `Showing ${offset + 1}–${Math.min(offset + 100, bindings.length)} of ${bindings.length} retained links. This includes sources that were replaced or deleted. Select a row to review its link, or another page. Detaching leaves its manual quantities in calculator totals.`, "Review selected link");
      if (!chosen) return;
      if (chosen.link_id === "previous") { offset -= 100; continue; }
      if (chosen.link_id === "next") { offset += 100; continue; }
      const binding = bindings.find(value => value.id === chosen.link_id); if (!binding) throw new Error("Choose an existing linked row.");
      const calculatorOptions = await api(`/options?calculator=${encodeURIComponent(binding.calculator_id)}`);
      const detail = `${linkedRowLabel(binding)}\nOriginal source ID: ${binding.item_id}\n\nDetaching keeps every calculator value unchanged. Its manual quantities remain in totals and must be reviewed or removed in the calculator before adding successor items. No row or quantity is deleted by this action.\n\nRetained input values:\n${boundInputDetails(binding, calculatorOptions.columns)}`;
      if (await confirm(`Detach workbook row ${binding.row}?`, detail, "Detach link")) { await command("detach_transfers", { item_ids: [binding.item_id], calculator_id: binding.calculator_id }); message("Link detached. Its manual calculator quantities remain in totals; review or remove that row before adding successor items."); }
      return;
    }
  }
  async function exportRegister(format) { requireFinishedEdits();
    const ids = selectedItems().map(item => item.id); if (!ids.length) throw new Error("Select confirmed register items to export. All selected items must be eligible.");
    const sessionId = state.session.session_id, revision = state.session.revision;
    const saved = await window.CeasefireDownloads.save(`/api/takeoffs/sessions/${sessionId}/export/${format}`, { selected_ids: ids });
    if (state.session?.session_id !== sessionId || state.session.revision !== revision) return saved;
    message(saved.filename);
  }
  function downloadMarkup(kind, button = document.activeElement) { return downloadTakeoff("markup-pdf", "all", button, kind); }
  async function documentationExport({ action, mode, scope, confirmation, markupKind, operation } = {}, button) {
    if (!["register", "matrix", "markups", "pdf_tools"].includes(action)) throw new Error("Choose an existing Takeoff document.");
    const workspaces = [["steel", "Steel"], ["duct", "Duct"], ["walls_floors", "Walls/Floors"], ["defect_reports", "Defect Reports"], ["service_plans", "Service Plans"]];
    const requested = action === "matrix" ? scope : mode;
    if (requested && !workspaces.some(([key]) => key === requested) || action === "matrix" && !["defect_reports", "service_plans"].includes(scope)) throw new Error("Choose the matching Takeoff workspace.");
    requireFinishedEdits();
    if (state.busy || state.modal) throw new Error("Finish the current Takeoff operation before downloading.");
    await window.CeasefireTakeoffNavigation?.show?.();
    if ($("view-takeoffs")?.hidden) throw new Error("Open Takeoffs to choose the document source.");
    await ensureSession();
    const sessionId = state.session.session_id, revision = state.session.revision;
    const unchanged = () => { if (sessionId !== state.session?.session_id || revision !== state.session.revision) throw new Error("The project changed while choosing the Takeoff document. Try again."); };
    if (action === "pdf_tools") {
      const choice = await ask("Choose PDF tool", [["operation", "PDF operation", [["merge", "Merge PDF Files"], ["organise", "Organise Pages"], ["extract", "Extract Pages"]], operation || "merge", true]], "Choose the existing PDF tool, then select its Source Documents and pages.", "Open tool");
      if (!choice) return { selectionRequired: true };
      unchanged(); if (!["merge", "organise", "extract"].includes(choice.operation)) throw new Error("Choose an existing PDF tool.");
      await openPDFTools(choice.operation); return { selectionRequired: true };
    }
    const current = state.mode === "physical" ? state.physicalScope : workspaceMode();
    const choices = requested ? workspaces.filter(([key]) => key === requested) : workspaces;
    const fields = [["workspace", "Takeoff workspace", choices, requested || current, true]];
    if (action === "register") fields.push(["confirmation", "Items to include", [["confirmed", "Approved items"], ["unconfirmed", "Draft items"], ["all", "All items"]], confirmation || "all", true]);
    if (action === "markups") fields.push(["kind", "Markup document", [["current-all", "Full current drawing"], ["current-marked", "Marked pages from current drawing"], ["all-all", "All drawings and markups"], ["all-marked", "Marked pages from all drawings"]], markupKind || "current-all", true]);
    const selection = await ask("Choose Takeoff document", fields, "Confirm the workspace and document selection. The selected workspace will open before the existing exporter prepares the file.", "Continue");
    if (!selection) return { selectionRequired: true };
    unchanged();
    if (!choices.some(([key]) => key === selection.workspace)
        || action === "register" && !["confirmed", "unconfirmed", "all"].includes(selection.confirmation)
        || action === "markups" && !["current-all", "current-marked", "all-all", "all-marked"].includes(selection.kind)) throw new Error("Choose a supported Takeoff document selection.");
    const physical = ["defect_reports", "service_plans"].includes(selection.workspace);
    if (!await selectWorkspace(physical ? "physical" : selection.workspace, physical ? selection.workspace : undefined)) throw new Error("The Takeoff workspace could not be selected. Finish its pending edits first.");
    unchanged();
    if (action === "markups") {
      if (!documents().length) { message("Upload source PDFs, then choose the markup document again.", true); return { selectionRequired: true }; }
      if (selection.kind.startsWith("current-")) {
        const source = await ask("Choose markup Source Document", [["document_id", "Source Document", documents().map(doc => [doc.id, doc.name]), state.document || documents()[0].id, true]], "This chooses the source drawing for the existing markup export.", "Download");
        if (!source) return { selectionRequired: true };
        unchanged(); if (!await navigateDocument(source.document_id)) throw new Error("The Source Document could not be opened."); unchanged();
      }
      return downloadMarkup(selection.kind, button);
    }
    if (physical) {
      requireFinishedEdits(); if (state.busy || state.modal) throw new Error("Finish the current physical operation before downloading.");
      working(true); try { return await exportPhysical(action === "matrix" ? "pdf" : "xlsx", action === "matrix" ? null : selection.confirmation, button); } finally { working(false); }
    }
    return downloadTakeoff("schedule-xlsx", selection.confirmation, button);
  }
  async function downloadTakeoff(format, confirmation = "all", button = document.activeElement, markupKind = null) {
    if (!["confirmed", "unconfirmed", "all"].includes(confirmation)) throw new Error("Choose confirmed, unconfirmed or all takeoff items.");
    requireFinishedEdits();
    if (state.busy || state.modal || !state.session) throw new Error("Finish the current takeoff operation before downloading.");
    const mode = state.mode, scope = state.physicalScope, sessionId = state.session.session_id, revision = state.session.revision, documentId = state.document;
    if (mode === "physical" && !["marked-pdf", "markup-pdf"].includes(format)) throw new Error("Use the physical draft CSV/XLSX export controls for penetration records.");
    if (markupKind !== null && !["current-all", "current-marked", "all-all", "all-marked"].includes(markupKind)) throw new Error("Choose a supported markup PDF download.");
    const aggregate = markupKind?.startsWith("all-"), pdf = format === "marked-pdf" || format === "markup-pdf", list = mode === "physical" ? state.markupsHidden ? [] : [...(physicalGraph()?.barriers || []), ...(physicalGraph()?.defects || []), ...(physicalGraph()?.services || []).filter(entity => entity.annotation)].filter(entity => !entity.deleted && !physicalEntityHidden(entity) && physicalDrawingLocator(entity, documentId)?.document_id === documentId) : pdf ? state.markupsHidden ? [] : visibleItems().filter(item => (item.measurement || isCount(item)) && !state.hidden.has(item.id) && item.geometry?.document_id === documentId) : items().filter(item => inWorkspace(item.mode, mode));
    if (pdf && !documentId && !aggregate) throw new Error("Open the PDF to download its visible markups.");
    if (!list.length && !pdf) throw new Error("There are no items in this takeoff type to download.");
    working(true);
    const endSound = window.CeasefireDownloadSound?.begin();
    try {
      if (pdf) {
        await loadDrawingFonts();
        if (!drawingFontStyles.every(font => document.fonts.check(font))) throw new Error("The drawing fonts could not load. Retry after the drawing finishes loading.");
      }
      const calculatorDrafts = {}, calculatorFingerprints = [], destinations = aggregate ? [...steelCalculators, "ductwork"] : mode === "steel" ? steelCalculators : mode === "duct" ? ["ductwork"] : [];
      for (const id of destinations) {
        try { const draft = await window.CeasefireCalculators?.captureTakeoffTarget?.(id); if (draft) { calculatorDrafts[id] = { inputs: draft.inputs, schedule_rows: draft.schedule_rows }; calculatorFingerprints.push(draft.fingerprint); } }
        catch { /* An unavailable/invalid calculator cannot supply coating or layer values. */ }
      }
      const assertCalculatorDrafts = () => { if (calculatorFingerprints.length && calculatorFingerprints.some(fingerprint => typeof fingerprint !== "string" || fingerprint !== window.CeasefireCalculators?.projectFingerprint?.())) throw new Error("The calculator draft changed during export. Download again from the current draft."); };
      assertCalculatorDrafts();
      if (state.session?.session_id !== sessionId || state.session.revision !== revision || mode === "physical" && scope !== state.physicalScope) throw new Error("The project changed while preparing the download. Export the current draft again.");
      const rendering = { zoom: state.zoom, rotations: Object.fromEntries((documentById(documentId)?.pages || []).map((_, index) => [String(index+1), state.pageRotations.get(JSON.stringify([sessionId,documentId,index+1])) || 0])) };
      const annotationIds = state.markupsHidden ? [] : annotations().filter(value => value.document_id === documentId && inWorkspace(value.mode, mode) && !state.annotationHidden?.has(value.id)).map(value => value.id);
      const signatureIds = state.markupsHidden ? [] : signatures().filter(value => value.document_id === documentId && signatureInWorkspace(value, mode, scope) && !state.signatureHidden?.has(value.id)).map(value => value.id);
      const graphicIds = state.markupsHidden ? [] : (graphicsUI?.records() || []).filter(value => value.document_id === documentId && signatureInWorkspace(value, mode, scope) && !state.graphicHidden?.has(value.id)).map(value => value.id);
      let payload = { expected_revision: revision, mode: mode === "physical" ? "penetrations" : workspaceMode(mode), item_ids: list.map(item => item.id), ...(pdf ? { document_id: documentId, signature_ids: signatureIds, graphic_ids: graphicIds, ...(mode !== "physical" ? { annotation_ids: annotationIds } : {}) } : { confirmation, target: isArea(mode) ? null : state.ui.target.value }), ...(mode === "physical" ? { physical_scope: scope, rendering } : { calculator_drafts: calculatorDrafts }) };
      if (markupKind) {
        const drawings = aggregate ? snapshot().documents : [documentById(documentId)], renderings = Object.fromEntries(drawings.map(drawing => [drawing.id, { zoom: state.zoom, rotations: Object.fromEntries(drawing.pages.map((_, index) => [String(index+1), state.pageRotations.get(JSON.stringify([sessionId,drawing.id,index+1])) || 0])) }]));
        payload = { expected_revision: revision, mode: mode === "physical" ? "penetrations" : workspaceMode(mode), kind: markupKind, calculator_drafts: calculatorDrafts, targets: { steel: mode === "steel" ? state.ui.target.value : "steel_vermiculite", duct: "ductwork" }, rendering: renderings, ...(mode === "physical" ? { physical_scope: scope } : {}), ...(!aggregate ? { document_id: documentId, visibility: { item_ids: list.map(item => item.id), annotation_ids: mode === "physical" ? [] : annotationIds, signature_ids: signatureIds, graphic_ids: graphicIds, legend_ids: state.markupsHidden ? [] : (snapshot().drawing_presentation?.legends || []).filter(value => value.visible && value.document_id === documentId && value.mode === workspaceMode(mode)).map(value => value.id) } } : {}) };
      }
      const saved = await window.CeasefireDownloads.save(`/api/takeoffs/sessions/${sessionId}/export/${pdf ? format : "register-xlsx"}`, payload, { button });
      if (state.session?.session_id !== sessionId || state.session.revision !== revision || mode !== state.mode || mode === "physical" && scope !== state.physicalScope) return saved;
      const laterCalculatorEdits = calculatorFingerprints.some(fingerprint => fingerprint !== window.CeasefireCalculators?.projectFingerprint?.());
      message(saved.filename);
      if (laterCalculatorEdits) window.CeasefireDialogs.message("Later edits are not included and still need saving.", true);
      return saved;
    } finally { endSound?.(); working(false); }
  }
  async function showAudit() {
    const sessionId = state.session.session_id; let offset = 0;
    while (sessionId === state.session?.session_id) {
      const result = await api(`/sessions/${sessionId}/history`, { offset, limit: 100 });
      const choices = ["Close", ...(offset ? ["Previous 100 events"] : []), ...(result.has_more ? ["Next 100 events"] : [])];
      const action = await ask(`Takeoff audit history · Events ${offset + 1}–${offset + result.items.length}`, [["navigation", "History navigation", choices, "Close", true]], JSON.stringify(result.items, null, 2), "Continue");
      if (!action || action.navigation === "Close") return;
      offset = Math.max(0, offset + (action.navigation === "Next 100 events" ? 100 : -100));
    }
  }
  async function editCalibration() {
    requireFinishedEdits(); const calibration = snapshot().calibrations.find(value => value.id === state.calibration);
    if (!calibration) throw new Error("Select a page calibration to edit.");
    const affected = items().filter(item => item.measurement?.calibration_id === calibration.id).length;
    const data = await ask("Revise page calibration", [["name", "Calibration name", "text", calibration.name, true], ["distance_m", "Known real distance (metres)", "number", calibration.distance_m, true]], `This creates a new manual calibration revision and invalidates confirmation and transfer links for ${affected} dependent items. The original calibration is retained. To set a printed ratio instead, choose its 1:N preset from the calibration dropdown. To change the baseline of a viewport, use Calibrate inside its boundary.`, "Revise calibration");
    if (!data) return; if (!(data.distance_m > 0)) throw new Error("Enter a positive known distance.");
    const result = await command("update_calibration", { calibration_id: calibration.id, changes: { ...data, scale_denominator: null, uniform_scale: true } });
    state.calibration = result.revised_calibration_id || ""; renderCalibrations();
  }
  function projectSnapshot() { requireSettledLinkedChange(); if (state.busy || state.modal || state.countFinishing || state.physicalPlacing) throw new Error("Finish the current takeoff operation before saving."); if (state.formDirty || state.settingsDirty || state.gesture || state.points.length || state.pendingViewport || state.signatureDraft || physicalUnfinished()) throw new Error("Apply or discard the unfinished takeoff settings, drawing or physical edits before saving."); if (!state.session || !snapshot().documents.length && !snapshot().items.length && !snapshot().calibrations.length && !snapshot().transfers.length && !snapshot().physical && !snapshot().service_plans && !snapshot().image_extractions?.length) return undefined; return clone(snapshot()); }
  function projectFingerprint() { if (!state.session && !state.ui && !state.busy) return undefined; return JSON.stringify({ session_id: state.session?.session_id, snapshot: snapshot(), busy: state.busy, formDirty: state.formDirty, formRevision: state.formRevision || 0, settingsDirty: state.settingsDirty, settingsRevision: state.settingsRevision || 0, gesture: state.gesture ? { kind: state.gesture.kind, initial: state.gesture.initial, current: state.gesture.current } : null, physicalUnfinished: physicalUnfinished(), physicalEditRevision: state.physicalUI?.editRevision?.() || 0, signatureDraft: state.signatureDraft || null, points: state.points, countEntries: state.countEntries.map(({ point, length_m, item }) => ({ point, length_m, item })), countDefaultLength: state.countDefaultLength, countDefaultItem: state.countDefaultItem, countFinishing: state.countFinishing, pendingViewport: state.pendingViewport, modal: state.modal }); }
  function hasUnsavedChanges() { return !!state.linkedRecovery || state.busy || state.countFinishing || state.physicalPlacing || state.formDirty || state.settingsDirty || !!state.gesture || !!state.pendingViewport || !!state.signatureDraft || physicalUnfinished() || state.points.length > 0 || !!state.session && snapshotKey(snapshot()) !== state.saved; }
  async function prepareDefaults() { requireSettledLinkedChange(); if (state.busy) throw new Error("Wait for the takeoff operation to finish."); return { session: null, saved: null }; }
  async function prepareProject(value, sessionId) { requireSettledLinkedChange(); if (state.busy) throw new Error("Wait for the takeoff operation to finish."); if (!value) return prepareDefaults(); if (!sessionId) throw new Error("This project has takeoffs but no authorised evidence session. Reopen the project from its companion folder."); const session = await api(`/sessions/${sessionId}`); return { session, saved: snapshotKey(session.snapshot) }; }
  function applyProject(prepared, { preservePrevious = false } = {}) {
    state.ui?.documentMenu?.close(false);
    state.showDeleted = false; state.deletedOffset = 0; state.deletedHistory = null; state.deletedFilterContext = null;
    if (state.ui?.showDeleted) state.ui.showDeleted.checked = false;
    requireSettledLinkedChange();
    if (state.pageError?.notice && state.ui?.message?.getAttribute("role") === "alert" && window.CeasefireI18n.source(state.ui.message) === state.pageError.notice) message();
    if (state.ui?.message.hidden) releaseMessageSpace();
    state.graphicHidden = new Set(); state.signatureHidden = new Set(); state.signatureDraft = null; state.annotationHidden = new Set(); state.annotationSelected = null; state.graphicSelected = null; state.signatureSelected = null; state.graphicSelected = null;
    state.visualSample?.cancel(); state.visualSearch?.close(); state.ocrLayer?.close();
    cancelSearch(true);
    invalidateLinkedThickness();
    state.thicknessFilterNeedsRender = false; state.thicknessFilterEditor = null;
    const prior = state.session?.session_id;
    resetCountDraft();
    state.lengthClipboard = null; state.pdfMarkupClipboard = null; state.annotationClipboard = null; state.physicalClipboard = null; state.pastePointer = null;
    resetPlanInteraction();
    cancelSelectionGesture(); state.autoScalePages?.clear(); if (state.settingsEditor) clearTimeout(state.settingsEditor.timer); state.settingsOpen = false; state.settingsDirty = false; state.settingsEditor = null;
    const physical = state.physicalUI; state.physicalUI = null; physical?.destroy(); state.physicalSelected.clear(); state.physicalVisible.clear(); state.physicalHovered = null; state.physicalPreviews.clear(); state.physicalScope = "defect_reports"; state.physicalDetailsOpen = false; state.physicalPlacing = false;
    state.generation = (state.generation || 0) + 1; state.opening = null; state.openingWorkspace = null; ++state.renderId; ++state.searchId; state.pending?.cancel?.(); void releaseDocuments();
    state.session = null; state.railKey = null; state.pageError = null; state.saved = prepared.saved; state.document = null; state.page = 1; state.calibration = ""; state.calibrationContext = null; state.calibrationSelections.clear(); state.viewportSelection = ""; state.calibrationTarget = null; state.viewportsOpen = false; state.selected.clear(); state.hidden.clear(); state.points = []; state.pendingViewport = null; state.zoomAnchor = null; state.retraceId = null; state.exclusionItemId = null; state.formDirty = false; state.tool = "select"; state.viewport = null; state.searchHits = []; state.resultMap.clear();
    if (prepared.session) accept(prepared.session);
    if (!preservePrevious && prior && prior !== state.session?.session_id) void discardPreparedSession(prior);
    if (state.ui) { renderData(); state.ui.pageWrap.hidden = true; state.ui.empty.hidden = false; state.ui.searchResults.replaceChildren(); }
  }
  async function discardPreparedSession(sessionId) { if (sessionId && sessionId !== state.session?.session_id) await api(`/sessions/${sessionId}/close`, {}).catch(() => {}); }
  function markProjectSaved(value, captured) { requireSettledLinkedChange(); if (!value) return; if (snapshotKey(snapshot()) === snapshotKey(captured || value)) { state.saved = snapshotKey(value); if (state.session) state.session.snapshot = clone(value); } else state.saved = snapshotKey(captured || value); window.CeasefireProject?.changed?.(); }

  async function completeProjectSnapshot() {
    requireSettledLinkedChange();
    await flushSettings();
    await state.queue;
    await state.physicalUI?.completePendingEdits?.();
    await state.queue;
    return projectSnapshot();
  }
  function scheduleBindings(calculatorId, row) { return (snapshot()?.transfers || []).filter(binding => binding.calculator_id === calculatorId && binding.row === row && binding.status !== "detached"); }
  async function showSource(itemId) { build(); await window.CeasefireTakeoffNavigation?.show?.(); if (!items().some(item => item.id === itemId)) { await safely(() => manageLinkedRows(itemId)); return; } await selectItem(itemId); }
  window.CeasefireTakeoffs = { open, selectWorkspace, refreshNavigation, projectSnapshot, projectFingerprint, prepareProject, applyProject, prepareDefaults, markProjectSaved, hasUnsavedChanges, completeProjectSnapshot, documentationExport,
    planSource: () => ({ project_id:snapshot()?.project_id, documents:documents(), session_id:state.session?.session_id }),
    hasPendingOperation: () => !!(state.busy || state.linkedRecovery),
    hasLinkedRecovery: () => !!state.linkedRecovery,
    sessionId: () => state.session?.session_id, referenceRevision: () => state.session?.revision, scheduleBindings, showSource, discardPreparedSession, calculatorDraftChanged,
    exportRegister: format => safely(() => { if (state.busy || state.modal || !state.session) throw new Error("Finish the current takeoff operation before downloading."); return exportRegister(format); }),
    exportPhysical: format => safely(async () => {
      if (state.busy || state.modal || !state.session || state.mode !== "physical") throw new Error("Finish the current physical operation before downloading.");
      requireFinishedEdits(); working(true);
      try { return await exportPhysical(format); } finally { working(false); }
    }),
    downloadDrawing: () => safely(() => downloadTakeoff("marked-pdf")), downloadMarkup: (kind, control) => safely(() => downloadMarkup(kind, control)) };
})();
