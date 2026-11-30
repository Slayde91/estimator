// Portable Work Order tracking is exercised through real controls and private files.
const {chromium, expect: baseExpect} = require('@playwright/test');
const {spawn, execFileSync} = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {createNewProject, openProjectSection, clickProjectControl} = require('./project_actions.cjs');
const {themeColors} = require('./theme_navigation.cjs');
const expect = baseExpect.configure({timeout:30000}), root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', `work-order-tracking-${Date.now()}`);
fs.mkdirSync(output, {recursive:true});
const python = process.env.CEASEFIRE_PYTHON || 'python';
const servers = [], checks = [], errors = [], failedRequests = [], evidence = {};
let browser, page, info, stage = 'startup';

async function fixture(folder) {
  fs.mkdirSync(folder, {recursive:true});
  const process = spawn(python, [path.join(__dirname, 'fixtures.py'), '--directory', folder, '--sample-reference-library'], {cwd:root, windowsHide:true});
  const entry = {process, logs:'', folder}; servers.push(entry);
  process.stderr.on('data', value => entry.logs += value);
  const value = await new Promise((resolve, reject) => {
    let data = ''; const timer = setTimeout(() => reject(Error(entry.logs || 'Fixture timeout')), 120000);
    process.once('error', reject);
    process.once('exit', code => {clearTimeout(timer); reject(Error(`Fixture exited ${code}: ${entry.logs}`));});
    process.stdout.on('data', value => {
      data += value;
      if (data.includes('\n')) {clearTimeout(timer); resolve(JSON.parse(data.split('\n')[0]));}
    });
  });
  assert.notEqual(value.port, 8765, 'The real application is never used for writes');
  return value;
}
async function idle() {
  await page.waitForFunction(() => {
    const desktop = window.CeasefireDesktop?.status();
    return desktop?.ready && !window.CeasefireProject.hasPendingOperation()
      && ![...document.querySelectorAll('dialog[open],.commercial-editor-actions button:disabled')].some(element=>element.checkVisibility());
  });
}
async function openPage(fixtureInfo) {
  page = await browser.newPage({viewport:{width:1515, height:1000}});
  page.setDefaultTimeout(60000); page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => failedRequests.push({url:request.url(), error:request.failure()?.errorText}));
  page.on('dialog', dialog => dialog.accept());
  await page.goto(`http://127.0.0.1:${fixtureInfo.port}/`); await idle();
}
async function saveDocument(host) {
  await host.locator('.commercial-editor-actions').getByRole('button', {name:'Save', exact:true}).click();
  await expect(host.locator('.commercial-message')).toContainText('Document saved.'); await idle();
}
async function saveProject() {
  const response = page.waitForResponse(value => /\/api\/project\/save(?:-as)?$/.test(new URL(value.url()).pathname));
  await clickProjectControl(page, 'Save'); const reply = await response;
  assert.equal(reply.status(), 200, await reply.text()); await idle(); return reply.json();
}
async function loadProject() {
  const response = page.waitForResponse(value => new URL(value.url()).pathname === '/api/project/open');
  // A reload can retain the pointer over the header without a new mouseenter.
  // Leave the old hit target before exercising its real disclosure again.
  await page.mouse.move(0, 0);
  response.catch(() => {});
  await clickProjectControl(page, 'Load');
  const confirmation = page.locator('#discard-dialog');
  // The native picker response supplies the preview before the app decides
  // whether to request replacement confirmation or finish a clean first load.
  const reply = await response; assert.equal(reply.status(), 200, await reply.text());
  const result = await Promise.race([
    confirmation.waitFor({state:'visible'}).then(() => 'confirmation'),
    page.waitForFunction(() => !window.CeasefireProject.hasPendingOperation()).then(() => 'loaded')
  ]);
  if (result === 'confirmation') await confirmation.getByRole('button', {name:'Load Project', exact:true}).click();
  await idle();
}
const stored = fixtureInfo => JSON.parse(fs.readFileSync(fixtureInfo.project, 'utf8'));
const documents = fixtureInfo => stored(fixtureInfo).commercial_documents.documents;
const ownedWork = fixtureInfo => documents(fixtureInfo).find(value => value.kind === 'work_order');
const trackingRows = (host, key) => host.locator(`[data-tracking-field="${key}"] tbody tr`);
async function openDocument(kind, title) {
  await page.mouse.move(0, 0);
  await openProjectSection(page, kind); const host = page.locator(kind === 'quote' ? '#commercial-quote-root' : '#commercial-work-order-root');
  await host.locator('.commercial-card').getByRole('button', {name:title, exact:true}).click(); await idle(); return host;
}
async function assertTracking(host, expected, percentages) {
  const rows = trackingRows(host, 'completed_percent');
  await expect(rows).toHaveCount(expected.length);
  const values = await rows.evaluateAll(rows => rows.map(row => ({
    id:row.dataset.trackingLine, description:row.cells[0].textContent, quantity:row.cells[1].textContent,
    notes:row.querySelector('textarea').value, percent:row.querySelector('input').value
  })));
  assert.deepEqual(values.map(({description,quantity,notes})=>({description,quantity,notes})),
    expected.map(({description,quantity,notes})=>({description,quantity,notes})));
  assert.equal(new Set(values.map(row=>row.id)).size, expected.length, 'Duplicate descriptions retain distinct row identities');
  assert.deepEqual(values.map(row=>row.percent), percentages);
  await expect(trackingRows(host, 'claimed_percent')).toHaveCount(0);
  await expect(host.locator('[data-claim-billing]')).toHaveCount(0);
}
async function download(host) {
  const done = page.waitForResponse(response => /\/api\/commercial\/(?:saved-)?issue$/.test(new URL(response.url()).pathname));
  await host.locator('.commercial-editor-actions').getByRole('button', {name:'Download PDF', exact:true}).click();
  const response = await done, value = await response.json(); assert.equal(response.status(), 200, JSON.stringify(value));
  assert.equal(value.saved, true); await idle(); return value;
}

(async () => {
  info = await fixture(path.join(output, 'warm')); browser = await chromium.launch({headless:true}); await openPage(info);
  await createNewProject(page, {client:'Portable tracking QA', 'site-address':'10 Private Fixture Lane'});
  stage = 'creating the issued Quote source';
  await openProjectSection(page, 'quote'); let quote = page.locator('#commercial-quote-root');
  await quote.getByRole('button', {name:'New Quote', exact:true}).click(); await idle();
  const quoteTitle = 'Q-01: Portable tracking QA';let workTitle;
  await expect(quote.getByLabel('Document title', {exact:true})).toHaveCount(0);
  // New Quote loads the active estimate asynchronously. Wait for that owned
  // line before clearing the selection for this four-row tracking fixture.
  await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(1);
  await quote.locator('.commercial-estimate-picker summary').click();
  for (const checkbox of await quote.locator('.commercial-estimate-options input[type=checkbox]').all()) {
    if (await checkbox.isChecked()) {await checkbox.uncheck(); await idle();}
  }
  await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(0);
  const expected = [
    {description:'Paid fixture row', quantity:'2', price:'125.25'},
    {description:'Free fixture row', quantity:'1', price:'0'},
    {description:'Credit fixture row', quantity:'1', price:'-5'},
    {description:'Paid fixture row', quantity:'2', price:'125.25'}
  ];
  for (const row of expected) {
    await quote.getByRole('button', {name:'Add custom row', exact:true}).click();
    const current = quote.locator('.commercial-lines tbody tr').last();
    await current.locator('textarea').fill(row.description); await current.locator('input').first().fill(row.quantity);
    await current.locator('input').last().fill(row.price);
  }
  await saveDocument(quote); await download(quote); await saveProject();
  const originalQuote = documents(info).find(value => value.kind === 'quote');
  await quote.locator('.commercial-editor-actions').getByRole('button', {name:'Back to Quotes', exact:true}).click(); await openProjectSection(page, 'work-orders');
  let work = page.locator('#commercial-work-order-root'); await work.getByRole('button', {name:'New Work Order', exact:true}).click(); await idle();
  await expect(work.getByLabel('Document title', {exact:true})).toHaveCount(0);
  await work.getByLabel('Linked Quote', {exact:true}).selectOption(originalQuote.id);
  await work.getByLabel('Proposed start date', {exact:true}).fill('2026-11-10');
  await work.getByLabel('Category / urgency', {exact:true}).selectOption('Medium Priority');
  await work.getByLabel('Description of works', {exact:true}).fill('Synthetic tracking fixture installation');
  const profileUrl = new URL('/api/certifications/defaults', page.url()).href;
  const profile = await (await page.request.get(profileUrl)).json();
  const personal = await page.request.post(profileUrl, {data:{
    expected_version:profile.version, fields:{...profile.fields, name:'Tracking fixture'}
  }});
  assert.equal(personal.status(), 200);
  await page.evaluate(() => {
    window.ClassifirePersonalSignature = {...window.ClassifirePersonalSignature,
      choose:async () => ({version:1,ratio:2,strokes:[[[0,0],[1,1]]]})};
  });
  async function sign(label, next) {
    const saving = page.waitForResponse(response => /\/api\/commercial\/(?:saved-)?save$/.test(new URL(response.url()).pathname));
    await work.getByRole('button',{name:'Sign '+label,exact:true}).click();
    const reply = await saving;
    assert.equal(reply.status(), 200, await reply.text());
    await idle();
    await expect.poll(() => ownedWork(info)?.status).toBe(next);
  }
  await sign('Requested by','Review');
  await work.getByLabel('Approval',{exact:true}).selectOption('Approved');
  await sign('Reviewed by','OHS Docs');
  await sign('Prepared by','In progress');
  await trackingRows(work,'completed_percent').nth(1).locator('input').fill('1');
  await sign('Progress signed by','Claim');
  const percentages = ['25', '1', '37.5', '100'];
  for (const [index, value] of percentages.entries())
    await trackingRows(work, 'completed_percent').nth(index).locator('input').fill(value);
  for(const [index,row] of expected.entries()) {
    row.notes=['Paid progress note','Free progress note','Credit progress note','Duplicate progress note'][index];
    await trackingRows(work,'completed_percent').nth(index).locator('textarea').fill(row.notes);
  }
  const noteWidths=await work.locator('[data-tracking-field=completed_percent] th').evaluateAll(headers=>headers.slice(2).map(header=>header.getBoundingClientRect().width));
  assert.ok(Math.abs(noteWidths[0]-noteWidths[1])<2,'Notes and % completed share equal column widths');
  await work.getByLabel('Client PO No.',{exact:true}).fill('PO-TRACK');
  await saveDocument(work);
  const savedWork = ownedWork(info);
  workTitle = savedWork.reference + ': ' + savedWork.fields.details.client;
  const claimSection = work.locator('.commercial-order-fields').filter({has:page.getByRole('heading', {name:'Work Order Claim',exact:true})});
  const claimInvoice = claimSection.getByRole('button', {name:'Create Invoice',exact:true});
  await expect(claimInvoice).toHaveCSS('background-color', (await themeColors(page, ['theme-button']))['theme-button']);
  assert.ok(await claimInvoice.evaluate(el => el.getBoundingClientRect().bottom <= el.parentElement.querySelector('.commercial-signer-row').getBoundingClientRect().top));
  await claimInvoice.click();
  const invoice = page.locator('#commercial-invoice-root');
  await expect(invoice.getByLabel('Client PO No.',{exact:true})).toHaveValue('PO-TRACK');
  await invoice.locator('.commercial-invoice-fields').getByLabel('Due date',{exact:true}).fill('2027-01-15');
  await saveDocument(invoice);
  assert.deepEqual(ownedWork(info).fields.work_tracking.rows.map(row=>row.claimed_percent), percentages);
  await invoice.locator('.commercial-editor-actions').getByRole('button', {name:'Back to Invoices',exact:true}).click();
  work = await openDocument('work-orders', workTitle);
  await sign('Claim signed by','Certify');
  checks.push('Saving a linked progress invoice records the claimed percentages and allows Work Order Claim signoff');
  const certification = work.getByLabel('Certification details', {exact:true}), completion = work.getByLabel('Completion', {exact:true});
  assert.deepEqual(await certification.locator('option').allTextContents(), ['', 'Certification issued', 'Certification not issued']);
  assert.deepEqual(await completion.locator('option').allTextContents(), ['', 'Completed', 'Ongoing', 'On hold', 'Not completed']);
  await certification.selectOption('Certification issued'); await completion.selectOption('Ongoing');
  await assertTracking(work, expected, percentages); await saveDocument(work);
  await saveProject();
  stage = 'editing completed progress after saving without reopening';
  percentages[1] = '25';
  await trackingRows(work, 'completed_percent').nth(1).locator('input').fill('25');
  expected[2].notes='Credit progress note updated\nSecond line';
  await trackingRows(work,'completed_percent').nth(2).locator('textarea').fill(expected[2].notes);
  await saveDocument(work); await saveProject();
  assert.equal(ownedWork(info).fields.work_tracking.rows[1].completed_percent, '25');
  assert.equal(ownedWork(info).fields.work_tracking.rows[1].claimed_percent, '1');
  assert.equal(ownedWork(info).fields.work_tracking.rows[2].notes,expected[2].notes,'A later Notes edit in the same open editor survives another Save');
  const initialWork = ownedWork(info), baseline = initialWork.fields.work_tracking;
  assert.equal(baseline.project_id, stored(info).commercial_documents.project_id);
  assert.equal(baseline.quote_id, originalQuote.id); assert.equal(baseline.quote_reference, originalQuote.last_number);
  checks.push('All issued rows and independent percentages, including free/credit/duplicates, persist with selected certification/completion and their owning Project/Quote IDs');

  stage = 'live language binding and canonical source preservation';
  const lineIds = await trackingRows(work, 'completed_percent').evaluateAll(rows => rows.map(row => row.dataset.trackingLine));
  evidence.languages = [];
  for (const language of ['zh-Hans', 'ar', 'en']) {
    await work.locator('.commercial-editor-actions button').first().click();
    await page.locator('nav [data-view="settings"]').click(); await idle();
    await page.locator('#application-language-toggle').click();
    await page.locator(`#application-language-menu [data-language-code="${language}"]`).click();
    await expect(page.locator('html')).toHaveAttribute('lang', language === 'en' ? 'en-AU' : language);
    work = await openDocument('work-orders', workTitle); await assertTracking(work, expected, percentages);
    assert.deepEqual(await trackingRows(work, 'completed_percent').evaluateAll(rows => rows.map(row => row.dataset.trackingLine)), lineIds);
    await expect(work.locator('[data-order-field=certification]')).toHaveValue('Certification issued');
    await expect(work.locator('[data-order-field=completion]')).toHaveValue('Ongoing');
    const labels = await work.locator('[data-tracking-field=completed_percent]').evaluate(host => {
      const signature = host.parentElement.querySelector('[data-signature-field=progress_by] button');
      return {headers:[...host.querySelectorAll('th')].map(value => value.textContent), heading:host.parentElement.querySelector('h2').textContent,
        headingSource:window.CeasefireI18n.source(host.parentElement.querySelector('h2')),
        action:signature.title, actionSource:window.CeasefireI18n.source(signature, 'title')};
    });
    assert.equal(labels.headingSource, 'Works in Progress'); assert.equal(labels.actionSource, 'Change Progress signed by');
    const english = ['Product / Service', 'Quantity', 'Notes', '% completed'];
    if (language === 'en') {assert.deepEqual(labels.headers, english); assert.equal(labels.heading, 'Works in Progress'); assert.equal(labels.action, labels.actionSource);}
    else {assert.ok(labels.headers.every((value, index) => value !== english[index]), JSON.stringify(labels)); assert.notEqual(labels.heading, 'Works in Progress'); assert.notEqual(labels.action, labels.actionSource);}
    evidence.languages.push({language, ...labels});
  }
  checks.push('Chinese and Arabic controls/headings translate on real language-menu navigation while canonical descriptions, identities, percentages and enum values stay unchanged; reopening in English restores the original UI labels');

  stage = 'issued source remains immutable after an unissued Quote edit';
  await work.locator('.commercial-editor-actions').getByRole('button', {name:'Back to Work Orders', exact:true}).click(); quote = await openDocument('quote', quoteTitle);
  await quote.locator('.commercial-lines tbody tr').first().locator('textarea').fill('Unissued changed Quote row'); await saveDocument(quote);
  await quote.locator('.commercial-editor-actions').getByRole('button', {name:'Back to Quotes', exact:true}).click(); work = await openDocument('work-orders', workTitle);
  await assertTracking(work, expected, percentages); await saveDocument(work); await saveProject();
  assert.deepEqual(ownedWork(info).fields.work_tracking, baseline);
  assert.equal(documents(info).find(value => value.kind === 'quote').fields.lines[0].description, 'Unissued changed Quote row');
  checks.push('An edited but unissued Quote draft cannot replace the Work Order original issued row snapshot');

  stage = 'main Project save and reload';
  await loadProject(); work = await openDocument('work-orders', workTitle);
  await assertTracking(work, expected, percentages);
  await expect(work.getByLabel('Certification details', {exact:true})).toHaveValue('Certification issued');
  await expect(work.getByLabel('Completion', {exact:true})).toHaveValue('Ongoing');
  await page.screenshot({path:path.join(output, 'reopened-tracking.png'), fullPage:true});
  checks.push('Main Project Save and native Load reopen the exact row percentages and selected enum values');

  stage = 'portable cold cache';
  const coldFolder = path.join(output, 'cold'); fs.mkdirSync(coldFolder, {recursive:true});
  fs.copyFileSync(info.project, path.join(coldFolder, 'browser-project.cf.json'));
  fs.cpSync(path.join(info.directory, '.ceasefire-evidence'), path.join(coldFolder, '.ceasefire-evidence'), {recursive:true});
  const cold = await fixture(coldFolder); await page.close(); await openPage(cold); await loadProject(); work = await openDocument('work-orders', workTitle);
  const database = path.join(cold.directory, 'commercial-documents', 'documents.sqlite3');
  const issuedCount = Number(execFileSync(python, ['-c', 'import sqlite3,sys;db=sqlite3.connect("file:"+sys.argv[1]+"?mode=ro",uri=True);print(db.execute("SELECT count(*) FROM commercial_issued").fetchone()[0]);db.close()', database], {encoding:'utf8', windowsHide:true}));
  assert.equal(issuedCount, 0, 'The portable reopen has no warm issued-document cache');
  await assertTracking(work, expected, percentages); assert.deepEqual(ownedWork(cold).fields.work_tracking, baseline);
  await trackingRows(work, 'completed_percent').nth(2).locator('input').fill('100');
  await work.getByLabel('Completion', {exact:true}).selectOption('On hold'); await saveDocument(work); await saveProject();
  const coldWork = ownedWork(cold); assert.equal(coldWork.id, initialWork.id); assert.equal(coldWork.fields.work_tracking.source_hash, baseline.source_hash);
  assert.equal(coldWork.fields.order.client_po_no,'PO-TRACK');
  assert.equal(coldWork.fields.work_tracking.rows[2].completed_percent, '100');
  assert.equal(coldWork.fields.work_tracking.rows[2].claimed_percent, '37.5');
  assert.equal(coldWork.fields.order.completion, 'On hold');
  const issued = await download(work), text = execFileSync(python, ['-c', 'from pypdf import PdfReader;import sys;print("\\n".join(p.extract_text() for p in PdfReader(sys.argv[1]).pages))', issued.path], {encoding:'utf8', windowsHide:true});
  for (const value of ['Paid fixture row', 'Free fixture row', 'Credit fixture row', 'Paid progress note', 'Free progress note', 'Credit progress note updated', '25', '100', 'On hold', 'Certification issued', 'PO-TRACK']) assert.ok(text.replace(/\s+/g,' ').includes(value), value);
  await saveProject(); evidence.coldPdf = issued.path; evidence.ownership = {project:baseline.project_id, quote:baseline.quote_id, workOrder:coldWork.id};
  checks.push('A second private server restores the portable baseline with no issued cache, saves new percentages in the same owner, and emits a real PDF containing original rows and updated values');

  stage = 'legacy narrative preservation';
  const legacy = stored(cold), legacyWork = legacy.commercial_documents.documents.find(value => value.id === initialWork.id);
  // This pre-tracking project predates the progress invoice created above.
  legacy.commercial_documents.documents = legacy.commercial_documents.documents.filter(doc=>doc.kind !== 'invoice');
  delete legacyWork.fields.work_tracking;
  delete legacyWork.fields.claim_items;
  legacyWork.fields.order.progress = 'Historic progress narrative must stay unchanged'; legacyWork.fields.order.claim = 'Historic claim narrative must stay unchanged';
  legacyWork.fields.order.certification = 'Historical certification narrative'; legacyWork.fields.order.completion = 'Historical completion narrative';
  delete legacyWork.fields.signatures.details_by;
  for (const key of ['details_by', 'details_date', 'progress_by', 'progress_date', 'closed_date']) delete legacyWork.fields.order[key];
  fs.writeFileSync(cold.project, JSON.stringify(legacy)); await loadProject(); work = await openDocument('work-orders', workTitle);
  const notes = work.locator('details.commercial-tracking-legacy'); await expect(notes).toHaveCount(2);
  await expect(work.locator('[data-signing-section="reviewed_by"]')).toBeVisible();
  await notes.first().locator('summary').click();
  await expect(notes.first().locator('p')).toBeVisible();
  await expect(notes.last()).toBeHidden();
  for (const disclosure of await notes.all()) await expect(disclosure.locator('textarea,input,[contenteditable]')).toHaveCount(0);
  await expect(notes.nth(0)).toContainText(legacyWork.fields.order.progress); await expect(notes.nth(1)).toContainText(legacyWork.fields.order.claim);
  await expect(work.getByLabel('Certification details', {exact:true})).toHaveValue('Historical certification narrative');
  await expect(work.getByLabel('Completion', {exact:true})).toHaveValue('Historical completion narrative');
  await expect(work.locator('[data-tracking-field="completed_percent"]')).toContainText('The original issued Quote rows are unavailable.');
  await work.getByLabel('Description of works', {exact:true}).fill('Unrelated safe edit to an old Work Order'); await saveDocument(work); await saveProject();
  const preserved = ownedWork(cold).fields;
  for (const key of ['progress', 'claim', 'certification', 'completion']) assert.equal(preserved.order[key], legacyWork.fields.order[key]);
  assert.equal(Object.hasOwn(preserved, 'work_tracking'), false, 'A legacy cold-cache Work Order never invents issued rows');
  await page.screenshot({path:path.join(output, 'legacy-narrative.png'), fullPage:true});
  checks.push('Old narrative values appear in read-only disclosures, remain unchanged after an unrelated save, and unavailable legacy source rows are not invented');
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({passed:true, checks, evidence, errors, failedRequests}, null, 2));
  console.log('PASS Work Order tracking lifecycle: ' + output);
})().catch(async error => {
  console.error(stage + ': ' + error.stack); process.exitCode = 1;
  if (page) {console.error(await page.locator('.commercial-message').allTextContents().catch(() => [])); await page.screenshot({path:path.join(output, 'failure.png'), fullPage:true}).catch(() => {});}
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({passed:false, stage, error:String(error), checks, evidence, errors, failedRequests}, null, 2));
}).finally(async () => {
  await browser?.close();
  for (const entry of servers) {fs.writeFileSync(path.join(entry.folder, 'server.log'), entry.logs); entry.process.kill();}
});
