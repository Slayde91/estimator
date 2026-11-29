const { waitForTakeoffDownload, ensureSavedProject } = require('./native_download_helpers.cjs');
const { cycleTheme, themeIds, modernThemes, themeColors } = require('./theme_navigation.cjs');
const { chooseTakeoff } = require('./section_navigation.cjs');
const { clickInspectorAdd } = require('./parent_controls_helpers.cjs');
const { chooseNewDefect } = require('./physical_dialogs.cjs');
// Native Defect annotation/callout gestures on a disposable, cropped PDF.
const { chromium, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { renderDrawing } = require('./viewer_helpers.cjs');
const { clickProjectControl, prepareProjectForSave } = require('./project_actions.cjs');
const root = path.resolve(__dirname, '../..'), output = path.join(root, '.runtime/browser-qa', `defect-callouts-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output], { cwd: root, windowsHide: true });
let browser, page, logs = '', current, id;
server.stderr.on('data', value => { logs += value; });
const ready = new Promise((resolve, reject) => {
  let text = ''; const timer = setTimeout(() => reject(new Error(`Fixture startup timeout: ${logs}`)), 120000);
  server.stdout.on('data', value => { text += value; if (text.includes('\n')) { clearTimeout(timer); try { resolve(JSON.parse(text.split('\n')[0])); } catch (error) { reject(error); } } });
  server.once('error', error => { clearTimeout(timer); reject(error); });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture exited ${code}: ${logs}`)); });
});
const errors = [], requests = [], evidence = {};
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const themeSourcePaths = ['static/styles.css','static/theme.css','static/takeoffs.css','static/takeoffs.js','static/icons/takeoff-set-default.png','tests/browser/defect_callouts.cjs'];
const themeSourceHashes = () => Object.fromEntries(themeSourcePaths.map(name => [name,hash(path.join(root,name))]));
const themeSourcesBefore = themeSourceHashes();
const details = () => page.getByRole('complementary', { name: 'Item Details', exact: true });
const callout = () => page.locator(`.takeoff-physical-callout[data-physical-id="${id}"]`);
const marker = () => page.locator(`.takeoff-physical-marker-hit[data-physical-id="${id}"]`);
const frame = () => callout().locator('.takeoff-physical-callout-frame');
async function idle() { await expect(page.locator('#takeoffs-workspace')).not.toHaveAttribute('aria-busy', 'true'); await expect(page.locator('.takeoff-physical-register')).not.toHaveAttribute('aria-busy', 'true'); }
async function snapshot() { await idle(); await expect.poll(async () => { try { current = await page.evaluate(() => window.CeasefireTakeoffs.projectSnapshot()); return true; } catch { return false; } }).toBe(true); return current; }
async function response(action, suffix) { const pending = page.waitForResponse(reply => new URL(reply.url()).pathname.endsWith(suffix)); pending.catch(() => {}); await action(); const reply = await pending, value = await reply.json(); assert.equal(reply.status(), 200, JSON.stringify(value)); if (!suffix.endsWith('/preview')) await idle(); return value; }
async function dialog(title, fields, action) {
  const modal = page.getByRole('dialog'); await expect(modal.getByRole('heading', { name: title, exact: true })).toBeVisible();
  for (const [label, value] of Object.entries(fields)) { const control = modal.getByLabel(label, { exact: true }); if (await control.evaluate(el => el.tagName) === 'SELECT') await control.selectOption(String(value)); else await control.fill(String(value)); }
  await modal.getByRole('button', { name: action, exact: true }).click();
}
async function fit() { await renderDrawing(page, () => page.getByRole('button', { name: 'Fit page', exact: true }).click(), 3); }
async function sourcePoint([x, y]) {
  const overlay = page.locator('.takeoff-overlay'); await overlay.scrollIntoViewIfNeeded();
  await overlay.evaluate(el => { const header = document.querySelector('header').getBoundingClientRect(); window.scrollBy(0, el.getBoundingClientRect().top - header.bottom - 12); });
  const box = await overlay.boundingBox(), point = [box.x + (y - 30) / 540 * box.width, box.y + (x - 20) / 780 * box.height];
  assert.equal(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.takeoff-overlay'), point), true); return point;
}
async function drag(target, dx, dy) {
  await target.scrollIntoViewIfNeeded(); const box = await target.boundingBox(); assert.ok(box);
  const start = [box.x + box.width / 2, box.y + box.height / 2];
  assert.equal(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.takeoff-physical-callout,.takeoff-physical-marker-hit,.takeoff-physical-callout-handle'), start), true, 'Native gesture reaches its callout or annotation');
  await page.mouse.move(...start); await page.mouse.down(); await page.mouse.move(start[0] + dx, start[1] + dy, { steps: 6 }); await page.mouse.up(); await snapshot();
}
async function textFits() {
  const value = await callout().evaluate(el => { const rect = el.querySelector('rect'), box = el.querySelector('text').getBBox(); const x = +rect.getAttribute('x'), y = +rect.getAttribute('y'), width = +rect.getAttribute('width'), height = +rect.getAttribute('height'); return { fits: box.x >= x && box.y >= y && box.x + box.width <= x + width && box.y + box.height <= y + height, lines: el.querySelectorAll('tspan').length, width, height }; });
  assert.equal(value.fits, true, 'Actual SVG text fits the framed callout'); assert.ok(value.lines >= 2); return value;
}
async function physicalThemeLabels(kind) {
  const labels = kind === 'Marker' ? ['Line Colour','Line Width','Fill Colour','Opacity','Marker Size','Fill Enabled','Line Enabled'] : ['Line Colour','Line Width','Fill Colour','Opacity','Font Colour','Fill Enabled','Line Enabled'];
  const draftBefore = structuredClone(await snapshot()), calculatorsBefore = await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()), requestCount = requests.length;
  const initialTheme = await page.locator('html').getAttribute('data-theme'), results = [];
  async function setTheme(theme) { for(let attempt=0;attempt<themeIds.length && await page.locator('html').getAttribute('data-theme')!==theme;attempt++) await cycleTheme(page); await expect(page.locator('html')).toHaveAttribute('data-theme',theme); }
  for(const theme of ['ceasefire','midnight','ocean',...modernThemes]) {
    await setTheme(theme); await expect(details().getByRole('heading',{name:`${kind} Settings`,exact:true})).toBeVisible();
    assert.deepEqual(await details().locator('.takeoff-settings-fields .field>span:first-child').allTextContents(),labels);
    const appearanceLayout = await require('./appearance_layout_helpers.cjs').assertAppearanceLayout(details());
    for(const label of labels) await expect(details().getByLabel(label,{exact:true})).toBeVisible();
    const colours = await details().locator('.takeoff-settings-fields .field>span:first-child,.takeoff-settings-fields>h3').evaluateAll(elements => elements.map(el => {
      const css=getComputedStyle(el);let parent=el,background='';while(parent){const value=getComputedStyle(parent).backgroundColor;if(value!=='rgba(0, 0, 0, 0)' && value!=='transparent'){background=value;break;}parent=parent.parentElement;}
      const channels=value=>value.match(/[\d.]+/g).slice(0,3).map(Number), luminance=value=>channels(value).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4;}).reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0), fg=luminance(css.color),bg=luminance(background);
      return {label:el.textContent,color:css.color,background,contrast:(Math.max(fg,bg)+.05)/(Math.min(fg,bg)+.05)};
    }));
    const labelInk=theme==='ceasefire'?'rgb(255, 255, 255)':(await themeColors(page,['ink'])).ink;
    for(const value of colours){assert.equal(value.color,labelInk,`${theme} ${kind} ${value.label}`);assert.ok(value.contrast>=4.5,`${theme} ${kind} ${value.label}: ${value.contrast}`);}
    if(kind==='Callout') {
      const icon=details().getByRole('button',{name:'Set as default',exact:true}).locator('.takeoff-default-icon');
      assert.ok((await icon.evaluate(el=>getComputedStyle(el).maskImage)).includes('takeoff-set-default.png'));
    }
    const screenshot=path.join(output,`physical-${kind.toLowerCase()}-${theme}.png`);await details().screenshot({path:screenshot});results.push({theme,kind,appearanceLayout,colours,screenshot});
  }
  await setTheme(initialTheme);assert.deepEqual(await snapshot(),draftBefore);assert.deepEqual(await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()),calculatorsBefore);assert.equal(requests.length,requestCount,'Theme checks do not mutate physical records');
  evidence[`${kind.toLowerCase()}SettingsThemes`] = results;
}
(async () => {
  const info = await ready; assert.notEqual(info.port, 8765); const sourceHash = hash(info.fixture);
  browser = await chromium.launch({ headless: true }); page = await browser.newPage({ viewport: { width: 1146, height: 900 } }); page.setDefaultTimeout(30000);
  page.on('pageerror', error => errors.push(error.message)); page.on('request', request => { if (/\/physical\/(preview|apply)$/.test(request.url())) requests.push({ endpoint: new URL(request.url()).pathname, body: request.postDataJSON() }); });
  await page.goto(`http://127.0.0.1:${info.port}/`);await ensureSavedProject(page); await page.waitForFunction(() => { const value = window.CeasefireDesktop?.status(); return value?.ready && !value.busy; });
  await page.getByRole('button', { name: 'Takeoffs', exact: true }).click(); await renderDrawing(page, () => page.locator('#takeoff-upload').setInputFiles(info.fixture), 1);
  await renderDrawing(page, async () => { await page.getByLabel('Page number', { exact: true }).fill('3'); await page.getByLabel('Page number', { exact: true }).press('Tab'); }, 3);
  const calculators = await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot());
  await chooseTakeoff(page, 'PENETRATIONS'); await idle(); await fit();
  await page.getByRole('button', { name: 'Call-out', exact: true }).click(); await page.mouse.click(...await sourcePoint([350.123456789, 280.987654321]));
  await chooseNewDefect(page);
  const preview = await response(() => dialog('Add Defect', { 'Defect Ref.': 'FRAMED-DEFECT', Location: 'Level 3', FRL: '-/60/60' }, 'Preview new draft'), '/physical/preview');
  await response(() => dialog('Create one draft defect?', {}, 'Apply draft change'), '/physical/apply'); id = preview.changed_ids[0];
  await snapshot(); const original = structuredClone(current.physical.defects[0]), source = original.evidence[0];
  assert.equal(original.annotation.document_sha256, sourceHash); assert.equal(original.annotation.page, 3); assert.equal(original.marker, undefined); assert.equal(original.quantity, undefined);
  assert.equal(original.annotation.appearance.marker_size,10);
  await expect(details().getByLabel('Marker Size',{exact:true})).toHaveValue('10');
  assert.deepEqual(await details().locator('.takeoff-settings-fields .field>span').allTextContents(),['Line Colour','Line Width','Fill Colour','Opacity','Marker Size','Fill Enabled','Line Enabled']);
  assert.equal(await details().evaluate(el=>el.firstElementChild.getAttribute('aria-label')),'Marker Settings');
  assert.ok(await details().getByLabel('Line Colour',{exact:true}).evaluate(el=>el.getBoundingClientRect().height>=40));
  await physicalThemeLabels('Marker');
  assert.deepEqual(original.annotation.point, JSON.parse(source.note.match(/PDF point (\[[^\]]+\])/)[1])); assert.equal(current.physical.barriers.length, 0); assert.equal(current.physical.services.length, 0);
  await expect(callout()).toContainText('D-0001'); await expect(callout()).toContainText('FRAMED-DEFECT'); await expect(callout()).toContainText('0 substrates · 0 services');
  await expect(page.locator('.takeoff-overlay .takeoff-label')).toHaveCount(0); evidence.initialFrame = await textFits();
  await expect(frame()).toHaveAttribute('stroke','#FF3300'); await expect(frame()).toHaveAttribute('fill','#FFDD33'); await expect(frame()).toHaveAttribute('fill-opacity','0.75');
  const beforeHide=structuredClone(current),hide=page.locator(`tr[data-physical-id="${id}"]`).getByRole('checkbox',{name:/^Hide /});
  await hide.check(); await expect(callout()).toHaveCount(0); await expect(marker()).toHaveCount(0);
  const exportRequest=page.waitForRequest(request=>request.url().endsWith('/export/marked-pdf')),hiddenDownload=waitForTakeoffDownload(page);
  await page.evaluate(() => window.CeasefireTakeoffs.downloadDrawing()); assert.deepEqual((await exportRequest).postDataJSON().item_ids,[]); await(await hiddenDownload).saveAs(path.join(output,'hidden-defect.pdf'));
  const afterHiddenExport=await snapshot();
  const {companion_folder:companionFolder,...afterHiddenDraft}=afterHiddenExport;
  const {companion_folder:beforeCompanion,...beforeHiddenDraft}=beforeHide;
  assert.deepEqual(afterHiddenDraft,beforeHiddenDraft,'Hiding and exporting preserves every takeoff draft field');
  assert.match(companionFolder,/^\.ceasefire-evidence\/[0-9a-f-]+$/);
  if(beforeCompanion)assert.equal(companionFolder,beforeCompanion);
  assert.ok(fs.statSync(path.resolve(path.dirname(info.project),companionFolder)).isDirectory(),'First export creates its project-owned evidence directory');
  assert.equal(JSON.parse(fs.readFileSync(info.project,'utf8')).takeoffs.companion_folder,companionFolder,'Automatic Save persists the exact evidence directory');
  await hide.uncheck(); await expect(callout()).toBeVisible(); evidence.hidePresentationAndPdfOnly=true;
  await page.getByRole('button', { name: 'Close Item Details', exact: true }).click(); await expect(details()).not.toBeVisible(); await fit();
  await callout().press('Enter'); await expect(details()).not.toBeVisible(); await expect(page.locator('.takeoff-physical-callout-handle')).toHaveCount(4);
  await marker().press('Enter'); await expect(details()).toBeVisible(); await callout().press(' '); await expect(details()).toBeVisible(); await marker().press('Control+Enter'); await expect(details()).not.toBeVisible(); await fit();
  evidence.calloutSelectsMarkerKeyboardOpensModifierDeselects = true;
  await callout().press('Enter'); const firstPoint = structuredClone((await snapshot()).physical.defects[0].annotation.point);
  await drag(callout(), 24, 18); await expect(details()).not.toBeVisible(); assert.deepEqual(current.physical.defects[0].annotation.point, firstPoint); assert.ok(current.physical.defects[0].annotation.callout);
  const moved = structuredClone(current.physical.defects[0].annotation.callout); evidence.resizes = [];
  for (const corner of ['nw', 'ne', 'sw', 'se']) { await drag(page.locator(`.takeoff-physical-callout-handle[data-corner="${corner}"]`), corner.includes('w') ? -8 : 8, corner.includes('n') ? -6 : 6); assert.deepEqual(current.physical.defects[0].annotation.point, firstPoint); evidence.resizes.push({ corner, layout: structuredClone(current.physical.defects[0].annotation.callout), text: await textFits() }); }
  assert.notDeepEqual(current.physical.defects[0].annotation.callout, moved); await drag(marker(), 18, 14); await expect(details()).not.toBeVisible(); assert.notDeepEqual(current.physical.defects[0].annotation.point, firstPoint);
  await page.waitForTimeout(550); await marker().dblclick({ delay: 100 }); await expect(details()).toBeVisible();
  assert.deepEqual(current.physical.defects[0].evidence, original.evidence); assert.deepEqual(current.physical.defects[0].fields, original.fields); assert.equal(current.physical.barriers.length, 0); assert.equal(current.physical.services.length, 0); evidence.markerMovePreservesEvidence = true;
  await details().getByLabel('Defect Ref.', { exact: true }).fill('UPDATED-FRAMED-DEFECT'); await details().getByLabel('Defect Ref.', { exact: true }).press('Tab'); await expect(callout()).toContainText('UPDATED-FRAMED-DEFECT'); await snapshot(); await textFits();
  await page.getByRole('button', { name: 'Close Item Details', exact: true }).click(); await fit(); const savedGraph = structuredClone((await snapshot()).physical);
  const download = waitForTakeoffDownload(page); await page.evaluate(() => window.CeasefireTakeoffs.downloadDrawing()); const pdf = await download; await pdf.saveAs(path.join(output, 'defect-callout.pdf')); assert.ok(fs.statSync(path.join(output, 'defect-callout.pdf')).size > 1000); assert.deepEqual((await snapshot()).physical, savedGraph);
  await response(() => clickProjectControl(page, 'Save'), '/api/project/save'); const saved = JSON.parse(fs.readFileSync(info.project, 'utf8')); assert.deepEqual(saved.takeoffs.physical, savedGraph);
  // Reopen retains the old canvas while its new worker reads the PDF. Delay
  // that read and its render-proof reply independently so navigation must wait
  // for both, rather than editing a page field an older render can replace.
  const reopened = { delayedSource: false, delayedProof: false, proofReleased: false };
  const sourceRoute = /\/api\/takeoffs\/sessions\/[^/]+\/documents\/[^/]+\/file$/;
  const proofRoute = /\/api\/takeoffs\/sessions\/[^/]+\/commands$/;
  const sourcePending = page.waitForRequest(sourceRoute); sourcePending.catch(() => {});
  const delaySource = async route => {
    reopened.delayedSource = true;
    await new Promise(resolve => setTimeout(resolve, 250)); await route.continue();
  };
  const delayProof = async route => {
    const command = route.request().postDataJSON();
    if (command.op !== 'record_render' || command.page !== 1) return route.continue();
    reopened.delayedProof = true;
    const reply = await route.fetch();
    await new Promise(resolve => setTimeout(resolve, 250)); reopened.proofReleased = true;
    await route.fulfill({ response: reply });
  };
  await page.route(sourceRoute, delaySource); await page.route(proofRoute, delayProof);
  await response(() => clickProjectControl(page, 'Load'), '/api/project/open'); await page.getByRole('dialog').getByRole('button', { name: 'Load Project', exact: true }).click(); await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  await page.getByRole('button', { name: 'Takeoffs', exact: true }).click(); await chooseTakeoff(page, 'PENETRATIONS'); assert.deepEqual((await snapshot()).physical, savedGraph); assert.deepEqual(await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()), calculators);
  await sourcePending;
  await renderDrawing(page, async () => {
    assert.equal(reopened.proofReleased, true, 'Page navigation starts after the reopened source and render proof settle');
    await page.getByLabel('Page number', { exact: true }).fill('3'); await page.getByLabel('Page number', { exact: true }).press('Tab');
  }, 3);
  await page.unroute(sourceRoute, delaySource); await page.unroute(proofRoute, delayProof);
  assert.deepEqual(reopened, { delayedSource: true, delayedProof: true, proofReleased: true });
  evidence.delayedReopenSourceAndProofSettled = reopened;
  await fit(); await expect(callout()).toContainText('UPDATED-FRAMED-DEFECT'); await textFits(); evidence.saveReopenAndPdf = true;
  for (const width of [1146, 764]) { await page.setViewportSize({ width, height: 900 }); await fit(); await callout().scrollIntoViewIfNeeded(); await textFits(); await page.screenshot({ path: path.join(output, `defect-callout-${width}.png`) }); }
  await page.setViewportSize({ width: 1146, height: 900 }); await fit(); await page.waitForTimeout(550); await marker().dblclick({ delay: 100 }); await expect(details()).toBeVisible();
  const annotationBeforeLinks = structuredClone((await snapshot()).physical.defects[0].annotation);
  await page.locator(`tr[data-physical-id="${id}"]`).getByRole('button', { name: 'Add barrier to D-0001', exact: true }).click();
  const barrier = await response(() => dialog('Create draft barrier', { Substrate: 'Concrete/masonry wall' }, 'Preview new draft'), '/physical/preview');
  await response(() => dialog('Create one draft barrier?', {}, 'Apply draft change'), '/physical/apply');
  await clickInspectorAdd(details(), 'Add service in Item Details');
  const service = await response(() => dialog('Create draft service', { Category: 'HVAC & Mechanical', 'Service type': 'Pair Coils', 'Explicit service quantity': 2 }, 'Preview new draft'), '/physical/preview');
  await response(() => dialog('Create one draft service?', {}, 'Apply draft change'), '/physical/apply');
  await snapshot(); for (const value of ['B-0001 · Concrete/masonry wall', 'S-0001 · 2 × · HVAC & Mechanical · Pair Coils']) await expect(callout()).toContainText(value);
  assert.equal(current.physical.barriers.find(value => value.id === barrier.changed_ids[0]).defect_id, id);
  assert.equal(current.physical.services.find(value => value.id === service.changed_ids[0]).barrier_id, barrier.changed_ids[0]);
  assert.equal(current.physical.services[0].quantity, 2); assert.deepEqual(current.physical.defects[0].annotation, annotationBeforeLinks);
  await textFits(); await page.screenshot({ path: path.join(output, 'defect-linked-values.png') }); evidence.linkedValuesDisplayed = true;
  await page.waitForTimeout(550); await callout().dblclick({ delay: 100 }); await expect(details()).toBeVisible();
  await expect(details()).toContainText('Callout Settings'); await expect(details()).not.toContainText('Automatic callout'); await expect(details()).not.toContainText('SOURCE ASSOCIATIONS');
  await physicalThemeLabels('Callout');
  await response(async () => { await details().getByLabel('Font Colour', { exact: true }).fill('#008000'); await details().getByLabel('Font Colour', { exact: true }).press('Tab'); }, '/physical/apply');
  await response(async () => { await details().getByLabel('Fill Colour', { exact: true }).fill('#fff1dd'); await details().getByLabel('Fill Colour', { exact: true }).press('Tab'); }, '/physical/apply');
  await snapshot(); const calloutAppearance = structuredClone(current.physical.defects[0].annotation.callout.appearance);
  assert.equal(calloutAppearance.font_color, '#008000'); assert.equal(calloutAppearance.fill_color, '#fff1dd'); assert.deepEqual(current.physical.defects[0].annotation.appearance, {marker_size:10});
  await page.getByRole('button', { name: 'Close Item Details', exact: true }).click(); await fit(); await page.waitForTimeout(550); await marker().dblclick({ delay: 100 });
  await expect(details()).toContainText('Marker Settings'); await expect(details().getByLabel('Font Colour', { exact: true })).toHaveCount(0);
  await response(async () => { await details().getByLabel('Line Colour', { exact: true }).fill('#a020f0'); await details().getByLabel('Line Colour', { exact: true }).press('Tab'); }, '/physical/apply');
  await snapshot(); assert.equal(current.physical.defects[0].annotation.appearance.stroke_color, '#a020f0'); assert.deepEqual(current.physical.defects[0].annotation.callout.appearance, calloutAppearance);
  await page.getByRole('button', { name: 'Close Item Details', exact: true }).click(); await fit(); await callout().click(); await page.locator('.takeoff-viewport').press('Control+c');
  await page.mouse.move(...await sourcePoint([430, 320]));
  await response(() => page.locator('.takeoff-viewport').press('Control+v'), '/physical/preview');
  const pasted = await response(() => dialog('Copy callout and linked physical records?', {}, 'Apply draft change'), '/physical/apply');
  await snapshot(); const copiedDefect = current.physical.defects.find(value => value.id !== id), copiedBarrier = current.physical.barriers.find(value => value.defect_id === copiedDefect.id), copiedService = current.physical.services.find(value => value.barrier_id === copiedBarrier.id);
  assert.equal(copiedDefect.display_id, 'D-0002'); assert.equal(copiedBarrier.display_id, 'B-0002'); assert.equal(copiedService.display_id, 'S-0002'); assert.equal(copiedService.quantity, 2); assert.equal(copiedDefect.copied_from.entity_id, id);
  assert.notEqual(copiedDefect.id, id); assert.notEqual(copiedBarrier.id, barrier.changed_ids[0]); assert.notEqual(copiedService.id, service.changed_ids[0]);
  const copiedCallout = page.locator(`.takeoff-physical-callout[data-physical-id="${copiedDefect.id}"]`); await expect(copiedCallout).toContainText('S-0002 · 2 × · HVAC & Mechanical · Pair Coils');
  await copiedCallout.click({ button: 'right' }); await expect(page.getByRole('menuitem', { name: 'Delete', exact: true })).toBeVisible();
  await response(() => page.getByRole('menuitem', { name: 'Delete', exact: true }).click(), '/physical/preview');
  await response(() => dialog('Delete this record and its linked barriers/services?', {}, 'Apply draft change'), '/physical/apply');
  await snapshot(); for (const entity of [copiedDefect, copiedBarrier, copiedService]) { const record = [...current.physical.defects, ...current.physical.barriers, ...current.physical.services].find(value => value.id === entity.id); assert.equal(record.deleted, true); assert.deepEqual(record.evidence, entity.evidence); }
  assert.equal(current.physical.defects.find(value => value.id === id).deleted, false); assert.deepEqual(await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()), calculators);
  evidence.independentStylesCopyCascade = { created: pasted.changed_ids, retainedTombstones: 3 };
  assert.equal(hash(info.fixture), sourceHash); assert.deepEqual(errors, []); evidence.annotation = savedGraph.defects[0].annotation; evidence.sourceUnchanged = true;
  assert.deepEqual(themeSourceHashes(),themeSourcesBefore,'Physical theme source and original gear are unchanged during the journey');
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ completed: true, disposablePort: info.port, evidence, requests, errors, themeSourceHashes:themeSourcesBefore }, null, 2)); console.log(`Defect callout acceptance passed: ${output}`);
})().catch(async error => { console.error(error); console.error(logs.slice(-2500)); if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').innerText().catch(() => '')); } fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ completed: false, evidence, requests, errors, error: String(error) }, null, 2)); process.exitCode = 1; }).finally(async () => { fs.writeFileSync(path.join(output, 'server.log'), logs); await browser?.close(); server.kill(); });
