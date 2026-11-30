/* Appearance is a browser preference; it never enters a project or calculator. */
(() => {
  'use strict';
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

  const root = document.documentElement;
  if (!root || document.getElementById('theme-toggle')?.dataset.themeReady === 'true') return;
  const documentThemesOnly = document.currentScript?.hasAttribute('data-document-themes-only');
  const themes = [
    { id: 'cyberpunk-classifire', name: 'CLASSIFIRE', documentTheme: 'ceasefire' },
    { id: 'ocean', name: 'Ocean' },
    { id: 'ceasefire', name: 'Rouge et Noir' },
    { id: 'midnight', name: 'Midnight' },
    { id: 'modern-simple', name: 'Minimalist', layout: 'sidebar', documentTheme: 'slate' },
    { id: 'modern-simple-crimson', name: 'Crimson', layout: 'sidebar', documentTheme: 'ceasefire' },
    { id: 'modern-colour', name: 'Indigo', layout: 'sidebar', documentTheme: 'ocean' },
    { id: 'modern-plum', name: 'Deep Purple', layout: 'sidebar', documentTheme: 'slate' },
    { id: 'cyberpunk', name: 'Cyberpunk' },
  ];
  const key = 'ceasefire.ui.theme.v1';
  const documentThemes = [['ceasefire','CLASSIFIRE'], ['midnight','Midnight'], ['ocean','Ocean'],
    ['forest','Forest'], ['slate','Slate'], ['cyberpunk','Cyberpunk'], ['monochrome','Monochrome']];
  const documentKey = 'classifire.document.theme.v1';
  let preferredDocumentTheme = null;
  let current = 0;
  try {
    const stored = documentThemesOnly ? null : window.localStorage.getItem(key);
    const retired = ['forest', 'slate', 'modern-sage', 'modern-terracotta'];
    const restored = retired.includes(stored) ? 'modern-simple' : stored;
    const index = themes.findIndex(theme => theme.id === restored);
    if (index >= 0) current = index;
    if (restored !== stored) window.localStorage.setItem(key, restored);
  } catch (_) { /* A blocked preference store still permits session appearance. */ }
  try {
    const stored = window.localStorage.getItem(documentKey);
    if (documentThemes.some(([id]) => id === stored)) preferredDocumentTheme = stored;
  } catch (_) { /* The selected print palette can also be used for this session only. */ }
  // Apply the preference in the head so the startup screen paints in the saved palette.
  function applyAppearance(theme) {
    root.setAttribute('data-theme', theme.id);
    if (theme.layout) root.setAttribute('data-theme-layout', theme.layout);
    else root.removeAttribute('data-theme-layout');
  }
  // The technician portal uses the document palettes with its own page layout.
  if (!documentThemesOnly) applyAppearance(themes[current]);
  const appearanceAccent = () => themes[current].documentTheme || themes[current].id;
  const printAccent = () => preferredDocumentTheme || 'ceasefire';
  window.CeasefireTheme = {
    documentThemes, preferredDocumentTheme: () => preferredDocumentTheme,
    downloadHeaders(format = 'pdf') {
      const headers = {'X-Estimator-Document-Theme': format === 'pdf' ? printAccent() : appearanceAccent()};
      if (format === 'pdf' && preferredDocumentTheme) headers['X-Estimator-PDF-Palette'] = 'selected';
      return headers;
    },
  };
  function bind() {
    const button = document.getElementById('theme-toggle');
    const status = document.getElementById('theme-status');
    const printButton = document.getElementById('document-theme-toggle');
    const printLabel = document.getElementById('document-theme-name');
    if (!button || button.dataset.themeReady === 'true') return;
    function updatePrintButton(announce) {
      if (!printButton) return;
      const index = documentThemes.findIndex(([id]) => id === printAccent());
      const [id, name] = documentThemes[index], next = documentThemes[(index + 1) % documentThemes.length][1];
      printButton.dataset.palette = id;
      const names = [name, next].map(term => () => window.CeasefireI18n?.translate(term) || term);
      uiAttr(printButton, 'aria-label', 'Document theme: {0}. Next theme: {1}.', names);
      if (printLabel) uiText(printLabel, name);
      const notice = document.getElementById('document-theme-status');
      if (announce && notice) uiText(notice, '{0} theme selected.', [names[0]]);
    }
    function apply(announce) {
      const theme = themes[current], next = themes[(current + 1) % themes.length];
      applyAppearance(theme);
      updatePrintButton(false);
      document.querySelector?.('.app-header')?.classList?.toggle('app-top-bar', theme.layout !== 'sidebar');
      const tagline = document.getElementById('header-tagline');
      const taglineHost = theme.layout === 'sidebar' ? document.getElementById('main') : document.querySelector?.('.header-status-row');
      if (tagline && taglineHost && tagline.parentElement !== taglineHost) taglineHost.prepend(tagline);
      uiAttr(button, 'aria-label', "Theme: {0}. Next theme: {1}.", [() => window.CeasefireI18n?.translate(theme.name) || theme.name, () => window.CeasefireI18n?.translate(next.name) || next.name]);
      uiAttr(button, 'title', "Theme: {0}. Next theme: {1}.", [() => window.CeasefireI18n?.translate(theme.name) || theme.name, () => window.CeasefireI18n?.translate(next.name) || next.name]);
      if (announce && status) {
        uiText(status, "{0} theme selected.", [() => window.CeasefireI18n?.translate(theme.name) || theme.name]);
        window.CeasefireNotifications?.show(status);
      }
    }
    apply(false);
    const showPrintTooltip = () => { delete printButton.dataset.tooltipDismissed; };
    printButton?.addEventListener('pointerenter', showPrintTooltip);
    printButton?.addEventListener('focus', showPrintTooltip);
    document.addEventListener?.('keydown', event => {
      if (event.key === 'Escape' && (printButton?.matches(':hover, :focus-visible') || printLabel?.matches(':hover'))) {
        printButton.dataset.tooltipDismissed = '';
      }
    });
    printButton?.addEventListener('click', () => {
      const index = documentThemes.findIndex(([id]) => id === printAccent());
      preferredDocumentTheme = documentThemes[(index + 1) % documentThemes.length][0];
      try { window.localStorage.setItem(documentKey, preferredDocumentTheme); } catch (_) {}
      showPrintTooltip();
      updatePrintButton(true);
    });
    button.dataset.themeReady = 'true';
    button.addEventListener('click', () => {
      current = (current + 1) % themes.length;
      apply(true);
      try { window.localStorage.setItem(key, themes[current].id); } catch (_) {}
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, {once:true});
  else bind();
})();
