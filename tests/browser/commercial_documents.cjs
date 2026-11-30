const {expandPanels}=require('./record_disclosures.cjs');
const {expectPdfNotice}=require('./pdf_notice.cjs');
const {showEstimateNotes}=require('./estimate_notes.cjs');
const {observeQuoteSound,exerciseQuoteSound}=require('./quote_acceptance_audio.cjs');
const {checkTrashAlignment}=require('./trash_alignment.cjs');
const {chromium, expect: defaultExpect} = require('@playwright/test');
const expect = defaultExpect.configure({timeout:30000});
const {spawn,execFileSync} = require('node:child_process');
const {clickProjectControl,fillProjectDetails,createNewProject} = require('./project_actions.cjs');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', `commercial-documents-${Date.now()}`);
fs.mkdirSync(output, {recursive:true});
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname,'fixtures.py'),'--directory',output], {cwd:root,windowsHide:true});
let logs = '', browser, page;
server.stderr.on('data',value => logs += value);
const ready = new Promise((resolve,reject) => {
  let data = '';
  const timer = setTimeout(() => reject(Error(logs || 'Fixture timeout')),120000);
  server.stdout.on('data',value => {data += value; if(data.includes('\n')) {clearTimeout(timer); resolve(JSON.parse(data.split('\n')[0]));}});
  server.once('error',reject);
  server.once('exit',code => {clearTimeout(timer); reject(Error(`Fixture exited ${code}`));});
});
const errors = [], checks = [], files = [];
async function idle() {
  await page.waitForFunction(() => {const value=window.CeasefireDesktop?.status();return value?.ready && !value.busy;});
}
async function open(kind) {
  const target = page.locator(`#project-pages [data-project-section="${kind}"]`);
  if (await target.isVisible()) {
    await target.press('Enter');
  } else {
    await page.locator('#projects-navigation-toggle').press('ArrowDown');
    await page.locator(`#projects-navigation-menu [data-project-section="${kind}"]`).press('Enter');
  }
  await expect(page.locator(`#view-${kind}`)).toBeVisible();
}
async function save(host) {
  await host.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true}).click();
  await expect(host.locator('.commercial-message')).toContainText('Document saved.');
}
async function download(host) {
  const responsePromise=page.waitForResponse(response=>response.url().endsWith('/api/commercial/issue') && response.request().method()==='POST');
  await host.locator('.commercial-editor-actions').getByRole('button',{name:'Download PDF',exact:true}).click();
  const response=await responsePromise;
  const value=await response.json();
  assert.equal(response.status(),200,JSON.stringify(value));
  assert.equal(value.saved,true);
  const request=response.request().postDataJSON();
  const state=await page.request.get(new URL('/api/commercial/state?workspace='+request.workspace_id,page.url()).href);
  assert.equal(state.status(),200);
  const issued=(await state.json()).documents.find(document=>document.id===request.id);
  const revision=value.documentation.item;
  assert.equal(revision.kind,'commercial.'+request.kind);
  const expectedName = request.kind === 'quote' ? issued.last_number.replace(' Rev ', '-') : issued.reference+'-'+revision.revision;
  assert.equal(revision.filename,expectedName+'.pdf');
  assert.equal(value.filename,revision.filename);
  assert.equal(fs.readFileSync(value.path).subarray(0,5).toString(),'%PDF-');
  files.push(value.path);
  await expectPdfNotice(host.locator('.commercial-message'), value);
  const panel=host.locator('.commercial-revisions'), heading=panel.locator('summary');
  await expect(panel).toHaveJSProperty('open',false);
  await expect(heading).toHaveText('Revisions ('+revision.revision+')');
  await heading.click();
  await expect(panel.getByRole('link')).toHaveCount(revision.revision);
  await expect(panel.getByRole('link').first()).toHaveText(revision.filename);
  await heading.click();
  await page.evaluate(() => window.CeasefireDownloads.finishCurrentProjectSave());
  await idle();
  assert.equal(await page.evaluate(()=>typeof window.ClassifireCommercialPricing?.attach),'function','Pricing helper is served and loaded in the integrated commercial page');
  return value;
}
(async()=>{
  const info=await ready;
  const seedCode = `import json,sys,uuid
from pathlib import Path
from estimator.storage import Store
from estimator.project_file import export_project
destination=Path(sys.argv[1])
store=Store(destination.parent/'commercial-seed.sqlite3')
def workspace(mark,adjustment):
    normalized=json.loads(export_project(store,{'estimate':{'title':'Commercial fixture','project_no':'COMM-1','client':'Example construction','site_address':'10 Example Street','contact_name':'Commercial fixture contact','contact_phone':'0400 000 001','contact_email':'commercial@example.test','inputs':{'B28':adjustment}},'calculators':{'steel_board':{'inputs':{'CALCULATOR':{'A9':mark}}}}}))
    return {'estimate':normalized['estimate'],'calculators':{key:{'inputs':value['inputs'],'schedule_rows':value['schedule_rows']} for key,value in normalized['calculators'].items()}}
first=workspace('SCOPE-ORIGINAL-123',10)
second=workspace('SCOPE-ADDITIONAL-456',20)
entries=[{'id':'estimate-1','name':'Original scope','workspace':first},{'id':'estimate-'+uuid.uuid4().hex,'name':'Additional scope','workspace':second}]
destination.write_bytes(export_project(store,{**first,'estimates':entries,'active_estimate_id':'estimate-1'}))
print(json.dumps({'ids':[entry['id'] for entry in entries],'prices':[store.prepare_quote(entry['workspace']['estimate'])['result']['summary']['total'] for entry in entries]}))`;
  browser=await chromium.launch({headless:true});
  page=await browser.newPage({viewport:{width:1575,height:1000}});
  await observeQuoteSound(page);
  page.setDefaultTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${info.port}/`);
  await idle();
  assert.equal(await page.evaluate(() => window.CeasefireCertification.sessionId()), null);
  await page.getByRole('button',{name:'Estimates',exact:true}).click();
  await expect(page.locator('#project-no')).toHaveAttribute('readonly','');
  await fillProjectDetails(page, {client:'Unsaved project client', 'site-address':'25 Current Estimate Street'});
  await page.locator('#view-estimate').getByRole('button',{name:'Document',exact:true}).click();
  await page.locator('#estimate-open-quote').click();
  await expect(page.locator('#view-estimate')).toBeVisible();
  await expect(page.locator('#app-message')).toContainText('Create or load a project before creating documents.');
  // New-document creation stops earlier now, but the native download broker
  // must still independently reject an unsaved destination before any HTTP.
  const unsavedRequests=[];
  const trackUnsavedDownload=request=>{if(request.url().endsWith('/api/commercial/issue'))unsavedRequests.push(request);};
  page.on('request',trackUnsavedDownload);
  const unsavedError=await page.evaluate(async()=>{
    try{await window.CeasefireDownloads.save('/api/commercial/issue',{}, {button:null});return '';}
    catch(error){return error.message;}
  });
  assert.match(unsavedError,/Save the current project before downloading/);
  assert.equal(unsavedRequests.length,0,'The local download broker rejects an unsaved project before HTTP');
  page.off('request',trackUnsavedDownload);
  const initialSave=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/project/save-as');
  await clickProjectControl(page,'Save');assert.equal((await initialSave).status(),200);await idle();
  const projectNumber=await page.locator('#project-no').inputValue();
  await page.locator('#view-estimate').getByRole('button',{name:'Document',exact:true}).click();
  await page.locator('#estimate-open-quote').click();
  const quote=page.locator('#commercial-quote-root');
  await expect(quote.getByLabel('Client',{exact:true})).toHaveValue('Unsaved project client');
  await expect(quote.locator('.commercial-details').getByLabel('Site address',{exact:true})).toHaveValue('25 Current Estimate Street');
  await expect(quote.getByLabel('Site address',{exact:true})).not.toBeEditable();
  await expect(quote.getByLabel('Project number',{exact:true})).toHaveValue(projectNumber);
  await expect(quote.getByLabel('Linked Project',{exact:true})).toHaveValue(projectNumber+': Unsaved project client-25 Current Estimate Street');
  await expect(quote.getByLabel('Linked Project',{exact:true})).toHaveAttribute('readonly','');
  await expect(quote.getByLabel('Quote No.',{exact:true})).toHaveValue('');
  await expect(quote.getByLabel('Quote No.',{exact:true})).toHaveAttribute('readonly','');
  await expect(quote.getByLabel('Quote No.',{exact:true})).toHaveAttribute('placeholder','Assigned on Save');
  await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(1);
  const introBox = await quote.getByLabel('Introduction',{exact:true}).boundingBox();
  const detailBox = await quote.locator('.commercial-details').boundingBox();
  assert.ok(Math.abs(introBox.width-detailBox.width)<2,'Introduction spans the Project details width');
  await expect(quote.getByLabel('Status',{exact:true})).toHaveCount(0);
  const shortDescription=quote.locator('.commercial-line-description').first();
  await expect(shortDescription).toHaveJSProperty('rows',1);
  assert.ok((await shortDescription.boundingBox()).height<60,'short description uses one row');
  const summaryBox=await quote.locator('.commercial-lines').boundingBox(),totalsBox=await quote.locator('.commercial-totals').boundingBox(),scopeBox=await quote.locator('.commercial-scope').boundingBox();
  assert.ok(totalsBox.y>=summaryBox.y+summaryBox.height && totalsBox.y+totalsBox.height<=scopeBox.y,'Totals immediately follow summary before scope');
  assert.equal(await page.evaluate(() => window.CeasefireProject.context().project_path), info.project);
  await quote.getByLabel('Introduction',{exact:true}).fill('Quote prepared after first project save');
  await save(quote);
  const firstSave=page.waitForResponse(response=>/\/api\/project\/save(?:-as)?$/.test(new URL(response.url()).pathname));
  await clickProjectControl(page,'Save');
  const firstSaveResponse=await firstSave;
  assert.equal(firstSaveResponse.status(),200,await firstSaveResponse.text());
  await idle();
  const firstSaved=JSON.parse(fs.readFileSync(info.project,'utf8'));
  assert.equal(firstSaved.commercial_documents.documents[0].fields.introduction,'Quote prepared after first project save');
  assert.equal(firstSaved.estimate.client,'Unsaved project client');
  await expect(quote.getByLabel('Project number',{exact:true})).toHaveValue(firstSaved.estimate.project_no);
  const savedQuoteNumber=firstSaved.commercial_documents.documents[0].reference;
  assert.match(savedQuoteNumber,/^Q-\d+$/);
  await expect(quote.getByLabel('Quote No.',{exact:true})).toHaveValue(savedQuoteNumber);
  await download(quote);
  const numberedQuote=JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents[0];
  await expect(quote.getByLabel('Quote No.',{exact:true})).toHaveValue(numberedQuote.last_number);
  assert.equal(numberedQuote.last_number,savedQuoteNumber,'The first PDF uses the number assigned by Save');
  checks.push('unsaved Estimate Document → Quote is blocked until native Project Save; the new quote then inherits details and retains its saved draft and PDF');
  let releaseState, notifyStateHeld, notifyStateCompleted;
  const stateRelease=new Promise(resolve=>releaseState=resolve);
  const stateHeld=new Promise(resolve=>notifyStateHeld=resolve);
  const stateCompleted=new Promise(resolve=>notifyStateCompleted=resolve);
  await page.route('**/api/commercial/state?*',async route=>{
    const response=await route.fetch();
    notifyStateHeld();
    await stateRelease;
    await route.fulfill({response});
    notifyStateCompleted();
  });
  await open('work-orders');
  await stateHeld;
  const previousWorkspace=await page.evaluate(()=>window.CeasefireCertification.sessionId());
  await open('quotes');
  const originalProject=fs.readFileSync(info.project),saveTarget=path.join(info.directory,'save-dialog-target.json');
  fs.writeFileSync(saveTarget,JSON.stringify({file:'replacement-state-project.cf.json'}));
  try{await createNewProject(page);}finally{fs.unlinkSync(saveTarget);}
  assert.deepEqual(fs.readFileSync(info.project),originalProject,'The replacement Project has its own saved file');
  await page.waitForFunction(previous=>window.CeasefireCertification.sessionId()!==previous,previousWorkspace);
  await idle();
  releaseState();
  await stateCompleted;
  await page.unroute('**/api/commercial/state?*');
  const replacement=await page.evaluate(()=>({workspace:window.CeasefireCertification.sessionId(),commercial:JSON.parse(window.CeasefireCommercial.projectFingerprint())}));
  assert.equal(replacement.commercial.workspace,replacement.workspace);
  assert.equal(replacement.commercial.documents,undefined);
  assert.equal(replacement.commercial.editor,undefined);
  checks.push('a delayed commercial state response cannot replace the new project workspace');
  const seeded=JSON.parse(execFileSync(process.env.CEASEFIRE_PYTHON||'python',['-c',seedCode,info.project],{cwd:root,encoding:'utf8',windowsHide:true}));
  await page.getByRole('button',{name:'Estimates',exact:true}).click();
  await showEstimateNotes(page);await page.locator('#measurements').fill('Discard this replacement Project draft before loading the fixture');
  await page.locator('#measurements').blur();
  await clickProjectControl(page,'Load');
  await page.locator('#discard-dialog').getByRole('button',{name:'Load Project',exact:true}).click();
  await idle();
  const upgradedProject=page.waitForResponse(response=>/\/api\/project\/save(?:-as)?$/.test(new URL(response.url()).pathname));
  await clickProjectControl(page,'Save');
  const upgradeResponse=await upgradedProject;
  assert.equal(upgradeResponse.status(),200,await upgradeResponse.text());
  await idle();
  await open('quote');
  await quote.getByRole('button',{name:'New Quote',exact:true}).click();
  await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(1);
  await expect(quote.locator('.commercial-message')).toBeHidden();
  await expect(quote.getByLabel('Client',{exact:true})).toHaveValue('Example construction');
  await expect(quote.locator('.commercial-details').getByLabel('Site address',{exact:true})).toHaveValue('10 Example Street');
  await quote.locator('.commercial-estimate-picker summary').click();
  await quote.getByRole('checkbox',{name:'Additional scope',exact:true}).check();
  await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(2);
  await expect(quote.locator('.commercial-message')).toBeHidden();
  await expect(quote.getByRole('textbox',{name:'Scope preamble',exact:true})).toHaveCount(0);
  for (const label of ['Allowances', 'Terms & Conditions']) {
    const section=quote.locator('details.commercial-rich>summary').filter({hasText:label}).locator('..');
    await expect(section).not.toHaveAttribute('open','');
  }
  const samePairRow = async (leftLabel,rightLabel) => {
    const left=quote.getByLabel(leftLabel,{exact:true}),right=quote.getByLabel(rightLabel,{exact:true});
    const leftBox=await left.boundingBox(),rightBox=await right.boundingBox();
    assert.ok(rightBox.x>leftBox.x && Math.abs(rightBox.y-leftBox.y)<2,`${leftLabel} and ${rightLabel} share a row`);
    assert.equal(await left.evaluate((el,label)=>el.closest('.commercial-field-pair')===document.querySelector(`[aria-label="${label}"]`)?.closest('.commercial-field-pair'),rightLabel),true);
  };
  await samePairRow('Document date','Project number');
  await samePairRow('Client','Client contact');
  await samePairRow('Client phone','Client email');
  const expectedPrices=seeded.prices.map(value=>new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(value));
  const displayedPrices=()=>quote.locator('.commercial-lines input[readonly]').evaluateAll(inputs=>inputs.map(input=>input.value));
  assert.deepEqual(await displayedPrices(),expectedPrices);
  await quote.getByLabel('Introduction',{exact:true}).fill('QA quotation');
  await quote.locator('.commercial-lines tbody textarea').first().fill('Supply and install the selected system');
  await quote.locator('.commercial-lines tbody input').first().fill('2');
  await quote.locator('details.commercial-rich>summary').filter({hasText:'Allowances'}).click();
  await expect(quote.getByRole('textbox',{name:'Allowances',exact:true})).toContainText('N / A');
  await quote.getByRole('textbox',{name:'Allowances',exact:true}).fill('Client provides safe access.');
  await save(quote);
  // Editing after Save must still change the active document, not a detached object.
  await quote.getByLabel('Introduction',{exact:true}).fill('QA quotation revised');
  await save(quote);
  await page.screenshot({path:path.join(output,'quote-editor.png'),fullPage:true});
  const first=await download(quote), second=await download(quote);
  assert.notEqual(first.filename,second.filename);
  const retainedQuotePDF=fs.readFileSync(second.path);
  const quoteTotal = async () => (await quote.locator('.commercial-totals p').filter({hasText:'Grand total'}).locator('span').innerText()).replace(/[$,]/g,'');
  const originalTotal = await quoteTotal();
  const displayedCost = value => Number(value).toLocaleString('en-AU', {minimumFractionDigits:2,maximumFractionDigits:2});
  const pdfText=execFileSync(process.env.CEASEFIRE_PYTHON||'python',['-c','from pypdf import PdfReader; import sys; print("\\n".join(page.extract_text() for page in PdfReader(sys.argv[1]).pages))',second.path],{encoding:'utf8',windowsHide:true});
  assert.ok(pdfText.replace(/\s+/g,'').includes('SCOPE-ORIGINAL-123'));
  assert.ok(pdfText.replace(/\s+/g,'').includes('SCOPE-ADDITIONAL-456'));
  assert.match(pdfText, /Quote No\.\s+Q-\d+ Rev \d+/);
  assert.match(pdfText, /Quote Q-\d+\s+\|\s+Page/);
  checks.push('quote uses linked estimate totals, edited descriptions and quantities, a numbered revision beside the quote number and the original number in the footer');
  await quote.locator('.commercial-lines tbody input').first().fill('3');
  await save(quote);
  assert.notEqual(await quoteTotal(),originalTotal,'The saved quote edit has a different total to the issued PDF');
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).click();
  await expect(quote.locator('.commercial-card .project-title-button')).toHaveText(/^Q-\d+: Example construction$/);
  assert.deepEqual(await quote.locator('.commercial-card').first().locator('.commercial-card-info dt').allTextContents(),
    ['Client','Contact','Address','Quote No.','Total','Updated']);
  await open('work-orders');
  const work=page.locator('#commercial-work-order-root');
  const boardLayout=()=>work.locator('.commercial-board').evaluate(board=>{
    const rect=board.getBoundingClientRect(), list=board.closest('.commercial-list').getBoundingClientRect();
    return {x:rect.left-list.left,y:rect.top-list.top,width:rect.width,height:rect.height};
  });
  await expect(work.locator('.commercial-message')).not.toContainText(/Refreshing records|Loading records/);
  const boardBefore=await boardLayout();
  await work.locator('.commercial-columns-menu summary').click();
  await expect(work.locator('.commercial-columns-menu')).toHaveAttribute('open','');
  const boardAfter=await boardLayout();
  assert.deepEqual(boardAfter,boardBefore,'Columns menu overlays the unchanged board');
  await page.keyboard.press('Escape');
  await work.getByRole('button',{name:'New Work Order',exact:true}).click();
  await expect(work.getByLabel('Document title',{exact:true})).toHaveCount(0);
  await work.getByLabel('Subject',{exact:true}).fill('Scheduled installation');
  await work.getByLabel('Linked Quote',{exact:true}).selectOption({label:await work.getByLabel('Linked Quote',{exact:true}).locator('option').nth(1).textContent()});
  const cost = work.getByLabel('Estimated cost (including GST)',{exact:true});
  await expect(cost).toHaveValue(displayedCost(originalTotal));
  await cost.fill('125.25');
  const linkedQuote = work.getByLabel('Linked Quote',{exact:true});
  const quoteId = await linkedQuote.inputValue();
  await linkedQuote.selectOption('');
  await linkedQuote.selectOption(quoteId);
  await expect(cost).toHaveValue('125.25');
  await work.getByLabel('Description of works',{exact:true}).fill('Install the scheduled passive fire systems.');
  await work.getByLabel('Proposed start date',{exact:true}).fill('2026-11-10');
  await expect(work.getByLabel('SWMS',{exact:true})).toHaveCount(0);
  await work.getByLabel('Category / urgency',{exact:true}).selectOption('High Priority');
  await page.evaluate(()=>localStorage.setItem('ceasefire.takeoff-signature.v1.'+window.ClassifireAccess.user.id,JSON.stringify({version:1,ratio:2,strokes:[[[0,.3],[.5,1],[1,0]]]})));
  const personalUrl=new URL('/api/certifications/defaults',page.url()).href;
  const personalDefaults=await(await page.request.get(personalUrl)).json();
  const savedPersonal=await page.request.post(personalUrl,{data:{expected_version:personalDefaults.version,fields:{...personalDefaults.fields,name:'Commercial fixture signer'}}});
  assert.equal(savedPersonal.status(),200,await savedPersonal.text());
  let releaseProjectWrite;
  const writing=new Promise(resolve=>{releaseProjectWrite=resolve;});
  await page.route('**/api/project/save',async route=>{await writing;await route.continue();},{times:1});
  for(const label of ['Requested by','Reviewed by']) {
    if(label==='Reviewed by') await work.getByLabel('Approval',{exact:true}).selectOption('Approved');
    await work.getByRole('button',{name:'Sign '+label,exact:true}).click();
    await expect(work.getByRole('img',{name:label+' signature',exact:true})).toBeVisible();
    if(label==='Requested by') {
      try {await expect(work.getByRole('button',{name:'Sign Reviewed by',exact:true})).toBeDisabled();}
      finally {releaseProjectWrite();}
    }
  }
  await expect.poll(() => JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents.find(doc=>doc.kind==='work_order')?.status).toBe('OHS Docs');
  await work.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Work Orders',exact:true}).click();
  const signDialog=page.getByRole('dialog',{name:'Sign and move',exact:true});
  const column=(host,status)=>host.locator('.commercial-column').filter({has:page.getByRole('heading',{name:status,exact:true})});
  const currentWork=()=>JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents.find(row=>row.kind==='work_order');
  const beforePreparation=currentWork();
  const workCard=work.locator('.commercial-card');
  async function dragWorkCard(status) {
    await expect(work.locator('.commercial-message')).not.toContainText(/Refreshing records|Loading records/);
    await page.waitForFunction(() => !window.CeasefireCommercial.hasPendingOperation());
    const target = column(work,status).locator('.project-column-heading');
    await workCard.scrollIntoViewIfNeeded();
    await target.scrollIntoViewIfNeeded();
    const source = await workCard.boundingBox(), destination = await target.boundingBox();
    const x = source.x + 5, y = source.y + source.height / 2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+16,y,{steps:4});
    await page.mouse.move(destination.x+destination.width/2,destination.y+destination.height/2,{steps:12});
    await page.mouse.up();
  }
  await dragWorkCard('In Progress');
  await expect(signDialog.getByLabel('Name',{exact:true})).toHaveValue('Commercial fixture signer');
  await expect(signDialog.locator('input[type=date]')).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await signDialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(column(work,'Safety').locator('.commercial-card')).toHaveCount(1);
  assert.deepEqual(currentWork(),beforePreparation,'Cancelling a board move preserves the entire saved order');
  await dragWorkCard('In Progress');
  await signDialog.getByLabel('Name',{exact:true}).fill('Fixture safety preparer');
  await signDialog.getByLabel('Date',{exact:true}).fill('2026-11-11');
  await signDialog.getByRole('button',{name:'Sign and move',exact:true}).click();
  await expect(column(work,'In Progress').locator('.commercial-card')).toHaveCount(1);
  const prepared=currentWork();
  assert.equal(prepared.status,'In progress');
  assert.equal(prepared.fields.order.estimated_cost,'125.25');
  assert.equal(prepared.fields.order.prepared_by,'Fixture safety preparer');
  assert.equal(prepared.fields.order.prepared_date,'2026-11-11');
  assert.ok(prepared.fields.signatures.prepared_by.strokes.length);
  await workCard.locator('.project-title-button').click();
  // Exercise manual-pad cancellation without the automatic Settings signature.
  const savedInk=await page.evaluate(()=>{
    const key='ceasefire.takeoff-signature.v1.'+window.ClassifireAccess.user.id, ink=localStorage.getItem(key);
    localStorage.removeItem(key);return {key,ink};
  });
  try {
    await work.getByRole('button',{name:'Change Prepared by',exact:true}).click();
    await page.getByRole('dialog',{name:'Signatures',exact:true}).getByRole('button',{name:'Cancel',exact:true}).click();
  } finally {
    await page.evaluate(({key,ink})=>{if(ink!==null)localStorage.setItem(key,ink);},savedInk);
  }
  for(const panel of ['Linked Companies','Linked Contacts','Activity history','Notes','Files','Linked Quotes','Linked Purchase Orders']) await expect(work.locator('.commercial-side-panel summary').filter({hasText:panel})).toBeVisible();
  const startBounds=await work.getByLabel('Proposed start date',{exact:true}).boundingBox(), endBounds=await work.getByLabel('Proposed end date',{exact:true}).boundingBox();
  assert.ok(endBounds.x>startBounds.x && Math.abs(startBounds.y-endBounds.y)<2,'Proposed dates share a row within one column');
  await expandPanels(work,'Notes','Files');
  await work.getByRole('button',{name:'New note'}).click();
  const note=page.getByRole('dialog',{name:'Work Order note'});
  await note.getByLabel('Note title').fill('Site observation');
  await note.getByRole('textbox',{name:'Compose text'}).fill('Test the access route.');
  await note.getByRole('button',{name:'Done'}).click();
  await expect(work.locator('.commercial-note-card')).toContainText('Site observation');
  const inlineAttachments=work.locator('.commercial-work-cost-files');
  const attachmentLabel=inlineAttachments.getByText('Attachments',{exact:true});
  const addAttachment=inlineAttachments.getByRole('button',{name:'Add files',exact:true});
  await expect(attachmentLabel).toBeVisible();
  await expect(addAttachment).toHaveCSS('width','42px');
  await expect(addAttachment).toHaveCSS('height','42px');
  await expect(addAttachment).toHaveText('+');
  assert.ok((await attachmentLabel.boundingBox()).y < (await addAttachment.boundingBox()).y);
  const [fileChooser]=await Promise.all([page.waitForEvent('filechooser'),addAttachment.click()]);
  assert.ok(fileChooser.isMultiple());
  await fileChooser.setFiles({name:'qa-field-record.bin',mimeType:'application/octet-stream',buffer:Buffer.from('QA portable original')});
  await expect(inlineAttachments.locator('.commercial-attached-file')).toContainText('qa-field-record.bin');
  await checkTrashAlignment(inlineAttachments.getByRole('button',{name:'Remove qa-field-record.bin',exact:true}));
  await expect(work.locator('[data-order-field=start_date]')).toHaveAttribute('type','date');
  await expect(work.getByLabel('Status',{exact:true})).toHaveCount(0);
  await save(work);
  const assignedReference=await work.getByLabel('WO Reference',{exact:true}).inputValue();
  assert.match(assignedReference,/^WO-\d{2,}$/);
  await expect(cost).toHaveValue('125.25');
  await expect(work.getByLabel('WO Reference',{exact:true})).toHaveAttribute('readonly','');
  const workPdf=await download(work);
  const attachmentProof=execFileSync(process.env.CEASEFIRE_PYTHON||'python',['-c',
    'from pypdf import PdfReader; import sys; r=PdfReader(sys.argv[1]); assert r.attachments["qa-field-record.bin"][0]==b"QA portable original"; print(len(r.pages))',workPdf.path],{encoding:'utf8'});
  assert.ok(Number(attachmentProof)>1);
  await work.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Work Orders',exact:true}).click();
  await dragWorkCard('Review');
  await expect(work.locator('.commercial-message')).toHaveText('Choose a valid next status for this order.');
  await expect(signDialog).toHaveCount(0);
  await expect(column(work,'In Progress').locator('.commercial-card')).toHaveCount(1);
  assert.equal(currentWork().status,'In progress');
  assert.deepEqual(await work.locator('.commercial-card').first().locator('.commercial-card-info dt').allTextContents(),
    ['Client','Subject','Contact','Address','WO No.','Total','Updated']);
  await expect(work.locator('.commercial-card').first().getByText('Scheduled installation',{exact:true})).toBeVisible();
  await page.screenshot({path:path.join(output,'work-order-board.png'),fullPage:true});
  checks.push('work order edits, PDF and persisted Kanban status');
  await open('purchase-orders');
  const purchase=page.locator('#commercial-purchase-order-root');
  await purchase.getByRole('button',{name:'New Purchase Order',exact:true}).click();
  for(const label of ['Client','Client contact','Client phone','Client email']) await expect(purchase.getByLabel(label,{exact:true})).toHaveCount(0);
  await purchase.getByLabel('Linked Work Order',{exact:true}).selectOption({label:await purchase.getByLabel('Linked Work Order',{exact:true}).locator('option').nth(1).textContent()});
  await expect(purchase.getByLabel('Purchase Order No.',{exact:true})).toHaveValue('');
  await expect(purchase.getByLabel('Linked Work Order',{exact:true}).locator('option:checked')).toContainText(assignedReference);
  await expect(purchase.getByLabel('Purchase Order No.',{exact:true})).toHaveAttribute('readonly','');
  await expect(purchase.getByLabel('Document title',{exact:true})).toHaveCount(0);
  await purchase.getByLabel('Supplier company',{exact:true}).fill('Example supplier');
  await purchase.getByRole('button',{name:'Add line item',exact:true}).click();
  const catalog=await page.evaluate(async()=> (await fetch('/api/commercial/supplier-products?workspace='+window.CeasefireCertification.sessionId()).then(r=>r.json())).products);
  const supplierProduct=catalog.find(item=>Number(item.supplier_price) > 0 && Number(item.supplier_price) !== Number(Number(item.supplier_price).toFixed(2)) && catalog.filter(x=>x.label===item.label).length===1);
  assert.ok(supplierProduct);
  await purchase.getByLabel('Product / Service 1').fill(supplierProduct.label);
  const suggestion = page.locator('.commercial-pricing-popup:visible').getByRole('option').filter({hasText:supplierProduct.label}).first();
  await expect(suggestion.locator('small')).toHaveText(new Intl.NumberFormat('en-AU',{style:'currency',currency:'AUD'}).format(supplierProduct.supplier_price));
  await suggestion.click();
  const poPrice = purchase.locator('.commercial-lines tbody input[type=number]').nth(1);
  await expect(poPrice).toHaveValue(new Intl.NumberFormat('en-AU',{useGrouping:false,maximumFractionDigits:2}).format(supplierProduct.supplier_price));
  await poPrice.fill('78.047');
  await expect(poPrice).toHaveValue('78.05');
  await purchase.getByLabel('Comments 1').fill('Deliver to the site store.');
  await expect(purchase.getByRole('button',{name:'Remove line item'})).toBeVisible();
  await purchase.locator('.commercial-lines tbody input[type=number]').nth(0).fill('1');
  await purchase.locator('.commercial-lines tbody input[type=number]').nth(1).fill('-0.05');
  await expect(purchase.locator('.commercial-totals')).toContainText('-$0.06');
  await purchase.locator('.commercial-lines tbody input[type=number]').nth(0).fill('10');
  await purchase.locator('.commercial-lines tbody input[type=number]').nth(1).fill('25');
  await expect(purchase.locator('.commercial-totals')).toContainText('$275.00');
  await save(purchase);
  await expect(purchase.getByLabel('Purchase Order No.',{exact:true})).toHaveValue(/^PO-\d{2,}$/);
  await download(purchase);
  await purchase.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Purchase Orders',exact:true}).click();
  await expect(purchase.locator('.commercial-card .project-title-button')).toHaveText(/^PO-\d+: Example supplier$/);
  await expect(purchase.locator('.commercial-message')).not.toContainText(/Refreshing records|Loading records/);
  const purchaseCard = purchase.locator('.commercial-card');
  await purchaseCard.locator('summary').click();
  await purchaseCard.getByLabel('Move to', {exact:true}).selectOption('Requested');
  await signDialog.getByRole('button',{name:'Sign and move',exact:true}).click();
  await expect(column(purchase,'Requested').locator('.commercial-card')).toHaveCount(1);
  const requested=JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents.find(row=>row.kind==='purchase_order');
  assert.equal(requested.status,'Requested');
  assert.ok(requested.fields.signatures.requested_by.strokes.length);
  checks.push('purchase order supplier, items, GST and PDF');
  await open('quote');
  await quote.locator('.commercial-card .project-title-button').click();
  await download(quote);
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).click();
  await idle();
  const saved=JSON.parse(fs.readFileSync(info.project,'utf8'));
  assert.equal(saved.commercial_documents.documents.length,3);
  assert.ok(saved.documentation,'Generated PDFs are captured in portable Documentation');
  // Open a project saved by the previous release with an empty work order cost.
  const savedWork = saved.commercial_documents.documents.find(item=>item.kind==='work_order');
  savedWork.fields.order.quote_reference = saved.commercial_documents.documents.find(item=>item.id===savedWork.fields.order.quote_id).reference;
  delete savedWork.fields.work_tracking;
  const oldReference = [savedWork.fields.details.project_no, savedWork.fields.order.quote_reference, '01'].join('-');
  delete savedWork.reference;
  delete saved.commercial_documents.documents.find(item=>item.kind==='purchase_order').reference;
  savedWork.fields.order.estimated_cost = '';
  savedWork.fields.order.work_order_reference = oldReference;
  saved.commercial_documents.documents.find(item=>item.kind==='purchase_order').fields.order.work_order_reference = oldReference;
  fs.writeFileSync(info.project,JSON.stringify(saved));
  await page.reload();
  await idle();
  await clickProjectControl(page,'Load');
  await page.locator('#discard-dialog').getByRole('button',{name:'Load Project',exact:true}).click();
  await idle();
  await open('work-orders');
  await work.getByRole('button',{name:assignedReference+': '+savedWork.fields.details.client,exact:true}).click();
  await expect(work.getByLabel('WO Reference',{exact:true})).toHaveValue(assignedReference);
  await expect(cost).toHaveValue(displayedCost(originalTotal));
  await work.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Work Orders',exact:true}).click();
  checks.push('legacy saved work order opens with compact reference and its original issued quote total after a later issue');
  let releaseRefresh;
  const refreshGate=new Promise(resolve=>{releaseRefresh=resolve;});
  await page.route('**/api/commercial/register?*',async route=>{
    await refreshGate;
    await route.continue();
  },{times:1});
  await open('quote');
  await expect(quote.locator('.commercial-card .project-title-button')).toHaveText(/^Q-\d+: Example construction$/);
  const menu=quote.locator('.commercial-card-menu');
  const originalMenu=await menu.elementHandle();
  try { await menu.locator('summary').click(); } finally { releaseRefresh(); }
  await page.waitForFunction(original=>!original.isConnected,originalMenu);
  await originalMenu.dispose();
  await expect(menu).toHaveAttribute('open','');
  await menu.getByRole('button',{name:'Open',exact:true}).click();
  await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(2);
  assert.deepEqual(await displayedPrices(),expectedPrices);
  const restored=await page.evaluate(async()=>{const response=await fetch('/api/commercial/state?workspace='+window.CeasefireCertification.sessionId());return response.json();});
  assert.equal(restored.documents.length,3);
  assert.equal(restored.documents.find(document=>document.kind==='quote').fields.sources.length,2);
  checks.push('two named estimates, distinct linked prices, exact Full Schedule content from both estimates and project reload retain links and history');
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).click();
  // Two independently saved files may have the same portable document IDs.
  // Edit the second file from the register while the original remains active.
  const otherPath = path.join(info.directory, 'other-project.cf.json');
  const clone = structuredClone(saved);
  const clonedQuote = clone.commercial_documents.documents.find(document => document.kind === 'quote');
  clonedQuote.fields.title = 'Other project quote';
  const otherWork=clone.commercial_documents.documents.find(doc=>doc.kind==='work_order');
  otherWork.fields.title='Other site order';
  otherWork.status='OHS Docs';
  delete otherWork.fields.signatures.prepared_by;
  otherWork.fields.order.prepared_by='';
  otherWork.fields.order.prepared_date='';
  clone.commercial_documents.documents.find(doc=>doc.kind==='purchase_order').fields.title='Other purchase order';
  fs.writeFileSync(otherPath, JSON.stringify(clone));
  await open('quotes');
  await page.locator('#refresh-quotes').click();
  // Project rows show readable titles; relative filenames were intentionally
  // removed from this list. The two document owners and the empty replacement
  // Project created through the New popup are all real saved files.
  await expect(page.locator('#project-list .project-list-row')).toHaveCount(3);
  await open('quote');
  await expect(quote.locator('.commercial-card')).toHaveCount(2);
  await quote.getByLabel('Search documents',{exact:true}).fill('Other project quote');
  const otherCard = quote.locator('.commercial-card');
  await expect(otherCard).toHaveCount(1);
  await otherCard.locator('.project-title-button').click();
  await expect(quote.getByLabel('Linked Project',{exact:true})).toHaveValue(clone.estimate.project_no+': '+clone.estimate.client+'-'+clone.estimate.site_address.replace(/\s+/g,' '));
  await expect(quote.getByLabel('Linked Project',{exact:true})).toHaveAttribute('readonly','');
  await expect(quote.getByLabel('Quote No.',{exact:true})).toHaveValue(clonedQuote.reference);
  for (const label of ['Project number','Client']) await expect(quote.locator('.commercial-details').getByLabel(label,{exact:true})).toHaveAttribute('readonly','');
  await quote.locator('.commercial-estimate-picker summary').click();
  await quote.getByRole('button',{name:'Add custom row'}).click();
  const custom = quote.locator('.commercial-lines tbody tr').last();
  await custom.getByRole('combobox').fill('Custom commissioning');
  await custom.locator('input').first().fill('3');
  await custom.locator('input').last().fill('140.50');
  await expect(custom.locator('.commercial-line-total')).toHaveText('$421.50');
  await quote.getByRole('checkbox',{name:'Additional scope',exact:true}).uncheck();
  await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(2);
  await save(quote);
  const owner = () => JSON.parse(fs.readFileSync(otherPath,'utf8')).commercial_documents.documents;
  const ownerQuote = () => owner().find(doc=>doc.kind==='quote');
  await exerciseQuoteSound(page,quote,{initialStatus:ownerQuote().status,saveEndpoint:'/api/commercial/saved-save',title:'Other project quote'});
  checks.push('A saved peer Quote plays once per confirmed board acceptance, with editor saves and rejected moves silent');
  assert.equal(ownerQuote().fields.lines.at(-1).unit_price,'140.50');
  assert.equal(ownerQuote().fields.title,'Other project quote','Editing the saved copy keeps its historic title');
  assert.deepEqual(fs.readFileSync(second.path),retainedQuotePDF,'Editing the copy preserves the original issued PDF exactly');
  const issue = page.waitForResponse(response=>response.url().endsWith('/api/commercial/saved-issue'));
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Download PDF'}).click();
  const issueResponse = await issue;
  assert.equal(issueResponse.status(),200,await issueResponse.text());
  const otherReceipt = (await issueResponse.json()).result;
  await expectPdfNotice(quote.locator('.commercial-message'), otherReceipt);
  const otherPdf = otherReceipt.path;
  const archive = JSON.parse(fs.readFileSync(otherPath,'utf8')).documentation;
  const manifest = JSON.parse(fs.readFileSync(path.join(path.dirname(otherPath),archive.companion_folder,archive.manifest_sha256+'.json'),'utf8'));
  const revision = manifest.revisions.findLast(item=>item.kind==='commercial.quote' && item.logical_key===clonedQuote.id);
  assert.equal(revision.filename,otherReceipt.document.last_number.replace(' Rev ','-')+'.pdf');
  assert.equal(otherReceipt.filename,revision.filename);
  const otherText = execFileSync(process.env.CEASEFIRE_PYTHON || 'python',['-c','from pypdf import PdfReader; import sys; print(chr(10).join(p.extract_text() for p in PdfReader(sys.argv[1]).pages))',otherPdf],{encoding:'utf8'});
  assert.ok(otherText.includes('Custom commissioning'));
  assert.ok(otherText.includes('$421.50'));
  const otherTotal = await quoteTotal();
  await quote.locator('.commercial-lines tbody tr').last().locator('input').first().fill('4');
  await save(quote);
  assert.notEqual(await quoteTotal(),otherTotal);
  assert.equal(await page.evaluate(()=>window.CeasefireProject.context().project_path),info.project);
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).click();
  await otherCard.locator('summary').click();
  await otherCard.getByRole('button',{name:'Create WO'}).click();
  await expect(work.getByLabel('Linked Quote',{exact:true})).toHaveValue(clonedQuote.id);
  await expect(work.getByLabel('Description of works',{exact:true})).toHaveValue(/Custom commissioning/);
  await expect(cost).toHaveValue(displayedCost(otherTotal));
  await save(work);
  assert.ok(owner().some(doc=>doc.kind==='work_order' && doc.fields.order.quote_reference===ownerQuote().last_number
    && doc.fields.order.estimated_cost === otherTotal && /^WO-\d{2,}$/.test(doc.fields.order.work_order_reference)));
  assert.deepEqual(JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents,saved.commercial_documents.documents);
  checks.push('global register edits, prices, exports and creates a numbered work order in the correct saved file while another project is open');

  // Opening the directory with a fresh tab creates an empty active workspace.
  // Board actions must still address the saved file selected on the card.
  await page.reload(); await idle();
  assert.equal(await page.evaluate(()=>window.CeasefireProject.context().project_path), null);
  for(const [route,host,title,target,signer] of [
    ['work-orders',work,'Other site order','In progress','prepared_by'],
    ['purchase-orders',purchase,'Other purchase order','Cancelled','reviewed_by']
  ]){
    await open(route);
    await host.getByLabel('Search documents',{exact:true}).fill(title);
    const card=host.locator('.commercial-card');
    await expect(card).toHaveCount(1);
    await expect(card.locator('dl')).toContainText('Total');
    await card.locator('summary').click();
    await card.getByRole('combobox',{name:'Move to'}).selectOption(target);
    await expect(signDialog).toBeVisible();
    if(route==='work-orders') await expect(signDialog.getByLabel('Estimated cost (including GST)',{exact:true})).toHaveCount(0);
    if(route==='purchase-orders') await signDialog.getByLabel('Approval',{exact:true}).selectOption('Rejected');
    await signDialog.getByLabel('Name',{exact:true}).fill('Register signer');
    await signDialog.getByRole('button',{name:'Sign and move',exact:true}).click();
    await expect(host.locator(`.commercial-column[data-status="${target}"] .commercial-card`)).toHaveCount(1);
    const signedDocument=owner().find(d=>d.fields.title===title);
    assert.equal(signedDocument.status,target);
    if(route==='work-orders') assert.equal(signedDocument.fields.order.estimated_cost,originalTotal);
    assert.equal(signedDocument.fields.order[signer],'Register signer');
    assert.ok(signedDocument.fields.signatures[signer].strokes.length);
    assert.deepEqual(JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents,saved.commercial_documents.documents);
    assert.equal(await page.evaluate(()=>window.CeasefireProject.context().project_path),null);
    await card.locator('.project-title-button').click();
    const formTitle=host.getByLabel(route==='work-orders'?'Description of works':'Payment terms',{exact:true});
    await formTitle.fill('Unsaved text');
    await page.locator('nav [data-view="home"]').click();
    const prompt=page.locator('#discard-dialog');
    await prompt.getByRole('button',{name:'Cancel',exact:true}).click();
    await expect(formTitle).toHaveValue('Unsaved text');
    await expect(page.locator('#app-message')).toContainText('Save or discard the current commercial document edit');
    await page.locator('nav [data-view="home"]').click();
    await prompt.getByRole('button',{name:'Yes',exact:true}).click();
    await expect(page.locator('#view-home')).toBeVisible();
    assert.equal(owner().find(d=>d.fields.title===title).status,target);
  }
  checks.push('all three boards work with no open project, linked Work Orders and Purchase Orders move from their cards and retain drafts on cancel');
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,checks,files,errors},null,2));
  console.log(`PASS commercial documents. ${output}`);
})().catch(async error=>{console.error(error);console.error(logs);if(page)await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});process.exitCode=1;})
.finally(async()=>{await browser?.close();server.kill();});
