const { chooseLibrary } = require('./section_navigation.cjs');
const { modernThemes } = require('./theme_navigation.cjs');
// Header presentation and successful navigation against a disposable fixture.
const { chromium, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..'), output = path.join(root, '.runtime/browser-qa', `header-tagline-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const assets = ['static/app.js', 'static/styles.css', 'static/index.html', 'static/brand-boot.js', 'static/brand-boot.css', 'static/header-tagline-media.js', 'static/header-tagline-character.gif', 'static/header-tagline-character-still.png', 'static/sounds/classifire.mp3'];
const assetHashes = Object.fromEntries(assets.map(name => [name, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex')]));
// Opening Firestopping fetches Technical Library filters before navigation completes.
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output, '--sample-reference-library'], { cwd: root, windowsHide: true });
let logs = '', browser, page;
server.stderr.on('data', value => { logs += value; });
const ready = new Promise((resolve, reject) => {
  let text = ''; const timer = setTimeout(() => reject(Error(`Fixture startup timeout: ${logs}`)), 120000);
  server.stdout.on('data', value => { text += value; if (text.includes('\n')) { clearTimeout(timer); try { resolve(JSON.parse(text.split('\n')[0])); } catch (error) { reject(error); } } });
  server.once('error', reject); server.once('exit', code => { clearTimeout(timer); reject(Error(`Fixture exited ${code}: ${logs}`)); });
});
const phrase = "I'm an expert at reading plans and looking at photos - a site visit would just be a waste of my time.";
const newPhrase = 'Talk FRL to me.';
const errors = [], evidence = {}, csp = [], bootReadiness = [];
const pendingRequests = new WeakMap();
const clockOrigin = Date.parse('2026-10-04T00:00:00Z');
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
async function instrument(context, { random = 2 / 55 + .001, blocked = false } = {}) {
  await context.addInitScript(({ random, blocked }) => {
    Math.random = () => random;
    window.qaCsp = [];
    window.qaHeaderFinished = null;
    document.addEventListener('securitypolicyviolation', event => window.qaCsp.push(event.effectiveDirective));
    new MutationObserver(() => {
      const label = document.querySelector('#header-tagline-label'), typed = document.querySelector('#header-tagline-typed');
      // Ignore the complete HTML fallback once the launch script chooses its actual phrase.
      if (window.qaHeaderFinished && window.qaHeaderFinished.phrase !== label?.textContent) window.qaHeaderFinished = null;
      if (!window.qaHeaderFinished && label?.textContent && typed?.textContent === label.textContent)
        window.qaHeaderFinished = { at: performance.now(), phrase: label.textContent };
    }).observe(document, { childList: true, subtree: true, characterData: true });
    if (blocked) Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Storage denied', 'SecurityError'); } });
  }, { random, blocked });
}
async function installPausedClock() {
  // The browser owns CSS blinking; this clock controls the production JS timers only.
  // Pausing before loading also prevents slow CI startup from finishing the phrase early.
  await page.clock.install({ time: clockOrigin });
  await page.clock.pauseAt(clockOrigin + 60000);
}
async function finishBootFrames() {
  await expect.poll(() => page.evaluate(() => document.readyState === 'complete' && !!window.CeasefireDesktop?.status().ready), { timeout: 30000 }).toBe(true);
  await page.evaluate(async () => { await document.fonts.ready; await document.querySelector('#classifire-boot img').decode(); });
  let frames = 0;
  // The real boot gate waits for two paint frames. Advance only this small
  // bounded frame window; the production typing clock remains paused afterwards.
  while (frames < 4 && await page.evaluate(() => window.ClassifireBoot.state === 'pending')) {
    await page.clock.runFor(16); frames++;
  }
  const observed = await page.evaluate(() => ({ state: window.ClassifireBoot.state, attribute: document.documentElement.getAttribute('data-brand-boot'),
    overlayHidden: document.querySelector('#classifire-boot').hidden, hasCharacter: !!document.querySelector('#header-tagline-character'), width: innerWidth }));
  assert.equal(observed.state, 'ready'); assert.equal(observed.attribute, null); assert.equal(observed.overlayHidden, true); assert.equal(observed.hasCharacter, false);
  bootReadiness.push({ ...observed, frames, advancedMs: frames * 16 });
}
async function layout() {
  return page.evaluate(() => {
    const rectangle = selector => { const b = document.querySelector(selector).getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height, bottom: b.bottom }; };
    const tag = document.querySelector('#header-tagline'), cursor = tag.querySelector('.header-tagline-cursor');
    const typed = tag.querySelector('#header-tagline-typed'), stroke = getComputedStyle(typed);
    return { brand: rectangle('.brand-stack'), logo: rectangle('.brand-logo'), header: rectangle('.app-header'), nav: rectangle('.app-header nav'), tagline: rectangle('#header-tagline'),
      visual: rectangle('.header-tagline-visual'), typedStyle: stroke.fontStyle, prefixWeight: getComputedStyle(typed.firstElementChild).fontWeight, prefixText: typed.firstElementChild.textContent, suffixWeight: getComputedStyle(typed.lastElementChild).fontWeight,
      cursorAnimation: getComputedStyle(cursor).animationName, cursorOpacity: getComputedStyle(cursor).opacity,
      cursorHidden: cursor.hidden, cursorDisplay: getComputedStyle(cursor).display, cursorAnimationCount: cursor.getAnimations().length,
      fontStyle: getComputedStyle(tag).fontStyle, alignment: getComputedStyle(tag).textAlign, overflow: document.documentElement.scrollWidth - innerWidth,
      typed: typed.textContent, underline: stroke.animationName, strokeSize: stroke.backgroundSize, strokeFragment: stroke.boxDecorationBreak,
      textLines: new Set(Array.from(typed.getClientRects(), rect => rect.top)).size,
      accessible: document.querySelector('#header-tagline-label').textContent,
      now: performance.now(), finished: window.qaHeaderFinished };
  });
}
function sameHeader(first, next) {
  for (const region of ['header', 'nav', 'tagline']) for (const key of ['x', 'y', 'width', 'height', 'bottom'])
    assert.ok(Math.abs(first[region][key] - next[region][key]) < .1, `${region}.${key} changed while typing`);
}
async function idle() {
  // Poll from the test process; page.waitForFunction's rAF polling pauses with the page clock.
  await expect.poll(() => page.evaluate(() => { const s = window.CeasefireDesktop?.status(); return !!(s?.ready && !s.busy); }), { timeout: 30000 }).toBe(true);
}
async function bootstrap(initial, expected) {
  await expect.poll(() => page.evaluate(() => !!window.CeasefireDesktop?.status().ready), { timeout: 30000 }).toBe(true);
  const samples = [initial];
  // Wait for actual responses before advancing each existing 180ms quote debounce.
  // Async initialization can schedule another debounce after an earlier one has fired.
  for (let attempt = 0; attempt < 20; attempt++) {
    await expect.poll(() => [...pendingRequests.get(page)].map(r=>new URL(r.url()).pathname), { timeout: 30000 }).toEqual([]);
    await delay(40);
    if (await page.evaluate(() => { const s = window.CeasefireDesktop.status(); return s.ready && !s.busy; })) return samples;
    await page.clock.runFor(200);
    const sample = await layout(); sameHeader(initial, sample);
    assert.ok(expected.startsWith(sample.typed));
    assert.ok(sample.typed.length >= samples.at(-1).typed.length); samples.push(sample);
    assert.equal(sample.cursorHidden, sample.typed === expected);
  }
  await idle();
  return samples;
}
async function clean() {
  assert.equal(await page.evaluate(() => window.CeasefireDesktop.status().dirty), false);
  await expect(page.locator('#project-save-state')).toHaveText('Not saved to a file');
}
function watch(current) {
  const pending = new Set(); pendingRequests.set(current, pending);
  current.on('request', request => {
    // Dashboard resume writes are background keepalives and do not gate header readiness.
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/dashboards/resume') return;
    pending.add(request);
  });
  current.on('requestfinished', request => pending.delete(request));
  current.on('requestfailed', request => pending.delete(request));
  current.on('pageerror', error => errors.push(error.message));
  current.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
}
async function blinking(initial, expected, stage) {
  const states = new Set(), samples = [];
  for (let index = 0; index < 25 && states.size < 2; index++) {
    const sample = await layout(); sameHeader(initial, sample);
    assert.equal(sample.cursorHidden, false, `Cursor was hidden ${stage}`);
    assert.equal(sample.cursorAnimation, 'header-tagline-blink');
    assert.equal(sample.accessible, expected);
    states.add(sample.cursorOpacity); samples.push(sample);
    // Node time remains real even while the page clock is paused. These are real CSS frames.
    if (states.size < 2) await delay(80);
  }
  assert.deepEqual([...states].sort(), ['0', '1'], `The underscore must actually blink ${stage}`);
  return { states: [...states].sort(), samples: samples.length };
}
async function typeUntilFinished(initial, expected, samples = [initial]) {
  for (let index = 0; samples.at(-1).typed !== expected && index < 300; index++) {
    await page.clock.runFor(70);
    const sample = await layout(); sameHeader(initial, sample);
    assert.ok(expected.startsWith(sample.typed));
    assert.ok(sample.typed.length >= samples.at(-1).typed.length);
    assert.equal(sample.accessible, expected); assert.equal(sample.cursorHidden, sample.typed === expected);
    assert.equal(sample.underline, 'none');
    samples.push(sample);
  }
  assert.equal(samples.at(-1).typed, expected, 'The production typing timers must finish the exact phrase');
  assert.ok(samples.length >= 3, 'The real DOM must show progressive typing');
  assert.equal(samples.at(-1).finished?.phrase, expected);
  assert.equal(samples.at(-1).strokeFragment,'slice');
  return samples;
}
async function expireCursor(initial, expected) {
  const stopped = await layout(); sameHeader(initial, stopped);
  assert.equal(stopped.cursorHidden, true, 'The underscore must disappear with the final character');
  assert.equal(stopped.cursorDisplay, 'none'); assert.equal(stopped.cursorAnimationCount, 0, 'Hidden cursor must have no running CSS animation');
  assert.equal(stopped.typed, expected); assert.equal(stopped.accessible, expected);
  await page.clock.runFor(500);
  const atHalfSecond = await layout(); sameHeader(initial, atHalfSecond);
  assert.equal(atHalfSecond.typed, expected); assert.equal(atHalfSecond.cursorHidden, true);
  await page.clock.runFor(500);
  const afterOneSecond = await layout(); sameHeader(initial, afterOneSecond);
  assert.equal(afterOneSecond.cursorHidden, true); assert.equal(afterOneSecond.cursorAnimationCount, 0);
  await page.clock.runFor(10000);
  const later = await layout(); assert.equal(later.cursorHidden, true); assert.equal(later.cursorAnimationCount, 0);
  return { stopped, atHalfSecond, afterOneSecond, later };
}
async function presentationNavigation(initial) {
  // Initialize every synthetic calculator and the lazy Firestopping composer before comparing fingerprints so
  // choosing a workspace cannot be confused with a project-data change.
  await page.evaluate(async () => { await window.CeasefireCalculators.completeProjectSnapshot(); await window.CeasefirePenetrations.completeProjectSnapshot(); });
  // Lazy composers can schedule the normal180ms quote debounce. Advance that
  // timer with the existing bounded bootstrap while the test clock is paused.
  const initialized = await layout(); await bootstrap(initialized, initialized.accessible); await idle();
  const snapshot = () => page.evaluate(() => ({ calculators: window.CeasefireCalculators.projectFingerprint(), penetration: window.CeasefirePenetrations.projectFingerprint(), pricing: window.CeasefireProject.configuration(), details: window.CeasefireProject.details() }));
  const baseline = await snapshot(), changes = [];
  const sections = [['Home', '#view-home'], ['Estimates', '#view-estimate'], ['Calculators', '#view-calculators'], ['Takeoffs', '#view-takeoffs'], ['Libraries', '#view-pricing'], ['Projects', '#view-quotes'], ['Help', '#view-help']];
  for (const [name, selector] of sections) for (const repeated of [false, true]) {
    const previous = await page.locator('#header-tagline-label').textContent();
    const namedButtons = page.locator('nav[aria-label="Main navigation"]').getByRole('button', { name, exact: true });
    const headerButton = namedButtons.and(page.locator('.nav-button'));
    await expect(headerButton).toHaveCount(1);
    if (name === 'Projects' && repeated) {
      await headerButton.hover(); await expect(page.locator('#projects-navigation-menu')).toBeVisible();
      await expect(namedButtons).toHaveCount(2);
      evidence.projectsHeaderAndMenuRemainDistinct = true;
    }
    await headerButton.click();
    await expect(page.locator(selector)).toBeVisible();
    await expect.poll(() => page.locator('#header-tagline-label').textContent(), {message: name + ' navigation'}).not.toBe(previous);
    const started = await layout(), next = started.accessible; sameHeader(initial, started);
    await typeUntilFinished(started, next, await bootstrap(started, next)); await idle(); await clean();
    assert.deepEqual(await snapshot(), baseline, 'Header and navigation must retain every initialized project draft');
    changes.push({ section: name, repeated, previous, next });
  }
  const beforeHome = await page.locator('#header-tagline-label').textContent();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(page.locator('#header-tagline-label')).not.toHaveText(beforeHome);
  const home = await layout(); await typeUntilFinished(home, home.accessible, await bootstrap(home, home.accessible));
  const toggle = page.locator('#calculator-navigation-toggle'), menu = page.locator('#calculator-navigation-menu');
  await toggle.click();
  await expect(page.locator('#view-calculators')).toBeVisible();
  await expect.poll(() => page.locator('#header-tagline-label').textContent()).not.toBe(home.accessible);
  const calculator = await layout(); sameHeader(initial, calculator);
  await typeUntilFinished(calculator, calculator.accessible, await bootstrap(calculator, calculator.accessible)); await clean(); assert.deepEqual(await snapshot(), baseline);
  const beforeHover = await layout(); await toggle.hover(); await expect(menu).toBeVisible();
  assert.equal((await layout()).accessible, beforeHover.accessible); assert.deepEqual((await layout()).finished, beforeHover.finished);
  await page.mouse.move(0, 0); await expect(menu).toBeHidden();
  const previous = beforeHover.accessible;
  await toggle.hover(); await menu.getByRole('button', { name: 'Steel', exact: true }).click();
  await expect(page.locator('#steel-calculator-navigation-menu')).toBeVisible();
  assert.equal((await layout()).accessible,previous,'Opening Steel only discloses its choices');
  const boardWorksheet = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/calculators/steel_board/worksheet', { timeout: 30000 });
  await page.locator('#steel-calculator-navigation-menu').getByRole('button',{name:'Steel (board)',exact:true}).click();
  await expect(page.locator('#calculator-title')).toHaveText('Steel (board)');
  assert.equal((await boardWorksheet).status(), 200);
  await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy', 'false', { timeout: 30000 });
  await expect.poll(() => page.locator('#header-tagline-label').textContent()).not.toBe(previous);
  const selected = await layout(); sameHeader(initial, selected);
  await typeUntilFinished(selected, selected.accessible, await bootstrap(selected, selected.accessible));
  await idle(); await clean(); assert.deepEqual(await snapshot(), baseline);

  // A canceled existing Pricing Library guard must retain the same phrase,
  // completion deadline and drafts for both main-nav and menu navigation.
  await page.getByRole('button', { name: 'Libraries', exact: true }).click();
  await expect.poll(() => page.locator('#header-tagline-label').textContent()).not.toBe(selected.accessible);
  const library = await layout(); await typeUntilFinished(library, library.accessible, await bootstrap(library, library.accessible));
  await chooseLibrary(page, 'pricing'); await page.locator('#pricing-scope').selectOption('library');
  const price = page.locator('#pricing-body [data-price-field="supplier_price"]:enabled').first();
  await price.fill('789.12345'); await price.press('Tab');
  const guarded = await snapshot(), beforeCancel = await layout(), display = await price.inputValue();
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Help', exact: true }).click(); await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(page.locator('#view-pricing')).toBeVisible();
  assert.equal((await layout()).accessible, beforeCancel.accessible); assert.deepEqual((await layout()).finished, beforeCancel.finished); assert.deepEqual(await snapshot(), guarded);
  await toggle.hover(); await menu.getByRole('button', { name: 'Steel', exact: true }).click();await page.locator('#steel-calculator-navigation-menu').getByRole('button',{name:'Steel (board)',exact:true}).click(); await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  assert.equal((await layout()).accessible, beforeCancel.accessible); assert.deepEqual((await layout()).finished, beforeCancel.finished); assert.deepEqual(await snapshot(), guarded); await expect(price).toHaveValue(display);
  await toggle.hover(); await menu.getByRole('button', { name: 'Steel', exact: true }).click();await page.locator('#steel-calculator-navigation-menu').getByRole('button',{name:'Steel (board)',exact:true}).click(); await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect.poll(() => page.locator('#header-tagline-label').textContent()).not.toBe(beforeCancel.accessible);
  const accepted = await layout(); sameHeader(initial, accepted);
  await typeUntilFinished(accepted, accepted.accessible, await bootstrap(accepted, accepted.accessible));
  assert.deepEqual(await snapshot(), guarded); await expireCursor(accepted, accepted.accessible);
  return { changes, hoverDoesNotRefresh: true, menuSelectionRefreshes: true, canceledMainAndMenuRetainPhraseAndDeadline: true, acceptedMenuRefreshes: true, initializedDraftsRetained: true };
}
(async () => {
  const info = await ready; assert.notEqual(info.port, 8765);
  browser = await chromium.launch({ headless: true });
  for (const width of [1600, 1146, 764, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await instrument(context);
    page = await context.newPage(); page.setDefaultTimeout(30000); watch(page);
    await installPausedClock();
    const response = await page.goto(`http://127.0.0.1:${info.port}/`); assert.equal(response.status(), 200);
    assert.match(response.headers()['content-security-policy'], /(?:^|;\s*)script-src 'self'(?:;|$)/);
    await page.evaluate(() => document.fonts.ready);
    await finishBootFrames();
    const initial = await layout(); assert.equal(initial.accessible, phrase); assert.equal(initial.fontStyle, 'normal'); assert.equal(initial.typedStyle, 'normal');
    const logoInkLeft = initial.logo.x + initial.logo.width * 45 / 2172;
    assert.ok(Math.abs(initial.visual.x - logoInkLeft) <= 1, 'Tagline aligns with the visible logo');
    assert.ok(phrase.startsWith(initial.typed)); assert.notEqual(initial.typed, phrase, 'Actual typing must still be in progress');
    assert.ok(initial.tagline.y >= Math.max(initial.logo.bottom,initial.nav.bottom)-1,'The sentence appears below the brand and navigation'); assert.ok(initial.overflow <= 1);
    assert.equal(initial.alignment, 'start'); assert.ok(initial.tagline.bottom <= initial.header.bottom && initial.tagline.y >= initial.header.y, 'The tagline fits within the header');
    const typingBlink = await blinking(initial, phrase, 'during typing');
    await page.screenshot({ path: path.join(output, `tagline-typing-${width}.png`), fullPage: false });
    const samples = await typeUntilFinished(initial, phrase, await bootstrap(initial, phrase));
    if (width === 390) {
      assert.equal(samples.at(-1).textLines,1,'The complete narrow-screen sentence stays on one row');
      assert.equal(samples.at(-1).underline, 'none');
    }
    await idle(); await clean();
    const accessibility = await page.locator('#header-tagline').ariaSnapshot();
    assert.ok(accessibility.includes(phrase)); assert.ok(!accessibility.includes('_'));
    const expiry = await expireCursor(initial, phrase);
    await page.screenshot({ path: path.join(output, `tagline-${width}.png`), fullPage: false });
    evidence[width] = { sampleCount: samples.length, typingBlink, initial, final: samples.at(-1), expiry, accessibility, dirty: false, inLowerRow: true };
    if (width === 1146) {
      evidence.navigation = await presentationNavigation(initial);
      const previous = await page.locator('#header-tagline-label').textContent();
      await page.reload();
      await finishBootFrames();
      const second = await page.locator('#header-tagline-label').textContent(); assert.notEqual(second, previous);
      const nextInitial = await layout();
      await typeUntilFinished(nextInitial, second, await bootstrap(nextInitial, second)); await clean();
      evidence.reload = { first: previous, second, consecutiveRepeatAvoided: true };
    }
    csp.push(...await page.evaluate(() => window.qaCsp)); await context.close();
  }
  for (const [index, selectedPhrase, evidenceKey] of [
    [28, 'I don’t believe in common sense unless it has a report number.', 'reportNumberPhrase'],
    [42, newPhrase, 'newPhrase'],
  ]) {
    const context = await browser.newContext({ viewport: { width: 1146, height: 900 } });
    await instrument(context, { random: index / 55 + .001 }); // Fifty-five choices; preserve the established phrase selections.
    page = await context.newPage(); watch(page); await installPausedClock();
    await page.goto(`http://127.0.0.1:${info.port}/`); await page.evaluate(() => document.fonts.ready); await finishBootFrames();
    const initial = await layout(); assert.equal(initial.accessible, selectedPhrase);
    assert.ok(selectedPhrase.startsWith(initial.typed)); assert.notEqual(initial.typed, selectedPhrase);
    const typingBlink = await blinking(initial, selectedPhrase, 'while typing the selected phrase');
    const samples = await typeUntilFinished(initial, selectedPhrase, await bootstrap(initial, selectedPhrase));
    await idle(); await clean();
    const expiry = await expireCursor(initial, selectedPhrase);
    await page.screenshot({ path: path.join(output, `tagline-${evidenceKey}.png`), fullPage: false });
    evidence[evidenceKey] = { expected: selectedPhrase, sampleCount: samples.length, typingBlink, expiry, dirty: false };
    csp.push(...await page.evaluate(() => window.qaCsp)); await context.close();
  }
  for (const blocked of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
    await instrument(context, { blocked });
    page = await context.newPage(); const gifRequests = []; page.on('request', request => { if (new URL(request.url()).pathname === '/header-tagline-character.gif') gifRequests.push(request.url()); }); watch(page); await installPausedClock(); await page.goto(`http://127.0.0.1:${info.port}/`); await page.evaluate(() => document.fonts.ready); await finishBootFrames();
    const reduced = await layout(); assert.equal(reduced.typed, phrase); assert.equal(reduced.accessible, phrase);
    assert.equal(reduced.cursorAnimation, 'none'); assert.equal(reduced.underline,'none'); assert.notEqual(reduced.strokeSize,'100% 1px'); await bootstrap(reduced, phrase); await clean();
    const expiry = await expireCursor(reduced, phrase, { animated: false }); await clean();
    assert.deepEqual(gifRequests, [], 'Reduced-motion loading never requests an animated GIF');
    evidence[blocked ? 'blockedStorage' : 'reducedMotion'] = { fullPhraseImmediately: true, cursorAnimation: reduced.cursorAnimation, expiry, dirty: false };
    csp.push(...await page.evaluate(() => window.qaCsp));
    await context.close();
  }
  {
    const expected='CLASSIFIRE: Passive Fire Intelligence';
    const context=await browser.newContext({viewport:{width:390,height:844}});await instrument(context,{random:.999});
    await context.addInitScript(()=>{
      localStorage.setItem('ceasefire.audio.enabled','true');
      window.qaBrandSound=[];
      const play=HTMLMediaElement.prototype.play,pause=HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.play=function(){if(this.src.endsWith('/sounds/classifire.mp3')){window.qaBrandSound.push('play');return Promise.resolve();}return play.call(this);};
      HTMLMediaElement.prototype.pause=function(){if(this.src.endsWith('/sounds/classifire.mp3'))window.qaBrandSound.push('pause');return pause.call(this);};
    });
    page=await context.newPage();watch(page);await installPausedClock();await page.goto(`http://127.0.0.1:${info.port}/`);await finishBootFrames();
    const first=await layout();assert.equal(first.accessible,expected);assert.notEqual(first.typed,expected);assert.equal(first.typed.length,expected.length);
    assert.equal(first.underline,'none');
    for(let i=0;i<expected.length;i++)if(expected[i]===' ')assert.equal(first.typed[i],' ');assert.equal(await page.evaluate(()=>window.qaBrandSound.filter(event=>event==='play').length),1);
    await page.screenshot({path:path.join(output,'intelligence-scrambling-390.png')});
    await page.clock.runFor(3300);const resolving=await layout();assert.ok(resolving.typed.startsWith(expected.slice(0,4)));assert.notEqual(resolving.typed,expected);sameHeader(first,resolving);
    await page.clock.runFor(2000);const settled=await layout();assert.equal(settled.typed,expected);assert.equal(settled.cursorHidden,true);sameHeader(first,settled);
    assert.equal(settled.underline,'header-tagline-underline');
    const underline = await page.locator('#header-tagline-typed').evaluate(text => {
      const style = getComputedStyle(text);
      const animation = text.getAnimations().find(anim => anim.animationName === 'header-tagline-underline');
      const frames = animation?.effect.getKeyframes() || [];
      return {left:style.backgroundPositionX, start:frames[0]?.backgroundSize, end:frames.at(-1)?.backgroundSize};
    });
    assert.deepEqual(underline,{left:'0%', start:'0% 1px', end:'100% 1px'});
    await page.evaluate(()=>window.CeasefireI18n.setLanguage('fr'));const brandFrench=await layout();assert.equal(brandFrench.accessible,expected);
    assert.equal(await page.evaluate(()=>window.qaBrandSound.filter(event=>event==='play').length),1,'Language refresh does not replay the appearance');
    await page.clock.runFor(5050);assert.equal((await layout()).typed,expected);
    await page.evaluate(()=>window.CeasefireI18n.setLanguage('en'));await page.clock.runFor(5050);assert.equal((await layout()).typed,expected);
    await page.screenshot({path:path.join(output,'intelligence-resolved-390.png')});
    const audio=await page.request.get(`http://127.0.0.1:${info.port}/sounds/classifire.mp3`);assert.equal(audio.status(),200);
    assert.equal(crypto.createHash('sha256').update(await audio.body()).digest('hex'),assetHashes['static/sounds/classifire.mp3']);
    assert.match(audio.headers()['content-type'],/audio\/mpeg/);
    assert.equal(first.typedStyle,'normal');assert.equal(settled.prefixText,'CLASSIFIRE:');assert.equal(settled.prefixWeight,'700');assert.equal(settled.suffixWeight,'700');
    evidence.intelligence={first,resolving,settled,brandSoundPlays:1,literalInFrench:true,audioBytesVerified:true};csp.push(...await page.evaluate(()=>window.qaCsp));await context.close();
  }
  {
    const context = await browser.newContext({ viewport: { width: 1146, height: 900 } }); await instrument(context);
    page = await context.newPage(); watch(page); await installPausedClock(); await page.goto(`http://127.0.0.1:${info.port}/`); await page.evaluate(() => document.fonts.ready); await finishBootFrames();
    const initial = await layout(); assert.notEqual(initial.typed, phrase);
    await page.emulateMedia({ reducedMotion: 'reduce' }); await expect(page.locator('#header-tagline-typed')).toHaveText(phrase);
    const reduced = await layout(); assert.equal(reduced.typed, phrase); assert.equal(reduced.cursorHidden, true); sameHeader(initial, reduced);
    await page.emulateMedia({ reducedMotion: 'no-preference' }); await page.clock.runFor(10000); const restored = await layout(); assert.equal(restored.typed, phrase);
    await bootstrap(restored, phrase); await clean(); evidence.preferenceChange = { typingFinishesImmediately: true, draftsClean: true }; csp.push(...await page.evaluate(() => window.qaCsp)); await context.close();
  }
  {
    const context = await browser.newContext({viewport: {width: 1280, height: 840}, reducedMotion: 'reduce'});
    await instrument(context);
    await context.addInitScript(() => localStorage.setItem('ceasefire.ui.theme.v1', 'modern-simple'));
    page = await context.newPage(); watch(page);
    await page.goto(`http://127.0.0.1:${info.port}/`);
    const tagline = page.locator('#header-tagline'), label = tagline.locator('#header-tagline-label');
    await expect(page.locator('#main > #header-tagline')).toBeVisible();
    const original = await tagline.elementHandle();
    const initialPhrase = await label.textContent();
    await page.locator('#settings-navigation-toggle').click();
    await expect(page.locator('#view-settings')).toBeVisible();
    await expect(label).not.toHaveText(initialPhrase);
    await page.setViewportSize({width: 320, height: 840});
    const paneToggle = page.locator('#modern-pane-toggle');
    await expect(paneToggle).toHaveAttribute('aria-expanded','false');
    await expect(tagline).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect(tagline).not.toBeInViewport();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(tagline).toBeInViewport();
    await page.emulateMedia({reducedMotion: 'no-preference'});
    const typing = await tagline.evaluate(node => {
      window.CeasefireHeaderTagline.next();
      return {full: node.title, typed: node.querySelector('#header-tagline-typed').textContent,
        height: node.getBoundingClientRect().height};
    });
    assert.ok(typing.full.startsWith(typing.typed) && typing.full !== typing.typed);
    await page.emulateMedia({media: 'print'});
    await expect(tagline).toHaveText(typing.full, {useInnerText: true});
    await expect(label).toHaveCSS('position', 'static');
    await expect(tagline.locator('.header-tagline-cursor')).toBeHidden();
    assert.ok((await label.boundingBox()).width > 1, 'The complete sentence occupies visible print space during typing');
    await page.emulateMedia({media: 'screen'});
    await expect(tagline.locator('#header-tagline-typed')).toHaveText(typing.full, {timeout: 20000});
    const finished = await layout();
    assert.ok(finished.textLines > 1);
    assert.equal(finished.tagline.height, typing.height, 'The workspace stays in place as a narrow tagline finishes typing');
    const accessible = await tagline.ariaSnapshot();
    assert.equal(accessible.split(typing.full).length, 2, 'The full tagline is exposed to accessibility once');
    await page.emulateMedia({reducedMotion: 'reduce'});
    const currentPhrase = typing.full;
    for (const theme of modernThemes) {
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(tagline).toHaveCount(1);
      await expect(label).toHaveText(currentPhrase);
      await expect(tagline.locator('.header-tagline-visual')).toHaveAttribute('aria-hidden', 'true');
      for (const width of [1280, 390]) {
        await page.setViewportSize({width, height: 840});
        if (width === 390) {
          await expect(paneToggle).toHaveAttribute('aria-expanded','false');
        }
        const position = await original.evaluate(node => {
          const bounds = node.getBoundingClientRect();
          const pane = document.querySelector('.app-header').getBoundingClientRect();
          const heading = document.querySelector('#view-settings h1').getBoundingClientRect();
          return {first: document.querySelector('main').firstElementChild === node, visible: bounds.height > 0,
            besidePane: bounds.left >= pane.right, aboveHeading: bounds.bottom <= heading.top,
            fits: bounds.right <= innerWidth && node.scrollWidth <= node.clientWidth};
        });
        for (const [check, passed] of Object.entries(position)) assert.ok(passed, `${theme} at ${width}px: ${check}`);
      }
      await page.emulateMedia({media: 'print'});
      await expect(label).toBeVisible();
      await expect(tagline).toHaveText(currentPhrase, {useInnerText: true});
      await expect(tagline.locator('.header-tagline-visual')).toBeHidden();
      await page.emulateMedia({media: 'screen'});
      await page.locator('#theme-toggle').click();
    }
    await expect(page.locator('.header-status-row > #header-tagline')).toBeVisible();
    assert.ok(await original.evaluate(node => document.getElementById('header-tagline') === node));
    await page.setViewportSize({width: 320, height: 840});
    await paneToggle.click();
    await expect(paneToggle).toHaveAttribute('aria-expanded', 'false');
    await page.emulateMedia({reducedMotion: 'no-preference'});
    await page.evaluate(() => window.CeasefireHeaderTagline.next());
    const compactStart = await layout();
    assert.notEqual(compactStart.typed, compactStart.accessible);
    await expect(tagline.locator('#header-tagline-typed')).toHaveText(compactStart.accessible, {timeout: 20000});
    const compactEnd = await layout();
    sameHeader(compactStart, compactEnd);
    assert.ok(compactEnd.textLines > 1 && compactEnd.nav.bottom <= compactEnd.tagline.y);
    assert.equal(compactEnd.overflow, 0);
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect(tagline).toBeInViewport();
    assert.ok(await page.evaluate(() => window.scrollY > 0));
    csp.push(...await page.evaluate(() => window.qaCsp));
    evidence.modernThemes = {themes: modernThemes, widths: [1280, 390], sameTaglineRestored: true};
    await context.close();
  }
  assert.deepEqual(errors, []); assert.deepEqual(csp, []);
  for (const name of assets) assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex'), assetHashes[name], `${name} changed during native acceptance`);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ completed: true, fixturePort: info.port, assetHashes, evidence, bootReadiness, errors, csp,
    limits: ['Disposable browser fixture only; no live port 8765 interaction.', 'Playwright clock advances production JS typing/expiry callbacks; CSS opacity transitions are sampled in real Chromium frames.', 'All 55 exact phrases and preference-change timer cancellation are additionally verified by focused unit checks.', 'Brand clip bytes/MIME and one play invocation are verified; audible playback is not measured.'] }, null, 2));
  console.log(`Header navigation tagline browser acceptance passed: ${output}`);
})().catch(async error => {
  fs.writeFileSync(path.join(output, 'failure-evidence.json'), JSON.stringify({ completed: false, error: String(error), assetHashes, evidence, errors, csp }, null, 2));
  console.error(error); if (page && !page.isClosed()) {
    console.error('Pending requests:', [...pendingRequests.get(page)].map(request=>new URL(request.url()).pathname));
    await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {});
    fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').innerText().catch(() => ''));
    fs.writeFileSync(path.join(output, 'failure-state.json'), JSON.stringify(await page.evaluate(() => ({ desktop: window.CeasefireDesktop?.status(),
      busy: [...document.querySelectorAll('[aria-busy="true"]')].map(element => ({ id: element.id, tag: element.tagName })),
      calculators: window.CeasefireCalculators?.hasPendingOperation?.(), penetration: window.CeasefirePenetrations?.hasPendingOperation?.(),
      libraries: window.CeasefireLibraryEditor?.hasPendingOperation?.(), finished: window.qaHeaderFinished, now: performance.now() })).catch(() => ({})), null, 2));
  }
  process.exitCode = 1;
}).finally(async () => { fs.writeFileSync(path.join(output, 'server.log'), logs); if (browser) await browser.close(); server.kill(); });
