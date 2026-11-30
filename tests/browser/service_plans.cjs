const { waitForTakeoffDownload, ensureSavedProject } = require('./native_download_helpers.cjs');
const { chooseTakeoff, takeoffChoice } = require('./section_navigation.cjs');
const { clickProjectControl, prepareProjectForSave } = require('./project_actions.cjs');
const { chooseNewPhysicalItem, startDefect } = require('./physical_dialogs.cjs');
const { renderDrawing } = require('./viewer_helpers.cjs');
const { assertParentControls, clickInspectorAdd } = require('./parent_controls_helpers.cjs');
const { assertReadableControl } = require('./physical_tools_helpers.cjs');
// Real penetration sub-tabs, barrier markers and project round trips. Every
// source, database and native-dialog save target belongs to this fixture.
const { chromium, expect } = require('@playwright/test');
const { spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const output = process.env.CEASEFIRE_BROWSER_OUTPUT || path.join(root, '.runtime/browser-qa', `service-plans-${Date.now()}`);
const python = process.env.CEASEFIRE_PYTHON || 'python';
fs.mkdirSync(output, { recursive: true });
const server = spawn(python, [path.join(__dirname, 'fixtures.py'), '--directory', output, '--sample-reference-library'], { cwd: root, windowsHide: true });
let browser, page, logs = '', origin, state;
server.stderr.on('data', chunk => { logs += chunk; });
const ready = new Promise((resolve, reject) => {
  let stdout = ''; const timer = setTimeout(() => reject(new Error(`Startup timeout: ${logs}`)), 120000);
  server.stdout.on('data', chunk => {
    stdout += chunk;
    if (stdout.includes('\n')) { clearTimeout(timer); try { resolve(JSON.parse(stdout.split('\n')[0])); } catch (error) { reject(error); } }
  });
  server.once('error', error => { clearTimeout(timer); reject(error); });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Server exited ${code}: ${logs}`)); });
});
const errors = [], caughtErrors = [], previews = [], evidence = {};
const details = () => page.getByRole('complementary', { name: 'Item Details', exact: true });
const row = id => page.locator(`tr[data-physical-id="${id}"]`);
const marker = id => page.locator(`.takeoff-physical-marker-hit[data-physical-id="${id}"]`);
const callout = id => page.locator(`.takeoff-physical-callout[data-physical-id="${id}"]`);
const graph = scope => state[scope === 'service_plans' ? 'service_plans' : 'physical'];
const entity = (id, scope = 'service_plans') => ['defects', 'barriers', 'services'].flatMap(kind => graph(scope)?.[kind] || []).find(value => value.id === id);
const sha = filename => createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
const sourcePoint = event => [20 + (event.y - event.box.y) / event.box.height * 780, 30 + (event.x - event.box.x) / event.box.width * 540];
async function summaryContains(id, text) {
  // SVG tspans are separate rendered lines; textContent joins their endpoints
  // without whitespace even though the PDF user sees separate words.
  await expect.poll(async () => (await callout(id).locator('tspan').allTextContents()).join(' ')).toContain(text);
}
async function idle() {
  await expect(page.locator('#takeoffs-workspace')).not.toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('.takeoff-physical-register')).not.toHaveAttribute('aria-busy', 'true');
}
async function snapshot() {
  await idle(); let value;
  await expect.poll(async () => { try { value = await page.evaluate(() => window.CeasefireTakeoffs.projectSnapshot()); return true; } catch { return false; } }).toBe(true);
  state = value; return value;
}
async function response(action, suffix) {
  const pending = page.waitForResponse(reply => new URL(reply.url()).pathname.endsWith(suffix)); pending.catch(() => {});
  await action(); const reply = await pending, body = await reply.json(); assert.equal(reply.status(), 200, JSON.stringify(body)); return body;
}
async function renderedPage(action, number, detectScale = false) {
  const pending = [page.waitForResponse(reply => reply.url().endsWith('/commands') && reply.request().postDataJSON()?.op === 'record_render' && reply.request().postDataJSON()?.page === number)];
  if (detectScale) pending.push(page.waitForResponse(reply => reply.url().endsWith('/auto-calibrate') && reply.request().postDataJSON()?.page === number));
  pending.forEach(value => value.catch(() => {})); await action();
  for (const reply of await Promise.all(pending)) assert.equal(reply.status(), 200, await reply.text());
  await idle(); await expect(page.getByLabel('Page number', { exact: true })).toHaveValue(String(number));
  await expect(page.locator('.takeoff-progress')).toHaveText(`synthetic-drawings.pdf · Page ${number} · Original source`);
}
async function fill(scope, fields) {
  for (const [label, value] of Object.entries(fields)) {
    const control = scope.getByLabel(label, { exact: true });
    if (await control.evaluate(el => el.tagName) === 'SELECT') await control.selectOption(String(value)); else await control.fill(String(value));
  }
}
async function dialog(title, fields, action) {
  const modal = page.getByRole('dialog'); await expect(modal.getByRole('heading', { name: title, exact: true })).toBeVisible();
  await fill(modal, fields); await modal.getByRole('button', { name: action, exact: true }).click();
}
async function apply(title) {
  const reply = await response(() => dialog(title, {}, 'Apply draft change'), '/physical/apply'); state = reply.snapshot; await idle(); return reply;
}
async function create(kind, fields, trigger) {
  if (kind === 'defect') await startDefect(page); else if (trigger === 'Add service in Item Details') await clickInspectorAdd(details(), trigger); else await page.getByRole('button', { name: trigger || `Add ${kind}`, exact: true }).click();
  await chooseNewPhysicalItem(page,kind);
  const preview = await response(() => dialog(kind === 'defect' ? 'Add Defect' : `Create draft ${kind}`, fields, 'Preview new draft'), '/physical/preview');
  await apply(`Create one draft ${kind}?`); return preview.changed_ids[0];
}
async function select(id) {
  await row(id).locator('.takeoff-row-link').click(); await idle(); await expect(details()).toBeVisible();
}
async function tab(name) { await chooseTakeoff(page, name); await idle(); await expect(takeoffChoice(page, name)).toHaveAttribute('aria-pressed', 'true'); }
// Rotated fixture page 3: crop [20,30,800,570], clockwise rotation 90, UserUnit 2.
async function screen([x, y]) {
  const overlay = page.locator('.takeoff-overlay'); await overlay.scrollIntoViewIfNeeded();
  await page.locator('.takeoff-viewport').evaluate(el => { const header = document.querySelector('header').getBoundingClientRect(); window.scrollBy(0, el.getBoundingClientRect().top - Math.max(0, header.bottom) - 12); });
  const box = await overlay.boundingBox(), point = [box.x + (y - 30) / 540 * box.width, box.y + (x - 20) / 780 * box.height];
  assert.equal(await page.evaluate(([cx, cy]) => !!document.elementFromPoint(cx, cy)?.closest('.takeoff-viewport'), point), true, `Point ${point} must lie on the visible plan`);
  return point;
}
let savedOnce = false;
async function saveAndLoad(info) {
  await response(() => clickProjectControl(page, 'Save'), savedOnce ? '/api/project/save' : '/api/project/save');
  savedOnce = true;
  await expect(page.locator('#project-save-state')).toHaveText('Saved project'); const saved = JSON.parse(fs.readFileSync(info.project, 'utf8'));
  await response(() => clickProjectControl(page, 'Load'), '/api/project/open');
  await page.getByRole('dialog').getByRole('button', { name: 'Load Project', exact: true }).click();
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  await renderedPage(() => page.getByRole('button', { name: 'Takeoffs', exact: true }).click(), 1, true);
  await idle(); return saved;
}
async function exportDraft(format) {
  const pending = waitForTakeoffDownload(page); await page.evaluate(format => window.CeasefireTakeoffs.exportPhysical(format.toLowerCase()), format); const download = await pending;
  const filename = path.join(output, download.suggestedFilename()); await download.saveAs(filename); return filename;
}
async function downloadDrawing() {
  const pending = waitForTakeoffDownload(page); await page.evaluate(() => window.CeasefireTakeoffs.downloadDrawing());
  const download = await pending, filename = path.join(output, download.suggestedFilename()); await download.saveAs(filename); return filename;
}
function pythonJson(code, filename) {
  const result = spawnSync(python, ['-c', code, filename], { cwd: root, encoding: 'utf8', windowsHide: true }); assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout);
}
async function controls() {
  const controls = await page.locator('.takeoff-physical-add-row').evaluate(el => ({
    previous: el.previousElementSibling.className, next: el.nextElementSibling.className,
    names: [...el.querySelectorAll('button')].map(button => button.getAttribute('aria-label') || button.textContent),
  }));
  assert.ok(controls.previous.includes('takeoff-register-table')); assert.ok(controls.next.includes('takeoff-register-controls'));
  assert.deepEqual(controls.names, ['Add substrate']);
  const add = page.getByRole('button', {name:'Add substrate',exact:true});
  await expect(add).toHaveCSS('background-color','rgb(208, 0, 27)');
  await expect(add).toHaveCSS('width','42px');
  await expect(add).toHaveCSS('height','42px');
  assert.equal(await page.getByRole('button', { name: 'Delete selected records', exact: true }).evaluate(el => el.previousElementSibling.textContent), 'Unconfirm');
  const trash = page.getByRole('button', { name: 'Delete selected records', exact: true }), discard = details().getByRole('button', { name: 'Discard unfinished physical edits', exact: true });
  await expect(discard).toHaveCount(1); await expect(page.getByRole('button', { name: 'Discard unfinished physical edits', exact: true })).toHaveCount(1);
  await expect(page.locator('.takeoff-physical-register').getByRole('button', { name: 'Discard unfinished physical edits', exact: true })).toHaveCount(0);
  const style = locator => locator.evaluate(el => { const css = getComputedStyle(el); return { color: css.color, background: css.backgroundColor, backgroundImage:css.backgroundImage, border: css.borderColor }; });
  await expect(trash).toHaveText('Delete');
  const deleteStyle=await style(trash),adjacentStyle=await style(page.getByRole('button',{name:'Unconfirm',exact:true}));
  assert.equal(deleteStyle.background,adjacentStyle.background,'Physical register Delete follows adjacent theme controls');
  assert.equal(deleteStyle.backgroundImage,adjacentStyle.backgroundImage,'Physical register Delete shares adjacent painted theme surface');
  if(await page.locator('html').getAttribute('data-theme')==='ceasefire'){
    evidence.controlPalette={trash:await assertReadableControl(trash),discard:await assertReadableControl(discard)};
  }else assert.equal((await style(trash)).background,(await style(discard)).background);
  for (const name of ['Select filtered records']) {
    const button = page.getByRole('button', { name, exact: true }); await expect(button.locator('svg')).toHaveCount(1); assert.equal((await button.innerText()).trim(), '');
  }
  await expect(page.getByRole('button',{name:'Bulk edit same-type records',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Clear physical selection',exact:true})).toHaveCount(0);
  for (const format of ['CSV', 'XLSX']) {
    await expect(page.getByRole('button', { name: `Export draft ${format}`, exact: true })).toHaveCount(0);
  }
  const scaleButton = page.getByRole('button', { name: 'Scale', exact: true }), countButton = page.getByRole('button', { name: 'Call-out', exact: true });
  assert.equal(await scaleButton.evaluate(el => !!el.closest('.takeoff-viewer') && !el.closest('.takeoff-tool-rail')), true, 'Scale is a viewer overlay');
  assert.equal(await countButton.evaluate(el => !!el.closest('.takeoff-tool-rail')), true, 'Count stays in the left rail');
  const scale = await scaleButton.boundingBox(), viewer = await page.locator('.takeoff-viewer').boundingBox(), count = await countButton.boundingBox(), viewportTool = await page.getByRole('button', { name: 'Viewport', exact: true }).boundingBox();
  const controlsBox=await page.locator('.takeoff-page-controls').boundingBox();
  const sources = await page.locator('.takeoff-source-documents').boundingBox();
  assert.ok(scale.x < viewer.x + viewer.width/2 && scale.y < controlsBox.y && scale.x + scale.width <= sources.x, 'Scale precedes source controls in the top-left viewer overlay');
  assert.ok(count.y >= viewportTool.y + viewportTool.height && Math.abs(count.x - viewportTool.x) < 2, 'Count stays below Viewport in the left rail');
  await expect(page.getByRole('complementary', { name: 'Physical draft inspector', exact: true })).toHaveCount(0);
  await expect(page.locator('.takeoff-physical-register .takeoff-physical-inspector')).toHaveCount(0);
  evidence.controls = controls;
}

(async () => {
  const info = await ready; assert.notEqual(info.port, 8765, 'Use disposable fixture storage, never the live server'); origin = `http://127.0.0.1:${info.port}`;
  const sourceBefore = sha(info.fixture); browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 1 }); page.setDefaultTimeout(30000);
  // The register colour and keyboard-focus checks exercise the Rouge et Noir palette.
  await page.addInitScript(()=>localStorage.setItem('ceasefire.ui.theme.v1','ceasefire'));
  const debuggerSession = await page.context().newCDPSession(page), scripts = new Map();
  debuggerSession.on('Debugger.scriptParsed', event => scripts.set(event.scriptId, event.url));
  await debuggerSession.send('Debugger.enable');
  debuggerSession.on('Debugger.paused', event => { if (event.data && !event.callFrames.every(frame => scripts.get(frame.location.scriptId)?.includes('/vendor/'))) { caughtErrors.push({ reason: event.reason, data: event.data, stack: event.callFrames.map(frame => ({ name: frame.functionName, url: scripts.get(frame.location.scriptId) || frame.url, location: frame.location })) }); fs.writeFileSync(path.join(output, 'caught-errors.json'), JSON.stringify(caughtErrors, null, 2)); } void debuggerSession.send('Debugger.resume').catch(() => {}); });
  page.on('pageerror', error => errors.push(error.message)); page.on('request', request => { if (request.url().endsWith('/physical/preview')) previews.push(request.postDataJSON()); });
  await page.addInitScript(() => {
    window.qaCsp = []; window.qaDrawingEvents = [];
    document.addEventListener('securitypolicyviolation', event => window.qaCsp.push({ directive: event.effectiveDirective, blocked: event.blockedURI }));
    for (const type of ['click', 'pointerdown', 'pointerup']) document.addEventListener(type, event => {
      if (!event.target.closest('.takeoff-viewport')) return;
      const box = document.querySelector('.takeoff-overlay')?.getBoundingClientRect();
      if (box) window.qaDrawingEvents.push({ type, x: event.clientX, y: event.clientY, box: { x: box.x, y: box.y, width: box.width, height: box.height } });
    }, true);
  });
  const initial = await page.goto(origin);await ensureSavedProject(page); assert.ok(!initial.headers()['content-security-policy'].includes('unsafe-inline'));
  await debuggerSession.send('Debugger.setPauseOnExceptions', { state: 'all' });
  await expect.poll(() => page.evaluate(() => window.CeasefireDesktop?.status().ready)).toBe(true);
  const calculatorBefore = await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot());
  const catalogue = await page.request.get(`${origin}/api/libraries`);
  assert.equal(catalogue.status(), 200);
  const technical = (await catalogue.json()).libraries.find(library => library.id === 'technical');
  const frls = technical.filters.find(filter => filter.key === 'frl').options.map(option => option.value);
  await page.getByRole('button', { name: 'Takeoffs', exact: true }).click(); await chooseTakeoff(page, 'physical'); await idle();
  await expect(takeoffChoice(page, 'Defect Reports')).toHaveAttribute('aria-pressed', 'true');
  await renderedPage(() => page.locator('#takeoff-upload').setInputFiles(info.fixture), 1, true);
  const defect = await create('defect', { 'Defect Ref.': 'REPORT-A', 'Location': 'Report only', 'FRL': '-/120/120' });
  const reportBarrier = await create('barrier', { 'Barrier type': 'Core hole', 'Substrate': 'Concrete/masonry wall' }, 'Add barrier to D-0001');
  const reportService = await create('service', { 'Category': 'HVAC & Mechanical', 'Explicit service quantity': 3, 'Service Size (mm)': '25' }, 'Add service to B-0001');
  const reportBefore = structuredClone(state.physical);
  await tab('Service Plans'); await expect(page.locator('tr[data-physical-id]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add defect', exact: true })).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Defect ID', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add substrate', exact: true }).click();
  await chooseNewPhysicalItem(page,'barrier');
  const modal = page.getByRole('dialog'); await expect(modal.getByRole('heading', { name: 'Create draft barrier', exact: true })).toBeVisible();
  await expect(modal.getByLabel(/Defect/)).toHaveCount(0);
  assert.deepEqual(await modal.getByLabel('FRL', { exact: true }).locator('option').evaluateAll(options => options.map(option => option.value).filter(Boolean)), frls);
  const preview = await response(() => dialog('Create draft barrier', { 'Barrier type': 'Core hole', 'Substrate': 'Concrete/masonry wall', 'Substrate orientation': 'Vertical', 'Location': 'PLAN-A', 'FRL': '-/90/90' }, 'Preview new draft'), '/physical/preview');
  await apply('Create one draft barrier?'); const barrier = preview.changed_ids[0];
  assert.equal(state.service_plans.version, 3); assert.ok(!Object.hasOwn(state.service_plans, 'defects')); assert.ok(!Object.hasOwn(entity(barrier), 'defect_id')); assert.equal(entity(barrier).fields.frl, '-/90/90');
  assert.deepEqual(state.physical, reportBefore); await expect(row(barrier)).toContainText('B-0001'); await expect(details().getByLabel('FRL', { exact: true })).toHaveValue('-/90/90');
  const service = await create('service', { 'Category': 'HVAC & Mechanical', 'Explicit service quantity': 2, 'Service Size (mm)': '32' }, 'Add service in Item Details');
  assert.equal(entity(service).barrier_id, barrier); assert.ok(!Object.hasOwn(entity(service).fields, 'frl')); await expect(details().getByLabel('FRL', { exact: true })).toHaveCount(0);
  await expect(row(service)).toContainText('-/90/90'); await controls();
  await expect(page.locator('table[aria-label="Draft penetration hierarchy register"] thead th').last()).toHaveText('Delete');
  const retainedDelete=structuredClone(state.service_plans),retainedReportDelete=structuredClone(state.physical);let rowDeleteApplies=0;
  const countDeleteApply=request=>{if(new URL(request.url()).pathname.endsWith('/physical/apply'))rowDeleteApplies++;};page.on('request',countDeleteApply);
  await response(()=>row(service).locator(`[data-physical-delete-id="${service}"]`).click(),'/physical/preview');
  const removeDialog=page.getByRole('dialog');await expect(removeDialog.getByRole('heading',{name:'Are you sure you want to delete this item?',exact:true})).toBeVisible();await expect(removeDialog.getByRole('button',{name:'Yes',exact:true})).toBeVisible();await removeDialog.getByRole('button',{name:'Cancel',exact:true}).click();await snapshot();assert.equal(rowDeleteApplies,0);assert.deepEqual(state.service_plans,retainedDelete);assert.deepEqual(state.physical,retainedReportDelete);page.removeListener('request',countDeleteApply);
  await response(()=>row(service).locator(`[data-physical-delete-id="${service}"]`).click(),'/physical/preview');await response(()=>page.getByRole('dialog').getByRole('button',{name:'Yes',exact:true}).click(),'/physical/apply');await snapshot();assert.equal(entity(service).deleted,true);
  await response(()=>page.locator('.takeoff-physical-register').getByRole('button',{name:'Undo last edit',exact:true}).click(),'/commands');await snapshot();
  await response(()=>row(barrier).locator(`[data-physical-delete-id="${barrier}"]`).click(),'/physical/preview');await expect(page.getByRole('dialog')).toContainText('B-0001');await expect(page.getByRole('dialog')).toContainText('S-0001');await response(()=>page.getByRole('dialog').getByRole('button',{name:'Yes',exact:true}).click(),'/physical/apply');await snapshot();assert.equal(entity(barrier).deleted,true);assert.equal(entity(service).deleted,true);
  await response(()=>page.locator('.takeoff-physical-register').getByRole('button',{name:'Undo last edit',exact:true}).click(),'/commands');await snapshot();
  for(const kind of ['barriers','services'])for(const prior of retainedDelete[kind])for(const key of ['id','display_id','barrier_id','fields','evidence','quantity','deleted'])assert.deepEqual(entity(prior.id)[key],prior[key]);assert.deepEqual(state.physical,retainedReportDelete);await select(service);
  evidence.servicePlanRowDelete={lastColumn:true,exactQuestionYesCancel:true,cancelNoApply:true,leafAndBarrierCascade:true,undoOriginalIdentityAndEvidence:true,independentReportUntouched:true};
  await page.screenshot({path:path.join(output,'service-plan-row-delete-restored.png')});
  evidence.hierarchy = { defect, reportBarrier, reportService, barrier, service, independentSequences: true, barrierFrl: true };
  await expect(details().getByLabel('Status',{exact:true})).toHaveCount(0);await expect(details()).toContainText('inherited from Barrier B-0001');
  evidence.compactOriginalIconControls=await assertParentControls(page,details());
  await select(barrier);await response(()=>details().getByLabel('Status',{exact:true}).selectOption('confirmed'),'/physical/apply');await idle();await snapshot();assert.equal(entity(barrier).confirmation,'confirmed');
  for(const id of [barrier,service])await expect(row(id).locator('.takeoff-state')).toHaveText('Approved');
  await select(service);await expect(details().getByLabel('Status',{exact:true})).toHaveCount(0);await expect(details()).toContainText('Status: Approved — inherited from Barrier B-0001');
  const priorQuantity=entity(service).quantity,priorFacts=structuredClone(entity(service).fields),priorUncertainty=structuredClone(entity(service).uncertainty);
  const reviewedSize=priorFacts.size==='125 x 80'?'130 x 80':'125 x 80';
  await response(async()=>{const size=details().getByLabel('Service Size (mm)',{exact:true});await size.fill(reviewedSize);await size.press('Tab');},'/physical/apply');await idle();await snapshot();assert.equal(entity(barrier).confirmation,'unconfirmed');assert.equal(entity(service).quantity,priorQuantity);assert.deepEqual(entity(service).uncertainty,priorUncertainty);assert.deepEqual(entity(service).fields,{...priorFacts,size:reviewedSize});assert.equal(entity(service).fields.notes,priorFacts.notes);
  const selectAll=page.getByRole('checkbox',{name:'Select all matching physical records',exact:true});await selectAll.check();
  await response(()=>page.locator('.takeoff-physical-bulk').getByRole('button',{name:'Confirm',exact:true}).click(),'/physical/preview');assert.deepEqual(previews.at(-1).commands.map(command=>command.entity_id),[barrier]);await apply('Confirm 1 owning Barriers and their descendants?');await snapshot();await selectAll.uncheck();
  evidence.ownerConfirmationInheritanceAndFactInvalidation=true;
  console.log('Independent hierarchies, barrier FRL, owner confirmation and compact controls passed.');
  await renderedPage(async () => { await page.getByLabel('Page number', { exact: true }).fill('3'); await page.getByLabel('Page number', { exact: true }).press('Tab'); }, 3, true);
  await renderDrawing(page, () => page.getByRole('button', { name: 'Fit page', exact: true }).click());
  // A blank drawing click clears physical selection without rendering a steel/duct register.
  // A queued ordinary-register options refresh must also be harmless after switching scopes.
  await page.getByLabel('Destination schedule', { exact: true }).evaluate(el => el.dispatchEvent(new Event('change', { bubbles: true })));
  await select(barrier); await page.getByRole('button', { name: 'Select', exact: true }).click(); await page.mouse.click(...await screen([240,170]));
  await expect(details()).toBeHidden(); await expect(row(barrier).getByRole('checkbox', { name: /^Select / })).not.toBeChecked();
  await expect(page.getByRole('alert').filter({ hasText: "Cannot read properties of undefined (reading 'find')" })).toHaveCount(0);
  evidence.blankDrawingSelection = true;
  await select(barrier); await page.getByRole('button', { name: 'Call-out', exact: true }).click(); await page.mouse.click(...await screen([240,170]));
  await response(() => dialog('Place barrier marker', { 'Barrier': 'existing' }, 'Continue'), '/physical/apply'); await snapshot();
  await expect(marker(barrier)).toBeVisible(); await expect(details()).toBeVisible();
  await expect(page.locator('.takeoff-viewport')).toHaveAttribute('data-tool', 'select');
  let originalMarker = structuredClone(entity(barrier).marker); assert.equal(originalMarker.page, 3); assert.equal(originalMarker.document_sha256, sourceBefore);
  assert.equal(entity(barrier).confirmation,'unconfirmed','Adding source marker evidence requires fresh owning Barrier review');
  await response(()=>details().getByLabel('Status',{exact:true}).selectOption('confirmed'),'/physical/apply');await idle();await snapshot();assert.equal(entity(barrier).confirmation,'confirmed');evidence.sourceMarkerPlacementInvalidatesReview=true;
  evidence.placedMarker = originalMarker;
  const placedClick = await page.evaluate(() => window.qaDrawingEvents.filter(event => event.type === 'click').at(-1)), exactPlacedPoint = sourcePoint(placedClick);
  for (let axis = 0; axis < 2; axis++) assert.ok(Math.abs(originalMarker.point[axis] - exactPlacedPoint[axis]) < 1e-7, `Placed source coordinates ${originalMarker.point} from ${JSON.stringify(placedClick)}`);
  for (const text of ['B-0001', 'PLAN-A', 'Concrete/masonry wall', 'FRL -/90/90', 'S-0001', '2 ×']) await summaryContains(barrier, text);
  assert.ok(await callout(barrier).locator('text').evaluate(el => parseFloat(getComputedStyle(el).fontSize)) >= 10, 'The fitted-page callout must remain readable on screen');
  const calloutPlacement = await callout(barrier).evaluate(el => {
    const hit = [...el.parentElement.querySelectorAll('.takeoff-physical-marker-hit')].find(candidate => candidate.dataset.physicalId === el.dataset.physicalId);
    const shape = hit.previousElementSibling, box = el.querySelector('rect');
    return { point: [Number(shape.getAttribute('cx')), Number(shape.getAttribute('cy'))], radius: Number(shape.getAttribute('r')), box: ['x', 'y', 'width', 'height'].map(key => Number(box.getAttribute(key))) };
  });
  const [markerX, markerY] = calloutPlacement.point, [boxX, boxY, boxWidth, boxHeight] = calloutPlacement.box;
  assert.ok(markerX < boxX || markerX > boxX + boxWidth || markerY < boxY || markerY > boxY + boxHeight, `The fitted-page callout must not cover its marker centre: ${JSON.stringify(calloutPlacement)}`);
  const dx = Math.max(boxX - markerX, 0, markerX - boxX - boxWidth), dy = Math.max(boxY - markerY, 0, markerY - boxY - boxHeight);
  assert.ok(Math.hypot(dx, dy) > calloutPlacement.radius, 'The complete red marker must remain clear of callout text');
  evidence.calloutPlacement = calloutPlacement;
  const beforeLayout=structuredClone(entity(barrier)),serviceBeforeLayout=structuredClone(entity(service)),frame=await callout(barrier).locator('.takeoff-physical-callout-frame').boundingBox();
  await response(async()=>{const x=frame.x+frame.width/2,y=frame.y+frame.height/2;await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x-12,y+10,{steps:8});await page.mouse.up();},'/physical/apply');await idle();await snapshot();
  assert.equal(entity(barrier).confirmation,'confirmed');assert.notDeepEqual(entity(barrier).marker.callout,beforeLayout.marker.callout);assert.deepEqual(entity(barrier).marker.point,beforeLayout.marker.point);assert.deepEqual(entity(barrier).fields,beforeLayout.fields);assert.deepEqual(entity(barrier).evidence,beforeLayout.evidence);assert.deepEqual(entity(service),serviceBeforeLayout);originalMarker=structuredClone(entity(barrier).marker);evidence.calloutLayoutPreservesOwnerConfirmation=true;
  const visibility=details().getByRole('button',{name:'Visibility',exact:true}),beforeVisibility=structuredClone(state),offVisibilityColor=await visibility.evaluate(el=>getComputedStyle(el).backgroundColor);
  await expect(visibility).toHaveAttribute('aria-pressed','false');await visibility.click();await expect(visibility).toHaveAttribute('aria-pressed','true');await expect(callout(barrier)).toHaveCount(0);
  const visibilityTheme=await page.locator('html').getAttribute('data-theme');
  await expect.poll(()=>visibility.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe(visibilityTheme==='ceasefire'?'rgb(63, 29, 41)':'rgb(255, 217, 220)');
  const activeVisibilityColor=await visibility.evaluate(el=>getComputedStyle(el).backgroundColor);assert.notEqual(activeVisibilityColor,offVisibilityColor,'Pressed Visibility has a distinct painted surface');
  if(visibilityTheme==='ceasefire')evidence.currentVisibilityActiveStyle=await assertReadableControl(visibility);
  await snapshot();assert.deepEqual(state,beforeVisibility);
  await page.keyboard.press('Tab');await visibility.focus();await expect(visibility).toBeFocused();
  assert.equal(await visibility.evaluate(el=>el.matches(':focus-visible')),true);const focusedVisibility=await visibility.evaluate(el=>({style:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth)}));assert.notEqual(focusedVisibility.style,'none');assert.ok(focusedVisibility.width>=2);evidence.currentVisibilityKeyboardFocusVisible=true;
  await page.keyboard.press('Space');await page.mouse.move(0,0);await expect(visibility).toHaveAttribute('aria-pressed','false');await expect(callout(barrier)).toBeVisible();await expect.poll(()=>visibility.evaluate(el=>getComputedStyle(el).backgroundColor)).toBe(offVisibilityColor);await snapshot();assert.deepEqual(state,beforeVisibility);evidence.currentVisibilityDistinctReadable=true;
  assert.equal(state.calibrations.length, 0, 'A barrier Count marker requires no scale'); assert.equal(state.items.length, 0, 'Barrier counts must not create steel/duct quantity rows');
  const detailBox = await page.locator('.takeoff-physical-details').boundingBox(), drawingBox = await page.locator('.takeoff-viewport').boundingBox();
  assert.ok(detailBox.x + detailBox.width <= drawingBox.x + 2, 'Item Details sits left of the PDF page');
  await page.locator('#view-takeoffs').getByRole('button', { name: 'Settings', exact: true }).click(); await expect(details()).toBeHidden();
  await marker(barrier).click(); await expect(details()).toBeHidden(); await marker(barrier).dblclick({ delay: 100 }); await expect(details()).toBeVisible();
  await page.locator('#view-takeoffs').getByRole('button', { name: 'Settings', exact: true }).click(); await expect(details()).toBeHidden();
  await page.locator('#view-takeoffs').getByRole('button', { name: 'Settings', exact: true }).click(); await expect(details()).toBeVisible();
  evidence.countPlacement = { marker: originalMarker, derivedCallout: true, noScaleRequired: true, paneOnSelectionAndSettings: true };
  console.log('Count placement, exact rotated coordinates, automatic callout and Item Details passed.');
  await page.locator('.takeoff-physical-details').evaluate(el => { el.scrollTop = 0; });
  await page.locator('#takeoff-navigation-toggle').hover();
  await page.locator('#penetration-navigation-toggle').hover();
  await expect(takeoffChoice(page, 'Defect Reports')).toBeInViewport();
  await expect(takeoffChoice(page, 'Service Plans')).toBeInViewport();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: path.join(output, 'service-plan-marker-item-details.png') });

  await select(service);
  for (const [label,value] of Object.entries({'Explicit service quantity':5,'Service Size (mm)':'50'})) { await response(async()=>{const control=details().getByLabel(label,{exact:true});await control.fill(String(value));await control.press('Tab');},'/physical/apply');await idle();await snapshot(); }
  assert.equal(entity(barrier).confirmation,'unconfirmed','Changing Service quantity and facts invalidates its Barrier review');
  // A scope switch flushes input without an extra field-review dialog.
  await tab('Defect Reports'); await expect(takeoffChoice(page, 'Defect Reports')).toHaveAttribute('aria-pressed','true'); await tab('Service Plans');
  for (const text of ['5 \u00d7', '50']) await summaryContains(barrier, text);
  await expect(callout(barrier)).not.toContainText('2 ×'); assert.deepEqual(entity(barrier).marker, originalMarker); assert.deepEqual(state.physical, reportBefore);
  evidence.derivedSummaryUpdates = true;

  // Drag only the marker, then inspect the validated source coordinates. No
  // quantity, dimensions, parent link or original source evidence can change.
  await marker(barrier).click(); const beforeMove = structuredClone(entity(barrier)), serviceBeforeMove = structuredClone(entity(service));
  const start = await screen(originalMarker.point), finish = await screen([290, 220]);
  await response(async () => { await page.mouse.move(...start); await page.mouse.down(); await page.mouse.move(...finish, { steps: 8 }); await page.mouse.up(); }, '/physical/apply'); await snapshot();
  const movedMarker = structuredClone(entity(barrier).marker);
  assert.deepEqual(entity(barrier).fields, beforeMove.fields); assert.deepEqual(entity(barrier).evidence, beforeMove.evidence); assert.deepEqual(entity(service), serviceBeforeMove);
  const dragEvents = await page.evaluate(() => window.qaDrawingEvents.filter(event => event.type !== 'click').slice(-2));
  assert.deepEqual(dragEvents.map(event => event.type), ['pointerdown', 'pointerup']); const dragStart = sourcePoint(dragEvents[0]), dragEnd = sourcePoint(dragEvents[1]);
  for (let axis = 0; axis < 2; axis++) assert.ok(Math.abs(movedMarker.point[axis] - (originalMarker.point[axis] + dragEnd[axis] - dragStart[axis])) < 1e-7, `Dragged source coordinate ${axis}: ${movedMarker.point}`);
  assert.equal(movedMarker.page, 3); assert.equal(movedMarker.document_sha256, sourceBefore); evidence.markerMove = { before: originalMarker, after: movedMarker };

  // Count on an already marked barrier creates another independent barrier;
  // it never repeats that barrier's existing service quantity.
  await page.getByRole('button', { name: 'Call-out', exact: true }).click(); await page.mouse.click(...await screen([440, 360]));
  await chooseNewPhysicalItem(page,'barrier');
  // A formula-looking location must remain literal in the public XLSX register.
  const secondPreview = await response(() => dialog('Create draft barrier', { 'Location': '=PLAN-B', 'Barrier type': 'Core hole', 'FRL': '-/60/60' }, 'Preview new draft'), '/physical/preview');
  await apply('Create one draft barrier?'); const secondBarrier = secondPreview.changed_ids[0];
  assert.equal(entity(secondBarrier).display_id, 'B-0002'); assert.equal(state.service_plans.services.length, 1); await summaryContains(secondBarrier, '0 services');
  assert.deepEqual(state.physical, reportBefore); evidence.countCreatesIndependentBarrier = secondBarrier;
  console.log('Automatic field changes, exact marker movement and independent Count creation passed.');

  await tab('Defect Reports'); await expect(row(defect)).toBeVisible(); await expect(row(barrier)).toHaveCount(0); await expect(marker(barrier)).toHaveCount(0);
  await expect(page.getByRole('columnheader', { name: 'Defect ID', exact: true })).toBeVisible(); await snapshot(); assert.deepEqual(state.physical, reportBefore);
  await select(reportBarrier);await expect(details().getByRole('button', { name: 'Place count marker', exact: true })).toHaveCount(0);await expect(details().getByRole('button', { name: 'Link original source page', exact: true })).toHaveCount(0);
  await renderedPage(async()=>{await page.getByLabel('Page number',{exact:true}).fill('1');await page.getByLabel('Page number',{exact:true}).press('Tab');},1);await snapshot();
  await summaryContains(defect, 'FRL -/120/120'); await summaryContains(defect, '3 ×');
  const savedReport = structuredClone(state.physical); await tab('Service Plans');
  await expect(marker(defect)).toHaveCount(0);await renderedPage(async()=>{await page.getByLabel('Page number',{exact:true}).fill('3');await page.getByLabel('Page number',{exact:true}).press('Tab');},3);await expect(marker(barrier)).toBeVisible(); await expect(marker(secondBarrier)).toBeVisible();
  evidence.scopedMarkers = true;

  const beforeRoundtrip = structuredClone(await snapshot()), saved = await saveAndLoad(info); await tab('Service Plans'); await snapshot();
  assert.deepEqual(state.physical, beforeRoundtrip.physical); assert.deepEqual(state.service_plans, beforeRoundtrip.service_plans);
  assert.deepEqual(saved.takeoffs.physical, beforeRoundtrip.physical); assert.deepEqual(saved.takeoffs.service_plans, beforeRoundtrip.service_plans);
  await renderedPage(async () => { await page.getByLabel('Page number', { exact: true }).fill('3'); await page.getByLabel('Page number', { exact: true }).press('Tab'); }, 3, true);
  await expect(marker(barrier)).toBeVisible(); await marker(barrier).dblclick({ delay: 100 }); await expect(details().getByLabel('FRL', { exact: true })).toHaveValue('-/90/90');
  await summaryContains(barrier, '5 ×'); evidence.savedReopenedGraphsAndMarkers = true;
  console.log('Scoped marks and exact Save As / reopen graph preservation passed.');

  // This fixture creates physical facts without a Firestopping assignment.
  // Verify its actual context has no Technical candidates before expecting
  // empty Report/System export cells; a known substrate alone may match.
  await snapshot();
  const referenceIds = [barrier, service, secondBarrier], referenceRevision = state.revision;
  const referenceSession = await page.evaluate(() => window.CeasefireTakeoffs.sessionId());
  const referenceReply = await page.request.post(`${origin}/api/takeoffs/sessions/${referenceSession}/register-references`, { data: { scope: 'service_plans', expected_revision: referenceRevision, entity_ids: referenceIds } });
  assert.equal(referenceReply.status(), 200, await referenceReply.text()); const references = await referenceReply.json();
  assert.equal(references.revision, referenceRevision); assert.deepEqual(Object.keys(references.row_references).sort(), [...referenceIds].sort());
  for (const id of referenceIds) { const reference = references.row_references[id]; assert.equal(reference.total, 0); assert.equal(reference.report_total, 0); assert.deepEqual(reference.systems, []); assert.deepEqual(reference.reports, []); }
  evidence.emptyExportReferences = { revision: referenceRevision, entityIds: referenceIds, systems: 0, reports: 0 };
  const viewerLines=await page.locator('.takeoff-physical-callout tspan').allTextContents();
  const csv = await exportDraft('CSV'), xlsx = await exportDraft('XLSX'), pdf = await downloadDrawing();
  await page.locator('.takeoff-workspace-heading .takeoff-physical-document-host').getByRole('button',{name:'Document',exact:true}).click();
  await expect(page.getByRole('button',{name:'Download Passive Fire Matrix PDF',exact:true})).toHaveCount(0);
  // The source endpoint remains available; only its dropdown choice was removed.
  const matrixSession=await page.evaluate(()=>window.CeasefireTakeoffs.sessionId());
  const matrixResponse=await page.request.post(`${origin}/api/takeoffs/sessions/${matrixSession}/physical/export/pdf`,{data:{scope:'service_plans',expected_revision:state.revision}});
  assert.equal(matrixResponse.status(),200,await matrixResponse.text());
  const matrixFilename=matrixResponse.headers()['content-disposition']?.match(/filename="([^"]+)"/)?.[1];
  assert.equal(matrixFilename,'Passive_Fire_Matrix.pdf');
  const matrix=path.join(output,matrixFilename);fs.writeFileSync(matrix,await matrixResponse.body());
  const csvText = fs.readFileSync(csv, 'utf8'); assert.ok(csvText.includes(barrier)); assert.ok(csvText.includes(service)); assert.ok(!csvText.includes(defect)); assert.ok(!csvText.includes(reportBarrier)); assert.ok(!csvText.split('\n')[0].includes('defect'));
  const workbook = pythonJson("import json,sys\nfrom openpyxl import load_workbook\nw=load_workbook(sys.argv[1],data_only=False)\ns=w.active;v=list(s.values)\nprint(json.dumps({'sheets':w.sheetnames,'headers':v[0],'rows':v[1:],'string_cells':[{'coordinate':c.coordinate,'value':c.value,'type':c.data_type} for sh in w for r in sh for c in r if isinstance(c.value,str)],'formulas':[c.coordinate for sh in w for r in sh for c in r if c.data_type=='f']}))\nw.close()", xlsx);
  const registerHeaders = ['Barrier ID', 'Service ID', 'Status', 'Location', 'FRL', 'Substrate', 'Orientation', 'Category', 'Service type', 'Service quantity', 'Service Size (mm)', 'Report', 'System', 'Source evidence'];
  const exportHeaders = registerHeaders.filter(header => header !== 'System');
  const visibleHeaders = await page.locator('.takeoff-physical-register thead th').evaluateAll(cells => cells.map(cell => [...cell.childNodes].filter(child => child.nodeType === Node.TEXT_NODE).map(child => child.textContent).join('').trim()));
  assert.deepEqual(visibleHeaders, ['Select', 'Hide', 'View/Edit', ...registerHeaders.filter(header => header !== 'Source evidence'), 'Delete']);
  await expect(page.locator('.takeoff-physical-register').getByRole('columnheader', { name: 'Source evidence', exact: true })).toBeHidden();
  assert.deepEqual(workbook.sheets, ['Service Plans']); assert.deepEqual(workbook.headers, exportHeaders); assert.deepEqual(workbook.formulas, []);
  assert.equal(workbook.headers.includes('System'), false);
  const first = entity(barrier), child = entity(service), second = entity(secondBarrier), blank = value => value == null || value === '' ? null : value;
  assert.equal(first.confirmation, 'unconfirmed'); assert.equal(child.barrier_id, first.id);
  for (const id of [barrier, service, secondBarrier]) await expect(row(id).locator('.takeoff-state')).toHaveText('Draft');
  assert.deepEqual(workbook.rows, [
    [first.display_id, null, 'Draft', first.fields.location, first.fields.frl, blank(first.fields.substrate), blank(first.fields.orientation), null, null, null, null, null, `${first.evidence.length} source associations`],
    [first.display_id, child.display_id, 'Draft', first.fields.location, first.fields.frl, blank(first.fields.substrate), blank(first.fields.orientation), blank(child.fields.service), blank(child.fields.service_type), child.quantity, blank(child.fields.size), null, `${child.evidence.length} source associations`],
    [second.display_id, null, 'Draft', second.fields.location, second.fields.frl, blank(second.fields.substrate), blank(second.fields.orientation), null, null, null, null, null, `${second.evidence.length} source associations`],
  ], 'Public register keeps parent-before-child order, inherited barrier facts and exact service quantity/size without Defect Reports rows.');
  assert.ok(workbook.string_cells.length > 0); assert.ok(workbook.string_cells.every(cell => cell.type === 's'));
  assert.deepEqual(workbook.string_cells.find(cell => cell.value === '=PLAN-B'), { coordinate: 'D4', value: '=PLAN-B', type: 's' });
  const pdfText = pythonJson("import json,sys\nfrom pypdf import PdfReader\nr=PdfReader(sys.argv[1]);print(json.dumps({'text':'\\n'.join(p.extract_text() or '' for p in r.pages),'pages':len(r.pages)}))", pdf);
  for (const text of ['PLAN-A', 'PLAN-B', 'B-0001', 'S-0001', '-/90/90']) assert.ok(pdfText.text.includes(text), text);
  for(const line of viewerLines)assert.ok(pdfText.text.includes(line),`Viewer line missing from drawing PDF: ${line}`);
  assert.equal(pdfText.pages,4);assert.ok(!/TAKEOFF LEGEND|see legend|Unapproved draft/.test(pdfText.text));
  const matrixInfo=pythonJson("import json,sys\nfrom pypdf import PdfReader\nr=PdfReader(sys.argv[1]);print(json.dumps({'title':r.metadata.title,'text':' '.join(' '.join(p.extract_text().split()) for p in r.pages)}))",matrix);
  assert.equal(matrixInfo.title,'Passive_Fire_Matrix');assert.equal(path.basename(matrix),'Passive_Fire_Matrix.pdf');
  for(const column of ['Defect ID','Barrier ID','Service ID','Location','FRL','Substrate','Orientation','Category','Service type','Service quantity','Service Size (mm)'])assert.ok(matrixInfo.text.includes(column),column);
  assert.ok(matrixInfo.text.includes('B-0001'));assert.ok(matrixInfo.text.includes('S-0001'));assert.ok(!matrixInfo.text.includes('TAKEOFF LEGEND'));
  fs.writeFileSync(path.join(output,'viewer-callout-lines.json'),JSON.stringify(viewerLines,null,2));
  assert.ok(!pdfText.text.includes('Report only')); assert.ok(pdfText.text.includes('Rotated crop with UserUnit 2')); assert.equal(sha(info.fixture), sourceBefore);
  evidence.exports = { csv: path.basename(csv), xlsx: workbook, pdf: { filename: path.basename(pdf), pages: pdfText.pages }, sourceSha256: sourceBefore };
  console.log('Scoped CSV, values-only XLSX and marked PDF exports passed.');

  // Removing a marker is independent of physical deletion, and both persist.
  const retainedBarrier = structuredClone(entity(barrier)), retainedService = structuredClone(entity(service));
  await renderDrawing(page, () => page.getByRole('button', { name: 'Fit page', exact: true }).click());
  await marker(barrier).click({ button: 'right' });
  await response(() => page.getByRole('menuitem', { name: 'Remove count marker', exact: true }).click(), '/physical/preview'); await apply('Remove barrier count marker?');
  assert.equal(entity(barrier).marker, null); assert.equal(entity(barrier).deleted, false); assert.deepEqual(entity(service), retainedService);
  assert.deepEqual(entity(barrier).fields, retainedBarrier.fields); await expect(marker(barrier)).toHaveCount(0); await expect(row(barrier)).toBeVisible();
  await select(secondBarrier); const secondBeforeDelete = structuredClone(entity(secondBarrier));
  await details().getByRole('button', { name: 'Delete draft record', exact: true }).click();
  await response(() => dialog('Delete draft barrier', { 'Deletion scope': 'only' }, 'Preview deletion'), '/physical/preview'); await apply('Review recoverable deletion');
  assert.equal(entity(secondBarrier).deleted, true); assert.deepEqual(entity(secondBarrier).marker, secondBeforeDelete.marker); await expect(marker(secondBarrier)).toHaveCount(0);
  await page.locator('.takeoff-physical-register').getByLabel('Show deleted records', { exact: true }).check(); await select(secondBarrier);
  await details().getByRole('button', { name: 'Restore draft record', exact: true }).click();
  await response(() => dialog('Restore draft barrier', { 'Restore scope': 'same_deletion' }, 'Preview restoration'), '/physical/preview'); await apply('Review retained identities to restore');
  assert.equal(entity(secondBarrier).deleted, false); assert.deepEqual(entity(secondBarrier).marker, secondBeforeDelete.marker); await expect(marker(secondBarrier)).toBeVisible();
  assert.deepEqual(state.physical, savedReport); evidence.markerRemovalAndRecoverableDeletion = true;
  const removedRoundtrip = await saveAndLoad(info); await snapshot(); assert.equal(state.service_plans.barriers.find(item => item.id === barrier).marker, null); assert.deepEqual(state.service_plans, removedRoundtrip.takeoffs.service_plans);
  assert.deepEqual(await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()), calculatorBefore); assert.deepEqual(errors, []); assert.equal(caughtErrors.some(error => /Cannot read properties of undefined \(reading 'find'\)/.test(error.data?.description || '')), false); assert.deepEqual(await page.evaluate(() => window.qaCsp), []); assert.equal(sha(info.fixture), sourceBefore);
  await tab('Service Plans'); await page.setViewportSize({ width: 764, height: 764 }); await page.locator('.takeoff-physical-register').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(output, 'service-plan-register-764.png'), fullPage: true });
  await renderedPage(async () => { await page.getByLabel('Page number', { exact: true }).fill('3'); await page.getByLabel('Page number', { exact: true }).press('Tab'); }, 3, true);
  await renderDrawing(page, () => page.getByRole('button', { name: 'Fit page', exact: true }).click());
  await marker(secondBarrier).dblclick({ delay: 100 }); await expect(details()).toBeVisible(); await expect(details().getByLabel('FRL', { exact: true })).toHaveValue('-/60/60');
  await page.locator('.takeoff-physical-details').evaluate(el => { el.scrollTop = 0; });
  await page.locator('.takeoff-drawing-layout').evaluate(el => { const header = document.querySelector('header').getBoundingClientRect(); window.scrollBy(0, el.getBoundingClientRect().top - Math.max(0, header.bottom) - 12); });
  await page.screenshot({ path: path.join(output, 'service-plan-item-details-764.png') });
  assert.ok(previews.some(value => value.scope === 'service_plans')); assert.ok(previews.some(value => !value.scope || value.scope === 'defect_reports'));
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ completed: true, evidence, previews, errors, caughtErrors }, null, 2));
  console.log(`PASS: independent penetration sub-tabs, barrier FRL, Count markers and live callouts, Item Details, movement/removal/restoration, save/reopen and scoped exports. Evidence: ${output}`);
})().catch(async error => {
  console.error(error); console.error(logs.slice(-6000));
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {}); fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').innerText().catch(() => '')); }
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ completed: false, evidence, error: String(error), errors }, null, 2)); process.exitCode = 1;
}).finally(async () => { fs.writeFileSync(path.join(output, 'server.log'), logs); if (browser) await browser.close(); server.kill(); });
