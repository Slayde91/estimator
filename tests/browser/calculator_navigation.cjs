const { referenceFixtureArgs, verifyWorkstationCatalogue } = require('./reference_fixture.cjs');
const { referenceExport } = require('./reference_export.cjs');
const { chooseLibrary } = require('./section_navigation.cjs');
// Native navigation acceptance in a disposable database. Hover,
// keyboard and touch must select the existing workspaces without replacing drafts.
const { chromium, expect } = require('@playwright/test');
const { chooseCalculator } = require('./calculator_actions.cjs');
const { checkAllowances, checkToolbar, checkWorkbookControls, checkWorkbookDivider } = require('./calculator_toolbar_layout.cjs');
const { clickProjectControl, prepareProjectForSave } = require('./project_actions.cjs');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', `calculator-navigation-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const assets = ['static/app.js', 'static/calculators.js', 'static/calculators.css', 'static/index.html', 'static/styles.css', 'static/penetration.js'];
const assetHashes = Object.fromEntries(assets.map(name => [name, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, name))).digest('hex')]));
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output, ...referenceFixtureArgs()], { cwd: root, windowsHide: true });
let logs = '', browser, page, info;
server.stderr.on('data', data => { logs += data; });
const ready = new Promise((resolve, reject) => {
  let stdout = ''; const timer = setTimeout(() => reject(new Error(`Fixture startup timeout: ${logs}`)), 120000);
  server.stdout.on('data', data => { stdout += data; if (stdout.includes('\n')) { clearTimeout(timer); try { resolve(JSON.parse(stdout.split('\n')[0])); } catch (error) { reject(error); } } });
  server.once('error', error => { clearTimeout(timer); reject(error); });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture exited ${code}: ${logs}`)); });
});
const errors = [], requests = [], evidence = {};
const destinations = ['Duct', 'Firestopping', 'Steel›'];
function monitor(target) {
  target.setDefaultTimeout(60000); target.on('pageerror', error => errors.push(error.message));
  target.on('request', request => requests.push({ method: request.method(), path: new URL(request.url()).pathname }));
  return target.addInitScript(() => { window.qaCsp = []; document.addEventListener('securitypolicyviolation', event => window.qaCsp.push({ directive: event.effectiveDirective, blocked: event.blockedURI })); });
}
async function idle(target = page) { await target.waitForFunction(() => { const status = window.CeasefireDesktop?.status(); return status?.ready && !status.busy; }); }
async function snapshots() { return page.evaluate(() => ({ calculators: window.CeasefireCalculators.projectSnapshot(), penetration: window.CeasefirePenetrations.projectSnapshot(), pricing: window.CeasefireProject.configuration(), details: window.CeasefireProject.details() })); }
async function workbook(title) {
  await expect(page.locator('#calculator-workspace')).toBeVisible(); await expect(page.locator('#estimator-penetration')).toBeHidden();
  await expect(page.locator('#calculator-title')).toHaveText(title); await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy', 'false', { timeout: 60000 });
}
(async () => {
  info = await ready; await verifyWorkstationCatalogue(info); assert.notEqual(info.port, 8765); browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }); await monitor(page);
  const response = await page.goto(`http://127.0.0.1:${info.port}/`); assert.ok(!response.headers()['content-security-policy'].includes('unsafe-inline')); await idle();
  await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()); await idle();
  await prepareProjectForSave(page);
  const saveReply = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/project/save-as' && reply.request().method() === 'POST');
  await clickProjectControl(page, 'Save'); assert.equal((await saveReply).status(), 200); await idle();
  const initialSavedProject = JSON.parse(fs.readFileSync(info.project, 'utf8'));
  await page.getByRole('button', { name: 'Calculators', exact: true }).click(); await expect(page.locator('#calculator-steel-hub')).toHaveCount(0); await expect(page.locator('#estimator-penetration')).toBeVisible(); await expect(page.locator('#calculator-workspace')).toBeHidden();
  await expect(page.locator('#calculator-kind-pages')).toBeVisible();
  await expect(page.locator('#calculator-kind-pages [aria-pressed="true"]')).toHaveText('Firestopping');
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  evidence.initialCalculator = 'Firestopping';
  const calculationRequests = () => requests.filter(item => item.path.startsWith('/api/calculators/')).length;
  const before = await snapshots(), beforeRequests = calculationRequests();
  const estimateToggle=page.getByRole('button',{name:'Estimates',exact:true}), estimates=page.getByRole('group',{name:'Choose an estimate',exact:true});
  await estimateToggle.hover();await expect(estimates).toBeVisible();
  assert.deepEqual(await estimates.getByRole('button').allTextContents(),['Estimate']);
  assert.deepEqual(await snapshots(),before);assert.equal(calculationRequests(),beforeRequests);
  await chooseCalculator(page,'Firestopping');await idle();
  await expect(page.locator('#view-calculators')).toBeVisible();await expect(page.locator('#view-estimate')).toBeHidden();
  await expect(page.locator('#estimator-penetration')).toBeVisible();await expect(page.locator('#estimator-main')).toBeHidden();
  await estimateToggle.hover();await estimates.getByRole('button',{name:'Estimate',exact:true}).click();await idle();
  await expect(page.locator('#estimator-main')).toBeVisible();await expect(page.locator('#estimator-penetration')).toBeHidden();
  assert.deepEqual(await snapshots(),before);
  const toggle = page.getByRole('button', { name: 'Calculators', exact: true }), menu = page.getByRole('group', { name: 'Choose a calculator', exact: true });
  await expect(page.locator('#calculator-list')).toHaveCount(0); await expect(page.locator('.calculator-choice')).toHaveCount(0);
  await toggle.hover(); await expect(toggle).toHaveAttribute('aria-expanded', 'true'); await expect(menu).toBeVisible();
  const topChoices=menu.locator(':scope > button, :scope > .section-navigation-branch > button'),steel=page.locator('#steel-calculator-navigation-toggle'),steelMenu=page.locator('#steel-calculator-navigation-menu');
  assert.deepEqual(await topChoices.allTextContents(), destinations);await expect(steelMenu).toBeHidden();
  await page.mouse.move(0, 0); await expect(menu).toBeHidden(); assert.deepEqual(await snapshots(), before);
  assert.equal(calculationRequests(), beforeRequests, 'Hover must not open a calculator or make a calculation request');
  evidence.hover = { destinations, changedDrafts: false, openedCalculator: false, requestedCalculation: false };

  await toggle.focus(); await expect(menu).toBeVisible(); await toggle.press('ArrowDown'); await expect(menu.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('End'); await expect(steel).toBeFocused();await expect(steelMenu).toBeVisible();
  await page.keyboard.press('ArrowRight');await expect(steelMenu.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('ArrowLeft');await expect(steel).toBeFocused();await expect(steelMenu).toBeHidden();
  await page.keyboard.press('ArrowDown'); await expect(topChoices.first()).toBeFocused();
  await page.keyboard.press('ArrowUp'); await expect(steel).toBeFocused();
  await page.keyboard.press('Home'); await expect(menu.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Escape'); await expect(toggle).toBeFocused(); await expect(toggle).toHaveAttribute('aria-expanded', 'false'); await expect(menu).toBeHidden();
  assert.deepEqual(await snapshots(), before);
  await toggle.press('ArrowDown');await page.keyboard.press('End');await expect(steel).toBeFocused();await page.keyboard.press('Enter');await expect(steelMenu).toBeVisible();
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowDown');await expect(steelMenu.getByRole('button',{name:'Steel (intumescent)',exact:true})).toBeFocused();
  await page.keyboard.press('ArrowDown');await expect(steelMenu.getByRole('button',{name:'Steel (board)',exact:true})).toBeFocused();
  await page.keyboard.press('Escape');await expect(steel).toBeFocused();await expect(steelMenu).toBeHidden();
  await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await workbook('Steel (board)');
  assert.deepEqual(await snapshots(), before); evidence.keyboard = { focus: true, arrows: true, homeEnd: true, escapeReturnsFocus: true, enterSelectsCalculator: true, changedDrafts: false };
  await page.getByRole('button', { name: 'Home', exact: true }).click(); await toggle.click(); await workbook('Steel (board)');
  assert.deepEqual(await snapshots(), before);

  // Select every real calculator, then retain an edited schedule value and its
  // current page while navigating through the other workspaces.
  await chooseCalculator(page, 'Steel (spray)'); await workbook('Steel (spray)');
  await page.locator('#calculator-pages button').filter({ hasText: /^SCHEDULE$/ }).click(); await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy', 'false', { timeout: 60000 });
  const input = page.locator('[data-calculator-sheet="SCHEDULE"][data-calculator-cell="A10"]'); await expect(input).toBeVisible(); await input.fill('MENU-DRAFT-1'); await input.press('Tab');
  await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy', 'false', { timeout: 60000 }); const retained = await snapshots();
  evidence.scheduleDeletes=[];
  for (const title of ['Steel (spray)', 'Steel (board)', 'Duct']) {
    await chooseCalculator(page, title); await workbook(title);
    await page.locator('#calculator-pages').getByRole('button',{name:'SCHEDULE',exact:true}).click();await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy','false',{timeout:60000});
    const table=page.locator('.calculator-schedule-table'),headers=await table.getByRole('columnheader').allTextContents();
    assert.equal(headers[0],'Line');assert.ok(!headers.includes('Row'));
    if(title==='Steel (board)'){await expect(table.getByRole('columnheader',{name:'Waste (%)',exact:true})).toBeVisible();await expect(table.locator('[data-calculator-cell="L9"]')).toBeVisible();}
    else if(title==='Duct'){
      assert.deepEqual(headers.slice(1,11),['Location','Duct size W x H (mm)','Length (m)','Quantity','FRL — compartment / duct*','Fire exposure / FyreWrap application','Orientation','Product','Wall penetrations','Floor penetrations']);
      const firstCells=table.locator('tbody tr[data-source-row]').first().locator('td');
      await expect(firstCells.nth(1).locator('[data-calculator-cell="DA11"]')).toBeVisible();
      await expect(firstCells.nth(2).locator('[data-calculator-cell="B11"]')).toBeVisible();
      const columnsToggle=page.locator('#calculator-toolbar-actions .schedule-column-toggle');
      await columnsToggle.click();
      const columnChoices=page.locator('#'+await columnsToggle.getAttribute('aria-controls')).locator('[data-schedule-column-choice]');
      await expect(columnChoices.nth(1)).toHaveAccessibleName('Location');
      await expect(columnChoices.nth(2)).toHaveAccessibleName('Duct size W x H (mm)');
      await columnChoices.nth(1).press('Escape');
    }
    assert.equal(headers.at(-1),'Actions');
    const first=table.locator('tbody tr[data-source-row]').first(),deleteButton=first.getByRole('button',{name:/Delete line/});
    await expect(first.locator('td').first()).toHaveClass(/calculator-line-number/);await expect(first.locator('td').first()).toHaveText('1');
    assert.equal(await table.locator('colgroup col').count(),headers.length);
    assert.equal(await first.locator('td:not([hidden])').count(),headers.length);
    assert.equal(await first.locator('td').count(),await table.locator('thead th').count(),'Complete retained header/body DOM stays aligned separately from visible columns');
    const lineOutput=await first.locator('td').first().getAttribute('data-calculator-output');
    assert.equal(lineOutput,title==='Steel (spray)'?'Z10':title==='Duct'?'A11':null);
    await expect(first.locator('td').first().getByRole('button',{name:/Delete line/})).toHaveCount(0);await expect(first.locator('td').last().getByRole('button',{name:/Delete line/})).toHaveCount(1);
    const beforeDelete=await snapshots();await deleteButton.click();const confirmation=page.getByRole('dialog');
    await expect(confirmation).toContainText('Are you sure you want to delete this item?');await expect(confirmation.getByRole('button')).toHaveText(['Cancel','Yes']);
    await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();await idle();assert.deepEqual(await snapshots(),beforeDelete,'Cancel preserves every schedule and frozen price');
    await deleteButton.click();const deleted=page.waitForResponse(reply=>new URL(reply.url()).pathname.startsWith('/api/calculators/')&&new URL(reply.url()).pathname.endsWith('/worksheet')&&reply.request().method()==='POST');
    await confirmation.getByRole('button',{name:'Yes',exact:true}).click();assert.equal((await deleted).status(),200);await idle();
    await expect(page.locator('#calculator-grid').getByRole('button',{name:'Undo remove',exact:true})).toBeEnabled();
    const undo=page.waitForResponse(reply=>new URL(reply.url()).pathname.startsWith('/api/calculators/')&&new URL(reply.url()).pathname.endsWith('/worksheet')&&reply.request().method()==='POST');
    await page.locator('#calculator-grid').getByRole('button',{name:'Undo remove',exact:true}).click();assert.equal((await undo).status(),200);await idle();assert.deepEqual(await snapshots(),beforeDelete,'Undo restores the exact row and inputs');
    evidence.scheduleDeletes.push({title,noRedundantRowColumn:true,lineIdentityRetained:lineOutput||'synthetic',alignedHeaderBodyAndWidths:true,finalActionsColumn:true,trashInFinalCell:true,exactQuestionAndChoices:true,cancelRetainsAllScopes:true,yesAndUndoRestoresExactState:true});
  }
  await chooseCalculator(page, 'Firestopping Estimator'); await idle(); await expect(page.locator('#estimator-penetration')).toBeVisible(); await expect(page.locator('#calculator-workspace')).toBeHidden();
  await chooseCalculator(page, 'Steel (spray)'); await workbook('Steel (spray)'); await expect(page.locator('#calculator-sheet-title')).toHaveText('SCHEDULE'); await expect(input).toHaveValue('MENU-DRAFT-1');
  assert.deepEqual(await snapshots(), retained); evidence.selection = { allDestinations: true, unsavedScheduleRetained: true, pageRetained: true, unrelatedDraftsUnchanged: true };
  for (const title of ['Steel (spray)', 'Steel (board)', 'Duct', 'Firestopping']) {
    await chooseCalculator(page, title); await idle();
    await page.getByRole('button', { name: 'Home', exact: true }).click(); await toggle.click(); await idle();
    if (title === 'Firestopping') { await expect(page.locator('#estimator-penetration')).toBeVisible(); await expect(page.locator('#calculator-workspace')).toBeHidden(); }
    else {
      await workbook(title);
      await checkWorkbookControls(page,title==='Factor Calcs');
    }
    assert.deepEqual(await snapshots(), retained);
  }
  evidence.lastCalculator = { headerReturnsToEveryCalculator: true, draftsUnchanged: true };

  // Menu navigation uses the established library confirmation, including its
  // cancellation behavior. An explicit Continue retains the unsaved prices.
  await page.getByRole('button', { name: 'Libraries', exact: true }).click(); await chooseLibrary(page, 'pricing'); await page.locator('#pricing-scope').selectOption('library');
  const sharedPricingReply = await page.request.get(`http://127.0.0.1:${info.port}/api/bootstrap`); assert.equal(sharedPricingReply.status(), 200);
  const sharedPricing = await sharedPricingReply.json();
  const sharedRates = Object.values(sharedPricing.catalog.rate_groups).flat();
  const linkedProduct = sharedPricing.catalog.inventory.find(item => item.pricing_mode === 'supplier_markup' &&
    sharedRates.some(rate => rate.inventory_id === item.id && (rate.price_mode || 'inventory') === 'inventory'));
  assert.ok(linkedProduct, 'The fixture has a supplier-markup product with linked rates to verify');
  const price = page.locator(`#pricing-body tr[data-price-id=${JSON.stringify(linkedProduct.id)}] [data-price-field="supplier_price"]:enabled`);
  const priceIdentity = await price.evaluate(control => ({ id: control.closest('tr').dataset.priceId, kind: control.closest('tr').dataset.priceKind }));
  assert.equal(priceIdentity.kind, 'inventory', 'The synthetic price edit targets an inventory product');
  const supplierEdit = 789.12345;
  await price.fill(String(supplierEdit)); await price.press('Tab');
  const priceDisplay = await price.inputValue(); assert.equal(priceDisplay, '789.12');
  const expectedRate = Number((Number(priceDisplay) * (1 + linkedProduct.markup)).toFixed(2));
  const sellPreview = await price.evaluate(control => control.closest('tr').querySelector('[data-price-field="sales_price"]').value);
  assert.equal(sellPreview, expectedRate.toLocaleString('en-AU', {minimumFractionDigits:2, maximumFractionDigits:2}));
  const guarded = await snapshots(); await chooseCalculator(page, 'Steel (board)');
  const dialog = page.getByRole('dialog'); await expect(dialog).toBeVisible(); await expect(dialog.getByRole('heading')).toHaveText('Unsaved Pricing Library');
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await expect(page.locator('#view-pricing')).toBeVisible(); await expect(price).toHaveValue(priceDisplay); assert.deepEqual(await snapshots(), guarded);
  await chooseCalculator(page, 'Steel (board)'); await dialog.getByRole('button', { name: 'Continue', exact: true }).click(); await workbook('Steel (board)'); assert.deepEqual(await snapshots(), guarded);
  assert.ok(!requests.some(item => item.method !== 'GET' && /\/api\/(?:pricing|calculators)\/.+state$|\/api\/pricing$/.test(item.path)), 'Navigation must not save pricing or calculator defaults');
  evidence.pricingGuard = { cancelPreservesView: true, cancelPreservesPriceAndDrafts: true, continueKeepsUnsavedPrices: true };

  await page.getByRole('button', { name: 'Home', exact: true }).click();
  for (const width of [1600, 1146, 825, 570, 390]) {
    await page.setViewportSize({ width, height: 1000 }); await page.mouse.move(0, 0); await toggle.hover(); await expect(menu).toBeVisible();
    const bounds = await menu.boundingBox(); assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= width + 1, `Dropdown escaped viewport at ${width}: ${JSON.stringify(bounds)}`);
    await expect(menu.getByRole('button', { name: 'Duct', exact: true })).toBeVisible();
    await steel.hover();await expect(steelMenu).toBeVisible();const subBounds=await steelMenu.boundingBox();assert.ok(subBounds.x>=0&&subBounds.x+subBounds.width<=width,'Steel choices remain inside the viewport');
    if ([1146, 390].includes(width)) await page.screenshot({ path: path.join(output, `calculator-menu-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Home', exact: true }).click(); await expect(menu).toBeHidden();
  }
  evidence.viewports = [1600, 1146, 825, 570, 390];
  await page.setViewportSize({width:1440,height:1000});
  await expect(page.locator('#home-dashboards-root')).toBeVisible();
  await page.locator('nav .nav-button[data-view="help"]').click();await expect(page.locator('#view-help')).toBeVisible();
  await page.getByRole('button',{name:'Home',exact:true}).click();await page.locator('#takeoff-navigation-toggle').click();await expect(page.locator('#view-takeoffs')).toBeVisible();
  await chooseCalculator(page,'Firestopping');await idle();
  const settings=page.locator('#penetration-settings'),details=page.locator('#penetration-input-groups [role="tab"]').first();
  await settings.click();
  await checkAllowances(page,page.locator('#penetration-row-fields'),output,'firestopping-allowances.png');
  await details.click();
  const banner=page.locator('#calculators-heading-slot > .penetration-banner-heading'),gear=await settings.boundingBox(),tab=await details.boundingBox(),clear=await banner.locator('#penetration-clear').boundingBox(),library=await banner.locator('#penetration-add-to-library').boundingBox(),itemDocument=banner.locator('.penetration-library-actions [data-document-menu-toggle]'),documentBox=await itemDocument.boundingBox();
  assert.ok(tab.x+tab.width<=gear.x,'Settings follows Details inside the input tab strip');assert.ok(documentBox.x+documentBox.width<=clear.x&&clear.x+clear.width<=library.x,'Clear is between Document and Add to Library in the first row');assert.ok(Math.abs(clear.y-documentBox.y)<1&&Math.abs(documentBox.y-library.y)<1&&Math.abs(clear.height-documentBox.height)<1&&Math.abs(documentBox.height-library.height)<1,'Document, Clear and Add to Library share the same height and top alignment');
  await expect(page.locator('#penetration-current-item-card .penetration-tab-actions #penetration-add-to-schedule')).toBeVisible();await expect(banner.locator('#penetration-add-to-schedule')).toHaveCount(0);
  await expect(page.locator('#penetration-new-item')).toBeHidden();await expect(page.locator('#penetration-recalculate')).toBeHidden();
  for(const id of ['penetration-item-excel','penetration-item-pdf'])assert.equal(await page.locator(`#${id}`).evaluate(el=>!!el.closest('#calculators-heading-slot > .penetration-banner-heading')),true,'Current-item downloads retain the Firestopping section heading');
  const clearBefore=await snapshots(),current=clearBefore.penetration.composer.rows[0];
  const description=page.locator('#penetration-row-fields [data-penetration-field="T"]');await description.fill('CLEAR CURRENT ITEM');await description.press('Tab');
  await page.locator('#penetration-item-quantity [data-penetration-field="O"]').fill('3');await page.locator('#penetration-clear').click();
  await page.getByRole('dialog').getByRole('button',{name:'Yes',exact:true}).click();
  await expect(description).toHaveValue('');await expect(page.locator('#penetration-item-quantity [data-penetration-field="O"]')).toHaveValue('');
  const cleared=await snapshots();assert.deepEqual(cleared.penetration.draft,clearBefore.penetration.draft);assert.deepEqual(cleared.penetration.composer.globals,clearBefore.penetration.composer.globals);assert.deepEqual(cleared.penetration.composer.rows,[{id:current.id,inputs:{}}]);assert.deepEqual(cleared.pricing,clearBefore.pricing);assert.deepEqual(cleared.calculators,clearBefore.calculators);
  await page.screenshot({path:path.join(output,'firestopping-clear-controls.png'),fullPage:true});
  evidence.commentsControls={homeTakeoffsAndHelp:true,settingsLeftOfDetails:true,documentClearLibraryInBanner:true,scheduleWithCurrentItem:true,headerNewAndRecalculateHidden:true,currentItemDownloadsInBanner:true,clearAllInputsAndQuantity:true,clearPreservesScheduleSettingsPricesAndCalculators:true};
  const requiredFields=[['J','Category','Plumbing & Hydraulic'],['K','Service Type','Copper Pipes'],['L','Penetration Type','Core hole'],['M','Substrate Orientation','Vertical'],['N','FRL','-/120/120'],['P','Substrate','Concrete/masonry wall']];
  const field=column=>page.locator(`#penetration-row-fields [data-penetration-field="${column}"]`);
  for(const [column,,value] of requiredFields){await expect(field(column)).toHaveAttribute('aria-required','true');await field(column).selectOption(value);}
  await page.locator('#penetration-item-quantity [data-penetration-field="O"]').fill('1.23456789012345');const automatic=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/penetration/calculate'&&reply.request().method()==='POST');await description.fill('Required entry native fixture');await description.press('Tab');assert.equal((await automatic).status(),200);await idle();
  const mutationCount=()=>requests.filter(request=>request.method==='POST'&&['/api/penetration/validate-item','/api/libraries/penetration'].includes(request.path)).length;
  for(const [column,label,value] of requiredFields){const count=mutationCount();await field(column).selectOption('');await expect(page.locator('#penetration-add-to-schedule')).toBeDisabled();await expect(page.locator('#penetration-add-to-library')).toBeDisabled();await expect(page.locator('#penetration-required-fields')).toContainText(`Complete ${label} before adding`);assert.equal(mutationCount(),count);await field(column).selectOption(value);}
  await expect(page.locator('#penetration-add-to-schedule')).toBeEnabled();await expect(page.locator('#penetration-add-to-library')).toBeEnabled();await expect(page.locator('#penetration-required-fields')).toBeHidden();
  evidence.requiredFields={eachMissingFieldBlocksBothNewEntries:true,requiredSemantics:true,automaticCalculationWhileRecalculateHidden:true};
  // Capture a real library identity, add that item to the schedule, then use
  // the native Edit/Clear/refill/Update controls on its retained row copy.
  await description.fill('CLEAR LINKED SCHEDULE SOURCE');await description.press('Tab');const quantity=page.locator('#penetration-item-quantity [data-penetration-field="O"]');await quantity.fill('3.123456789');await quantity.press('Tab');
  await page.locator('#penetration-input-groups').getByRole('tab',{name:'Products and labour',exact:true}).click();const crew=page.locator('#penetration-row-fields [data-penetration-field="W"]');await crew.selectOption(await crew.locator('option').evaluateAll(options=>options.find(option=>option.value&&!option.disabled).value));
  await page.locator('#penetration-input-groups').getByRole('tab',{name:'Other',exact:true}).click();const additionalLabour=page.locator('#penetration-row-fields [data-penetration-field="AH"]');await additionalLabour.fill('1');await additionalLabour.press('Tab');await page.locator('#penetration-input-groups').getByRole('tab',{name:'Details',exact:true}).click();
  // The linked item must have a real retained source image before its current
  // PDF is downloaded. Missing managed images remain a production error.
  const generated=spawnSync(process.env.CEASEFIRE_PYTHON||'python',['-c',"from PIL import Image; import sys; im=Image.new('RGB',(320,160),'white'); im.paste((180,25,20),(40,25,150,110)); im.save(sys.stdout.buffer,format='PNG')"],{cwd:root,windowsHide:true});assert.equal(generated.status,0,generated.stderr.toString());
  await page.locator('#penetration-diagram-file').setInputFiles({name:'Synthetic navigation source.png',mimeType:'image/png',buffer:generated.stdout});
  await expect(page.locator('#penetration-diagram-remove')).toBeVisible();await expect(page.locator('#penetration-item-pdf')).toBeEnabled();
  const capturedReply=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/libraries/penetration'&&reply.request().method()==='POST');capturedReply.catch(()=>{});await page.locator('#penetration-add-to-library').click();
  await expect(dialog.getByRole('heading')).toHaveText('Are you sure you want to add this item to the Firestopping Library?');await dialog.getByRole('button',{name:'Yes',exact:true}).click();const capture=await capturedReply;assert.equal(capture.status(),200,await capture.text());const libraryItem=await capture.json();await expect(page.locator('#penetration-add-to-library')).toHaveAttribute('aria-busy','false');
  assert.equal(capture.request().postDataJSON().diagram.content_base64,generated.stdout.toString('base64'));
  const managedImage=await page.request.get(`http://127.0.0.1:${info.port}/api/libraries/penetration/${libraryItem.id}/image`);assert.equal(managedImage.status(),200);assert.match(managedImage.headers()['content-type'],/^image\/jpeg/);
  const managedImageBytes=await managedImage.body(),expectedDiagram=path.join(output,'managed-source.jpg');fs.writeFileSync(expectedDiagram,managedImageBytes);
  evidence.retainedSourceDiagram={libraryItemId:libraryItem.id,uploadSha256:crypto.createHash('sha256').update(generated.stdout).digest('hex'),managedImageSha256:crypto.createHash('sha256').update(managedImageBytes).digest('hex')};
  assert.equal((await snapshots()).penetration.composer.rows[0].library_item_id,libraryItem.id);await page.locator('#penetration-add-to-schedule').click();await expect(page.locator('#penetration-add-to-schedule')).toHaveAttribute('aria-busy','false');
  const linkedBefore=await snapshots(),linkedRow=linkedBefore.penetration.draft.rows.at(-1);assert.equal(linkedRow.library_item_id,libraryItem.id);
  const scheduleDetails=page.locator('details[aria-labelledby="penetration-estimator-schedule-heading"]');if(!await scheduleDetails.evaluate(element=>element.open))await scheduleDetails.locator(':scope > summary').click();await page.locator(`#penetration-estimator-schedule-body [data-penetration-id="${linkedRow.id}"]`).getByRole('button',{name:`Edit firestopping item ${linkedBefore.penetration.draft.rows.length}`,exact:true}).click();
  if(await dialog.isVisible()){await expect(dialog.getByRole('heading')).toHaveText('Edit schedule item?');await dialog.getByRole('button',{name:'Edit item',exact:true}).click();}
  await expect(page.locator('#penetration-update-schedule')).toBeVisible();await page.locator('#penetration-clear').click();
  await page.getByRole('dialog').getByRole('button',{name:'Yes',exact:true}).click();
  await expect(description).toHaveValue('');await expect(quantity).toHaveValue('');
  const linkedCleared=await snapshots();
  assert.deepEqual(linkedCleared.penetration.draft,linkedBefore.penetration.draft);assert.deepEqual(linkedCleared.penetration.composer.rows,[{id:linkedRow.id,inputs:{},library_item_id:libraryItem.id}]);assert.deepEqual(linkedCleared.pricing,linkedBefore.pricing);assert.deepEqual(linkedCleared.calculators,linkedBefore.calculators);await expect(page.locator('#penetration-update-schedule')).toBeEnabled();
  await description.fill('REFILLED LINKED SOURCE');await description.press('Tab');await quantity.fill('4.987654321');await quantity.press('Tab');await page.locator('#penetration-update-schedule').click();await expect(page.locator('#penetration-update-schedule')).toBeHidden();await expect(page.locator('#penetration-update-schedule')).toHaveAttribute('aria-busy','false');
  const linkedUpdated=await snapshots();assert.deepEqual(linkedUpdated.penetration.draft.rows.at(-1),{id:linkedRow.id,inputs:{T:'REFILLED LINKED SOURCE',O:4.987654321},library_item_id:libraryItem.id});assert.deepEqual(linkedUpdated.penetration.draft.rows.slice(0,-1),linkedBefore.penetration.draft.rows.slice(0,-1));assert.deepEqual(linkedUpdated.penetration.draft.globals,linkedBefore.penetration.draft.globals);assert.deepEqual(linkedUpdated.pricing,linkedBefore.pricing);assert.deepEqual(linkedUpdated.calculators,linkedBefore.calculators);evidence.clearLinkedEditRetainsLibraryAndRowIdentity=true;
  // Item exports use the temporary viewer/native download contract. They
  // preserve the unsaved pricing draft; a separate explicit Save adopts it.
  const expectedLibraryDraft = structuredClone(sharedPricing.configuration);
  const editedPrice = {supplier_price: 789.12, markup: linkedProduct.markup, round_sell_price: true};
  expectedLibraryDraft.inventory[priceIdentity.id] = { ...expectedLibraryDraft.inventory[priceIdentity.id], ...editedPrice };
  const expectedSavedPricing = structuredClone(initialSavedProject.estimate.configuration);
  expectedSavedPricing.inventory[priceIdentity.id] = { ...expectedSavedPricing.inventory[priceIdentity.id], ...editedPrice };
  const linkedPriceIds = sharedRates
    .filter(rate => rate.inventory_id === priceIdentity.id && (rate.price_mode || 'inventory') === 'inventory').map(rate => rate.id);
  assert.ok(linkedPriceIds.length > 0, 'The fixture product has linked rates to verify');
  for (const id of linkedPriceIds) {
    assert.ok(Object.hasOwn(expectedSavedPricing.rates, id));
    expectedSavedPricing.rates[id] = { ...expectedSavedPricing.rates[id], price: expectedRate };
  }
  evidence.firestoppingDocuments = [];
  await expect(page.locator('#main-tab-firestopping-schedule')).toHaveCount(1);
  await expect(page.locator('#main-panel-firestopping-schedule')).toBeHidden();
  for (const prefix of ['penetration-item']) {
    const schedule = page.locator('details[aria-labelledby="penetration-estimator-schedule-heading"]');
    if (!await schedule.evaluate(element => element.open)) await schedule.locator(':scope > summary').click();
    const actionsId='firestopping-item-document-actions';
    const documentToggle=page.locator(`[aria-controls="${actionsId}"]`),documentActions=page.locator(`#${actionsId}`);
    await expect(documentToggle.locator('.calculator-document-icon')).toBeVisible();
    await expect(documentActions).toBeHidden(); await documentToggle.click(); await expect(documentActions).toBeVisible();
    await expect(documentActions.getByRole('button',{name:'Item Details',exact:true})).toHaveCount(2);
    await expect(documentActions.locator('.download-format')).toHaveText(['XLSX','PDF']);
    assert.equal(await documentActions.getByRole('button').count(), 2);
    for (const width of [390, 570, 825, 1146]) {
      await page.setViewportSize({ width, height: 1000 }); const bounds = await documentActions.boundingBox();
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1, `Firestopping Document menu stays within ${width}px viewport`);
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    await documentToggle.press('ArrowDown'); await expect(documentActions.getByRole('button').first()).toBeFocused();
    await page.keyboard.press('Escape'); await expect(documentToggle).toBeFocused(); await expect(documentActions).toBeHidden();
    for (const suffix of ['excel', 'pdf']) {
      const extension=suffix==='pdf'?'pdf':'xlsx',endpoint=`/api/penetration/item.${extension}`;
      const beforeExport=await snapshots(),savedBytes=fs.readFileSync(info.project),requestIndex=requests.length;
      const saveLabel=await page.locator('#project-save-state').textContent();
      await documentToggle.click(); const action=page.locator(`#${prefix}-${suffix}`);await expect(action).toBeVisible();
      const target=path.join(output,`current-item.${extension}`),capturePath=path.join(output,`current-item-${extension}-capture.json`);
      const {capture:downloaded}=await referenceExport(page,{extension,endpoint,target,action:()=>action.click()});
      assert.deepEqual(downloaded.item,linkedUpdated.penetration.composer.rows[0]);
      assert.deepEqual(downloaded.globals,linkedUpdated.penetration.composer.globals);
      assert.equal(downloaded.draft,undefined);assert.equal(downloaded.rows,undefined);assert.equal(downloaded.diagram,undefined);
      assert.deepEqual(downloaded.configuration,linkedUpdated.pricing,'Each temporary file uses exact prices captured at its click');
      fs.writeFileSync(capturePath,JSON.stringify(downloaded,null,2));
      const content=spawnSync(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'library_item_export_content.py'),'--capture',capturePath,'--file',target,'--expected-diagram',expectedDiagram],{cwd:root,windowsHide:true,encoding:'utf8'});
      assert.equal(content.status,0,`${content.stdout}\n${content.stderr}`);
      await expect.poll(()=>page.evaluate(()=>Boolean(window.CeasefireDownloads.hasPendingOperation()||window.CeasefireDocumentation.hasPendingOperation()||window.CeasefireProject.hasPendingOperation())),{timeout:60000}).toBe(false);
      await expect(documentActions).toBeHidden();await idle();
      await expect(page.locator('#project-save-state')).toHaveText(saveLabel);
      assert.deepEqual(await snapshots(),beforeExport,'Temporary item exports preserve all current drafts and frozen prices');
      assert.equal(fs.readFileSync(info.project).equals(savedBytes),true,'Temporary exports leave exact saved-project bytes unchanged');
      assert.equal(requests.slice(requestIndex).some(request=>request.method==='POST'&&request.path==='/api/project/save'),false,'Temporary item exports never request automatic project Save');
      const sharedAfterReply=await page.request.get(`http://127.0.0.1:${info.port}/api/configuration`);assert.equal(sharedAfterReply.status(),200);
      assert.deepEqual(await sharedAfterReply.json(),sharedPricing.configuration,'Temporary item exports never change shared pricing');
      evidence.firestoppingDocuments.push({control:`${prefix}-${suffix}`,temporary:true,content:JSON.parse(content.stdout),draftsAndSavedBytesUnchanged:true});
    }
  }
  // Preserve coverage for explicit Save adopting only the deliberate price edit.
  const projectSave=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/project/save'&&reply.request().method()==='POST');
  await clickProjectControl(page,'Save');const savedReply=await projectSave;assert.equal(savedReply.status(),200);
  const savedEstimate=savedReply.request().postDataJSON().estimate;
  assert.deepEqual(savedEstimate.configuration,sharedPricing.configuration);
  assert.deepEqual(savedEstimate.pricing_selection,{source:'current',project_configuration:expectedLibraryDraft});
  await idle();await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  const after=await snapshots();
  assert.deepEqual(after,linkedUpdated,'A project using current library pricing retains the active library selection after Save');
  const stored=JSON.parse(fs.readFileSync(info.project,'utf8'));
  assert.deepEqual(stored.estimate.configuration,initialSavedProject.estimate.configuration);
  assert.deepEqual(stored.estimate.pricing_selection,{source:'current',project_configuration:expectedSavedPricing},'Exact expected project prices reach disk');
  const {source_sha256:penetrationSource,...storedPenetration}=stored.penetration;
  const {library_tracking_version:trackingVersion,...uiPenetration}=after.penetration;
  assert.equal(penetrationSource,initialSavedProject.penetration.source_sha256);assert.equal(trackingVersion,1);
  assert.deepEqual(storedPenetration,uiPenetration,'Retained composer and schedule reach disk unchanged');
  assert.deepEqual(Object.keys(stored.calculators).sort(),Object.keys(after.calculators).sort());
  for(const [id,value] of Object.entries(stored.calculators)){
    const {source_sha256,...draft}=value;
    assert.equal(source_sha256,initialSavedProject.calculators[id].source_sha256,'Every saved calculator retains its original source hash');
    assert.deepEqual(draft,after.calculators[id],'Every calculator input and row stays exact');
  }
  const sharedAfterSave=await page.request.get(`http://127.0.0.1:${info.port}/api/configuration`);assert.equal(sharedAfterSave.status(),200);
  assert.deepEqual(await sharedAfterSave.json(),sharedPricing.configuration,'Explicit project Save never writes shared pricing');
  evidence.pricingSavedExplicitlyAfterTemporaryExports={priceIdentity,amount:789.12,linkedPriceIds,allOtherDraftsExact:true,sharedLibraryUnchanged:true};
  // The persistent strip uses the same guarded navigation as the header menu.
  // Switching all six tabs must retain every calculator, price and item draft.
  const calculatorTabs=page.locator('#calculator-kind-pages'),tabsBefore=await snapshots();
  const titles=['Firestopping','Duct','Steel (spray)','Steel (intumescent)','Steel (board)','Factor Calcs'];
  await expect(calculatorTabs.getByRole('button')).toHaveText(titles);
  for(const title of titles){
    await calculatorTabs.getByRole('button',{name:title,exact:true}).click();await idle();
    if(title==='Firestopping')await expect(page.locator('#estimator-penetration')).toBeVisible();
    else {await workbook(title);await checkWorkbookDivider(page,title,output);}
    await expect(calculatorTabs.locator('[aria-pressed="true"]')).toHaveText(title);
    assert.deepEqual(await snapshots(),tabsBefore,`Tab ${title} preserves all drafts`);
  }
  const firstTab=calculatorTabs.getByRole('button').first();await firstTab.focus();
  await page.keyboard.press('End');await expect(calculatorTabs.getByRole('button').last()).toBeFocused();
  await page.keyboard.press('Home');await expect(firstTab).toBeFocused();
  await page.keyboard.press('ArrowRight');await expect(calculatorTabs.getByRole('button').nth(1)).toBeFocused();
  await page.keyboard.press('Enter');await workbook('Duct');
  await calculatorTabs.getByRole('button',{name:'Steel (spray)',exact:true}).click();await workbook('Steel (spray)');
  await page.locator('#calculator-pages').getByRole('button',{name:'SCHEDULE',exact:true}).click();await idle();
  evidence.calculatorTabs={allSix:true,keyboard:true,allDraftsPreserved:true,layouts:[]};
  for(const width of [1915,1254,913,631,390]){
    await page.setViewportSize({width,height:width===913?884:1000});
    const actions=page.locator('#calculator-toolbar-actions .calculator-header-actions'),columns=page.locator('#calculator-toolbar-actions .schedule-column-toggle');
    await expect(actions).toBeVisible();await expect(columns).toBeVisible();
    evidence.calculatorTabs[width]=await checkToolbar(page,width,output);
    await checkWorkbookControls(page,false);
    assert.equal(await page.locator('.calculator-workspace-heading #calculator-document-toggle').count(),0);
    const actionBox=await actions.boundingBox(),columnBox=await columns.boundingBox();
    assert.ok(actionBox.x>=0&&actionBox.x+actionBox.width<=width+1,'Actions stay in the viewport');
    assert.ok(columnBox.x>=0&&columnBox.x+columnBox.width<=width+1,'Columns stays in the viewport');
    assert.equal(await columns.evaluate(el=>!!(el.compareDocumentPosition(document.querySelector('#calculator-document-toggle'))&Node.DOCUMENT_POSITION_FOLLOWING)),true,'Columns precedes Document in the retained DOM order');
    if(width>=631)assert.ok(columnBox.x+columnBox.width<=actionBox.x+1,'Columns sits immediately before Document actions');
    else assert.ok(columnBox.y+columnBox.height<=actionBox.y+1||(Math.abs(columnBox.y-actionBox.y)<2&&columnBox.x+columnBox.width<=actionBox.x+1),'Narrow action rows retain Columns before Document');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>document.documentElement.clientWidth+1),false,'Tabs scroll locally, not the whole page');
    await page.locator('#calculator-document-toggle').click();const menuBox=await page.locator('#calculator-document-menu').boundingBox();
    assert.ok(menuBox.x>=0&&menuBox.x+menuBox.width<=width+1,'Moved document menu stays inside the viewport');
    const workspaceBox=await page.locator('#calculator-workspace').boundingBox();
    assert.ok(menuBox.x>=workspaceBox.x-1&&menuBox.x+menuBox.width<=workspaceBox.x+workspaceBox.width+1,'Document menu also stays inside the clipping card');
    await page.keyboard.press('Escape');
    await page.screenshot({path:path.join(output,`calculator-tabs-toolbar-${width}.png`),fullPage:true});
    evidence.calculatorTabs.layouts.push({width,actionBox,columnBox});
  }
  assert.deepEqual(await snapshots(),tabsBefore);await page.setViewportSize({width:1440,height:1000});
  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const touch = await touchContext.newPage(); await monitor(touch); await touch.goto(`http://127.0.0.1:${info.port}/`); await idle(touch);
  await touch.getByRole('button', { name: 'Calculators', exact: true }).tap();
  const touchMenu = touch.getByRole('group', { name: 'Choose a calculator', exact: true }); await expect(touchMenu).toBeVisible();
  await touchMenu.getByRole('button', { name: 'Steel', exact: true }).tap(); await expect(touch.locator('#steel-calculator-navigation-menu')).toBeVisible();await expect(touch.locator('#calculator-steel-hub')).toHaveCount(0);await touch.locator('#steel-calculator-navigation-menu').getByRole('button',{name:'Steel (board)',exact:true}).tap(); await expect(touch.locator('#calculator-title')).toHaveText('Steel (board)', { timeout: 60000 }); await expect(touch.locator('#calculator-grid')).toHaveAttribute('aria-busy', 'false', { timeout: 60000 }); await expect(touchMenu).toBeHidden();
  evidence.touch = { disclosureTap: true, chosenCalculator: 'Steel (board)' };
  await touch.locator('#calculator-kind-pages').getByRole('button',{name:'Factor Calcs',exact:true}).tap();
  await expect(touch.locator('#calculator-title')).toHaveText('Factor Calcs');
  await checkWorkbookControls(touch,true);
  await expect(touch.locator('#calculator-kind-pages [aria-pressed="true"]')).toHaveText('Factor Calcs');
  evidence.touch.calculatorStrip=true;
  assert.deepEqual(await touch.evaluate(() => window.qaCsp), []); await touchContext.close();
  assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.qaCsp), []);
  for(const [name,hash] of Object.entries(assetHashes))assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,name))).digest('hex'),hash,`Production source remained fixed: ${name}`);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, assetHashes, evidence, errors, csp: [] }, null, 2));
  console.log(`PASS: native calculator menu hover, keyboard, touch, all destinations, draft preservation and Pricing Library guard. Evidence: ${output}`);
})().catch(async error => {
  console.error(error); console.error(logs.slice(-5000)); if (page) await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {}); process.exitCode = 1;
}).finally(async () => { fs.writeFileSync(path.join(output, 'server.log'), logs); if (browser) await browser.close(); server.kill(); });
