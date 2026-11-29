'use strict';

(() => {
  const bindings = new WeakMap();
  const filledAddresses = new WeakMap();
  const originalNumbers = new WeakMap();
  const popup = document.createElement('div');
  popup.className = 'address-suggestions business-number-suggestions';
  popup.setAttribute('popover', 'manual');
  const list = document.createElement('div'), status = document.createElement('div');
  const defaultListId = 'business-number-suggestions';
  list.id = defaultListId;
  list.setAttribute('role', 'listbox');
  status.className = 'address-search-status';
  status.setAttribute('role', 'status');
  popup.append(list, status);
  let current = null, applying = null, editedValues = null;

  const digits = value => String(value || '').replace(/^(?:ABN|NZBN)\s*[:#]?\s*/i,'').replace(/[\s.-]/g,'');
  const nameKey = value => String(value || '').trim().replace(/\s+/g,' ').toLowerCase();
  function accountFor(record, accounts) {
    if (!Array.isArray(accounts)) return null;
    if (record.account_id) return accounts.find(row => row.id === record.account_id) || null;
    const number = digits(record.number);
    const matches = accounts.filter(row => number && digits(row.abn_acn) === number);
    if (matches.length) return matches.length === 1 ? matches[0] : null;
    const names = accounts.filter(row => nameKey(row.company) === nameKey(record.name));
    return names.length === 1 && !digits(names[0].abn_acn) ? names[0] : null;
  }
  function applyAddress(input, record, value) {
    if (!input) return '';
    if (editedValues?.has(input)) {
      filledAddresses.delete(input);
      input.value = editedValues.get(input);
      return input.value;
    }
    if (!record) {
      filledAddresses.delete(input);
      return input.value;
    }
    const previous = filledAddresses.get(input);
    const identity = digits(record.number) || record.account_id || nameKey(record.name);
    if (value) {
      input.value = value;
      filledAddresses.set(input,{identity,value:input.value});
    } else if (previous && previous.identity !== identity) {
      if (input.value === previous.value) input.value = '';
      filledAddresses.delete(input);
    }
    return input.value;
  }
  function label(el, text) {
    if (window.CeasefireI18n) window.CeasefireI18n.text(el, text);
    else el.textContent = text;
  }
  function attr(el, key, text) {
    if (window.CeasefireI18n) window.CeasefireI18n.attr(el,key,text);
    else el.setAttribute(key,text);
  }
  function editable(input) {
    return input.isConnected && !input.matches(':disabled,[readonly]') && !input.closest('[hidden],[inert],dialog:not([open])')
      && bindings.get(input)?.isCurrent?.() !== false;
  }
  function hide(job) {
    job.input.setAttribute('aria-expanded','false');
    if (job.config.nativeList) job.input.setAttribute('aria-controls',job.config.nativeList);
    else job.input.removeAttribute('aria-controls');
    job.input.removeAttribute('aria-activedescendant');
    if (popup.matches(':popover-open')) popup.hidePopover();
    popup.remove();
    if (job.config.legacyList && list.id !== defaultListId) {
      job.config.legacyList.id = list.id;
      list.id = defaultListId;
    }
  }
  function close(job = current, selected = false) {
    if (!job || job !== current) return;
    current = null;
    clearTimeout(job.localTimer);
    clearTimeout(job.registerTimer);
    clearTimeout(job.detailTimer);
    job.controller.abort();
    hide(job);
    job.finish?.(selected);
  }
  function restoreNameSearch(input) {
    if (bindings.get(input)?.byName) return;
    const value = input.value.replace(/^\s*(?:ABN|NZBN|ACN)(?=\s*[:#]?\s*(?:\d|$))/i,'');
    if (!/\p{L}/u.test(value) || !originalNumbers.has(input) || input.value === originalNumbers.get(input)) return;
    applying = input;
    try {
      input.value = originalNumbers.get(input);
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
    } finally { applying = null; }
  }
  function dismiss(job, restore = true) {
    close(job);
    if (restore) restoreNameSearch(job.input);
  }
  function position() {
    if (!current || !popup.isConnected) return;
    const rect = current.input.getBoundingClientRect();
    if (!editable(current.input)) return close();
    if (!rect.width || rect.bottom <= 0 || rect.top >= window.innerHeight) return hide(current);
    const width = Math.min(document.documentElement.clientWidth-12, Math.max(rect.width, 320));
    const below = window.innerHeight-rect.bottom-5, above = rect.top-5;
    const up = below < 210 && above > below;
    popup.style.width = width+'px';
    popup.style.maxHeight = Math.min(315,Math.max(48,up ? above : below))+'px';
    popup.style.left = Math.max(4,Math.min(rect.left,document.documentElement.clientWidth-width-4))+'px';
    popup.style.top = (up ? Math.max(4,rect.top-popup.offsetHeight-2) : rect.bottom+2)+'px';
  }
  const itemKey = row => row.account_id || row.country+':'+row.number;
  function localMatches(accounts, query, country) {
    const words = nameKey(query).split(' ');
    return (accounts || []).filter(account => {
      const searchable = nameKey(account.company+' '+(account.abn_acn || ''));
      return words.every(word => searchable.includes(word));
    }).slice(0,30).map(account => {
      const number = digits(account.abn_acn);
      const au = /^[0-9]{11}$/.test(number), nz = /^[0-9]{13}$/.test(number);
      return {name:account.company, account_id:account.id, billing_address:account.billing_address || '',
        saved_number:account.abn_acn || '', country:nz ? 'NZ' : au ? 'AU' : country, number:au || nz ? number : ''};
    });
  }
  function highlight(job, index, scroll = false) {
    job.active = index;
    Array.from(list.children).forEach((option,i) => option.setAttribute('aria-selected',String(index === i)));
    const option = list.children[index];
    if (!option) return job.input.removeAttribute('aria-activedescendant');
    job.input.setAttribute('aria-activedescendant',option.id);
    if (scroll) option.scrollIntoView({block:'nearest'});
  }
  function render(job) {
    if (current !== job || !editable(job.input)) return;
    const selected = job.rows[job.active];
    job.rows = [...job.saved];
    const keys = new Set(job.rows.map(itemKey));
    for (const row of job.local) {
      if (!keys.has(itemKey(row))) job.rows.push(row);
    }
    for (const row of job.register) {
      const local = job.rows.findIndex(other => other.country === row.country && other.number === row.number);
      if (local < 0) job.rows.push(row);
      else job.rows[local] = {...row,...job.rows[local]};
    }
    if (job.config.acceptResult) job.rows = job.rows.filter(job.config.acceptResult);
    // Keep the field's existing listbox ID while its combined results are visible.
    const browseList = job.config.legacyList;
    if (browseList?.id && browseList.hidden && list.id === defaultListId) {
      list.id = browseList.id;
      browseList.removeAttribute('id');
    }
    list.replaceChildren();
    for (const [index,row] of job.rows.entries()) {
      const option = document.createElement('div'), name = document.createElement('strong'), info = document.createElement('small');
      option.id = list.id+'-'+index;
      option.setAttribute('role','option');
      name.textContent = row.name;
      const number = !row.number ? row.saved_number : row.country === 'NZ' ? 'NZBN '+row.number : 'ABN '+row.number.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/,'$1 $2 $3 $4');
      info.textContent = [number,row.locality].filter(Boolean).join(' · ');
      if (row.account_id) option.dataset.recordId = option.dataset.accountId = row.account_id;
      option.append(name);
      if (row.account_id && job.config.byName) {
        if (info.textContent) option.setAttribute('aria-description',info.textContent);
      } else if (info.textContent) option.append(info);
      option.addEventListener('click', () => choose(job,index));
      list.append(option);
    }
    highlight(job, selected ? job.rows.findIndex(row => itemKey(row) === itemKey(selected)) : -1);
    const message = job.choice ? 'Loading company details…' : job.unavailable ? 'Public lookup unavailable. You can enter company details manually.'
      : job.rows.length ? '' : job.pending.size ? 'Searching…' : 'No matching companies. You can enter the details manually.';
    label(status, message);
    status.hidden = !message;
    if (!popup.isConnected) {
      popup.className = ['address-suggestions','business-number-suggestions',job.config.popupClass].filter(Boolean).join(' ');
      attr(list,'aria-label',job.config.popupLabel || 'Company suggestions');
      const parent = job.config.popupParent || (job.config.byName && job.input.parentElement.closest('label')?.parentElement)
        || (job.config.byName && job.input.parentElement) || job.input.closest('dialog[open]') || document.body;
      parent.append(popup);
      popup.showPopover?.();
      job.input.setAttribute('aria-expanded','true');
      job.input.setAttribute('aria-controls',list.id);
    }
    position();
  }
  async function request(job, source, query = job.query, country = job.country) {
    const response = await fetch('/api/contacts/business-numbers', {
      method:'POST', headers:{'Content-Type':'application/json'}, credentials:'same-origin', cache:'no-store',
      body:JSON.stringify({source,country,query,...(job.config.byName && source === 'saved' ? {field:'name'} : {})}), signal:job.controller.signal
    });
    if (!response.ok) throw new Error('Lookup unavailable');
    return response.json();
  }
  async function lookup(job, source) {
    if (job !== current || job.choice || !editable(job.input)) return;
    try {
      const result = await request(job,source);
      if (job !== current || job.choice) return;
      job[source] = result.items || [];
      job.unavailable ||= !!result.unavailable;
    } catch {
      if (job !== current || job.choice) return;
      job.unavailable = true;
    }
    job.pending.delete(source);
    render(job);
  }
  function begin(input) {
    if (applying) return;
    close();
    const query = input.value.trim();
    if (document.activeElement !== input || !editable(input) || query.length<2 || query.length>120) return;
    const config = bindings.get(input);
    const country = config.country?.() || (document.documentElement.dataset.currency === 'NZD' ? 'NZ' : 'AU');
    const job = {input,config,query,country,controller:new AbortController(),rows:[],saved:[],register:[],local:[],
      active:-1,pending:new Set(['saved']),unavailable:false,choice:null};
    current = job;
    if (config.savedAccounts) {
      Promise.resolve().then(() => config.savedAccounts()).then(accounts => {
        if (job !== current || job.choice) return;
        job.local = localMatches(accounts,query,country);
        if (job.local.length) render(job);
      }).catch(() => { /* The directory endpoint also supplies saved matches. */ });
    }
    job.localTimer = setTimeout(() => lookup(job,'saved'),130);
    if (query.length>=3) {
      job.pending.add('register');
      job.registerTimer = setTimeout(() => lookup(job,'register'),360);
    }
  }
  function apply(job, detail) {
    if (job !== current) return;
    const {input,config,choice} = job;
    if (!editable(input) || input.value.trim() !== job.query || bindings.get(input) !== config) return close(job);
    const saved = choice.account_id || job.saved.some(local => itemKey(local) === itemKey(choice));
    const row = saved ? {...detail,...choice} : {...choice,...detail};
    applying = input;
    editedValues = job.edits;
    try {
      input.value = config.byName ? row.name : row.number;
      config.onSelect(row);
      close(job,true);
      if (!config.byName) {
        originalNumbers.set(input,input.value);
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.dispatchEvent(new Event('change',{bubbles:true}));
      }
    } finally { editedValues = null; applying = null; close(job); }
  }
  async function choose(job, index) {
    if (current !== job || job.choice || !job.rows[index]) return;
    const choice = job.rows[index];
    job.choice = choice;
    job.edits = new WeakMap();
    job.selection = new Promise(resolve => { job.finish = resolve; });
    if (!choice.number || job.config.nameOnly) return apply(job,null);
    render(job);
    job.detailTimer = setTimeout(() => apply(job,null),10000);
    try {
      const result = await request(job,'detail',choice.number,choice.country);
      if (current !== job) return;
      const detail = result.items?.find(row => row.number === choice.number && row.country === choice.country);
      const saved = choice.account_id || job.saved.some(row => itemKey(row) === itemKey(choice));
      if (detail || result.unavailable || saved) apply(job,detail);
      else dismiss(job);
    } catch { apply(job,null); }
  }
  function waitForSelection(scope) {
    const job = current;
    if (!job || !scope?.contains(job.input)) return Promise.resolve(true);
    if (job.choice) return job.selection;
    dismiss(job,job.rows.length > 0);
    return Promise.resolve(true);
  }
  function attach(input, config) {
    if (!input || typeof config?.onSelect !== 'function') return;
    bindings.set(input,config);
    input.setAttribute('role','combobox');
    input.setAttribute('aria-autocomplete','list');
    input.setAttribute('aria-haspopup','listbox');
    input.setAttribute('aria-expanded','false');
    input.autocomplete = 'off';
    if (!input.placeholder) attr(input,'placeholder',config.byName ? 'Search Companies' : 'Search by business number or company name');
  }
  function attachName(input, config) {
    attach(input,{...config,byName:true,nativeList:config?.legacyList?.id || input?.getAttribute('aria-controls')});
  }
  attr(list,'aria-label','Company suggestions');
  document.addEventListener('focusin',event => {
    if (bindings.has(event.target) && !bindings.get(event.target).byName && current?.input !== event.target) originalNumbers.set(event.target,event.target.value);
  });
  document.addEventListener('input',event => {
    if (event.isTrusted) filledAddresses.delete(event.target);
    const job = current;
    if (job?.choice && !applying && event.target !== job.input) {
      const field = job.config.byName ? job.config.registrationInput : job.config.companyInput;
      if (event.target === (typeof field === 'function' ? field() : field)) dismiss(job);
      else job.edits.set(event.target,event.target.value);
    }
    if (!event.isComposing && bindings.has(event.target)) begin(event.target);
  });
  document.addEventListener('compositionend',event => { if (bindings.has(event.target)) begin(event.target); });
  document.addEventListener('keydown',event => {
    if (event.isComposing || !bindings.has(event.target)) return;
    const job = current;
    if (!job || event.target !== job.input) {
      if (event.key === 'ArrowDown' && event.target.getAttribute('aria-expanded') !== 'true') begin(event.target);
      if (event.key === 'Escape') restoreNameSearch(event.target);
      return;
    }
    if (event.key === 'Escape') { dismiss(job); event.preventDefault(); event.stopPropagation(); }
    else if (!job.choice && job.rows.length && ['ArrowUp','ArrowDown'].includes(event.key)) {
      const next = event.key === 'ArrowDown' ? (job.active+1)%job.rows.length : (job.active<=0 ? job.rows.length-1 : job.active-1);
      event.preventDefault(); event.stopPropagation(); highlight(job,next,true);
    } else if (event.key === 'Enter' && (job.choice || job.active>=0)) {
      event.preventDefault(); event.stopPropagation(); choose(job,job.active);
    }
  },true);
  list.addEventListener('pointerdown',event => { if (event.button === 0) event.preventDefault(); });
  document.addEventListener('focusout',event => {
    if (current?.input !== event.target) return;
    if (!current.choice) dismiss(current,current.rows.length > 0);
    else hide(current);
  });
  // Wait before native validation as the lookup may supply a required company field.
  function deferSubmit(event, form, button) {
    const job = current;
    if (!form || !job || form !== job.input.form) return;
    if (!job.choice) return dismiss(job,job.rows.length > 0);
    event.preventDefault();
    event.stopImmediatePropagation();
    if (job.submitting) return;
    job.submitting = true;
    job.selection.then(selected => {
      if (selected && form.isConnected && (!button || button.form === form && !button.disabled)) form.requestSubmit(button || undefined);
    });
  }
  document.addEventListener('click',event => {
    const button = event.target.closest?.('button,input');
    if (button?.type === 'submit' && !button.formNoValidate) deferSubmit(event,button.form,button);
  },true);
  document.addEventListener('submit',event => {
    if (!event.submitter?.formNoValidate) deferSubmit(event,event.target,event.submitter);
  },true);
  document.addEventListener('close',event => {
    if (current && event.target.contains(current.input)) close();
  },true);
  window.addEventListener('classifire:currency-changed', () => { if (current) dismiss(current,!!current.choice || current.rows.length > 0); });
  window.addEventListener('resize',position);
  document.addEventListener('scroll',event => { if (!popup.contains(event.target)) position(); },true);
  function numberFor(record,account) {
    const saved = account?.abn_acn || record.saved_number;
    if (!record.number) return record.saved_number ?? (record.account_id && record.account_id === account?.id ? account.abn_acn || '' : '');
    return saved && digits(saved) === digits(record.number) ? saved : record.number;
  }
  function billingAddress(record, account) {
    return account?.billing_address || record.billing_address || record.postal_address || '';
  }
  window.ClassifireBusinessNumbers = {attach, attachName, accountFor, numberFor, applyAddress, waitForSelection, billingAddress};
})();
