'use strict';
const {signQuoteBoardStep}=require('./quote_acceptance_audio.cjs');
// Explicit stage readiness on private native Project fixtures. No live user data.
const {chromium,expect:baseExpect}=require('@playwright/test');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createNewProject,openProjectSection}=require('./project_actions.cjs');
const expect=baseExpect.configure({timeout:30000}),root=path.resolve(__dirname,'../..');
const output=path.join(root,'.runtime/browser-qa','commercial-required-fields-'+Date.now());fs.mkdirSync(output,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'fixtures.py'),'--directory',output],{cwd:root,windowsHide:true});
let stdout='',logs='',browser,page,info;server.stderr.on('data',chunk=>logs+=chunk);
const ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error(logs||'Fixture timeout')),120000);server.once('error',reject);server.once('exit',code=>{clearTimeout(timer);reject(Error('Fixture exit '+code));});server.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.includes('\n')){clearTimeout(timer);resolve(JSON.parse(stdout.split('\n')[0]));}});});
const errors=[],posts=[],checks=[];
async function idle(){await page.waitForFunction(()=>window.CeasefireDesktop?.status()?.ready&&!window.CeasefireProject.hasPendingOperation()&&!document.querySelector('dialog[open],[aria-busy="true"],.commercial-editor-actions button:disabled'));}
async function model(){const workspace=await page.evaluate(()=>window.CeasefireCertification.sessionId());return(await page.request.get(new URL('/api/commercial/state?workspace='+workspace,page.url()).href)).json();}
async function saved(host){const pending=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/commercial/save'&&reply.request().method()==='POST');await host.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true}).click();const response=await pending;assert.equal(response.status(),200,await response.text());await idle();return (await model()).documents;}
async function downloadWork(host) {
  const response = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/commercial/issue' && reply.request().method() === 'POST');
  await host.locator('.commercial-editor-actions').getByRole('button',{name:'Download PDF',exact:true}).click();
  const result = await response;
  assert.equal(result.status(),200,await result.text());
  const receipt = await result.json();
  assert.equal(receipt.saved,true);
  assert.equal(fs.readFileSync(receipt.path).subarray(0,5).toString(),'%PDF-');
  await idle();
}
async function blocked(host,action,labels){const count=posts.length;await host.locator('.commercial-editor-actions').getByRole('button',{name:action,exact:true}).click();for(const label of labels)await expect(host.locator('.commercial-message')).toContainText(label);await idle();assert.equal(posts.length,count,'Preflight must block before any commercial Save/Issue POST');}
async function rich(host,key,text,collapse=false){const details=host.locator(`details.commercial-rich:has([data-required-path="${key}"])`);if(!await details.evaluate(element=>element.open))await details.locator('summary').click();await host.locator(`[data-required-path="${key}"]`).fill(text);if(collapse)await details.locator('summary').click();return details;}
(async()=>{
 info=await ready;assert.notEqual(info.port,8765);browser=await chromium.launch({headless:true});page=await browser.newPage({viewport:{width:1510,height:1000}});page.setDefaultTimeout(60000);
 page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{const route=new URL(request.url()).pathname;if(request.method()==='POST'&&/^\/api\/commercial\/(?:save|issue|saved-save|saved-issue)$/.test(route))posts.push(route);});
 await page.goto('http://127.0.0.1:'+info.port);await idle();await createNewProject(page,{client:'REQUIRED FIELD QA','site-address':'10 Synthetic Requirement Road'});
 await openProjectSection(page,'quote');const quote=page.locator('#commercial-quote-root');await quote.getByRole('button',{name:'New Quote',exact:true}).click();await idle();await expect(quote.getByLabel('Document title',{exact:true})).toHaveCount(0);
 await quote.locator('[data-rate-key="ordinary_time"]').fill('');await rich(quote,'allowances','',true);await rich(quote,'terms','',true);
 let documents=await saved(quote),document=documents.find(row=>row.kind==='quote');assert.equal(document.status,'Draft');assert.equal(document.fields.rate_schedule.rates.ordinary_time,'');for(const key of ['allowances','terms'])assert.equal(document.fields[key].replace(/<[^>]*>/g,'').replace(/&nbsp;/g,' ').trim(),'');checks.push('Incomplete Quote Draft including blank rate/Allowances/Terms saves without inventing field values');
 await expect(quote.getByLabel('Status',{exact:true})).toHaveCount(0);
 const card=quote.locator(`[data-document-id="${document.id}"]`), back=quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true});
 const boardReview=async()=>{
   await back.click();
   await card.dragTo(quote.locator('.commercial-column[data-status="Review"]'));
   await signQuoteBoardStep(page);
 };
 await boardReview();
 for(const label of ['Ordinary time','Allowances','Terms & Conditions'])await expect(quote.locator('.commercial-message')).toContainText(label);
 await expect(card.locator('..')).toHaveAttribute('data-status','Draft');await card.locator('.project-title-button').click();
 await blocked(quote,'Download PDF',['Ordinary time','Allowances','Terms & Conditions']);
 await quote.locator('[data-rate-key="ordinary_time"]').fill('0');await rich(quote,'allowances','N / A',true);await rich(quote,'terms','',true);await blocked(quote,'Download PDF',['Terms & Conditions']);
 const terms=quote.locator('[data-required-path="terms"]');await expect(terms).toBeFocused();await expect(quote.locator('details.commercial-rich:has([data-required-path="terms"])')).toHaveAttribute('open','');await terms.fill('Entered QA terms.');
 await saved(quote);await boardReview();await expect(card.locator('..')).toHaveAttribute('data-status','Review');await card.locator('.project-title-button').click();
 await rich(quote,'terms','',true);await blocked(quote,'Save',['Terms & Conditions']);await expect(terms).toBeFocused();await terms.fill('Entered QA terms.');
 documents=await saved(quote);document=documents.find(row=>row.kind==='quote');assert.equal(document.status,'Review');assert.equal(document.fields.rate_schedule.rates.ordinary_time,'0');checks.push('Board rejects an incomplete Review; editor Save and PDF enforce readiness, open missing Terms and accept a zero rate');
 const issue=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/commercial/issue'&&reply.request().method()==='POST');await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Download PDF',exact:true}).click();const issuedResponse=await issue;assert.equal(issuedResponse.status(),200,await issuedResponse.text());await idle();document=(await model()).documents.find(row=>row.kind==='quote');assert.ok(document.last_number);
 await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).click();await openProjectSection(page,'work-orders');const work=page.locator('#commercial-work-order-root');await work.getByRole('button',{name:'New Work Order',exact:true}).click();await idle();await expect(work.getByLabel('Document title',{exact:true})).toHaveCount(0);const link=work.getByLabel('Linked Quote',{exact:true});
 await link.selectOption('');
 let order=(await saved(work)).find(row=>row.kind==='work_order');
 const number=order.reference;
 assert.ok(number);assert.equal(order.status,'Draft');assert.equal(order.fields.order.quote_id,'');
 await downloadWork(work);
 await expect(link).toBeEnabled();
 await link.selectOption(document.id);
 const cost=work.getByLabel('Estimated cost (including GST)',{exact:true});
 await expect(cost).not.toHaveValue('');
 await cost.fill('1,540,532.68');await cost.blur();
 await expect(cost).toHaveValue('1,540,532.68');
 assert.equal((await saved(work)).find(row=>row.kind==='work_order').fields.order.estimated_cost,'1540532.68');
 await expect(cost).toHaveValue('1,540,532.68');
 await cost.fill('');
 await expect(work.getByLabel('Status',{exact:true})).toHaveCount(0);
 order=(await saved(work)).find(row=>row.kind==='work_order');
 assert.equal(order.status,'Draft');assert.equal(order.reference,number);assert.equal(order.fields.order.quote_id,document.id);
 await expect(link).toBeDisabled();
 assert.equal(order.fields.order.estimated_cost,'');assert.equal(order.fields.estimated_cost_cleared,true);
 await downloadWork(work);await expect(cost).toHaveValue('');
 assert.equal((await model()).documents.find(row=>row.id===order.id).fields.order.estimated_cost,'');
 assert.equal(order.fields.order.start_date,'');assert.equal(order.fields.order.urgency,'');
 checks.push('An incomplete Work Order saves and downloads, then links to the issued Quote without changing its number');
 await work.getByLabel('Proposed start date',{exact:true}).fill('2026-12-10');await work.getByLabel('Category / urgency',{exact:true}).selectOption('High Priority');await work.getByLabel('Description of works',{exact:true}).fill('Synthetic installation work');await work.getByLabel('Estimated cost (including GST)',{exact:true}).fill('0');
 const profile=await(await page.request.get(new URL('/api/certifications/defaults',page.url()).href)).json();const person=await page.request.post(new URL('/api/certifications/defaults',page.url()).href,{data:{expected_version:profile.version,fields:{...profile.fields,name:'QA Review Signer'}}});assert.equal(person.status(),200);
 await page.evaluate(()=>{window.ClassifirePersonalSignature={...window.ClassifirePersonalSignature,choose:async()=>({version:1,ratio:3,strokes:[[[.1,.2],[.7,.8]]]})};});
 await work.getByRole('button',{name:'Sign Requested by',exact:true}).click();await idle();await expect(work.getByLabel('Requested by name',{exact:true})).toHaveValue('QA Review Signer');await expect(work.locator('[data-order-field="details_date"]')).toHaveValue(/\d{4}-\d{2}-\d{2}/);
 documents=await saved(work);order=documents.find(row=>row.kind==='work_order');assert.equal(order.status,'Review');assert.equal(order.fields.order.estimated_cost,'0');assert.ok(order.fields.signatures.details_by);checks.push('Work Order Review requires base data and the details vector signature/name/date; signing copies current Settings and zero cost remains valid');
 const sign=async(label,stage)=>{
   await work.getByRole('button',{name:'Sign '+label,exact:true}).click();
   await idle();await expect.poll(async()=>(await model()).documents.find(row=>row.id===order.id)?.status).toBe(stage);
 };
 await work.getByLabel('Approval',{exact:true}).selectOption('Approved');
 await sign('Reviewed by','OHS Docs');
 await sign('Prepared by','In progress');
 await expect(work.getByRole('heading',{name:'Client approval',exact:true})).toHaveCount(0);
 await work.getByLabel('Description of works',{exact:true}).fill('');
 order=(await saved(work)).find(row=>row.kind==='work_order');
 assert.equal(order.fields.order.description,'');assert.equal(order.status,'In progress');
 // Start editing just before the exported PDF's background project save captures the form.
 await page.waitForFunction(()=>!window.CeasefireDownloads.hasPendingOperation());
 await page.evaluate(()=>{
   const project=window.CeasefireProject, save=project.saveAfterDownload;
   project.saveAfterDownload=async target=>{
     project.saveAfterDownload=save;
     await new Promise(resolve=>{window.resumeRequiredFieldsProjectSave=resolve;});
     return save(target);
   };
 });
 await downloadWork(work);
 const startDate=work.getByLabel('Proposed start date',{exact:true});
 await page.waitForFunction(()=>typeof window.resumeRequiredFieldsProjectSave==='function');
 await startDate.focus();
 const textDate=await startDate.evaluate(input=>input.type==='text');
 if(textDate)await page.keyboard.press('ControlOrMeta+a');
 await page.evaluate(()=>window.resumeRequiredFieldsProjectSave());
 await page.waitForFunction(()=>!window.CeasefireDownloads.hasPendingOperation());
 await expect(startDate).toBeFocused();
 const persisted=(await model()).documents.find(row=>row.id===order.id);assert.equal(persisted.status,'In progress');assert.equal(persisted.fields.signatures.progress_by,undefined);
 checks.push('Save and PDF preserve the signed stage and blank fields without manufacturing a progress signature');
 if(textDate)await page.keyboard.press('Delete');else await startDate.fill('');
 await expect(startDate).toHaveValue('');
 await work.getByRole('button',{name:'Clear Prepared by',exact:true}).click();
 await page.getByRole('dialog',{name:'Clear section and later sections?',exact:true}).getByRole('button',{name:'Clear section',exact:true}).click();
 await idle();
 await saved(work);await downloadWork(work);
 await work.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Work Orders',exact:true}).click();
 const column=work.locator('.commercial-column').filter({has:page.getByRole('heading',{name:'Safety',exact:true})});
 await column.getByRole('button',{name:new RegExp(number)}).first().click();
 assert.equal((await model()).documents.find(row=>row.id===order.id).status,'OHS Docs');
 await expect(work.getByLabel('Prepared by name',{exact:true})).toHaveValue('');
 await expect(work.getByLabel('Proposed start date',{exact:true})).toHaveValue('');
 checks.push('Clearing the Safety signature while other fields are blank survives Save, PDF, and reopening from its board column');
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,checks,posts,errors},null,2));console.log('PASS commercial required fields: '+output);
})().catch(async error=>{console.error(error);console.error(logs);if(page){console.error(await page.locator('.commercial-message').allTextContents().catch(()=>[]));await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});}process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
