const { referenceExport } = require('./reference_export.cjs');
const { referenceFixtureArgs } = require('./reference_fixture.cjs');
// Real current-unsaved-item downloads never read the independently retained Schedule.
const { chromium, expect } = require('@playwright/test');
const { chooseCalculator } = require('./calculator_actions.cjs');
const { clickProjectControl, openProjectSection, prepareProjectForSave } = require('./project_actions.cjs');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..'), output = path.join(root, '.runtime/browser-qa', `penetration-item-exports-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const sources = ['static/penetration.js', 'estimator/penetration_item_exports.py', 'estimator/server.py', 'data/penetration.json.gz', 'estimator/penetration_calculator.py'];
const sourceHashes = Object.fromEntries(sources.map(name => [name, hash(fs.readFileSync(path.join(root, name)))]));
const python = process.env.CEASEFIRE_PYTHON || 'python';
const server = spawn(python, [path.join(__dirname, 'fixtures.py'), '--directory', output, ...referenceFixtureArgs()], { cwd: root, windowsHide: true });
let logs = '', browser, page;
server.stderr.on('data', data => { logs += data; });
const ready = new Promise((resolve, reject) => {
  let data = ''; const timer = setTimeout(() => reject(new Error(`Fixture timeout: ${logs}`)), 120000);
  server.stdout.on('data', value => { data += value; if (data.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(data.split('\n')[0])); } });
  server.once('error', reject); server.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture exited ${code}: ${logs}`)); });
});
const errors = [], itemExports = [], calculationRequests = [];
async function idle() { await page.waitForFunction(() => { const s = window.CeasefireDesktop?.status(); return s?.ready && !s.busy; }); }
async function settled() { await expect(page.locator('#penetration-recalculate')).toHaveAttribute('aria-busy', 'false'); await idle(); }
async function snapshot() { await settled(); return page.evaluate(() => ({ penetration: window.CeasefirePenetrations.projectSnapshot(), fingerprint: window.CeasefirePenetrations.projectFingerprint(), dirty: window.CeasefirePenetrations.hasUnsavedChanges(), pricing: window.CeasefireProject.configuration(), calculators: window.CeasefireCalculators.projectSnapshot() })); }
async function detailsTab() { await page.locator('#penetration-input-groups').getByRole('tab', { name: 'Details', exact: true }).click(); }
async function fill(column, value) { const field = page.locator(`[data-penetration-scope="composer"][data-penetration-field="${column}"]`); await field.fill(value); await field.press('Tab'); await settled(); }
(async () => {
  const info = await ready; assert.notEqual(info.port, 8765);
  browser = await chromium.launch({ headless: true }); page = await browser.newPage({ viewport: { width: 1146, height: 900 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if(new URL(request.url()).pathname==='/api/penetration/calculate')calculationRequests.push(request.postDataJSON()); });
  await page.goto(`http://127.0.0.1:${info.port}/`); await idle();
  await prepareProjectForSave(page);
  const saving = page.waitForResponse(r => new URL(r.url()).pathname === '/api/project/save-as'); await clickProjectControl(page, 'Save'); assert.equal((await saving).status(), 200); await idle();
  const projectBytes = fs.readFileSync(info.project);
  await chooseCalculator(page, 'Firestopping'); await settled();
  const pipe = () => page.locator('details.penetration-band-settings').filter({ has: page.locator(':scope > summary', { hasText: 'Pipe Labour' }) });
  const settingsBefore = (await snapshot()).penetration.draft.globals;
  await page.locator('#penetration-settings').click(); await expect(pipe()).toHaveJSProperty('open', false);
  await page.locator('.penetration-settings-subheading', {hasText:'PRECALCULATED TASK-HOUR BANDS'}).click();
  await pipe().locator(':scope > summary').click(); await expect(pipe()).toHaveJSProperty('open', true);
  await detailsTab(); await page.locator('#penetration-settings').click(); await expect(pipe()).toHaveJSProperty('open', true);
  await pipe().locator(':scope > summary').click(); await expect(pipe()).toHaveJSProperty('open', false);
  await detailsTab(); await page.locator('#penetration-settings').click(); await expect(pipe()).toHaveJSProperty('open', false);
  assert.deepEqual((await snapshot()).penetration.draft.globals, settingsBefore); await detailsTab();
  for (const [column, value] of [['J','Plumbing & Hydraulic'],['K','Copper Pipes'],['L','Core hole'],['M','Vertical'],['N','-/120/120'],['P','Concrete/masonry wall']]) await page.locator(`#penetration-row-fields [data-penetration-field="${column}"]`).selectOption(value);
  await fill('T', 'SCHEDULE ONLY - RETAIN THIS ROW'); await fill('O', '4');
  await page.locator('#penetration-add-to-schedule').click(); await expect(page.locator('#penetration-add-to-schedule')).toHaveAttribute('aria-busy', 'false'); await settled();
  const scheduled = (await snapshot()).penetration.draft.rows; assert.equal(scheduled.length, 1);
  await page.locator('#penetration-input-groups').getByRole('tab', { name:'Products and labour', exact:true }).click();
  const crew=page.locator('#penetration-row-fields [data-penetration-field="W"]'); await crew.selectOption(await crew.locator('option').evaluateAll(options=>options.find(o=>o.value&&!o.disabled).value)); await settled(); await detailsTab();
  await fill('T', 'CURRENT UNSAVED - EXPORT THIS ITEM ONLY'); await fill('U', 'Current unsaved system and item detail');
  // aria-busy can still be false during the 350 ms edit debounce. Finish the
  // final input calculation before measuring requests caused by navigation.
  const finalCalculation=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname==='/api/penetration/calculate'
    &&response.request().postDataJSON().draft?.rows?.some(row=>row.inputs?.T==='CURRENT UNSAVED - EXPORT THIS ITEM ONLY'&&Number(row.inputs?.O)===2.123456789),{timeout:60000});
  finalCalculation.catch(()=>{});await fill('O', '2.123456789');assert.equal((await finalCalculation).status(),200);await settled();
  const generated = spawnSync(python, ['-c', "from PIL import Image; from io import BytesIO; import sys; im=Image.new('RGB',(320,160),'white'); im.paste((180,25,20),(40,25,150,110)); im.save(sys.stdout.buffer,format='PNG')"], { cwd: root, windowsHide: true }); assert.equal(generated.status, 0, generated.stderr.toString());
  await page.locator('#penetration-diagram-file').setInputFiles({ name: 'Current source.png', mimeType: 'image/png', buffer: generated.stdout });
  await expect(page.locator('#penetration-diagram-image')).toBeVisible(); await expect(page.locator('#penetration-diagram-remove')).toBeVisible();
  const before = await snapshot(); assert.deepEqual(before.penetration.draft.rows, scheduled); assert.equal(before.dirty, true);
  await expect(page.locator('#view-estimate #penetration-schedule-breakdown-card')).toHaveCount(0);
  await expect(page.locator('#main-tab-firestopping-breakdown')).toHaveCount(1);
  await expect(page.locator('#main-panel-firestopping-breakdown')).toBeHidden();
  await expect(page.locator('#firestopping-document-actions #penetration-excel,#firestopping-document-actions #penetration-pdf')).toHaveCount(0);
  const scheduleDetails=page.locator('details[aria-labelledby="penetration-estimator-schedule-heading"]'),schedulePanel=page.locator('#penetration-schedule-panel-schedule'),breakdownPanel=page.locator('#penetration-schedule-panel-breakdown');
  const scheduleTab=page.locator('#penetration-schedule-tab-schedule'),breakdownTab=page.locator('#penetration-schedule-tab-breakdown');
  await expect(scheduleDetails).toHaveJSProperty('open',true);await expect(schedulePanel).toBeVisible();await expect(breakdownPanel).toBeHidden();
  const scheduleNodes=await page.locator('#penetration-estimator-schedule-body').elementHandle(),breakdownNode=await page.locator('#penetration-schedule-breakdown').elementHandle();
  const renderedBefore=await page.locator('#penetration-schedule-breakdown-card').textContent(),requestsBeforeTabs=calculationRequests.length;
  for(const width of [1146,390]){
    await page.setViewportSize({width,height:900});await scheduleTab.click();
    for(const button of [schedulePanel.getByRole('button',{name:'Recalculate Schedule'}),schedulePanel.getByRole('button',{name:'Columns'}),page.locator('#penetration-estimator-add'),page.locator('#penetration-estimator-undo')]){
      assert.equal((await button.boundingBox()).height,42,'The schedule buttons share a 42px height at '+width);
    }
    await breakdownTab.click();await expect(breakdownPanel).toBeVisible();await expect(schedulePanel).toBeHidden();
    for(const control of [page.locator('#penetration-schedule-view-tabs'),scheduleTab,breakdownTab])assert.equal((await control.boundingBox()).height,42);
    await expect(breakdownTab).toHaveAttribute('aria-selected','true');await expect(scheduleTab).toHaveAttribute('tabindex','-1');
    assert.equal(await page.locator('#penetration-schedule-view-tabs').evaluate(tabs=>tabs.scrollWidth<=tabs.clientWidth),true,'Both Schedule tabs fit without horizontal clipping');
    await expect(breakdownPanel.getByRole('table')).toHaveCount(1);await expect(breakdownPanel.getByRole('table')).toContainText('Subtotal');
    assert.equal(await breakdownPanel.getByRole('table').evaluate(table=>!!table.closest('.penetration-schedule')),false,'Schedule column widths never affect the Breakdown table');
    await page.screenshot({path:path.join(output,`schedule-breakdown-${width}.png`)});
    await breakdownTab.focus();await breakdownTab.press('Home');await expect(scheduleTab).toBeFocused();await expect(schedulePanel).toBeVisible();
    await scheduleTab.press('End');await expect(breakdownTab).toBeFocused();await expect(breakdownPanel).toBeVisible();
    await breakdownTab.press('ArrowRight');await expect(scheduleTab).toBeFocused();await expect(schedulePanel).toBeVisible();
    await scheduleTab.press('ArrowLeft');await expect(breakdownTab).toBeFocused();await expect(breakdownPanel).toBeVisible();
    await scheduleDetails.locator(':scope > summary').click();await expect(scheduleDetails).toHaveJSProperty('open',false);await expect(breakdownTab).toBeHidden();
    await scheduleDetails.locator(':scope > summary').click();await expect(breakdownPanel).toBeVisible();await expect(breakdownTab).toHaveAttribute('aria-selected','true');
  }
  assert.equal(await page.evaluate(node=>node===document.getElementById('penetration-estimator-schedule-body'),scheduleNodes),true);
  assert.equal(await page.evaluate(node=>node===document.getElementById('penetration-schedule-breakdown'),breakdownNode),true);
  assert.equal(await page.locator('#penetration-schedule-breakdown-card').textContent(),renderedBefore);
  assert.equal(calculationRequests.length,requestsBeforeTabs,'Tab/collapse/navigation presentation never recalculates');assert.deepEqual(await snapshot(),before);
  await scheduleNodes.dispose();await breakdownNode.dispose();await page.setViewportSize({width:1146,height:900});
  const toggle = page.locator('[aria-controls="firestopping-item-document-actions"]'), menu = page.locator('#firestopping-item-document-actions');
  await expect(menu.getByRole('button',{includeHidden:true})).toHaveCount(2);
  await expect(menu.locator('.download-format')).toHaveText(['XLSX','PDF']);
  for (const [extension, id] of [['pdf','penetration-item-pdf'],['xlsx','penetration-item-excel']]) {
    await toggle.click(); await expect(menu).toBeVisible(); await expect(page.locator(`#${id}`)).toHaveAccessibleName('Item Details');
    const target=path.join(output,`CEASEFIRE-Firestopping-Item.${extension}`);
    const {capture,bytes}=await referenceExport(page,{extension,endpoint:`/api/penetration/item.${extension}`,target,
      action:()=>page.locator(`#${id}`).click()});
    assert.deepEqual(capture.item, before.penetration.composer.rows[0]);
    assert.equal(capture.rows, undefined); assert.equal(capture.draft, undefined);
    if (extension === 'pdf') fs.writeFileSync(path.join(output, 'captured-item.json'), JSON.stringify(capture, null, 2));
    itemExports.push({extension,path:target,sha256:hash(bytes),capture});
    await expect(menu).toBeHidden(); await expect(page.locator(`#${id}`)).toHaveAttribute('aria-busy', 'false');
    assert.deepEqual(await snapshot(), before, 'Downloading preserves unsaved Item, Schedule, pricing, settings and calculator drafts');
  }
  await openProjectSection(page,'documentation');
  async function revealSchedule(format) {
    const row = page.locator(`#documentation-${format}-rows tr[data-document-kind="firestopping.schedule.${format}"]`);
    await expect(row).toBeAttached();
    if (!await row.isVisible()) {
      await row.locator('xpath=preceding-sibling::tr[contains(@class,"documentation-group")][1]').getByRole('button').click();
    }
  }
  await revealSchedule('pdf');
  const scheduleReply=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/penetration/report.pdf'&&reply.request().method()==='POST');
  await page.locator('button[data-document-kind="firestopping.schedule.pdf"]').click();const response=await scheduleReply;assert.equal(response.status(),200,await response.text());
  const scheduleCapture=response.request().postDataJSON(),scheduleFile=await response.json();assert.equal(scheduleFile.saved,true);
  assert.deepEqual(scheduleCapture.draft,before.penetration.draft);assert.deepEqual(scheduleCapture.configuration,before.pricing);assert.equal(scheduleCapture.item,undefined);assert.equal(scheduleCapture.diagram,undefined);
  const scheduleRelative=path.relative(output,scheduleFile.path);assert.ok(scheduleRelative&&!scheduleRelative.startsWith('..')&&!path.isAbsolute(scheduleRelative));
  const scheduleContent=spawnSync(python,['-c',String.raw`
import re
import sys
from pypdf import PdfReader

pages = PdfReader(sys.argv[1]).pages
first = ' '.join(pages[0].extract_text().split())
text = '\n'.join(page.extract_text() for page in pages)
assert first.count('FIRESTOPPING SCHEDULE') == 1, first
assert re.search(r'Site Address.*? Date \d{2}/\d{2}/\d{4}', first), first
assert all('FIRESTOPPING SCHEDULE' not in page.extract_text() for page in pages[1:])
assert 'Copper Pipes' in text and '4.00' in text
assert '2.12' not in text and 'CURRENT UNSAVED - EXPORT THIS ITEM ONLY' not in text
assert all(image.image.size != (320, 160) for page in pages for image in page.images)
`,scheduleFile.path],{cwd:root,windowsHide:true,encoding:'utf8'});
  assert.equal(scheduleContent.status,0,scheduleContent.stderr);
  assert.deepEqual(await snapshot(),before,'New Schedule entry preserves current unsaved item and independent Schedule');
  const scheduleExport={path:scheduleFile.path,sha256:hash(fs.readFileSync(scheduleFile.path)),capture:scheduleCapture,independentContent:true};
  await revealSchedule('xlsx');
  const scheduleWorkbookReply=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/penetration/register.xlsx'&&reply.request().method()==='POST');
  await page.locator('button[data-document-kind="firestopping.schedule.xlsx"]').click();const workbookResponse=await scheduleWorkbookReply;assert.equal(workbookResponse.status(),200,await workbookResponse.text());
  const workbookCapture=workbookResponse.request().postDataJSON(),workbookFile=await workbookResponse.json();assert.equal(workbookFile.saved,true);assert.deepEqual(workbookCapture.draft,before.penetration.draft);assert.deepEqual(workbookCapture.configuration,before.pricing);assert.equal(workbookCapture.item,undefined);assert.equal(workbookCapture.diagram,undefined);
  const workbookRelative=path.relative(output,workbookFile.path);assert.ok(workbookRelative&&!workbookRelative.startsWith('..')&&!path.isAbsolute(workbookRelative));assert.equal(fs.readFileSync(workbookFile.path).subarray(0,2).toString(),'PK');
  assert.deepEqual(await snapshot(),before,'Moved Schedule XLSX preserves every draft and exact pricing');
  const content = spawnSync(python, [path.join(__dirname, 'penetration_item_export_content.py'), '--directory', output], { cwd: root, windowsHide: true, encoding: 'utf8' }); assert.equal(content.status, 0, `${content.stdout}\n${content.stderr}`);
  await chooseCalculator(page,'Firestopping');await settled();
  await toggle.focus(); await toggle.press('ArrowDown'); await expect(page.locator('#penetration-item-excel')).toBeFocused(); await page.keyboard.press('End'); await expect(page.locator('#penetration-item-pdf')).toBeFocused(); await page.keyboard.press('Escape'); await expect(menu).toBeHidden(); await expect(toggle).toBeFocused();
  for (const width of [1146, 390]) { await page.setViewportSize({ width, height: 900 }); await toggle.click(); await expect(menu).toBeVisible(); await page.screenshot({ path: path.join(output, `item-document-${width}.png`) }); await page.keyboard.press('Escape'); }
  assert.deepEqual(fs.readFileSync(info.project), projectBytes); assert.deepEqual(errors, []);
  for (const [name, expected] of Object.entries(sourceHashes)) assert.equal(hash(fs.readFileSync(path.join(root,name))), expected, `Source unchanged: ${name}`);
  fs.writeFileSync(path.join(output,'result.json'), JSON.stringify({ passed:true, port:info.port, sourceHashes, exports:itemExports, scheduleExport, scheduleWorkbook:{path:workbookFile.path,sha256:hash(fs.readFileSync(workbookFile.path)),capture:workbookCapture}, scheduleTabs:{keyboard:true,retainedNodes:true,unchangedRenderedData:true,noCalculationRequests:true,collapseRetainsSelection:true,viewports:[1146,390]},content:JSON.parse(content.stdout), pipeLabour:{initiallyCollapsed:true,explicitOpenAndCloseRetained:true,bandsUnchanged:true}, independentScheduleRetained:true, savedProjectUnchanged:true, draftUnchanged:true, errors }, null, 2));
  console.log(JSON.stringify({ passed:true, output }));
})().catch(async error => { console.error(error); fs.writeFileSync(path.join(output,'failure.txt'), `${error.stack}\n${logs}`); if(page) await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{}); process.exitCode=1; }).finally(async()=>{ fs.writeFileSync(path.join(output,'server.log'),logs); if(browser) await browser.close(); server.kill(); });
