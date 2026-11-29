(() => {
  'use strict';
  const card = document.getElementById('invoice-bank-card');
  if (!card) return;
  const form = card.querySelector('form');
  const badge = form.querySelector('.actions [role="status"]');
  const endpoint = '/api/invoice-bank-settings';
  let saved = null;
  let busy = false;

  async function request(save) {
    if (busy || !window.ClassifireAccess.can('admin')) return;
    busy = true;
    const originalUser = window.ClassifireAccess.user.id;
    const headers = {'X-CRM-Member': originalUser};
    const options = {headers, cache: 'no-store'};
    if (save) {
      headers['Content-Type'] = 'application/json';
      options.method = 'POST';
      options.body = JSON.stringify(Object.fromEntries(new FormData(form)));
    }
    for (const control of form.elements) control.disabled = true;
    try {
      const response = await fetch(endpoint, options);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (window.ClassifireAccess.user?.id !== originalUser || !window.ClassifireAccess.can('admin')) return;
      form.elements.bsb.value = data.bsb;
      form.elements.account_number.value = data.account_number;
      saved = data;
      window.CeasefireNotifications?.setUnsaved(badge, false);
    } catch (error) {
      if (window.ClassifireAccess.user?.id === originalUser && window.ClassifireAccess.can('admin')) {
        window.CeasefireDialogs.message(error.message, true);
      }
    } finally {
      busy = false;
      for (const control of form.elements) control.disabled = !saved;
    }
  }

  form.addEventListener('input', () => {
    if (saved && !busy) {
      const dirty = form.elements.bsb.value !== saved.bsb || form.elements.account_number.value !== saved.account_number;
      window.CeasefireNotifications?.setUnsaved(badge, dirty);
    }
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (saved) void request(true);
  });
  window.ClassifireInvoiceBank = {async open() {
    await window.ClassifireAccess.ready;
    if (!window.ClassifireAccess.can('admin')) return;
    card.hidden = false;
    if (!saved) await request(false);
  }};
})();
