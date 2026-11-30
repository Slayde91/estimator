'use strict';
const { expectPdfNotice } = require('./pdf_notice.cjs');

// Exercise the board against a real disposable Project, including its issued Quote rows.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline');
const { chromium, expect: playwrightExpect } = require('@playwright/test');
const { createNewProject, openProjectSection } = require('./project_actions.cjs');

const expect = playwrightExpect.configure({ timeout: 20000 });
const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', 'commercial-board-fields-' + Date.now());
fs.mkdirSync(output, { recursive: true });
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output], {
  cwd: root, windowsHide: true
});
let logs = '', browser, page, info;
server.stderr.on('data', chunk => { logs += chunk; });

const button = (pane, name) => pane.getByRole('button', { name, exact: true });
const editorAction = (pane, name) => button(pane.locator('.commercial-editor-actions').first(), name);
const field = (pane, label) => pane.getByLabel(label, { exact: true });
const column = (pane, status) => pane.getByRole('region', { name: status, exact: true });
const dialog = () => page.getByRole('dialog', { name: 'Sign and move', exact: true });
const order = kind => JSON.parse(fs.readFileSync(info.project, 'utf8')).commercial_documents?.documents.find(row => row.kind === kind);
async function checkTable(pane, boardName, subject) {
  const cardName = pane.locator('.project-kanban-card .project-card-heading > .project-title-button').first();
  await expect(cardName).toHaveCSS('font-weight', '700');
  const view = pane.locator('.record-view-picker');
  const toggle = view.locator('summary');
  await toggle.click(); await toggle.press('Escape');
  await expect(button(view,'Table')).toBeHidden(); await expect(toggle).toBeFocused();
  await toggle.click(); await pane.getByRole('searchbox').click();
  await expect(button(view,'Table')).toBeHidden();
  await view.locator('summary').click(); await button(view,'Table').click();
  await expect(view.locator('summary')).toBeFocused();
  const row = pane.locator('tbody tr.commercial-card').first();
  await expect(row).toBeVisible();
  const heading = row.locator('.project-card-heading');
  await expect(heading.locator('.project-title-button')).toHaveCSS('font-weight',
    await heading.evaluate(node => getComputedStyle(node).fontWeight));
  if (subject) {
    await expect(row).toContainText(subject);
    await pane.getByRole('searchbox').fill(subject);
    await expect(row).toBeVisible();
    await pane.getByRole('searchbox').fill('');
  }
  await expect(pane.locator('.commercial-message')).not.toContainText(/Refreshing records|Loading records/);
  await row.locator('.project-title-button').click();
  if (subject) await expect(field(pane, 'Subject')).toHaveValue(subject);
  await editorAction(pane, 'Back to ' + boardName).waitFor();
  await ready();
  await editorAction(pane, 'Back to ' + boardName).click();
  await expect(row).toBeVisible();
  await view.locator('summary').click(); await button(view,'Kanban').click();
}
async function ready() {
  await page.waitForFunction(() => window.CeasefireDesktop?.status()?.ready &&
    !window.CeasefireProject.hasPendingOperation() && !document.querySelector('[aria-busy="true"]'));
}
async function saveDraft(pane, boardName) {
  await ready();
  await editorAction(pane, 'Save').click();
  await expect(pane.locator('.commercial-message')).toContainText('Document saved.');
  const timeline=pane.locator('.record-activity-history');
  await timeline.locator('summary').click();
  const values=timeline.locator('fieldset:last-child');
  await field(values,'Activity details').fill(boardName+' site visit');
  await field(values,'Activity type').selectOption('Meeting');
  await field(values,'Interaction time').fill('2026-01-02T10:00');
  await button(values,'Log activity').click();
  const visit=timeline.locator('li').filter({hasText:boardName+' site visit'});
  await expect(visit).toContainText('Meeting');
  await expect(visit).toContainText('Interaction time');
  await expect(visit).toContainText('Owner');
  await editorAction(pane, 'Back to ' + boardName).click();
}
async function move(pane, from, to) {
  await expect(pane.locator('.commercial-message')).not.toContainText(/Refreshing records|Loading records/);
  await page.waitForFunction(() => !window.CeasefireCommercial.hasPendingOperation());
  const card = column(pane, from).locator('.commercial-card');
  // Use the card menu for destinations beyond the initial horizontal viewport.
  if (['Cancelled', 'On Hold', 'Certify', 'In Progress', 'Reviewed'].includes(to)) {
    await card.locator('summary').click();
    await field(card, 'Move to').selectOption({label: to});
  } else {
    await card.dragTo(column(pane, to));
  }
  await expect(dialog()).toBeVisible();
}
async function submit(pane, kind, status, columnName = status) {
  await pane.evaluate(root => {
    window.fixtureEditorMounts = 0;
    const observer = new MutationObserver(changes => {
      for (const change of changes) for (const child of change.addedNodes) {
        if (child.matches?.('.commercial-editor') || child.querySelector?.('.commercial-editor')) window.fixtureEditorMounts++;
      }
    });
    observer.observe(root, {childList:true, subtree:true});
    window.stopBoardObserver = () => observer.disconnect();
  });
  await button(dialog(), 'Sign and move').click();
  await expect(column(pane, columnName).locator('.commercial-card')).toHaveCount(1);
  await expect.poll(() => order(kind)?.status).toBe(status);
  assert.equal(await page.evaluate(() => { window.stopBoardObserver(); return window.fixtureEditorMounts; }), 0);
  return order(kind);
}
async function assertBlocked(kind, original, signCount) {
  const confirm = button(dialog(), 'Sign and move');
  if (await confirm.isEnabled()) await confirm.click();
  await expect(dialog()).toBeVisible();
  assert.deepEqual(order(kind), original);
  assert.equal(await page.evaluate(() => window.fixtureSignatureRequests), signCount);
}
async function test() {
  const lines = createInterface({ input: server.stdout });
  const [line] = await once(lines, 'line', { signal: AbortSignal.timeout(90000) });
  info = JSON.parse(line);
  assert.notEqual(info.port, 8765);
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1580, height: 1000 } });
  page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + info.port);
  await ready();
  await createNewProject(page);
  const defaultsUrl = new URL('/api/certifications/defaults', page.url()).href;
  const defaults = await (await page.request.get(defaultsUrl)).json();
  const result = await page.request.post(defaultsUrl, { data: {
    expected_version: defaults.version, fields: { ...defaults.fields, name: 'Board fixture signer' }
  }});
  assert.equal(result.status(), 200, await result.text());
  await page.evaluate(() => {
    localStorage.setItem('ceasefire.takeoff-signature.v1.' + window.ClassifireAccess.user.id, JSON.stringify({
      version: 1, ratio: 3, strokes: [[[0, 0], [.5, 1], [1, 0]]]
    }));
    const personal = window.ClassifirePersonalSignature;
    window.fixtureSignatureRequests = 0;
    window.ClassifirePersonalSignature = { ...personal, choose: (...args) => {
      window.fixtureSignatureRequests++;
      return personal.choose(...args);
    }};
  });
  const signatureCount = () => page.evaluate(() => window.fixtureSignatureRequests);
  await openProjectSection(page, 'quote');
  const quote = page.locator('#commercial-quote-root');
  await button(quote, 'New Quote').click();
  await button(quote, 'Add custom row').click();
  const quoteRow = quote.locator('.commercial-lines tbody tr').last();
  await quoteRow.getByRole('combobox').fill('Board inspection');
  await quoteRow.locator('input').last().fill('200');
  const issuing = page.waitForResponse(response => new URL(response.url()).pathname === '/api/commercial/issue');
  await editorAction(quote, 'Download PDF').click();
  const issued = await issuing;
  assert.equal(issued.status(), 200, await issued.text());
  await expectPdfNotice(quote.locator('.commercial-message'), await issued.json());
  await page.evaluate(() => window.CeasefireDownloads.finishCurrentProjectSave());
  await editorAction(quote, 'Back to Quotes').click();
  await checkTable(quote, 'Quotes');

  await openProjectSection(page, 'work-orders');
  const work = page.locator('#commercial-work-order-root');
  const columns = work.locator('.commercial-columns-menu');
  await columns.locator('summary').click();
  for (const label of ['Safety','In Progress']) {
    const toggle = columns.getByRole('checkbox', {name: label,exact:true});
    await expect(toggle).toBeChecked();
    await toggle.uncheck();
    await expect(column(work, label)).toHaveCount(0);
    await toggle.check();
    await expect(column(work, label).getByRole('heading', {name:label,exact:true})).toBeVisible();
  }
  await columns.locator('summary').click();
  await button(work, 'New Work Order').click();
  const availableQuotes = field(work, 'Linked Quote');
  const issuedChoices = availableQuotes.locator('option:not([value=""])');
  await expect(issuedChoices).toHaveCount(1);
  await availableQuotes.selectOption(await issuedChoices.getAttribute('value'));
  const subject = 'Level 2 fire doors';
  await field(work, 'Subject').fill(subject);
  const [subjectBox, descriptionBox] = await Promise.all([field(work, 'Subject').boundingBox(), field(work, 'Description of works').boundingBox()]);
  assert.ok(subjectBox.y + subjectBox.height <= descriptionBox.y);
  await saveDraft(work, 'Work Orders');
  await expect(work.locator('.commercial-card')).toContainText(subject);
  await checkTable(work, 'Work Orders', subject);
  const draft = order('work_order');
  const initialCount = await signatureCount();
  // Complete a background register refresh in the middle of a real drag.
  await expect(work.locator('.commercial-message')).not.toContainText(/Refreshing records|Loading records/);
  let releaseRegister;
  const gate = new Promise(resolve => { releaseRegister = resolve; });
  await page.route('**/api/commercial/register?*', async route => {
    await gate;
    const response = await route.fetch(), register = await response.json();
    register.error_count = 1;
    register.unavailable_sources = [{title:'Unavailable drawing project'}];
    await route.fulfill({response, json:register});
  }, {times:1});
  await page.evaluate(() => { window.fixtureBoardRefresh = window.CeasefireCommercial.activate('work_order'); });
  await expect(work.locator('.commercial-message')).toContainText('Refreshing');
  const sourceCard = column(work, 'Draft').locator('.commercial-card');
  const cardHandle = await sourceCard.elementHandle();
  const handle = sourceCard.locator('.commercial-card-info dt').first();
  const target = column(work, 'Review').locator('.project-column-heading');
  await handle.scrollIntoViewIfNeeded();
  const start = await handle.boundingBox(), end = await target.boundingBox();
  await page.mouse.move(start.x + 4, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + 18, start.y + start.height / 2, {steps:4});
  releaseRegister();
  assert.ok(await page.evaluate(() => window.fixtureBoardRefresh));
  assert.ok(await cardHandle.evaluate(card => card.isConnected), 'A register refresh preserves the active drag source');
  assert.deepEqual(await target.boundingBox(), end, 'Register notices must not shift the drop target during a drag');
  await expect(work.locator('.commercial-source-notice')).toHaveCount(0);
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, {steps:8});
  await page.mouse.up();
  await expect(dialog()).toBeVisible();
  await expect.poll(() => cardHandle.evaluate(card => card.isConnected)).toBe(false);
  await expect(work.locator('.commercial-source-notice')).toContainText('Unavailable drawing project');
  await cardHandle.dispose();
  await field(dialog(), 'Category / urgency').selectOption('High Priority');
  await field(dialog(), 'Description of works').fill('Cancelled description');
  await assertBlocked('work_order', draft, initialCount);
  await button(dialog(), 'Cancel').click();
  await expect(dialog()).toHaveCount(0);
  assert.deepEqual(order('work_order'), draft);
  await move(work, 'Draft', 'Review');
  await field(dialog(), 'Proposed start date').fill('2026-12-01');
  await field(dialog(), 'Category / urgency').selectOption('Medium Priority');
  await field(dialog(), 'Description of works').fill('Inspect scheduled work');
  const reviewed = await submit(work, 'work_order', 'Review');
  assert.equal(reviewed.fields.order.description, 'Inspect scheduled work');
  assert.equal(reviewed.fields.order.urgency, 'Medium Priority');
  assert.equal(reviewed.fields.order.start_date, '2026-12-01');
  assert.ok(reviewed.fields.signatures.details_by);

  // The user's decision can choose another valid destination from the same step.
  await move(work, 'Review', 'Cancelled');
  const approval = field(dialog(), 'Approval');
  assert.deepEqual(await approval.locator('option').evaluateAll(options => options.map(option => option.value)),
    ['', 'Approved', 'Denied']);
  await expect(approval).toHaveValue('');
  await assertBlocked('work_order', reviewed, await signatureCount());
  await approval.selectOption('Denied');
  await expect(field(dialog(), 'Justification')).toHaveCount(0);
  await approval.selectOption('Approved');
  await expect(field(dialog(), 'Justification')).toHaveCount(0);
  await expect(dialog().getByText('Safety', { exact: true })).toBeVisible();
  assert.equal((await submit(work, 'work_order', 'OHS Docs', 'Safety')).fields.order.approval, 'Approved');
  const workView = work.locator('.record-view-picker');
  await workView.locator('summary').click();
  await button(workView,'Table').click();
  await expect(work.locator('tbody tr.commercial-card').getByRole('cell', {name:'Safety',exact:true})).toBeVisible();
  await workView.locator('summary').click();
  await button(workView,'Kanban').click();
  await expect(column(work, 'Client Approval')).toHaveCount(0);
  await move(work, 'Safety', 'In Progress');
  const inProgress = await submit(work, 'work_order', 'In progress', 'In Progress');
  await move(work, 'In Progress', 'Claim');
  await expect(dialog()).toContainText('Board inspection');
  const progressTable = dialog().locator('.commercial-work-tracking');
  assert.ok(await progressTable.evaluate(el => el.scrollWidth <= el.clientWidth + 1),
    'Desktop progress rows should show descriptions and percentages together');
  const progress = field(dialog(), '% completed 1');
  await assertBlocked('work_order', inProgress, await signatureCount());
  await progress.fill('101');
  await assertBlocked('work_order', inProgress, await signatureCount());
  await progress.fill('50');
  await dialog().screenshot({ path: path.join(output, 'work-progress.png') });
  const claim = await submit(work, 'work_order', 'Claim');
  const lineId = claim.fields.work_tracking.rows[0].line_id;
  assert.equal(claim.fields.work_tracking.rows[0].completed_percent, '50');
  await move(work, 'Claim', 'Certify');
  await expect(field(dialog(), '% claimed 1')).toHaveCount(0);
  await expect(dialog().getByRole('alert')).toContainText('Record a progress claim on a linked invoice');
  await assertBlocked('work_order', claim, await signatureCount());
  await button(dialog(), 'Cancel').click();
  await column(work, 'Claim').locator('.project-title-button').click();
  await button(work, 'Create Invoice').first().click();
  const invoice = page.locator('#commercial-invoice-root');
  await field(invoice, 'Claim this invoice % 1').fill('25');
  await editorAction(invoice, 'Save').click();
  await expect(invoice.locator('.commercial-message')).toContainText('Document saved.');
  await editorAction(invoice, 'Back to Invoices').click();
  await openProjectSection(page, 'work-orders');
  await move(work, 'Claim', 'Certify');
  await expect(field(dialog(), '% claimed 1')).toHaveCount(0);
  const certify = await submit(work, 'work_order', 'Certify');
  assert.equal(certify.fields.work_tracking.rows[0].line_id, lineId);
  assert.equal(certify.fields.work_tracking.rows[0].claimed_percent, '25');

  await move(work, 'Certify', 'On Hold');
  const completion = field(dialog(), 'Completion');
  for (const choice of ['Completed', 'Ongoing', 'On hold', 'Not completed']) {
    await expect(completion.locator('option', { hasText: new RegExp('^' + choice + '$') })).toHaveCount(1);
  }
  await expect(completion).toHaveValue('');
  await assertBlocked('work_order', certify, await signatureCount());
  await completion.selectOption('Completed');
  await field(dialog(), 'Certification details').selectOption('');
  await assertBlocked('work_order', certify, await signatureCount());
  await field(dialog(), 'Certification details').selectOption('Certification issued');
  const closed = await submit(work, 'work_order', 'Completed');
  assert.deepEqual(closed.fields.work_tracking, certify.fields.work_tracking);
  assert.equal(closed.fields.order.certification, 'Certification issued');
  assert.ok(closed.fields.signatures.closed_by);

  await openProjectSection(page, 'purchase-orders');
  const purchase = page.locator('#commercial-purchase-order-root');
  await button(purchase, 'New Purchase Order').click();
  await saveDraft(purchase, 'Purchase Orders');
  await checkTable(purchase, 'Purchase Orders');
  await move(purchase, 'Draft', 'Requested');
  const requested = await submit(purchase, 'purchase_order', 'Requested');
  await move(purchase, 'Requested', 'Reviewed');
  assert.deepEqual(await approval.locator('option').evaluateAll(options => options.map(option => option.value)),
    ['', 'Approved', 'Rejected']);
  await expect(approval).toHaveValue('');
  await assertBlocked('purchase_order', requested, await signatureCount());
  await approval.selectOption('Rejected');
  await expect(dialog().getByText('Cancelled', { exact: true })).toBeVisible();
  await field(dialog(), 'Rejection reason').fill('Different materials required');
  await dialog().screenshot({ path: path.join(output, 'purchase-review.png') });
  const cancelled = await submit(purchase, 'purchase_order', 'Cancelled');
  assert.equal(cancelled.fields.order.rejection_reason, 'Different materials required');
  assert.equal(cancelled.fields.order.approval, 'Rejected');
  assert.ok(cancelled.fields.signatures.reviewed_by);
  await column(purchase, 'Cancelled').locator('.project-title-button').click();
  await expect(field(purchase, 'Approval')).toBeVisible();
  await expect(button(purchase, 'Sign Sent by')).toBeHidden();
  await button(purchase, 'Clear Approved by').click();
  await button(page.getByRole('dialog', {name:'Clear section and later sections?'}), 'Clear section').click();
  await expect.poll(() => order('purchase_order')?.status).toBe('Requested');
  await editorAction(purchase, 'Back to Purchase Orders').click();
  await move(purchase, 'Requested', 'Reviewed');
  await approval.selectOption('Approved');
  await submit(purchase, 'purchase_order', 'Reviewed');
  await move(purchase, 'Reviewed', 'Sent');
  await submit(purchase, 'purchase_order', 'Sent');
  await move(purchase, 'Sent', 'Completed');
  const verificationLabel = 'Verification method, specification, result and actions';
  await field(dialog(), verificationLabel).fill('Discarded verification');
  await button(dialog(), 'Cancel').click();
  assert.equal(order('purchase_order').fields.order.verification, '');
  await move(purchase, 'Sent', 'Completed');
  await field(dialog(), verificationLabel).fill('Checked delivery against specification');
  const verified = await submit(purchase, 'purchase_order', 'Completed');
  assert.equal(verified.fields.order.verification, 'Checked delivery against specification');
  const projectPath = await page.evaluate(() => window.CeasefireProject.context().project_path);
  const snapshot = () => page.evaluate(() => JSON.parse(window.CeasefireSWMS.projectFingerprint()));
  async function startWorkOrderSWMS() {
    await openProjectSection(page, 'work-orders');
    const board = page.locator('#commercial-work-order-root');
    await board.locator(`[data-document-id="${closed.id}"] .project-title-button`).click();
    const safety = board.locator('[data-signing-section="prepared_by"]');
    const create = button(safety, 'Create SWMS');
    assert.ok((await create.boundingBox()).y < (await safety.locator('[data-signature-field="prepared_by"]').boundingBox()).y);
    await create.click();
    await page.waitForFunction(() => document.querySelector('#view-swms').checkVisibility() &&
      JSON.parse(window.CeasefireSWMS.projectFingerprint()).dirty);
    assert.equal(await page.evaluate(() => window.CeasefireProject.context().project_path), projectPath);
    const statement = (await snapshot()).editor;
    assert.equal(statement.version, 0);
    return statement.id;
  }
  const first = await startWorkOrderSWMS();
  await page.locator('#view-swms').getByRole('button', {name:'Save', exact:true}).first().click();
  await expect(page.locator('.swms-message')).toContainText('Saved.');
  await button(page.locator('#header-project-actions'), 'Save').click();
  await expect.poll(() => JSON.parse(fs.readFileSync(info.project, 'utf8')).swms?.documents?.[0]?.id).toBe(first);
  page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + info.port);
  await ready();
  assert.equal(await page.evaluate(() => window.CeasefireProject.hasCreatedProject()), false);
  assert.notEqual(await startWorkOrderSWMS(), first);
  assert.ok((await snapshot()).snapshot.documents.some(record => record.id === first));
  assert.deepEqual(errors, []);
  console.log('PASS board signing fields, outcomes, issued rows and cancellation: ' + output);
}

test().catch(async error => {
  console.error(error);
  fs.writeFileSync(path.join(output, 'server.log'), logs);
  if (page) {
    console.error(await page.locator('dialog[open], .commercial-message:visible').allTextContents());
    await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {});
  }
  process.exitCode = 1;
}).finally(async () => { await browser?.close(); server.kill(); });
