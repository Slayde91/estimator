'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const {chromium, expect} = require('@playwright/test');
const {clickProjectControl} = require('./project_actions.cjs');

async function run() {
  const root = path.resolve(__dirname, '../..');
  const qa = path.join(root, '.runtime/browser-qa');
  fs.mkdirSync(qa, {recursive:true});
  const dir = fs.mkdtempSync(path.join(qa, 'address-search-'));
  const fixture = spawn(process.env.CEASEFIRE_PYTHON || 'python',
    ['tests/browser/fixtures.py', '--directory', dir], {cwd:root, windowsHide:true});
  let browser, logs = '';
  fixture.stderr.on('data', text => logs += text);
  const lines = createInterface({input:fixture.stdout});
  try {
    const info = await Promise.race([
      once(lines, 'line').then(([line]) => JSON.parse(line)),
      once(fixture, 'exit').then(() => { throw Error(logs); })
    ]);
    assert.notEqual(info.port, 8765);
    browser = await chromium.launch();
    const context = await browser.newContext({viewport:{width:1200,height:850}});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    const base = 'http://127.0.0.1:' + info.port;
    const saved = '1 Market Street, Sydney NSW 2000, Australia';
    const registered = '2 Market Street, Sydney NSW 2000, Australia';
    const mapPlace = 'Market Street Arcade, Sydney, Australia';
    const nzAddress = '55 Cable Street, Te Aro, Wellington, New Zealand';
    let releaseNational;
    const nationalWait = new Promise(resolve => { releaseNational = resolve; });
    let releaseOld, oldStarted;
    const oldArrived = new Promise(resolve => { oldStarted = resolve; });
    let releaseAustralian, startedAustralian;
    const delayedAustralian = new Promise(resolve => { startedAustralian = resolve; });
    let earlySelectionMapRequests = 0;
    let scanRequests = 0, cancelledScanRequests = 0, scanMapRequests = 0;
    const firstScanAddress = '1 Test Road, Darwin NT 0800';
    const lastScanAddress = '2 Test Road, Darwin NT 0800';
    await page.route('**/api/addresses/search', async route => {
      const {source,query} = route.request().postDataJSON();
      if (source === 'national') {
        if (query === 'Delayed register') {
          await nationalWait;
          await route.fulfill({json:{addresses:[registered.toUpperCase()], provider:'gnaf'}});
          return;
        }
        const results = {
          'Market fixture': {addresses:[saved.toUpperCase(), registered], provider:'gnaf'},
          'Cable fixture': {addresses:[nzAddress], provider:'linz'},
          'Offline address': {addresses:[], unavailable:true},
        };
        await route.fulfill({json:results[query] || {addresses:[]}}).catch(() => {});
        return;
      }
      if (source === 'saved' && query === 'Market fixture') {
        await route.fulfill({json:{addresses:[saved]}});
        return;
      }
      if (source === 'saved' && query === 'Scan fixture') {
        scanRequests++;
        await route.fulfill({json:scanRequests === 1 ? {addresses:[firstScanAddress],scan_pending:true}
          : {addresses:[firstScanAddress,lastScanAddress]}});
        return;
      }
      if (source === 'saved' && query === 'Cancel fixture') {
        cancelledScanRequests++;
        await route.fulfill({json:{addresses:[firstScanAddress],scan_pending:true}});
        return;
      }
      if (source === 'saved') { await route.continue(); return; }
      if (query === 'Scan fixture') scanMapRequests++;
      if (query === '1 Harbour Q') earlySelectionMapRequests++;
      let result = {addresses:[]};
      if (query === 'Delayed register') result.addresses.push(registered);
      if (query === 'Market fixture') result.addresses.push(registered.replaceAll(',', ''), mapPlace);
      if (query === 'Cable fixture') result.unavailable = true;
      if (query === '1 Market') result.addresses.push(saved);
      if (query === 'Old query') {
        oldStarted();
        await new Promise(resolve => { releaseOld = resolve; });
        result.addresses.push('Old result');
      }
      if (query === 'Current query') result.addresses.push('Current address');
      if (query === 'Harbour Quay' && !releaseAustralian) {
        startedAustralian();
        await new Promise(resolve => { releaseAustralian = resolve; });
        result.addresses.push('Delayed Harbour Quay, Australia');
      }
      if (query === 'Offline address' || query === 'Market Street') result.unavailable = true;
      await route.fulfill({json: result}).catch(() => {});
    });
    await page.goto(base);
    await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
    await page.locator('[data-view="settings"].nav-button').click();
    const business = page.locator('#company-business-address');
    const postal = page.locator('#company-postal-address');
    const popup = page.locator('.address-suggestions');
    await business.fill('Market fixture');
    await expect(popup.getByRole('option')).toHaveText([saved, registered, mapPlace]);
    await expect(popup.getByRole('link', {name:/G-NAF/})).toBeVisible();
    await expect(popup.getByRole('link', {name:/OpenStreetMap/})).toBeVisible();
    await expect(business).toHaveValue('Market fixture');
    await business.press('Escape');
    await business.fill('Delayed register');
    await expect(popup.getByRole('option')).toHaveText([registered]);
    await business.press('ArrowDown');
    releaseNational();
    await expect(popup.getByRole('option', {selected:true})).toHaveText(registered.toUpperCase());
    await business.press('Enter');
    await expect(business).toHaveValue(registered.toUpperCase());
    await business.fill('1 Market');
    await expect(popup.getByRole('option', {name:saved})).toBeVisible();
    await business.press('ArrowDown');
    await business.press('Enter');
    await expect(business).toHaveValue(saved);
    await expect(popup).toHaveCount(0);
    await postal.fill('Offline address');
    await expect(popup.getByRole('status')).toContainText('Map search unavailable');
    await postal.press('Escape');
    await expect(postal).toHaveValue('Offline address');
    const persisted = page.waitForResponse(r => r.url().endsWith('/api/company-settings') && r.request().method() === 'POST');
    await page.locator('#company-settings-save').click();
    assert.equal((await persisted).status(), 200);
    await page.reload();
    await page.locator('[data-view="settings"].nav-button').click();
    await expect(business).toHaveValue(saved);
    await expect(postal).toHaveValue('Offline address');
    // A slower reply for earlier text must not overwrite the current selection.
    await postal.fill('Old query'); await oldArrived;
    await postal.fill('Current query');
    await expect(popup.getByRole('option',{name:'Current address'})).toBeVisible();
    releaseOld();
    await postal.press('ArrowDown'); await postal.press('Enter');
    await expect(postal).toHaveValue('Current address');
    // The popover must work above a native modal on a narrow screen.
    await clickProjectControl(page, 'New');
    await page.setViewportSize({width:390,height:830});
    const site = page.locator('#project-pane-address');
    await site.fill('Market Street');
    const option = popup.getByRole('option',{name:saved});
    await expect(option).toBeVisible();
    assert.ok(await popup.evaluate(el => !!el.closest('dialog[open]')));
    await option.click();
    await expect(site).toHaveValue(saved);
    await expect(popup).toHaveCount(0);

    // Exercise the real saved-address endpoint with mixed countries in one directory.
    const australian = '1 Harbour Quay, Sydney NSW 2000, Australia';
    const kiwi = '2 Harbour Quay, Auckland 1010, New Zealand';
    const overseas = '3 Harbour Quay, Halifax, Canada';
    const ambiguous = '4 Harbour Quay';
    const inferredAu = '5 Harbour Quay, Hamilton NSW 2303';
    const inferredNz = '6 Harbour Quay, Hamilton 3204';
    const conflicting = '7 Harbour Quay, Sydney VIC 2000';
    const streetAu = '80 Macquarie Street, Sydney';
    const streetNz = '42 Lambton Quay, Wellington';
    const directoryAddresses = [australian, kiwi, overseas, ambiguous, inferredAu, inferredNz, conflicting, streetAu, streetNz];
    let directory = await (await page.request.get(base + '/api/contacts/directory')).json();
    for (const [index, address] of directoryAddresses.entries()) {
      const response = await page.request.post(base + '/api/contacts/accounts', {
        data:{version:directory.version, fields:{company:'Harbour fixture ' + index, billing_address:address}}
      });
      assert.equal(response.status(), 200, await response.text());
      directory = await response.json();
    }
    const settings = await context.newPage();
    await settings.goto(base);
    await settings.locator('[data-view="settings"].nav-button').click();
    const currencyForm = settings.locator('#currency-form');
    const matches = popup.getByRole('option');
    await site.fill('Harbour Quay');
    await expect(matches).toHaveText([australian, inferredAu]);
    await delayedAustralian;
    for (const [currency, allowed, previous] of [
      ['NZD', [kiwi, inferredNz], australian],
      ['AUD', [australian, inferredAu], kiwi]
    ]) {
      await currencyForm.locator('select').selectOption(currency);
      await currencyForm.getByRole('button', {name:'Save', exact:true}).click();
      await expect(page.locator('html')).toHaveAttribute('data-currency', currency);
      await expect(popup.getByRole('option', {name:previous, exact:true})).toHaveCount(0);
      await expect(matches).toHaveText(allowed);
      if (currency === 'NZD') releaseAustralian();
    }
    await popup.getByRole('option', {name:inferredAu, exact:true}).click();
    await expect(site).toHaveValue(inferredAu);
    // Countryless billing addresses can be matched by street and suburb alone.
    await site.fill('Macquarie Street');
    await expect(matches).toHaveText([streetAu]);
    await site.fill('Lambton Quay');
    await expect(popup.getByRole('status')).toContainText('No address found');
    await currencyForm.locator('select').selectOption('NZD');
    await currencyForm.getByRole('button', {name:'Save', exact:true}).click();
    await expect(matches).toHaveText([streetNz]);
    await site.fill('Cable fixture');
    await expect(matches).toHaveText([nzAddress]);
    await expect(popup.getByRole('link', {name:/LINZ/})).toBeVisible();
    await site.press('ArrowDown');
    await site.press('Enter');
    await expect(site).toHaveValue(nzAddress);
    await site.fill('Lambton Quay');
    await currencyForm.locator('select').selectOption('AUD');
    await currencyForm.getByRole('button', {name:'Save', exact:true}).click();
    await expect(popup.getByRole('status')).toContainText('No address found');
    await site.fill(overseas);
    await expect(popup.getByRole('status')).toContainText('No address found');
    await site.press('Escape');
    await expect(site).toHaveValue(overseas);
    // A saved result is selectable before the map debounce elapses, even when the map is offline.
    const clockOrigin = Date.now();
    await page.clock.install({time:clockOrigin});
    await page.clock.pauseAt(clockOrigin + 1000);
    await site.fill('1 Harbour Q');
    await page.clock.runFor(160);
    await expect(matches).toHaveText([australian]);
    await site.press('ArrowDown');
    await site.press('Enter');
    await expect(site).toHaveValue(australian);
    await page.clock.runFor(1000);
    assert.equal(earlySelectionMapRequests, 0);
    // A cold project scan can return a partial list; the same query completes without extra typing.
    await site.fill('Scan fixture');
    await page.clock.runFor(100);
    await expect(matches).toHaveText([firstScanAddress]);
    await page.clock.runFor(200);
    await expect(matches).toHaveText([firstScanAddress,lastScanAddress]);
    await page.clock.runFor(1000);
    await expect.poll(() => scanMapRequests).toBe(1);
    assert.equal(scanRequests, 2);
    await site.fill('Cancel fixture');
    await page.clock.runFor(100);
    await expect(matches).toHaveText([firstScanAddress]);
    await site.press('Escape');
    await page.clock.runFor(1000);
    assert.equal(cancelledScanRequests, 1);
    assert.deepEqual(errors, []);
    console.log('PASS address suggestions, offline entry, save/reopen, stale results, mobile dialog and country filtering for explicit and inferred addresses across tabs.');
  } finally {
    lines.close();
    await browser?.close();
    fixture.kill();
  }
}
run().catch(err => { console.error(err); process.exitCode=1; });
