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
  const uiButton = (source, action, cls = "button secondary", args = []) => { const element = button("", action, cls); return window.CeasefireI18n?.nodeText ? window.CeasefireI18n.nodeText(element, source, args) : uiText(element, source, args); };

  const kinds = ["penetration", "technical"], titles = { penetration: "Firestopping Library", technical: "Technical Library" };
  const state = { current: null, metadata: null, metadataRequest: null, metadataAbort: null, panes: new Map(), history: [] };
  let metadataRevision = 0;
  const $ = id => document.getElementById(id);
  const canUseTechnicalActions = () => !window.ClassifireAccess?.user?.account_type
    || window.ClassifireAccess.user.account_type === "admin";
  const node = (tag, className = "", text) => { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = String(text); return el; };
  const uiTerm = (source, args = []) => window.CeasefireI18n?.term ? window.CeasefireI18n.term(source, args) : String(source).replace(/\{(\d+)\}/g, (match, index) => args[index] === undefined ? match : String(typeof args[index] === "function" ? args[index]() : args[index]));
  const clone = value => JSON.parse(JSON.stringify(value));

  function libraryPrice(price) {
    const source = String(price.label || "").trim();
    const label = !source || source.toLowerCase() === "workbook price" || source === "Library price"
      ? uiTerm("Library price") : source;
    const amount = Number.isFinite(price.amount) ? () => window.ClassifireCurrency.format(price.amount) : uiTerm("Price unavailable");
    return uiNode("p", "library-record-price", "{0}: {1}", [label, amount]);
  }
  const artworkLabel = label => ["diagrams & figures", "artistic illustration", "illustration", "source diagram"].includes(String(label).trim().toLowerCase());
  const fieldLabel = (kind, label, column) => artworkLabel(label) ? "Illustration" : kind !== "penetration" ? label
    : label === "Type" && column === "J" ? "Category"
    : ["Item(s)", "Items/Services"].includes(label) ? "Description"
    : ["System", "System Install", "System/Install"].includes(label) ? "System/Install Details" : label;
  const validId = value => typeof value === "string" && value.length > 0;
  const validAssetId = value => typeof value === "string" && /^[A-Za-z0-9_-]+$/.test(value);
  const linkFacets = [["report", "Report"], ["substrate", "Substrate"], ["orientation", "Orientation"], ["manufacturer", "Manufacturer"], ["type", "Type"], ["category", "Category"], ["services", "Services"], ["frl", "FRL"]];
  const validDiagramUrl = value => typeof value === "string" && /^\/api\/libraries\/penetration\/[a-z0-9][a-z0-9_-]{0,119}\/image$/.test(value);
  const integer = (value, fallback = 0) => Number.isSafeInteger(value) && value >= 0 ? value : fallback;
  const valueText = value => value === null || value === undefined || value === "" ? "Not recorded" : typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  const button = (text, action, className = "button secondary") => { const el = node("button", className, text); el.type = "button"; el.addEventListener("click", action); return el; };
  const symbolButton = (symbol, label, action) => {
    const el = button("", action, "button secondary icon-only");
    const icon = symbol ? node("span", symbol === "+" ? "button-symbol add-symbol" : "button-symbol", symbol) : node("span", "trash-artwork"); icon.setAttribute("aria-hidden", "true");
    el.append(icon); uiAttr(el, "title", label); uiAttr(el, "aria-label", label); return el;
  };
  const backButton = (label, action) => {
    const control = symbolButton("←", label, action);
    control.classList.add("app-back-button");
    return control;
  };
  async function request(path, signal, payload) {
    const endActivity = window.CeasefireActivity?.begin();
    const options = { headers: { Accept: "application/json" }, signal };
    if (payload) {
      options.method = "POST"; options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(payload);
    }
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          signal?.throwIfAborted?.();
          const response = await fetch(path, options);
          if (response.ok) return await response.json();
          const data = await response.json().catch(() => ({}));
          const error = new Error(data.error || `The library could not be read (${response.status}).`);
          error.status = response.status; throw error;
        } catch (error) {
          const transient = error.name === "TypeError" || [408, 502, 503, 504].includes(error.status);
          if (payload || attempt || signal?.aborted || !transient) throw error;
          await new Promise(resolve => setTimeout(resolve, 350));
        }
      }
    } finally { endActivity?.(); }
  }
  async function metadata() {
    if (state.metadata) return state.metadata;
    if (!state.metadataRequest) {
      state.metadataAbort = new AbortController();
      const pending = request("/api/libraries", state.metadataAbort.signal); state.metadataRequest = pending;
      try {
        const data = await pending;
        if (state.metadataRequest === pending) state.metadata = data;
        return data;
      } finally { if (state.metadataRequest === pending) { state.metadataRequest = null; state.metadataAbort = null; } }
    }
    return state.metadataRequest;
  }
  function message(pane, text = "", error = false, args = []) {
    uiText(pane.message, text, args); pane.message.hidden = !text;
    pane.message.className = `message${error ? " error" : " info"}`;
    window.CeasefireNotifications?.show(pane.message);
  }
  function paneFor(kind) {
    if (state.panes.has(kind)) return state.panes.get(kind);
    const pager = window.ClassifirePagination.create(kind === "penetration" ? "firestopping" : "technical-library");
    const pane = { kind, search: "", filters: {}, pager, data: null, dataQuery: null, detail: null, selected: null,
      listRevision: 0, detailRevision: 0, openRevision: 0, listAbort: null, detailAbort: null, timer: null, filterStamp: null, busy: false,
      linkSession: null, addPending: new Map(), addErrors: new Map(), deletePending: new Set(), deleteButtons: new Map(), unlinkPending: new Set(), unlinkButtons: new Map(),
      scheduleButtons: new Map(), actionMessages: new Map(), quantityBadges: new Map(), documentCleanup: null, documentPending: null, documentControls: [] };
    const root = $(kind + "-library-workspace");
    pane.loading = node("p", "helper library-loading"); pane.loading.hidden = true; pane.loading.setAttribute("role", "status");
    pane.message = node("div", "message"); pane.message.hidden = true; pane.message.setAttribute("role", "status");
    pane.projectDrafts = node("section", "card library-project-drafts"); pane.projectDrafts.hidden = true; uiAttr(pane.projectDrafts, "aria-label", "Project library drafts");
    pane.linkPanel = node("section", "card library-link-picker"); pane.linkPanel.hidden = true; pane.linkPanel.dataset.libraryLinkPicker = kind;
    pane.list = node("section", "card library-browser"); uiAttr(pane.list, "aria-label", "{0} records", [() => window.CeasefireI18n?.translate(titles[kind]) || titles[kind]]);
    const controls = node("div", "library-controls"), label = node("label", "field library-search");
    pane.searchInput = node("input"); pane.searchInput.type = "search"; pane.searchInput.maxLength = 400;
    uiAttr(pane.searchInput, "placeholder", kind === "penetration" ? "Search firestopping records…" : "Search systems and technical references…");
    pane.searchInput.dataset.librarySearch = kind;
    label.append(uiNode("span", "", "Search {0}", [uiTerm(titles[kind])]), pane.searchInput);
    pane.refresh = symbolButton("↻", "Refresh", () => refresh(pane)); pane.refresh.className += " refresh-button"; pane.refresh.dataset.libraryRefresh = kind;
    controls.append(label, pane.refresh);

    pane.filterControls = node("div", "library-filters");
    pane.count = node("p", "helper library-count"); pane.count.setAttribute("role", "status"); pane.count.dataset.libraryCount = kind;
    pane.results = node("div", "library-results"); pane.results.dataset.libraryResults = kind;
    pane.results.setAttribute("aria-busy", "false");
    pane.pagination = node("nav"); pane.pagination.hidden = true;
    uiAttr(pane.pagination, "aria-label", "{0} result pages", [uiTerm(titles[kind])]);
    pane.list.append(controls, pane.filterControls, pane.count, pane.results, pane.pagination);
    pane.detailPanel = node("section", "card library-detail"); pane.detailPanel.hidden = true; pane.detailPanel.dataset.libraryDetail = kind;
    root.replaceChildren(pane.loading, pane.message, pane.projectDrafts, pane.linkPanel, pane.list, pane.detailPanel);
    pane.searchInput.addEventListener("input", () => {
      pane.search = pane.searchInput.value.trim(); pane.pager.reset();
      invalidateList(pane); setBusy(pane, true); uiText(pane.count, "Searching…");
      pane.timer = setTimeout(() => loadList(pane), 250);
    });
    state.panes.set(kind, pane); return pane;
  }
  function invalidateList(pane) {
    clearTimeout(pane.timer); ++pane.listRevision; pane.listAbort?.abort(); pane.listRequest = null;
  }
  function setBusy(pane, busy) {
    pane.busy = busy; pane.results.setAttribute("aria-busy", String(busy));
    pane.pagination.inert = busy;
    pane.pagination.hidden = !pane.data;
  }
  function queryFor(pane) {
    const query = new URLSearchParams();
    if (pane.search) query.set("search", pane.search);
    for (const [key, value] of Object.entries(pane.filters)) if (value) query.set(key, value);
    query.set("offset", String((pane.pager.page - 1) * pane.pager.pageSize)); query.set("limit", String(pane.pager.pageSize));
    return query.toString();
  }
  const filterOptions = control => [...control.children].flatMap(child => String(child.tagName).toLowerCase() === "optgroup" ? [...child.children] : [child]);
  function substrateOrientation(options, value) {
    const group = options?.find(option => option.value === value)?.group;
    return { Walls: "Vertical", Floors: "Horizontal", Ceilings: "Horizontal" }[group];
  }
  function appendFilterOptions(control, options, key) {
    const groups = new Map(), seen = new Set(filterOptions(control).map(option => option.value));
    for (const option of options || []) {
      const value = option && typeof option === "object" ? option.value : option, text = option && typeof option === "object" ? option.label : option;
      if (typeof value !== "string" || !value.trim() || !["string", "undefined"].includes(typeof text) || seen.has(value)) continue;
      const service = key === "services" || key === "service_type";
      const caption = service ? (window.CeasefirePenetrationPresentation?.serviceLabel(text ?? value) ?? text ?? value) : (text ?? value);
      const entry = service || ["type","penetration_type","category","orientation"].includes(key)
        ? uiNode("option", "", caption) : node("option", "", caption);
      entry.value = value; seen.add(value);
      const name = typeof option?.group === "string" && option.group.trim() && (
        key === "substrate" && ["Walls", "Floors", "Ceilings", "Other"].includes(option.group) ||
        ["services", "service_type", "report", "document"].includes(key) || key === "frl" && /^\d+$/.test(option.group)) ? option.group : null;
      if (name) {
        if (!groups.has(name)) {
          const group = node("optgroup");
          if (["report", "document"].includes(key)) group.setAttribute("label", name);
          else if (key === "frl") uiAttr(group, "label", "{0} minutes", [name]);
          else uiAttr(group, "label", name);
          groups.set(name, group); control.append(group);
        }
        groups.get(name).append(entry);
      } else control.append(entry);
    }
  }
  function renderFilterControls(container, filters, values, onChange) {
    if (values.type === 'Cast-in') values.type = 'Core hole';
    const visible = (Array.isArray(filters) ? filters : []).filter(filter => typeof filter.key === "string" && !["search", "offset", "limit", "technical_reference"].includes(filter.key));
    const controls = new Map();
    const select = (key, value) => {
      values[key] = value;
      const control = controls.get(key);
      control.value = value;
      control.classList.toggle("library-filter-active", !!value);
    };
    container.replaceChildren(...visible.map(filter => {
      const label = node("label", "field"), control = node("select");
      const all = uiNode("option", "", "All {0}", [uiTerm(filter.label || filter.key)]);
      all.value = "";
      control.dataset.libraryFilter = filter.key;
      controls.set(filter.key, control);
      control.append(all);
      appendFilterOptions(control, filter.options, filter.key);
      const selected = values[filter.key] || "";
      if (selected && !filterOptions(control).some(option => option.value === selected)) {
        const retained = node("option", "", selected); retained.value = selected; control.append(retained);
      }
      control.value = selected;
      control.classList.toggle("library-filter-active", !!selected);
      control.addEventListener("change", () => {
        select(filter.key, control.value);
        if (filter.key === "substrate" && controls.has("orientation")) {
          const orientation = substrateOrientation(filter.options, control.value);
          if (orientation && filterOptions(controls.get("orientation")).some(option => option.value === orientation)) {
            select("orientation", orientation);
          }
        }
        onChange();
      });
      label.append(uiNode("span", "", filter.label || filter.key), control);
      return label;
    }));
  }
  function renderFilters(pane, filters) {
    const stamp = JSON.stringify([filters, pane.filters]);
    if (stamp === pane.filterStamp) return;
    pane.filterStamp = stamp;
    renderFilterControls(pane.filterControls, filters, pane.filters, () => { pane.pager.reset(); loadList(pane); });
  }
  function renderListCount(pane) {
    const data = pane.data;
    const total = integer(data.total);
    const offset = integer(data.offset, pane.pager.range(total).start);
    const length = Array.isArray(data.items) ? data.items.length : 0;
    uiText(pane.count, ...(total ? ["Showing {0}–{1} of {2} records", [offset + 1, Math.min(offset + length, total), total]] : ["No matching records.", []]));
  }
  function renderList(pane) {
    const data = pane.data, items = Array.isArray(data.items) ? data.items : [];
    const display = pane.kind === "technical" ? technicalSummary : compactTechnical;
    const total = integer(data.total);
    renderListCount(pane);
    for (const key of pane.scheduleButtons.keys()) if (key.startsWith("list:")) { pane.scheduleButtons.delete(key); pane.actionMessages.delete(key); }
    for (const key of pane.deleteButtons.keys()) if (key.startsWith("list:")) pane.deleteButtons.delete(key);
    for (const key of pane.quantityBadges.keys()) if (key.startsWith("list:")) pane.quantityBadges.delete(key);
    pane.results.replaceChildren(...(items.length ? items.map(item => {
      const card = node("article", "library-result"), title = button(window.LibraryDetailText.displayTitle(item, display), () => navigate(pane.kind, item.id), "library-record-link");
      title.dataset.libraryRecord = item.id;
      if (pane.kind === "penetration") { const heading = node("div", "library-record-heading"); heading.append(title, quantityBadge(pane, item.id, "list")); card.append(heading); }
      else { title.classList.add(summaryClass(item)); card.append(title); }
      const subtitle = window.LibraryDetailText.displaySubtitle(item, display);
      if (subtitle) card.append(node("p", `library-subtitle ${summaryClass(item)}`, subtitle));
      const excerpt = item.summary && node("p", "library-excerpt", display(item.summary));
      if (pane.kind === "technical" && excerpt) card.append(excerpt);
      if (item.price) card.append(libraryPrice(item.price));
      if (pane.kind !== "technical" && excerpt) card.append(excerpt);
      if (Number.isSafeInteger(item.related_count)) card.append(uiNode("p", "helper", "{0} related {1}", [item.related_count, () => window.CeasefireI18n?.translate(pane.kind === "penetration" ? "technical references" : "firestopping records") || (pane.kind === "penetration" ? "technical references" : "firestopping records")]));
      card.append(itemActions(pane, item, "list"));
      return card;
    }) : [uiNode("p", "empty-state", "Try a different search or filter.")]));
    pane.pagination.replaceChildren(pane.pager.render(total, () => {
      loadList(pane); pane.list.scrollIntoView?.({ block: "start" });
    }));
    renderFilters(pane, data.filters || libraryInfo(pane)?.filters || []); setBusy(pane, false);
  }
  function actionContext(pane) { return JSON.stringify([state.current, pane.openRevision, pane.selected, queryFor(pane)]); }
  function updateQuantity(badge, id) {
    const quantity = window.CeasefirePenetrations?.libraryQuantity?.(id);
    const available = typeof quantity === "number" && Number.isFinite(quantity);
    badge.hidden = quantity === undefined;
    uiText(badge, ...(available ? ["Quantity: {0}", [quantity]] : ["Quantity unavailable", []]));
    uiAttr(badge, "aria-label", available ? "Current schedule quantity: {0}" : "Current schedule quantity unavailable", available ? [quantity] : []);
  }
  function quantityBadge(pane, id, place) {
    const badge = node("span", "library-schedule-quantity"); badge.dataset.libraryQuantity = id; badge.setAttribute("role", "status");
    pane.quantityBadges.set(`${place}:${id}`, badge); updateQuantity(badge, id); return badge;
  }
  function scheduleChanged() {
    const pane = state.panes.get("penetration"); if (!pane) return;
    for (const badge of pane.quantityBadges.values()) updateQuantity(badge, badge.dataset.libraryQuantity);
  }
  function itemActions(pane, item, place) {
    const actions = node("div", "library-item-actions");
    if (pane.kind === "technical" && !canUseTechnicalActions()) return actions;
    if (pane.kind === "penetration" && item.editable) { const edit = uiButton("Edit", () => editItem(pane, item.id), "button library-edit-button"); edit.dataset.libraryEdit = item.id; actions.append(edit); }
    const link = symbolButton("🔗︎", "Link Library Item", () => openLinkPicker(pane, item, link)); link.className += " link-action-button"; link.dataset.libraryLink = item.id;
    const add = button("", () => pane.kind === "technical" ? applyTechnicalToSchedule(pane, item) : addToSchedule(pane, item.id), "button secondary takeoff-physical-icon-action library-add-transfer takeoff-preview-transfer");
    const transfer = node("img", "takeoff-transfer-icon"); transfer.src = "/icons/takeoff-transfer.png"; transfer.alt = ""; transfer.width = transfer.height = 24; transfer.setAttribute("aria-hidden", "true");
    add.append(transfer, uiNode("span", "sr-only", "Add to Schedule"));
    add.dataset.libraryAdd = item.id; uiAttr(add, "title", "Add to Schedule"); uiAttr(add, "aria-label", "Add to Schedule");
    const status = node("p", "message error library-action-message", pane.addErrors.get(item.id) || ""); status.hidden = !status.textContent; status.setAttribute("role", "status");
    if (pane.kind === "penetration") {
      const remove = button("", () => deleteItem(pane, item), "button library-delete library-delete-button trash-button");
      const icon = node("span", "library-trash-icon");
      icon.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 10.5v6M14 10.5v6"></path></svg>';
      icon.setAttribute("aria-hidden", "true"); remove.append(icon);
      const itemTitle = window.LibraryDetailText.displayTitle(item);
      uiAttr(remove, "title", "Remove {0} from the {1}", [itemTitle, uiTerm(titles[pane.kind])]);
      uiAttr(remove, "aria-label", "Remove {0} from the {1}", [itemTitle, uiTerm(titles[pane.kind])]); remove.dataset.libraryDelete = item.id;
      remove.disabled = pane.deletePending.has(item.id); pane.deleteButtons.set(`${place}:${item.id}`, remove);
      actions.append(remove);
    }
    add.disabled = pane.addPending.has(item.id); pane.scheduleButtons.set(`${place}:${item.id}`, add); pane.actionMessages.set(`${place}:${item.id}`, status);
    actions.append(link, add);
    if (place === "detail") actions.append(technicalDocumentMenu(pane, item));
    actions.append(status);
    return actions;
  }
  async function deleteItem(pane, item) {
    const id = item.id;
    if (pane.deletePending.has(id)) return;
    const confirm = window.CeasefirePenetrationNavigation?.confirm;
    if (!confirm) { message(pane, "The deletion confirmation is unavailable. Reload the application and try again.", true); return; }
    const itemTitle = window.LibraryDetailText.displayTitle(item);
    if (!await confirm(`Remove ${titles[pane.kind]} item?`, uiTerm("{0} will be removed from the {1}.", [itemTitle, uiTerm(titles[pane.kind])]), "Remove item")) return;
    pane.deletePending.add(id);
    for (const control of pane.deleteButtons.values()) if (control.dataset.libraryDelete === id) control.disabled = true;
    try {
      const receipt = await request(`/api/libraries/penetration/${encodeURIComponent(id)}/delete`, null, {});
      if (receipt.deleted !== true || receipt.id !== id) throw new Error("The server did not confirm the deletion.");
      const stillViewingDeletedItem = state.current === pane.kind && (pane.selected === id || pane.selected === null);
      invalidate();
      if (stillViewingDeletedItem) {
        pane.selected = null; pane.detail = null; state.history = [];
        await open(pane.kind, { list: true });
        message(pane, "{0} was removed from the {1}.", false, [itemTitle, uiTerm(titles[pane.kind])]);
      }
    } catch (error) {
      message(pane, "The library item was not removed. {0}", true, [() => window.CeasefireI18n?.translate(error.message) || error.message]);
    } finally {
      pane.deletePending.delete(id);
      for (const control of pane.deleteButtons.values()) if (control.dataset.libraryDelete === id) control.disabled = false;
    }
  }
  async function addToSchedule(pane, id) {
    if (pane.addPending.has(id)) return;
    const token = {}, context = actionContext(pane); pane.addPending.set(id, token); pane.addErrors.delete(id); message(pane);
    for (const [key, status] of pane.actionMessages) if (key === `list:${id}` || key === `detail:${id}`) { uiText(status, "", []); status.hidden = true; }
    for (const control of pane.scheduleButtons.values()) if (control.dataset.libraryAdd === id) control.disabled = true;
    try {
      const receipt = await window.CeasefirePenetrations.addLibraryItem(id);
      scheduleChanged();
      if (context === actionContext(pane) && receipt?.added) {
        const text = receipt.message || "Added to the Firestopping Schedule using its current prices and allowances.";
        for (const [key, status] of pane.actionMessages) if (key === `list:${id}` || key === `detail:${id}`) {
          uiText(status, text); status.hidden = false; status.className = "message library-action-message";
        }
      }
    }
    catch (error) {
      if (context === actionContext(pane)) {
        const text = `The library item could not be added to the schedule. ${error.message}`; pane.addErrors.set(id, text);
        for (const [key, status] of pane.actionMessages) if (key === `list:${id}` || key === `detail:${id}`) { uiText(status, text); status.hidden = false; status.className = "message error library-action-message"; }
      }
    }
    finally {
      if (pane.addPending.get(id) === token) pane.addPending.delete(id);
      for (const control of pane.scheduleButtons.values()) if (control.dataset.libraryAdd === id) control.disabled = false;
    }
  }
  async function applyTechnicalToSchedule(pane, item) {
    try {
      if (!window.CeasefirePenetrations?.applyTechnicalReference) throw new Error("The Firestopping Schedule is unavailable.");
      const receipt = await window.CeasefirePenetrations.applyTechnicalReference(item.id);
      if (receipt?.applied) message(pane, "The selected report and system were assigned to {0} schedule rows.", false, [receipt.row_ids.length]);
    } catch (error) { message(pane, error.message, true); }
  }
  function closeLinkPicker(pane) {
    const session = pane.linkSession; if (!session) return;
    clearTimeout(session.timer); session.abort?.abort(); ++session.revision; pane.linkSession = null; pane.linkPanel.hidden = true;
    pane.list.hidden = !!pane.selected; pane.detailPanel.hidden = !pane.selected;
  }
  function linkMessage(session, text = "", error = false) {
    uiText(session.message, text); session.message.hidden = !text; session.message.className = `message${error ? " error" : " info"}`;
  }
  function updateLinkSave(session) {
    const count = session.selected.size;
    uiText(session.save, ...(count ? ["Save links ({0})", [count]] : ["Save links", []]));
    session.save.disabled = !count || session.busy || session.saving || !session.available;
    uiText(session.selectionCount, "{0} selected {1}. Selections are kept across search, filters and pages.", [count, () => window.CeasefireI18n?.translate(count === 1 ? "reference" : "references") || (count === 1 ? "reference" : "references")]);
  }
  function renderLinkFilters(pane, session, filters) {
    // Use the same server-owned definitions as Technical Library discovery.
    // A missing/malformed facet stays unavailable; no fact or rating is inferred.
    session.filterDefinitions = filters;
    const definitions = new Map();
    for (const filter of Array.isArray(filters) ? filters : []) {
      if (!filter || ![...linkFacets.map(([key]) => key), "document", "service_type", "penetration_type"].includes(filter.key) || !Array.isArray(filter.options)) continue;
      const facet = ({document:"report",service_type:"services",penetration_type:"type"})[filter.key] || filter.key;
      if (definitions.has(facet)) { definitions.set(facet, null); continue; }
      definitions.set(facet, filter);
    }
    session.filterInputs = [];
    session.filterControls.replaceChildren(...linkFacets.map(([key, title]) => {
      const definition = definitions.get(key), queryKey = definition?.key || key, label = node("label", "field"), control = node("select"), all = uiNode("option", "", ...(definition ? ["All {0}", [uiTerm(title)]] : ["{0} unavailable", [uiTerm(title)]])); all.value = "";
      control.dataset.libraryLinkFilter = queryKey; control.append(all); control.disabled = !definition || session.saving;
      appendFilterOptions(control, definition?.options, queryKey);
      const selected = session.filters[queryKey] || "";
      if (selected && !filterOptions(control).some(item => item.value === selected)) { const retained = node("option", "", selected); retained.value = selected; control.append(retained); }
      control.value = selected;
      control.classList.toggle("library-filter-active", !!selected);
      control.addEventListener("change", () => {
        if (pane.linkSession !== session || session.saving || control.disabled) return;
        control.classList.toggle("library-filter-active", !!control.value); session.filters[queryKey] = control.value; session.offset = 0; loadLinkResults(pane, session);
      });
      session.filterInputs.push(control); label.append(uiNode("span", "", title), control); return label;
    }));
  }
  function openLinkPicker(pane, item, opener) {
    closeLinkPicker(pane); invalidateList(pane); message(pane);
    const session = { id: item.id, targetKind: pane.kind === "technical" ? "penetration" : "technical", search: "", filters: {}, offset: 0, limit: 20, total: 0, selected: new Set(), revision: 0, abort: null, timer: null, busy: false, saving: false, available: false, choices: [], filterInputs: [] };
    pane.linkSession = session; pane.list.hidden = pane.detailPanel.hidden = true; pane.linkPanel.hidden = false;
    const heading = uiNode("h3", "", "Link Library Item"); heading.id = "library-link-heading"; heading.tabIndex = -1; pane.linkPanel.setAttribute("aria-labelledby", heading.id);
    const cancel = uiButton("Cancel", async () => {
      if (pane.linkSession !== session || session.saving) return;
      closeLinkPicker(pane); const revision = pane.openRevision + 1; await open(pane.kind, pane.selected || { list: true });
      if (state.current === pane.kind && pane.openRevision === revision && !pane.linkSession) (opener.isConnected === false ? pane.searchInput : opener).focus({ preventScroll: true });
    }, "button secondary"); cancel.dataset.libraryLinkCancel = ""; session.cancel = cancel;
    const controls = node("div", "library-controls"), label = node("label", "field library-search"); session.searchInput = node("input"); session.searchInput.type = "search"; session.searchInput.maxLength = 400; session.searchInput.dataset.libraryLinkSearch = "";
    label.append(uiNode("span", "", "Search {0}", [titles[session.targetKind]]), session.searchInput);
    session.refresh = uiButton("Search", () => loadLinkResults(pane, session), "button secondary"); controls.append(label, session.refresh);
    session.clear = uiButton("Clear filters", () => { if (pane.linkSession !== session || session.saving) return; session.search = ""; session.searchInput.value = ""; session.filters = {}; session.offset = 0; loadLinkResults(pane, session); }, "button secondary"); session.clear.dataset.libraryLinkClear = ""; controls.append(session.clear);
    session.filterControls = node("div", "library-filters library-link-filters");
    session.message = node("div", "message"); session.message.hidden = true; session.message.setAttribute("role", "status");
    session.count = node("p", "helper"); session.count.setAttribute("role", "status"); session.results = node("div", "library-link-results");
    session.selectionCount = node("p", "helper library-link-selection"); session.selectionCount.setAttribute("role", "status");
    session.previous = uiButton("Previous", () => { if (session.busy || session.saving || pane.linkSession !== session) return; session.offset = Math.max(0, session.offset - session.limit); loadLinkResults(pane, session); }, "button secondary");
    session.next = uiButton("Next", () => { if (session.busy || session.saving || pane.linkSession !== session) return; session.offset += session.limit; loadLinkResults(pane, session); }, "button secondary");
    session.save = uiButton("Save links", () => saveLink(pane, session), "button link-action-button"); session.save.dataset.libraryLinkSave = ""; session.save.disabled = true;
    const pages = node("nav", "library-pagination"); uiAttr(pages, "aria-label", "Technical reference choices"); pages.append(session.previous, session.next);
    const actions = node("div", "library-item-actions"); actions.append(session.save, cancel);
    pane.linkPanel.replaceChildren(heading, node("p", "library-subtitle", window.LibraryDetailText.displayTitle(item)), uiNode("p", "helper", "Choose one or more items from {0} to link.", [titles[session.targetKind]]), controls, session.filterControls, session.message, session.count, session.selectionCount, session.results, pages, actions);
    renderLinkFilters(pane, session, state.metadata?.libraries?.find(library => library.id === session.targetKind)?.filters); updateLinkSave(session);
    session.searchInput.addEventListener("input", () => {
      if (session.saving || pane.linkSession !== session) return;
      session.search = session.searchInput.value.trim(); session.offset = 0; session.busy = true; ++session.revision; session.abort?.abort(); clearTimeout(session.timer); session.save.disabled = session.previous.disabled = session.next.disabled = true; uiText(session.count, "Searching…");
      session.timer = setTimeout(() => loadLinkResults(pane, session), 250);
    });
    heading.focus({ preventScroll: true }); pane.linkPanel.scrollIntoView?.({ block: "start" }); loadLinkResults(pane, session);
  }
  async function loadLinkResults(pane, session) {
    if (pane.linkSession !== session || session.saving) return;
    clearTimeout(session.timer); session.abort?.abort(); session.abort = new AbortController(); const revision = ++session.revision;
    session.busy = true; session.available = false; session.save.disabled = session.previous.disabled = session.next.disabled = true;
    session.choices = []; session.results.replaceChildren(); session.results.setAttribute("aria-busy", "true"); uiText(session.count, "Searching…"); linkMessage(session);
    const query = new URLSearchParams({ search: session.search, offset: String(session.offset), limit: String(session.limit) });
    for (const key of [...linkFacets.map(([key]) => key), "document", "service_type", "penetration_type"]) if (session.filters[key]) query.set(key, session.filters[key]);
    try {
      const data = await request(`/api/libraries/${session.targetKind || "technical"}?${query}`, session.abort.signal);
      if (pane.linkSession !== session || revision !== session.revision) return;
      if (!data || !Array.isArray(data.items) || !Number.isSafeInteger(data.total) || data.total < 0 || !Number.isSafeInteger(data.offset) || data.offset < 0 || data.items.some(item => !item || !validId(item.id)) || new Set(data.items.map(item => item.id)).size !== data.items.length) throw new Error("The Technical Library returned an invalid result page.");
      if (data.offset !== session.offset || data.items.length > session.limit) throw new Error("The Technical Library returned an unexpected result page.");
      if (!data.items.length && data.total > 0 && session.offset >= data.total) { session.offset = Math.floor((data.total - 1) / session.limit) * session.limit; await loadLinkResults(pane, session); return; }
      if (data.items.length && data.offset + data.items.length > data.total) throw new Error("The Technical Library returned an inconsistent result count.");
      session.total = integer(data.total); session.offset = integer(data.offset, session.offset);
      session.available = true; renderLinkFilters(pane, session, data.filters);
      const items = Array.isArray(data.items) ? data.items : [];
      uiText(session.count, ...(session.total ? ["Showing {0}–{1} of {2} technical records", [session.offset + 1, session.offset + items.length, session.total]] : ["No matching technical records.", []]));
      session.results.replaceChildren(...items.map(item => {
        const choice = node("label", "library-link-choice"), input = node("input"), description = node("span"); input.type = "checkbox"; input.value = item.id; input.checked = session.selected.has(item.id); input.dataset.libraryLinkChoice = item.id;
        description.append(node("strong", summaryClass(item), window.LibraryDetailText.displayTitle(item, technicalSummary)));
        const subtitle = window.LibraryDetailText.displaySubtitle(item, technicalSummary);
        if (subtitle) description.append(node("span", `helper ${summaryClass(item)}`, subtitle));
        input.addEventListener("change", () => { if (pane.linkSession !== session || revision !== session.revision || session.busy || session.saving) return; if (input.checked) session.selected.add(item.id); else session.selected.delete(item.id); updateLinkSave(session); }); session.choices.push(input); choice.append(input, description); return choice;
      }));
    } catch (error) { if (pane.linkSession === session && revision === session.revision && error.name !== "AbortError") { session.total = 0; uiText(session.count, "Technical records unavailable."); linkMessage(session, `${error.message} Use Search to retry.`, true); } }
    finally {
      if (pane.linkSession === session && revision === session.revision) { session.busy = false; session.results.setAttribute("aria-busy", "false"); updateLinkSave(session); session.previous.disabled = session.offset === 0; session.next.disabled = session.offset + session.limit >= session.total; }
    }
  }
  async function saveLink(pane, session) {
    if (pane.linkSession !== session || session.saving || session.busy || !session.available || !session.selected.size) return;
    const technicalIds = [...session.selected]; session.saving = true; session.save.disabled = session.cancel.disabled = session.searchInput.disabled = session.refresh.disabled = session.clear.disabled = session.previous.disabled = session.next.disabled = true; linkMessage(session, "Saving links…");
    for (const control of session.filterInputs) control.disabled = true;
    for (const choice of session.choices) choice.disabled = true;
    try {
      const reverse = pane.kind === "technical";
      const receipt = await request(`/api/libraries/${pane.kind}/${encodeURIComponent(session.id)}/links`, null, reverse ? { penetration_ids: technicalIds } : { technical_ids: technicalIds });
      const receivedIds = reverse ? receipt.penetration_ids : receipt.technical_ids;
      if (receipt.linked !== true || (reverse ? receipt.technical_id : receipt.penetration_id) !== session.id || !Array.isArray(receivedIds) || receivedIds.length !== technicalIds.length || technicalIds.some(id => !receivedIds.includes(id))) throw new Error("The server did not confirm the saved reference links.");
      invalidate();
      if (pane.linkSession !== session || state.current !== pane.kind) return;
      closeLinkPicker(pane); const revision = pane.openRevision + 1; await open(pane.kind, pane.selected || { list: true });
      if (state.current === pane.kind && pane.openRevision === revision) {
        const created = Array.isArray(receipt.created_ids) ? receipt.created_ids.length : 0;
        message(pane, reverse ? "The selected Firestopping Library items are linked." : created ? `${created} technical ${created === 1 ? "reference" : "references"} linked.` : "The selected technical references are already linked.");
      }
    } catch (error) { if (pane.linkSession === session) linkMessage(session, `Saving the reference links was not confirmed. ${error.message} Retry to check the same links.`, true); }
    finally {
      if (pane.linkSession === session) { session.saving = false; session.cancel.disabled = session.searchInput.disabled = session.refresh.disabled = session.clear.disabled = false; renderLinkFilters(pane, session, session.filterDefinitions); for (const choice of session.choices) choice.disabled = false; updateLinkSave(session); session.previous.disabled = session.offset === 0; session.next.disabled = session.offset + session.limit >= session.total; }
    }
  }
  async function unlinkReference(pane, item, link) {
    const penetrationId = pane.kind === "penetration" ? item.id : link.id;
    const technicalId = pane.kind === "technical" ? item.id : link.id;
    const key = `${penetrationId}:${technicalId}`;
    if (pane.unlinkPending.has(key)) return;
    const confirm = window.CeasefirePenetrationNavigation?.confirm;
    if (!confirm) { message(pane, "The unlink confirmation is unavailable. Reload the application and try again.", true); return; }
    const label = pane.kind === "penetration" ? "technical reference" : "firestopping record";
    if (!await confirm(uiTerm("Unlink {0}?", [() => window.CeasefireI18n?.translate(label) || label]), uiTerm("{0} will be unlinked from this library record.", [window.LibraryDetailText.displayTitle(link)]), "Unlink")) return;
    pane.unlinkPending.add(key);
    for (const control of pane.unlinkButtons.values()) if (control.dataset.libraryUnlink === key) control.disabled = true;
    try {
      const receipt = await request(`/api/libraries/penetration/${encodeURIComponent(penetrationId)}/links/remove`, null, { technical_id: technicalId });
      if (receipt.unlinked !== true || receipt.penetration_id !== penetrationId || receipt.technical_id !== technicalId) throw new Error("The server did not confirm the removed reference link.");
      const sameRecord = state.current === pane.kind && pane.selected === item.id;
      invalidate();
      if (sameRecord) { await open(pane.kind, item.id); if (state.current === pane.kind && pane.selected === item.id) message(pane, "{0}{1} unlinked.", false, [label[0].toUpperCase(), label.slice(1)]); }
    } catch (error) { message(pane, "The {0} was not unlinked. {1}", true, [label, () => window.CeasefireI18n?.translate(error.message) || error.message]); }
    finally {
      pane.unlinkPending.delete(key);
      for (const control of pane.unlinkButtons.values()) if (control.dataset.libraryUnlink === key) control.disabled = false;
    }
  }
  async function editItem(pane, id) {
    message(pane);
    try { await window.CeasefireLibraryEditor.open(id); }
    catch (error) { message(pane, "The library item could not be opened for editing. {0}", true, [() => window.CeasefireI18n?.translate(error.message) || error.message]); }
  }
  function libraryInfo(pane) { return state.metadata?.libraries?.find(library => library.id === pane.kind); }
  function loadList(pane) {
    const query = queryFor(pane);
    if (pane.listRequest?.query === query) return pane.listRequest.promise;
    invalidateList(pane);
    pane.listAbort = new AbortController(); setBusy(pane, true); message(pane);
    if (pane.loading.hidden) uiText(pane.count, pane.search ? "Searching…" : "Loading library…");
    const promise = readList(pane, query, pane.listRevision);
    pane.listRequest = {query, promise};
    return promise;
  }
  async function readList(pane, query, revision) {
    try {
      const data = await request(`/api/libraries/${pane.kind}?${query}`, pane.listAbort.signal);
      if (revision !== pane.listRevision || query !== queryFor(pane)) return;
      const requestedPage = pane.pager.page;
      pane.pager.range(integer(data.total));
      if (data.total > 0 && pane.pager.page !== requestedPage) {
        await loadList(pane); return;
      }
      pane.data = data; renderList(pane); pane.dataQuery = queryFor(pane);
    } catch (error) {
      if (revision !== pane.listRevision || error.name === "AbortError") return;
      pane.data = null;
      pane.results.replaceChildren(uiNode("p", "empty-state", "The records could not be loaded.")); uiText(pane.count, "Records unavailable.");
      message(pane, "{0} Use Refresh to try again.", true, [() => window.CeasefireI18n?.translate(error.message) || error.message]);
    } finally {
      if (revision === pane.listRevision) {
        pane.listAbort = null; pane.listRequest = null; setBusy(pane, false);
      }
    }
  }
  function snapshot(pane) { return { kind: pane.kind, id: pane.selected, search: pane.search, filters: clone(pane.filters), page: pane.pager.page, pageSize: pane.pager.pageSize }; }
  function previousLocation(pane) {
    const top = state.history.at(-1);
    return top?.destinationKind === pane.kind && top.destinationId === pane.selected ? top : null;
  }
  function openLocation(kind, selection) {
    if (window.CeasefireLibraryNavigation) return window.CeasefireLibraryNavigation.open(kind, selection);
    // The staff portal hosts only the Technical Library.
    return kind === state.current && open(kind, selection);
  }
  function navigate(kind, id) {
    if (!kinds.includes(kind) || !validId(id)) return;
    if (kind !== state.current && !window.CeasefireLibraryNavigation) return;
    if (state.current) {
      const origin = paneFor(state.current);
      if (!previousLocation(origin)) state.history = [];
      state.history.push({ ...snapshot(origin), destinationKind: kind, destinationId: id });
    }
    if (state.history.length > 40) state.history.shift();
    return openLocation(kind, id);
  }
  async function back(currentPane) {
    const target = previousLocation(currentPane);
    if (!target) {
      state.history = [];
      showList(currentPane);
      currentPane.searchInput.focus();
      return;
    }
    state.history.pop();
    const pane = paneFor(target.kind), priorQuery = queryFor(pane);
    pane.search = target.search; pane.searchInput.value = target.search;
    // Cached dropdowns write to this object. Restore the snapshot in place.
    for (const key of Object.keys(pane.filters)) delete pane.filters[key];
    Object.assign(pane.filters, target.filters);
    pane.pager.restore(target.page, target.pageSize);
    if (priorQuery !== queryFor(pane)) { pane.data = null; pane.filterStamp = null; }
    await openLocation(target.kind, target.id || { list: true });
    if (!target.id && state.current === pane.kind && !pane.list.hidden) pane.searchInput.focus();
  }
  function showList(pane) {
    pane.documentCleanup?.();
    closeLinkPicker(pane);
    ++pane.detailRevision; pane.detailAbort?.abort(); pane.selected = null; pane.detail = null;
    pane.detailPanel.hidden = true; pane.list.hidden = false; message(pane);
    if (!pane.data || pane.dataQuery !== queryFor(pane)) return loadList(pane);
    invalidateList(pane);
    renderListCount(pane);
    renderFilters(pane, pane.data.filters || libraryInfo(pane)?.filters || []); setBusy(pane, false);
  }
  const compactTechnical = value => window.LibraryDetailText.compact(valueText(value));
  const technicalFieldText = (label, value) => window.LibraryDetailText.fieldText(label, valueText(value));
  const technicalSummary = value => technicalFieldText("", value);
  const summaryClass = record => Object.hasOwn(record, "source_code") ? "library-variant-summary" : "library-frl-value";
  const fullReportDiagramUrls = new Set([
    "https://bossfire.com/documents/test-reports/148817%20FTR%20V2.1.pdf",
    "https://bossfire.com/documents/test-reports/CSIRO-FSP-2084.pdf",
    "https://media.promat.com/cert_372004_gb/original/-1398617563/ul-eu-00924-cpr---silverseal-hs-compound.pdf?brand=promatconstruction&market=gb"
  ]);
  function fullReportDiagramLink(diagram) {
    if (!diagram || !fullReportDiagramUrls.has(diagram.url) || !Number.isSafeInteger(diagram.page) || diagram.page < 1 ||
        typeof diagram.caption !== "string" || !diagram.caption.trim()) return null;
    const link = node("a", "", `${diagram.caption.trim()} (full PDF)`);
    link.href = diagram.url + "#page=" + diagram.page;
    link.target = "_blank"; link.rel = "noopener noreferrer";
    return link;
  }
  function imageNode(item, record, paired, customDiagram) {
    const figure = node("figure", "library-image"), image = node("img");
    const label = item.installation_detail ? "Installation detail" : paired ? "Product" : "Illustration";
    uiAttr(image, "alt", label);
    image.loading = "lazy"; image.decoding = "async";
    if (paired) figure.append(uiNode("strong", "", label));
    image.className = "library-image-preview";
    image.src = customDiagram ? item.url.replace(/\/image$/, "/preview")
      : `/api/libraries/images/${encodeURIComponent(item.id)}/preview`;
    window.LibraryDetailText.protectIllustration(image);
    figure.append(image);
    figure.append(window.LibraryDetailText.illustrationCaption(document, record.illustration_contact_url));
    return figure;
  }
  const configurationField = "Service Size / Configuration";
  const tableTargetLabels = new Map([[configurationField, "configuration"], ["Barrier Construction", "barrier construction"]]);
  const fieldTables = field => [...(field.table ? [field.table] : []), ...(Array.isArray(field.tables) ? field.tables : [])];
  const displayedColumns = table => table.columns.map((label, index) => ({ label, index })).filter(column => !["id", "configuration", "source configuration"].includes(String(column.label).trim().replace(/\s+/g, " ").toLowerCase()));
  const frlLabel = label => /\bfrl\b/i.test(String(label).replace(/_/g, " "));
  const validFieldTable = table => table && Array.isArray(table.columns) && Array.isArray(table.rows) && table.rows.every(Array.isArray);
  // Encode every code point so imported labels/IDs cannot create selectors or fragment URLs.
  const anchorPart = value => Array.from(String(value), char => char.codePointAt(0).toString(16)).join("-");
  const tableAnchor = (kind, id, label, index) => `library-table-${kind}-${anchorPart(id)}-${anchorPart(label)}-${index}`;
  function fieldTable(field, index = 0, total = 1, kind = "technical") {
    const display = ["technical", "penetration"].includes(kind) ? compactTechnical : valueText;
    const scroll = node("div", "library-field-table-scroll"), table = node("table", "library-field-table"), head = node("thead"), headings = node("tr"), body = node("tbody");
    const caption = Array.isArray(field.table_captions) ? field.table_captions[index] : null;
    // Technical-table captions are retained as source/audit metadata, not UI copy.
    // Keep the table's field and position as its concise accessible name.
    const hasCaption = kind !== "technical" && typeof caption === "string" && caption.trim();
    const label = `${field.label || "Source"} table${total > 1 ? ` ${index + 1}` : ""}${hasCaption ? `: ${caption}` : ""}`;
    scroll.tabIndex = 0; scroll.setAttribute("role", "region"); scroll.setAttribute("aria-label", label);
    table.setAttribute("aria-label", label);
    if (hasCaption) table.append(node("caption", "", caption));
    // Generated configuration labels stay in the source evidence, not the UI.
    // Map retained columns by their original index so row values stay aligned.
    const columns = displayedColumns(field.table);
    for (const { label } of columns) {
      const rating = frlLabel(label);
      const cell = node("th", rating ? "library-frl-value" : "", rating ? label : display(label));
      cell.setAttribute("scope", "col"); headings.append(cell);
    }
    head.append(headings);
    for (const values of field.table.rows) {
      const row = node("tr");
      for (const column of columns) {
        const value = values[column.index];
        if (frlLabel(column.label)) {
          const cell = node("td", "library-frl-value", value ?? "");
          if (/\s/.test(String(value ?? "").trim())) cell.classList.add("library-frl-conditions");
          row.append(cell);
        } else {
          row.append(node("td", "", kind === "technical" ? technicalFieldText(column.label, value) : display(value)));
        }
      }
      body.append(row);
    }
    table.append(head, body); scroll.append(table); return scroll;
  }
  function configurationLinks(field, targets) {
    if (!Array.isArray(field.table_links)) return [];
    const seen = new Set();
    return field.table_links.flatMap(reference => {
      if (!reference || typeof reference !== "object" || Array.isArray(reference) || Object.keys(reference).length !== 2 || !tableTargetLabels.has(reference.field) || field.label === reference.field || !Number.isSafeInteger(reference.table_index) || reference.table_index < 0) return [];
      const key = `${reference.field}:${reference.table_index}`, fieldTargets = targets.get(reference.field) || [];
      if (seen.has(key)) return [];
      const target = fieldTargets[reference.table_index];
      if (!target) return [];
      seen.add(key);
      const label = `View ${tableTargetLabels.get(reference.field)} table${fieldTargets.length > 1 ? ` ${reference.table_index + 1}` : ""}`;
      const link = node("a", "library-configuration-link", label); link.href = `#${target.id}`;
      link.addEventListener("click", event => {
        event.preventDefault();
        const headerBottom = document.querySelector(".app-top-bar")?.getBoundingClientRect().bottom;
        target.style.scrollMarginTop = `${Number.isFinite(headerBottom) ? Math.max(0, headerBottom) + 16 : 16}px`;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "start", inline: "nearest" });
      });
      return [link];
    });
  }
  function detailNavigation(pane) {
    const nav = node("nav", "library-detail-navigation"); uiAttr(nav, "aria-label", "Library record navigation");
    const toRecord = Boolean(previousLocation(pane)?.id);
    const action = backButton(toRecord ? "Back to previous item" : "Back to results", () => back(pane));
    action.dataset[toRecord ? "libraryBack" : "libraryBackToResults"] = pane.kind;
    nav.append(action);
    return nav;
  }
  function technicalDocumentMenu(pane, data) {
    const technical = pane.kind === "technical";
    const wrapper = node("div", "calculator-document-menu library-document-menu");
    const toggle = button("", () => { if (!toggle.disabled) setOpen(list.hidden); }, "button secondary calculator-document-toggle");
    const icon = node("img", "calculator-document-icon"); icon.src = "/icons/document.png"; icon.alt = ""; icon.width = icon.height = 24; icon.setAttribute("aria-hidden", "true");
    const chevron = node("span", "calculator-document-chevron"); chevron.setAttribute("aria-hidden", "true");
    chevron.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="m6 9 6 6 6-6"></path></svg>';
    toggle.append(icon, uiNode("span", "", "Document"), chevron);
    const list = node("div", "calculator-document-actions"); list.id = technical ? "technical-item-document-actions" : "firestopping-item-document-actions"; list.hidden = true;
    list.setAttribute("role", "group"); uiAttr(list, "aria-label", technical ? "Technical item downloads" : "Firestopping item downloads");
    toggle.setAttribute("aria-controls", list.id); toggle.setAttribute("aria-expanded", "false");
    const revision = pane.detailRevision, id = data.id, actions = [];
    const selected = () => pane.selected === id && pane.detailRevision === revision && !pane.detailPanel.hidden;
    const current = () => state.current === pane.kind && selected();
    function setOpen(open, focus = false) {
      list.hidden = !open; toggle.setAttribute("aria-expanded", String(open));
      if (focus) toggle.focus();
    }
    async function download(format, button, strict = false) {
      if (!(strict ? selected() : current()) || pane.documentPending) { if (strict) throw new Error("Choose the current Library item again or finish its pending download."); return; }
      setOpen(false);
      const token = { id, revision }; pane.documentPending = token;
      for (const control of pane.documentControls) control.disabled = true;
      try {
        if (!window.CeasefireDownloads?.save) throw new Error("Document downloads are unavailable. Reopen the application and try again.");
        let path = `/api/technical/item.${format}`, payload = { id };
        if (!technical) {
          // Refetch the selected saved record's own inputs and captured pricing.
          // Do not open or overwrite a calculator/editor draft to download it.
          const record = await request(`/api/libraries/penetration/${encodeURIComponent(id)}/edit`);
          if (!(strict ? selected() : current())) throw new Error("The selected Library item changed. Choose it again before downloading.");
          if (record.id !== id || record.draft?.rows?.length !== 1 || !record.configuration) throw new Error("This library item has no captured inputs and pricing to export.");
          path = `/api/penetration/item.${format}`;
          payload = { item: { ...clone(record.draft.rows[0]), library_item_id: id }, globals: clone(record.draft.globals), configuration: clone(record.configuration),
            ...(record.diagram?.available ? {} : { diagram: null }) };
        }
        const result = await window.CeasefireDownloads.save(path, payload, { button });
        if (current()) {
          window.CeasefireNotifications?.rememberDownload?.(result);
          message(pane, result.preview ? "Item Details opened for viewing. Use the viewer's Save button to keep a copy." : "{0}", false, [result.filename]);
        }
        return result;
      } catch (error) {
        if (current()) message(pane, "Item Details were not downloaded. {0}", true, [() => window.CeasefireI18n?.translate(error.message) || error.message]);
        if (strict) throw error;
      } finally {
        if (pane.documentPending === token) {
          pane.documentPending = null;
          for (const control of pane.documentControls) control.disabled = false;
        }
      }
    }
    pane.documentationDownload = download;
    for (const format of ["pdf", "xlsx"]) {
      const action = button("", () => download(format, action), `button ${format === "pdf" ? "pdf" : "excel"}-button calculator-document-action`);
      uiAttr(action, "aria-label", "Item Details");
      action.setAttribute('aria-description',format.toUpperCase());
      const mark = node("span", "download-format-icon"); mark.setAttribute("aria-hidden", "true");
      mark.append(node("span", "download-arrow", "⇩"), node("span", "download-format", format.toUpperCase()));
      action.append(mark, uiNode("span", "", "Item Details")); actions.push(action); list.append(action);
    }
    pane.documentControls = [toggle, ...actions];
    for (const control of pane.documentControls) control.disabled = !!pane.documentPending;
    wrapper.append(toggle, list);
    wrapper.addEventListener("keydown", event => {
      if (!["ArrowDown", "ArrowUp", "Home", "End", "Escape"].includes(event.key) || toggle.disabled) return;
      event.preventDefault(); event.stopPropagation();
      if (event.key === "Escape") { setOpen(false, true); return; }
      const index = actions.indexOf(document.activeElement);
      setOpen(true);
      const next = event.key === "Home" ? 0 : event.key === "End" ? actions.length - 1
        : event.key === "ArrowDown" ? (index + 1) % actions.length : index < 0 ? actions.length - 1 : (index + actions.length - 1) % actions.length;
      actions[next].focus();
    });
    const outside = event => { if (!wrapper.contains(event.target)) setOpen(false); };
    document.addEventListener("pointerdown", outside); document.addEventListener("focusin", outside);
    pane.documentCleanup = () => {
      setOpen(false); document.removeEventListener("pointerdown", outside); document.removeEventListener("focusin", outside);
      pane.documentCleanup = null;
    };
    return wrapper;
  }
  function renderDetail(pane) {
    pane.documentCleanup?.();
    const display = ["technical", "penetration"].includes(pane.kind) ? compactTechnical : valueText;
    const summary = pane.kind === "technical" ? technicalSummary : display;
    const data = pane.detail, heading = node("h3", "", window.LibraryDetailText.displayTitle(data, summary));
    if (pane.kind === "technical") heading.classList.add(summaryClass(data));
    // Legacy Firefly report imports predate the Manufacturer field.
    const firefly = /^fas19023[456]-/i.test(String(data.id)) || (data.fields || []).some(field => String(field.label).trim().toLowerCase() === "manufacturer" && /\bfirefly\b/i.test(String(field.value)));
    heading.id = `${pane.kind}-library-detail-heading`; heading.tabIndex = -1; pane.detailPanel.setAttribute("aria-labelledby", heading.id);
    for (const key of pane.quantityBadges.keys()) if (key.startsWith("detail:")) pane.quantityBadges.delete(key);
    const title = node("div", `library-record-heading${pane.kind === "technical" ? " library-technical-heading" : ""}`);
    title.append(heading);
    if (pane.kind === "penetration") title.append(quantityBadge(pane, data.id, "detail"));
    const navigation = detailNavigation(pane);
    const content = [navigation, title];
    const subtitle = window.LibraryDetailText.displaySubtitle(data, summary);
    if (subtitle) content.push(node("p", `library-subtitle ${summaryClass(data)}`, subtitle));
    for (const key of pane.scheduleButtons.keys()) if (key.startsWith("detail:")) { pane.scheduleButtons.delete(key); pane.actionMessages.delete(key); }
    for (const key of pane.deleteButtons.keys()) if (key.startsWith("detail:")) pane.deleteButtons.delete(key);
    pane.unlinkButtons.clear();
    navigation.append(itemActions(pane, data, "detail"));
    if (data.price) {
      const commercial = node("div", "library-record-commercial");
      commercial.append(libraryPrice(data.price));
      content.push(commercial);
    }
    if (data.notice) content.push(node("p", "library-record-notice", display(data.notice)));
    const fields = node("dl", "library-record-fields");
    // Omit only supplier selector numbers. Real technical IDs remain visible;
    // all original fields and durable reference targets retain their exact IDs.
    const { fields: visibleFields, barrier, size } = window.LibraryDetailText.detailFields(data, pane.kind);
    const customDiagram = pane.kind === "penetration" && data.diagram?.custom && validDiagramUrl(data.diagram.url);
    const recordImages = customDiagram
      ? [data.diagram] : (data.images || []).filter(item => validAssetId(item.id));
    const imagesById = new Map();
    for (const item of [...(customDiagram ? [] : (data.fields || []).flatMap(field => field.images || [])), ...recordImages]) {
      if (validAssetId(item.id) || (customDiagram && item === data.diagram)) imagesById.set(item.id || item.url, item);
    }
    function gallery(items) {
      const section = node("section", "library-images library-field-images");
      uiAttr(section, "aria-label", "Illustration");
      const paired = items.some(item => item.installation_detail);
      if (paired) section.classList.add("library-installation-gallery");
      section.append(...items.map(item => imageNode(item, data, paired, customDiagram)));
      return section;
    }
    const reportDiagram = pane.kind === "technical" && fullReportDiagramLink(data.boss_report_diagram);
    let artworkField = visibleFields.find(field => artworkLabel(field.label));
    if (!artworkField && imagesById.size) {
      artworkField = {label: "Illustration"};
      const reportIndex = visibleFields.findIndex(field => field.label === "Report Number");
      visibleFields.splice(reportIndex < 0 ? visibleFields.length : reportIndex, 0, artworkField);
    }
    const tablesByField = new Map(visibleFields.map(field => [field, fieldTables(field).map((table, index, tables) => {
      if (!validFieldTable(table) || !displayedColumns(table).length) return null;
      const target = fieldTable({ ...field, table }, index, tables.length, pane.kind);
      target.id = tableAnchor(pane.kind, data.id, field.label, index);
      return target;
    })]));
    const configurationTargets = new Map();
    if (pane.kind === "technical") for (const label of tableTargetLabels.keys()) {
      const matches = visibleFields.filter(field => field.label === label);
      if (matches.length === 1) {
        const sourceTables = fieldTables(matches[0]);
        // A one-row table already shows the item's complete configuration.
        // Keep every table and source index, but offer jumps only for alternatives.
        configurationTargets.set(label, tablesByField.get(matches[0]).map((target, index) => sourceTables[index]?.rows?.length > 1 ? target : null));
      }
    }
    for (const field of visibleFields) {
      const pair = node("div", "library-record-field"), value = node("dd");
      if (artworkLabel(field.label)) {
        if (field === artworkField && imagesById.size) {
          value.append(gallery([...imagesById.values()]));
          pair.append(uiNode("dt", "", "Illustration"), value); fields.append(pair);
        }
        continue;
      }
      if (field === barrier && ![barrier, size].some(item => tablesByField.get(item).some(Boolean))) {
        pair.classList.add("library-record-field-pair-start");
      }
      if (frlLabel(field.label)) {
        value.classList.add("library-frl-value");
        if (/\s/.test(String(field.value ?? "").trim())) value.classList.add("library-frl-conditions");
      }
      const tables = tablesByField.get(field).filter(Boolean), links = configurationLinks(field, configurationTargets);
      const boss = (data.fields || []).some(f => f.label === "Manufacturer" && f.value === "BOSS");
      const formatted = ["Installation Details", "Local Protection"].includes(field.label) || boss && field.label === "Barrier Construction"
        || firefly && ["Service Wrap", configurationField].includes(field.label)
        || pane.kind === "technical" && window.LibraryDetailText.componentList(field.label, field.value);
      if (pane.kind === "technical" && !tables.length && !links.length && String(field.value ?? "").trim() === "") continue;
      const reportLinks = pane.kind === "technical" && field.label === "Report Number" && Array.isArray(field.report_links) ? field.report_links : [];
      const reportLabels = String(field.value ?? "").split(/\n/).map(x => x.trim()).filter(Boolean);
      const reportPositions = reportLinks.map(link => reportLabels.indexOf(link?.label));
      const validReports = reportLinks.length > 0 && reportLinks.length <= 20 && new Set(reportLabels).size === reportLabels.length && reportLinks.every((link, i) => {
        if (reportPositions[i] < 0 || i > 0 && reportPositions[i] <= reportPositions[i - 1] || typeof link.url !== "string" || /[\s<>"\\\x00-\x1f\x7f]/.test(link.url)) return false;
        if (data.user_authored === true) { try { const url = new URL(link.url); return ["http:", "https:"].includes(url.protocol) && !!url.hostname && !url.username && !url.password; } catch { return false; } }
        if (["https://systems.tbafirefly.com.au/", "https://systems.tbafirefly.com.au/reports"].includes(link.url)) return true;
        try { const u = new URL(link.url); return u.protocol === "https:" && !u.username && !u.password && (
          ["media.promat.com", "etex.azureedge.net"].includes(u.host) && /\.pdf$/i.test(u.pathname) ||
          u.host === "tfire.com.au" && /^https:\/\/tfire\.com\.au\/documents\/[A-Za-z0-9][A-Za-z0-9_.()=-]*$/.test(link.url) ||
          u.host === "bossfire.com" && /^https:\/\/bossfire\.com\/documents\/test-reports\/[A-Za-z0-9][A-Za-z0-9_.()-]*\.pdf$/i.test(link.url)
        ); } catch { return false; }
      });
      if (validReports) {
        // Captions retain separate canonical lines for every API/export parser.
        // Only the reviewed display requests a safe literal inline separator.
        const inline = field.report_separator === " | ", paragraph = inline ? node("p") : null;
        for (const [index, label] of reportLabels.entries()) {
          const p = paragraph || node("p"), report = reportLinks.find(link => link.label === label);
          if (inline && index) p.append(node("span", "", " | "));
          if (report) { const a = node("a", "", display(label)); a.href = report.url; a.target = "_blank"; a.rel = "noopener noreferrer"; p.append(a); }
          else if (inline) p.append(node("span", "", display(label)));
          else p.textContent = display(label);
          if (!inline) value.append(p);
        }
        if (paragraph) value.append(paragraph);
      } else if (formatted) {
        const installation = pane.kind === "technical" && field.label === "Installation Details";
        const blocks = window.LibraryDetailText.render(document, field.value ?? "", {
          sourceMarkers: firefly, installation, fieldLabel: pane.kind === "technical" ? field.label : null,
          compact: pane.kind === "penetration"
        });
        if (blocks.length) { const prose = node("div", "library-detail-text"); prose.append(...blocks); value.append(prose); }
        else if (!tables.length && !links.length) continue;
        if (installation) pair.dataset.libraryInstallation = "";
      } else if (!tables.length && !links.length || field.value !== null && field.value !== undefined && field.value !== "") {
        if (frlLabel(field.label)) value.textContent = String(field.value ?? "");
        else if (field.label === "ID" && data.source_code === field.value) value.textContent = field.value;
        else value.textContent = pane.kind === "technical" ? technicalFieldText(field.label, field.value) : display(field.value);
      }
      if (tables.length) { pair.className += " library-record-field-table"; value.append(...tables); }
      if (links.length) { const navigation = node("div", "library-table-links"); navigation.append(...links); value.append(navigation); }
      const label = pane.kind === "technical" && field.label === "ID" && data.system_id_label
        ? data.system_id_label : fieldLabel(pane.kind, field.label, field.column) || "Field";
      const term = uiNode("dt", "", display(label));
      pair.append(term, value); fields.append(pair);
    }
    content.push(fields);
    if (reportDiagram) {
      const source = node("p", "library-source");
      source.append(reportDiagram); content.push(source);
    } else if (pane.kind === "technical" && !imagesById.size && data.diagram_status) {
      content.push(node("p", "helper library-diagram-status", display(data.diagram_status)));
    }
    const related = node("section", "library-detail-section"), links = data.links || [];
    related.append(uiNode("h4", "", pane.kind === "penetration" ? "Related technical references" : "Related firestopping records"));
    if (!links.length) related.append(uiNode("p", "helper", "No related records are recorded."));
    const relatedList = node("div", "library-related-list"); relatedList.id = `library-related-${pane.kind}-${data.id}`;
    const moreRelated = uiButton("Show more related records", () => appendRelated(true), "button secondary");
    moreRelated.setAttribute("aria-controls", relatedList.id); moreRelated.setAttribute("aria-expanded", "false");
    let shownRelated = 0;
    function appendRelated(focus = false) {
      let first = null;
      const end = Math.min(links.length, shownRelated + (shownRelated ? 50 : 2));
      for (const link of links.slice(shownRelated, end)) {
        const box = node("div", "library-related-record"), details = node("div", "library-related-content");
        const relatedTitle = window.LibraryDetailText.displayTitle(link, display) || "Reference unavailable";
        if (kinds.includes(link.kind) && validId(link.id)) { const action = button(relatedTitle, () => navigate(link.kind, link.id), "library-record-link"); action.dataset.libraryRelated = link.id; first ||= action; details.append(action); }
        else details.append(node("p", "", relatedTitle));
        if (link.notice) details.append(node("p", "library-related-notice", display(link.notice)));
        const penetrationId = pane.kind === "penetration" ? data.id : link.id, technicalId = pane.kind === "technical" ? data.id : link.id, key = `${penetrationId}:${technicalId}`;
        const label = pane.kind === "penetration" ? `Unlink technical reference ${relatedTitle}` : `Unlink firestopping record ${relatedTitle}`;
        const remove = symbolButton(null, label, () => unlinkReference(pane, data, link)); remove.className += " library-unlink trash-button"; remove.dataset.libraryUnlink = key; remove.disabled = pane.unlinkPending.has(key); pane.unlinkButtons.set(`${data.id}:${key}`, remove);
        box.append(details, remove);
        relatedList.append(box);
      }
      shownRelated = end; moreRelated.hidden = shownRelated >= links.length;
      if (focus) { moreRelated.setAttribute("aria-expanded", "true"); first?.focus({ preventScroll: true }); }
    }
    if (links.length) { appendRelated(); related.append(relatedList); }
    if (links.length > 2) related.append(moreRelated);
    content.push(related);
    // Item qualifications belong in the card that receives navigation focus;
    pane.detailPanel.replaceChildren(...content);
    if (state.current === pane.kind && $("library-" + pane.kind)?.hidden === false && $("view-pricing")?.hidden === false) {
      heading.focus({ preventScroll: true }); pane.detailPanel.scrollIntoView?.({ block: "start" });
    }
  }
  function loadDetail(pane, id) {
    if (pane.selected === id && pane.detailAbort && !pane.detailAbort.signal.aborted) return pane.detailRequest;
    pane.documentCleanup?.();
    clearTimeout(pane.timer); invalidateList(pane);
    pane.selected = id; pane.detail = null; pane.detailAbort?.abort(); const revision = ++pane.detailRevision;
    pane.detailAbort = new AbortController(); pane.list.hidden = true; pane.detailPanel.hidden = false; message(pane);
    pane.detailPanel.replaceChildren(detailNavigation(pane), uiNode("p", "empty-state", "Loading record…")); pane.detailPanel.setAttribute("aria-busy", "true");
    pane.detailRequest = readDetail(pane, id, revision);
    return pane.detailRequest;
  }
  async function readDetail(pane, id, revision) {
    try {
      const data = await request(`/api/libraries/${pane.kind}/${encodeURIComponent(id)}`, pane.detailAbort.signal);
      if (revision !== pane.detailRevision || id !== pane.selected) return;
      pane.detail = data; renderDetail(pane);
    } catch (error) {
      if (revision !== pane.detailRevision || error.name === "AbortError") return;
      pane.detailPanel.replaceChildren(detailNavigation(pane), node("p", "message error", error.message), uiButton("Retry record", () => loadDetail(pane, id), "button secondary"));
    } finally {
      if (revision === pane.detailRevision) {
        pane.detailRequest = null; pane.detailAbort = null; pane.detailPanel.setAttribute("aria-busy", "false");
      }
    }
  }
  function leave(nextKind) {
    const pane = state.panes.get(state.current);
    if (!pane || pane.kind === nextKind) return;
    ++pane.openRevision;
    invalidateList(pane); setBusy(pane, false);
    if (pane.detailAbort) {
      ++pane.detailRevision; pane.detailAbort.abort(); pane.detailAbort = null; pane.detailRequest = null;
      pane.detailPanel.setAttribute("aria-busy", "false");
    }
    pane.loading.hidden = true;
    if (!kinds.includes(nextKind)) {
      state.metadataAbort?.abort();
      state.metadataRequest = null; state.metadataAbort = null;
    }
    state.current = null;
  }
  async function open(kind, selection) {
    if (!kinds.includes(kind)) return false;
    for (const existing of state.panes.values()) { closeLinkPicker(existing); existing.documentCleanup?.(); }
    leave(kind);
    state.current = kind; const pane = paneFor(kind), revision = ++pane.openRevision;
    renderProjectDrafts(pane);
    if (kind === "penetration" && validId(selection) && window.CeasefireLibraryEditor?.projectRecords?.().some(record => record.id === selection)) {
      pane.requestedSelection = null; pane.list.hidden = false; pane.detailPanel.hidden = true; return true;
    }
    pane.requestedSelection = selection;
    try {
      if (!state.metadata) {
        pane.loading.hidden = false; uiText(pane.loading, "Loading library…");
      }
      const data = await metadata();
      if (revision !== pane.openRevision) return false;
      const info = data.libraries?.find(library => library.id === kind);
      if (info?.available === false) {
        pane.data = null;
        pane.list.hidden = false; pane.detailPanel.hidden = true; uiText(pane.count, "Library unavailable.");
        pane.results.replaceChildren(node("p", "empty-state", info.notice || "The local source library is unavailable.")); setBusy(pane, false); return false;
      }
      if (selection?.list) await showList(pane);
      else if (validId(selection)) await loadDetail(pane, selection);
      else if (pane.selected) { if (pane.detail) renderDetail(pane); else await loadDetail(pane, pane.selected); }
      else await showList(pane);
      return revision === pane.openRevision && (pane.list.hidden ? !!pane.detail : !!pane.data);
    } catch (error) {
      if (revision !== pane.openRevision) return false;
      uiText(pane.count, "Library unavailable."); message(pane, "{0} Use Refresh to try again.", true, [() => window.CeasefireI18n?.translate(error.message) || error.message]);
      return false;
    } finally {
      if (revision === pane.openRevision) { pane.loading.hidden = true; pane.requestedSelection = null; }
    }
  }
  async function refresh(pane) {
    const selection = pane.requestedSelection || pane.selected || { list: true };
    invalidateList(pane); pane.data = null; setBusy(pane, false); pane.detail = null; pane.filterStamp = null;
    pane.detailAbort?.abort();
    clearMetadata(); await open(pane.kind, selection);
  }
  function clearMetadata() {
    ++metadataRevision;
    state.metadataAbort?.abort();
    state.metadata = null; state.metadataRequest = null;
  }
  function invalidate() {
    const active = state.panes.get(state.current);
    const selection = active?.requestedSelection || active?.selected || { list: true };
    clearMetadata();
    for (const pane of state.panes.values()) pane.documentCleanup?.();
    for (const pane of state.panes.values()) { ++pane.openRevision; pane.loading.hidden = true; invalidateList(pane); ++pane.detailRevision; pane.detailAbort?.abort(); pane.data = null; pane.dataQuery = null; pane.detail = null; setBusy(pane, false); }
    if (active) {
      const revision = active.openRevision;
      // A mutation may navigate to its own destination immediately after clearing the cache.
      Promise.resolve().then(() => {
        if (state.current === active.kind && active.openRevision === revision && !active.linkSession)
          return open(active.kind, selection);
      });
    }
  }
  function renderProjectDrafts(pane) {
    const records = pane.kind === "penetration" ? window.CeasefireLibraryEditor?.projectRecords?.() || [] : [];
    pane.projectDrafts.hidden = !records.length; pane.projectDrafts.replaceChildren();
    if (!records.length) return;
    pane.projectDrafts.append(uiNode("h3", "", "Project library drafts"), uiNode("p", "helper", "These item details and diagrams belong to this project. Save stores them with the project file."));
    const choices = node("div", "actions");
    for (const record of records) { const edit = button(record.title || record.library_id || record.id, () => editItem(pane, record.id)); edit.dataset.projectLibraryDraft = record.id; choices.append(edit); }
    pane.projectDrafts.append(choices);
  }
  function projectChanged() { for (const pane of state.panes.values()) renderProjectDrafts(pane); }
  async function documentationExport({ format } = {}, button) {
    if (!["pdf", "xlsx"].includes(format)) throw new Error("Choose an existing Technical Library document format.");
    const pane = state.panes.get("technical");
    if (pane?.selected && pane.detail && !pane.detailPanel.hidden && pane.documentationDownload) return pane.documentationDownload(format, button, true);
    if (!window.CeasefireLibraryNavigation?.open) throw new Error("The Technical Library selector is unavailable.");
    await window.CeasefireLibraryNavigation.open("technical");
    return { selectionRequired: true };
  }
  async function technicalFilters() {
    return (await metadata()).libraries.find(library => library.id === "technical")?.filters || [];
  }
  window.CeasefireLibraries = { open, leave, invalidate, scheduleChanged, projectChanged, appendFilterOptions, substrateOrientation, renderFilterControls, technicalFilters, metadataRevision: () => metadataRevision, documentationExport };
})();
