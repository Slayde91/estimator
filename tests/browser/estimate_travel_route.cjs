'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const {spawn} = require('node:child_process');
const {chromium, expect} = require('@playwright/test');
const {createNewProject, fillProjectDetails} = require('./project_actions.cjs');

async function run() {
  const root = path.resolve(__dirname, '../..');
  const qa = path.join(root, '.runtime/browser-qa');
  fs.mkdirSync(qa, {recursive:true});
  const directory = fs.mkdtempSync(path.join(qa, 'estimate-travel-'));
  const fixture = spawn(process.env.CEASEFIRE_PYTHON || 'python', ['tests/browser/fixtures.py', '--directory', directory],
    {cwd:root, windowsHide:true, env:{...process.env, OPENROUTESERVICE_API_KEY:''}});
  const lines = createInterface({input:fixture.stdout});
  let browser, releaseOld, logs = '';
  fixture.stderr.on('data', text => logs += text);
  try {
    const info = await Promise.race([once(lines,'line').then(([line]) => JSON.parse(line)),
      once(fixture,'exit').then(() => {throw Error(logs || 'Fixture exited during startup');})]);
    assert.notEqual(info.port, 8765);
    browser = await chromium.launch();
    const origin = {latitude:-33.86,longitude:151.21};
    const nextOrigin = {latitude:-33.84,longitude:151.18};
    const page = await browser.newPage({viewport:{width:1868,height:893},geolocation:origin});
    await page.addInitScript(() => {
      window.locationRequests = 0;
      const getPosition = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
      navigator.geolocation.getCurrentPosition = (...args) => {
        window.locationRequests++;
        return getPosition(...args);
      };
    });
    const errors = [], requests = [], origins = [];
    page.on('pageerror', error => errors.push(error.message));
    const site = '41 Synthetic Route Street, Fixtureville NSW';
    const newerSite = '92 Synthetic Site Road, Fixtureville NSW';
    const first = {status:'ok', provider:'osrm', address_sources:['gnaf'], distance_m:12345, duration_s:3900};
    let answer = first, delayOriginal = false;
    await page.route('**/api/addresses/search', route => route.fulfill({json:{addresses:[]}}));
    await page.route('**/api/contacts/business-numbers', route => route.fulfill({json:{results:[]}}));
    await page.route('**/api/travel/estimate', async route => {
      const payload = route.request().postDataJSON();
      assert.equal(route.request().method(),'POST');
      assert.deepEqual(Object.keys(payload).sort(),['origin','site_address']);
      origins.push(payload.origin);
      requests.push(payload.site_address);
      const result = answer;
      if (payload.site_address === site && delayOriginal) {
        delayOriginal = false;
        await new Promise(resolve => {releaseOld = resolve;});
      }
      await route.fulfill({json:result}).catch(() => {});
    });
    const panel = page.locator('#main-panel-access-travel');
    const summary = panel.locator('#estimate-route-summary');
    const fromLocation = summary.getByText('From Current Location:', {exact:true});
    const refresh = summary.getByRole('button', {name:'Refresh', exact:true});
    const routeStatus = summary.locator('#estimate-route-status');
    const credit = panel.locator('#estimate-route-attribution');
    const distance = summary.locator('#estimate-route-distance'), eta = summary.locator('#estimate-route-eta');
    async function estimate() {
      await page.locator('#estimate-navigation-toggle').hover();
      await page.locator('[data-estimator-kind="estimate"]').click();
      await expect(summary).toBeVisible();
    }
    const server = 'http://127.0.0.1:'+info.port;
    await page.goto(server);
    await page.waitForFunction(() => window.CeasefireDesktop?.status()?.ready && !window.CeasefireDesktop.status().busy);
    await estimate();
    await expect(fromLocation).toBeVisible();
    await expect(refresh).toHaveAttribute('id','estimate-route-refresh');
    await expect(refresh).toBeVisible();
    await expect(refresh).toBeDisabled();
    await expect(panel.locator('details#estimate-route-summary, #estimate-route-summary summary')).toHaveCount(0);
    await expect(summary).toContainText('Driving Distance');
    await expect(summary).toContainText('Estimated ETA');
    await expect(distance).toHaveText('—');
    await expect(eta).toHaveText('—');
    await expect(credit).toBeHidden();
    assert.deepEqual(requests,[]);
    assert.equal(await page.evaluate(() => window.locationRequests),0);

    await createNewProject(page,{'site-address':site});
    const projectBefore = fs.readFileSync(info.project);
    await estimate();
    await expect(summary).toHaveAttribute('data-route-state','location_prompt');
    await expect(refresh).toBeEnabled();
    assert.deepEqual(requests,[]);
    assert.equal(await page.evaluate(() => window.locationRequests),0);
    await refresh.click();
    await expect.poll(() => page.evaluate(() => window.locationRequests)).toBe(1);
    await page.context().grantPermissions([], {origin:server});
    await expect(summary).toHaveAttribute('data-route-state','location_denied');
    await expect(routeStatus).toBeVisible();
    await expect(routeStatus).toContainText('browser’s site settings');
    await refresh.click();
    await expect(summary).toHaveAttribute('data-route-state','location_denied');
    assert.deepEqual(requests,[]);
    await page.context().grantPermissions(['geolocation'], {origin:server});
    await expect(distance).toHaveText(/12\.3\s*km/);
    assert.deepEqual(origins.at(-1),origin);
    await expect(eta).toHaveText(/1\s*h(?:r)?\s*5\s*min/);
    await expect(credit.getByRole('link',{name:'OSRM (FOSSGIS)'})).toBeVisible();
    await expect(credit.getByRole('link',{name:'G-NAF © Geoscape Australia'})).toBeVisible();
    await expect(credit.getByRole('link',{name:'OpenStreetMap contributors'})).toBeVisible();
    const fixMap = credit.getByRole('link',{name:'Report a map error'});
    await expect(fixMap).toBeVisible();
    await expect(fixMap).toHaveAttribute('href','https://www.openstreetmap.org/fixthemap');
    await expect(credit.getByRole('link',{name:/LINZ|openrouteservice/})).toHaveCount(0);
    await expect(refresh).toBeEnabled();
    await expect(page.locator('#project-save-state')).toHaveText('Saved project');
    assert.deepEqual(fs.readFileSync(info.project),projectBefore);
    const position = await panel.boundingBox(), routeBox = await summary.boundingBox();
    assert.ok(routeBox.x > position.x + position.width/2);
    assert.ok(routeBox.y < position.y + position.height/2);
    assert.ok(routeBox.x + routeBox.width <= position.x + position.width + 1);
    const labelBox = await fromLocation.boundingBox(), refreshBox = await refresh.boundingBox();
    const firstLabelBox = await summary.getByText('Driving Distance', {exact:true}).boundingBox();
    const distanceBox = await distance.boundingBox(), etaBox = await eta.boundingBox();
    assert.ok(labelBox.x + labelBox.width <= firstLabelBox.x + 1);
    assert.ok(distanceBox.y + distanceBox.height <= etaBox.y + 1);
    assert.ok(Math.max(distanceBox.x + distanceBox.width, etaBox.x + etaBox.width) <= refreshBox.x + 1);

    // A route from an earlier position finishes after the project site changes.
    answer = {status:'ok',distance_m:99000,duration_s:7200};
    delayOriginal = true;
    await page.context().setGeolocation(nextOrigin);
    await refresh.click();
    await expect.poll(() => Boolean(releaseOld)).toBe(true);
    assert.deepEqual(origins.at(-1),nextOrigin);
    await expect(summary).toHaveAttribute('data-route-state','loading');
    await expect(refresh).toBeVisible();
    await expect(refresh).toBeDisabled();
    await expect.poll(() => page.evaluate(() => window.CeasefireDesktop.status().busy)).toBe(false);
    await expect(distance).toHaveText('—');
    answer = {status:'ok',provider:'openrouteservice',distance_m:5600,duration_s:1200};
    await fillProjectDetails(page, {'site-address':newerSite});
    await expect(distance).toHaveText(/5\.6\s*km/);
    await expect(eta).toHaveText(/20\s*min/);
    await expect(credit.getByRole('link',{name:'openrouteservice.org'})).toBeVisible();
    await expect(credit.getByRole('link',{name:/OSRM|Report a map error|G-NAF/})).toHaveCount(0);
    releaseOld();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(requests.at(-1),newerSite);
    await expect(distance).toHaveText(/5\.6\s*km/);
    await expect(eta).toHaveText(/20\s*min/);

    for (const status of ['address_not_found','unavailable']) {
      answer = {status};
      const changedSite = 'Synthetic site '+status;
      await fillProjectDetails(page, {'site-address':changedSite});
      await expect.poll(() => requests.at(-1)).toBe(changedSite);
      await expect(summary).toHaveAttribute('data-route-state',status);
      await expect(distance).toHaveText('—');
      await expect(eta).toHaveText('—');
      await expect(credit).toBeHidden();
      await expect(refresh).toBeEnabled();
      if (status === 'address_not_found') {
        await expect(routeStatus).toBeVisible();
        await expect(routeStatus).toHaveText('Could not locate the project Site Address.');
      }
    }
    answer = {status:'ok',provider:'osrm',address_sources:['linz'],distance_m:14000,duration_s:1870};
    await refresh.click();
    await expect(distance).toHaveText(/14\s*km/);
    await expect(eta).toHaveText(/32\s*min/);
    await expect(credit.getByRole('link',{name:/Toitū Te Whenua LINZ/})).toBeVisible();
    await expect(credit.getByRole('link',{name:/Geoscape/})).toHaveCount(0);
    const beforeNoFix = requests.length;
    await page.context().setGeolocation(null);
    await refresh.click();
    await expect(summary).toHaveAttribute('data-route-state','location_unavailable',{timeout:15000});
    await expect(distance).toHaveText('—');
    await expect(eta).toHaveText('—');
    assert.equal(requests.length,beforeNoFix);
    await page.context().setGeolocation(origin);
    await refresh.click();
    await expect(distance).toHaveText(/14\s*km/);
    assert.deepEqual(origins.at(-1),origin);
    const beforeLeaving = requests.length;
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    await page.context().setGeolocation(nextOrigin);
    await estimate();
    await expect(distance).toHaveText(/14\s*km/);
    assert.equal(requests.length,beforeLeaving+1);
    assert.deepEqual(origins.at(-1),nextOrigin);
    await page.setViewportSize({width:390,height:844});
    await expect(summary).toBeVisible();
    const compact = await panel.boundingBox(), box = await summary.boundingBox();
    assert.ok(box.x >= compact.x && box.x + box.width <= compact.x + compact.width + 1);
    for (const control of [fromLocation,distance,eta,refresh]) {
      await expect(control).toBeVisible();
      const bounds = await control.boundingBox();
      assert.ok(bounds.x >= compact.x && bounds.x + bounds.width <= compact.x + compact.width + 1);
    }
    assert.deepEqual(errors,[]);
    console.log('Passed route label and refresh layout, location permissions, fresh origin, stale responses, route credits, missing data and responsive placement.');
  } finally {
    releaseOld?.();
    await browser?.close();
    lines.close();
    fixture.kill();
  }
}
run().catch(error => {console.error(error); process.exitCode=1;});
