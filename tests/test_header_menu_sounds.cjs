"use strict";
const { verifiedNativeMediaCancellation } = require("./helpers/media_preload_guard.cjs");
const assert = require("node:assert/strict"), { test } = require("node:test");
const fs = require("node:fs"), path = require("node:path"), { createHash } = require("node:crypto");
const { create, sources, createFeedback, feedbackSources, createDownloadSound } = require("../static/header-menu-sounds.js");
const {create: createAudioSettings} = require('../static/audio-settings.js');

test("native media cancellation at any stage requires exact delivery and fresh trusted decoding proof", () => {
  const origin = "http://127.0.0.1:54321", source = feedbackSources.select, url = origin + source, sha256 = "a".repeat(64);
  const request = { stage: "responsive layout", observedAt: "2026-11-06T14:37:15.006Z", method: "GET", resourceType: "media", url, failure: { errorText: "net::ERR_ABORTED" } };
  const proof = { origin, paths: [source], hashes: { [`static${source}`]: sha256 }, capturedAt: "2026-11-06T14:37:16.000Z",
    assets: [{ url, status: 200, contentType: "audio/mpeg", sha256, bytes: 123 }],
    media: [{ url, error: null, readyState: 4, duration: 6, events: [{ type: "loadeddata", trusted: true }, { type: "suspend", error: null }] }] };
  for (const stage of ["initial load", "responsive layout", "Textbox settings ceasefire"])
    assert.equal(verifiedNativeMediaCancellation({ ...request, stage }, proof), true);
  assert.equal(verifiedNativeMediaCancellation(request, { ...proof, capturedAt: request.observedAt }), true);
  assert.equal(verifiedNativeMediaCancellation(request), false, "Missing final proof cannot excuse a late request");
  for (const [clip, mime] of [[feedbackSources.explosion, "audio/wav"], [feedbackSources.checkpoint, "audio/ogg"]]) {
    const address = origin + clip;
    const typed = { ...proof, paths: [clip], hashes: { [`static${clip}`]: sha256 }, assets: [{ ...proof.assets[0], url: address, contentType: mime }], media: [{ ...proof.media[0], url: address }] };
    assert.equal(verifiedNativeMediaCancellation({ ...request, url: address }, typed), true);
    assert.equal(verifiedNativeMediaCancellation({ ...request, url: address }, { ...typed, assets: [{ ...typed.assets[0], contentType: "text/plain" }] }), false);
  }
  for (const changed of [{ observedAt: undefined }, { observedAt: "invalid" }, { method: "POST" }, { resourceType: "fetch" },
    { url: origin + feedbackSources.checkpoint }, { url: "http://127.0.0.1:54322" + source }, { url: url + "?other=1" },
    { failure: { errorText: "net::ERR_FAILED" } }, { failure: null }]) {
    assert.equal(verifiedNativeMediaCancellation({ ...request, ...changed }, proof), false, JSON.stringify(changed));
  }
  for (const changed of [{ assets: [] }, { media: [] }, { media: undefined }, { hashes: {} },
    { capturedAt: undefined }, { capturedAt: "invalid" }, { capturedAt: "2026-11-06T14:37:15.005Z" },
    ...[{ status: 404 }, { status: 500 }, { contentType: "text/html" }, { sha256: "b".repeat(64) }, { bytes: 0 }].map(change => ({ assets: [{ ...proof.assets[0], ...change }] })),
    ...[{ readyState: 0 }, { duration: NaN }, { duration: 0 }, { error: 3 }, { events: [] },
      { events: [{ type: "loadeddata", trusted: false }] },
      { events: [{ type: "loadeddata", trusted: true }, { type: "error", error: 3 }] }].map(change => ({ media: [{ ...proof.media[0], ...change }] }))]) {
    assert.equal(verifiedNativeMediaCancellation(request, { ...proof, ...changed }), false, JSON.stringify(changed));
  }
});

function target() {
  const events = new Map();
  return {
    disabled: false,
    addEventListener(name, listener) { if (!events.has(name)) events.set(name, new Set()); events.get(name).add(listener); },
    removeEventListener(name, listener) { events.get(name)?.delete(listener); },
    emit(name, data = {}) { for (const listener of events.get(name) || []) listener(data); },
  };
}
function enabledAudioHost() {
  const host = target();
  host.CeasefireAudioSettings = createAudioSettings(host);
  host.CeasefireAudioSettings.setEnabled(true);
  return host;
}
function harness() {
  const buttons = [target(), target(), target()], outside = target(), host = enabledAudioHost(), players = [], operations = [];
  host.Audio = class {
    constructor() { this.readyState = 4; this.currentTime = 0; this.paused = true; players.push(this); }
    load() { operations.push(["load", this.src]); }
    pause() { this.paused = true; operations.push(["pause", this.src]); }
    play() {
      operations.push(["play", this.src, this.currentTime]); this.paused = false;
      if (this.failure === "throw") throw new Error("Decoder unavailable");
      if (this.failure === "reject") return Promise.reject(new Error("NotAllowedError"));
      if (this.failure === "pending") return new Promise((resolve, reject) => { this.reject = reject; });
      return Promise.resolve();
    }
  };
  const controller = create({ querySelectorAll(selector) { assert.equal(selector, "button"); return buttons; } }, host);
  return { buttons, outside, host, players, operations, controller, plays: () => operations.filter(([name]) => name === "play") };
}

test("preloads only the two supplied same-origin sounds, with no startup playback", () => {
  const h = harness();
  assert.deepEqual(h.players.map(player => [player.src, player.preload]), Object.values(sources).map(source => [source, "auto"]));
  assert.deepEqual(h.operations, Object.values(sources).map(source => ["load", source]));
  assert.equal(h.plays().length, 0);
});
test("header hover is immediate, but clicking a destination does not confirm it", () => {
  const h=harness();
  h.buttons[0].emit("pointerenter",{pointerType:"mouse"});
  h.buttons[0].emit("click");
  assert.deepEqual(h.plays(),[["play",sources.move,0]]);
  h.controller.play("confirm");
  assert.deepEqual(h.plays(),[["play",sources.move,0],["play",sources.confirm,0]]);
});
test("touch hover, disabled controls and controls outside navigation stay silent", () => {
  const h=harness();
  h.outside.emit("pointerenter",{pointerType:"mouse"});h.outside.emit("click");
  h.buttons[0].emit("pointerenter",{pointerType:"touch"});
  h.buttons[1].disabled=true;h.buttons[1].emit("pointerenter",{pointerType:"pen"});
  assert.equal(h.plays().length,0);
});
test("rapid interactions restart bounded players rather than accumulate a playback queue", () => {
  const h = harness();
  for (let index = 0; index < 50; index++) {
    h.players[0].currentTime = 0.8;
    h.buttons[index % 3].emit("pointerenter", { pointerType: "mouse" });
  }
  assert.equal(h.players.length, 2); assert.equal(h.plays().length, 50);
  assert.ok(h.plays().every(([, source, time]) => source === sources.move && time === 0));
});
test("native seeking readiness changes do not suppress a loaded clip's immediate restart", () => {
  const h = harness(), audio = h.players[0]; let time = 0.2;
  Object.defineProperty(audio, "currentTime", { get() { return time; }, set(value) { time = value; audio.readyState = 1; } });
  h.buttons[0].emit("pointerenter", { pointerType: "mouse" });
  assert.equal(audio.readyState, 1, "Rewinding models the native temporary metadata-only state");
  assert.deepEqual(h.plays(), [["play", sources.move, 0]], "Readiness is established before seeking and play remains in the current event");
  assert.equal(h.players[1].readyState, 4, "An unused clip already at zero is not needlessly sought");
});
test("hover plays independently while the confirmation continues; a new confirmation can restart it", () => {
  const h = harness(), confirm = h.players[1]; let time = 0;
  Object.defineProperty(confirm, "currentTime", { get() { return time; }, set(value) { time = value; confirm.readyState = 1; } });
  h.controller.play("confirm"); time = 0.5;
  h.buttons[1].emit("pointerenter", { pointerType: "mouse" });
  assert.equal(confirm.paused, false);
  assert.equal(confirm.currentTime, 0.5);
  assert.equal(confirm.readyState, 4);
  assert.equal(h.players[0].paused, false, "The hover clip plays alongside the confirmation");
  h.controller.play("confirm");
  assert.deepEqual(h.plays().map(([, source]) => source), [sources.confirm, sources.move, sources.confirm]);
  assert.equal(h.plays().at(-1)[2], 0, "The next confirmation restarts synchronously in its own click");
});

test("unloaded and broken audio are discarded instead of queued for readiness or a later gesture", async () => {
  const h = harness(); h.players[0].readyState = 0;
  h.buttons[0].emit("pointerenter", { pointerType: "mouse" });
  h.players[0].readyState = 4; h.players[0].emit?.("canplay");
  await Promise.resolve(); assert.equal(h.plays().length, 0);
  h.controller.play("confirm"); assert.deepEqual(h.plays(), [["play", sources.confirm, 0]]);
  h.players[0].error = {}; h.buttons[0].emit("pointerenter", { pointerType: "mouse" });
  assert.equal(h.plays().length, 1);
});
test("blocked playback is handled, never replayed on a later click or focus", async () => {
  const h = harness(); h.players[0].failure = "reject";
  h.buttons[0].emit("pointerenter", { pointerType: "mouse" }); await Promise.resolve();
  assert.equal(h.players[0].paused, true);
  h.buttons[0].emit("focusin"); h.controller.play("confirm"); await Promise.resolve();
  assert.deepEqual(h.plays().map(([, source]) => source), [sources.move, sources.confirm]);
});
test("a stale rejected attempt cannot interrupt a newer sound; synchronous decoder errors stay local", async () => {
  const h = harness(); h.players[0].failure = "pending";
  h.buttons[0].emit("pointerenter", { pointerType: "mouse" });
  h.controller.play("confirm"); h.players[0].reject(new Error("Old blocked attempt")); await Promise.resolve();
  assert.equal(h.players[1].paused, false);
  h.players[1].failure = "throw"; assert.doesNotThrow(() => h.controller.play("confirm"));
  assert.equal(h.players[1].paused, true);
});
test("pagehide stops playback and explicit close removes the listeners", () => {
  const h = harness(); h.controller.play("confirm"); h.host.emit("pagehide");
  assert.ok(h.players.every(player => player.paused));
  h.controller.play("confirm"); assert.equal(h.plays().length, 2, "A restored page keeps fresh interactions available");
  h.controller.close(); h.controller.play("confirm"); h.buttons[0].emit("pointerenter", { pointerType: "mouse" });
  assert.equal(h.plays().length, 2); assert.ok(h.players.every(player => player.paused));
  assert.doesNotThrow(() => create(null, null).close());
  assert.doesNotThrow(() => create({ querySelectorAll() { throw Error("Unavailable audio needs no binding"); } }, {}).close());
});
test("the exact supplied MP3 bytes are retained and the module is loaded before app navigation", () => {
  const supplied = {
    "mgs1-menu-move.mp3": [8313, "ac2d686c78fa5dabc2415a0f3b39f4ced124f5fc1613ba3918e06daa7b47f8d0"],
    "mgs-confirm2.mp3": [32391, "e9e7e156e24a4fde706f922ee135e88df51dc5ba94eed6344e66bbd6298e3e86"],
  };
  for (const [name, [size, digest]] of Object.entries(supplied)) {
    const bytes = fs.readFileSync(path.join(__dirname, "../static/sounds", name));
    assert.equal(bytes.length, size); assert.equal(createHash("sha256").update(bytes).digest("hex"), digest);
  }
  const html = fs.readFileSync(path.join(__dirname, "../static/index.html"), "utf8");
  assert.equal((html.match(/<script src="\/header-menu-sounds\.js" defer><\/script>/g) || []).length, 1);
  assert.ok(html.indexOf('src="/header-menu-sounds.js"') < html.indexOf('src="/app.js"'));
});

function audioHarness() {
  const host = enabledAudioHost(), document = target(), motion = target(), players = [], calls = [];
  document.hidden = false; document.takeoffsActive = true;
  document.body = { classList: { contains(name) { assert.equal(name, "takeoffs-active"); return document.takeoffsActive; } } };
  motion.matches = false;
  host.Audio = class {
    constructor() { Object.assign(this, target()); this.readyState = 4; this.currentTime = 0; this.paused = true; players.push(this); }
    load() { calls.push(["load", this.src]); }
    pause() { this.paused = true; }
    play() {
      calls.push(["play", this.src, this.currentTime]); this.paused = false;
      if (this.failure === "throw") throw Error("Decoder failure");
      if (this.failure === "reject") return Promise.reject(Error("NotAllowedError"));
      if (this.failure === "pending") return new Promise((resolve, reject) => { this.reject = reject; });
      return Promise.resolve();
    }
  };
  const menu = { calls: [], stops: 0, play(kind) { this.calls.push(kind); }, stop() { this.stops++; } };
  return { host, document, motion, players, calls, menu, plays: () => calls.filter(row => row[0] === "play") };
}
function element(parent, { control = false, zone = "", brand = false } = {}) {
  return {
    parentElement: parent, control, zone, brand, disabled: false, fieldsetDisabled: false, inert: false, attributes: {},
    matches(selector) { assert.equal(selector, ":disabled"); return this.fieldsetDisabled; },
    getAttribute(name) { return this.attributes[name] ?? null; },
    contains(other) { for (let node = other; node; node = node.parentElement) if (node === this) return true; return false; },
    closest(selector) {
      for (let node = this; node; node = node.parentElement) {
        if ((selector.startsWith("button,") && node.control)
          || (selector === ".app-header .brand" && node.brand)
          || (selector === ".app-header" && node.zone === "header")
          || (selector === "#view-home" && node.zone === "home")
          || (selector === "#view-takeoffs" && node.zone === "takeoff")
          || (selector === "#takeoff-pages" && node.zone === "takeoff-pages")
          || (selector.includes("#project-pages") && (selector.split(", ").includes("#" + node.zone) || selector.split(", ").includes("." + node.zone)))
          || (selector === "#takeoff-viewport" && node.zone === "drawing")
          || (selector === ".takeoff-control-menu" && node.zone === "drawing-menu")
          || (selector === ".takeoff-preview-transfer" && node.zone === "transfer")
          || (selector === 'dialog, [role="dialog"]' && node.zone === "dialog")
          || (selector === "[inert]" && node.inert)) return node;
      }
      return null;
    },
  };
}

test("Takeoff zoom uses the standard tool sound while transfers and library schedule buttons stay silent", () => {
  const h = audioHarness(), settings = h.host.CeasefireAudioSettings;
  createFeedback(h.document, h.host, h.menu);
  const takeoff = element(null, {zone: "takeoff"});
  const zoom = element(takeoff, {control: true, zone: "zoom"});
  const transfer = element(takeoff, {control: true, zone: "transfer"});
  h.document.emit("click", {target: element(zoom)});
  h.document.emit("click", {target: element(transfer)});
  h.document.takeoffsActive = false;
  const libraryAdd = element(null, {control: true, zone: "transfer"});
  h.document.emit("click", {target: element(libraryAdd)});
  assert.deepEqual(h.plays().map(call => call[1]), [feedbackSources.select]);
  assert.ok(h.players.every(audio => audio.src !== "/sounds/zoom.mp3"));
  assert.ok(h.players.every(audio => audio.src !== "/sounds/electric.mp3"));
  settings.setEnabled(false);
  assert.ok(h.players.every(audio => audio.paused));
  h.document.emit("click", {target: zoom});
  settings.setEnabled(true);
  h.document.hidden = true;
  h.document.emit("click", {target: zoom});
  assert.equal(h.plays().length, 1);
});

test("Quote acceptance preloads once and shares the audio preference and page lifecycle", () => {
  const h = audioHarness(), settings = h.host.CeasefireAudioSettings;
  const sounds = createFeedback(h.document, h.host, h.menu);
  sounds.prepareQuote(); sounds.prepareQuote();
  const [clip] = h.players.filter(player => player.src === '/sounds/money.mp3');
  assert.equal(h.calls.filter(([action,src]) => action === 'load' && src === clip.src).length, 1);
  assert.equal(h.plays().length, 0);
  sounds.quoteAccepted(); assert.equal(clip.paused, false);
  settings.setEnabled(false); assert.equal(clip.paused, true);
  sounds.quoteAccepted(); settings.setEnabled(true); assert.equal(h.plays().length, 1);
  sounds.quoteAccepted(); assert.equal(h.plays().length, 2);
  h.document.hidden = true; h.document.emit('visibilitychange'); assert.equal(clip.paused, true);
  sounds.quoteAccepted(); assert.equal(h.plays().length, 2);
  sounds.close(); settings.close();
});

test("Takeoff hovers stay silent; pointer and keyboard activation play once on rebuilt controls", () => {
  const h = audioHarness(), controller = createFeedback(h.document, h.host, h.menu);
  const pane = element(null, { zone: "takeoff" });
  const first = element(pane, { control: true }), next = element(pane, { control: true });
  for (const pointerType of ["mouse", "pen", "touch"]) {
    h.document.emit("pointerover", {target: first, pointerType});
    h.document.emit("pointerover", {target: element(next), relatedTarget: first, pointerType});
  }
  assert.deepEqual(h.plays(), []);
  h.document.emit("click", {target: element(first), detail: 1});
  const select = h.players.find(player => player.src === feedbackSources.select);
  select.currentTime = .1;
  h.document.emit("pointerover", {target: next, pointerType: "mouse"});
  assert.equal(select.paused, false); assert.equal(select.currentTime, .1);
  h.document.emit("click", {target: next, detail: 0});
  assert.deepEqual(h.plays().map(row => row[1]), [feedbackSources.select, feedbackSources.select]);
  controller.close(); h.document.emit("click", {target: first});
  assert.equal(h.plays().length, 2); assert.ok(h.players.every(player => player.paused));
});

test("Takeoff workspace tabs use glitch only after selection succeeds", () => {
  const h = audioHarness(); const feedback=createFeedback(h.document, h.host, h.menu);
  const tabs = element(element(null, {zone: "takeoff"}), {zone: "takeoff-pages"});
  const button = element(tabs, {control: true});
  for (const detail of [0, 1]) h.document.emit("click", {target: element(button), detail});
  assert.deepEqual(h.plays(),[]);feedback.navigationOpened("takeoffTab");
  assert.deepEqual(h.plays().map(row => row[1]), ["/sounds/glitch.mp3"]);
});

test("main pages including Home are silent; header logo and Takeoff actions retain feedback", () => {
  const h = audioHarness(); h.document.takeoffsActive = false; createFeedback(h.document, h.host, h.menu);
  for (const zone of ["home", "", "dialog"]) {
    const button = element(element(null, { zone }), { control: true });
    h.document.emit("pointerover", { target: button, pointerType: "mouse" }); h.document.emit("click", { target: button });
  }
  assert.equal(h.plays().length, 0); assert.deepEqual(h.menu.calls, []);
  const header = element(null, { zone: "header" }), headerButton = element(header, { control: true });
  h.document.emit("click", { target: headerButton }); assert.equal(h.plays().length, 0, "Direct header listeners own feedback");
  h.document.emit("click", { target: element(element(header, { brand: true })) });
  assert.equal(h.plays().at(-1)[1], feedbackSources.explosion);
  const takeoff = element(element(null, { zone: "takeoff" }), { control: true });
  h.document.emit("click", { target: takeoff }); assert.equal(h.plays().at(-1)[1], feedbackSources.select);
  h.document.takeoffsActive = true;
  h.document.emit("click", { target: element(element(null, { zone: "dialog" }), { control: true }) });
  assert.equal(h.plays().at(-1)[1], feedbackSources.select);
});
test("Workspace tabs wait for the navigation owner to confirm the destination", () => {
  const h = audioHarness(); h.document.takeoffsActive = false; const feedback=createFeedback(h.document,h.host,h.menu);
  for (const zone of ["project-pages","contacts-tabs","document-pages","calculator-kind-pages","library-pages","scheduler-tabs"]) {
    const button = element(element(null,{zone}),{control:true});
    for (const detail of [0,1]) h.document.emit("click",{target:element(button),detail});
    button.attributes["aria-pressed"] = "true"; h.document.emit("click",{target:element(button),detail:1});
  }
  assert.deepEqual(h.plays(),[]);feedback.navigationOpened("page");
  assert.deepEqual(h.plays().map(row => row[1]), ["/sounds/page.mp3"]);
  feedback.navigationOpened("calculatorTab");
  assert.deepEqual(h.plays().map(row => row[1]), ["/sounds/page.mp3", "/sounds/shutter.mp3"]);
  feedback.navigationOpened("cardTab"); feedback.navigationOpened("cardTab");
  assert.deepEqual(h.plays().slice(-2).map(row => row[1]), ["/sounds/card.mp3", "/sounds/card.mp3"]);
});

test("A component-owned tab can restart the decoded Card clip on a rapid second click", () => {
  const h=audioHarness(), feedback=createFeedback(h.document,h.host,h.menu);
  h.document.takeoffsActive=false;
  const tab=element(null,{control:true}), closest=tab.closest.bind(tab);
  tab.closest=selector=>selector.includes('.dash-tabs [data-tab-id]') ? tab : closest(selector);
  const card=h.players.find(audio=>audio.src===feedbackSources.cardTab);
  let time=0;
  Object.defineProperty(card,"currentTime",{get:()=>time,set:value=>{time=value;card.readyState=1;}});
  feedback.navigationOpened("cardTab");
  time=.05;
  h.document.emit("click",{target:tab,detail:1});
  feedback.navigationOpened("cardTab");
  assert.deepEqual(h.plays().map(row=>row[1]),["/sounds/card.mp3","/sounds/card.mp3"]);
  feedback.close();
});

test("The technician shell preloads only the card clip and respects the audio preference", () => {
  const portal=fs.readFileSync(path.join(__dirname,"../static/scheduler-only.html"),"utf8");
  assert.match(portal,/src="\/audio-settings\.js"[\s\S]*src="\/header-menu-sounds\.js"[\s\S]*src="\/scheduler-only\.js"/);
  const h=audioHarness(), preference=h.host.CeasefireAudioSettings;
  h.document.body.id="staff-scheduler-page";
  const feedback=createFeedback(h.document,h.host,h.menu);
  assert.deepEqual(h.players.map(audio=>audio.src),["/sounds/card.mp3"]);
  feedback.navigationOpened("cardTab");
  assert.equal(h.plays().length,1);
  preference.setEnabled(false);
  assert.ok(h.players[0].paused);
  feedback.navigationOpened("cardTab");
  assert.equal(h.plays().length,1);
  feedback.close(); preference.close();
});

test("PDF drawing hits and handles are silent while pane and explicit context-menu buttons keep Takeoff feedback", () => {
  const h = audioHarness(); createFeedback(h.document, h.host, h.menu);
  const takeoff = element(null, { zone: "takeoff" }), drawing = element(takeoff, { zone: "drawing" });
  const pane = element(takeoff, { control: true });
  h.document.emit("click", { target: pane });
  assert.equal(h.plays().at(-1)[1], feedbackSources.select);
  // SVG hits and nested handles expose role=button for editing accessibility.
  // The event target, rather than a particular shape/handle class, owns silence.
  for (const hit of [drawing, element(drawing, { control: true }), element(element(drawing, { control: true }))]) {
    const before = h.plays().length;
    h.document.emit("pointerover", { target: hit, pointerType: "mouse" });
    assert.ok(!h.players.find(player => player.src === feedbackSources.select).paused, "Entering the drawing preserves the playing clip");
    h.document.emit("click", { target: hit, detail: 0 });
    assert.equal(h.plays().length, before, "Mouse and keyboard drawing edits never request a clip");
  }
  const command = element(element(drawing, { zone: "drawing-menu" }), { control: true });
  h.document.emit("pointerover", { target: command, pointerType: "pen" });
  assert.equal(h.plays().length, 1, "Hovering the drawing command is silent");
  h.document.emit("click", { target: element(command) });
  assert.equal(h.plays().at(-1)[1], feedbackSources.select, "An explicit drawing context command remains a button action");
  h.document.emit("pointerover", { target: drawing, pointerType: "touch" });
  assert.ok(!h.players.find(player => player.src === feedbackSources.select).paused, "Touch movement preserves the playing clip too");
  h.document.emit("pointerover", { target: pane, pointerType: "mouse" });
  h.document.emit("click", { target: pane });
  assert.deepEqual(h.plays().slice(-2).map(row => row[1]), [feedbackSources.select, feedbackSources.select], "Only clicking a command or tool pane button plays audio");
});

test("disabled, inert and touch-hover controls stay silent; hidden pages stop their feedback", () => {
  const h = audioHarness(); createFeedback(h.document, h.host, h.menu);
  const button = element(null, { control: true });
  h.document.emit("pointerover", { target: button, pointerType: "touch" });
  for (const kind of ["disabled", "fieldsetDisabled", "aria", "inert"]) {
    button.disabled = kind === "disabled"; button.fieldsetDisabled = kind === "fieldsetDisabled";
    button.attributes["aria-disabled"] = kind === "aria" ? "true" : "false"; button.inert = kind === "inert";
    h.document.emit("pointerover", { target: button, pointerType: "pen" }); h.document.emit("click", { target: button });
  }
  assert.equal(h.plays().length, 0);
  button.inert = false; h.document.emit("click", { target: button }); assert.equal(h.plays().length, 1);
  h.document.hidden = true; h.document.emit("visibilitychange"); assert.ok(h.players.every(player => player.paused));
  h.document.emit("click", { target: button }); assert.equal(h.plays().length, 1);
  h.document.hidden = false; h.document.emit("click", { target: button }); h.host.emit("pagehide");
  assert.equal(h.plays().length, 2); assert.ok(h.players.every(player => player.paused));
});

test("ordinary feedback never queues unloaded audio or replays rejected interactions", async () => {
  const h = audioHarness(); createFeedback(h.document, h.host, h.menu);
  const button = element(null, { control: true });
  const select = h.players.find(player => player.src === feedbackSources.select);
  select.readyState = 0; h.document.emit("click", {target: button});
  select.readyState = 4; select.emit("canplay"); assert.equal(h.plays().length, 0);
  select.failure = "reject"; h.document.emit("click", {target: button});
  await Promise.resolve(); assert.equal(select.paused, true);
  select.emit("canplay"); assert.equal(h.plays().length, 1);
  select.failure = "pending"; h.document.emit("click", {target: button});
  const checkpoint = element(null, {control:true}); checkpoint.id = "save-current-project";
  h.document.emit("click", {target: checkpoint}); select.reject(Error("Old attempt")); await Promise.resolve();
  assert.equal(h.players.find(player => player.src === feedbackSources.checkpoint).paused, false);
});

test("the global Save is silent on main pages and retains checkpoint feedback in Takeoffs", () => {
  const h = audioHarness(); h.document.takeoffsActive = false; createFeedback(h.document, h.host, h.menu);
  for (const zone of ["", "home"]) {
    const button = element(element(null, { zone }), { control: true }); button.id = "save-current-project";
    h.document.emit("click", { target: element(button), detail: 0 });
    assert.equal(h.plays().length, 0);
  }
  const button = element(null, { control: true }); button.id = "save-current-project";
  h.document.takeoffsActive = true; h.document.emit("click", { target: button });
  assert.equal(h.plays().at(-1)[1], feedbackSources.checkpoint);
  button.disabled = true; h.document.emit("click", { target: button }); assert.equal(h.plays().length, 1);
});

test("downloads stay silent through concurrent operations, completion and page lifecycle", () => {
  const h = audioHarness(), sound = createDownloadSound(h.host);
  const first = sound.begin(), second = sound.begin();
  assert.equal(typeof first, "function"); assert.equal(typeof second, "function");
  first(); first(); sound.close(); second(); h.host.emit("pagehide"); sound.begin()(); sound.close();
  assert.deepEqual(h.players, [], "Downloads never create or preload a media player");
  assert.deepEqual(h.plays(), [], "Pending, completed and cancelled exports never play audio");
});

test("download compatibility hooks never access audio or register deferred playback listeners", () => {
  const inaccessible = new Proxy({}, { get() { throw Error("Download hooks must not inspect media or lifecycle state"); } });
  const sound = createDownloadSound(inaccessible);
  assert.doesNotThrow(() => { const finish = sound.begin(); sound.close(); finish(); finish(); sound.begin()(); });
  assert.doesNotThrow(() => createDownloadSound(null).begin()());
});

test("muting immediately stops header, Takeoff and logo clips without replay after re-enable", () => {
  const h=audioHarness(),preference=h.host.CeasefireAudioSettings,button=target();
  const header=create({querySelectorAll:()=>[button]},h.host),feedback=createFeedback(h.document,h.host,header);
  feedback.navigationOpened("header");assert.ok(h.players.some(audio=>!audio.paused));
  const count=h.plays().length;preference.setEnabled(false);assert.ok(h.players.every(audio=>audio.paused));
  feedback.navigationOpened("calculatorTab");
  feedback.navigationOpened("cardTab");
  button.emit('pointerenter',{pointerType:'mouse'});button.emit('click');
  h.document.emit('click',{target:element(element(null,{zone:'header'}),{brand:true})});
  h.document.emit('click',{target:element(element(null,{zone:'takeoff'}),{control:true})});
  for(const audio of h.players)audio.emit('canplay');assert.equal(h.plays().length,count);
  preference.setEnabled(true);for(const audio of h.players)audio.emit('canplay');assert.equal(h.plays().length,count,'Unmuting cannot replay muted clicks');
  feedback.navigationOpened("header");assert.equal(h.plays().length,count+1);
  header.close();feedback.close();preference.close();
});

test("supplied feedback assets and the trimmed logo clip retain verified bytes", () => {
  const supplied = {
    // The existing served logo slot contains the exact supplied flame_whoosh.mp3.
    "new-explosion.mp3": [161332, "42de6e27397a942bda71b98b9b564c6a4543ebe88473fac35c10e1335099a1b4"],
    "flame-whoosh.wav": [736916, "988f40b00194f865d8ca84ef30d0d3b882c08a25a8597a9ebe2aa54524ab966b"],
    "type.mp3": [149760, "0a78627d0f914dd96d222afcc27e06c8d7777a2d219cef872e8f56a16dcb1c14"],
    "hover.mp3": [5015, "052d0d7f3fb41ddb67766dedd8f4c237b46c8b18745dfad0a73a14c8afb6fad5"],
    "select.mp3": [11520, "60e089eeac138ce5301fb59dc9d649c0404a556499c8f78c15c81a7cdfde1969"],
    "page.mp3": [23808, "170023a6ce7840b7b8ab96576201c6170be7bfabc870a8502f805f09f4ac1024"],
    "shutter.mp3": [21733, "09d62171adf3e5286acfdcd9e290ebd746af4f5ffa13817276c9b87001d5f0e6"],
    "select-2.mp3": [192768, "37e5c8645aa76e11dc8039545940436ea9201e533b1c946fbc9dfc3845efeb7b"],
    "mixkit-vintage-dot-printing-1371.wav": [249332, "5c39082dfe0aa5c24cae5faa0ba616bfb1354d8b7686b0b0784fa32689a9decf"],
    "checkpoint.ogg": [39539, "60acfb941abf427378e87e7ae6660ae29491f8d5efaae2681d7eb9a52af3c935"],
    "loading.mp3": [649508, "2c245208c0a4e9668b36e17d16227be81f6409398de1ece8b37be648e0ac60a8"],
    "zoom.mp3": [23040, "0aeca2cc58610c358039eda7edd40b769466825ed67938be378e1912e3549235"],
    "electric.mp3": [45975, "7743b6a05297ab38719078601ac2fedf7f15b5849822e9eb40185e8420ae8f24"],
  };
  for (const [name, [size, digest]] of Object.entries(supplied)) {
    const bytes = fs.readFileSync(path.join(__dirname, "../static/sounds", name));
    assert.equal(bytes.length, size); assert.equal(createHash("sha256").update(bytes).digest("hex"), digest);
  }
});

test("the preloaded logo PCM begins with audible signal instead of the supplied silent lead", () => {
  assert.equal(feedbackSources.explosion, "/sounds/flame-whoosh.wav");
  const wav = fs.readFileSync(path.join(__dirname, "../static/sounds/flame-whoosh.wav"));
  assert.equal(wav.toString("ascii", 0, 4), "RIFF"); assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.equal(wav.readUInt16LE(20), 1); assert.equal(wav.readUInt16LE(22), 2);
  assert.equal(wav.readUInt32LE(24), 44100); assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  let firstPeak = 0;
  for (let i = 44; i < 44 + 441 * 4; i += 2) firstPeak = Math.max(firstPeak, Math.abs(wav.readInt16LE(i)) / 32768);
  assert.ok(firstPeak >= .01, "The first 10 ms contains a signal peak above -40 dBFS");
  assert.equal((wav.length - 44) / 4, 184218, "Only the measured leading 38,118 frames were removed");
});
