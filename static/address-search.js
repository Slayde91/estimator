'use strict';

(() => {
  const selector = 'input[data-address-search], textarea[data-address-search], [contenteditable="true"][data-address-search]';
  const popup = document.createElement('div');
  popup.className = 'address-suggestions';
  popup.setAttribute('popover', 'manual');
  popup.hidden = true;
  const list = document.createElement('div');
  list.id = 'address-suggestion-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Address suggestions');
  const status = document.createElement('div');
  status.className = 'address-search-status';
  status.setAttribute('role', 'status');
  const credits = document.createElement('div');
  credits.className = 'address-search-credit';
  const providers = {
    gnaf: ['G-NAF © Geoscape Australia', 'https://data.gov.au/data/dataset/geocoded-national-address-file-g-naf'],
    linz: ['Toitū Te Whenua LINZ · CC BY 4.0', 'https://data.linz.govt.nz/layer/123113-nz-addresses/'],
    osm: ['© OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright'],
  };
  const creditLinks = new Map(Object.entries(providers).map(([id, [label, url]]) => {
    const link = document.createElement('a');
    link.href = url; link.textContent = label;
    link.target = '_blank'; link.rel = 'noopener noreferrer';
    return [id, link];
  }));
  popup.append(list, status, credits);

  let field = null, search = null, savedTimer, mapTimer, active = -1, options = [];
  const read = el => el.isContentEditable ? el.innerText : el.value;
  const normalize = text => text.trim().replace(/\s+/g, ' ');
  const addressKey = text => normalize(text.toLocaleLowerCase().replace(/,/g, ' '));
  function editable(target) {
    const el = target instanceof Element && target.closest(selector);
    return el && !el.matches(':disabled, [readonly]') && !el.closest('[inert]') ? el : null;
  }
  function close() {
    clearTimeout(savedTimer);
    clearTimeout(mapTimer);
    search?.controller.abort();
    search = null;
    field?.setAttribute('aria-expanded', 'false');
    field?.removeAttribute('aria-activedescendant');
    field?.removeAttribute('aria-controls');
    field = null;
    active = -1;
    options = [];
    if (popup.matches(':popover-open')) popup.hidePopover();
    popup.hidden = true;
    popup.remove();
  }
  function position() {
    if (!field || popup.hidden) return;
    const rect = field.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const height = window.innerHeight;
    if (!field.isConnected || !rect.width || rect.bottom < 0 || rect.top > height) { close(); return; }
    const menuWidth = Math.min(width - 16, Math.max(rect.width, 240));
    const above = rect.top - 8, below = height - rect.bottom - 8;
    const upwards = below < Math.min(popup.scrollHeight, 230) && above > below;
    popup.style.width = menuWidth + 'px';
    popup.style.maxHeight = Math.min(320, Math.max(50, upwards ? above : below)) + 'px';
    popup.style.left = Math.max(8, Math.min(rect.left, width - menuWidth - 8)) + 'px';
    popup.style.top = (upwards ? Math.max(4, rect.top - popup.offsetHeight - 2) : rect.bottom + 2) + 'px';
  }
  function highlight(index, scroll = false) {
    active = index;
    Array.from(list.children).forEach((el, i) => el.setAttribute('aria-selected', String(i === active)));
    if (index < 0) { field?.removeAttribute('aria-activedescendant'); return; }
    const item = list.children[index];
    field.setAttribute('aria-activedescendant', item.id);
    if (scroll) item.scrollIntoView({block: 'nearest'});
  }
  function choose(index) {
    const value = options[index], el = field;
    if (!el || !value) return;
    close();
    el.focus({preventScroll: true});
    if (el.isContentEditable) {
      el.textContent = value;
      const range = document.createRange();
      range.selectNodeContents(el); range.collapse(false);
      const selection = getSelection();
      selection.removeAllRanges(); selection.addRange(range);
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event('input', {bubbles:true}));
    el.dispatchEvent(new Event('change', {bubbles:true}));
  }
  function render(job) {
    if (search !== job || !field.isConnected || document.activeElement !== field) return;
    const selected = options[active];
    const seen = new Set();
    options = [...job.saved, ...job.national, ...job.online].filter(value => {
      const key = addressKey(value);
      if (seen.has(key) || (field.maxLength > 0 && value.length > field.maxLength)) return false;
      seen.add(key); return true;
    }).slice(0, 10);
    list.replaceChildren(...options.map((value, i) => {
      const item = document.createElement('div');
      item.setAttribute('role', 'option');
      item.id = list.id + '-' + i;
      item.textContent = value;
      item.addEventListener('click', () => choose(i));
      return item;
    }));
    highlight(selected ? options.findIndex(value => addressKey(value) === addressKey(selected)) : -1);
    const message = options.length ? '' : job.pending ? 'Searching for addresses…' :
      job.failed.national && job.failed.online ? 'Map search unavailable. You can enter the address manually.' :
      'No address found. You can enter the address manually.';
    const i18n = window.CeasefireI18n;
    if (i18n) {
      i18n.attr(list, 'aria-label', 'Address suggestions');
      i18n.text(status, message);
    } else {
      status.textContent = message;
    }
    status.hidden = !message;
    const displayed = new Set(options.map(addressKey));
    const sources = [[job.provider, job.national], ['osm', job.online]];
    credits.replaceChildren(...sources.filter(([id, rows]) =>
      creditLinks.has(id) && rows.some(text => displayed.has(addressKey(text)))
    ).map(([id]) => creditLinks.get(id)));
    credits.hidden = !credits.childElementCount;
    if (!popup.isConnected) {
      (field.closest('dialog[open], [popover]:popover-open') || document.body).append(popup);
      popup.hidden = false;
      popup.showPopover?.();
    }
    field.setAttribute('aria-expanded', 'true');
    field.setAttribute('aria-controls', list.id);
    position();
  }
  async function lookup(job, source) {
    if (search !== job) return;
    if (!field.isConnected || document.activeElement !== field) { close(); return; }
    if (popup.hidden) render(job);
    try {
      const response = await fetch('/api/addresses/search', {method: 'POST', cache: 'no-store',
        headers: {'Content-Type': 'application/json'}, signal: job.controller.signal,
        body: JSON.stringify({query:job.query, source})});
      if (!response.ok) throw Error();
      const result = await response.json();
      job[source] = Array.isArray(result.addresses) ? result.addresses.filter(v => typeof v === 'string' && v) : [];
      if (source === 'saved' && result.scan_pending === true && search === job) {
        render(job);
        savedTimer = setTimeout(() => lookup(job, 'saved'), 150);
        return;
      }
      if (source === 'national') job.provider = result.provider;
      job.failed[source] = !!result.unavailable;
    } catch {
      job.failed[source] = true;
    }
    job.pending--;
    if (search === job) render(job);
  }
  function begin(el, immediate = false) {
    const query = normalize(read(el));
    close();
    if (query.length < 2 || query.length > 250) return;
    field = el;
    field.setAttribute('role', 'combobox');
    field.setAttribute('aria-autocomplete', 'list');
    const usesMap = query.length >= 3;
    const job = {query, controller:new AbortController(), saved:[], national:[], online:[], failed:{}, pending:usesMap ? 3 : 1};
    search = job;
    savedTimer = setTimeout(() => lookup(job, 'saved'), immediate ? 0 : 80);
    if (usesMap) mapTimer = setTimeout(() => {
      lookup(job, 'national');
      lookup(job, 'online');
    }, 400);
  }
  document.addEventListener('input', event => {
    const el = editable(event.target);
    if (el && event.isTrusted && !event.isComposing) begin(el);
  });
  document.addEventListener('compositionend', event => {
    const el = editable(event.target);
    if (el && event.isTrusted) begin(el);
  });
  document.addEventListener('keydown', event => {
    const el = editable(event.target);
    if (!el || event.isComposing) return;
    if (event.key === 'ArrowDown' && (!field || popup.hidden) && normalize(read(el)).length >= 2) {
      event.preventDefault(); begin(el, true); return;
    }
    if (field !== el) return;
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close();
    } else if (event.key === 'Tab') close();
    else if (options.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault();
      highlight(event.key === 'ArrowDown' ? (active + 1) % options.length :
        (active <= 0 ? options.length - 1 : active - 1), true);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault(); event.stopPropagation(); choose(active);
    }
  }, true);
  list.addEventListener('pointerdown', event => { if (event.button === 0) event.preventDefault(); });
  // Keep focus in the editor while the map attribution link receives a pointer click.
  credits.addEventListener('pointerdown', event => event.preventDefault());
  document.addEventListener('focusout', event => { if (event.target === field) close(); });
  document.addEventListener('pointerdown', event => {
    if (field && !field.contains(event.target) && !popup.contains(event.target)) close();
  }, true);
  window.addEventListener('classifire:currency-changed', () => {
    if (field) begin(field, true);
  });
  window.addEventListener('resize', position);
  document.addEventListener('scroll', event => { if (!popup.contains(event.target)) position(); }, true);
})();
