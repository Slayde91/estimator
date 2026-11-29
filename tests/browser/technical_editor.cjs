// Check the read-only Technical Library using an isolated, signed-in staff session.
const { chromium, expect } = require('@playwright/test');
const { chooseLibrary } = require('./section_navigation.cjs');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const root = path.resolve(__dirname, '../..');
const directory = path.join(root, '.runtime/browser-qa', `technical-library-${Date.now()}`);
fs.mkdirSync(directory, { recursive: true });
const fixture = spawn(process.env.CEASEFIRE_PYTHON || 'python', [
  '-B', path.join(__dirname, 'technical_editor_fixture.py'), '--directory', directory
], { cwd: root, windowsHide: true });
let logs = '';
fixture.stderr.on('data', value => { logs += value; });
const ready = new Promise((resolve, reject) => {
  let data = '';
  const timer = setTimeout(() => reject(new Error('Fixture timed out. ' + logs)), 120000);
  fixture.stdout.on('data', value => {
    data += value;
    if (data.includes('\n')) {
      clearTimeout(timer);
      resolve(JSON.parse(data.split('\n')[0]));
    }
  });
  fixture.once('error', error => { clearTimeout(timer); reject(error); });
  fixture.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture exited ${code}. ${logs}`)); });
});

let browser;
(async () => {
  const info = await ready;
  assert.notEqual(info.port, 8765);
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${info.port}/`);
  await page.waitForFunction(() => {
    const state = window.CeasefireDesktop?.status();
    return state?.ready && !state.busy;
  });
  await chooseLibrary(page, 'technical');
  const pane = page.locator('#library-technical');
  const record = pane.locator(`[data-library-record="${info.id}"]`);
  const writeControls = '[data-library-create], [data-library-edit], [data-library-delete], .library-technical-form';
  await expect(record).toBeVisible();
  await expect(pane.locator(writeControls)).toHaveCount(0);
  await expect(pane.locator('[data-library-filter="substrate"]')).toBeVisible();
  const card = pane.locator('.library-result').filter({ has: page.locator(`[data-library-record="${info.id}"]`) });
  await expect(card.getByRole('button', { name: 'Link Library Item' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Add to Schedule' })).toBeVisible();
  await record.click();

  const detail = pane.locator('[data-library-detail="technical"]');
  await expect(detail).toBeVisible();
  await expect(detail.locator(writeControls)).toHaveCount(0);
  await expect(detail.getByText('Related Technical records', { exact: true })).toHaveCount(0);
  await expect(detail.getByText('Related firestopping records', { exact: false }).first()).toBeVisible();
  await expect(detail.getByText('Installation Details', { exact: true })).toBeVisible();
  await expect(detail.getByRole('link', { name: 'SYN-123' })).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Document', exact: true })).toBeVisible();
  await detail.getByRole('button', { name: 'Link Library Item' }).click();
  const picker = pane.locator('[data-library-link-picker]');
  await expect(picker).toBeVisible();
  await picker.locator('[data-library-link-cancel]').click();
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: 'Back to results' }).click();
  await expect(record).toBeVisible();
  const digest = createHash('sha256').update(fs.readFileSync(path.join(info.library, 'library.json'))).digest('hex');
  assert.equal(digest, info.source_sha256);
  assert.deepEqual(errors, []);
  console.log('PASS Technical Library list, detail and retained linking controls.');
})().catch(error => { console.error(error, logs.slice(-2000)); process.exitCode = 1; })
  .finally(async () => { if (browser) await browser.close(); fixture.kill(); });
