'use strict';
const assert = require('node:assert/strict');
const {execFileSync, spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {chromium, expect} = require('@playwright/test');

const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', 'forms-register-' + Date.now());
const python = process.env.CEASEFIRE_PYTHON || 'python';
fs.mkdirSync(output, {recursive: true});
const desiredRows = 500;
const register = Array.from({length: desiredRows}, (_, index) => {
  const code = String(index + 1).padStart(4, '0');
  return {zone: 'BAY-' + code, notes: [
    'INSPECT-' + code + ' Check the penetration label against the service schedule.',
    'CHECK-' + code + ' Verify the installation photo and marked-up drawing.',
    'PHOTO-' + code + ' Cross-reference the completion photograph and room number.'
  ].join('\n')};
});
const server = spawn(python, [path.join(__dirname, 'fixtures.py'), '--directory', output, '--real-auth'],
  {cwd: root, windowsHide: true});
let stderr = '', browser;
server.stderr.on('data', chunk => { stderr += chunk; });
const ready = new Promise((resolve, reject) => {
  let stdout = '';
  const timer = setTimeout(() => reject(Error('Fixture did not start: ' + stderr)), 90000);
  server.stdout.on('data', chunk => {
    stdout += chunk;
    if (stdout.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(stdout.split('\n')[0])); }
  });
  server.once('error', reject);
  server.once('exit', () => { clearTimeout(timer); reject(Error(stderr || 'Fixture exited')); });
});

(async () => {
  const {port} = await ready;
  assert.notEqual(Number(port), 8765);
  const origin = 'http://127.0.0.1:' + port;
  browser = await chromium.launch();
  const page = await browser.newPage({viewport: {width: 1365, height: 900}});
  page.setDefaultTimeout(120000);
  const problems = [];
  page.on('pageerror', error => problems.push(error.message));
  let member;
  async function post(url, data) {
    const response = await page.request.post(origin + url, {data, headers: member ? {'X-CRM-Member': member} : {}});
    assert.equal(response.status(), 200, await response.text());
    return response.json();
  }
  await post('/api/access/setup', {name: 'Forms tester', email: 'forms-load@example.test', password: 'Fixture-manager-password'});
  member = (await (await page.request.get(origin + '/api/access/session')).json()).user.id;
  const title = 'Zone inspection register', template = randomUUID(), entry = randomUUID();
  await post('/api/forms/template/save', {id: template, version: 0, name: title, status: 'published',
    mode: 'timeline', roles: ['admin'], fields: [{id: 'visits', type: 'group', label: 'Inspection register',
      children: [{id: 'zone', type: 'text', label: 'Zone identifier'}, {id: 'notes', type: 'textarea', label: 'Field notes'}]}]});
  await post('/api/forms/entry/save', {id: entry, version: 0, template_id: template, template_version: 1,
    status: 'draft', values: {visits: register.slice(0, -1)}});
  const oversized = await page.request.post(origin + '/api/forms/entry/save', {headers: {'X-CRM-Member': member},
    data: {id: entry, version: 1, template_id: template, template_version: 1, status: 'draft',
      values: {visits: [...register, {zone: 'Overflow', notes: 'Beyond the supported register length'}]}}});
  assert.equal(oversized.status(), 400, await oversized.text());
  await page.goto(origin);
  await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
  await page.locator('#documents-navigation-toggle').hover();
  await page.locator('#documents-navigation-menu [data-document-section=forms]').click();
  const forms = page.locator('#forms-root');
  const button = name => forms.getByRole('button', {name, exact: true});
  await button('Records').click();
  const metrics = {};
  let start = performance.now();
  await button(title).click();
  const groups = forms.locator('.form-repeat-row');
  await expect(groups).toHaveCount(desiredRows - 1, {timeout: 120000});
  metrics.openDraftMs = Math.round(performance.now() - start);
  const add = button('Add group');
  await add.click();
  await expect(groups).toHaveCount(desiredRows);
  const last = groups.last();
  await expect(add).toBeDisabled();
  await last.getByRole('button', {name: 'Remove', exact: true}).click();
  await expect(add).toBeEnabled();
  await add.click();
  await expect(groups).toHaveCount(desiredRows);
  await expect(add).toBeDisabled();
  await last.getByLabel('Zone identifier', {exact: true}).fill(register.at(-1).zone);
  const notes = last.locator('[contenteditable=true]');
  const lines = register.at(-1).notes.split('\n');
  await notes.fill(lines[0]);
  for (const line of lines.slice(1)) { await notes.press('Shift+Enter'); await page.keyboard.insertText(line); }
  start = performance.now();
  const submitted = page.waitForResponse(r => r.url().endsWith('/api/forms/entry/save'));
  await button('Submit form').click();
  const saved = await submitted;
  assert.equal(saved.status(), 200, await saved.text());
  await expect(forms.locator('.forms-entry-toolbar .helper')).toContainText('submitted', {timeout: 120000});
  metrics.submitMs = Math.round(performance.now() - start);
  await button('Back to forms').click();
  await button('Records').click();
  await button(title).click();
  await expect(forms.locator('.forms-entry-toolbar .helper')).toContainText('submitted', {timeout: 120000});
  const response = await page.request.get(origin + '/api/forms/entry?id=' + entry);
  assert.equal(response.status(), 200, await response.text());
  const stored = (await response.json()).values.visits;
  assert.equal(stored.length, desiredRows);
  assert.deepEqual(stored.slice(0, -1), register.slice(0, -1));
  assert.equal(stored.at(-1).zone, register.at(-1).zone);
  for (const line of lines) assert.ok(JSON.stringify(stored.at(-1).notes).includes(line), 'Retain ' + line);
  start = performance.now();
  const downloading = page.waitForEvent('download', {timeout: 120000});
  await button('Download PDF').click();
  const download = await downloading;
  assert.match(download.suggestedFilename(), /\.pdf$/i);
  const filename = path.join(output, 'inspection-register.pdf');
  await download.saveAs(filename);
  metrics.downloadMs = Math.round(performance.now() - start);
  metrics.bytes = fs.statSync(filename).size;
  const verification = [
    'import sys,re',
    'from pypdf import PdfReader',
    'pages=PdfReader(sys.argv[1]).pages',
    'text="\\n".join(p.extract_text() or "" for p in pages)',
    'expected=[str(i).zfill(4) for i in range(1,501)]',
    'for tag in ("BAY","INSPECT","CHECK","PHOTO"):',
    '    actual=re.findall(tag+r"-(\\d{4})",text)',
    '    assert actual==expected,(tag,len(actual),actual[-5:])',
    'assert len(pages)>1',
    'print(len(pages))'
  ].join('\n');
  metrics.pages = Number(execFileSync(python, ['-c', verification, filename], {encoding: 'utf8', windowsHide: true}).trim());
  assert.deepEqual(problems, []);
  console.log(JSON.stringify({output, ...metrics}));
  fs.writeFileSync(path.join(output, 'metrics.json'), JSON.stringify(metrics, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  server.kill();
});
