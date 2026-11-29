'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const path = require('node:path');
const {createInterface} = require('node:readline');
const {chromium, expect} = require('@playwright/test');
const {chooseLibrary} = require('./section_navigation.cjs');
const {checkPreferences} = require('./pagination_preferences.cjs');

const root = path.resolve(__dirname, '../..');
const sizes = ['10', '25', '50', '100', '200'];

function controls(pane) {
  const footer = pane.locator('.list-pagination');
  return {
    footer,
    page: footer.getByRole('combobox', {name:'Page', exact:true}),
    size: footer.getByRole('combobox', {name:'Items per page', exact:true}),
  };
}

async function checkDefault(pager, rows, total) {
  await expect(pager.size).toHaveValue('50');
  await expect(pager.size.locator('option')).toHaveText(sizes);
  await expect(pager.page).toHaveValue('1');
  await expect(pager.footer).toContainText(`of ${Math.ceil(total / 50)} (${total} total items)`);
  await expect(rows).toHaveCount(50);
}

async function checkPricing(page) {
  await chooseLibrary(page, 'pricing');
  const pane = page.locator('#library-pricing');
  const pager = controls(pane), rows = pane.locator('#pricing-body tr[data-price-id]');
  const count = pane.locator('#pricing-count');
  await expect(count).toContainText(/\d+ of \d+ products/);
  const total = Number((await count.innerText()).split(' ')[0]);
  assert.ok(total > 50);
  await checkDefault(pager, rows, total);
  const last = Math.ceil(total / 50);
  await pager.page.selectOption(String(last));
  await expect(rows).toHaveCount(total - (last - 1) * 50);
  const lastName = await rows.last().locator('[data-price-field="Product/Service"]').inputValue();
  await pane.locator('#pricing-search').fill(lastName);
  await expect(pager.page).toHaveValue('1');
  await expect(rows.first().locator('[data-price-field="Product/Service"]')).toHaveValue(lastName);
  await pane.locator('#pricing-search').fill('no-matching-fixture-product');
  await expect(rows).toHaveCount(0);
  await expect(pager.footer).toContainText('of 1 (0 total items)');
  await pane.locator('#pricing-search').fill('');
  await pager.size.selectOption('25');
  await expect(rows).toHaveCount(25);
}

async function checkReferenceLibrary(page, kind) {
  await chooseLibrary(page, kind);
  const pane = page.locator('#library-' + kind);
  const pager = controls(pane), cards = pane.locator('[data-library-record]');
  await checkDefault(pager, cards, 203);
  await pager.size.selectOption('200');
  await expect(cards).toHaveCount(200);
  await pager.page.selectOption('2');
  await expect(cards).toHaveCount(3);
  const firstId = await cards.first().getAttribute('data-library-record');
  await cards.first().click();
  await expect(pane.locator('.library-detail')).toBeVisible();
  await pane.locator('[data-library-back-to-results]').click();
  await expect(pager.page).toHaveValue('2');
  await expect(pager.size).toHaveValue('200');
  await expect(cards.first()).toHaveAttribute('data-library-record', firstId);
  const search = pane.locator('[data-library-search]');
  await search.fill('Needle');
  await expect(cards).toHaveCount(20);
  await expect(pager.footer).toContainText('of 1 (20 total items)');
  await expect(pager.page).toBeDisabled();
  await pager.size.selectOption('10');
  await expect(cards).toHaveCount(10);
  await pager.page.selectOption('2');
  await expect(pager.footer).toContainText('of 2 (20 total items)');
  await expect(search).toHaveValue('Needle');
  await search.fill('no-matching-fixture-record');
  await expect(cards).toHaveCount(0);
  await expect(pager.footer).toContainText('of 1 (0 total items)');
}

async function checkForms(page) {
  await page.locator('#documents-navigation-toggle').hover();
  await page.locator('#documents-navigation-menu [data-document-section=forms]').click();
  const pane = page.locator('#forms-root');
  const pager = controls(pane), rows = pane.locator('.forms-register tbody tr');
  for (const [tab, back, searchName] of [['Templates','Back to templates','Search templates'],
                                         ['Records','Back to forms','Search form records']]) {
    await pane.getByRole('button', {name:tab, exact:true}).click();
    await checkDefault(pager, rows, 53);
    await pager.page.selectOption('2');
    await expect(rows).toHaveCount(3);
    const detail = rows.first().getByRole('button').first();
    const name = await detail.innerText();
    await detail.click();
    await pane.getByRole('button', {name:back, exact:true}).click();
    await expect(pager.page).toHaveValue('2');
    await expect(rows.first()).toContainText(name);
    const search = pane.getByRole('searchbox', {name:searchName});
    await search.fill('Needle');
    await expect(rows).toHaveCount(5);
    await expect(pager.footer).toContainText('of 1 (5 total items)');
    await expect(pager.page).toBeDisabled();
    await search.fill('');
    await pager.size.selectOption(tab === 'Templates' ? '25' : '10');
    await expect(rows).toHaveCount(tab === 'Templates' ? 25 : 10);
  }
  await pane.getByRole('button', {name:'Templates', exact:true}).click();
  await expect(pager.size).toHaveValue('25');
}

async function main() {
  const server = spawn(process.env.CEASEFIRE_PYTHON || 'python',
    [path.join(__dirname, 'library_forms_pagination_fixture.py')], {cwd:root, windowsHide:true});
  const lines = createInterface({input:server.stdout});
  server.stderr.pipe(process.stderr);
  async function nextLaunch() {
    const [first] = await Promise.race([once(lines, 'line'), once(server, 'exit').then(([code]) => {
      throw Error('Pagination fixture exited with status ' + code);
    })]);
    return JSON.parse(first);
  }
  let browser;
  try {
    const {port, browserProfile} = await nextLaunch();
    assert.ok(port && port !== 8765);
    browser = await chromium.launch({headless:true});
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + port);
    await page.waitForFunction(() => window.CeasefireDesktop?.status()?.ready);
    await checkPricing(page);
    for (const kind of ['penetration', 'technical']) await checkReferenceLibrary(page, kind);
    await chooseLibrary(page, 'pricing');
    await expect(controls(page.locator('#library-pricing')).size).toHaveValue('25');
    await checkForms(page);
    assert.deepEqual(errors, []);
    await browser.close();
    browser = null;
    await checkPreferences(browserProfile, port, async () => {
      const ready = nextLaunch();
      server.stdin.write('reopen\n');
      const next = await ready;
      assert.ok(next.port && next.port !== port && next.port !== 8765);
      return next.port;
    });
    console.log('Library and Forms pagination passed. All twelve page sizes survived an app and browser restart.');
  } finally {
    if (browser) await browser.close();
    lines.close();
    server.stdin.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
