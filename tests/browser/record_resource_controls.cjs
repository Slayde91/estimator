'use strict';
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createNewProject, openProjectSection } = require('./project_actions.cjs');
const { expandPanels } = require('./record_disclosures.cjs');

async function checkControls(page, host, record) {
  await expandPanels(host, 'Notes', 'Files');
  const button = name => host.getByRole('button', {name, exact:true});
  const addNote = button('New note'), addFile = button('Add files');
  const filename = record + ' field evidence.txt';
  await expect(addNote).toBeEnabled();
  await addNote.click();
  const dialog = page.locator('dialog.commercial-note-dialog[open]');
  await expect(dialog.getByLabel('Note title', {exact:true})).toBeVisible();
  await dialog.getByRole('button', {name:'Cancel', exact:true}).click();
  const chooser = page.waitForEvent('filechooser');
  await addFile.click();
  const input = await chooser;
  assert.equal(input.isMultiple(), true);
  await input.setFiles({name:filename, mimeType:'text/plain', buffer:Buffer.from(record)});
  const remove = button('Remove ' + filename);
  await expect(remove).toBeEnabled();
  const row = remove.locator('..');
  const download = row.getByText(filename, {exact:true});
  const originalViewport = page.viewportSize();
  for (const width of [1440, 390]) {
    await page.setViewportSize({width, height:900});
    for (const control of [addNote, addFile, remove]) {
      await control.scrollIntoViewIfNeeded();
      const {width:w, height:h} = await control.boundingBox();
      assert.deepEqual([w,h], [42,42], record + ' at ' + width + ': ' + await control.getAttribute('aria-label'));
      await expect(control).toHaveAttribute('title', await control.getAttribute('aria-label'));
    }
    const [labelBox, removeBox] = await Promise.all([download.boundingBox(), remove.boundingBox()]);
    assert.ok(labelBox.x + labelBox.width <= removeBox.x, record + ' download overlaps Remove');
  }
  await page.setViewportSize(originalViewport);
  const downloaded = page.waitForEvent('download');
  await download.click();
  const file = await downloaded;
  assert.equal(file.suggestedFilename(), filename);
  assert.equal(fs.readFileSync(await file.path(), 'utf8'), record);
  console.log('PASS ' + record + ' resource controls at 1440px and 390px');
}

(async () => {
  const root = path.resolve(__dirname, '../..');
  const output = path.join(root, '.runtime/browser-qa/record-resource-controls-' + Date.now());
  fs.mkdirSync(output, {recursive:true});
  const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output], {cwd:root, windowsHide:true});
  let browser, log = '';
  server.stderr.on('data', chunk => log += chunk);
  try {
    const info = await new Promise((resolve, reject) => {
      let line = '';
      server.once('error', reject);
      server.once('exit', code => reject(Error('Fixture exited ' + code + ': ' + log)));
      server.stdout.on('data', chunk => {
        line += chunk;
        if (line.includes('\n')) resolve(JSON.parse(line.split('\n')[0]));
      });
    });
    assert.notEqual(info.port, 8765);
    const base = 'http://127.0.0.1:' + info.port;
    browser = await chromium.launch({headless:true});
    const page = await browser.newPage({viewport:{width:1440,height:900}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const directory = await (await page.request.get(base + '/api/contacts/directory')).json();
    const name = 'Resource Controls Lead', company = 'Resource Controls Company';
    const lead = await page.request.post(base + '/api/contacts/leads', {data:{version:directory.version,fields:{
      name, company, phone:'0400000000', email:'resource@example.test', site_address:'1 Sample Street'
    }}});
    assert.equal(lead.status(), 200, await lead.text());
    await page.goto(base);
    const idle = () => page.waitForFunction(() => window.CeasefireDesktop?.status()?.ready && !window.CeasefireDesktop.status().busy);
    await idle();
    await page.locator('#contacts-navigation-toggle').click();
    const crm = page.locator('#contacts-root');
    await crm.locator('.contacts-tabs').getByRole('button', {name:'Leads',exact:true}).click();
    await crm.locator('.contacts-results').getByRole('button', {name,exact:true}).click();
    await checkControls(page, crm.locator('.contacts-record-resources'), 'Lead');
    await crm.getByRole('button', {name:'Back to Leads',exact:true}).first().click();
    await createNewProject(page, {client:company, 'site-address':'1 Sample Street'});
    await openProjectSection(page, 'quotes');
    await page.locator('#link-project-folder').click();
    await idle();
    await page.locator('#refresh-quotes').click();
    await page.locator('#project-list-card .project-title-button:visible').filter({hasText:company}).first().click();
    await checkControls(page, page.locator('#project-record-resources'), 'Project');
    await page.locator('#project-details-close').click();
    for (const [section, name, id] of [['quote','Quote','quote'], ['work-orders','Work Order','work-order'], ['purchase-orders','Purchase Order','purchase-order']]) {
      await openProjectSection(page, section);
      const host = page.locator('#commercial-' + id + '-root');
      await host.getByRole('button', {name:'New ' + name,exact:true}).click();
      await checkControls(page, host.locator('.commercial-sidebar').last(), name);
      const actions = host.locator('.commercial-editor-actions').first();
      await actions.getByRole('button', {name:'Save',exact:true}).click();
      await expect(host.locator('.commercial-message')).toContainText('Document saved.');
      await actions.getByRole('button', {name:'Back to ' + name + 's',exact:true}).click();
    }
    assert.deepEqual(errors, []);
  } finally {
    try { await browser?.close(); } finally { server.kill(); }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
