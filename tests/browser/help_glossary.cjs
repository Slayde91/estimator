const { cycleTheme, themeIds, modernThemes, themeColors } = require('./theme_navigation.cjs');
// Help and Main document access run against disposable production data only.
const { chromium, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { clickProjectControl,prepareProjectForSave} = require('./project_actions.cjs');
const root = path.resolve(__dirname, '../..'), standard = process.argv.includes('--standard');
const output = path.join(root, '.runtime/browser-qa', `help-glossary-${standard ? 'standard' : 'full'}-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, standard ? 'standard_fixture.py' : 'fixtures.py'), '--directory', output], { cwd: root, windowsHide: true });
let logs = '', browser, page;
server.stderr.on('data', chunk => { logs += chunk; });
const ready = new Promise((resolve, reject) => {
  let stdout = ''; const timer = setTimeout(() => reject(new Error(`Fixture startup timeout: ${logs}`)), 120000);
  server.stdout.on('data', chunk => { stdout += chunk; if (stdout.includes('\n')) { clearTimeout(timer); try { resolve(JSON.parse(stdout.split('\n')[0])); } catch (error) { reject(error); } } });
  server.once('error', reject); server.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture exited ${code}: ${logs}`)); });
});
const errors = [], failed = [], requests = [], csp = [], evidence = { standard, layouts: [] };
function contrast(foreground, background) {
  const luminance = value => {
    const channels = value.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
    assert.ok(channels, `Contrast requires an opaque rendered colour: ${value}`);
    const linear = channels.slice(1).map(Number).map(channel => channel / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
    return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
  };
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
async function idle() { await page.waitForFunction(() => { const s = window.CeasefireDesktop?.status(); return s?.ready && !s.busy; }); }
async function snapshot() { await idle(); return page.evaluate(() => ({
  calculators: window.CeasefireCalculators.projectSnapshot(), penetration: window.CeasefirePenetrations.projectSnapshot(),
  pricing: window.CeasefireProject.configuration(), details: window.CeasefireProject.details(),
  takeoffs: window.CeasefireTakeoffs?.projectSnapshot() || null, dirty: window.CeasefireDesktop.status().dirty,
})); }
async function theme(id) { for (let index = 0; index < themeIds.length && await page.locator('html').getAttribute('data-theme') !== id; index++) await cycleTheme(page); await expect(page.locator('html')).toHaveAttribute('data-theme', id); }
(async () => {
  const info = await ready; assert.notEqual(info.port, 8765);
  browser = await chromium.launch({ headless: true }); page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(45000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.status() >= 400) failed.push({ path: new URL(response.url()).pathname, status: response.status() }); });
  page.on('request', request => { if (!['GET', 'HEAD'].includes(request.method())) requests.push(new URL(request.url()).pathname); });
  await page.addInitScript(() => { window.qaCsp = []; document.addEventListener('securitypolicyviolation', event => window.qaCsp.push({ directive: event.effectiveDirective, blocked: event.blockedURI })); });
  await page.goto(`http://127.0.0.1:${info.port}/`); await idle();
  await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()); await idle();
  if (standard) fs.writeFileSync(path.join(output, 'dialog-mode.json'), '{}');
  await prepareProjectForSave(page);
  const save = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project/save-as');
  await clickProjectControl(page, 'Save'); assert.equal((await save).status(), 200); await idle();
  const projectFile = standard ? info.saved : info.project;
  const savedBytes = fs.readFileSync(projectFile), before = await snapshot();
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  const helpTitle = page.locator('#view-help > .page-heading');
  await expect(helpTitle.getByRole('heading', {name: 'Help', exact: true, level: 1})).toHaveCSS('color', 'rgb(255, 216, 0)');
  await expect(helpTitle.getByRole('button', {name: 'Quick Start', exact: true})).toBeVisible();
  const guide = page.locator('#view-help .help-grid');
  const glossary = page.locator('#view-help .help-glossary');
  const headings = ['Home','Contacts','Projects','Documents','Estimates','Calculators',
    ...(standard ? [] : ['Takeoffs']), 'Libraries','Scheduler','Settings'];
  await expect(guide.getByRole('heading', {level:2})).toHaveText(headings);
  await page.evaluate(() => window.ClassifireDashboardResume?.flush());
  const requestCount = requests.length;
  if (standard) {
    await expect(glossary).toHaveCount(0);
  } else {
    const disclosure = glossary.locator('summary');
    await expect(disclosure).toHaveText('Takeoffs button legend');
    await disclosure.focus();
    await disclosure.press('Enter');
    const search = glossary.getByRole('searchbox');
    const category = glossary.getByRole('combobox');
    const visibleRows = glossary.locator('.help-glossary-entry:visible');
    evidence.entries = await visibleRows.count();
    assert.ok(evidence.entries > 0);
    await search.fill('Shift+A');
    await expect(visibleRows).toHaveCount(1);
    await expect(visibleRows).toHaveAttribute('data-glossary-name','Trace surface');
    await search.fill('');
    await category.selectOption('Drawing view');
    await expect(visibleRows.filter({hasText:'Fit page'})).toHaveCount(1);
    await search.fill('<script>');
    await expect(visibleRows).toHaveCount(0);
    await expect(glossary.getByRole('status')).toContainText('No matching controls');
    await glossary.getByRole('button', {name:'Clear search',exact:true}).click();
    await expect(search).toBeFocused();
    await expect(visibleRows).toHaveCount(evidence.entries);
    await disclosure.click();
    await expect(search).toBeHidden();
  }
  assert.deepEqual(await snapshot(), before, 'Help filtering changes no calculator, price, project or Takeoff draft'); assert.equal(requests.length, requestCount, 'Glossary controls make no mutation requests');
  const menu = page.locator('#firestopping-document-actions'), toggle = page.locator('[aria-controls="firestopping-document-actions"]'), summary = menu.locator('#download-quote-pdf');
  for (const themeId of ['ceasefire', 'midnight', 'ocean', ...modernThemes]) {
    await theme(themeId);
    for (const width of [1440, 825, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${themeId}/${width}: Help stays within viewport`);
      await page.getByRole('button', { name: 'Estimates', exact: true }).click(); await idle();
      // Main navigation and Document are separate disclosures. Leave the
      // header menu before the keyboard-only Document journey below.
      await page.locator('#estimate-navigation-toggle').press('Escape'); await page.mouse.move(0, 0);
      await expect(page.locator('#estimate-navigation-menu')).toBeHidden();
      const menuRequestCount = requests.length;
      await toggle.focus(); await toggle.press('ArrowDown'); await expect(summary).toBeFocused(); await expect(summary).toHaveAccessibleName('Breakdown');
      await expect(menu.getByRole('button')).toHaveCount(4); await expect(summary.locator('span').last()).toHaveText('Breakdown');
      for (const label of ['Quote', 'Full Schedule', 'Full Product Summary']) await expect(menu.getByRole('button', { name: label, exact: true })).toBeVisible();
      const styles = await menu.locator('.calculator-document-action').evaluateAll(actions => actions.map(el => { const s = getComputedStyle(el); return { color: s.color, background: s.backgroundColor }; }));
      assert.deepEqual(styles[0], styles[1], 'Breakdown shares the existing menu-entry presentation');
      const expectedBackground=themeId==='ceasefire'?'rgb(21, 26, 33)':(await themeColors(page,['theme-button']))['theme-button'];
      assert.equal(styles[0].background,expectedBackground,`${themeId}/${width}: Document uses the selected palette`);
      for (const style of styles) assert.ok(contrast(style.color, style.background) >= 4.5, `${themeId}/${width}: every Document entry remains readable`);
      const bounds = await menu.boundingBox(); assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= width + 1, `${themeId}/${width}: Document stays within viewport`);
      if (width === 390) await menu.screenshot({ path: path.join(output, `${themeId}-summary-menu.png`) });
      await page.keyboard.press('End'); await expect(menu.getByRole('button').last()).toBeFocused(); await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); await expect(toggle).toBeFocused();
      assert.equal(requests.length, menuRequestCount, 'Opening and navigating Document requests no calculation or mutation');
      await page.getByRole('button', { name: 'Help', exact: true }).click(); await expect(guide).toBeVisible();
      await page.screenshot({ path: path.join(output, `${themeId}-${width}.png`) }); evidence.layouts.push({ theme: themeId, width, summaryEntry: styles[0] });
    }
  }
  assert.deepEqual(await snapshot(), before);
  const navigationRequests = requests.slice(requestCount);
  assert.ok(navigationRequests.every(route => route === '/api/penetration/calculate'), 'Repeated Main navigation uses only its existing read-only Firestopping calculation');
  evidence.navigationCalculations = navigationRequests.length;
  await page.getByRole('button', { name: 'Estimates', exact: true }).click(); await idle();
  await page.locator('#estimate-navigation-toggle').press('Escape'); await page.mouse.move(0, 0);
  await expect(page.locator('#estimate-navigation-menu')).toBeHidden(); await toggle.click();
  const download = page.waitForResponse(response => response.request().method() === 'POST' && (/^\/api\/quote-report$/.test(new URL(response.url()).pathname) || /^\/api\/quotes\/[^/]+\/report\.pdf$/.test(new URL(response.url()).pathname)));
  await summary.click(); const response = await download; assert.equal(response.status(), 200); const file = await response.json();
  assert.equal(file.saved, true); assert.equal(file.destination, 'project');
  const relative = path.relative(output, file.path); assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative));
  assert.equal(fs.readFileSync(file.path).subarray(0, 5).toString(), '%PDF-'); await idle(); await expect(menu).toBeHidden(); await expect(summary).toHaveAttribute('aria-label', 'Breakdown');
  // A confirmed document write now runs the real project Save. Only its retained
  // document revision changes; drafts, pricing and all other saved inputs stay exact.
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  assert.equal(await page.evaluate(() => window.CeasefireDocumentation.hasProjectChanges()), false);
  assert.deepEqual(await snapshot(), before, 'Summary export automatically saves its revision while preserving drafts and pricing');
  const savedBefore=JSON.parse(savedBytes), savedAfter=JSON.parse(fs.readFileSync(projectFile));
  assert.deepEqual({...savedAfter,documentation:savedBefore.documentation},savedBefore,'Automatic Save preserves every other saved project input');
  assert.equal(savedAfter.documentation.project_id,savedBefore.documentation.project_id);
  assert.equal(savedAfter.documentation.companion_folder,savedBefore.documentation.companion_folder);
  assert.equal(savedAfter.documentation.revision_count,savedBefore.documentation.revision_count+1);
  assert.notEqual(savedAfter.documentation.manifest_sha256,savedBefore.documentation.manifest_sha256);
  evidence.summaryExport = { endpoint: new URL(response.url()).pathname, filename: file.filename, pdf: true };
  csp.push(...await page.evaluate(() => window.qaCsp)); assert.deepEqual(errors, []); assert.deepEqual(failed, []); assert.deepEqual(csp, []);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ completed: true, ...evidence, errors, failed, csp, draftsUnchanged: true, savedInputsUnchanged: true, documentRevisionAutomaticallySaved: true }, null, 2));
  console.log(`PASS ${standard ? 'Standard' : 'Full'} Help glossary: ${evidence.entries || 0} legend entries, search/keyboard, 15 theme layouts and real Main Breakdown export; drafts and saved inputs unchanged, document revision automatically saved. Evidence: ${output}`);
})().catch(async error => { console.error(error); console.error(logs.slice(-4000)); if (page) await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {}); process.exitCode = 1;
}).finally(async () => { fs.writeFileSync(path.join(output, 'server.log'), logs); if (browser) await browser.close(); server.kill(); });
