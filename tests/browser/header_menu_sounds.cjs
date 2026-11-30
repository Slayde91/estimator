"use strict";
const { chromium, expect } = require("@playwright/test");
const { spawn, execFileSync } = require("node:child_process"), fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict"), { createHash } = require("node:crypto");
const root = path.resolve(__dirname, "../.."), output = process.env.CEASEFIRE_BROWSER_OUTPUT || path.join(root, ".runtime/browser-qa", `header-menu-sounds-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const sourceFiles = ["static/header-menu-sounds.js", "static/downloads.js", "static/calculators.js", "static/penetration.js", "static/app.js", "estimator/server.py", "static/sounds/mgs1-menu-move.mp3", "static/sounds/mgs-confirm2.mp3", "static/sounds/flame-whoosh.wav", "static/sounds/select.mp3", "static/sounds/select-2.mp3", "static/sounds/type.mp3", "static/sounds/checkpoint.ogg", "static/sounds/classifire.mp3", "static/sounds/glitch.mp3", "static/sounds/page.mp3", "static/sounds/shutter.mp3", "static/sounds/card.mp3", "static/sounds/radiobleep.mp3", "static/notifications.js", "static/sounds/loading.mp3", "static/sounds/zoom.mp3", "static/sounds/electric.mp3", "static/takeoffs.js", "tests/browser/header_menu_sounds.cjs", "tests/browser/header_menu_sounds_fixture.py"];
const expectedSounds = [
  ["mgs1-menu-move.mp3", "ac2d686c78fa5dabc2415a0f3b39f4ced124f5fc1613ba3918e06daa7b47f8d0"],
  ["mgs-confirm2.mp3", "e9e7e156e24a4fde706f922ee135e88df51dc5ba94eed6344e66bbd6298e3e86"],
  ["flame-whoosh.wav", "988f40b00194f865d8ca84ef30d0d3b882c08a25a8597a9ebe2aa54524ab966b"],
  ["select.mp3", "60e089eeac138ce5301fb59dc9d649c0404a556499c8f78c15c81a7cdfde1969"],
  ["select-2.mp3", "37e5c8645aa76e11dc8039545940436ea9201e533b1c946fbc9dfc3845efeb7b"],
  ["checkpoint.ogg", "60acfb941abf427378e87e7ae6660ae29491f8d5efaae2681d7eb9a52af3c935"],
  ["classifire.mp3", "d22af363104610a379cb3aa3403b94006cadca24c2a5945e8917b023460bca4e"],
  ["glitch.mp3", "45e0abf3cabe3dca39741e3e68e0fe59169df57b9ff8a425848878a1477a7135"],
  ["page.mp3", "170023a6ce7840b7b8ab96576201c6170be7bfabc870a8502f805f09f4ac1024"],
  ["shutter.mp3", "09d62171adf3e5286acfdcd9e290ebd746af4f5ffa13817276c9b87001d5f0e6"],
  ["card.mp3", "8f7ee00b651b1e2aea89d191d8a01d03697b283bb667b440a939e877d6ebaef6"],
  ["radiobleep.mp3", "8e7b045e7146ea12e21a9d6f9dbdd48e84285598e5936180c64c851d1660d686"],
];
const digest = value => createHash("sha256").update(value).digest("hex");
const sourceHashes = () => Object.fromEntries(sourceFiles.map(file => [file, digest(fs.readFileSync(path.join(root, file)))]));
const evidence = { passed: false, source_sha256: sourceHashes(), normal_autoplay_policy: true, autoplay_override_flags: [], physical_audibility_claimed: false, checks: {}, errors: [], blocked_requests: [], loading_requests: [], assets: [] };
const server = spawn(process.env.CEASEFIRE_PYTHON || "python", [path.join(__dirname, "header_menu_sounds_fixture.py"), "--directory", output], { cwd: root, windowsHide: true });
let logs = "", browser, page, saveRequests = 0;
const certificateWorkspaceRequests = [], savedCertificateWorkspaces = [];
const templateActions = [], heldTemplates = [];
server.stderr.on("data", data => logs += data);
const started = new Promise((resolve, reject) => {
  let text = ""; const timer = setTimeout(() => reject(Error(logs || "Fixture startup timed out")), 120000);
  server.stdout.on("data", data => { text += data; if (text.includes("\n")) { clearTimeout(timer); resolve(JSON.parse(text.split("\n")[0])); } });
  server.once("error", error => { clearTimeout(timer); reject(error); });
  server.once("exit", code => { clearTimeout(timer); reject(Error(`Fixture exited ${code}: ${logs}`)); });
});
const snapshot = () => page.evaluate(() => ({ calculators: window.CeasefireCalculators.projectFingerprint(), penetration: window.CeasefirePenetrations.projectFingerprint(), pricing: window.CeasefireProject.configuration(), details: window.CeasefireProject.details() }));
const idle = () => page.waitForFunction(() => { const status = window.CeasefireDesktop?.status(); return status?.ready && !status.busy; });
async function played(source, prior) {
  await page.waitForFunction(({ source, prior }) => window.qaMenuAudio.playing.filter(row => row.source === source && row.trusted).length > prior, { source, prior });
}
async function checkCardTabPair(first, second, selectedAttribute = 'aria-pressed') {
  const card = '/sounds/card.mp3';
  const navigationCalls = () => page.evaluate(() => window.qaMenuAudio.calls
    .map(row => row.source).filter(src => /\/(card|page|select|shutter)\.mp3$/.test(src)));
  await expect(first).toHaveAttribute(selectedAttribute,'true');
  const before = await navigationCalls();
  await first.click();
  assert.deepEqual(await navigationCalls(), before, 'Clicking the selected tab stays silent');
  for (const [button, key] of [[second, null], [first, 'Space']]) {
    const prior = await page.evaluate(src => window.qaMenuAudio.playing.filter(row => row.source === src).length, card);
    if (key) await button.press(key); else await button.click();
    await expect(button).toHaveAttribute(selectedAttribute, 'true');
    await played(card, prior);
    const afterSwitch = await navigationCalls();
    await button.press('Enter');
    assert.deepEqual(await navigationCalls(), afterSwitch, 'Activating the same tab by keyboard stays silent');
  }
  assert.deepEqual((await navigationCalls()).slice(before.length), [card, card]);
  await page.evaluate(() => window.CeasefireAudioSettings.setEnabled(false));
  try {
    await second.click();
    await expect(second).toHaveAttribute(selectedAttribute, 'true');
    assert.equal((await navigationCalls()).length, before.length + 2);
  } finally {
    await page.evaluate(() => window.CeasefireAudioSettings.setEnabled(true));
  }
}
async function noDownloadAudio() {
  assert.deepEqual(await page.evaluate(() => ({
    players: window.qaMenuAudio.media.filter(audio => audio.src.endsWith("loading.mp3")).length,
    attempts: window.qaMenuAudio.calls.filter(row => row.source.endsWith("loading.mp3")).length,
  })), { players: 0, attempts: 0 });
  assert.deepEqual(evidence.loading_requests, [], "No loading clip is fetched, even during concurrent exports");
}
(async () => {
  const info = await started; assert.notEqual(info.port, 8765); evidence.port = info.port;
  const origin = `http://127.0.0.1:${info.port}`;
  const executablePath = process.env.CEASEFIRE_BROWSER_EXECUTABLE;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) }); // No autoplay-policy override.
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await context.newPage(); page.setDefaultTimeout(30000);
  page.on("pageerror", error => evidence.errors.push(error.message));
  await page.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin === origin && url.pathname === "/sounds/loading.mp3") evidence.loading_requests.push({ method: request.method(), path: url.pathname });
    if (url.origin === origin && request.method() === "POST" && /^\/api\/calculators\/[^/]+\/template$/.test(url.pathname)) {
      const action = templateActions.shift() || {};
      if (action.hold) await new Promise(resolve => heldTemplates.push({ release: resolve, path: url.pathname }));
      if (action.fail) { await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "Fixture document preparation cancelled." }) }); return; }
      await route.continue(); return;
    }
    const certificateWorkspaceCreation = url.origin === origin && url.pathname === "/api/certifications/workspaces" && request.method() === "POST";
    const takeoffSessionCreation = url.origin === origin && url.pathname === "/api/takeoffs/sessions" && request.method() === "POST";
    const dashboardNavigation = request.method() === "POST" && ["/api/dashboards/query", "/api/dashboards/resume"].includes(url.pathname);
    if (certificateWorkspaceCreation) certificateWorkspaceRequests.push(request.postDataJSON());
    if (url.origin === origin && url.pathname === "/api/project/save-as" && request.method() === "POST") {
      saveRequests++; savedCertificateWorkspaces.push(request.postDataJSON().certifications?.workspace_id);
    }
    if (url.origin === origin && !["GET", "HEAD"].includes(request.method()) && !certificateWorkspaceCreation && !takeoffSessionCreation && !dashboardNavigation && !/^\/api\/(?:calculate|download-progress|project\/save(?:-as)?|penetration\/(?:definition|calculate|references)|calculators\/[^/]+\/(?:worksheet|calculate))$/.test(url.pathname)) {
      evidence.blocked_requests.push({ method: request.method(), path: url.pathname }); await route.abort(); return;
    }
    await route.continue();
  });
  await page.addInitScript(() => {
    localStorage.setItem('ceasefire.audio.enabled','true');
    window.qaMenuAudio = { media: [], calls: [], playing: [], pointers: [], csp: [] };
    document.addEventListener("pointerenter", event => {
      if (event.target.matches?.(".app-header nav button")) {
        const confirm = window.qaMenuAudio.media.find(audio => audio.src.endsWith("/mgs-confirm2.mp3"));
        window.qaMenuAudio.pointers.push({ type: event.pointerType, label: event.target.textContent.trim(), confirmationPlaying: !!confirm && !confirm.paused && !confirm.ended });
      }
    }, true);
    document.addEventListener("securitypolicyviolation", event => window.qaMenuAudio.csp.push({ directive: event.effectiveDirective, blocked: event.blockedURI }));
    const nativeLoad = HTMLMediaElement.prototype.load, nativePlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.load = function (...args) {
      if (new URL(this.src, location.href).pathname.startsWith("/sounds/")) {
        window.qaMenuAudio.media.push(this);
        this.addEventListener("playing", event => window.qaMenuAudio.playing.push({ source: new URL(this.src).pathname, trusted: event.isTrusted }));
      }
      return Reflect.apply(nativeLoad, this, args);
    };
    HTMLMediaElement.prototype.play = function (...args) {
      const row = { source: new URL(this.src).pathname, readyState: this.readyState, activation: navigator.userActivation.hasBeenActive, event: window.event?.type || null, outcome: "pending" };
      window.qaMenuAudio.calls.push(row);
      try {
        const result = Reflect.apply(nativePlay, this, args);
        result.then(() => { row.outcome = "fulfilled"; }, error => { row.outcome = "rejected"; row.error = error.name; });
        return result;
      } catch (error) { row.outcome = "thrown"; row.error = error.name; throw error; }
    };
  });
  await page.goto(origin, { waitUntil: "load" });
  // Playwright's ordinary page.evaluate carries a DevTools user gesture. Keep
  // this first-hover observation unactivated by using read-only protocol probes.
  const protocol = await context.newCDPSession(page);
  async function unactivatedProbe(expression) {
    const reply = await protocol.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true, userGesture: false });
    if (reply.exceptionDetails) throw Error(JSON.stringify(reply.exceptionDetails));
    return reply.result.value;
  }
  await expect.poll(() => unactivatedProbe(`Boolean(window.CeasefireDesktop?.status().ready && !window.CeasefireDesktop.status().busy && window.ClassifireBoot?.state === 'ready' && window.qaMenuAudio.media.length === ${expectedSounds.length} && window.qaMenuAudio.media.every(media => media.readyState >= 2 && Number.isFinite(media.duration) && media.duration > 0))`), { timeout: 30000 }).toBe(true);
  evidence.checks.preloadedDecodedMedia = await unactivatedProbe("window.qaMenuAudio.media.map(media => ({source:new URL(media.src).pathname,readyState:media.readyState,duration:media.duration,preload:media.preload}))");
  assert.deepEqual(evidence.checks.preloadedDecodedMedia.map(row => row.source).sort(), expectedSounds.map(([file]) => `/sounds/${file}`).sort(), "All expected sound players are present exactly once");
  assert.ok(evidence.checks.preloadedDecodedMedia.every(row => row.preload === "auto"), "Every expected sound retains automatic preload");
  for (const [file, expected] of expectedSounds) {
    const response = await page.request.get(`${origin}/sounds/${file}`), bytes = await response.body();
    assert.equal(response.status(), 200); assert.equal(response.headers()["content-type"], file.endsWith(".wav") ? "audio/wav" : file.endsWith(".ogg") ? "audio/ogg" : "audio/mpeg"); assert.equal(digest(bytes), expected);
    evidence.assets.push({ url: response.url(), status: response.status(), sha256: digest(bytes), size: bytes.length, content_type: response.headers()["content-type"] });
  }
  await unactivatedProbe("(async () => { await Promise.all([window.CeasefireCalculators.completeProjectSnapshot(), window.CeasefirePenetrations.completeProjectSnapshot()]); return true; })()");
  // Prepare complete disposable identity before capturing the domain baseline.
  // Keep this setup unactivated so the first-hover autoplay policy check still
  // observes a page without a prior user gesture.
  await unactivatedProbe(`(() => {
    for (const [id,value] of Object.entries({client:'Synthetic Audio Company','site-address':'1 Synthetic Audio Street','project-contact-name':'Synthetic Audio Contact','project-contact-phone':'0400 000 001','project-contact-email':'audio@example.test'})) {
      const input=document.getElementById(id);input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
    }
    return true;
  })()`);
  const before = await unactivatedProbe("({calculators:window.CeasefireCalculators.projectFingerprint(),penetration:window.CeasefirePenetrations.projectFingerprint(),pricing:window.CeasefireProject.configuration(),details:window.CeasefireProject.details()})"), home = page.locator('.app-header nav [data-view="home"]');
  assert.equal(await unactivatedProbe("navigator.userActivation.hasBeenActive"), false);
  const homeCentre = await unactivatedProbe("(() => { const bounds=document.querySelector('.app-header nav [data-view=home]').getBoundingClientRect(); return {x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2}; })()");
  const firstHoverStart = await unactivatedProbe("window.qaMenuAudio.calls.length");
  // Send genuine pointer movement without Playwright's actionability evaluation,
  // which also supplies a DevTools gesture in Chromium before the hover.
  await protocol.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 0, y: 0 });
  await protocol.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...homeCentre });
  await expect.poll(() => unactivatedProbe(`Boolean(window.qaMenuAudio.calls.slice(${firstHoverStart}).some(row => row.source === '/sounds/mgs1-menu-move.mp3' && row.outcome !== 'pending'))`)).toBe(true);
  evidence.checks.firstHoverPolicyObservation = await unactivatedProbe(`({...window.qaMenuAudio.calls.slice(${firstHoverStart}).find(row => row.source === '/sounds/mgs1-menu-move.mp3')})`);
  assert.equal(evidence.checks.firstHoverPolicyObservation.source, "/sounds/mgs1-menu-move.mp3");
  assert.equal(evidence.checks.firstHoverPolicyObservation.activation, false);
  // A real click supplies activation; the native playing event proves decoding/playback, not speaker output.
  if (await home.getAttribute('aria-current') === 'page') await page.locator('.app-header nav [data-view="help"]').click();
  let prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source.endsWith("mgs-confirm2.mp3")).length);
  await home.click(); await played("/sounds/mgs-confirm2.mp3", prior);
  prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source.endsWith("mgs1-menu-move.mp3")).length);
  await page.locator('.app-header nav [data-view="help"]').hover(); await played("/sounds/mgs1-menu-move.mp3", prior);
  assert.equal(await page.evaluate(() => window.qaMenuAudio.pointers.at(-1).confirmationPlaying), true, "The mouse entered Help during the Home confirmation");
  await page.waitForFunction(() => window.qaMenuAudio.media.find(audio => audio.src.endsWith("/mgs-confirm2.mp3")).ended, undefined, { timeout: 10000 });
  evidence.checks.confirmationFinishedAfterHover = true;
  evidence.checks.postGestureNativePlaying = true;
  const submenu = page.locator("#calculator-navigation-toggle"); await submenu.hover(); await expect(page.locator("#calculator-navigation-menu")).toBeVisible();
  await page.locator("#steel-calculator-navigation-toggle").hover(); await expect(page.locator("#steel-calculator-navigation-menu")).toBeVisible();
  prior = await page.evaluate(() => window.qaMenuAudio.calls.length);
  await page.locator('#steel-calculator-navigation-menu [data-calculator-id="steel_factors"]').hover();
  assert.equal(await page.evaluate(() => window.qaMenuAudio.calls.length), prior + 1, "Nested submenu hover plays once, without ancestor bubbling");
  await page.mouse.move(0, 0); await home.focus();
  prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source.endsWith("mgs-confirm2.mp3")).length);
  const confirmCalls = () => page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source.endsWith("mgs-confirm2.mp3")).length);
  const beforeRepeat = await confirmCalls();
  await home.press("Enter"); await idle(); assert.equal(await confirmCalls(), beforeRepeat, "An already selected header page stays silent");
  await page.locator('.app-header nav [data-view="help"]').press("Enter"); await played("/sounds/mgs-confirm2.mp3", prior); await idle();
  evidence.checks.keyboardClickAndNestedHover = true;
  await home.click(); await idle();
  await expect(page.locator("#home-dashboards-root")).toBeVisible();
  const dashboardTabs = page.getByRole('group',{name:'Dashboard tabs',exact:true});
  await checkCardTabPair(dashboardTabs.getByRole('button',{name:'Pipeline',exact:true}),
    dashboardTabs.getByRole('button',{name:'My work',exact:true}));
  evidence.checks.dashboardCardTabSound = true;
  const buttonCalls = () => page.evaluate(() => window.qaMenuAudio.calls.filter(row => !['/sounds/classifire.mp3','/sounds/radiobleep.mp3'].includes(row.source)).length);
  await page.locator('.app-header nav [data-view="settings"]').click(); await idle();
  const theme = page.locator('#theme-toggle'); let silentStart = await buttonCalls();
  await theme.hover(); await theme.click(); assert.equal(await buttonCalls(), silentStart);
  const beforeHomeConfirm = await confirmCalls();
  await home.click(); await idle();
  await expect.poll(confirmCalls).toBe(beforeHomeConfirm+1);
  const beforeSaveCalls = await buttonCalls();
  const bleepCalls = () => page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source === '/sounds/radiobleep.mp3').length);
  const bleepPlays = () => page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source === '/sounds/radiobleep.mp3').length);
  await page.evaluate(() => window.scrollTo({top:0,behavior:'instant'}));
  const beforeSaveNotices = await bleepCalls();
  const beforeSavePlays = await bleepPlays();
  await page.locator('#save-current-project').click();
  await expect(page.locator('#app-message')).toContainText('Save cancelled. Your current project remains open.', {timeout:60000});
  await played('/sounds/radiobleep.mp3', beforeSavePlays);
  assert.equal(await page.evaluate(() => window.scrollY), 0, 'A new top-of-page confirmation stays in position');
  assert.equal(await bleepCalls(), beforeSaveNotices+1, 'The visible save confirmation plays once');
  assert.equal(await buttonCalls(), beforeSaveCalls); assert.equal(saveRequests, 1);
  evidence.checks.mainButtonsAndSaveSilent = true;
  await page.locator('.app-header nav [data-view="settings"]').click(); await idle();
  await page.locator('#settings-play-button').scrollIntoViewIfNeeded();
  const beforeLogoCalls = await bleepCalls();
  assert.equal(beforeLogoCalls,beforeSaveNotices+1,'Opening Settings and scrolling past status labels do not announce stale feedback');
  const beforeReveal = await page.evaluate(() => window.scrollY);
  const lastBleep = await bleepPlays();
  const invalidLogo = {name:'invalid.txt', mimeType:'text/plain', buffer:Buffer.from('invalid logo')};
  const logoInput = page.locator('#company-logo'), logoAlert = page.locator('#company-settings-status');
  await logoInput.setInputFiles(invalidLogo);
  await expect(logoAlert).toContainText('Choose a PNG or JPEG');
  await played('/sounds/radiobleep.mp3', lastBleep);
  assert.ok(await page.evaluate(() => window.scrollY) < beforeReveal, 'The actual logo validation moved the page up');
  await expect(logoAlert).toBeInViewport();
  assert.equal(await bleepCalls(), beforeLogoCalls+1, 'A newly revealed validation makes one playback attempt');
  const firstLogoPlays = await bleepPlays();
  await logoInput.setInputFiles(invalidLogo);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await bleepCalls(), beforeLogoCalls + 1, 'Showing the same in-view error stays silent');
  assert.equal(await bleepPlays(), firstLogoPlays, 'The same in-view error does not play the native clip again');
  evidence.checks.notificationBleepOnActualSnap = true;
  // Exercise the missing-Project guard while the first Save is still canceled.
  const pageCalls = () => page.evaluate(() => window.qaMenuAudio.calls.filter(row=>row.source === '/sounds/page.mp3').length);
  await expect(page.locator('#project-no')).toHaveValue('');
  await page.locator('#documents-navigation-toggle').hover();
  await page.locator('#documents-navigation-menu [data-document-section=forms]').click();
  const documentTabs = page.locator('#document-pages');
  const formTab = documentTabs.getByRole('button',{name:'Forms',exact:true});
  await expect(formTab).toHaveAttribute('aria-pressed','true');
  const repeats = await pageCalls();
  await formTab.click(); assert.equal(await pageCalls(),repeats);
  await documentTabs.getByRole('button',{name:'Documents',exact:true}).click();
  await expect(page.locator('#app-message')).toContainText('Create or load a project before creating documents.');
  await expect(formTab).toHaveAttribute('aria-pressed','true');
  assert.equal(await pageCalls(),repeats,'A blocked Documentation tab has no page sound');
  evidence.checks.blockedDocumentationSilent = true;
  assert.deepEqual(await snapshot(), before, 'Menu audio and cancelled Save preserve the original draft');
  await require('./native_download_helpers.cjs').ensureSavedProject(page);
  const downloadBaseline=await snapshot();
  for(const key of ['calculators','penetration'])assert.deepEqual(downloadBaseline[key],before[key], 'The explicit fixture Save retains '+key);
  const savedProject=JSON.parse(fs.readFileSync(path.join(output,'audio-project.cf.json'),'utf8'));
  assert.ok(savedProject.estimate.project_no);
  assert.deepEqual(downloadBaseline.details,{...before.details,project_no:savedProject.estimate.project_no}, 'Only the assigned Project number changes during first Save');
  await expect(page.locator('#project-no')).toHaveValue(savedProject.estimate.project_no);
  await expect(page.locator('#project-no')).toHaveAttribute('readonly','');
  // The editor holds pricing overrides. The project file freezes every effective rate at save time.
  const frozenPricing = execFileSync(process.env.CEASEFIRE_PYTHON || 'python', ['-B', '-X', 'utf8', '-c', [
    'import json, sys',
    'from estimator.catalog import effective_catalog, freeze_pricing, validate_configuration',
    'config = validate_configuration(json.load(sys.stdin))',
    'json.dump(freeze_pricing(config, effective_catalog(config)), sys.stdout)',
  ].join('\n')], { cwd: root, input: JSON.stringify(downloadBaseline.pricing), encoding: 'utf8', windowsHide: true });
  assert.deepEqual(savedProject.estimate.configuration, JSON.parse(frozenPricing), 'Save retains all effective prices in the project snapshot');
  // These owned lightweight controls isolate delegated routing from Takeoff
  // document/session operations, which have their own browser acceptance gates.
  await page.evaluate(() => {
    const dialog = document.createElement("dialog"); dialog.id = "qa-takeoff-audio-dialog";
    const button = document.createElement("button"); button.textContent = "Audio routing check"; button.id = "qa-takeoff-audio-button";
    const icon = document.createElement("span"); icon.textContent = "Nested icon"; icon.id = "qa-takeoff-audio-icon";
    button.append(icon); dialog.append(button); document.body.append(dialog); document.body.classList.add("takeoffs-active"); dialog.showModal();
  });
  const scoped = page.locator("#qa-takeoff-audio-button");
  const beforeTakeoffHover = await buttonCalls();
  await scoped.hover(); await page.locator("#qa-takeoff-audio-icon").hover();
  assert.equal(await buttonCalls(), beforeTakeoffHover, "Takeoffs buttons issue no hover playback");
  prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source.endsWith("select.mp3")).length);
  await scoped.click(); await played("/sounds/select.mp3", prior);
  await page.evaluate(() => document.body.classList.remove("takeoffs-active"));
  prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source.endsWith("select-2.mp3")).length);
  await scoped.click(); assert.equal(await page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source.endsWith("select-2.mp3")).length), 0);
  const hoverCount = await page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source.endsWith("hover.mp3")).length);
  await page.locator("#qa-takeoff-audio-icon").hover();
  assert.equal(await page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source.endsWith("hover.mp3")).length), hoverCount, "Moving within a dynamic button is silent");
  await page.evaluate(() => { const dialog = document.getElementById("qa-takeoff-audio-dialog"); dialog.close(); dialog.remove(); });
  evidence.checks.dynamicTakeoffModalAndOtherContextRouting = true;
  // A genuine calculator Document action exercises the shared preparation,
  // progress and native file-save receipt. Hold its export request to verify
  // preparation is silent while its visual progress remains visible.
  await submenu.hover(); await page.locator("#steel-calculator-navigation-toggle").hover();
  await page.locator('#steel-calculator-navigation-menu [data-calculator-id="steel_board"]').click(); await idle();
  const tabIds = await page.locator('#calculator-pages button[data-calculator-page]').evaluateAll(buttons => buttons.map(button => button.dataset.calculatorPage));
  assert.deepEqual(tabIds, ["CALCULATOR", "BOARD SUMMARY"], "Board exposes its schedule and purchasing summary; Settings stays hidden");
  await expect(page.locator('#calculator-pages button[data-calculator-page]')).toHaveText(["SCHEDULE", "BOARD SUMMARY"]);
  for (const id of [...tabIds.slice(1), tabIds[0]]) {
    const selected = page.locator(`#calculator-pages button[data-calculator-page="${id}"]`), original = await selected.elementHandle();
    const start = await page.evaluate(() => window.qaMenuAudio.calls.length);
    prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source === '/sounds/card.mp3').length);
    await selected.click();
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await played('/sounds/card.mp3', prior);
    assert.equal(await original.evaluate((button, id) => button === document.querySelector(`#calculator-pages button[data-calculator-page="${id}"]`), id), true, "Changing pages retains the clicked native button and its focus");
    assert.deepEqual(await page.evaluate(start => window.qaMenuAudio.calls.slice(start).filter(row => row.event === "click").map(row => row.source), start), ['/sounds/card.mp3'], "The worksheet button plays Card once on click");
    await original.dispose();
  }
  evidence.checks.calculatorTabNativeClickWithoutReplacementInterruption = { pages: tabIds.length, pageIds: tabIds, minimumPlaybackSeconds: 0.2 };
  await page.locator("#calculator-document-toggle").click();
  templateActions.push({ hold: true });
  prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source.endsWith("select-2.mp3")).length);
  await page.locator("#calculator-template").click();
  await expect.poll(() => heldTemplates.length).toBe(1); await noDownloadAudio();
  await expect(page.locator(".document-download-progress")).toBeVisible();
  await expect(page.locator("#calculator-template")).toBeDisabled();
  const templateResponse = page.waitForResponse(reply => new URL(reply.url()).pathname === "/api/calculators/steel_board/template" && reply.request().method() === "POST");
  heldTemplates[0].release(); const templateReceipt = await (await templateResponse).json();
  assert.equal(templateReceipt.saved, true);
  const templateRelative = path.relative(output, templateReceipt.path);
  assert.ok(templateRelative && !templateRelative.startsWith("..") && !path.isAbsolute(templateRelative));
  assert.equal(fs.readFileSync(templateReceipt.path).subarray(0, 2).toString(), "PK");
  await expect(page.locator("#calculator-template")).toBeEnabled();
  await expect(page.locator(".document-download-progress")).toHaveCount(0);
  await noDownloadAudio();
  evidence.checks.realDocumentDownloadSilentUntilNativeSave = { filename: templateReceipt.filename, destination: templateReceipt.destination, ordinaryClickPreserved: true, visualProgressPreserved: true };
  await idle(); // The successful export also completes its project Save.
  // Independent Document consumers share the same downloader. Native owned
  // controls trigger two real requests; successful and cancelled preparations
  // stay silent and retain their independent progress and receipt handling.
  await page.evaluate(() => {
    const menu = document.createElement("div"); menu.id = "qa-concurrent-documents"; menu.className = "calculator-document-menu";
    window.qaMenuAudio.exportResults = [];
    for (let index = 0; index < 2; index++) {
      const button = document.createElement("button"); button.id = `qa-export-${index}`; button.textContent = `Fixture Document ${index + 1}`;
      button.addEventListener("click", () => { void window.CeasefireDownloads.save("/api/calculators/steel_board/template", {}, { button }).then(saved => window.qaMenuAudio.exportResults.push({ index, saved }), error => window.qaMenuAudio.exportResults.push({ index, error: error.message })); });
      menu.append(button);
    }
    document.body.append(menu);
  });
  templateActions.push({ hold: true }, { hold: true, fail: true });
  await page.locator("#qa-export-0").click(); await expect.poll(() => heldTemplates.length).toBe(2);
  await page.locator("#qa-export-1").click(); await expect.poll(() => heldTemplates.length).toBe(3);
  await noDownloadAudio(); await expect(page.locator(".document-download-progress")).toHaveCount(2);
  heldTemplates[1].release();
  await page.waitForFunction(() => window.qaMenuAudio.exportResults.some(result => result.index === 0));
  await noDownloadAudio();
  heldTemplates[2].release();
  await page.waitForFunction(() => window.qaMenuAudio.exportResults.length === 2);
  await noDownloadAudio();
  const concurrent = await page.evaluate(() => window.qaMenuAudio.exportResults);
  assert.equal(concurrent.find(result => result.index === 0).saved.saved, true);
  assert.match(concurrent.find(result => result.index === 1).error, /cancelled/);
  await page.evaluate(() => document.getElementById("qa-concurrent-documents").remove());
  evidence.checks.concurrentDocumentSuccessAndCancellation = true;
  await submenu.hover();
  await page.locator('#calculator-navigation-menu').getByRole('button', { name: 'Firestopping', exact: true }).click(); await idle();
  const itemTabs = page.locator('#penetration-input-groups').getByRole('tab');
  const gear = page.locator('#penetration-settings');
  silentStart = await buttonCalls();
  await itemTabs.first().press('End');
  await expect(gear).toBeFocused();
  assert.equal(await buttonCalls(), silentStart, 'Moving focus across the item tabs does not activate a section');
  await checkCardTabPair(itemTabs.first(), gear, 'aria-selected');
  const scheduleTabs = page.locator('#penetration-schedule-view-tabs').getByRole('tab');
  await checkCardTabPair(scheduleTabs.first(), scheduleTabs.last(), 'aria-selected');
  silentStart = await buttonCalls();
  await scheduleTabs.last().press('End');
  assert.equal(await buttonCalls(), silentStart, 'End on the selected Breakdown tab stays silent');
  await page.locator('#estimate-navigation-toggle').hover();
  await page.locator('#estimate-navigation-menu [data-estimator-kind="estimate"]').click();
  await idle();
  for (const id of ['main-section-tabs', 'main-output-tabs']) {
    const tabs = page.locator('#' + id).getByRole('tab');
    await checkCardTabPair(tabs.first(), tabs.nth(1), 'aria-selected');
    const prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source === '/sounds/card.mp3').length);
    await tabs.nth(1).press('Home');
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
    await played('/sounds/card.mp3', prior);
    silentStart = await buttonCalls();
    await tabs.first().press('Home');
    assert.equal(await buttonCalls(), silentStart, 'Home on the selected first estimate tab stays silent');
  }
  evidence.checks.estimateCardTabSounds = true;
  await page.mouse.move(0, 0);
  prior = await page.evaluate(() => window.qaMenuAudio.calls.length);
  await page.locator(".app-header .brand").hover();
  assert.equal(await page.evaluate(() => window.qaMenuAudio.calls.length), prior, "The logo has no hover sound");
  prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source.endsWith("flame-whoosh.wav")).length);
  await page.locator(".app-header .brand").click(); await played("/sounds/flame-whoosh.wav", prior); await idle();
  const logoOnset = await page.evaluate(async () => {
    const bytes = await (await fetch('/sounds/flame-whoosh.wav')).arrayBuffer();
    const context = new OfflineAudioContext(2, 1, 44100), audio = await context.decodeAudioData(bytes);
    let firstPeak = 0;
    for (let channel = 0; channel < audio.numberOfChannels; channel++)
      for (const sample of audio.getChannelData(channel).subarray(0, 441)) firstPeak = Math.max(firstPeak, Math.abs(sample));
    return { first10msPeak: firstPeak, sampleRate: audio.sampleRate, frames: audio.length, duration: audio.duration };
  });
  assert.ok(logoOnset.first10msPeak >= .01); assert.equal(logoOnset.frames, 184218);
  const logoAttempt = await page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source.endsWith('flame-whoosh.wav')).at(-1));
  assert.equal(logoAttempt.event, 'click', 'The preloaded logo clip starts in the original click handler');
  evidence.checks.logoClickTrimmedFlameWhoosh = { ...logoOnset, sameClickEvent: true, leadingSecondsRemoved: 38118 / 44100 };
  const brandPhrase = 'CLASSIFIRE: Passive Fire Intelligence', tagline = page.locator('#header-tagline-label');
  if (await tagline.textContent() === brandPhrase) { await home.click(); await expect(tagline).not.toHaveText(brandPhrase); }
  const brandPrior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source.endsWith('classifire.mp3')).length);
  // The existing tagline fixture selects phrases through Math.random. Keep the
  // override only through this trusted click/label check so concurrent visual
  // callbacks cannot consume it before selection; restore it in finally.
  await page.evaluate(() => {
    const original = Math.random;
    window.qaRestoreTaglineRandom = () => { Math.random = original; delete window.qaRestoreTaglineRandom; };
    Math.random = () => .999999;
  });
  try { await home.click(); await expect(tagline).toHaveText(brandPhrase); }
  finally { await page.evaluate(() => window.qaRestoreTaglineRandom?.()); }
  await played('/sounds/classifire.mp3', brandPrior);
  evidence.checks.specialPhraseUsesOwnSound = { phrase: brandPhrase, nativePlaying: true };
  await home.click();
  await expect(tagline).not.toHaveText(brandPhrase);
  await page.waitForFunction(() => document.getElementById("header-tagline-typed").textContent === document.getElementById("header-tagline-label").textContent);
  const typingPlayers = await page.evaluate(() => window.qaMenuAudio.media.filter(audio => audio.src.endsWith("type.mp3")).length);
  assert.equal(typingPlayers, 0, "Ordinary sentences finish typing without loading a sound");
  evidence.checks.silentPrinting = { typingPlayers };
  assert.ok((await page.evaluate(() => window.qaMenuAudio.calls.filter(row => !['/sounds/classifire.mp3','/sounds/radiobleep.mp3','/sounds/page.mp3','/sounds/mgs-confirm2.mp3','/sounds/glitch.mp3','/sounds/shutter.mp3','/sounds/card.mp3'].includes(row.source))))
    .every(row => ["pointerenter", "pointerover", "click"].includes(row.event)), "Button playback attempts occur in their input event");
  await page.mouse.move(0, 0);
  await page.screenshot({ path: path.join(output, "header-menu-audio.png") });
  assert.deepEqual(await snapshot(), downloadBaseline, "Menu audio and download saves preserve the initialized calculator, saved pricing and project draft");
  evidence.checks.draftsPreserved = true;
  await page.locator('#projects-navigation-toggle').click();await idle();
  const projectBoards=page.locator('#project-pages'),workOrders=projectBoards.getByRole('button',{name:'Work Orders',exact:true});
  const beforeFailedBoard=await pageCalls();
  await page.route('**/api/commercial/register?**',route=>route.fulfill({
    status:503,contentType:'application/json',body:JSON.stringify({error:'Fixture register unavailable.'})
  }),{times:1});
  await workOrders.click();
  await expect(page.locator('#view-work-orders')).toContainText('Fixture register unavailable.');
  assert.equal(await pageCalls(),beforeFailedBoard,'A failed register load is silent');
  await projectBoards.getByRole('button',{name:'Projects',exact:true}).click();
  await expect.poll(pageCalls).toBe(beforeFailedBoard+1);
  let releaseStale,requestStarted;
  const staleStarted=new Promise(resolve=>{requestStarted=resolve;}),held=new Promise(resolve=>{releaseStale=resolve;});
  await page.route('**/api/commercial/register?**',async route=>{requestStarted();await held;await route.continue();},{times:1});
  await workOrders.click();await staleStarted;
  const homeConfirm=await confirmCalls();
  await home.click();await expect.poll(confirmCalls).toBe(homeConfirm+1);
  const staleReply=page.waitForResponse(response=>response.url().includes('/api/commercial/register?'));
  releaseStale();await (await staleReply).finished();await idle();
  assert.equal(await pageCalls(),beforeFailedBoard+1,'A superseded destination cannot play after leaving it');
  for (const [header, strip, labels] of [
    ['#projects-navigation-toggle','#project-pages',['Projects','Quotes','Work Orders','Purchase Orders']],
    ['#contacts-navigation-toggle','.contacts-tabs',['Leads','Contacts','Companies']],
    ['#library-navigation-toggle','#library-pages',['Technical Library','Pricing Library']],
    ['#scheduler-navigation','.scheduler-tabs',['Time entries','Schedule']],

  ]) {
    await page.locator(header).click(); await idle();
    for (const label of labels) {
      const prior = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source === '/sounds/page.mp3').length);
      const tab = page.locator(strip).getByRole('button',{name:label,exact:true});
      const active = await tab.getAttribute('aria-pressed') === 'true';
      const count = () => page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source === '/sounds/page.mp3').length);
      const attempts = await count();
      await tab.click(); if (!active) await played('/sounds/page.mp3',prior); await idle();
      assert.equal(await count(), attempts + (active ? 0 : 1));
      await expect(tab).toHaveAttribute('aria-pressed','true');
    }
  }
  evidence.checks.projectAndContactsTabSound = true;
  const pageBeforeReports = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source === '/sounds/page.mp3').length);
  await page.locator('.scheduler-tabs').getByRole('button',{name:'Reports',exact:true}).click();
  await played('/sounds/page.mp3',pageBeforeReports);
  const reportTabs = page.locator('.scheduler-report-modes');
  await checkCardTabPair(reportTabs.getByRole('button',{name:'Payroll Report',exact:true}),
    reportTabs.getByRole('button',{name:'Project Report',exact:true}));
  evidence.checks.schedulerReportCardTabSound = true;
  await page.locator('#calculator-navigation-toggle').click(); await idle();
  const calculatorTabs = page.locator('#calculator-kind-pages button');
  const labels = ['Firestopping', 'Duct', 'Steel (spray)', 'Steel (intumescent)', 'Steel (board)', 'Factor Calcs'];
  assert.deepEqual(await calculatorTabs.allTextContents(), labels);
  const shutterCalls = () => page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source === '/sounds/shutter.mp3').length);
  const priorPageCalls = await pageCalls();
  // Visit each tab from another calculator, even if the first one was selected on entry.
  const start = await calculatorTabs.evaluateAll(tabs => tabs.findIndex(tab => tab.getAttribute('aria-pressed') === 'true'));
  for (let step = 1; step <= labels.length; step++) {
    const tab = calculatorTabs.nth((start + step) % labels.length);
    const before = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source === '/sounds/shutter.mp3' && row.trusted).length);
    const attempts = await shutterCalls();
    if (step % 2) await tab.click(); else await tab.press('Enter');
    await played('/sounds/shutter.mp3', before); await idle();
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await tab.click(); await idle();
    assert.equal(await shutterCalls(), attempts + 1);
  }
  assert.equal(await pageCalls(), priorPageCalls, 'Calculator tab changes play only the shutter');
  evidence.checks.calculatorTabSounds = labels;
  const cardClip = '/sounds/card.mp3';
  let cardActivations = 0, silentCalculatorActivations = 0;
  async function activateCalculatorCard(button) {
    const expanded = await button.getAttribute('aria-expanded');
    const selected = (expanded ?? await button.getAttribute('aria-pressed')) === 'true';
    const before = await page.evaluate(src => ({ calls: window.qaMenuAudio.calls.length,
      playing: window.qaMenuAudio.playing.filter(row => row.source === src && row.trusted).length }), cardClip);
    if (++cardActivations % 2) await button.click(); else await button.press('Space');
    if (selected) silentCalculatorActivations++; else await played(cardClip, before.playing);
    await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy', 'false');
    if (expanded !== null) await expect(button).toHaveAttribute('aria-expanded', String(!selected));
    else await expect(button).toHaveAttribute('aria-pressed', 'true');
    assert.deepEqual(await page.evaluate(start => window.qaMenuAudio.calls.slice(start).map(row => row.source), before.calls), selected ? [] : [cardClip]);
  }
  for (const [calculator, sheets, settingsCount] of [
    ['Duct', ['SCHEDULE','SUMMARY','PRODUCT SETTINGS'], 3],
    ['Steel (spray)', ['SCHEDULE','SUMMARY','SETTINGS'], 8],
    ['Steel (intumescent)', ['SCHEDULE','SUMMARY','SETTINGS'], 3],
    ['Steel (board)', ['SCHEDULE','BOARD SUMMARY'], 0],
    ['Factor Calcs', [], 2]
  ]) {
    const kind = page.locator('#calculator-kind-pages').getByRole('button',{name:calculator,exact:true});
    const changed = await kind.getAttribute('aria-pressed') !== 'true';
    const shutterBefore = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source === '/sounds/shutter.mp3' && row.trusted).length);
    await kind.click();
    if (changed) await played('/sounds/shutter.mp3', shutterBefore);
    await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy', 'false');
    const pages = page.locator('#calculator-pages');
    for (const name of sheets) await activateCalculatorCard(pages.getByRole('button',{name,exact:true}));
    const sections = page.locator('#calculator-workspace [data-calculator-settings-section]');
    await expect(sections).toHaveCount(settingsCount);
    for (const button of await sections.all()) await activateCalculatorCard(button);
    if (settingsCount) await activateCalculatorCard(sections.last());
    if (sheets.length) await activateCalculatorCard(pages.getByRole('button',{name:sheets.at(-1),exact:true}));
  }
  evidence.checks.calculatorCardActivations = cardActivations;
  evidence.checks.silentCalculatorActivations = silentCalculatorActivations;
  await require('./section_navigation.cjs').chooseTakeoff(page, 'Steel');
  const tabs = page.locator('#takeoff-pages button');
  assert.deepEqual(await tabs.allTextContents(), ['Steel', 'Duct', 'Walls/Floors', 'Defect Reports', 'Service Plans']);
  for (const tab of await tabs.all()) {
    const before = await page.evaluate(() => window.qaMenuAudio.playing.filter(row => row.source === '/sounds/glitch.mp3' && row.trusted).length);
    const oldSound = await page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source === '/sounds/select.mp3').length);
    const active = await tab.getAttribute('aria-pressed') === 'true';
    const count = () => page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source === '/sounds/glitch.mp3').length);
    const attempts = await count();
    await tab.click(); if (!active) await played('/sounds/glitch.mp3', before);
    assert.equal(await count(), attempts + (active ? 0 : 1));
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    assert.equal(await page.evaluate(() => window.qaMenuAudio.calls.filter(row => row.source === '/sounds/select.mp3').length), oldSound);
  }
  evidence.checks.takeoffTabSounds = await tabs.allTextContents();
  await page.locator('#takeoff-pages').getByRole('button', { name: 'Steel', exact: true }).click();
  const toolSelect = '/sounds/select.mp3';
  for (const label of ['Zoom out (Ctrl+-)', 'Zoom in (Ctrl++)']) {
    const before = await page.evaluate(source => window.qaMenuAudio.playing.filter(row => row.source === source && row.trusted).length, toolSelect);
    await page.getByTitle(label, { exact: true }).click();
    await played(toolSelect, before);
  }
  evidence.checks.takeoffZoomSounds = true;
  evidence.audio_events = await page.evaluate(() => ({ calls: window.qaMenuAudio.calls, playing: window.qaMenuAudio.playing, csp: window.qaMenuAudio.csp }));
  await noDownloadAudio();
  assert.deepEqual(evidence.audio_events.csp, []); assert.deepEqual(evidence.errors, []); assert.deepEqual(evidence.blocked_requests, []);
  evidence.source_sha256_after = sourceHashes(); assert.deepEqual(evidence.source_sha256_after, evidence.source_sha256);
  evidence.limits = ["Native media playing events and exact decoded assets are verified; physical speaker audibility and hardware latency are not measured.", "The first hover policy result is this fresh browser observation only; browsers may block unactivated audio. Blocked or unloaded button interactions are never queued for later playback.", "Takeoff/modal context routing and concurrent exports use owned lightweight DOM controls; the representative calculator Document export and global Save cancellation use the real application controls. Downloads never load or play the removed loading clip; their ordinary button click remains enabled.", "Only a fresh owned browser context and random-port fixture with a private download destination were used; the live application and existing tabs were untouched."];
  evidence.passed = true; fs.writeFileSync(path.join(output, "result.json"), JSON.stringify(evidence, null, 2));
  console.log(JSON.stringify({ passed: true, output, port: info.port, firstHover: evidence.checks.firstHoverPolicyObservation }));
})().catch(async error => {
  evidence.failure = String(error.stack || error); evidence.source_sha256_after = sourceHashes();
  if (page) { evidence.audio_events = await page.evaluate(() => ({ calls: window.qaMenuAudio?.calls, playing: window.qaMenuAudio?.playing, pointers: window.qaMenuAudio?.pointers, media: window.qaMenuAudio?.media.map(media => ({ source: media.src, readyState: media.readyState, error: media.error?.message, paused: media.paused })), button: { count: document.querySelectorAll(".app-header nav button").length, disabled: document.querySelector('.app-header nav [data-view="home"]')?.disabled }, csp: window.qaMenuAudio?.csp })).catch(() => null); await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true }).catch(() => {}); }
  fs.writeFileSync(path.join(output, "result.json"), JSON.stringify(evidence, null, 2)); console.error(error); process.exitCode = 1;
}).finally(async () => { if (browser) await browser.close(); server.kill(); fs.writeFileSync(path.join(output, "server.log"), logs); });
