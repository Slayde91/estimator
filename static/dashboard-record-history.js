/* Give just the dashboard → native record visit a same-document Back entry. */
(() => {
  'use strict';
  const key = 'classifireDashboardVisit';
  let visit = null, releasing = null, queued = false;

  function tag(token, screen, original) {
    return {...original, [key]: {token, screen, wasNull: original === null}};
  }

  function untag(token) {
    const state = history.state;
    if (state?.[key]?.token !== token) return;
    const {[key]: marker, ...rest} = state;
    history.replaceState(marker.wasNull && !Object.keys(rest).length ? null : rest, '');
  }

  function recordOpened() {
    if (!window.ClassifireHomeDashboards?.hasReturn()) return;
    if (releasing) { queued = true; return; }
    if (visit) return;
    const original = history.state;
    if (original !== null && (typeof original !== 'object' || Array.isArray(original))) return;
    const token = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const record = tag(token, 'record', original);
    try {
      history.replaceState(tag(token, 'list', original), '');
      history.pushState(record, '');
      visit = {token, record, returning: false};
    } catch {
      // An embedded host can disallow same-document history. Native Back still works.
      untag(token);
    }
  }

  function clear() {
    queued = false;
    if (!visit) return;
    const {token} = visit;
    visit = null;
    const marker = history.state?.[key];
    if (marker?.token !== token) return;
    untag(token);
    if (marker.screen === 'record') {
      // Native Back/Home already ran its leave guards. Remove the extra Back stop.
      releasing = token;
      history.back();
    }
  }

  window.addEventListener('popstate', async event => {
    const marker = event.state?.[key];
    if (releasing && marker?.token === releasing && marker.screen === 'list') {
      untag(releasing);
      releasing = null;
      if (queued) { queued = false; recordOpened(); }
      return;
    }
    const current = visit;
    if (!current || marker?.token !== current.token || marker.screen !== 'list') return;
    if (!window.ClassifireHomeDashboards?.hasReturn()) { clear(); return; }
    // Keep the record in history until the native editor permits leaving. A
    // cancelled dirty prompt or a repeated Back must leave that editor in place.
    history.pushState(current.record, '');
    if (current.returning) return;
    current.returning = true;
    try {
      const returned = await window.ClassifireDashboardNavigation.returnToDashboard();
      if (visit === current && (returned || !window.ClassifireHomeDashboards.hasReturn())) clear();
    } finally {
      current.returning = false;
    }
  });

  window.ClassifireDashboardHistory = {recordOpened, clear};
})();
