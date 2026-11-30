"use strict";

// Read-only legend for the controls in the Takeoffs workspace.
(function (root) {
  const groups = ["Drawing view", "Drawing tools", "Register and selection"];
  const paths = {
    select: "M5 3l14 10-7 1-3 7z",
    text: "M6 3c4 0 6 2 6 5v8c0 3-2 5-6 5M18 3c-4 0-6 2-6 5M12 16c0 3 2 5 6 5",
    pan: "M8 12V5a1.5 1.5 0 0 1 3 0v6-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-3a1.5 1.5 0 0 1 3 0v7c0 4-3 6-7 6-3 0-4-2-6-4l-3-4a1.5 1.5 0 0 1 2-2l2 1z",
    length: "M1 6v12M23 6v12M4 12h16M8 8l-4 4 4 4M16 8l4 4-4 4",
    count: "M5 3v18M10 3v18M15 3v18M20 3v18M2 7l21 10",
    area: "M7 3h14v14H7zM3 3v14M1 5l2-2 2 2M1 15l2 2 2-2M7 21h14M9 19l-2 2 2 2M19 19l2 2-2 2",
    scale: "M2 7h20v10H2zM6 7v5M10 7v3M14 7v5M18 7v3",
    viewport: "M7 3H3v4M17 3h4v4M3 17v4h4M21 17v4h-4M7 7h10v10H7z",
    fit: "M9 9L3 3m0 5V3h5M15 9l6-6m-5 0h5v5M9 15l-6 6m0-5v5h5M15 15l6 6m-5 0h5v-5",
  };
  function catalogue(registry, takeoffs = true) {
    if (!takeoffs) return [];
    const rows = [];
    const add = (group, name, description, icon, extra = {}) => rows.push({ group, name, description, icon, ...extra });
    add("Drawing view", "Select", "Select a markup, drag selected geometry or drag a selection rectangle.", { path: "select" }, { action: "select" });
    add("Drawing view", "Pan", "Drag the drawing without changing its markups.", { path: "pan" }, { action: "pan" });
    add("Drawing view", "Select PDF text", "Drag over embedded PDF text and copy the selection.", { path: "text" }, { action: "text" });
    add("Drawing view", "Fit page", "Fit the complete drawing in the viewer.", { path: "fit" }, { keys: ["Ctrl+0"] });
    add("Drawing view", "Scale / Edit calibration", "Choose or edit the applicable page or viewport calibration.", { path: "scale" });
    const tool = (name, action, description, icon) => add("Drawing tools", name, description, icon, { action });
    tool("Viewport", "viewport", "Manage named drawing regions and their separate scales.", { path: "viewport" });
    tool("Trace length", "trace", "Click points along a Steel or Duct run, then finish the trace.", { path: "length" });
    tool("Count", "count", "Place a count marker on the drawing.", { path: "count" });
    tool("Trace surface", "polygon", "Outline a wall or floor to measure its net area.", { path: "area" });
    tool("Add exclusion", "exclusion", "Trace an excluded area within the selected Wall/Floor surface.", { path: "area", cross: true });
    tool("Call-out", "callout", "Place a text call-out. In Defect Reports or Service Plans, use a call-out to mark the item on the drawing.", { asset: "takeoff-callout.png" });
    tool("Markups", "markups", "Turn thickness-based colours on or off for Steel drawing markups.", { asset: "takeoff-colour-wheel.png", colour: true });
    tool("Legend", "legend", "Show a drawing legend; select it to change its position, size or settings.", { asset: "takeoff-legend.png" });
    tool("Visibility", "visibility", "Click to show or hide all drawing markups. Double-click restores individually hidden items and shows all markups. The eye beside an item changes only that item's visibility.", { asset: "takeoff-visibility.png" });
    tool("Measure", "measure", "Measure calibrated length on the PDF without a register record or quantity. Click control points and finish with Enter or a double-click; select its points to edit the line.", { asset: "takeoff-measure.png" });
    add("Register and selection", "Preview transfer / Transfer", "Review selected quantities before applying them to the destination calculator schedule.", { asset: "takeoff-transfer.png" });
    return rows.map(row => ({ ...row, keys: registry?.actions?.[row.action] ? [registry.shortcut(registry.actions[row.action])] : row.keys || [] }));
  }
  function matches(row, query, group = "") {
    const words = String(query || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shortcuts = row.keys.flatMap(key => [key, key.replace(/Ctrl\s*\/\s*Cmd/g, "Ctrl"), key.replace(/Ctrl\s*\/\s*Cmd/g, "Cmd")]);
    const translate = value => root?.CeasefireI18n?.translate(value) || value;
    const haystack = [row.name, row.description, row.group, translate(row.name), translate(row.description), translate(row.group), ...shortcuts].join(" ").toLowerCase();
    return (!group || row.group === group) && words.every(word => haystack.includes(word));
  }
  function mount(document, registry) {
  // Bind application-owned copy only; node() remains safe for user and source text.
  const uiText = (element, source, args = []) => {
    if (window.CeasefireI18n) return window.CeasefireI18n.text(element, source, args);
    element.textContent = String(source).replace(/\{(\d+)\}/g, (match, index) => args[index] === undefined ? match : String(typeof args[index] === "function" ? args[index]() : args[index])); return element;
  };
  const uiNode = (tag, cls, source, args = []) => { const element = node(tag, cls); return window.CeasefireI18n?.nodeText ? window.CeasefireI18n.nodeText(element, source, args) : uiText(element, source, args); };

    const host = document.getElementById("help-glossary-results"); if (!host) return;
    const search = document.getElementById("help-glossary-search"), category = document.getElementById("help-glossary-category"), status = document.getElementById("help-glossary-status");
    const rows = catalogue(registry, !!document.getElementById("takeoff-navigation"));
    const node = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text !== undefined) el.textContent = text; return el; };
    const svgNode = tag => document.createElementNS("http://www.w3.org/2000/svg", tag);
    function icon(definition) {
      const symbol = node("span", "help-glossary-symbol"); symbol.setAttribute("aria-hidden", "true");
      if (definition.path) {
        const svg = svgNode("svg"), path = svgNode("path");
        for (const [name, value] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", focusable: "false" })) svg.setAttribute(name, value);
        path.setAttribute("d", paths[definition.path]); svg.append(path);
        if (definition.path === "area") { const label = svgNode("text"); for (const [key, value] of Object.entries({ x: "14", y: "11", "text-anchor": "middle", "font-family": "Arial, sans-serif", "font-size": "7", "font-weight": "600", fill: "currentColor", stroke: "none" })) label.setAttribute(key, value); label.textContent = "m²"; svg.append(label); }
        if (definition.cross) for (const [stroke, width] of [["var(--paper)", "4"], ["currentColor", "1.8"]]) { const cross = svgNode("path"); cross.setAttribute("d", "M15 12l8 8M23 12l-8 8"); cross.setAttribute("stroke", stroke); cross.setAttribute("stroke-width", width); svg.append(cross); }
        symbol.append(svg);
      } else if (definition.asset) {
        const image = node("img");
        image.src = `/icons/${definition.asset}`; image.alt = ""; image.width = image.height = 28;
        if (!definition.colour) image.classList.add("help-monochrome-icon");
        symbol.append(image);
      }
      return symbol;
    }
    const sections = groups.filter(group => rows.some(row => row.group === group)).map((group, index) => {
      const option = uiNode("option", "", group); option.value = group; category.append(option);
      const section = node("section", "help-glossary-group"), heading = uiNode("h3", "", group), list = node("ul", "help-glossary-list"); heading.id = `help-glossary-group-${index}`; section.setAttribute("aria-labelledby", heading.id);
      const entries = rows.filter(row => row.group === group).map(row => {
        const item = node("li", "help-glossary-entry"); item.dataset.glossaryName = row.name;
        const copy = node("div", "help-glossary-copy"), name = uiNode("h4", "", row.name); copy.append(name);
        copy.append(uiNode("p", "", row.description));
        const keys = node("div", "help-glossary-keys");
        if (row.keys.length) keys.append(uiNode("span", "sr-only", "Shortcut: "), ...row.keys.map(key => node("kbd", "", key)));
        item.append(icon(row.icon), copy, keys); list.append(item); return { item, row };
      });
      section.append(heading, list); host.append(section); return { section, entries };
    });
    function filter() {
      let count = 0;
      for (const { section, entries } of sections) { let visible = 0; for (const { item, row } of entries) { item.hidden = !matches(row, search.value, category.value); if (!item.hidden) { visible++; count++; } } section.hidden = !visible; }
      uiText(status, ...(count ? ["{0} of {1} controls and shortcuts shown", [count, rows.length]] : ["No matching controls. Try another word or choose all sections.", []]));
    }
    search.addEventListener("input", filter); category.addEventListener("change", filter);
    root.addEventListener?.("ceasefire:languagechange", filter);
    document.getElementById("help-glossary-clear").addEventListener("click", () => { search.value = ""; category.value = ""; filter(); search.focus(); }); filter();
  }
  const api = Object.freeze({ catalogue, matches });
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root?.document) mount(root.document, root.CeasefireTakeoffShortcuts);
})(typeof window === "object" ? window : null);

// The guide sits beside the real controls so people can edit and save as they go.
(function () {
  if (typeof document === "undefined") return;
  const launch = document.getElementById('quick-start-launch');
  if (!launch) return;
  const guide = document.getElementById('quick-start-guide');
  const title = document.getElementById('quick-start-title');
  const instruction = document.getElementById('quick-start-instruction');
  const progress = document.getElementById('quick-start-progress');
  const back = document.getElementById('quick-start-back');
  const next = document.getElementById('quick-start-next');
  const steps = [
    {view:'pricing', target:'#library-pricing > .card', title:'Pricing Library',
      copy:'The starting prices are placeholders. In Main Library, enter your supplier prices, markups and labour rates, then select Save pricing before preparing an estimate.'},
    {view:'settings', target:'[aria-labelledby="application-settings-heading"]', title:'Application Settings', admin:true,
      copy:'Choose your language, appearance and document theme. Set audio to your preference.'},
    {view:'settings', target:'#company-settings-form', title:'Company Details', admin:true,
      copy:'Enter your company and contact details, add your logo and save. Check the organisation’s time zone below.'},
    {view:'settings', target:'#currency-card', title:'Currency', admin:true,
      copy:'Choose the currency for your estimates and invoices, then save.'},
    {view:'settings', target:'#invoice-bank-card', title:'Bank Account', admin:true,
      copy:'Enter the bank details that should appear on invoices, then save.'},
    {view:'settings', target:'[aria-labelledby="personal-details-heading"]', title:'Personal Details',
      copy:'Add your name, role, qualifications and signature for project documents, then save.'},
    {view:'settings', target:'[aria-labelledby="project-details-settings-heading"]', title:'Document numbering',
      copy:'Check the prefixes and starting numbers for your projects and documents. Save any changes.'},
    {view:'settings', target:'#settings-team-members', title:'Team members', admin:true,
      copy:'Review team members and assign the appropriate account type to each person.'},
    {view:'contacts', target:'#contacts-root', title:'New Lead',
      copy:'Select New Lead, enter the name, phone, company, email and site address, then save the lead.'},
    {view:'contacts', target:'#contacts-root', title:'Convert',
      copy:'Find the saved lead and select Convert on its card or table row. CLASSIFIRE creates the project in your linked folder.'},
  ];
  let available = [], index = -1, target, navigating = false;
  const visibility = new MutationObserver(() => {
    if (!navigating && !guide.hidden && guide.closest('[hidden]')) end(false);
  });
  function end(restoreFocus) {
    visibility.disconnect();
    target?.classList.remove('quick-start-target');
    guide.hidden = true;
    if (restoreFocus && target) {
      const control = target.querySelector('button:not([disabled]), input:not([disabled]), select:not([disabled])');
      if (control?.getClientRects().length) control.focus({preventScroll:true});
      else document.getElementById('main').focus({preventScroll:true});
    }
    launch.closest('.page-heading').after(guide);
    index = -1;
    target = null;
  }
  async function go(to) {
    if (navigating) return;
    if (to === available.length) { end(true); return; }
    const step = available[to];
    if (!step) return;
    navigating = true;
    try {
      if (step.view !== available[index]?.view && !await window.ClassifireQuickStartNavigation.open(step.view)) return;
      const element = document.querySelector(step.target);
      if (!element?.getClientRects().length) { end(false); return; }
      target?.classList.remove('quick-start-target');
      target = element.closest('.card') || element;
      target.before(guide);
      target.classList.add('quick-start-target');
      guide.hidden = false;
      index = to;
      window.CeasefireI18n.text(title, step.title);
      window.CeasefireI18n.text(instruction, step.copy);
      progress.textContent = (index + 1) + ' / ' + available.length;
      window.CeasefireI18n.text(next, index === available.length - 1 ? 'Finish' : 'Next');
      back.disabled = index === 0;
      visibility.disconnect();
      for (let parent = guide.parentElement; parent; parent = parent.parentElement) {
        visibility.observe(parent, {attributes:true, attributeFilter:['hidden']});
        if (parent.classList.contains('view')) break;
      }
      const header = document.querySelector('.app-header').getBoundingClientRect();
      const bounds = guide.getBoundingClientRect();
      const overlaps = header.right > bounds.left && header.left < bounds.right;
      guide.style.scrollMarginBlockStart = (overlaps ? Math.max(0,header.bottom) + 12 : 12) + 'px';
      guide.scrollIntoView({block:'start'});
      guide.focus({preventScroll:true});
    } finally {
      navigating = false;
    }
  }
  launch.addEventListener('click', async () => {
    await window.ClassifireAccess?.ready;
    if (launch.closest('[hidden]')) return;
    available = steps.filter(step => !step.admin || window.ClassifireAccess?.can('admin'));
    await go(0);
  });
  next.addEventListener('click', () => go(index + 1));
  back.addEventListener('click', () => go(index - 1));
  document.getElementById('quick-start-close').addEventListener('click', () => { if (!navigating) end(true); });
  guide.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !navigating) { event.preventDefault(); end(true); }
  });
})();
