// Exercise two real progress claims and their issue, approval and payment on a disposable project.
const {chromium, expect: baseExpect} = require('@playwright/test');
const { expectPdfNotice } = require('./pdf_notice.cjs');
const {spawn, execFileSync} = require('node:child_process');
const {createInterface} = require('node:readline');
const {once} = require('node:events');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {createNewProject, openProjectSection} = require('./project_actions.cjs');
const expect = baseExpect.configure({timeout:15000});

const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', 'invoices-' + Date.now());
fs.mkdirSync(output, {recursive: true});
const python = process.env.CEASEFIRE_PYTHON || 'python';
const fixture = spawn(python, ['-B', 'tests/browser/fixtures.py', '--directory', output, '--sample-reference-library'],
  {cwd: root, windowsHide: true});
let browser, page, phase = 'fixture', logs = '';
const errors = [];
fixture.stderr.on('data', part => { logs += part; });
const btn = (host, name) => host.getByRole('button', {name, exact:true}).first();

async function save(pane) {
  const response = page.waitForResponse(r => /\/api\/commercial\/(?:saved-)?save$/.test(new URL(r.url()).pathname));
  await btn(pane.locator('.commercial-editor-actions'), 'Save').click();
  const reply = await response;
  assert.equal(reply.status(), 200, await reply.text());
  await expect(pane.locator('.commercial-message')).toContainText('Document saved.');
}

async function issue(pane, {fromBottom = false} = {}) {
  const response = page.waitForResponse(r => /\/api\/commercial\/(?:saved-)?issue$/.test(new URL(r.url()).pathname));
  const buttons = pane.getByRole('button', {name:'Download PDF', exact:true});
  await (fromBottom ? buttons.last() : buttons.first()).click();
  const reply = await response;
  assert.equal(reply.status(), 200, await reply.text());
  const file = await reply.json();
  assert.equal(file.saved, true);
  const notice = pane.locator('.commercial-message');
  await expectPdfNotice(notice, file);
  await expect(pane.locator('.commercial-revisions')).toHaveJSProperty('open', false);
  await expect(pane.locator('.commercial-revisions summary')).toHaveText('Revisions (1)');
  if (fromBottom) {
    await expect.poll(() => notice.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return bounds.top >= document.querySelector('.app-header').getBoundingClientRect().bottom
        && bounds.bottom <= window.innerHeight;
    })).toBe(true);
  }
  return file.path;
}

async function run() {
  const [line] = await once(createInterface({input:fixture.stdout}), 'line', {signal:AbortSignal.timeout(60000)});
  const info = JSON.parse(line);
  assert.notEqual(info.port, 8765);
  const base = 'http://127.0.0.1:' + info.port;
  browser = await chromium.launch({headless:true});
  page = await browser.newPage({viewport:{width:1550,height:960}});
  page.setDefaultTimeout(60000);
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
  phase = 'save bank settings';
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const bank = page.locator('#invoice-bank-form');
  const saveBank = bank.getByRole('button',{name:'Save',exact:true});
  await expect(saveBank).toBeEnabled();
  await expect(saveBank).toHaveClass(/\bprimary\b/);
  await bank.getByLabel('BSB Number').fill('001-234');
  await bank.getByLabel('Account Number').fill('0005678');
  const bankResponse = page.waitForResponse(r => r.url().endsWith('/api/invoice-bank-settings') && r.request().method()==='POST');
  await saveBank.click();
  assert.equal((await bankResponse).status(),200);
  await expect(saveBank).toBeEnabled();
  await expect(bank.locator('.actions [role=status]')).toBeHidden();
  await page.reload();
  await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
  if (!await bank.isVisible()) await page.getByRole('button',{name:'Settings',exact:true}).click();
  await expect(bank.getByLabel('Account Number')).toHaveValue('0005678');
  await expect(bank.getByLabel('BSB Number')).toHaveValue('001-234');
  phase = 'prepare project and signer';
  const profileUrl = base + '/api/certifications/defaults';
  const defaults = await (await page.request.get(profileUrl)).json();
  const signed = await page.request.post(profileUrl, {data:{expected_version:defaults.version,
    fields:{...defaults.fields,name:'Invoice Test Signer'}}});
  assert.equal(signed.status(),200,await signed.text());
  await page.evaluate(() => {
    localStorage.setItem('ceasefire.takeoff-signature.v1.' + window.ClassifireAccess.user.id,
      JSON.stringify({version:1,ratio:3,strokes:[[[0,0],[.5,1],[1,0]]]}));
  });
  await createNewProject(page);
  await openProjectSection(page,'quote');
  const quote = page.locator('#commercial-quote-root');
  await btn(quote,'New Quote').click();
  phase = 'issue priced Quote';
  await btn(quote,'Add custom row').click();
  const priced = quote.locator('.commercial-lines tbody tr').last();
  await expect(priced.locator('td').last()).toHaveCSS('border-bottom-width','1px');
  await priced.getByRole('combobox').fill('Measured steel protection');
  await priced.getByLabel(/^Quantity \d+$/).fill('2');
  await priced.getByLabel(/^Unit price \d+$/).fill('500');
  await expect(priced.locator('.commercial-line-total')).toHaveText('$1,000.00');
  await issue(quote);
  await page.evaluate(() => window.CeasefireDownloads.finishCurrentProjectSave());
  const records = () => JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents?.documents || [];
  const sourceLine = records().find(d => d.kind === 'quote').fields.lines.find(line => line.description === 'Measured steel protection');
  assert.equal(Number(sourceLine.quantity), 2);
  assert.equal(Number(sourceLine.unit_price), 500);
  await btn(quote,'Back to Quotes').click();
  await openProjectSection(page,'work-orders');
  const work = page.locator('#commercial-work-order-root');
  await btn(work,'New Work Order').click();
  phase = 'prepare tracked Work Order';
  const choices = work.getByLabel('Linked Quote',{exact:true});
  const source = choices.locator('option:not([value=""])');
  await expect(source).toHaveCount(1);
  await choices.selectOption(await source.getAttribute('value'));
  const workDoc = () => records().find(d => d.kind==='work_order');
  async function signWork(label, status) {
    const saved = page.waitForResponse(r => ['/api/commercial/saved-save','/api/project/save'].includes(new URL(r.url()).pathname));
    await btn(work, 'Sign ' + label).click();
    assert.equal((await saved).status(), 200);
    await expect(work.locator('.commercial-message')).toContainText('Document saved.');
    assert.equal(workDoc().status, status);
  }
  await work.getByLabel('Proposed start date', {exact:true}).fill('2026-11-26');
  await work.getByLabel('Category / urgency', {exact:true}).selectOption('Medium Priority');
  await work.getByLabel('Description of works', {exact:true}).fill('Sample work order');
  await expect(work.locator('.commercial-work-cost-files > label').first()).toHaveText('Client PO No.');
  await signWork('Requested by','Review');
  await work.getByLabel('Approval', {exact:true}).selectOption('Approved');
  await signWork('Reviewed by','OHS Docs');
  await expect(work.getByRole('heading',{name:'Safety / Insurance Documents',exact:true})).toBeVisible();
  await signWork('Prepared by','In progress');
  const progress = work.locator('[data-tracking-field="completed_percent"] tbody tr').filter({hasText:'Measured steel protection'});
  await expect(progress).toHaveCount(1);
  await progress.locator('input').fill('20');
  await signWork('Progress signed by','Claim');
  await work.getByLabel('Client PO No.',{exact:true}).fill('PO-EXAMPLE');
  await save(work);
  const invoices = page.locator('#commercial-invoice-root');
  const cards = invoices.locator('.commercial-card');
  const billingChanges = {'Billing address':'PO Box 22, Exampletown','ABN':'SYNTHETIC ABN',
    'Accounts name':'Accounts Contact','Accounts email':'accounts@example.test',
    'Accounts phone':'0400 000 022','Client PO No.':'PO-EXAMPLE-UPDATED'};
  const workId = workDoc().id;
  const priceFormat = new Intl.NumberFormat('en-AU', {minimumFractionDigits:2, maximumFractionDigits:2});
  async function checkColumns() {
    const original = page.viewportSize();
    const lines = invoices.locator('.commercial-invoice-lines');
    for (const width of [1399, 1868]) {
      await page.setViewportSize({width,height:original.height});
      const layout = await lines.evaluate(el => {
        const headings = Array.from(el.querySelectorAll('th'));
        const sizes = Object.fromEntries(headings.map(th => [th.className, th.offsetWidth]));
        return {sizes, wraps:headings.every(th => getComputedStyle(th).whiteSpace === 'normal'),
                overflow:el.scrollWidth-el.clientWidth};
      });
      assert.ok(layout.wraps && layout.overflow <= 1, JSON.stringify({width,...layout}));
      assert.ok(layout.sizes['invoice-col-description'] > layout.sizes['invoice-col-quantity'], JSON.stringify(layout.sizes));
    }
    await page.setViewportSize(original);
  }
  async function addLibraryItem() {
    await btn(invoices,'Add line item').click();
    const row = invoices.locator('.commercial-invoice-lines tbody tr').last();
    await row.getByRole('combobox').fill('Promat');
    const options = page.getByRole('listbox',{name:'Pricing Library matches'});
    const option = options.getByRole('option').first();
    await expect(option).toBeVisible();
    const id = await option.getAttribute('data-pricing-id');
    const response = await page.request.get(base + '/api/commercial/pricing?kind=invoice&search=Promat');
    const product = (await response.json()).items.find(item => item.id === id);
    await option.click();
    await expect(row.getByRole('combobox')).toHaveValue(product.description);
    await expect(row.getByLabel(/^Unit price /)).toHaveValue(priceFormat.format(product.unit_price));
    return {row, product};
  }
  async function createClaim(previous, completed) {
    phase = 'create claim after ' + previous + '%';
    await btn(work,'Create Invoice').click();
    await expect(invoices.locator('.commercial-invoice-lines tbody tr')).toHaveCount(1);
    const row = invoices.locator('.commercial-invoice-lines tbody tr');
    await expect(row.getByLabel('Product / Service 1')).toHaveValue('Measured steel protection');
    await expect(row.locator('td').nth(3)).toHaveText(String(completed));
    await expect(row.locator('td').nth(4)).toHaveText(String(previous));
    await expect(row.getByLabel('Claim this invoice % 1')).toHaveValue('20');
    const previousHeading = invoices.getByRole('columnheader', {name:'Previously invoiced %'});
    await expect(previousHeading).toHaveCSS('white-space', 'normal');
    assert.ok(await previousHeading.evaluate(th => {
      const range = document.createRange();
      range.selectNodeContents(th);
      return range.getClientRects().length > 1;
    }));
    await expect(row.locator('.commercial-invoice-amount')).toHaveText('$200.00');
    const totals = invoices.locator('.commercial-invoice-fields + .commercial-invoice-totals');
    await expect(totals.locator('p').last()).toContainText('$220.00');
    await expect(invoices.getByLabel('Client PO No.',{exact:true})).toHaveValue('PO-EXAMPLE');
    const fields = invoices.locator('.commercial-invoice-fields');
    const dueDate = fields.getByLabel('Due date',{exact:true});
    await expect(dueDate).toHaveAttribute('required','');
    if (!previous) {
      await dueDate.fill('');
      await btn(invoices.locator('.commercial-editor-actions'), 'Save').click();
      await expect(dueDate).toBeFocused();
      await expect(dueDate).toHaveAttribute('aria-invalid','true');
      assert.equal(records().filter(doc => doc.kind === 'invoice').length,0);
    }
    await dueDate.fill('2027-01-15');
    if (!previous) {
      const {row:extra} = await addLibraryItem();
      await expect(extra.getByLabel(/Claim this invoice/)).toHaveCount(0);
      await expect(extra.locator('td[colspan="3"]')).toBeEmpty();
      await checkColumns();
      await btn(extra,'Remove line item').click();
      await expect(row).toHaveCount(1);
    }
    if (previous) {
      for (const [label,value] of Object.entries(billingChanges))
        await fields.getByLabel(label,{exact:true}).fill(value);
      await row.getByLabel('Product / Service 1').fill('Revised service for Claim');
      await row.getByLabel('Quantity 1',{exact:true}).fill('4');
      await row.getByLabel('Unit price 1',{exact:true}).fill('250');
      await expect(totals.locator('p').last()).toContainText('$220.00');
    }
    await save(invoices);
    await expect.poll(() => records().filter(d=>d.kind==='invoice').length).toBe(previous ? 2 : 1);
    const doc = records().filter(d=>d.kind==='invoice').find(d=>d.fields.invoice.rows[0].previous_percent===String(previous));
    assert.ok(doc.reference);
    assert.equal(Number(workDoc().fields.work_tracking.rows.find(r=>r.description==='Measured steel protection').claimed_percent),completed);
    return doc;
  }
  const first = await createClaim(0,20);
  await btn(invoices,'Back to Invoices').click();
  await openProjectSection(page,'work-orders');
  await work.locator('[data-document-id="'+workId+'"] .project-title-button').click();
  await progress.locator('input').fill('40');
  await save(work);
  const second = await createClaim(20,40);
  assert.notEqual(first.reference,second.reference);
  await btn(invoices,'Back to Invoices').click();
  phase = 'check scoped column totals';
  const column = status => invoices.locator('.commercial-column[data-status="'+status+'"]');
  const card = doc => cards.and(invoices.locator('[data-document-id="'+doc.id+'"]'));
  const total = column('Draft').locator('.commercial-invoice-column-total');
  await expect(column('Draft').locator('.commercial-card')).toHaveCount(2);
  const observedTotals = [await total.innerText()];
  await card(first).getByRole('checkbox').check();
  observedTotals.push(await total.innerText());
  await card(second).getByRole('checkbox').check();
  observedTotals.push(await total.innerText());
  await card(first).getByRole('checkbox').uncheck();
  await card(second).getByRole('checkbox').uncheck();
  observedTotals.push(await total.innerText());
  phase = 'approve the first invoice';
  await card(first).locator('.project-title-button').click();
  const readFirst = () => records().find(d=>d.id===first.id);
  const signInvoice = async (label,status) => {
    await btn(invoices,'Sign '+label).click();
    await expect.poll(()=>readFirst().status).toBe(status);
  };
  const signSteps = [['Request Approval','Awaiting Approval'],['Approval','Approved']];
  const clearApproval = btn(invoices,'Clear Approval'), clearRequest = btn(invoices,'Clear Request Approval');
  const confirmation = page.getByRole('dialog',{name:'Clear signature',exact:true});
  await expect(clearRequest).toBeVisible(); await expect(clearRequest).toBeDisabled();
  await expect(clearApproval).toBeVisible(); await expect(clearApproval).toBeDisabled();
  for (const [label,status] of signSteps) await signInvoice(label,status);
  await signInvoice('Sent','Sent');
  const clearSent=btn(invoices,'Clear Sent');
  await expect(clearApproval).toBeDisabled();
  await clearSent.click(); await btn(confirmation,'Clear').click();
  await expect.poll(()=>readFirst().status).toBe('Approved');
  assert.equal(readFirst().fields.order.sent_date,'');
  assert.ok(!readFirst().fields.signatures.sent_by);
  phase = 'withdraw the two approvals in reverse order';
  await expect(clearRequest).toBeDisabled();
  const approved=readFirst();
  await clearApproval.click(); await btn(confirmation,'Cancel').click();
  assert.deepEqual(readFirst(),approved);
  await clearApproval.click(); await btn(confirmation,'Clear').click();
  await expect.poll(()=>readFirst().status).toBe('Awaiting Approval');
  const pending=readFirst().fields;
  assert.equal(pending.order.approved_by,''); assert.equal(pending.order.approval_date,'');
  assert.ok(!pending.signatures.approved_by);
  assert.equal(pending.order.requested_by,approved.fields.order.requested_by);
  assert.equal(pending.order.requested_date,approved.fields.order.requested_date);
  assert.deepEqual(pending.signatures.requested_by,approved.fields.signatures.requested_by);
  await clearRequest.click(); await btn(confirmation,'Clear').click();
  await expect.poll(()=>readFirst().status).toBe('Draft');
  await btn(invoices,'Back to Invoices').click();
  await card(first).locator('.project-title-button').click();
  for (const field of ['approved_by','approval_date','requested_by','requested_date']) {
    await expect(invoices.locator('[data-order-field="'+field+'"]')).toHaveValue('');
  }
  await expect(invoices.locator('.commercial-invoice-signatures .commercial-signature-preview svg')).toHaveCount(0);
  assert.deepEqual(readFirst().fields.invoice,approved.fields.invoice);
  for (const [label,status] of signSteps) await signInvoice(label,status);
  phase = 'download issued invoice';
  await signInvoice('Sent','Sent');
  const exported = await issue(invoices, {fromBottom: true});
  const text = execFileSync(python,['-c','from pypdf import PdfReader;import sys;print(" ".join(p.extract_text() for p in PdfReader(sys.argv[1]).pages))',exported],
    {encoding:'utf8',windowsHide:true});
  for (const value of [first.reference,'PO-EXAMPLE','20% claimed','200.00','220.00','PAYMENT OPTIONS']) assert.ok(text.includes(value),value);
  phase = 'record a partial payment and move the invoice to retention';
  await page.setViewportSize({width:1100,height:893});
  const payment = invoices.locator('.commercial-invoice-payments');
  const amountDue = invoices.locator('.commercial-invoice-balance');
  const record = btn(payment,'Record Payment');
  await expect(invoices.locator('.commercial-invoice-signatures + .commercial-invoice-payments')).toHaveCount(1);
  await expect(payment.getByLabel('Amount paid')).toHaveValue('220.00');
  await payment.getByLabel('Amount paid').fill('220.01');
  await record.click();
  await expect(payment.getByLabel('Amount paid')).toBeFocused();
  assert.equal(readFirst().fields.invoice.payments?.length || 0, 0);
  await payment.getByLabel('Amount paid').fill('0,095.245');
  await payment.getByLabel('Reference (optional)').fill('Part 1');
  const paidDate = await payment.getByLabel('Date paid').inputValue();
  const saveEndpoint = /\/api\/commercial\/(?:saved-)?save$/;
  let attemptedPayment;
  await page.route(saveEndpoint, route => {
    attemptedPayment = route.request().postDataJSON().fields.invoice.payments.at(-1);
    return route.fulfill({status:503,json:{error:'Temporary save failure'}});
  }, {times:1});
  await record.click();
  await expect(invoices.locator('.commercial-message')).toContainText('Temporary save failure');
  await expect(payment.getByLabel('Date paid')).toHaveValue(paidDate);
  await expect(payment.getByLabel('Amount paid')).toHaveValue('95.25');
  await expect(payment.getByLabel('Reference (optional)')).toHaveValue('Part 1');
  assert.equal(readFirst().fields.invoice.payments?.length || 0, 0);
  await record.click();
  await expect.poll(() => readFirst().fields.invoice.payments?.length).toBe(1);
  assert.equal(readFirst().status,'Sent');
  assert.equal(readFirst().fields.invoice.payments[0].date,paidDate);
  assert.equal(readFirst().fields.invoice.payments[0].id,attemptedPayment.id);
  await expect(amountDue).toContainText('$124.75');
  await expect(payment.getByLabel('Amount paid')).toHaveValue('124.75');
  await expect(invoices.locator('.commercial-invoice-totals p').filter({hasText:'Part 1'})).toContainText('$95.25');
  await payment.screenshot({path:path.join(output,'record-payment.png')});
  await btn(invoices,'Back to Invoices').click();
  await expect(column('Sent').locator('xpath=following-sibling::section[1]')).toHaveAttribute('data-status','Overdue');
  await expect(column('Sent').locator('.commercial-invoice-column-total')).toHaveText('Total $124.75');
  await expect(card(first).locator('dt').filter({hasText:/^Total Due$/}).locator('xpath=following-sibling::dd[1]')).toHaveText('$124.75');
  await card(first).locator('summary').click();
  await card(first).getByLabel('Move to',{exact:true}).selectOption('Retention');
  await expect(invoices.locator('.commercial-column[data-status="Paid"] + .commercial-column')).toHaveAttribute('data-status','Retention');
  await expect(column('Retention').locator('[data-document-id="'+first.id+'"]')).toBeVisible();
  const retentionTotal = column('Retention').locator('.commercial-invoice-column-total');
  await expect(retentionTotal).toHaveText('Total $124.75');
  await card(first).getByRole('checkbox').check();
  await card(second).getByRole('checkbox').check();
  const combined = invoices.locator('.commercial-invoice-selected-total');
  await expect(retentionTotal).toHaveText('Selected total $124.75');
  await expect(combined).toHaveText('Selected total $344.75');
  await card(first).getByRole('checkbox').uncheck();
  await card(second).getByRole('checkbox').uncheck();
  // A fresh project workspace gets compact cards for invoices in the saved file.
  const other = await browser.newPage({storageState: await page.context().storageState()});
  await other.goto(base);
  await other.waitForFunction(() => window.CeasefireDesktop?.status().ready);
  await other.locator('#projects-navigation-toggle').hover();
  await other.locator('#projects-navigation-menu [data-project-section="invoices"]').click();
  const savedColumn = other.locator('#commercial-invoice-root .commercial-column[data-status="Retention"]');
  await expect(savedColumn.locator('[data-document-id="'+first.id+'"]')).toHaveAttribute('data-card-key', /^[^/]+\//);
  await expect(savedColumn.locator('.commercial-invoice-column-total')).toHaveText('Total $124.75');
  await other.close();
  await card(first).locator('.project-title-button').click();
  const retainedDue = invoices.locator('.commercial-invoice-fields').getByLabel('Due date',{exact:true});
  await expect(retainedDue).toHaveValue('2028-01-15');
  await save(invoices);
  await expect(retainedDue).toHaveValue('2028-01-15');
  await expect(amountDue).toContainText('$124.75');
  phase = 'settle the remaining retention balance';
  await record.click();
  await expect.poll(() => readFirst().status).toBe('Paid');
  await expect(amountDue).toContainText('$0.00');
  await expect(record).toBeDisabled();
  await expect(clearRequest).toBeDisabled(); await expect(clearApproval).toBeDisabled();
  await expect(invoices.locator('.commercial-invoice-totals p').filter({hasText:'Less: Payment'})).toHaveCount(2);
  await page.setViewportSize({width:1550,height:960});
  await btn(invoices,'Back to Invoices').click();
  await expect(column('Paid').locator('[data-document-id="'+first.id+'"]')).toBeVisible();
  observedTotals.push(await column('Paid').locator('.commercial-invoice-column-total').innerText(), await total.innerText());
  assert.deepEqual(observedTotals,['Total $440.00','Selected total $220.00','Selected total $440.00',
    'Total $440.00','Total $0.00','Total $220.00']);
  await expect(combined).toBeHidden();
  await card(first).getByRole('checkbox').check();
  await expect(combined).toHaveText('Selected total $0.00');
  await card(second).getByRole('checkbox').check();
  await expect(combined).toHaveText('Selected total $220.00');
  await card(first).getByRole('checkbox').uncheck();
  await expect(combined).toHaveText('Selected total $220.00');
  await card(second).getByRole('checkbox').uncheck();
  await expect(combined).toBeHidden();
  phase = 'remove one recorded payment and reopen the retained balance';
  await card(first).locator('.project-title-button').click();
  const firstPaymentRow = invoices.locator('.commercial-invoice-totals p').filter({hasText:'Part 1'});
  const removal = page.getByRole('dialog',{name:'Remove payment?',exact:true});
  await btn(firstPaymentRow,'Remove payment').click();
  await btn(removal,'Cancel').click();
  await expect(firstPaymentRow).toBeVisible();
  await btn(firstPaymentRow,'Remove payment').click();
  await btn(removal,'Remove').click();
  await expect.poll(() => readFirst().status).toBe('Retention');
  assert.equal(readFirst().fields.invoice.payments.length,1);
  await expect(firstPaymentRow).toHaveCount(0);
  await expect(amountDue).toContainText('$95.25');
  await btn(invoices,'Back to Invoices').click();
  await expect(column('Retention').locator('.commercial-invoice-column-total')).toHaveText('Total $95.25');
  phase = 'standalone lines';
  await btn(invoices,'New Invoice').click();
  const bodyRows = invoices.locator('.commercial-invoice-lines tbody tr');
  await expect(bodyRows).toHaveCount(0);
  await btn(invoices,'Add line item').click();
  await btn(invoices,'Add line item').click();
  await bodyRows.first().getByLabel('Product / Service 1').fill('Discard this line');
  await bodyRows.last().getByLabel('Product / Service 2').fill('Standalone test service');
  await bodyRows.last().getByLabel('Quantity 2',{exact:true}).fill('3');
  const standalonePrice = bodyRows.last().getByLabel('Unit price 2',{exact:true});
  await standalonePrice.fill('2229.29e0');
  await btn(invoices.locator('.commercial-editor-actions'), 'Save').click();
  await expect(standalonePrice).toBeFocused();
  await expect(invoices.locator('.commercial-message')).toHaveText('Enter a valid invoice unit price.');
  await standalonePrice.fill('2,229.285');
  await standalonePrice.blur();
  await expect(standalonePrice).toHaveValue('2,229.29');
  await checkColumns();
  await expect(invoices.getByRole('columnheader', {name:/Completed %|Previously invoiced %|Claim this invoice %/})).toHaveCount(0);
  await btn(bodyRows.first(),'Remove line item').click();
  await expect(bodyRows).toHaveCount(1);
  await expect(invoices.locator('.commercial-invoice-totals p').last()).toContainText('$7,356.66');
  await save(invoices);
  await expect.poll(()=>records().filter(d=>d.kind==='invoice').length).toBe(3);
  const standalone = records().find(d=>d.kind==='invoice' && !d.fields.order.work_order_id);
  assert.equal(standalone.fields.invoice.rows[0].unit_price, '2229.29');
  await btn(invoices,'Back to Invoices').click();
  await card(standalone).locator('.project-title-button').click();
  await expect(bodyRows).toHaveCount(1);
  await expect(bodyRows.first().getByLabel('Product / Service 1')).toHaveValue('Standalone test service');
  await expect(bodyRows.first().getByLabel(/Claim this invoice/)).toHaveCount(0);
  await expect(bodyRows.first().getByLabel('Quantity 1',{exact:true})).toHaveValue('3');
  await expect(bodyRows.first().getByLabel('Unit price 1',{exact:true})).toHaveValue('2,229.29');
  await expect(invoices.locator('.commercial-invoice-totals p').last()).toContainText('$7,356.66');
  const paidInput = payment.getByLabel('Amount paid');
  await expect(paidInput).toHaveValue('7,356.66');
  await paidInput.fill('2,768.865');
  await paidInput.blur();
  await expect(paidInput).toHaveValue('2,768.87');
  await paidInput.fill('27,68.87');
  assert.equal(await paidInput.evaluate(el => el.checkValidity()), false);
  phase = 'advance an overdue draft from its card and correct its due date';
  const standaloneDue = invoices.locator('.commercial-invoice-fields').getByLabel('Due date',{exact:true});
  await standaloneDue.fill('2020-01-01');
  await save(invoices);
  await btn(invoices,'Back to Invoices').click();
  const agedCard = column('Overdue').locator('[data-document-id="'+standalone.id+'"]');
  await expect(agedCard).toBeVisible();
  await agedCard.locator('summary').click();
  await agedCard.getByLabel('Move to',{exact:true}).selectOption('Awaiting Approval');
  const boardSignature = page.getByRole('dialog',{name:'Sign and move',exact:true});
  await btn(boardSignature,'Sign and move').click();
  await expect.poll(()=>records().find(row=>row.id===standalone.id)?.status).toBe('Awaiting Approval');
  await expect(agedCard.locator('option[value="Approved"]')).toHaveCount(1);
  await agedCard.locator('.project-title-button').click();
  await btn(invoices,'Clear Request Approval').click();
  await btn(confirmation,'Clear').click();
  await expect(standaloneDue).toBeEditable();
  await standaloneDue.fill('2099-01-01');
  await save(invoices);
  await btn(invoices,'Back to Invoices').click();
  await expect(column('Draft').locator('[data-document-id="'+standalone.id+'"]')).toBeVisible();
  phase = 'verify invoice edits in the linked Work Order after reopening the saved file';
  await page.reload();
  await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
  await openProjectSection(page,'work-orders');
  await work.locator('[data-document-id="'+workId+'"] .project-title-button').click();
  const claimSection=work.locator('[data-signing-section="claimed_by"]');
  await expect(claimSection.locator('[data-claim-billing],table')).toHaveCount(0);
  await expect(claimSection.getByRole('button',{name:'Sign Claim signed by',exact:true})).toBeVisible();
  await expect(work.getByLabel('Client PO No.',{exact:true})).toHaveValue(billingChanges['Client PO No.']);
  assert.equal(workDoc().fields.billing.address,billingChanges['Billing address']);
  assert.equal(workDoc().fields.claim_items.find(row=>row.description==='Revised service for Claim').quantity,'4');
  phase = 'bill a library item after all available work-order progress has been claimed';
  await btn(work,'Create Invoice').click();
  await expect(invoices.locator('.commercial-invoice-fields')).toBeVisible();
  await expect(bodyRows).toHaveCount(0);
  const {product} = await addLibraryItem();
  await invoices.locator('.commercial-invoice-fields').getByLabel('Due date',{exact:true}).fill('2027-01-15');
  await save(invoices);
  const extraOnly = records().find(doc => doc.kind === 'invoice' && doc.fields.order.work_order_id === workId &&
    doc.fields.invoice.rows.length === 1 && doc.fields.invoice.rows[0].description === product.description);
  assert.ok(extraOnly);
  assert.equal(Number(extraOnly.fields.invoice.rows[0].unit_price), Number(priceFormat.format(product.unit_price).replaceAll(',', '')));
  assert.equal(workDoc().fields.work_tracking.rows.find(item=>item.description==='Measured steel protection').claimed_percent,'40');
  assert.deepEqual(errors,[]);
  console.log('PASS linked and standalone invoices, Work Order synchronization, approvals, payments and issued PDF.', exported);
}

run().catch(async error => {
  console.error('Failed during '+phase,error,errors,logs.slice(-1100));
  if(page) {
    console.error(await page.locator('.commercial-message:visible,#app-message:visible').allTextContents());
    await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});
  }
  process.exitCode=1;
}).finally(async()=>{if(browser)await browser.close();fixture.kill();});
