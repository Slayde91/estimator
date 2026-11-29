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

  let active = 0, projectSaveTimer = null, savingTarget = null, failedTarget = null, activeProjectSave = null;
  const projectSaves = [];
  const currentTarget = target => !!window.CeasefireProject?.isCurrentDownloadTarget?.(target);
  function projectSavePending() { return !!savingTarget || projectSaves.length > 0; }
  function scheduleProjectSave() {
    if (projectSaveTimer !== null || savingTarget || !projectSaves.length) return;
    projectSaveTimer = setTimeout(() => { projectSaveTimer = null; void saveProjectDownloads(); }, 50);
  }
  async function saveProjectDownloads() {
    if (savingTarget || !projectSaves.length) return;
    // Export adapters release their own busy flags after save() returns. Wait
    // for those finalizers before taking the ordinary complete project snapshot.
    const modules = ['CeasefireProject', 'CeasefireDocumentation', 'CeasefireCalculators',
      'CeasefirePenetrations', 'CeasefireTakeoffs', 'CeasefireLibraryEditor', 'CeasefireCertification', 'CeasefireCommercial', 'CeasefireSWMS'];
    if (active || modules.some(name => window[name]?.hasPendingOperation?.())) { scheduleProjectSave(); return; }
    const batch = projectSaves.splice(0), latest = batch[batch.length - 1];
    if (!currentTarget(latest.target)) { window.CeasefireProject?.changed?.(); return; }
    savingTarget = latest.target;
    window.CeasefireProject?.changed?.();
    try {
      activeProjectSave = window.CeasefireProject.saveAfterDownload(latest.target);
      const saved = await activeProjectSave;
      if (saved?.saved !== true) throw new Error('The project save could not be confirmed.');
      if (currentTarget(latest.target)) failedTarget = null;
    } catch (error) {
      if (currentTarget(latest.target)) failedTarget = latest.target;
      window.CeasefireProject?.downloadSaveFailed?.(latest.target, latest.result, error);
    } finally {
      activeProjectSave = null; savingTarget = null; window.CeasefireProject?.changed?.(); scheduleProjectSave();
    }
  }
  function queueProjectSave(target, result) {
    projectSaves.push({ target, result }); window.CeasefireProject?.changed?.(); scheduleProjectSave();
  }
  function projectSaved(target) {
    if (currentTarget(target)) {
      failedTarget = null;
      for (let i = projectSaves.length - 1; i >= 0; i--) if (currentTarget(projectSaves[i].target)) projectSaves.splice(i, 1);
    }
  }


  function progressView(button) {
    const host = button?.closest?.('.calculator-document-menu, .takeoff-document-menu') ||
      button?.closest?.('tr[data-document-kind]')?.firstElementChild || button?.parentElement;
    if (!host) return { update() {}, remove() {} };
    const box = document.createElement('div'); box.className = 'document-download-progress';
    const label = document.createElement('span'), bar = document.createElement('progress');
    const track = document.createElement('div'), beam = document.createElement('span');
    track.className = 'document-download-track'; beam.className = 'document-download-beam';
    beam.setAttribute('aria-hidden', 'true'); label.setAttribute('role', 'status');
    bar.max = 100; uiAttr(bar, 'aria-label', "Document download progress");
    track.append(bar, beam); box.append(label, track); host.append(box);
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let frame = null, disposed = false, shown = 10, target = 10;
    function stopAnimation() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
    }
    function measuredProgress(percent) {
      const next = Math.max(target, percent);
      if (box.dataset.indeterminate === 'false' && target === next) return;
      stopAnimation(); target = next;
      box.dataset.indeterminate = 'false';
      uiText(label, "Preparing file · {0}%", [Math.floor(target)]);
      uiAttr(bar, 'aria-valuetext', "{0}% preparation completed", [Math.floor(target)]);
      // Ease only to work the server has already reported. Elapsed time must
      // never advance the target or imply that an unmeasured job is nearly done.
      if (reducedMotion) { shown = target; bar.value = shown; return; }
      const from = shown;
      let start = null;
      bar.value = shown;
      const step = timestamp => {
        if (disposed) return;
        if (start === null) start = timestamp;
        const position = Math.min(1, (timestamp - start) / 280);
        shown = from + (target - from) * (1 - (1 - position) ** 3);
        bar.value = shown;
        frame = position < 1 ? requestAnimationFrame(step) : null;
      };
      frame = requestAnimationFrame(step);
    }
    return {
      update(percent, state) {
        if (disposed) return;
        box.dataset.state = state;
        if (state === 'saved') {
          stopAnimation(); box.dataset.indeterminate = 'false';
          shown = target = 100; bar.value = 100;
          uiText(label, "File saved · 100%"); uiAttr(bar, 'aria-valuetext', "File saved");
        } else if (state === 'preparing' && percent > 10 && percent <= 85) {
          // The backend's optional completed/total page count is the measured
          // preparation range. Claiming (10%) and saving (90%) have no work total.
          measuredProgress(percent);
        } else {
          stopAnimation(); box.dataset.indeterminate = 'true'; bar.removeAttribute('value');
          uiText(label, {saving:'Saving file',confirming:'Confirming file save'}[state] || 'Preparing file');
          uiAttr(bar, 'aria-valuetext', window.CeasefireI18n?.source(label) || label.textContent);
        }
      },
      remove() { disposed = true; stopAnimation(); box.remove(); },
    };
  }

  const referenceExports = new Map([
    ['/api/technical/item.pdf', ['application/pdf', 'CLASSIFIRE-Technical-Item.pdf']],
    ['/api/technical/item.xlsx', ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'CLASSIFIRE-Technical-Item.xlsx']],
    ['/api/penetration/item.pdf', ['application/pdf', 'CLASSIFIRE-Firestopping-Item.pdf']],
    ['/api/penetration/item.xlsx', ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'CLASSIFIRE-Firestopping-Item.xlsx']],
    ['/api/pricing/export', ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'CLASSIFIRE-Pricing.xlsx']],
  ]);

  async function referenceExport(path, payload, button) {
    const [mediaType, filename] = referenceExports.get(path);
    const pdf = mediaType === 'application/pdf';
    // Reserve the viewer during the user's click, before preparation can yield.
    // The file lives in browser memory and is never registered as a project revision.
    const viewer = pdf ? window.open('about:blank', '_blank') : null;
    if (pdf && !viewer) throw new Error('Allow a new PDF tab, then try opening Item Details again.');
    if (viewer) viewer.opener = null;
    const endActivity = window.CeasefireActivity?.begin();
    const endSound = window.CeasefireDownloadSound?.begin();
    const view = progressView(button);
    let url = null;
    try {
      view.update(0, 'preparing');
      const { download, ...snapshot } = payload;
      // Reference PDFs stay temporary. Excel needs an actual saved-file
      // receipt so its notification can open the workbook in the desktop app.
      const target = pdf ? null : window.CeasefireProject?.downloadTarget?.();
      const request = pdf ? snapshot : {...snapshot, download:{project_token:target?.project_token ?? null}};
      const headers = { 'Content-Type': 'application/json' };
      if (pdf && window.CeasefireTheme?.preferredDocumentTheme?.()) Object.assign(headers, window.CeasefireTheme.downloadHeaders());
      let response = await fetch(path, { method: 'POST', headers, body: JSON.stringify(request) });
      if (!response.ok && path === '/api/pricing/export') {
        const failure = await response.clone().json().catch(() => null);
        if (failure?.error === 'The download could not be saved. Check the destination folder permissions and available disk space, then try again.') {
          response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snapshot) });
          if (response.ok) {
            if (String(response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase() !== mediaType)
              throw new Error('The server returned an unexpected file type.');
            const workbook = await response.blob();
            if (!workbook.size) throw new Error('The prepared file is empty.');
            const workbookUrl = URL.createObjectURL(workbook);
            const link = document.createElement('a');
            link.href = workbookUrl; link.download = filename;
            document.body.append(link); link.click(); link.remove();
            setTimeout(() => URL.revokeObjectURL(workbookUrl), 60000);
            return { filename, destination: 'browser' };
          }
        }
      }
      if (!response.ok) {
        const error = await response.json().catch(() => null);
        throw new Error(error?.error || window.CeasefireI18n?.translate('The file could not be prepared ({0}).', [response.status]) || `The file could not be prepared (${response.status}).`);
      }
      if (!pdf) {
        const saved = await response.json();
        if (saved?.saved !== true || !['project','downloads'].includes(saved.destination) || typeof saved.path !== 'string' || typeof saved.filename !== 'string')
          throw new Error('The server did not confirm that the file was saved.');
        window.CeasefireNotifications?.rememberDownload?.(saved);
        view.update(100, 'saved');
        return saved;
      }
      if (String(response.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase() !== mediaType)
        throw new Error('The server returned an unexpected file type.');
      const blob = await response.blob();
      if (!blob.size) throw new Error('The prepared file is empty.');
      url = URL.createObjectURL(blob);
      if (viewer.closed) throw new Error('The PDF tab was closed before the file was ready. Open Item Details again.');
      viewer.location.replace(url);
      const retainedUrl = url;
      const release = setInterval(() => {
        if (viewer.closed) { clearInterval(release); URL.revokeObjectURL(retainedUrl); }
      }, 1000);
      url = null;
      return { preview: true, filename, destination: 'temporary' };
    } catch (error) {
      if (url) URL.revokeObjectURL(url);
      viewer?.close();
      throw error;
    } finally { view.remove(); endSound?.(); endActivity?.(); }
  }

  async function save(path, payload = {}, { button = document.activeElement } = {}) {
    if (referenceExports.has(path)) return referenceExport(path, payload, button);
    const statement = path === '/api/documentation/statements.pdf';
    const endActivity = window.CeasefireActivity?.begin();
    let endSound, view, poll = null, finished = false, token = null, documentationHeaders = null, savedResult = null, download = null, tracked = false;
    try {
    download = window.CeasefireProject?.downloadTarget?.();
    if (!statement && (typeof download?.project_token !== 'string' || !download.project_token))
      throw new Error('Save the current project before downloading. Files save beside its project file.');
    if (!statement && window.CeasefireProject?.hasPendingOperation?.())
      throw new Error('Finish the current project save before downloading.');
    active++; tracked = true;
    view = progressView(button);
    endSound = window.CeasefireDownloadSound?.begin();
    view.update(0, 'waiting');
    // Capture the destination with the clicked draft. Later Save As, New or
    // Open actions must not redirect a file that is already being prepared.
    const body = JSON.stringify({ ...payload, download: { project_token: download?.project_token ?? null } });
    documentationHeaders = statement ? window.CeasefireTheme?.downloadHeaders() || {} :
      await window.CeasefireDocumentation?.downloadHeaders?.(path, payload) || {};
    const begin = await fetch('/api/download-progress', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const receipt = await begin.json();
    if (!begin.ok || typeof receipt?.token !== 'string') throw new Error(receipt?.error || 'Document progress could not be started.');
    token = receipt.token;
    const readProgress = async () => {
      try {
        const response = await fetch(`/api/download-progress/${encodeURIComponent(token)}`);
        const progress = await response.json();
        // A save receipt in the original response is the completion authority.
        if (!finished && response.ok && Number.isFinite(progress?.percent) && progress.percent >= 0 && progress.percent <= 100 && progress.state !== 'failed') {
          view.update(Math.min(99, progress.percent), progress.state === 'saved' ? 'confirming' : progress.state);
        }
      } catch { /* The original operation retains its success/error authority. */ }
      if (!finished) poll = setTimeout(readProgress, 400);
    };
    void readProgress();
    const response = await fetch(path, {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json", 'X-Estimator-Download-Progress': token, ...documentationHeaders }, body,
    });
    const json = String(response.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase() === "application/json";
    const result = json ? await response.json().catch(() => null) : null;
    if (!response.ok) throw new Error(result?.error || `The file could not be saved (${response.status}).`);
    if (!json) throw new Error("The server did not return a file-save confirmation.");
    if (result?.saved !== true || typeof result.path !== "string" || !result.path.trim() ||
        typeof result.filename !== "string" || !result.filename.trim() ||
        result.destination !== (statement && !download?.project_token ? "downloads" : "project")) {
      throw new Error("The server did not confirm that the file was saved.");
    }
    finished = true; clearTimeout(poll);
    savedResult = result;
    window.CeasefireNotifications?.rememberDownload?.(result);
    view.update(100, 'saved');
    // Show the confirmed completion briefly, then retire even in a hidden tab.
    setTimeout(() => view.remove(), 500);
    return result;
    } finally {
      clearTimeout(poll); endSound?.(); endActivity?.();
      if (!finished) view?.remove();
      finished = true;
      try {
        if (documentationHeaders) await window.CeasefireDocumentation?.downloadCompleted?.(documentationHeaders, savedResult);
      } finally {
        if (tracked) active--;
        if (savedResult && !statement) queueProjectSave(download, savedResult);
      }
    }
  }

  window.CeasefireDownloads = { save, projectSaved,
    // The download already reports failures. A subsequent edit can still save the complete project.
    finishCurrentProjectSave: () => activeProjectSave?.catch(() => {}),
    hasInFlight: () => active > 0,
    hasPendingOperation: () => active > 0 || projectSavePending(),
    hasUnsavedProjectSave: () => projectSaves.some(entry => currentTarget(entry.target)) ||
      !!savingTarget && currentTarget(savingTarget) || !!failedTarget && currentTarget(failedTarget) };
})();
