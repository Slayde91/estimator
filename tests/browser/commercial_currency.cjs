// Check the editor's line rounding, GST and estimate preview in a disposable NZD project.
const {chromium, expect} = require('@playwright/test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const {createInterface} = require('node:readline');
const {createNewProject, openProjectSection} = require('./project_actions.cjs');

const root = path.resolve(__dirname, '../..');
const directory = path.join(root, '.runtime/browser-qa', 'commercial-currency-' + Date.now());
fs.mkdirSync(directory, {recursive:true});
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', ['-B', 'tests/browser/fixtures.py',
  '--directory', directory, '--sample-reference-library'], {cwd:root, windowsHide:true});
let browser, log = '';
server.stderr.on('data', chunk => { log += chunk; });

async function run() {
  const [line] = await once(createInterface({input:server.stdout}), 'line', {signal:AbortSignal.timeout(90000)});
  const {port} = JSON.parse(line);
  assert.notEqual(port, 8765);
  const base = 'http://127.0.0.1:' + port;
  browser = await chromium.launch();
  const page = await browser.newPage({viewport:{width:1500,height:900}});
  const errors = [], previews = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/commercial/derive') previews.push(request.postDataJSON());
  });
  await page.goto(base);
  await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
  await page.getByRole('button', {name:'Settings', exact:true}).click();
  const registration = page.locator('#company-abn');
  const storedNumber = await registration.inputValue();
  const currency = page.locator('#currency-form');
  for (const code of ['NZD', 'AUD', 'NZD']) {
    await currency.locator('select').selectOption(code);
    await currency.getByRole('button', {name:'Save', exact:true}).click();
    await expect(registration).toHaveAccessibleName(code === 'NZD' ? 'NZBN' : 'ABN');
    await expect(registration).toHaveValue(storedNumber);
    await expect(page.locator('label:has(#project-pane-abn-acn) span')).toHaveText(code === 'NZD' ? 'NZBN' : 'ABN/ACN');
  }
  await createNewProject(page, {client:'NZ currency fixture'});
  await openProjectSection(page, 'quote');
  const quote = page.locator('#commercial-quote-root');
  await quote.getByRole('button', {name:'New Quote',exact:true}).click();
  await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(1);
  assert.ok(previews.some(body => body.fields?.currency === 'NZD'));
  await quote.getByRole('button', {name:'Add custom row',exact:true}).click();
  const row = quote.locator('.commercial-lines tbody tr').last();
  await row.locator('.commercial-line-description').fill('Labour');
  await row.locator('td').nth(1).locator('input').fill('2');
  const price = row.getByRole('textbox', {name:'Unit price 2',exact:true});
  await price.fill('NZ$1,450,639.28');
  await price.blur();
  await expect(price).toHaveValue('NZ$1,450,639.28');
  await expect(row.locator('.commercial-line-total')).toHaveText('NZ$2,901,278.56');
  await price.focus();
  await expect(price).toHaveValue('1450639.28');
  await price.fill('-1234.123456');
  await price.blur();
  await expect(price).toHaveValue('-NZ$1,234.123456');
  await expect(row.locator('.commercial-line-total')).toHaveText('-NZ$2,468.25');
  await price.fill('100');
  await expect(row.locator('.commercial-line-total')).toHaveText('NZ$200.00');
  const amounts = quote.locator('.commercial-totals p');
  const subtotal = Number((await amounts.nth(0).locator('span').textContent()).replace(/[^\d.]/g,''));
  const gst = Math.round(subtotal * 15) / 100;
  assert.ok(subtotal >= 200);
  await expect(amounts.nth(1)).toHaveText('GST (15%)NZ$' + gst.toFixed(2));
  await expect(amounts.nth(2)).toHaveText('Grand totalNZ$' + (subtotal+gst).toFixed(2));
  assert.deepEqual(errors, []);
  console.log('PASS new NZD quote, estimate preview, editable line, GST and grand total.');
}

run().catch(error => {console.error(error.message, log.slice(-700));process.exitCode=1;})
  .finally(async () => {await browser?.close();server.kill();});
