const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const {chromium, expect} = require('@playwright/test');
const {chooseLibrary} = require('./section_navigation.cjs');
const {chooseCalculator} = require('./calculator_actions.cjs');
const {clickProjectControl, prepareProjectForSave} = require('./project_actions.cjs');

async function testPrices() {
  const root = path.resolve(__dirname, '../..');
  const directory = path.join(root, '.runtime/browser-qa', 'pricing-currency-' + Date.now());
  fs.mkdirSync(directory, {recursive:true});
  const server = spawn(process.env.CEASEFIRE_PYTHON || 'python',
    [path.join(__dirname, 'fixtures.py'), '--directory', directory], {cwd:root, windowsHide:true});
  const lines = readline.createInterface({input:server.stdout});
  let browser;
  try {
    const [info] = await once(lines, 'line', {signal:AbortSignal.timeout(120000)});
    browser = await chromium.launch({headless:true});
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    const url = 'http://127.0.0.1:' + JSON.parse(info).port;
    async function openPricing() {
      await page.goto(url);
      await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
      await chooseLibrary(page, 'pricing');
      await page.locator('#pricing-scope').selectOption('library');
    }
    async function save() {
      await page.locator('#save-pricing').click();
      const confirmation = page.getByRole('dialog', {name:'Save Pricing Library?', exact:true});
      const [reply] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname === '/api/configuration' && r.request().method() === 'PUT'),
        confirmation.getByRole('button', {name:'Save', exact:true}).click()
      ]);
      assert.equal(reply.status(), 200, await reply.text());
      await expect(page.locator('#app-message')).toContainText('Pricing library saved.');
    }

    await openPricing();
    const row = page.locator('#pricing-body tr[data-price-kind="inventory"]').first();
    const supplier = row.locator('[data-price-field="supplier_price"]');
    const markup = row.locator('[data-price-field="markup"]');
    const sell = row.locator('[data-price-field="sales_price"]');
    await supplier.fill('12,34.55');
    await expect(supplier).toHaveAttribute('aria-invalid', 'true');
    await supplier.fill('1,234.545');
    await supplier.press('Tab');
    await expect(supplier).toHaveValue('1,234.55');
    await markup.fill('30');
    await markup.press('Tab');
    await row.locator('[data-price-field="Product/Service"]').focus();
    await expect(sell).toHaveValue('1,604.92');
    await save();
    await openPricing();
    await expect(supplier).toHaveValue('1,234.55');
    await expect(markup).toHaveValue('30.00');
    await expect(sell).toHaveValue('1,604.92');
    await sell.focus();
    await expect(sell).toHaveValue('1604.92');
    await sell.fill('2,229.295');
    await sell.press('Tab');
    await expect(sell).toHaveValue('2,229.30');
    await save();
    await openPricing();
    await expect(sell).toHaveValue('2,229.30');
    await expect(supplier).toHaveValue('1,234.55');

    // Freeze an existing project's prices, then rename selected products in
    // the shared library. The rendered choices follow the same owner IDs.
    await prepareProjectForSave(page);
    const saved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/project/save-as');
    await clickProjectControl(page, 'Save');
    assert.equal((await saved).status(), 200);
    const opened = page.waitForResponse(r => new URL(r.url()).pathname === '/api/project/open');
    await clickProjectControl(page, 'Load');
    assert.equal((await opened).status(), 200);
    await page.getByRole('dialog').getByRole('button', {name:'Load Project', exact:true}).click();
    await chooseLibrary(page, 'pricing');
    await page.locator('#pricing-scope').selectOption('project');
    await page.locator('#pricing-search').fill('Scissor lift electric - 6m');
    const localHirePrice = page.locator('#pricing-body [data-price-id="112"] [data-price-field="supplier_price"]');
    await localHirePrice.fill('2,001.00');
    await localHirePrice.press('Tab');
    await page.locator('#save-pricing').click();
    await expect(page.locator('#app-message')).toContainText('Project pricing applied');

    async function estimate() {
      await page.locator('#estimate-navigation-toggle').hover();
      await page.locator('#estimate-navigation-menu [data-estimator-kind="estimate"]').click();
      await page.locator('#main-tab-access-travel').click();
    }
    const hire = page.locator('#input-B2');
    const crew = page.locator('[data-penetration-scope="composer"][data-penetration-field="W"]');
    async function firestopping() {
      await chooseCalculator(page, 'Firestopping');
      await page.locator('#penetration-input-groups [data-penetration-group="Products and labour"]').click();
    }
    async function idle() {
      await page.waitForFunction(() => window.CeasefireDesktop.status().ready && !window.CeasefireDesktop.status().busy);
    }
    await estimate();
    const hireKey = 'Scissor - 6m electric weekly hire rate';
    await hire.selectOption(hireKey);
    await firestopping();
    const crewKey = 'Tradesman x 1 - $130 per hour (1x - normal time)';
    await crew.selectOption(crewKey);
    await idle();
    const original = await page.evaluate(() => window.CeasefireProject.configuration());
    await chooseLibrary(page, 'pricing');
    await page.locator('#pricing-scope').selectOption('library');
    async function rename(id, search, name) {
      await page.locator('#pricing-search').fill(search);
      const input = page.locator('#pricing-body [data-price-id="' + id + '"] [data-price-field="Product/Service"]');
      await input.fill(name);
      await input.press('Tab');
    }
    await rename('112', 'Scissor lift electric - 6m', 'Access platform weekly hire');
    await rename('903', 'Tradesman x 1', 'Solo crew (normal time)');
    await save();
    await estimate();
    await expect(hire).toHaveValue(hireKey);
    await expect(hire.locator('option:checked')).toHaveText('Access platform weekly hire');
    await firestopping();
    await expect(crew).toHaveValue(crewKey);
    await expect(crew.locator('option:checked')).toHaveText('Solo crew (normal time)');
    await idle();
    assert.deepEqual(await page.evaluate(() => window.CeasefireProject.configuration()), original);

    // A deliberate Project rename belongs only to this project.
    await chooseLibrary(page, 'pricing');
    await page.locator('#pricing-scope').selectOption('project');
    await rename('903', 'Solo crew', 'Local weekend crew');
    await page.locator('#save-pricing').click();
    await expect(page.locator('#app-message')).toContainText('Project pricing applied');
    await firestopping();
    await expect(crew).toHaveValue(crewKey);
    await expect(crew.locator('option:checked')).toHaveText('Local weekend crew');
    const sharedLabels = await (await page.request.get(url + '/api/bootstrap')).json();
    assert.equal(sharedLabels.pricing_labels['inventory:903'], 'Solo crew (normal time)');
    await idle();
    const resaved = page.waitForResponse(r => new URL(r.url()).pathname === '/api/project/save');
    await clickProjectControl(page, 'Save');
    assert.equal((await resaved).status(), 200);
    await idle();
    const reopened = page.waitForResponse(r => new URL(r.url()).pathname === '/api/project/open');
    await clickProjectControl(page, 'Load');
    assert.equal((await reopened).status(), 200);
    await page.getByRole('dialog').getByRole('button', {name:'Load Project', exact:true}).click();
    await firestopping();
    await expect(crew).toHaveValue(crewKey);
    await expect(crew.locator('option:checked')).toHaveText('Local weekend crew');
    assert.deepEqual(errors, []);
    console.log('PASS grouped pricing edits and live dropdown names in Estimates and Firestopping with saved pricing');
  } finally {
    await browser?.close();
    lines.close();
    server.kill();
  }
}
testPrices().catch(error => { console.error(error); process.exitCode = 1; });
