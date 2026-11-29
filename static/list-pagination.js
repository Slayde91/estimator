(() => {
  "use strict";

  const sizes = [10, 25, 50, 100, 200];

  function arrowButton(label, direction, action, doc = document) {
    const control = doc.createElement("button");
    control.className = "button secondary pagination-arrow";
    control.type = "button";
    for (const attr of ["aria-label", "title"]) {
      control.setAttribute(attr, label);
      window.CeasefireI18n?.attr(control, attr, label);
    }
    const svgNS = "http://www.w3.org/2000/svg";
    const icon = doc.createElementNS(svgNS, "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("focusable", "false");
    const path = doc.createElementNS(svgNS, "path");
    path.setAttribute("d", direction < 0 ? "M20 12H4m7-7-7 7 7 7" : "M4 12h16m-7-7 7 7-7 7");
    icon.append(path);
    control.append(icon);
    control.addEventListener("click", action);
    return control;
  }

  function caption(source, args = []) {
    const span = document.createElement("span");
    if (window.CeasefireI18n) window.CeasefireI18n.text(span, source, args);
    else span.textContent = source.replace(/\{(\d+)\}/g, (_, index) => String(args[index]));
    return span;
  }

  function option(value) {
    const element = document.createElement("option");
    element.value = String(value);
    element.textContent = String(value);
    return element;
  }

  function create(listKey) {
    // The desktop app uses a new loopback port on launch. A host-only cookie
    // follows its browser profile across those ports.
    const cookiePrefix = `classifire.page-size.${listKey}=`;
    let page = 1;
    let pageSize = 50;
    let restoreFocus = null;

    function rememberSize() {
      try {
        document.cookie = `${cookiePrefix}${pageSize}; Path=/; Max-Age=34560000; SameSite=Strict`;
      } catch { /* The selected size still applies in this session. */ }
    }

    try {
      const stored = document.cookie.split(/;\s*/).find(cookie => cookie.startsWith(cookiePrefix));
      const savedSize = sizes.find(size => stored === cookiePrefix + size);
      if (savedSize) {
        pageSize = savedSize;
        rememberSize(); // Renew the lifetime of this preference when the list is reopened.
      }
    } catch { /* Keep the default when browser storage is unavailable. */ }

    function restore(savedPage, savedPageSize) {
      page = savedPage;
      pageSize = savedPageSize;
    }

    function range(total) {
      page = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
      const start = (page - 1) * pageSize;
      return {start, end: Math.min(start + pageSize, total)};
    }

    function render(total, onChange) {
      range(total);
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const footer = document.createElement("div");
      footer.className = "list-pagination";
      const pageLabel = document.createElement("label");
      const pageSelect = document.createElement("select");
      for (let number = 1; number <= pages; number++) pageSelect.append(option(number));
      pageSelect.value = String(page);
      pageSelect.disabled = pages === 1;
      pageLabel.append(caption("Page"), pageSelect);

      const summary = total === 1 ? caption("of {0} (1 total item)", [pages])
        : caption("of {0} ({1} total items)", [pages, total]);
      const pageGroup = document.createElement("div");
      pageGroup.className = "list-pagination-page";
      pageGroup.append(pageLabel, summary);

      const sizeLabel = document.createElement("label");
      const sizeSelect = document.createElement("select");
      sizeSelect.append(...sizes.map(option));
      sizeSelect.value = String(pageSize);
      sizeLabel.append(caption("Items per page"), sizeSelect);
      footer.append(pageGroup, sizeLabel);

      pageSelect.addEventListener("change", () => {
        page = Number(pageSelect.value);
        restoreFocus = "page";
        onChange();
      });
      sizeSelect.addEventListener("change", () => {
        pageSize = Number(sizeSelect.value);
        rememberSize();
        page = 1;
        restoreFocus = "size";
        onChange();
      });
      if (restoreFocus) {
        const control = restoreFocus === "page" ? pageSelect : sizeSelect;
        restoreFocus = null;
        Promise.resolve().then(() => {
          if (control.isConnected && document.activeElement === document.body) control.focus({preventScroll: true});
        });
      }
      return footer;
    }

    return {get page() { return page; }, get pageSize() { return pageSize; },
      reset() { page = 1; }, range, render, restore};
  }

  window.ClassifirePagination = Object.freeze({create, arrowButton});
})();
