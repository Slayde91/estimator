"use strict";

// Feedback never delays navigation or replays a blocked interaction later.
(function (root) {
  const sources = Object.freeze({
    move: "/sounds/mgs1-menu-move.mp3",
    confirm: "/sounds/mgs-confirm2.mp3",
  });
  const feedbackSources = Object.freeze({
    select: "/sounds/select.mp3",
    takeoffTab: "/sounds/glitch.mp3",
    calculatorTab: "/sounds/shutter.mp3",
    cardTab: "/sounds/card.mp3",
    page: "/sounds/page.mp3",
    selectOther: "/sounds/select-2.mp3",
    checkpoint: "/sounds/checkpoint.ogg",
    // The supplied whoosh has its silent lead trimmed and uses PCM to avoid
    // adding MP3 encoder padding before the first audible sample.
    explosion: "/sounds/flame-whoosh.wav",
  });

  function stopAudio(audio) {
    try { audio?.pause(); if (audio && audio.currentTime !== 0) audio.currentTime = 0; } catch { /* Media failure must not affect a control. */ }
  }
  function createPlayers(clips, host) {
    let closed = false, generation = 0;
    const players = Object.fromEntries(Object.entries(clips).map(([kind, source]) => {
      try {
        const audio = new host.Audio();
        audio.preload = "auto";
        audio.src = source;
        audio.load();
        return [kind, audio];
      } catch { return [kind, null]; }
    }));
    function stop() { ++generation; for (const audio of Object.values(players)) stopAudio(audio); }
    const unsubscribeAudio = host.CeasefireAudioSettings?.subscribe(enabled => { if (!enabled) stop(); });
    function play(kind) {
      if (closed || host.CeasefireAudioSettings?.isEnabled() === false) return;
      const audio = players[kind];
      // Seeking a decoded clip can temporarily lower readyState. Check before
      // rewinding, then start that loaded clip directly in this same event.
      const loaded = audio && !audio.error && audio.readyState >= 2;
      ++generation;
      // Keep other decoded clips in this group ready for their next interaction.
      for (const player of Object.values(players)) {
        if (player === audio) stopAudio(player);
        else { try { player?.pause(); } catch { /* Feedback must not affect the control. */ } }
      }
      const attempt = generation;
      // Skip unloaded audio instead of letting it begin after this interaction.
      if (!loaded) return;
      try {
        const pending = audio.play();
        pending?.catch?.(() => { if (generation === attempt) stopAudio(audio); });
      } catch { stopAudio(audio); }
    }
    function close() { closed = true; stop(); unsubscribeAudio?.(); }
    return Object.freeze({ play, stop, close });
  }
  const silent = Object.freeze({ play() {}, start() {}, navigationOpened() {}, stop() {}, close() {} });

  function alreadySelected(button) {
    return button?.getAttribute?.("aria-current") === "page" ||
      button?.getAttribute?.("aria-selected") === "true" ||
      button?.getAttribute?.("aria-pressed") === "true";
  }

  function create(navigation, host = root) {
    if (!navigation || typeof host?.Audio !== "function") return silent;
    // Pointer movement can overlap a confirmed navigation. Keep each clip's
    // playback and pending play() result independent of the other.
    const hover = createPlayers({ move: sources.move }, host);
    const confirmation = createPlayers({ confirm: sources.confirm }, host);
    function play(kind) {
      if (kind === "move") hover.play(kind);
      if (kind === "confirm") confirmation.play(kind);
    }
    function stop() { hover.stop(); confirmation.stop(); }
    const bindings = [...navigation.querySelectorAll("button")].map(button => {
      const enter = event => { if (event.pointerType !== "touch" && !button.disabled) hover.play("move"); };
      // Direct pointerenter listeners avoid sounds for nested icons or bubbling choices.
      button.addEventListener("pointerenter", enter);
      return { button, enter };
    });
    host.addEventListener?.("pagehide", stop);
    function close() {
      hover.close();
      confirmation.close();
      for (const { button, enter } of bindings) {
        button.removeEventListener("pointerenter", enter);
      }
      host.removeEventListener?.("pagehide", stop);
    }
    return Object.freeze({ close, play, stop });
  }

  function createFeedback(document, host = root, menu = silent) {
    if (!document?.addEventListener || typeof host?.Audio !== "function") return silent;
    const clips = document.body?.id === "staff-scheduler-page" ? {cardTab:feedbackSources.cardTab} : feedbackSources;
    const players = createPlayers(clips, host);
    let acceptedQuotePlayer, closed = false;
    function prepareQuote() {
      if (!closed) acceptedQuotePlayer ||= createPlayers({accepted:"/sounds/money.mp3"}, host);
    }
    function quoteAccepted() {
      if (!closed && !document.hidden) acceptedQuotePlayer?.play("accepted");
    }
    const selector = 'button, a.button, [role="button"], input[type="button"], input[type="submit"], input[type="reset"], input[type="image"], summary';
    const cardTabSelector = [
      '.dash-tabs [data-tab-id]', '.scheduler-report-modes [data-report]', '.forms-tabs .workspace-section-tab',
      '[data-calculator-page]', '[data-calculator-settings-section]',
      ':is(#main-section-tabs,#main-output-tabs,#penetration-input-groups,#penetration-schedule-view-tabs) [role="tab"]',
    ].join(', ');
    const element = target => target?.nodeType === 3 ? target.parentElement : target;
    function enabled(button) {
      return button && !button.disabled && !button.matches?.(":disabled") && button.getAttribute?.("aria-disabled") !== "true" && !button.closest?.("[inert]");
    }
    function drawingTarget(target) {
      // SVG markups and handles use role=button for editing. Only explicit
      // context-menu commands participate in button feedback inside the PDF.
      return target?.closest?.("#takeoff-viewport") && !target.closest(".takeoff-control-menu");
    }
    function routeClick(button) {
      if (closed || document.hidden || !enabled(button)) return;
      // Header navigation owns its own hover and click sounds.
      if (button.closest(".app-header")) { players.stop(); return; }
      const workspaceTabs = button.closest("#project-pages, .contacts-tabs, #document-pages, #calculator-kind-pages, #library-pages, .scheduler-tabs");
      const takeoffTabs = button.closest("#takeoff-pages");
      if (alreadySelected(button)) return;
      // The tab handler starts its own clip. Rewinding it here can drop native
      // readyState during the same click and silence a rapid tab change.
      if (workspaceTabs || takeoffTabs || button.closest(cardTabSelector)) return;
      // Takeoff dialogs and global actions are outside the workspace node.
      // Its active state supplies their context.
      const takeoff = button.closest("#view-takeoffs") || document.body?.classList?.contains("takeoffs-active");
      if (!takeoff) { players.stop(); return; }
      if (button.closest(".takeoff-preview-transfer")) return;
      menu.stop?.();
      players.play(button.id === "save-current-project" ? "checkpoint" : "select");
    }
    function click(event) {
      const target = element(event.target);
      if (drawingTarget(target)) return;
      if (!closed && !document.hidden && target?.closest?.(".app-header .brand")) {
        menu.stop?.(); players.play("explosion"); return;
      }
      routeClick(target?.closest?.(selector));
    }
    function stop() { players.stop(); acceptedQuotePlayer?.stop(); menu.stop?.(); }
    function visibility() { if (document.hidden) stop(); }
    // Delegation covers buttons created after load, including dialogs and
    // library results. Capture plays before their navigation/render handlers.
    document.addEventListener("click", click, { capture: true, passive: true });
    document.addEventListener("visibilitychange", visibility);
    host.addEventListener?.("pagehide", stop);
    function close() {
      closed = true; players.close(); acceptedQuotePlayer?.close(); menu.stop?.();
      document.removeEventListener("click", click, true);
      document.removeEventListener("visibilitychange", visibility);
      host.removeEventListener?.("pagehide", stop);
    }
    function navigationOpened(kind) {
      if (closed || document.hidden) return;
      if (kind === "header") {players.stop();menu.play("confirm");}
      else if (["page", "cardTab", "takeoffTab", "calculatorTab"].includes(kind)) {menu.stop?.();players.play(kind);}
    }
    return Object.freeze({ stop, close, prepareQuote, quoteAccepted, navigationOpened });
  }

  function createDownloadSound() {
    // Existing exporters retain their paired begin/end hooks, but downloading
    // never creates, preloads or plays audio. Visual progress owns its lifecycle.
    return Object.freeze({ begin: () => () => {}, close() {} });
  }

  if (typeof module === "object" && module.exports) module.exports = Object.freeze({ create, sources, createFeedback, feedbackSources, createDownloadSound });
  if (root) {
    root.CeasefireHeaderMenuSounds = create(root.document.querySelector(".app-header nav"), root);
    root.CeasefireButtonSounds = createFeedback(root.document, root, root.CeasefireHeaderMenuSounds);
    root.CeasefireDownloadSound = createDownloadSound(root);
  }
})(typeof window === "object" ? window : null);
