(() => {
  'use strict';
  const gst = {AUD:0.10, NZD:0.15};
  const root = document.documentElement;
  let code = root.dataset.currency === 'NZD' ? 'NZD' : 'AUD';
  const formatters = new Map();
  function format(value, currency = code, options = {}) {
    const key = currency + JSON.stringify(options);
    if (!formatters.has(key)) {
      formatters.set(key, new Intl.NumberFormat('en-AU', {...options, style:'currency', currency}));
    }
    return formatters.get(key).format(value);
  }
  const form = document.getElementById('currency-form');
  const select = form?.elements.currency;
  const save = form?.querySelector('button');
  const badge = form?.querySelector('.actions [role="status"]');
  function update(next) {
    if (!Object.hasOwn(gst, next)) return;
    const changed = code !== next;
    code = root.dataset.currency = next;
    if (select) {
      select.value = next;
      save.disabled = true;
      window.CeasefireNotifications?.setUnsaved(badge, false);
    }
    if (changed) window.dispatchEvent(new CustomEvent('classifire:currency-changed', {detail:{currency:next}}));
  }
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('classifire.currency') : null;
  if (channel) channel.onmessage = event => update(event.data);
  window.ClassifireCurrency = Object.freeze({get code(){return code;}, gstRate:(currency=code)=>gst[currency], format, ready:Promise.resolve()});
  if (!form) return;
  update(code);
  document.addEventListener('DOMContentLoaded', async () => {
    await window.ClassifireAccess.ready;
    document.getElementById('currency-card').hidden = !window.ClassifireAccess.can('admin');
  });
  select.addEventListener('change', () => {
    const dirty = select.value !== code;
    save.disabled = !dirty;
    window.CeasefireNotifications?.setUnsaved(badge, dirty);
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (select.disabled || !window.ClassifireAccess.can('admin')) return;
    const message = form.querySelector('[role="alert"]');
    const selected = select.value;
    message.hidden = true;
    select.disabled = save.disabled = true;
    try {
      const response = await fetch('/api/currency-settings', {method:'POST', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({currency:selected})});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Currency could not be saved.');
      update(result.currency);
      channel?.postMessage(result.currency);
    } catch (error) {
      message.textContent = error.message;
      message.hidden = false;
    } finally {
      select.disabled = false;
      save.disabled = select.value === code;
    }
  });
})();
