const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const {createInterface} = require('node:readline');
const {chromium, expect} = require('@playwright/test');
const {clickProjectControl, openProjectSection, openCurrentProjectDetails} = require('./project_actions.cjs');
const {expandPanels} = require('./record_disclosures.cjs');

const root = path.resolve(__dirname, '../..');
const testDir = path.join(root, '.runtime/browser-qa', 'business-number-fields-' + Date.now());
fs.mkdirSync(testDir, {recursive:true});
const fixture = spawn(process.env.CEASEFIRE_PYTHON || 'python', ['-B', 'tests/browser/fixtures.py',
  '--directory', testDir, '--sample-reference-library'], {cwd:root, windowsHide:true});
let browser;

async function run() {
  const [line] = await once(createInterface({input:fixture.stdout}), 'line', {signal:AbortSignal.timeout(60000)});
  const {port} = JSON.parse(line);
  assert.notEqual(port, 8765);
  const base = 'http://127.0.0.1:' + port;
  browser = await chromium.launch({headless:true});
  const page = await browser.newPage({viewport:{width:1440,height:950}});
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  const nz = {name:'Fixture Harbour Limited', number:'9429000000000', country:'NZ',
    business_address:'11 Fixture Quay', postal_address:'PO Box 45, Wellington'};
  const au = {name:'Fixture Valley Pty Ltd', number:'51000000001', country:'AU', locality:'NSW 2000'};
  const invoiced = {name:'Fixture Invoice Limited', number:'9429000000001', country:'NZ',
    postal_address:'PO Box 8, Nelson'};
  const readDirectory = async () => (await page.request.get(base + '/api/contacts/directory')).json();
  const accountFor = async record => (await readDirectory()).accounts.find(item => item.company === record.name);
  const saved = {name:'Already Recorded Ltd', number:'51000000002', country:'AU'};
  const unnumbered = {name:'Fixture Accounts Limited', number:'9429000000002', country:'NZ', postal_address:'Public postal box'};
  const employer = {name:'Fixture Contact Employer',number:'9429000000032',country:'NZ',postal_address:'PO Box 12, Dunedin'};
  const supplier = {name:'Fixture Supply Limited',number:'9429000000049',country:'NZ',postal_address:'PO Box 23, Nelson'};
  let holdDetail;
  await page.route('**/api/contacts/business-numbers', async route => {
    const {source, query} = route.request().postDataJSON();
    const record = [nz, au, invoiced, saved, unnumbered, employer, supplier].find(item => item.name === query || item.number === query);
    let items = [];
    if (record === saved && source === 'saved') {
      const account = await accountFor(saved);
      items = [{...saved, account_id:account.id, saved_number:account.abn_acn, billing_address:account.billing_address}];
    } else if (record && record !== saved && source !== 'saved') {
      if (source === 'detail' && holdDetail) await holdDetail;
      items = source === 'detail' ? [record] : [{country:record.country, number:record.number, name:record.name}];
    }
    await route.fulfill({json:{items}});
  });
  async function pick(input, record) {
    await input.fill(record.name);
    await page.getByRole('option').filter({hasText:record.name}).click();
  }
  await page.goto(base);
  await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
  const seed = await page.request.post(base+'/api/contacts/accounts', {data:{
    version:(await readDirectory()).version, fields:{company:unnumbered.name,billing_address:'Saved accounts department'}}});
  assert.equal(seed.status(),200,await seed.text());
  const create = await page.request.post(base+'/api/contacts/accounts', {data:{
    version:(await readDirectory()).version, fields:{company:saved.name, abn_acn:'51 000 000 002', billing_address:'Existing billing address'}}});
  assert.equal(create.status(), 200, await create.text());
  await page.locator('[data-view="settings"].nav-button').click();
  await expect(page.locator('#company-settings-save')).toBeEnabled();
  await pick(page.locator('#company-name'), nz);
  await expect(page.locator('#company-abn')).toHaveValue(nz.number);
  await expect(page.locator('#company-name')).toHaveValue(nz.name);
  await expect(page.locator('#company-business-address')).toHaveValue(nz.business_address);
  await expect(page.locator('#company-postal-address')).toHaveValue(nz.postal_address);
  await expect(page.locator('#company-settings-status')).toHaveText('Unsaved changes');
  await page.locator('#company-postal-address').fill('Independent postal address');
  await pick(page.locator('#company-abn'), au);
  await expect(page.locator('#company-name')).toHaveValue(au.name);
  await expect(page.locator('#company-business-address')).toHaveValue('');
  await expect(page.locator('#company-postal-address')).toHaveValue('Independent postal address');

  await page.locator('[data-view="contacts"].nav-button').click();
  const contacts = page.locator('#contacts-root');
  await contacts.getByRole('button',{name:'Companies',exact:true}).click();
  await contacts.getByRole('button',{name:'New Company',exact:true}).click();
  const company = page.getByRole('dialog',{name:'New Company',exact:true});
  await pick(company.getByLabel('Company',{exact:true}), nz);
  await expect(company.locator('[name="abn_acn"]')).toHaveValue(nz.number);
  await expect(company.getByLabel('Company',{exact:true})).toHaveValue(nz.name);
  await expect(company.getByLabel('Billing address')).toHaveValue(nz.postal_address);
  assert.equal(await accountFor(nz), undefined);
  await company.getByRole('button',{name:'Cancel',exact:true}).first().click();
  await expect(company).toBeHidden();
  await contacts.getByRole('button',{name:'Leads',exact:true}).click();
  await contacts.getByRole('button',{name:'New Lead',exact:true}).click();
  const lead = page.getByRole('dialog',{name:'New Lead',exact:true});
  await lead.getByLabel('Site address').fill('Lead project site');
  const leadCompany=lead.getByLabel('Company',{exact:true});
  await leadCompany.fill('Fixture Accounts');
  await lead.getByRole('option',{name:unnumbered.name,exact:true}).click();
  await expect(leadCompany).toHaveValue(unnumbered.name);
  await expect(lead.locator('[name="abn_acn"]')).toHaveValue('');
  await expect(lead.getByLabel('Billing address')).toHaveValue('Saved accounts department');
  await pick(lead.locator('[name="abn_acn"]'), saved);
  await expect(lead.getByLabel('Company',{exact:true})).toHaveValue(saved.name);
  await expect(lead.locator('[name="abn_acn"]')).toHaveValue('51 000 000 002');
  await expect(lead.getByLabel('Billing address')).toHaveValue('Existing billing address');
  await expect(lead.getByLabel('Site address')).toHaveValue('Lead project site');
  await pick(lead.locator('[name="abn_acn"]'),au);
  await expect(lead.getByLabel('Billing address')).toHaveValue('');
  await expect(lead.getByLabel('Site address')).toHaveValue('Lead project site');
  await lead.getByRole('button',{name:'Cancel',exact:true}).first().click();
  await expect(lead).toBeHidden();
  await contacts.getByRole('button',{name:'Contacts',exact:true}).click();
  await contacts.getByRole('button',{name:'New Contact',exact:true}).click();
  const person = page.getByRole('dialog',{name:'New Contact',exact:true});
  await person.getByLabel('Name',{exact:true}).fill('Fixture Employee');
  await person.getByLabel('Email',{exact:true}).fill('person@example.test');
  await person.getByLabel('Phone',{exact:true}).fill('0400 888 555');
  await pick(person.getByLabel('Company',{exact:true}),employer);
  await expect(person.getByLabel('Company',{exact:true})).toHaveValue(employer.name);
  assert.equal(await accountFor(employer),undefined);
  await person.getByRole('button',{name:'Save',exact:true}).first().click();
  await expect(person).toBeHidden();
  const storedEmployer = await accountFor(employer);
  assert.equal(storedEmployer.abn_acn,employer.number);
  assert.equal(storedEmployer.billing_address,employer.postal_address);
  assert.equal((await readDirectory()).contacts.find(row=>row.name==='Fixture Employee').account_id,storedEmployer.id);

  await clickProjectControl(page,'New');
  await page.locator('#project-pane-address').fill('Fixture project site');
  await pick(page.locator('#project-pane-client'), nz);
  await expect(page.locator('#project-pane-abn-acn')).toHaveValue(nz.number);
  await expect(page.locator('#project-pane-client')).toHaveValue(nz.name);
  await expect(page.locator('#project-pane-billing-address')).toHaveValue(nz.postal_address);
  await expect(page.locator('#project-pane-address')).toHaveValue('Fixture project site');
  await page.locator('#project-pane-contact-name').fill('Project Client');
  await page.locator('#project-pane-contact-phone').fill('0400 000 001');
  await page.locator('#project-pane-contact-email').fill('client@example.test');
  assert.equal(await accountFor(nz), undefined);
  await page.locator('#project-details-save').click();
  await expect(company.locator('[name="abn_acn"]')).toHaveValue(nz.number);
  await expect(company.getByLabel('Billing address')).toHaveValue(nz.postal_address);
  await company.getByRole('button',{name:'Cancel',exact:true}).first().click();
  await expect(company).toBeHidden();
  assert.equal(await accountFor(nz), undefined);
  let releaseDetail;
  holdDetail = new Promise(resolve => { releaseDetail = resolve; });
  await pick(page.locator('#project-pane-abn-acn'), nz);
  const createdProject = page.waitForResponse(response => response.url().endsWith('/api/project/save-as'));
  await page.locator('#project-details-save').click();
  await expect(company).toBeHidden();
  releaseDetail(); holdDetail = null;
  await expect(company.getByLabel('Billing address')).toHaveValue(nz.postal_address);
  await company.getByRole('button',{name:'Save',exact:true}).first().click();
  assert.equal((await createdProject).status(),200);
  await expect(page.locator('#project-new-dialog')).toBeHidden();
  assert.equal((await accountFor(nz)).abn_acn, nz.number);

  await openProjectSection(page,'invoices');
  const pane = page.locator('#commercial-invoice-root');
  await pane.getByRole('button',{name:'New Invoice',exact:true}).click();
  const billing = pane.locator('.commercial-claim-billing');
  const reg = billing.getByLabel('ABN',{exact:true});
  await expect(reg).toBeEditable();
  await pick(reg,unnumbered);
  await expect(reg).toHaveValue(unnumbered.number);
  await expect(billing.getByLabel('Billing address')).toHaveValue('Saved accounts department');
  assert.equal((await accountFor(unnumbered)).abn_acn,'');
  await pick(reg,saved);
  await expect(reg).toHaveValue('51 000 000 002');
  await expect(billing.getByLabel('Billing address')).toHaveValue('Existing billing address');
  await pick(reg,au);
  await expect(billing.getByLabel('Billing address')).toHaveValue('');
  await expandPanels(pane.locator('.commercial-sidebar').first(),'Linked Companies');
  await pick(pane.getByRole('combobox',{name:'Company',exact:true}),invoiced);
  await expect(reg).toHaveValue(invoiced.number);
  await expect(billing.getByLabel('Billing address')).toHaveValue(invoiced.postal_address);
  await expect(pane.getByRole('combobox',{name:'Company',exact:true,includeHidden:true})).toHaveValue(invoiced.name);
  assert.equal(await accountFor(invoiced), undefined);
  await pane.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true}).first().click();
  await expect(company.getByLabel('Company',{exact:true})).toHaveValue(invoiced.name);
  await expect(company.locator('[name="abn_acn"]')).toHaveValue(invoiced.number);
  await company.getByRole('button',{name:'Save',exact:true}).first().click();
  await expect(company).toBeHidden();
  await expect(billing.getByLabel('Billing address')).toHaveValue(invoiced.postal_address);
  assert.equal((await accountFor(invoiced)).billing_address, invoiced.postal_address);
  await expect(pane.locator('.commercial-message')).toContainText('Document saved.');
  const file = JSON.parse(fs.readFileSync(path.join(testDir,'browser-project.cf.json'), 'utf8'));
  const invoice = file.commercial_documents.documents.find(doc=>doc.kind==='invoice');
  assert.equal(invoice.fields.details.client, invoiced.name);
  assert.equal(invoice.fields.details.account_id, (await accountFor(invoiced)).id);
  assert.equal(invoice.fields.invoice.abn_acn, invoiced.number);
  assert.equal(invoice.fields.invoice.billing_address, invoiced.postal_address);
  assert.equal(file.estimate.client, nz.name);
  assert.equal(file.estimate.site_address, 'Fixture project site');
  await pane.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Invoices',exact:true}).first().click();
  for (const [section,kind,title] of [['quote','quote','Quote'],['work-orders','work-order','Work Order'],['purchase-orders','purchase-order','Purchase Order']]) {
    await openProjectSection(page,section);
    const host=page.locator('#commercial-'+kind+'-root');
    await host.getByRole('button',{name:'New '+title,exact:true}).click();
    if (kind!=='purchase-order') await expandPanels(host.locator('.commercial-sidebar').first(),'Linked Companies');
    const companyField=host.getByRole('combobox',{name:kind==='purchase-order'?'Supplier company':'Company',exact:true});
    const candidate=kind==='purchase-order'?supplier:employer;
    await pick(companyField,candidate);
    await expect(companyField).toHaveValue(candidate.name);
    await host.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true}).first().click();
    if (kind==='purchase-order') {
      await expect(company.locator('[name="abn_acn"]')).toHaveValue(supplier.number);
      await expect(company.getByLabel('Billing address')).toHaveValue(supplier.postal_address);
      await company.getByRole('button',{name:'Save',exact:true}).first().click();
    }
    await expect(host.locator('.commercial-message')).toContainText('Document saved.');
    const savedFile=JSON.parse(fs.readFileSync(path.join(testDir,'browser-project.cf.json'),'utf8'));
    const doc=savedFile.commercial_documents.documents.find(row=>row.kind===kind.replace('-','_'));
    assert.equal(kind==='purchase-order'?doc.fields.order.supplier_account_id:doc.fields.details.account_id,(await accountFor(candidate)).id);
    await host.locator('.commercial-editor-actions').getByRole('button',{name:'Back to '+title+'s',exact:true}).first().click();
  }
  await openCurrentProjectDetails(page);
  await expandPanels(page.locator('#project-workspace-side'),'Linked Companies');
  const participants=page.locator('#project-company-participants');
  await pick(participants.getByRole('combobox',{name:'Company',exact:true}),au);
  await expect(company.getByLabel('Company',{exact:true})).toHaveValue(au.name);
  await expect(company.locator('[name="abn_acn"]')).toHaveValue(au.number);
  assert.equal(await accountFor(au),undefined);
  await company.getByRole('button',{name:'Save',exact:true}).first().click();
  await expect(participants.locator('li').filter({hasText:au.name})).toBeVisible();
  await expect(page.locator('#project-pane-client')).toHaveValue(nz.name);
  assert.deepEqual(errors, []);
  console.log('PASS company names and business numbers in Settings, CRM, Projects, Quotes, Work Orders, Purchase Orders and Invoices.');
}
run().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{await browser?.close();fixture.kill();});
