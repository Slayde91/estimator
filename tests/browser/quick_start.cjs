// Exercise the live controls with an isolated database and a private project folder.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const {chromium, expect} = require('@playwright/test');
const {previewTheme, themeIds} = require('./theme_navigation.cjs');

const root = path.resolve(__dirname, '../..');
const standard = process.argv.includes('--standard');
const directory = path.join(root, '.runtime/browser-qa', 'quick-start-' + (standard ? 'standard-' : 'full-') + Date.now());
fs.mkdirSync(directory, {recursive:true});
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python',
  [path.join(__dirname, standard ? 'standard_fixture.py' : 'fixtures.py'), '--directory', directory],
  {cwd:root, windowsHide:true});
let serverLog = '';
server.stderr.on('data', chunk => { serverLog = (serverLog + chunk).slice(-5000); });

async function verify() {
  const port = await new Promise((resolve, reject) => {
    const lines = readline.createInterface({input:server.stdout});
    const timer = setTimeout(() => reject(new Error('Fixture startup timed out')), 90000);
    server.once('error', reject);
    server.once('exit', code => { clearTimeout(timer); reject(new Error('Fixture exited ' + code)); });
    lines.once('line', line => { clearTimeout(timer); resolve(JSON.parse(line).port); });
  });
  assert.notEqual(port, 8765);
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage({viewport:{width:1100, height:893}, reducedMotion:'reduce'});
    const errors = [], writes = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', req => {
      if (!['GET','HEAD'].includes(req.method())) {
        writes.push(new URL(req.url()).pathname);
      }
    });
    await page.goto('http://127.0.0.1:' + port);
    await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
    // Configure the fixture's project destination outside the tour.
    await page.getByRole('button', {name:'Projects', exact:true}).first().click();
    const linked = page.waitForResponse(response => response.url().endsWith('/api/projects/link-folder'));
    await page.locator('#link-project-folder').click();
    assert.equal((await linked).status(), 200);
    writes.length = 0;
    const guide = page.locator('#quick-start-guide');
    const title = page.locator('#quick-start-title');
    const next = page.locator('#quick-start-next');
    const start = async () => {
      await page.getByRole('button', {name:'Help', exact:true}).click();
      await page.getByRole('button', {name:'Quick Start', exact:true}).click();
      await expect(title).toHaveText('Pricing Library');
      await expect(guide).toBeFocused();
    };
    await page.getByRole('button', {name:'Help', exact:true}).click();
    const yellow = 'rgb(255, 216, 0)';
    const headings = page.locator('#view-help .help-card > h2, #view-help .help-glossary > summary, #view-help .help-glossary-group > h3');
    assert.ok(await headings.count() > 0);
    for (const theme of themeIds) {
      await page.evaluate(previewTheme, theme);
      assert.ok(await headings.evaluateAll((nodes, colour) => nodes.every(node => {
        const trim = getComputedStyle(node, '::before');
        return trim.backgroundColor === colour && parseFloat(trim.width) > 0;
      }), yellow), theme + ' has yellow Help heading trim');
    }
    await page.evaluate(previewTheme, themeIds[0]);
    await start();
    await expect(page.locator('#quick-start-progress')).toHaveText('1 / 10');
    for (const theme of themeIds) {
      await page.evaluate(previewTheme, theme);
      await expect(guide).toHaveCSS('border-inline-start-color', yellow);
      const highlighted = page.locator('.quick-start-target');
      await expect(highlighted).toHaveCSS('outline-color', yellow);
      await expect(highlighted).toHaveCSS('box-shadow', /rgba?\(255, 216, 0[,)]/);
    }
    await page.evaluate(previewTheme, themeIds[0]);
    await expect(page.locator('#pricing-scope')).toHaveValue('library');
    await expect(guide).toContainText('starting prices are placeholders');
    await expect(page.locator('#quick-start-back')).toBeDisabled();
    await guide.press('Escape');
    await expect(guide).toBeHidden();
    await expect(page.locator('.quick-start-target')).toHaveCount(0);
    await page.locator('#pricing-scope').selectOption('project');
    await start();
    await expect(page.locator('#pricing-scope')).toHaveValue('library');
    const price = page.locator('#pricing-body tr[data-price-kind="inventory"] [data-price-field="supplier_price"]').first();
    const previousPrice = await price.inputValue();
    await price.fill('541.20');
    await next.click();
    const pricingWarning = page.getByRole('dialog',{name:'Unsaved Pricing Library'});
    await pricingWarning.getByRole('button',{name:'Cancel'}).click();
    await expect(title).toHaveText('Pricing Library');
    assert.equal(Number(await price.inputValue()), 541.2);
    await price.fill(previousPrice);

    const settings = ['Application Settings','Company Details','Currency','Bank Account',
      'Personal Details','Document numbering','Team members'];
    for (const section of settings) {
      await next.click();
      await expect(title).toHaveText(section);
      await expect(guide.locator('xpath=following-sibling::*[1]')).toHaveClass(/quick-start-target/);
    }
    await page.locator('#quick-start-back').click();
    await expect(title).toHaveText('Document numbering');
    await next.click();
    await expect(title).toHaveText('Team members');
    await next.click();
    await expect(title).toHaveText('New Lead');
    await expect(page.locator('#quick-start-progress')).toHaveText('9 / 10');
    const mutation = /\/api\/(configuration|organization-settings|invoice-bank-settings|contacts\/leads|projects\/link-folder|project\/save)/;
    assert.deepEqual(writes.filter(url => mutation.test(url)), [], 'tour navigation only guides the user');
    await page.setViewportSize({width:390,height:844});
    const box = await guide.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 391);
    await page.locator('#contacts-root').getByRole('button',{name:'New Lead',exact:true}).click();
    const dialog = page.getByRole('dialog',{name:'New Lead',exact:true});
    for (const [label, value] of Object.entries({
      Name:'Guide Test', Company:'Guide Company', Phone:'0400000000', Email:'guide@example.test', 'Site address':'10 Sample Street',
    })) await dialog.getByLabel(label,{exact:true}).fill(value);
    await dialog.getByRole('button',{name:'Save',exact:true}).first().click();
    await expect(dialog).toBeHidden();
    await next.click();
    await expect(title).toHaveText('Convert');
    await expect(page.locator('#quick-start-progress')).toHaveText('10 / 10');
    await expect(next).toHaveText('Finish');
    const converted = page.waitForResponse(response => response.url().endsWith('/api/contacts/leads/convert'));
    await page.locator('#contacts-root .contacts-lead-convert').first().click();
    const result = await converted;
    assert.equal(result.status(),200);
    const receipt = await result.json();
    await expect(page.locator('#view-estimate')).toBeVisible();
    await expect(page.locator('#project-no')).toHaveValue(receipt.project_no);
    await expect(guide).toBeHidden();
    // The guide follows the same role-based visibility that Settings uses.
    await page.route('**/api/access/session', async route => {
      const response = await route.fetch();
      const session = await response.json();
      await route.fulfill({response, json:{...session,user:{...session.user,role:'editor',account_type:'estimator'}}});
    });
    await page.reload();
    await page.waitForFunction(() => window.ClassifireAccess?.user?.role === 'editor' && window.CeasefireDesktop?.status().ready);
    await start();
    await next.click();
    await expect(title).toHaveText('Personal Details');
    await expect(page.locator('#currency-card')).toBeHidden();
    await page.locator('#quick-start-close').click();
    await expect(guide).toBeHidden();
    assert.deepEqual(errors, []);
    console.log('PASS Quick Start ' + (standard ? 'Standard' : 'Full') + ': pricing, settings, mobile layout, back/exit, lead creation and project conversion.');
  } finally {
    await browser.close();
  }
}

verify().catch(error => { console.error(error, serverLog); process.exitCode = 1; }).finally(() => server.kill());
