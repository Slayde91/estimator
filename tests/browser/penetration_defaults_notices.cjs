// Real Firestopping entry controls, native calculations and disposable Save/Open.
const { chromium, expect } = require('@playwright/test');
const { chooseCalculator } = require('./calculator_actions.cjs');
const { previewTheme, themeIds } = require('./theme_navigation.cjs');
const { contrast } = require('./physical_tools_helpers.cjs');
const { referenceFixtureArgs } = require('./reference_fixture.cjs');
const { clickProjectControl,prepareProjectForSave} = require('./project_actions.cjs');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..'), output = path.join(root, '.runtime/browser-qa', `penetration-defaults-notices-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const sources = ['data/penetration.json.gz', 'estimator/penetration_calculator.py', 'estimator/penetration_entry.py'];
const sourceHashes = Object.fromEntries(sources.map(name => [name, hash(fs.readFileSync(path.join(root, name)))]));
const assets = ['static/penetration.js', 'static/app.js', 'static/index.html', 'static/styles.css', 'static/penetration.css'];
const assetHashes = Object.fromEntries(assets.map(name => [name, hash(fs.readFileSync(path.join(root, name)))]));
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output, ...referenceFixtureArgs('--sample-floor-record')], { cwd: root, windowsHide: true });
let logs = '', browser, page, info;
server.stderr.on('data', data => { logs += data; });
const ready = new Promise((resolve, reject) => {
  let stdout = ''; const timer = setTimeout(() => reject(new Error(`Fixture timeout: ${logs}`)), 120000);
  server.stdout.on('data', data => { stdout += data; if (stdout.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(stdout.split('\n')[0])); } });
  server.once('error', reject); server.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture exit ${code}: ${logs}`)); });
});
const errors = [], checks = {}, calculations = [];
const control = column => page.locator(`[data-penetration-scope="composer"][data-penetration-field="${column}"]`);
const tab = group => page.locator(`#penetration-input-groups [data-penetration-group="${group}"]`);
const tabNames = {
  Penetration: 'Details', 'Products and labour': 'Products and labour', 'Additional Allowances': 'Other',
  'Unlagged Pipes': 'Unlagged pipes', 'Lagged Pipes': 'Lagged pipes', 'Plastic Pipes': 'Plastic pipes',
  'Cables/Bundles': 'Bundles', Cabletrays: 'Cable trays', Substrate: 'Substrate', Bulkhead: 'Bulkhead', SETTINGS: 'Settings',
};
async function checkInputTab(group) {
  const button = tab(group);
  await expect(button).toHaveAccessibleName(tabNames[group]);
  if (group !== 'SETTINGS') await expect(button).toHaveText(tabNames[group].toUpperCase(), {useInnerText: true});
  await expect(button).toHaveCSS('text-transform', 'uppercase');
}
async function settled() {
  await expect(page.locator('#penetration-recalculate')).toHaveAttribute('aria-busy', 'false');
  await page.waitForFunction(() => { const value = window.CeasefireDesktop?.status(); return value?.ready && !value.busy; });
}
async function snapshot() { await settled(); return page.evaluate(() => ({ firestopping: window.CeasefirePenetrations.projectSnapshot(), pricing: window.CeasefireProject.configuration(), calculators: window.CeasefireCalculators.projectSnapshot() })); }
async function select(column, value) { await control(column).selectOption(value); await settled(); }
async function details() { await tab('Penetration').click(); await expect(tab('Penetration')).toHaveAttribute('aria-selected', 'true'); await expect(page.getByRole('dialog')).toHaveCount(0); }
async function fill(column, value) { await control(column).fill(value); await control(column).press('Tab'); await settled(); }
async function clear() {
  await page.locator('#penetration-clear').click();
  const dialog = page.getByRole('dialog'); await expect(dialog.getByRole('heading')).toHaveText('Clear calculator?'); await dialog.getByRole('button', { name: 'Yes', exact: true }).click();
  await details(); assert.deepEqual((await snapshot()).firestopping.composer.rows[0].inputs, {});
}
(async () => {
  info = await ready; assert.notEqual(info.port, 8765, 'Only a disposable random-port fixture may be used');
  browser = await chromium.launch({ headless: true }); page = await browser.newPage({ viewport: { width: 1146, height: 900 } }); page.setDefaultTimeout(30000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', async reply => { if (new URL(reply.url()).pathname === '/api/penetration/calculate' && reply.ok()) calculations.push({ payload: reply.request().postDataJSON(), response: await reply.json() }); });
  await page.goto(`http://127.0.0.1:${info.port}/`); await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
  // A first save initializes specialist defaults and freezes current prices.
  // Establish that native project baseline before testing later round trips.
  await prepareProjectForSave(page);
  const initialSave = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/project/save-as'); initialSave.catch(() => {});
  await clickProjectControl(page, 'Save'); assert.equal((await initialSave).status(), 200);
  const initialOpen = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/project/open'); initialOpen.catch(() => {});
  await clickProjectControl(page, 'Load'); assert.equal((await initialOpen).status(), 200); await page.getByRole('dialog').getByRole('button', { name: 'Load Project', exact: true }).click();
  await chooseCalculator(page, 'Firestopping'); await settled();
  for (const button of await page.locator('#calculator-kind-pages > button, #penetration-schedule-view-tabs > button').all()) {
    const label = await button.textContent();
    await expect(button).toHaveAttribute('aria-label', label);
    await expect(button).toHaveAccessibleName(label);
    await expect(button).toHaveCSS('text-transform', 'uppercase');
    await expect(button).toHaveText(label.toUpperCase(), {useInnerText: true});
  }
  const initial = await snapshot(), definitionReply = await page.request.post(`http://127.0.0.1:${info.port}/api/penetration/definition`, { data: { configuration: initial.pricing } });
  assert.equal(definitionReply.status(), 200); const definition = await definitionReply.json(), services = definition.row_fields.find(field => field.column === 'K').options;
  const routes = initial.firestopping.composer.globals.service_routes;
  for (const group of ['Penetration', 'Products and labour', 'Additional Allowances', 'SETTINGS']) await checkInputTab(group);
  const pick = (group, preferred) => (preferred || []).find(value => services.includes(value) && routes[group].includes(value)) || routes[group].find(value => services.includes(value));
  const cases = [['Unlagged Pipes', pick('Unlagged Pipes', ['Copper Pipes']), ['AN']], ['Lagged Pipes', pick('Lagged Pipes'), ['AN']], ['Plastic Pipes', pick('Plastic Pipes', ['PEX pipe']), ['AN']], ['Cables/Bundles', pick('Cables/Bundles', ['Data Cables']), ['AN', 'AT']], ['Cabletrays', pick('Cabletrays', ['Cable Trays']), ['AT']]];
  for (const [group, service, columns] of cases) {
    assert.ok(service, `Source metadata supplies ${group}`); await clear(); await select('M', 'Vertical'); await select('K', service);
    await checkInputTab(group);
    let inputs = (await snapshot()).firestopping.composer.rows[0].inputs; for (const column of columns) assert.equal(inputs[column], 2, `${group} vertical ${column}`);
    await tab(group).click(); await expect(control(columns[0])).toHaveValue('2.00'); await details(); await select('M', 'Horizontal');
    inputs = (await snapshot()).firestopping.composer.rows[0].inputs; for (const column of columns) assert.equal(inputs[column], 1, `${group} horizontal ${column}`);
    await tab(group).click(); await fill(columns[0], '1.23456789012345'); await details(); await select('M', 'Vertical');
    assert.equal((await snapshot()).firestopping.composer.rows[0].inputs[columns[0]], 1.23456789012345, 'A precise manual multiplier survives changing orientation');
    checks[group] = { service, columns, vertical: 2, horizontal: 1, manualPrecisionRetained: true };
  }
  await clear(); await select('K', cases[2][1]); await select('P', 'Concrete/masonry wall'); assert.equal((await snapshot()).firestopping.composer.rows[0].inputs.AN, 2);
  await select('P', 'Concrete/masonry floor'); assert.equal((await snapshot()).firestopping.composer.rows[0].inputs.AN, 1); checks.substrateOrientation = true;
  await select('L', 'Oversized core hole'); await checkInputTab('Substrate'); await tab('Substrate').click(); await expect(control('AY')).toHaveValue('2.00'); await fill('AY', '3.98765432109876'); await details();
  await select('J', 'Bulkheads'); await checkInputTab('Bulkhead'); await tab('Bulkhead').click(); await expect(control('BE')).toHaveValue('2.00'); await fill('BE', '4.12345678901234'); await details();
  await select('M', 'Vertical'); const multipliers = (await snapshot()).firestopping.composer.rows[0].inputs; assert.equal(multipliers.AY, 3.98765432109876); assert.equal(multipliers.BE, 4.12345678901234); checks.boardAndBulkhead = true;
  await clear(); await select('J', 'Plumbing & Hydraulic'); await select('K', cases[2][1]); await select('L', 'Core hole'); await select('M', 'Vertical'); await select('N', '-/120/120'); await select('P', 'Concrete/masonry wall'); await fill('O', '1');
  await tab('Products and labour').click(); const collar = await control('Y').locator('option').evaluateAll(options => options.find(option => option.value && !option.disabled).value); await select('Y', collar);
  await tab('Plastic Pipes').click(); await fill('AN', ''); await details(); await expect(page.locator('#penetration-required-fields')).toContainText('Please enter collar Diameter and Multiplier'); await expect(page.locator('#penetration-required-fields')).toHaveAttribute('role', 'status');
  assert.equal(await page.getByRole('dialog').count(), 0); await tab('Products and labour').click(); await expect(tab('Products and labour')).toHaveAttribute('aria-selected', 'true'); await details();
  // Blank and malformed values remain source errors/invalid controls; changing
  // tabs never clears those inputs or silently substitutes a valid result.
  await tab('Plastic Pipes').click(); await fill('AL', '100'); await fill('AN', '1.98765432109876'); await details();
  checks.freeDetailsNavigation = true; checks.itemDetailsNotification = true;
  const retained = await snapshot(), saving = page.waitForResponse(reply => ['/api/project/save', '/api/project/save-as'].includes(new URL(reply.url()).pathname));
  saving.catch(() => {}); await clickProjectControl(page, 'Save'); const saved = await saving; assert.equal(saved.status(), 200, await saved.text());
  await settled(); await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  const savedBytes = fs.readFileSync(info.project), opening = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/project/open'); await clickProjectControl(page, 'Load'); assert.equal((await opening).status(), 200);
  await page.getByRole('dialog').getByRole('button', { name: 'Load Project', exact: true }).click(); await expect(page.locator('#project-save-state')).toHaveText('Saved project'); await chooseCalculator(page, 'Firestopping'); await settled();
  const reopened = await snapshot(); fs.writeFileSync(path.join(output, 'save-open-snapshots.json'), JSON.stringify({ retained, reopened }, null, 2));
  assert.ok(require('node:util').isDeepStrictEqual(reopened, retained), 'Save/Open retains exact multipliers, source identities, prices, schedule and specialist drafts'); await select('M', 'Horizontal'); assert.equal((await snapshot()).firestopping.composer.rows[0].inputs.AN, 1.98765432109876, 'A reopened saved multiplier remains explicit');
  assert.deepEqual(fs.readFileSync(info.project), savedBytes); checks.saveOpenExact = true;
  for (const width of [1146, 390]) { await page.setViewportSize({ width, height: 900 }); await tab('Plastic Pipes').click(); await fill('AN', ''); await details(); await expect(page.locator('#penetration-required-fields')).toContainText('Please enter collar Diameter and Multiplier'); await page.screenshot({ path: path.join(output, `top-notice-details-${width}.png`), fullPage: true }); }
  const latest = calculations.at(-1); assert.ok(latest); const replay = await page.request.post(`http://127.0.0.1:${info.port}/api/penetration/calculate`, { data: latest.payload }); assert.equal(replay.status(), 200); assert.deepEqual(await replay.json(), latest.response, 'Repeated native calculation is exactly deterministic'); checks.nativeCalculationParity = true;
  assert.deepEqual((await snapshot()).firestopping.draft, initial.firestopping.draft, 'Defaults and notifications leave the independent Schedule unchanged');
  await page.setViewportSize({ width: 1146, height: 900 }); await clear();
  for (const [column, value] of [['J', 'Plumbing & Hydraulic'], ['K', cases[0][1]], ['L', 'Core hole'], ['M', 'Vertical'], ['N', '-/120/120'], ['P', 'Concrete/masonry wall']]) await select(column, value);
  await tab('Additional Allowances').click();
  const material = await control('AE').locator('option').evaluateAll(rows => rows.find(row => row.value && !row.disabled).value);
  await select('AE', material);
  const requiredNote = page.locator('#penetration-required-fields'), materialWarning = 'Enter a Material QTY greater than zero for the selected material.';
  await expect(requiredNote).toContainText(materialWarning);
  await expect(page.getByText(materialWarning, {exact:true}).and(page.locator('#penetration-row-fields *'))).toHaveCount(0);
  await expect(control('AF')).toHaveAttribute('aria-errormessage','penetration-required-fields');
  await expect(control('AF')).toHaveAttribute('aria-invalid','true');
  await expect(page.locator('#penetration-add-to-schedule')).toBeDisabled();
  await fill('AF', '0.5'); await expect(requiredNote).not.toContainText(materialWarning);
  await expect(control('AF')).toHaveAttribute('aria-invalid','false');
  await expect(page.locator('#penetration-add-to-schedule')).toBeEnabled();
  await select('AE', ''); await fill('AF', '');
  // Give the retained item calculated costs and hours in both breakdowns.
  await fill('AI', '12.50'); await fill('AJ', '21'); await fill('AH', '1.25'); await details();
  checks.materialNoticeOnlyUnderItemDetails = true;
  await tab('SETTINGS').click();
  const settings = page.locator('#penetration-row-fields');
  await settings.locator('summary').filter({hasText:'Waste & Allowances'}).click();
  const waste = settings.locator('[data-penetration-field="waste_lagged_pipes"]');
  await waste.focus();
  const savedWaste = await waste.inputValue();
  await waste.fill('-1');
  await expect(requiredNote).toContainText(/Waste.*Lagged Pipes.*Enter a value of at least 0/i);
  await expect(waste).toBeFocused();
  await settings.locator('summary').filter({hasText:'PRECALCULATED TASK-HOUR BANDS'}).click();
  const maximum = settings.locator('[data-penetration-band="labour_bands.pipe.0.maximum"]');
  await settings.locator('details.penetration-band-settings:has([data-penetration-band="labour_bands.pipe.0.maximum"]) > summary').click();
  const savedMaximum = await maximum.inputValue(), bandLabel = await maximum.getAttribute('aria-label');
  await maximum.fill('0');
  const bandWarning = `${bandLabel}: Enter a band maximum above 0.`;
  await expect(requiredNote).toContainText(bandWarning);
  await expect(maximum).toBeFocused();
  for (const field of [waste, maximum]) {
    await expect(field).toHaveAttribute('aria-invalid','true');
    await expect(field).toHaveAttribute('aria-errormessage','penetration-required-fields');
  }
  await expect(settings).not.toContainText(/Enter a (band maximum|value of at least)/);
  await expect(page.locator('#penetration-add-to-schedule')).toBeDisabled();
  await maximum.fill(savedMaximum);
  await expect(requiredNote).not.toContainText(bandWarning);
  await expect(requiredNote).toContainText(/Waste.*Lagged Pipes/i);
  await waste.fill(savedWaste); await waste.press('Tab'); await settled();
  await expect(requiredNote).not.toContainText(/Waste.*Lagged Pipes/i);
  for (const field of [waste, maximum]) await expect(field).toHaveAttribute('aria-invalid','false');
  await expect(page.locator('#penetration-add-to-schedule')).toBeEnabled();
  await details();
  checks.settingsErrorLocationAndRepair = true;
  const customManufacturer = page.getByLabel('Manufacturer name',{exact:true});
  await expect(customManufacturer).toBeHidden();
  await control('V').selectOption({label:'Other'});
  await expect(customManufacturer).toBeFocused();
  await customManufacturer.fill('Fixture Custom Manufacturer');
  await customManufacturer.press('Tab');
  await fill('O', '2.34567890123456'); await fill('T', 'Synthetic retained Delete and Undo proof'); await page.locator('#penetration-add-to-schedule').click();
  await expect(page.locator('#penetration-add-to-schedule')).toHaveAttribute('aria-busy', 'false'); await expect(page.locator('#penetration-estimator-schedule-body > tr')).toHaveCount(1); await settled();
  const beforeDelete = await snapshot();
  assert.equal(beforeDelete.firestopping.draft.rows[0].inputs.V,'Fixture Custom Manufacturer');
  const initialTheme = await page.locator('html').getAttribute('data-theme');
  await page.locator('.penetration-item-breakdown > summary').click();
  await page.locator('#penetration-schedule-tab-breakdown').click();
  for (const theme of themeIds) {
    await page.evaluate(previewTheme, theme);
    for (const id of ['penetration-breakdown', 'penetration-schedule-breakdown']) {
      const table = page.locator('#' + id + ' table');
      await expect(table).toBeVisible();
      await expect(table.locator('tbody th').first()).toBeVisible();
      await expect(table.locator('tfoot td:not([colspan])')).toHaveCount(3);
      const colours = await table.locator('tbody th[scope="row"], tfoot td:not([colspan])').evaluateAll(cells =>
        cells.map(cell => [getComputedStyle(cell).color, getComputedStyle(cell).backgroundColor]));
      for (const [ink, background] of colours) {
        if (theme === 'cyberpunk-classifire') assert.equal(ink, 'rgb(255, 216, 0)');
        assert.ok(contrast(ink, background) >= 4.5, `${theme} ${id}: ${ink} on ${background}`);
      }
    }
  }
  await page.evaluate(previewTheme, initialTheme);
  await page.locator('#penetration-schedule-tab-schedule').click();
  await page.locator('.penetration-item-breakdown > summary').click();
  checks.readableBreakdownItemsAndSubtotals = themeIds;
  for (const body of ['penetration-estimator-schedule-body', 'penetration-schedule-body']) {
    const shape = await page.locator(`#${body}`).evaluate(element => ({ columns: element.children[0].children.length, header: element.closest('table').querySelector('thead tr').lastElementChild.textContent.trim(), actions: [...element.children[0].children[11].querySelectorAll('button')].map(button => button.textContent.trim()), trash: element.children[0].children[12].querySelector('button').getAttribute('aria-label') }));
    assert.equal(shape.columns, 13); assert.equal(shape.header, 'Delete'); assert.deepEqual(shape.actions, ['Edit']); assert.equal(shape.trash, 'Delete firestopping item 1');
  }
  async function reviewedDelete(body, decision) {
    await page.locator(`#${body} > tr td:last-child button`).click(); const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('Are you sure you want to delete this item?'); await expect(dialog.getByRole('button', { name: 'Yes', exact: true })).toBeVisible(); await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
    await dialog.screenshot({ path: path.join(output, `delete-confirm-${body}-${decision}.png`) }); await dialog.getByRole('button', { name: decision, exact: true }).click(); await expect(dialog).toBeHidden(); await settled();
  }
  await reviewedDelete('penetration-estimator-schedule-body', 'Cancel'); assert.ok(require('node:util').isDeepStrictEqual(await snapshot(), beforeDelete), 'Cancel leaves every retained value unchanged');
  await reviewedDelete('penetration-estimator-schedule-body', 'Yes'); await expect(page.locator('#penetration-estimator-schedule-body > tr')).toHaveCount(0); await page.locator('#penetration-estimator-undo').click(); await expect(page.locator('#penetration-estimator-schedule-body > tr')).toHaveCount(1); await settled();
  assert.ok(require('node:util').isDeepStrictEqual(await snapshot(), beforeDelete), 'Undo restores the exact native row, precision, composer and other draft scopes');
  await page.locator('#estimate-navigation-toggle').hover(); await page.locator('#estimate-navigation-menu').getByRole('button', { name: 'Estimate', exact: true }).click(); await page.mouse.move(0, 0);
  const outputTabs = page.locator('#main-output-tabs');
  await expect(outputTabs.getByRole('tab')).toHaveText(['Material Breakdown', 'Labour Breakdown', 'Firestopping Schedule', 'Firestopping Breakdown']);
  for (const theme of ['ceasefire', 'cyberpunk-classifire']) {
    await page.evaluate(previewTheme, theme);
    for (const [tabName, labels] of [
      ['Material Breakdown', '#material-results tr > td:first-child:not([colspan])'],
      ['Labour Breakdown', '#labour-results tr:not(.labour-total) > th'],
      ['Firestopping Breakdown', '#penetration-main-schedule-breakdown tbody th'],
    ]) {
      await outputTabs.getByRole('tab', {name: tabName, exact: true}).click();
      const cells = page.locator(labels);
      await expect(cells.first()).toBeVisible();
      for (const cell of await cells.all()) await expect(cell).toHaveCSS('color', 'rgb(255, 216, 0)');
      const label = cells.first();
      const adjacent = label.locator('+ td');
      for (const hover of [false, true]) {
        if (hover) await label.hover();
        else await page.mouse.move(0, 0);
        const background = await adjacent.evaluate(el => getComputedStyle(el).backgroundColor);
        await expect(label).toHaveCSS('background-color', background);
      }
    }
    const amounts = page.locator('#penetration-main-schedule-breakdown tfoot td:not([colspan])');
    await expect(amounts).toHaveCount(3);
    for (const cell of await amounts.all()) await expect(cell).toHaveCSS('color', 'rgb(255, 216, 0)');
  }
  checks.estimateBreakdownLabelsAndSubtotals = true;
  await page.evaluate(previewTheme, initialTheme);
  await outputTabs.getByRole('tab', { name: 'Firestopping Schedule', exact: true }).click();
  await expect(page.locator('#main-panel-firestopping-schedule')).toBeVisible();
  await expect(page.locator('#penetration-schedule-body > tr')).toHaveCount(1);
  assert.ok(require('node:util').isDeepStrictEqual(await snapshot(), beforeDelete));
  const mainQuantity = page.locator('#penetration-schedule-body [data-penetration-field="O"]');
  async function changeScheduleQuantity(value) {
    const calculated = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/penetration/calculate'
      && reply.request().postDataJSON()?.draft?.rows?.some(row => row.id === beforeDelete.firestopping.draft.rows[0].id && row.inputs.O === Number(value)));
    await mainQuantity.fill(value); await mainQuantity.press('Tab');
    assert.equal((await calculated).status(), 200); await settled();
    await expect(page.locator('#penetration-estimator-schedule-body [data-penetration-field="O"]')).toHaveValue(await mainQuantity.inputValue());
  }
  await changeScheduleQuantity('3.45678901234567');
  assert.equal((await snapshot()).firestopping.draft.rows[0].inputs.O, 3.45678901234567);
  await changeScheduleQuantity(String(beforeDelete.firestopping.draft.rows[0].inputs.O));
  for (const width of [1146, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await outputTabs.getByRole('tab', { name: 'Firestopping Breakdown', exact: true }).click();
    await expect(page.locator('#main-panel-firestopping-breakdown')).toBeVisible();
    await expect(page.locator('#penetration-main-schedule-breakdown table')).toHaveCount(1);
    const breakdown = calculations.findLast(entry => entry.payload.draft.rows.some(row => row.id === beforeDelete.firestopping.draft.rows[0].id))?.response.schedule_breakdown;
    assert.ok(breakdown?.rows.length);
    const costShown = value => value != null && value !== '' && (!Number.isFinite(value) || Math.abs(value) >= 0.005);
    const retained = breakdown.rows.filter(row => costShown(row.material_costs) || costShown(row.labour_costs));
    assert.ok(retained.length < breakdown.rows.length, 'Fixture contains zero-cost schedule tasks');
    const estimateTable = page.locator('#penetration-main-schedule-breakdown table');
    await expect(estimateTable.locator('tbody th')).toHaveText(retained.map(row => row.label));
    await expect(estimateTable.locator('tfoot th')).toHaveCount(costShown(breakdown.totals.material_costs) || costShown(breakdown.totals.labour_costs) ? 1 : 0);
    await expect(page.locator('#penetration-schedule-breakdown tbody th')).toHaveText(retained.map(row => row.label));
    for (const suffix of ['summary', 'summary-notes']) {
      assert.equal(await page.locator(`#penetration-main-schedule-${suffix}`).textContent(), await page.locator(`#penetration-schedule-${suffix}`).textContent());
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'Estimate output stays inside the viewport');
    await page.screenshot({ path: path.join(output, `estimate-firestopping-breakdown-${width}.png`), fullPage: true });
  }
  await outputTabs.getByRole('tab', { name: 'Firestopping Schedule', exact: true }).click();
  await reviewedDelete('penetration-schedule-body', 'Cancel');
  await reviewedDelete('penetration-schedule-body', 'Yes');
  await expect(page.locator('#penetration-schedule-body > tr')).toHaveCount(0);
  await page.locator('#penetration-undo').click(); await settled();
  await expect(page.locator('#penetration-schedule-body > tr')).toHaveCount(1);
  assert.ok(require('node:util').isDeepStrictEqual(await snapshot(), beforeDelete));
  checks.estimateOutputsShareScheduleAndBreakdown = true;
  checks.confirmedDeleteCalculatorSchedule = true; checks.confirmedDeleteEstimateSchedule = true; checks.cancelAndUndoExact = true;
  assert.deepEqual(errors, []);
  for (const [name, expected] of Object.entries(sourceHashes)) assert.equal(hash(fs.readFileSync(path.join(root, name))), expected);
  for (const [name, expected] of Object.entries(assetHashes)) assert.equal(hash(fs.readFileSync(path.join(root, name))), expected, `Tested runtime remains stable: ${name}`);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, port: info.port, checks, sourceHashes, assetHashes, nativeCalculations: calculations.length, errors }, null, 2));
  console.log(JSON.stringify({ passed: true, output }));
})().catch(async error => { console.error(error); fs.writeFileSync(path.join(output, 'failure.txt'), `${error.stack}\n${logs}`); if (page) await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {}); process.exitCode = 1; }).finally(async () => { fs.writeFileSync(path.join(output, 'server.log'), logs); if (browser) await browser.close(); server.kill(); });
