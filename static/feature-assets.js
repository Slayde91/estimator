/* Feature scripts are ordered by their dependencies in the page template. */
(() => {
  'use strict';
  const loads = new Map(), ready = new Set();
  function loadScript(url) {
    if (!loads.has(url)) {
      const script = document.createElement('script');
      const loaded = new Promise((resolve, reject) => {
        script.onload = resolve;
        script.onerror = () => {
          script.remove();
          loads.delete(url);
          reject(new Error('Could not load ' + url + '. Please try again.'));
        };
      });
      loads.set(url, loaded);
      script.src = url;
      document.head.append(script);
    }
    return loads.get(url);
  }
  async function load(name) {
    if (ready.has(name)) return;
    const assets = document.getElementById(name + '-assets');
    if (!assets) throw new Error('This feature is unavailable in this edition.');
    for (const script of assets.content.querySelectorAll('script[data-src]')) {
      await loadScript(script.dataset.src);
    }
    ready.add(name);
  }
  window.ClassifireFeatures = {load, ready: name => ready.has(name)};

  // Until a drawing is opened there is no active Takeoffs session to include in
  // project saves. A saved drawing always loads its implementation before adoption.
  if (!document.getElementById('takeoffs-assets')) return;
  const invoke = async (method, ...args) => {
    await load('takeoffs');
    if (window.CeasefireTakeoffs === unopened) throw new Error('Takeoffs could not be opened.');
    return window.CeasefireTakeoffs[method](...args);
  };
  const unopened = {
    open: () => invoke('open'),
    selectWorkspace: (...args) => invoke('selectWorkspace', ...args),
    documentationExport: (...args) => invoke('documentationExport', ...args),
    prepareProject: (value, session) => value ? invoke('prepareProject', value, session) : undefined,
    discardPreparedSession: session => session ? invoke('discardPreparedSession', session) : undefined,
    prepareDefaults: () => undefined,
    projectFingerprint: () => undefined,
    projectSnapshot: () => undefined,
    completeProjectSnapshot: () => undefined,
    hasUnsavedChanges: () => false,
    scheduleBindings: () => [],
    planSource: () => ({}),
    sessionId: () => undefined
  };
  window.CeasefireTakeoffs = unopened;
})();
