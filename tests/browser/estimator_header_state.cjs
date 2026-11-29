const {previewTheme, modernThemes, themeIds, themeColors}=require('./theme_navigation.cjs');
const {fillProjectDetails}=require('./project_actions.cjs');
// Main section tabs, saved project names and Firestopping controls use
// real endpoints in an isolated synthetic project folder, never the live app.
const { chromium, expect } = require('@playwright/test');
const { chooseCalculator } = require('./calculator_actions.cjs');
const { referenceFixtureArgs } = require('./reference_fixture.cjs');
const { clickProjectControl, createNewProject } = require('./project_actions.cjs');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', `estimator-header-state-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const assets = ['static/app.js', 'static/index.html', 'static/styles.css', 'static/penetration.js', 'static/penetration.css', 'static/calculators.js', 'static/icons/schedule-add.png', 'static/icons/takeoff-transfer.png'];
const assetHashes = Object.fromEntries(assets.map(name => [name, sha256(fs.readFileSync(path.join(root, name)))]));
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output, ...referenceFixtureArgs()], { cwd: root, windowsHide: true });
let logs = '', browser, page, info, releaseHeld;
server.stderr.on('data', chunk => { logs += chunk; });
const ready = new Promise((resolve, reject) => {
  let stdout = ''; const timer = setTimeout(() => reject(new Error(`Fixture startup timeout: ${logs}`)), 120000);
  server.stdout.on('data', chunk => { stdout += chunk; if (stdout.includes('\n')) { clearTimeout(timer); try { resolve(JSON.parse(stdout.split('\n')[0])); } catch (error) { reject(error); } } });
  server.once('error', error => { clearTimeout(timer); reject(error); });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture exited ${code}: ${logs}`)); });
});
const errors = [], calculations = [], checks = {};
async function idle() { await page.waitForFunction(() => { const status = window.CeasefireDesktop?.status(); return status?.ready && !status.busy; }); }
async function settledEstimate() { await expect(page.locator('#estimator-main .summary-card')).toHaveAttribute('aria-busy', 'false'); }
async function snapshot() { return page.evaluate(() => ({ details: window.CeasefireProject.details(), pricing: window.CeasefireProject.configuration(), calculators: window.CeasefireCalculators.projectSnapshot(), penetration: window.CeasefirePenetrations.projectSnapshot() })); }
async function response(action, pathname, matches = () => true) {
  const pending = page.waitForResponse(reply => new URL(reply.url()).pathname === pathname && reply.request().method() === 'POST' && matches(reply)); pending.catch(() => {});
  await action(); const reply = await pending; assert.equal(reply.status(), 200, await reply.text()); return reply.json();
}
async function mainTab(key) {
  const tab=page.locator(`#main-tab-${key}`);await tab.click();
  await expect(tab).toHaveAttribute('aria-selected','true');await expect(page.locator(`#main-panel-${key}`)).toBeVisible();
  await expect(page.locator('#main-section-workspace [role="tabpanel"]:visible')).toHaveCount(2);
  await expect(page.locator('#main-section-tabs [aria-selected="true"]')).toHaveCount(1);
  await expect(page.locator('#main-output-tabs [aria-selected="true"]')).toHaveCount(1);
}
async function headerTitle(title) {
  const label = page.locator('#header-project-name'); await expect(label).toHaveText(title || 'Projects'); await expect(label).toHaveAttribute('title', title || 'Projects');
  await expect(label).toBeVisible();
  assert.equal(await label.locator('*').count(), 0, 'Quote names must remain plain text');
}
function retainedScopes(value) { return { pricing: value.pricing, calculators: value.calculators, globals: value.penetration.composer.globals, schedule: value.penetration.draft }; }
async function checkFirestoppingFields(name) {
  const fields = page.locator('#penetration-row-fields');
  const controls = fields.locator('[data-penetration-field]:visible');
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height:1000});
    const sizes = await controls.evaluateAll(nodes => nodes.map(node => ({
      column:node.dataset.penetrationField, height:node.getBoundingClientRect().height
    })));
    assert.ok(sizes.length >= 4);
    assert.ok(sizes.every(field => field.height === 42), JSON.stringify({name,width,sizes}));
    await fields.screenshot({path:path.join(output,`firestopping-${name}-${width}.png`)});
  }
  await page.setViewportSize({width:1440,height:1100});
}
async function checkEstimateHeadingAndTabs() {
  await chooseCalculator(page, 'Duct');
  await expect(page.locator('#calculator-title')).toBeVisible();
  await page.getByRole('button', { name: 'Estimates', exact: true }).click();
  await settledEstimate();
  const heading = page.getByRole('heading', { name: 'Estimate', level: 1, exact: true });
  await expect(heading).toBeVisible();
  await expect(page.locator('.estimate-banner-heading .eyebrow')).toHaveCount(0);
  const paints = [];
  for (const width of [1915, 913, 390]) {
    await page.setViewportSize({ width, height: 930 });
    for (const theme of themeIds) {
      await page.evaluate(previewTheme,theme);
      const titleSize = await page.locator('#calculator-title').evaluate(el => getComputedStyle(el).fontSize);
      await expect(heading).toHaveCSS('font-size', titleSize);
      const sidebar=modernThemes.includes(theme), classic=theme==='ceasefire', angular=theme==='cyberpunk-classifire';
      const colors=classic ? {} : await themeColors(page,['theme-navigation','theme-edge','theme-focus','theme-on-nav','ink','muted']);
      for (const [id, background] of [['main-section-tabs', 'rgb(13, 11, 14)'], ['main-output-tabs', 'rgb(9, 11, 14)']]) {
        const strip = page.locator('#' + id), tabs = strip.getByRole('tab');
        await tabs.first().focus();
        await tabs.first().press('End');
        await expect(tabs.last()).toBeFocused();
        await expect(tabs.last()).toHaveAttribute('aria-selected', 'true');
        await expect(tabs.last()).toHaveCSS('outline-style','solid');
        await expect(tabs.last()).toHaveCSS('outline-color',sidebar ? colors['theme-focus'] : 'rgb(255, 255, 255)');
        await expect(tabs.last()).toBeInViewport();
        await tabs.last().press('Home');
        await expect(tabs.first()).toBeFocused();
        const paint = await strip.evaluate(el => {
          const s = getComputedStyle(el), tab = getComputedStyle(el.querySelector('[aria-selected=false]'));
          return { background:s.backgroundColor, corners:[s.borderTopLeftRadius,s.borderTopRightRadius,s.borderBottomLeftRadius,s.borderBottomRightRadius],
            inactiveFill:tab.backgroundColor, inactiveText:tab.color, scroll:s.overflowX };
        });
        const stripBackground=sidebar || angular ? 'rgba(0, 0, 0, 0)' : classic ? background : colors['theme-navigation'];
        assert.equal(paint.background,stripBackground);
        const divider = await strip.evaluate(el => {
          const bar=el.getBoundingClientRect(), line=el.nextElementSibling.getBoundingClientRect();
          return {left:line.left-bar.left,right:line.right-bar.right,top:line.top-bar.bottom,height:line.height,color:getComputedStyle(el.nextElementSibling).backgroundColor};
        });
        assert.deepEqual(divider,{left:0,right:0,top:0,height:1,color:classic ? 'rgb(237, 0, 27)' : colors['theme-edge']});
        await expect(strip).toHaveCSS('border-bottom-width','0px');
        const activeInk=sidebar ? colors.ink : 'rgb(255, 255, 255)';
        await expect(tabs.first()).toHaveCSS('border-bottom-color',activeInk);
        const marker=await tabs.first().evaluate(el=>getComputedStyle(el).boxShadow);
        assert.ok(marker.includes('inset') && marker.includes(theme.startsWith('cyberpunk') ? colors['theme-edge'] : activeInk),marker);
        assert.equal((await strip.boundingBox()).height,42,JSON.stringify({width,theme,id}));
        assert.ok((await tabs.evaluateAll(items=>items.map(item=>item.getBoundingClientRect().height))).every(value=>value===42));
        if(width===390 && id==='main-section-tabs')assert.ok(await strip.evaluate(el=>el.scrollWidth>el.clientWidth));
        const rounded=paint.corners.map(radius=>parseFloat(radius)>0);
        assert.deepEqual(rounded,angular ? [false,true,false,true] : Array(4).fill(!sidebar));
        assert.equal(paint.inactiveFill, 'rgba(0, 0, 0, 0)');
        if(classic) assert.ok(paint.inactiveText.match(/\d+/g).slice(0,3).every(channel=>Number(channel)>=180));
        else assert.equal(paint.inactiveText,sidebar ? colors.muted : colors['theme-on-nav']);
        assert.equal(paint.scroll, 'auto');
        paints.push({ width, theme, id, titleSize, paint });
      }
      if (theme === 'ceasefire' && (width === 1915 || width === 390)) {
        for (const id of ['main-section-tabs', 'main-output-tabs']) {
          await page.locator('#' + id).screenshot({path:path.join(output, id + '-' + width + '.png')});
        }
        if (width === 1915) {
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.screenshot({path:path.join(output, 'estimate-heading-and-inputs.png')});
        }
      }
    }
  }
  checks.estimateHeadingAndTabPaint = { paints };
  await page.evaluate(previewTheme,'ceasefire');
  await page.setViewportSize({width:1440,height:1100});
}
(async () => {
  info = await ready; assert.notEqual(info.port, 8765);
  browser = await chromium.launch({ headless: true }); page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 }); page.setDefaultTimeout(45000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/calculate') calculations.push(request.postDataJSON()); });
  await page.addInitScript(() => { window.qaCsp = []; document.addEventListener('securitypolicyviolation', event => window.qaCsp.push({ directive: event.effectiveDirective, blocked: event.blockedURI })); });
  const initial = await page.goto(`http://127.0.0.1:${info.port}/`); assert.ok(!initial.headers()['content-security-policy'].includes('unsafe-inline')); await idle();
  for (const asset of assets) {
    const served = await page.request.get(`http://127.0.0.1:${info.port}/${asset === 'static/index.html' ? '' : asset.slice('static/'.length)}`);
    assert.equal(served.status(), 200); assert.equal(sha256(await served.body()), assetHashes[asset]);
  }
  await headerTitle(''); await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()); await idle();
  await checkEstimateHeadingAndTabs();
  await mainTab('teams-crews');
  const masking = page.locator('#input-D7'), active = await masking.locator('option').evaluateAll(options => options.find(option => option.value && option.value.trim().toLowerCase() !== 'n/a').value);
  const inactive = await masking.locator('option').evaluateAll(options => options.find(option => option.value.trim().toLowerCase() === 'n/a').value);
  await masking.selectOption(active); await settledEstimate();await expect(page.locator('#main-tab-teams-crews')).toHaveAttribute('aria-selected','true');
  await mainTab('additions');await page.locator('#input-F26').fill('1.234567891');await page.locator('#input-F26').press('Tab');await settledEstimate();
  const originalInputs=calculations.at(-1).inputs,scopesBefore=await snapshot();assert.equal(originalInputs.F26,1.23,'Native numeric editing retains the established two-decimal entry rule');
  const projection=await page.request.post(`http://127.0.0.1:${info.port}/api/calculate`,{data:calculations.at(-1)});
  await expect(projection).toBeOK();
  const {materials,labour:labourResult}=await projection.json();
  const visible=value=>!Number.isFinite(value)||Math.abs(value)>=0.005;
  await mainTab('material-breakdown');
  const pricedMaterials=materials.filter(row=>visible(row.total));
  await expect(page.locator('#material-results tr:has(.numeric) td:first-child')).toHaveText(pricedMaterials.map(row=>row.name));
  if(!pricedMaterials.length)await expect(page.locator('#material-results td')).toHaveText(materials.length?'No material costs.':'No material requirements.');
  await mainTab('labour-breakdown');
  const activities=labourResult.tasks.filter(task=>task.source!=='firestopping').map(task=>[task.name,task.days]);
  if(labourResult.tasks.some(task=>task.source==='firestopping'))activities.push(['Firestopping',labourResult.firestopping_days]);
  activities.push(['Masking / cleaning',labourResult.masking_days],['Extra labour',labourResult.extra_days],['Mobilisation allowance',labourResult.mobilisation_days],['Total project days',labourResult.total_days]);
  await expect(page.locator('#labour-results th')).toHaveText(activities.filter(([,days])=>visible(days)).map(([label])=>label));
  assert.ok(activities.some(([,days])=>!visible(days))&&activities.some(([,days])=>visible(days)));
  await mainTab('material-breakdown');
  const tabKeys=await page.locator('#main-section-tabs [role="tab"]').evaluateAll(tabs=>tabs.map(tab=>tab.dataset.mainSectionTab));
  const outputKeys=await page.locator('#main-output-tabs [role="tab"]').evaluateAll(tabs=>tabs.map(tab=>tab.dataset.mainSectionTab));
  assert.deepEqual(tabKeys,['access-travel','teams-crews','materials','masking-cleaning','additions']);
  assert.deepEqual(outputKeys,['material-breakdown','labour-breakdown','firestopping-schedule','firestopping-breakdown']);
  const choices=await page.locator('#estimator-main select[data-cell]').evaluateAll(selects=>selects.map(select=>({value:select.value,selected:select.selectedOptions[0]?.textContent,labels:[...select.options].map(option=>option.textContent)})));
  assert.ok(choices.length>0);
  for(const choice of choices){assert.ok(!choice.labels.includes('(blank)'));assert.equal(choice.labels.filter(label=>label==='N/A').length,1);if(choice.value==='')assert.equal(choice.selected,'N/A');}
  await mainTab('additions');await expect(page.locator('#main-panel-additions #main-panel-global-adjustments')).toBeVisible();
  await expect(page.locator('#main-tab-global-adjustments')).toHaveCount(0);
  await expect(page.locator('#main-tab-materials')).toHaveText('Materials');
  const requestCount=calculations.length;
  for(const key of tabKeys)await mainTab(key);
  await mainTab('additions');const originalAddition=await page.locator('#input-F26').elementHandle(),originalAdditionValue=await page.locator('#input-F26').inputValue();
  for(const key of outputKeys){await mainTab(key);await expect(page.locator('#main-tab-additions')).toHaveAttribute('aria-selected','true');await expect(page.locator('#main-panel-additions')).toBeVisible();assert.equal(await page.evaluate(input=>document.getElementById('input-F26')===input,originalAddition),true,'Output selection retains the original input element');await expect(page.locator('#input-F26')).toHaveValue(originalAdditionValue);}
  await originalAddition.dispose();
  assert.equal(calculations.length,requestCount,'Section switches do not calculate or mutate inputs');assert.deepEqual(await snapshot(),scopesBefore);
  await mainTab('teams-crews');await masking.selectOption(inactive);await settledEstimate();
  await expect(page.locator('#main-tab-masking-cleaning')).toHaveCount(0);await expect(page.locator('#main-tab-teams-crews')).toHaveAttribute('aria-selected','true');
  await masking.selectOption(active);await settledEstimate();await expect(page.locator('#main-tab-masking-cleaning')).toHaveCount(1);await expect(page.locator('#main-tab-teams-crews')).toHaveAttribute('aria-selected','true');
  assert.deepEqual(calculations.at(-1).inputs,originalInputs);assert.deepEqual(await snapshot(),scopesBefore);
  await expect(page.locator('#main-tab-firestopping-breakdown')).toHaveAttribute('aria-selected','true');
  checks.mainTabs={allSectionsReachable:true,oneVisiblePanelPerGroup:true,independentSelections:true,originalControlsRetained:true,tabSwitchesDoNotCalculate:true,conditionalMaskingRetainsSelection:true,exactInputPrecision:originalInputs.F26,unrelatedDraftsAndPricesUnchanged:true,viewports:[]};
  for(const width of [1440,1146,817,390]){
    await page.setViewportSize({width,height:1100});await mainTab('access-travel');
    const first=page.locator('#main-tab-access-travel'),lastInput=page.locator('#main-tab-additions');await first.focus();await first.press('End');await expect(lastInput).toBeFocused();await expect(lastInput).toHaveAttribute('aria-selected','true');
    await lastInput.press('ArrowRight');await expect(first).toBeFocused();await expect(first).toHaveAttribute('aria-selected','true');
    await first.press('ArrowLeft');await expect(lastInput).toBeFocused();await lastInput.press('Home');await expect(first).toBeFocused();
    const firstOutput=page.locator('#main-tab-material-breakdown'),lastOutput=page.locator('#main-tab-firestopping-breakdown');await firstOutput.focus();await firstOutput.press('End');await expect(lastOutput).toBeFocused();await lastOutput.press('ArrowRight');await expect(firstOutput).toBeFocused();await firstOutput.press('ArrowLeft');await expect(lastOutput).toBeFocused();await lastOutput.press('Home');await expect(firstOutput).toBeFocused();await expect(first).toHaveAttribute('aria-selected','true');
    await mainTab('additions');await expect(page.locator('#input-F26')).toHaveValue('1.23');
    const geometry=await page.evaluate(()=>{const box=selector=>{const b=document.querySelector(selector).getBoundingClientRect();return{left:b.left,right:b.right,top:b.top,bottom:b.bottom}};return{controls:box('.project-estimate-controls'),tabs:box('#main-section-tabs'),panel:box('#main-panel-additions'),outputs:box('#main-output-workspace'),summary:box('#estimator-main .summary-card'),pageWidth:document.documentElement.scrollWidth,details:document.querySelectorAll('.estimate-main details:not(.penetration-output-group)').length}});
    assert.equal(geometry.details,0);assert.ok(geometry.tabs.top>=geometry.controls.bottom);assert.ok(geometry.tabs.left>=0&&geometry.tabs.right<=width+1);assert.ok(geometry.panel.right<=width+1);assert.ok(geometry.outputs.top>=geometry.panel.bottom,'Schedules and breakdowns stay below the visible input card');assert.ok(geometry.outputs.right<=width+1);assert.ok(geometry.pageWidth<=width);
    if(width>880)assert.ok(geometry.summary.left>=geometry.panel.right,'Estimate Summary stays to the right');
    assert.deepEqual(await snapshot(),scopesBefore);checks.mainTabs.viewports.push({width,geometry});
    if([1440,390].includes(width))await page.screenshot({path:path.join(output,`main-tabs-${width}.png`),fullPage:true});
  }
  await page.setViewportSize({width:1440,height:1100});

  await expect(page.locator('#project-no')).toHaveAttribute('readonly',''); await fillProjectDetails(page,{'client':'<saved quote> & Client'}); await fillProjectDetails(page,{'site-address':'Fixture site'});
  await headerTitle('');
  const saved = await response(() => clickProjectControl(page, 'Save'), '/api/project/save-as'); await idle(); await settledEstimate();
  const savedTitle = saved.project.estimate.title; assert.equal(saved.file.title, savedTitle); assert.notEqual(savedTitle, path.basename(info.project)); await headerTitle(savedTitle);
  const savedSnapshot = await snapshot(), beforeSavedFile = fs.readFileSync(info.project); assert.equal(saved.project.estimate.inputs.F26, originalInputs.F26);
  await fillProjectDetails(page,{'client':'Captured save client'}); await expect(page.locator('#project-save-state')).toHaveText('Unsaved changes'); await headerTitle(savedTitle);
  const entered = deferred(), release = deferred(); releaseHeld = release.resolve;
  let captured;
  await page.route('**/api/project/save', async route => { captured = route.request().postDataJSON(); entered.resolve(); await release.promise; const reply = await route.fetch(); await route.fulfill({ response: reply }); });
  const heldSave = response(() => clickProjectControl(page, 'Save'), '/api/project/save'); heldSave.catch(() => {}); await Promise.race([entered.promise, heldSave]);
  await expect(page.locator('#project-save-state')).toHaveText('Working…'); await headerTitle(savedTitle);
  await fillProjectDetails(page,{'client':'Later unsaved client'}, {waitForIdle:false}); await headerTitle(savedTitle); assert.deepEqual(fs.readFileSync(info.project), beforeSavedFile);
  release.resolve(); const heldReply = await heldSave; await idle(); await page.unroute('**/api/project/save'); releaseHeld = null;
  await headerTitle(captured.estimate.title); await expect(page.locator('#project-save-state')).toHaveText('Unsaved changes'); await expect(page.locator('#client')).toHaveValue('Later unsaved client');
  await expect(page.locator('#app-message')).toHaveText('Later edits are not included and still need saving.');
  await expect(page.locator('#app-message')).not.toContainText(/\[object Object\]|Project saved to/);
  assert.equal(heldReply.file.title, captured.estimate.title); assert.equal(JSON.parse(fs.readFileSync(info.project)).estimate.client, 'Captured save client');
  assert.deepEqual((await snapshot()).pricing, savedSnapshot.pricing); assert.deepEqual((await snapshot()).calculators, savedSnapshot.calculators); assert.deepEqual((await snapshot()).penetration, savedSnapshot.penetration);
  checks.savedName = { plainText: true, differsFromFilename: true, dirtyEditsRetainSavedTitle: true, busyRetainsSavedTitle: true, savedTitleUsesCapturedPayload: true, laterEditsRemainUnsaved: true, readableLaterEditsWarning: true };
  await response(() => clickProjectControl(page, 'Load'), '/api/project/open'); await page.getByRole('dialog').getByRole('button', { name: 'Load Project', exact: true }).click(); await idle(); await settledEstimate();
  await headerTitle(captured.estimate.title); await expect(page.locator('#client')).toHaveValue('Captured save client');
  await fillProjectDetails(page,{'client':'Draft before New'});
  const saveControl=path.join(output,'save-dialog-target.json');fs.writeFileSync(saveControl,JSON.stringify({file:'new-project.cf.json'}));
  const freshProject=await createNewProject(page);fs.unlinkSync(saveControl);await idle();await settledEstimate();
  await headerTitle(freshProject.project.estimate.title);await expect(page.locator('#client')).toHaveValue(freshProject.project.estimate.client);
  assert.equal(JSON.parse(fs.readFileSync(info.project)).estimate.client,'Captured save client','Creating a new Project keeps the original saved file');
  await response(() => page.locator('#project-import-file').setInputFiles(info.project), '/api/project/import'); await page.getByRole('dialog').getByRole('button', { name: 'Load Project', exact: true }).click(); await idle(); await settledEstimate();
  await headerTitle(captured.estimate.title); await expect(page.locator('#client')).toHaveValue('Captured save client'); assert.deepEqual((await snapshot()).pricing, savedSnapshot.pricing); assert.deepEqual((await snapshot()).calculators, savedSnapshot.calculators); assert.deepEqual((await snapshot()).penetration, savedSnapshot.penetration);
  checks.savedName.nativeReloadNewAndImport = true;

  // Saved workbook inputs can retain more precision than the native entry
  // display. Load that legitimate state, then prove UI rebuilds preserve it.
  const preciseProject = JSON.parse(fs.readFileSync(info.project)), preciseFile = path.join(output, 'precise-synthetic-project.cf.json');
  preciseProject.estimate.inputs.F26 = 1.234567891;
  const activeEstimate = preciseProject.estimates?.find(entry => entry.id === preciseProject.active_estimate_id);
  if (activeEstimate) activeEstimate.workspace.estimate.inputs.F26 = 1.234567891;
  fs.writeFileSync(preciseFile, JSON.stringify(preciseProject));
  await response(() => page.locator('#project-import-file').setInputFiles(preciseFile), '/api/project/import'); await page.getByRole('dialog').getByRole('button', { name: 'Load Project', exact: true }).click(); await idle(); await settledEstimate();
  await headerTitle(captured.estimate.title); const preciseInputs = calculations.at(-1).inputs, preciseScopes = await snapshot(); assert.equal(preciseInputs.F26, 1.234567891);
  await mainTab('teams-crews'); await page.locator('#input-D7').selectOption(inactive); await settledEstimate(); await page.locator('#input-D7').selectOption(active); await settledEstimate();
  assert.deepEqual(calculations.at(-1).inputs, preciseInputs); assert.deepEqual(await snapshot(), preciseScopes); checks.mainTabs.importedFullPrecisionRetained = preciseInputs.F26;

  // Native schedule edits retain full precision. Quantity controls align with
  // Header actions stay together above Item QTY and Add to Schedule.
  await chooseCalculator(page, 'Firestopping'); await idle(); await expect(page.locator('#estimator-penetration')).toBeVisible();
  const clear = page.locator('#penetration-clear'), add = page.locator('#penetration-add-to-schedule'), library = page.locator('#penetration-add-to-library'), fresh = page.locator('#penetration-estimator-add');
  await expect(page.locator('#penetration-new-item')).toBeHidden(); await expect(page.locator('#penetration-recalculate')).toBeHidden();
  for (const [control, name] of [[clear, 'Clear'], [add, 'Add to Schedule'], [library, 'Add to Library']]) { await expect(control).toBeVisible(); await expect(control).toHaveAccessibleName(name); }
  assert.equal(await clear.locator('svg').innerHTML(), await page.locator('#calculator-reset svg').innerHTML());
  const addIcon = add.locator('img'), originalIcon = fs.readFileSync(path.join(root, 'static/icons/takeoff-transfer.png'));
  await expect(addIcon).toHaveAttribute('src', '/icons/schedule-add.png'); await expect(addIcon).toHaveAttribute('aria-hidden', 'true');
  await expect(addIcon).toHaveJSProperty('complete', true); await expect(addIcon).toHaveJSProperty('naturalWidth', 512); await expect(addIcon).toHaveJSProperty('naturalHeight', 512);
  assert.equal(sha256(originalIcon), '1b5552f06a1cb61d246e969f70a5243883a8ba6b1ddaa5392ddd737d802f1d1b');
  assert.deepEqual(fs.readFileSync(path.join(root, 'static/icons/schedule-add.png')), originalIcon);
  const servedIcon = await page.request.get(new URL('/icons/schedule-add.png', page.url()).href); assert.equal(servedIcon.status(), 200); assert.deepEqual(await servedIcon.body(), originalIcon);
  checks.firestoppingAddIcon = { source: '/icons/schedule-add.png', sha256: sha256(originalIcon), originalLibraryBytes: true, decoded: true };
  checks.firestoppingViewports = [];
  for (const width of [1146, 825, 570, 390]) {
    await page.setViewportSize({ width, height: 1100 });
    const geometry = await page.locator('#penetration-item-quantity [data-penetration-field="O"]').evaluate(element => {
      const ids = ['penetration-clear', 'penetration-add-to-schedule', 'penetration-add-to-library'];
      const bounds = control => { const rectangle = control.getBoundingClientRect(); return { top: rectangle.top, bottom: rectangle.bottom, height: rectangle.height, left: rectangle.left, right: rectangle.right }; };
      const centres = control => { const button = control.getBoundingClientRect(), icon = control.querySelector(control.id === 'penetration-add-to-schedule' ? 'img' : 'svg').getBoundingClientRect(); return { x: icon.x + icon.width / 2 - (button.x + button.width / 2), y: icon.y + icon.height / 2 - (button.y + button.height / 2) }; };
      const pair = document.querySelector('.penetration-library-actions'), documentButton = pair.querySelector('[data-document-menu-toggle]');
      return { input: bounds(element), buttons: Object.fromEntries(ids.map(id => [id, bounds(document.getElementById(id))])), addIcon: bounds(document.querySelector('#penetration-add-to-schedule img')), document: bounds(documentButton), pairGap: parseFloat(getComputedStyle(pair).columnGap), iconOffsets: Object.fromEntries(ids.map(id => [id, centres(document.getElementById(id))])), viewport: innerWidth, pageWidth: document.documentElement.scrollWidth };
    });
    assert.equal(geometry.input.height, 42); for (const [label,button] of Object.entries({...geometry.buttons,document:geometry.document})) { assert.equal(button.height, 42, label+' at '+width); assert.ok(button.left >= 0); assert.ok(button.right <= width); }
    assert.equal(geometry.buttons['penetration-add-to-schedule'].right - geometry.buttons['penetration-add-to-schedule'].left, 42); assert.equal(geometry.addIcon.right - geometry.addIcon.left, 24); assert.equal(geometry.addIcon.height, 24);
    const scheduleButton = geometry.buttons['penetration-add-to-schedule'];
    assert.ok(Math.abs(scheduleButton.top - geometry.input.top) < 1, 'Add to Schedule aligns with Item QTY at '+width);
    assert.ok(Math.abs(scheduleButton.bottom - geometry.input.bottom) < 1);
    const clearButton = geometry.buttons['penetration-clear'];
    assert.ok(Math.abs(clearButton.top - geometry.document.top) < 1, 'Clear shares the Document row at '+width);
    assert.ok(Math.abs(clearButton.left - geometry.document.right - geometry.pairGap) < 1, 'Document immediately precedes Clear at '+width);
    const libraryButton = geometry.buttons['penetration-add-to-library'];
    assert.ok(Math.abs(libraryButton.top - geometry.document.top) < 1, `Document and Library share a row at ${width}`);
    assert.ok(Math.abs(libraryButton.bottom - geometry.document.bottom) < 1);
    assert.ok(Math.abs(libraryButton.left - clearButton.right - geometry.pairGap) < 1, `Clear immediately precedes Library at ${width}`);
    assert.ok(geometry.document.bottom <= geometry.input.top, 'Header actions precede quantity controls at '+width);
    assert.ok(geometry.pageWidth <= width, `Firestopping escaped viewport at ${width}`);
    for (const offset of Object.values(geometry.iconOffsets)) { assert.ok(Math.abs(offset.x) < 1, `Icon is horizontally centred at ${width}`); assert.ok(Math.abs(offset.y) < 1, `Icon is vertically centred at ${width}`); }
    if ([1146, 390].includes(width)) await page.screenshot({ path: path.join(output, `firestopping-controls-${width}.png`), fullPage: true });
    checks.firestoppingViewports.push({ width, geometry });
  }
  await page.setViewportSize({ width: 1440, height: 1100 });
  const mainSchedule = page.locator('details[aria-labelledby="penetration-estimator-schedule-heading"]'); if (!await mainSchedule.evaluate(element => element.open)) await mainSchedule.locator(':scope > summary').click();
  await expect(fresh).toBeVisible(); await expect(fresh).toHaveAccessibleName('Add new item');
  const style = element => ({ color: getComputedStyle(element).color, background: getComputedStyle(element).backgroundColor });
  assert.deepEqual(await fresh.evaluate(style), await page.locator('#penetration-add').evaluate(style), 'Both Firestopping schedules retain the same new-item styling');
  const description = page.locator('#penetration-row-fields [data-penetration-field="T"]'), quantity = page.locator('#penetration-item-quantity [data-penetration-field="O"]');
  for (const [column, value] of [['J', 'Plumbing & Hydraulic'], ['K', 'Copper Pipes'], ['L', 'Core hole'], ['M', 'Vertical'], ['N', '-/120/120'], ['P', 'Concrete/masonry wall']]) await page.locator(`#penetration-row-fields [data-penetration-field="${column}"]`).selectOption(value);
  await page.locator('#penetration-input-groups').getByRole('tab', { name: 'Products and labour', exact: true }).click();
  await checkFirestoppingFields('products');
  const crew = page.locator('#penetration-row-fields [data-penetration-field="W"]'); await crew.selectOption(await crew.locator('option').evaluateAll(options => options.find(option => option.value && !option.disabled).value));
  await page.locator('#penetration-input-groups').getByRole('tab', { name: 'Other', exact: true }).click();
  await checkFirestoppingFields('other');
  const labour = page.locator('#penetration-row-fields [data-penetration-field="AH"]'); await labour.fill('1'); await labour.press('Tab');
  await page.locator('#penetration-input-groups').getByRole('tab', { name: 'Details', exact: true }).click();
  await description.fill('Native button precision item'); await description.press('Tab');
  const calculated = await response(async () => { await quantity.fill('3.123456789'); await quantity.press('Tab'); }, '/api/penetration/calculate', reply => { const inputs = reply.request().postDataJSON()?.draft?.rows?.[0]?.inputs; return inputs?.O === 3.123456789 && inputs?.T === 'Native button precision item'; });
  await expect(page.locator('#penetration-recalculate')).toHaveAttribute('aria-busy', 'false'); await idle();
  assert.deepEqual(calculated.rows[0].errors, []); assert.ok(Number.isFinite(calculated.rows[0].outputs.H)); assert.ok(calculated.rows[0].outputs.H > 0, 'The test adds a valid priced labour item');
  const beforeAdd = await snapshot(); await add.click(); await expect(add).toHaveAttribute('aria-busy', 'false'); await idle();
  const afterAdd = await snapshot(); assert.equal(afterAdd.penetration.draft.rows.length, beforeAdd.penetration.draft.rows.length + 1);
  assert.deepEqual(afterAdd.penetration.draft.rows.slice(0, -1), beforeAdd.penetration.draft.rows); const added = afterAdd.penetration.draft.rows.at(-1);
  assert.equal(added.inputs.O, 3.123456789); assert.equal(added.inputs.T, 'Native button precision item'); assert.deepEqual(afterAdd.pricing, beforeAdd.pricing); assert.deepEqual(afterAdd.calculators, beforeAdd.calculators); assert.deepEqual(afterAdd.penetration.draft.globals, beforeAdd.penetration.draft.globals);
  await clear.click(); await page.getByRole('dialog').getByRole('button', { name: 'Yes', exact: true }).click();
  await expect(description).toHaveValue(''); await expect(quantity).toHaveValue(''); await idle();
  const cleared = await snapshot(); assert.deepEqual(retainedScopes(cleared), retainedScopes(afterAdd)); assert.deepEqual(cleared.penetration.composer.rows[0].inputs, {});
  await response(async () => { await description.fill('Pending current copy'); await description.press('Tab'); }, '/api/penetration/calculate', reply => reply.request().postDataJSON()?.draft?.rows?.[0]?.inputs?.T === 'Pending current copy'); await expect(page.locator('#penetration-recalculate')).toHaveAttribute('aria-busy', 'false'); await idle();
  await fresh.click(); await page.getByRole('dialog').getByRole('button', { name: 'New item', exact: true }).click(); await expect(description).not.toHaveValue('Pending current copy'); await idle();
  const renewed = await snapshot(); assert.deepEqual(retainedScopes(renewed), retainedScopes(afterAdd)); assert.notEqual(renewed.penetration.composer.rows[0].inputs.T, 'Pending current copy');
  checks.firestoppingActions = { addInsertsExactlyOneRow: true, scheduleQuantityPrecision: added.inputs.O, unrelatedRowsAndCalculatorsAndPricesRetained: true, clearAffectsOnlyCurrentCopy: true, newItemPreservesScheduleAndSettings: true, matchingScheduleNewItemActions: true, headerNewAndRecalculateHidden: true, requiredDetailsPresentForNewEntry: true, fieldEditCalculatesAutomatically: true };
  assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.qaCsp), []);
  for (const asset of assets) assert.equal(sha256(fs.readFileSync(path.join(root, asset))), assetHashes[asset], 'Sources stayed fixed during the full browser journey');
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, port: info.port, disposable: true, assetHashes, checks, consoleErrors: errors, cspViolations: [], limits: ['Synthetic fixture only; no live application or existing project touched.', 'Held Save response verifies captured versus later edits; successful file writes use the real endpoint.'] }, null, 2));
  console.log(JSON.stringify({ passed: true, output, port: info.port }));
})().catch(async error => {
  console.error(error); fs.writeFileSync(path.join(output, 'failure.txt'), `${error.stack}\n${logs}`); if (page) await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {}); process.exitCode = 1;
}).finally(async () => { releaseHeld?.(); fs.writeFileSync(path.join(output, 'server.log'), logs); if (browser) await browser.close(); server.kill(); });
