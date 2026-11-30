const {chromium, expect} = require('@playwright/test');
const { expectPdfNotice } = require('./pdf_notice.cjs');
const {spawn, execFileSync} = require('node:child_process');
const {createInterface} = require('node:readline');
const {once} = require('node:events');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const {clickProjectControl, createNewProject, openProjectSection} = require('./project_actions.cjs');
const root = path.resolve(__dirname,'../..');
const output = path.join(root,'.runtime/browser-qa','statements-'+Date.now());
fs.mkdirSync(output,{recursive:true});
const python=process.env.CEASEFIRE_PYTHON || 'python';
const fixture=spawn(python,['-B','tests/browser/fixtures.py','--directory',output,'--sample-reference-library'],
  {cwd:root,windowsHide:true});
let browser, page, logs='';
fixture.stderr.on('data',part=>{logs+=part;});

async function run() {
  const [line]=await once(createInterface({input:fixture.stdout}),'line',{signal:AbortSignal.timeout(60000)});
  const {port, fixture:invoiceCover}=JSON.parse(line);
  assert.notEqual(port,8765);
  browser=await chromium.launch({headless:true});
  page=await browser.newPage({viewport:{width:1280,height:900}});
  await page.goto('http://127.0.0.1:'+port);
  await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  await createNewProject(page,{client:'Statement fixture company'});
  await openProjectSection(page,'documentation');
  const listing=page.locator('#documentation-browser'), panel=page.locator('#statements-panel');
  const statements=page.locator('#view-statements');
  const coverRow = kind => listing.locator('tr[data-cover-kind="'+kind+'"]');
  const removeCover = kind => coverRow(kind).getByRole('button', {name:/^Delete cover sheet/});
  const covers = {invoice:invoiceCover};
  async function showCover(kind) {
    await openProjectSection(page,'documentation');
    const group=listing.getByRole('button',{name:'Other documents',exact:true});
    if (await group.getAttribute('aria-expanded')==='false') await group.click();
    await expect(listing.locator('tr[data-document-kind="statements.pdf"]')).toHaveCount(0);
    await expect(coverRow(kind).locator('input[type=file]')).toBeAttached();
  }
  async function saveCover(kind,notice) {
    await page.locator('#save-current-project').click();
    await expect(coverRow(kind)).toContainText(notice);
    await page.waitForFunction(()=>!window.CeasefireDesktop.status().busy);
  }
  await showCover('invoice');
  const trashClass = await removeCover('purchase_order').getAttribute('class');
  for (const [kind, file] of Object.entries(covers)) {
    await showCover(kind);
    const row = coverRow(kind);
    await expect(row.getByText('Choose file', {exact:true})).toBeVisible();
    await expect(removeCover(kind)).toHaveClass(trashClass);
    await expect(removeCover(kind)).toBeDisabled();
    await row.locator('input[type=file]').setInputFiles(file);
    await expect(row).toContainText(path.basename(file));
    await expect(removeCover(kind)).toBeEnabled();
    await saveCover(kind,'Cover sheet saved.');
  }
  await openProjectSection(page,'statements');
  await expect(statements.getByText('PDF cover sheet',{exact:true})).toHaveCount(0);
  await expect(statements.getByRole('heading',{name:'Statements',exact:true})).toBeVisible();
  const tabs=statements.getByRole('navigation',{name:'Project pages'});
  assert.deepEqual((await tabs.getByRole('button').allTextContents()).slice(-2),['Invoices','Statements']);
  await expect(tabs.getByRole('button',{name:'Statements'})).toHaveAttribute('aria-current','page');
  const today=await page.evaluate(()=>window.CeasefireScheduler.organizationToday());
  const [year,month]=today.split('-').map(Number);
  const endOfMonth=new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
  await expect(panel.getByLabel('Start date')).toHaveValue(today.slice(0,8)+'01');
  await expect(panel.getByLabel('End date')).toHaveValue(endOfMonth);
  await panel.getByRole('checkbox',{name:'Statement fixture company',exact:true}).check();
  async function printSelected() {
    const printed=page.waitForResponse(r=>r.url().endsWith('/api/documentation/statements.pdf')&&r.request().method()==='POST');
    await panel.getByRole('button',{name:'Print',exact:true}).click();
    const response=await printed;
    assert.equal(response.status(),200,await response.text());
    const result=await response.json();
    await expectPdfNotice(panel.locator('p.message'),result);
    return result;
  }
  const saved=await printSelected();
  const pdfPages = filename => JSON.parse(execFileSync(python, ['-c',
    'import json, sys; from pypdf import PdfReader; print(json.dumps([p.extract_text() for p in PdfReader(sys.argv[1]).pages]))',
    filename], {encoding:'utf8', windowsHide:true}));
  const pages = pdfPages(saved.path);
  assert.match(pages.at(-1), /Statement fixture company/i);

  // Isolate asynchronous scanning and multi-page interaction without filling the CRM directory.
  let queries=0;
  const companies=Array.from({length:52},(_,i)=>({id:'company-'+i,company:'Company '+i,
    email:'billing'+i+'@test.invalid',address:i<51?'East Street':'West Street',balance:'37.50',overdue:'10.00'}));
  companies[0].notice='Some project records are unavailable. Statements cover available invoices. INV-01: the settlement date was not recorded.';
  await page.route('**/api/documentation/statements/query',route=>{
    queries++;
    return route.fulfill({json:{companies:queries===1?[]:companies,scan_pending:queries===1,partial:queries!==1}});
  });
  await panel.getByLabel('Statement type').selectOption('outstanding');
  await expect(panel.getByLabel('Start date')).toBeHidden();
  await expect(panel.getByLabel('End date')).toHaveValue(today);
  await panel.getByRole('button',{name:'Update'}).click();
  await expect(panel.getByText('Some project records are unavailable. Statements cover available invoices.')).toBeVisible();
  await expect(panel.getByText('INV-01: the settlement date was not recorded.',{exact:true})).toBeVisible();
  await panel.getByLabel('Filter by company, email or address').fill('east');
  await panel.getByRole('checkbox',{name:'Select all companies'}).check();
  await expect(panel.getByText('51 selected',{exact:true})).toBeVisible();
  await expect(panel.getByRole('button',{name:'Print',exact:true})).toBeEnabled();
  await panel.locator('.list-pagination-page select').selectOption('2');
  await expect(panel.getByRole('checkbox',{name:'Company 50',exact:true})).toBeChecked();
  await panel.getByLabel('Filter by company, email or address').fill('billing51@');
  await expect(panel.getByRole('checkbox',{name:'Company 51',exact:true})).not.toBeChecked();
  await panel.getByLabel('Statement type').selectOption('activity');
  await expect(panel.getByLabel('End date')).toHaveValue(endOfMonth);
  await expect(panel.getByRole('button',{name:'Print',exact:true})).toBeDisabled();
  for (const [kind, file] of Object.entries(covers)) {
    await showCover(kind);
    await expect(coverRow(kind)).toContainText(path.basename(file));
    await removeCover(kind).click();
    await expect(removeCover(kind)).toBeDisabled();
    await saveCover(kind,'Cover sheet removed.');
  }
  await page.unroute('**/api/documentation/statements/query');
  await page.reload();
  await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  assert.equal(await page.evaluate(()=>window.CeasefireProject.hasCreatedProject()),false);
  await openProjectSection(page,'statements');
  const history=statements.locator('#statements-history');
  await history.locator('summary').click();
  await expect(history.getByRole('link',{name:'Revision 1',exact:true})).toBeVisible();
  await panel.getByRole('checkbox',{name:'Statement fixture company',exact:true}).check();
  const standalone = await printSelected();
  assert.equal(standalone.destination,'downloads');
  assert.deepEqual(pdfPages(standalone.path),pages);
  await expect(history.getByRole('link',{name:'Revision 2',exact:true})).toBeVisible();
  await expect(history.getByRole('link',{name:'Revision 1',exact:true})).toBeVisible();
  await page.reload();
  await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  await clickProjectControl(page,'Load');
  await page.getByRole('dialog').getByRole('button',{name:'Load Project',exact:true}).click();
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  for (const kind of Object.keys(covers)) { await showCover(kind); await expect(removeCover(kind)).toBeDisabled(); }
  await openProjectSection(page,'statements');
  await expect(statements.locator('#statements-revisions-list a')).toHaveCount(2);
  await openProjectSection(page,'documentation');
  const headingBounds=await page.locator('#documentation-heading').boundingBox(), tabsBounds=await page.locator('#document-pages').boundingBox();
  assert.ok(headingBounds.y+headingBounds.height<=tabsBounds.y,'The Documents heading is above its tabs');
  console.log('PASS statement generation and shared history with and without a project, invoice cover controls, date defaults, asynchronous scans, filters and multi-page selection.');
}
run().catch(error=>{console.error(error,logs.slice(-1400));process.exitCode=1;})
  .finally(async()=>{if(browser)await browser.close();fixture.kill();});
