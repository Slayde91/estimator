const {expandPanels,checkLinkedRecordAppearance}=require('./record_disclosures.cjs');
const {expectPdfNotice}=require('./pdf_notice.cjs');
const {chromium,expect:baseExpect}=require('@playwright/test');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {openCurrentProjectDetails,openProjectSection,fillProjectDetails,clickProjectControl}=require('./project_actions.cjs');
const expect=baseExpect.configure({timeout:30000}),root=path.resolve(__dirname,'../..');
const output=path.join(root,'.runtime/browser-qa',`commercial-project-workflows-${Date.now()}`);fs.mkdirSync(output,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'fixtures.py'),'--directory',output],{cwd:root,windowsHide:true});
let logs='',browser,page;server.stderr.on('data',value=>logs+=value);
const ready=new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error(logs||'Fixture timeout')),120000);
  server.stdout.on('data',value=>{text+=value;if(text.includes('\n')){clearTimeout(timer);resolve(JSON.parse(text.split('\n')[0]));}});
  server.once('error',reject);server.once('exit',code=>{clearTimeout(timer);reject(Error('Fixture exited '+code));});});
const {observeQuoteSound,exerciseQuoteSound,signQuoteBoardStep}=require('./quote_acceptance_audio.cjs');
const errors=[],checks=[],writes=[];
async function idle(){await page.waitForFunction(()=>{const value=window.CeasefireDesktop?.status();return value?.ready&&!value.busy;});}
async function save(host){await host.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true}).click();await expect(host.locator('.commercial-message')).toContainText('Document saved.');await idle();}
async function state(){const id=await page.evaluate(()=>window.CeasefireCertification.sessionId());return (await page.request.get(new URL('/api/commercial/state?workspace='+id,page.url()).href)).json();}
(async()=>{
  const info=await ready;browser=await chromium.launch({headless:true});page=await browser.newPage({viewport:{width:1600,height:1000}});page.setDefaultTimeout(60000);
  await observeQuoteSound(page);
  page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{
    const path=new URL(request.url()).pathname;
    // Navigation persists its resume location independently of commercial actions.
    if(request.method()==='POST'&&path!=='/api/dashboards/resume')writes.push({path,body:request.postDataJSON()});
  });
  await page.goto(`http://127.0.0.1:${info.port}/`);await idle();
  for(const [section,name] of [['quote','Quote'],['work-orders','Work Order'],['purchase-orders','Purchase Order']]){
    await openProjectSection(page,section);const before=writes.length;
    await page.getByRole('button',{name:'New '+name,exact:true}).click();
    await expect(page.locator('#app-message')).toContainText('Create or load a project before creating documents.');
    assert.deepEqual(writes.slice(before).map(write=>write.path),[],'Blocked creation makes no document/default POST request');
    await expect(page.locator('.commercial-editor')).toHaveCount(0);
  }
  checks.push('all commercial New actions notify without creating drafts or making mutation/default requests when no project exists');
  await fillProjectDetails(page,{client:'Procurement receiver','site-address':'17 Procurement Road'});
  await openProjectSection(page,'quotes');await openCurrentProjectDetails(page);
  for(const [id,value] of Object.entries({'project-pane-contact-name':'Project Contact','project-pane-contact-phone':'0400 123 456',
    'project-pane-contact-email':'project-contact@example.test','project-pane-billing-address':'Billing floor 2\nSynthetic company office','project-pane-abn-acn':'ABN 12 345'}))await page.locator('#'+id).fill(value);
  await page.locator('#project-details-close').click();
  const projectSave=page.waitForResponse(response=>response.url().endsWith('/api/project/save-as'));
  await clickProjectControl(page,'Save');assert.equal((await projectSave).status(),200);await idle();
  await openProjectSection(page,'quote');const quote=page.locator('#commercial-quote-root'),card=quote.locator('.commercial-card');
  await quote.getByRole('button',{name:'New Quote',exact:true}).click();await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(1);
  const projectTabs=await page.locator('#project-pages').evaluate(nav=>[nav,...nav.children].map(control=>control.getBoundingClientRect().height));
  assert.deepEqual(projectTabs,[42,42,42,42,42,42,42],'The project strip and all six tabs stay 42px high inside the Quote editor');
  await quote.locator('.commercial-editor-footer').getByRole('button',{name:'Create WO',exact:true}).click();
  await expect(quote.locator('.commercial-message')).toHaveText('Save this Quote before creating a Work Order.');
  assert.equal((await state()).documents.filter(doc=>doc.kind==='work_order').length,0);
  await expect(quote.getByLabel('Site address',{exact:true})).toHaveValue('17 Procurement Road');
  await expect(quote.getByLabel('Site address',{exact:true})).not.toBeEditable();
  const identityBoxes=await Promise.all(['Document date','Linked Project','Client','Client contact'].map(label=>quote.locator('.commercial-details').getByLabel(label,{exact:true}).boundingBox()));
  assert.ok(Math.abs(identityBoxes[0].y-identityBoxes[1].y)<2 && identityBoxes[1].x>identityBoxes[0].x);
  assert.ok(identityBoxes[2].y>identityBoxes[0].y && Math.abs(identityBoxes[2].y-identityBoxes[3].y)<2);
  for(const [label,value] of [['Client','Procurement receiver'],['Client contact','Project Contact'],['Client phone','0400 123 456'],
    ['Client email','project-contact@example.test']]){
    const projectField=quote.locator('.commercial-details').getByLabel(label,{exact:true});
    await expect(projectField).toHaveValue(value);await expect(projectField).toHaveAttribute('readonly','');
  }
  assert.equal(await quote.getByLabel('Document date',{exact:true}).getAttribute('readonly'),null);
  await expect(quote.locator('.commercial-sidebar').first()).toContainText('Billing floor 2');await expect(quote.locator('.commercial-sidebar').first()).toContainText('ABN 12 345');
  checks.push('Quote Project identity/contact fields follow all saved Project values and are readonly; Document date stays editable and Company pane uses Project billing/ABN');
  await quote.getByLabel('Introduction',{exact:true}).fill('Procurement source quote');
  await quote.locator('.commercial-estimate-picker summary').click();
  const add=quote.getByRole('button',{name:'Add custom row',exact:true});
  for(const token of ['button','primary','icon-only','penetration-new-item-action'])assert.ok((await add.getAttribute('class')).split(/\s+/).includes(token));
  await expect(add.locator('.button-symbol')).toHaveText('+');await add.click();await expect(quote.locator('.commercial-lines tbody tr')).toHaveCount(2);
  await quote.getByRole('button',{name:'Remove row',exact:true}).click();
  for(const action of ['Save','Download PDF']){
    const beforeCapture=writes.length,editorVersion=await page.evaluate(()=>JSON.parse(window.CeasefireCommercial.projectFingerprint()).editor.version);
    await page.evaluate(()=>{
      window.__qaOriginalCapture=window.CeasefireEstimates.capture;
      window.CeasefireEstimates.capture=async(...args)=>{
        const result=await window.__qaOriginalCapture(...args);window.__qaCaptureDetails=window.CeasefireProject.details;
        window.CeasefireProject.details=()=>({...window.__qaCaptureDetails(),contact_name:'Changed during async estimate capture'});
        return result;
      };
    });
    await quote.locator('.commercial-editor-actions').getByRole('button',{name:action,exact:true}).click();
    await expect(quote.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true})).toBeEnabled();
    await expect(quote.locator('.commercial-message')).toHaveText('The Project details changed while saving. Reopen this document to use the current Project details.');
    assert.equal(writes.slice(beforeCapture).filter(write=>['/api/commercial/save','/api/commercial/issue'].includes(write.path)).length,0,action+' rejects changed Project data before saving or issuing');
    assert.equal(await page.evaluate(()=>JSON.parse(window.CeasefireCommercial.projectFingerprint()).editor.version),editorVersion);
    await expect(quote.getByLabel('Introduction',{exact:true})).toHaveValue('Procurement source quote');
    await page.evaluate(()=>{window.CeasefireEstimates.capture=window.__qaOriginalCapture;window.CeasefireProject.details=window.__qaCaptureDetails;delete window.__qaOriginalCapture;delete window.__qaCaptureDetails;});
  }
  checks.push('Save and Download capture Project ownership before asynchronous estimate capture; changes during capture make no Save/Issue request and preserve the document draft');
  // Give the Quote a different recipient so a Work Order falling back to the
  // Project would fail this check even though the original Quote defaults passed.
  async function addParty(kind,fields) {
    const url=new URL('/api/contacts/',page.url()).href;
    const directory=await (await page.request.get(url+'directory')).json();
    const response=await page.request.post(url+kind,{data:{version:directory.version,fields}});
    assert.equal(response.status(),200,await response.text());
  }
  await addParty('accounts',{company:'Quoted Company'});
  await addParty('contacts',{company:'Quoted Company',name:'Quoted Person',phone:'555',email:'quoted@example.test'});
  await expandPanels(quote,'Linked Companies','Linked Contacts');
  const recipient=quote.locator('.commercial-sidebar').first();
  for(const [label,value] of [['Company','Quoted Company'],['Name','Quoted Person']]){
    await recipient.getByRole('combobox',{name:label,exact:true}).fill(value);
    await recipient.getByRole('option',{name:value,exact:true}).click();
  }
  await save(quote);
  assert.equal((await page.evaluate(()=>window.CeasefireProject.details())).contact_name,'Project Contact');
  const beforeStageSave=writes.filter(write=>write.path==='/api/project/save').length;
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).click();
  await card.locator('summary').click();
  await card.getByLabel('Move to').selectOption('Review');
  await signQuoteBoardStep(page);
  await expect(card.locator('..')).toHaveAttribute('data-status','Review');
  await expect.poll(()=>JSON.parse(fs.readFileSync(info.project)).project_status).toBe('Quote');
  assert.equal(await page.evaluate(()=>window.CeasefireProject.projectPaneSnapshot().file.project_status),'Quote');
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  assert.equal(writes.filter(write=>write.path==='/api/project/save').length,beforeStageSave+1);
  checks.push('Moving a Quote on its board updates the owning project file and its current board metadata');
  await card.locator('.project-title-button').click();
  await exerciseQuoteSound(page,quote,{initialStatus:'Review',saveEndpoint:'/api/commercial/save'});
  checks.push('Confirmed board acceptance plays the supplied MP3 once per transition by menu or drag; mute, rejected writes, opening and ordinary saves stay silent');
  const issue=page.waitForResponse(response=>response.url().endsWith('/api/commercial/issue'));
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Download PDF',exact:true}).click();
  const issueReply=await issue;
  assert.equal(issueReply.status(),200);
  await expectPdfNotice(quote.locator('.commercial-message'), await issueReply.json());
  await idle();
  const sourceQuote=(await state()).documents.find(doc=>doc.kind==='quote');
  async function deferWorkOrderDefaults(){
    let resolveHeld,held;const ready=new Promise(resolve=>resolveHeld=resolve);
    await page.route('**/api/commercial/defaults',async route=>{
      if(route.request().postDataJSON()?.kind!=='work_order'){await route.continue();return;}
      const response=await route.fetch();held={route,response};resolveHeld();
    });
    return {ready,async reject(){await held.route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Synthetic Work Order defaults failure.'})});await page.unroute('**/api/commercial/defaults');}};
  }
  let deferred=await deferWorkOrderDefaults(),intentWrites=writes.length;
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Create WO',exact:true}).click();await deferred.ready;
  for(const toolbar of ['.commercial-editor-actions','.commercial-editor-footer']){
    for(const label of ['Create WO','Save','Back to Quotes'])await expect(quote.locator(toolbar).getByRole('button',{name:label,exact:true})).toBeDisabled();
  }
  await expect(quote.getByLabel('Introduction',{exact:true})).toBeDisabled();
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Create WO',exact:true}).evaluate(button=>{button.click();button.click();});
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).evaluate(button=>button.click());
  await page.evaluate(()=>window.CeasefireCommercial.activate('work_order'));
  await expect(quote.getByLabel('Introduction',{exact:true})).toHaveValue('Procurement source quote');
  assert.equal(writes.slice(intentWrites).filter(write=>write.path==='/api/commercial/defaults'&&write.body.kind==='work_order').length,1);
  await deferred.reject();await expect(quote.locator('.commercial-message')).toHaveText('Synthetic Work Order defaults failure.');
  await expect(quote.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true})).toBeEnabled();await expect(quote.getByLabel('Introduction',{exact:true})).toBeEnabled();
  await expect(quote.getByLabel('Introduction',{exact:true})).toHaveValue('Procurement source quote');assert.equal((await state()).documents.filter(doc=>doc.kind==='work_order').length,0);
  checks.push('Deferred toolbar Create WO holds its editor and disables editing/Back; repeated clicks/navigation make one defaults request, rejection preserves entered text and releases controls');
  // A second real saved Quote makes the board ownership check meaningful.
  const workspace=await page.evaluate(()=>window.CeasefireCertification.sessionId());
  const capturedForOther=await page.evaluate(()=>window.CeasefireEstimates.capture({readOnly:true,commercial:true}));
  const otherQuoteFields={...sourceQuote.fields,introduction:'Another saved Quote',signatures:{},
    order:{...sourceQuote.fields.order,quoted_by:'',quoted_date:'',reviewed_by:'',review_date:''}};
  const otherQuoteResponse=await page.request.post(new URL('/api/commercial/save',page.url()).href,{data:{...capturedForOther,workspace_id:workspace,id:require('node:crypto').randomUUID(),version:0,kind:'quote',status:'Draft',fields:otherQuoteFields}});
  assert.equal(otherQuoteResponse.status(),200,await otherQuoteResponse.text());const otherQuote=await otherQuoteResponse.json();
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Refresh Records',exact:true}).click();
  const peerQuotes=quote.locator('details').filter({has:page.locator('summary').filter({hasText:'Linked Quotes (1)'})});
  await expandPanels(quote,'Linked Quotes');
  await expect(peerQuotes.getByRole('button')).toHaveCount(1);await expect(peerQuotes.getByRole('button')).toContainText(otherQuote.reference);
  await peerQuotes.getByRole('button').click();
  await expect(quote.getByLabel('Introduction',{exact:true})).toHaveValue('Another saved Quote');
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).click();await page.evaluate(()=>window.CeasefireCommercial.activate('quote'));
  const sourceCard=quote.locator(`[data-document-id="${sourceQuote.id}"]`),otherCard=quote.locator(`[data-document-id="${otherQuote.id}"]`);
  await expect(otherCard).toBeVisible();deferred=await deferWorkOrderDefaults();intentWrites=writes.length;
  await sourceCard.locator('.commercial-card-menu>summary').click();await sourceCard.getByRole('button',{name:'Create WO',exact:true}).click();await deferred.ready;
  await otherCard.locator('.project-title-button').click();await sourceCard.locator('.commercial-menu-options button').filter({hasText:/^Create WO$/}).evaluate(button=>button.click());
  await expect(quote.locator('.commercial-editor')).toHaveCount(0);assert.equal(writes.slice(intentWrites).filter(write=>write.path==='/api/commercial/defaults'&&write.body.kind==='work_order').length,1);
  await deferred.reject();await expect(quote.locator('.commercial-message')).toHaveText('Synthetic Work Order defaults failure.');
  assert.equal((await state()).documents.filter(doc=>doc.kind==='work_order').length,0);
  const deleted=await page.request.post(new URL('/api/commercial/delete',page.url()).href,{data:{workspace_id:workspace,id:otherQuote.id,version:otherQuote.version}});assert.equal(deleted.status(),200,await deleted.text());
  await page.evaluate(()=>window.CeasefireCommercial.activate('quote'));await quote.locator(`[data-document-id="${sourceQuote.id}"] .project-title-button`).click();
  await expect(quote.getByLabel('Introduction',{exact:true})).toHaveValue('Procurement source quote');
  checks.push('Deferred board Create WO reserves the original Quote; another saved Quote and repeated derivation cannot steal the target; failed read creates no Work Order');
  await quote.locator('.commercial-editor-footer').getByRole('button',{name:'Create WO',exact:true}).click();
  const work=page.locator('#commercial-work-order-root');await expect(work.locator('.commercial-editor-actions').getByRole('button',{name:'Create PO',exact:true})).toBeVisible();
  await expect(work.getByLabel('Linked Quote',{exact:true})).toHaveValue(sourceQuote.id);
  await expect(work.getByLabel('Client',{exact:true})).toHaveValue('Quoted Company');await expect(work.getByLabel('Client contact',{exact:true})).toHaveValue('Quoted Person');await expect(work.getByLabel('Client email',{exact:true})).toHaveValue('quoted@example.test');
  await expect(work.getByLabel('Document title',{exact:true})).toHaveCount(0);
  await work.getByLabel('Description of works',{exact:true}).fill('Manual works description');await work.getByLabel('Estimated cost (including GST)',{exact:true}).fill('987');
  let before=writes.length;await work.locator('.commercial-editor-actions').getByRole('button',{name:'Create PO',exact:true}).click();
  await expect(work.locator('.commercial-message')).toHaveText('Save this Work Order before creating the linked document.');assert.equal(writes.length,before);
  await expect(work.getByLabel('Description of works',{exact:true})).toHaveValue('Manual works description');await save(work);
  const firstWork=(await state()).documents.find(doc=>doc.kind==='work_order'),workTitle=firstWork.reference+': '+firstWork.fields.details.client;assert.ok(firstWork.reference);assert.equal(firstWork.last_number,'');
  await work.getByLabel('Description of works',{exact:true}).fill('Uncommitted manual works change');before=writes.length;
  await work.locator('.commercial-editor-actions').getByRole('button',{name:'Create PO',exact:true}).click();await expect(work.locator('.commercial-message')).toHaveText('Save this Work Order before creating the linked document.');assert.equal(writes.length,before);
  await expect(work.getByLabel('Description of works',{exact:true})).toHaveValue('Uncommitted manual works change');
  assert.equal((await state()).documents.filter(doc=>doc.kind==='purchase_order').length,0);
  await save(work);
  const stale=(await state()).documents.find(doc=>doc.kind==='work_order');
  const externalFields=JSON.parse(JSON.stringify(stale.fields));externalFields.order.description='A newer saved Work Order scope';
  externalFields.lines=[{estimate_id:'',description:'Copied supplier equipment',quantity:'3',unit_price:'800',size:'Large',comments:'Manual procurement instruction'}];
  const external=await page.request.post(new URL('/api/commercial/save',page.url()).href,{data:{workspace_id:await page.evaluate(()=>window.CeasefireCertification.sessionId()),
    id:stale.id,version:stale.version,kind:stale.kind,status:stale.status,fields:externalFields}});assert.equal(external.status(),200);
  const staleRequest=page.waitForResponse(response=>response.url().endsWith('/api/commercial/purchase-order-defaults'));
  await work.locator('.commercial-editor-actions').getByRole('button',{name:'Create PO',exact:true}).click();assert.equal((await staleRequest).status(),409);
  await expect(work.locator('.commercial-message')).toContainText('changed');await expect(work.getByLabel('Description of works',{exact:true})).toHaveValue('Uncommitted manual works change');
  assert.equal((await state()).documents.filter(doc=>doc.kind==='purchase_order').length,0);
  await work.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Work Orders',exact:true}).click();await openProjectSection(page,'quote');await openProjectSection(page,'work-orders');
  await work.getByRole('button',{name:workTitle,exact:true}).click();
  const source=(await state()).documents.find(doc=>doc.kind==='work_order'),sourceFile=fs.readFileSync(info.project,'utf8');
  const poDefaults=page.waitForResponse(response=>response.url().endsWith('/api/commercial/purchase-order-defaults'));
  await work.locator('.commercial-editor-footer').getByRole('button',{name:'Create PO',exact:true}).click();assert.equal((await poDefaults).status(),200);
  const purchase=page.locator('#commercial-purchase-order-root');await expect(purchase.getByLabel('Linked Work Order',{exact:true})).toHaveValue(source.id);
  await expect(purchase.locator('.commercial-work-layout>.commercial-sidebar')).toHaveCount(2);
  for(const title of ['Notes (0)','Files (0)','Linked Work Orders (1)','Linked Quotes (1)'])await expect(purchase.locator('.commercial-sidebar summary').filter({hasText:title})).toHaveCount(1);
  await expandPanels(purchase, 'Linked Work Orders');
  const linkedWork = purchase.locator('details').filter({has:page.locator('summary').filter({hasText:'Linked Work Orders (1)'})}).getByRole('button');
  await expect(linkedWork).toHaveText(source.reference + ': ' + source.fields.details.client + '-' + source.fields.details.site_address);
  await checkLinkedRecordAppearance(linkedWork);
  await expect(purchase.locator('.commercial-sidebar').first().locator('summary')).toHaveText([/^Linked Companies \(\d+\)$/, /^Linked Contacts \(\d+\)$/, /^Linked Projects/,/^Linked Quotes/,/^Linked Work Orders/,/^Linked Purchase Orders/,/^Linked Invoices/]);
  const purchaseAddress=purchase.locator('.commercial-details [data-project-detail=site_address]');
  await expect(purchaseAddress).toHaveValue('17 Procurement Road');await expect(purchaseAddress).not.toBeEditable();
  await expect(purchase.getByRole('combobox',{name:'Site contact',exact:true})).toHaveValue('');
  await expect(purchase.getByLabel('Site contact number',{exact:true})).toHaveValue('');
  await expect(purchase.getByLabel('Ship to address',{exact:true})).toHaveValue('17 Procurement Road');
  const supplierGroup=purchase.getByRole('group',{name:'Supplier details',exact:true});
  for(const label of ['Supplier company','Payment terms','Supplier contact','Supplier email'])await expect(supplierGroup.getByLabel(label,{exact:true})).toBeVisible();
  const siteGroup=purchase.getByRole('group',{name:'Site contact',exact:true});
  for(const label of ['Site contact','Site contact number'])await expect(siteGroup.getByLabel(label,{exact:true})).toBeVisible();
  const followGroup=purchase.getByRole('group',{name:'Follow-up',exact:true});
  await expect(followGroup.locator('.follow-up-add')).toBeVisible();
  const deliveryGroup=purchase.getByRole('group',{name:'Delivery details',exact:true});
  const deliveryChoice=deliveryGroup.getByLabel('Delivery or pickup',{exact:true});
  await expect(deliveryGroup.getByLabel('Ship to address',{exact:true})).toBeVisible();
  await deliveryChoice.selectOption('Delivery');await expect(deliveryGroup.getByLabel('Delivery time',{exact:true})).toBeVisible();
  await deliveryChoice.selectOption('Pickup');await expect(deliveryGroup.getByLabel('Delivery time',{exact:true})).toBeHidden();
  await deliveryChoice.selectOption('');
  await expect(purchase.locator('.commercial-purchase-information > .field').getByLabel('Type of expense',{exact:true})).toBeVisible();
  for(const label of ['Supplier company','Supplier email','Supplier contact','Payment terms','Requested by name'])await expect(purchase.getByLabel(label,{exact:true})).toHaveValue('');
  await expect(purchase.getByLabel('Purchase Order No.',{exact:true})).toHaveValue('');
  assert.equal(fs.readFileSync(info.project,'utf8'),sourceFile,'Creating the PO draft leaves the source project file unchanged');
  assert.deepEqual((await state()).documents.find(doc=>doc.id===source.id),source);assert.equal((await state()).documents.filter(doc=>doc.kind==='purchase_order').length,0);
  const information=purchase.locator('.commercial-order-fields').filter({has:page.getByRole('heading',{name:'Purchase order information',exact:true})});
  assert.equal(await information.evaluate(section=>section.nextElementSibling.className),'commercial-lines');
  const expense=purchase.getByLabel('Type of expense',{exact:true});assert.equal(await expense.evaluate(control=>control.tagName),'SELECT');
  await expect(expense.locator('option')).toHaveText(['','Labour','Materials','Services','Hire','Other']);await expense.selectOption('Hire');
  const sections=purchase.locator('.commercial-order-fields');
  for(const width of [1915,1011]){
    await page.setViewportSize({width,height:1000});
    const requestBox=await purchase.locator('.commercial-purchase-request').boundingBox(),totalBox=await purchase.locator('.commercial-totals').boundingBox();
    assert.ok(Math.abs(requestBox.y-totalBox.y)<2 && requestBox.x+requestBox.width<=totalBox.x,'Request signature remains left of totals in the same row');
    const projectBox=await purchase.getByLabel('Project number',{exact:true}).boundingBox(),linkedBox=await purchase.getByLabel('Linked Work Order',{exact:true}).boundingBox();
    assert.ok(projectBox.x<linkedBox.x && Math.abs(projectBox.y-linkedBox.y)<2,'Project number precedes Linked Work Order');
  }
  await page.setViewportSize({width:1600,height:1000});
  await expect(sections.locator('h2')).toHaveText(['Purchase order information','Request','Approval','Sent by','Procurement verification']);
  for(const [title,fields] of [['Request',['requested_by','requested_date']],['Approval',['approval','rejection_reason','reviewed_by','review_date']],['Sent by',['sent_by','sent_date']],['Procurement verification',['verification','verified_by','verified_date']]]) {
    const section=sections.filter({has:page.locator('h2').filter({hasText:new RegExp('^'+title+'$')})});
    if(title==='Request')await expect(section).toBeVisible();else await expect(section).toBeHidden();
    assert.deepEqual(await section.locator('[data-order-field]').evaluateAll(controls=>controls.map(control=>control.dataset.orderField)),fields);
  }
  const item=purchase.locator('.commercial-lines tbody tr');await expect(item).toHaveCount(1);
  await expect(item.locator('.commercial-line-description')).toHaveValue('Copied supplier equipment');await expect(item.locator('input[type="number"]').first()).toHaveValue('3');
  await expect(item.locator('input[type="number"]').last()).toHaveValue('0');await expect(purchase.locator('.commercial-message')).toContainText('Enter supplier prices');
  await item.locator('input[type="number"]').last().fill('25');await expect(item.locator('.commercial-line-total')).toHaveText('$75.00');
  for(const width of [1600,390]){await page.setViewportSize({width,height:1000});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:path.join(output,`purchase-draft-${width}.png`),fullPage:true});}
  await page.setViewportSize({width:1600,height:1000});
  await purchase.getByRole('combobox',{name:'Site contact',exact:true}).fill('Chosen delivery contact');
  await purchase.getByLabel('Site contact number',{exact:true}).fill('0412 000 123');
  await save(purchase);
  const persisted=await state(),po=persisted.documents.find(doc=>doc.kind==='purchase_order');assert.equal(po.reference,'PO-01');assert.equal(po.last_number,'');assert.equal(po.fields.order.work_order_id,source.id);assert.equal(po.fields.order.work_order_reference,source.reference);assert.equal(po.fields.order.expense_type,'Hire');
  await require('./purchase_summary_history.cjs').checkPurchaseSummary(page,purchase,po.id,output);
  checks.push('Purchase totals fit 187px and grow for long labels; history shows five full events and retains all earlier pages');
  await expandPanels(purchase,'Notes','Files');
  await purchase.getByRole('button',{name:'New note',exact:true}).click();const note=page.getByRole('dialog',{name:'Purchase Order note',exact:true});
  await note.getByLabel('Note title',{exact:true}).fill('Owned PO note');await note.locator('[contenteditable=true]').fill('PO-specific note content');
  await note.getByRole('button',{name:'Done',exact:true}).click();await expect(note).toBeHidden();await idle();
  await purchase.locator('input[type=file]').setInputFiles(info.fixture);await expect(purchase.locator('.commercial-sidebar summary').filter({hasText:'Files (1)'})).toHaveCount(1);await save(purchase);
  const withEvidence=await state(),evidence=withEvidence.documents.find(doc=>doc.id===po.id);assert.equal(evidence.fields.notes[0].title,'Owned PO note');assert.equal(evidence.fields.files.length,1);
  assert.equal(withEvidence.documents.find(doc=>doc.id===source.id).fields.notes,undefined,'PO notes remain confined to their owning document');
  await purchase.getByLabel('Supplier company',{exact:true}).fill('Save race supplier');
  const editorBeforeRace=await page.evaluate(()=>JSON.parse(window.CeasefireCommercial.projectFingerprint()).editor),fileBeforeRace=fs.readFileSync(info.project,'utf8');
  await page.route('**/api/commercial/save',async route=>{
    const response=await route.fetch();
    await page.evaluate(()=>{window.__qaProjectDetails=window.CeasefireProject.details;window.CeasefireProject.details=()=>({...window.__qaProjectDetails(),contact_name:'A concurrently changed Project contact'});});
    await route.fulfill({response});
  });
  await purchase.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true}).click();
  await expect(purchase.locator('.commercial-message')).toHaveText('The Project details changed while saving. Reopen this document to use the current Project details.');
  assert.equal((await page.evaluate(()=>JSON.parse(window.CeasefireCommercial.projectFingerprint()).editor)).version,editorBeforeRace.version,'A stale Project snapshot response is not adopted as the current editor');
  assert.equal(fs.readFileSync(info.project,'utf8'),fileBeforeRace,'A changed Project snapshot prevents publishing the stale document to its project file');
  await page.unroute('**/api/commercial/save');await page.evaluate(()=>{window.CeasefireProject.details=window.__qaProjectDetails;delete window.__qaProjectDetails;});
  await purchase.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Purchase Orders',exact:true}).click();
  await page.getByRole('dialog',{name:'Discard the current purchase order?',exact:true}).getByRole('button',{name:'Yes',exact:true}).click();
  await openProjectSection(page,'quote');await openProjectSection(page,'purchase-orders');
  await purchase.locator(`.commercial-card[data-document-id="${po.id}"] .project-title-button`).click();
  await expect(purchase.getByRole('combobox',{name:'Site contact',exact:true})).toHaveValue('Chosen delivery contact');
  await expect(purchase.getByLabel('Site contact number',{exact:true})).toHaveValue('0412 000 123');
  checks.push('A changed Project snapshot while Save is in flight leaves the editor unadopted, keeps the project file intact, and recovers after explicit reopen');
  assert.deepEqual(persisted.documents.find(doc=>doc.id===source.id),source);
  checks.push('Create PO preserves unsaved source edits, then creates a linked unnumbered draft; explicit Save assigns PO reference without issuing or changing the source Work Order');
  checks.push('Purchase Order retains Notes/Files/actual linked Work Order and Quote panes without a Company/Contact sidebar, preserving bounded attachments and version-checked notes');
  await purchase.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Purchase Orders',exact:true}).click();await openProjectSection(page,'work-orders');
  await work.getByRole('button',{name:workTitle,exact:true}).click();await expect(work.locator('summary').filter({hasText:'Linked Purchase Orders (1)'})).toHaveCount(1);
  await expandPanels(work, 'Linked Purchase Orders');
  await checkLinkedRecordAppearance(work.locator('details').filter({has:page.locator('summary').filter({hasText:'Linked Purchase Orders (1)'})}).getByRole('button'));
  checks.push('PO Request summary follows information, expense categories use a dropdown, and the saved relationship appears in the Work Order reverse list');
  await page.screenshot({path:path.join(output,'work-order-linked-purchase.png'),fullPage:true});
  const quoteOwner=(await state()).documents.find(doc=>doc.kind==='quote'),projectDetails=await page.evaluate(()=>window.CeasefireProject.details());
  const directDefaults=await page.request.post(new URL('/api/commercial/defaults',page.url()).href,{data:{workspace_id:await page.evaluate(()=>window.CeasefireCertification.sessionId()),kind:'purchase_order',project_details:projectDetails}});
  assert.equal(directDefaults.status(),200);const directFields=(await directDefaults.json()).fields;directFields.title='Direct Quote-linked PO';directFields.order.quote_id=quoteOwner.id;
  const directReply=await page.request.post(new URL('/api/commercial/save',page.url()).href,{data:{workspace_id:await page.evaluate(()=>window.CeasefireCertification.sessionId()),kind:'purchase_order',status:'Draft',fields:directFields,project_details:projectDetails}});
  assert.equal(directReply.status(),200);const directPurchase=await directReply.json();
  const unrelatedFields=JSON.parse(JSON.stringify(directFields));unrelatedFields.title='Same Company unrelated PO';unrelatedFields.order.quote_id='';
  const unrelated=await page.request.post(new URL('/api/commercial/save',page.url()).href,{data:{workspace_id:await page.evaluate(()=>window.CeasefireCertification.sessionId()),kind:'purchase_order',status:'Draft',fields:unrelatedFields,project_details:projectDetails}});
  assert.equal(unrelated.status(),200);
  await work.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Work Orders',exact:true}).click();
  // The seed requests wrote workspace drafts. Save their owning project before testing its linked records.
  const publishPurchases=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/project/save');
  await clickProjectControl(page,'Save');
  const published=await publishPurchases;assert.equal(published.status(),200,await published.text());await idle();
  const savedPurchases=JSON.parse(fs.readFileSync(info.project)).commercial_documents.documents.filter(doc=>doc.kind==='purchase_order');
  assert.equal(savedPurchases.length,3);
  await openProjectSection(page,'quote');
  await card.locator('.project-title-button').click();
  // The two API inserts bypassed the open browser's document-register updates.
  await quote.locator('.commercial-editor-actions').getByRole('button',{name:'Refresh Records',exact:true}).click();
  const relatedPurchases=quote.locator('.commercial-side-panel').filter({has:page.locator('summary').filter({hasText:'Linked Purchase Orders (2)'})});
  await expandPanels(quote,'Linked Purchase Orders');
  await expect(relatedPurchases).toHaveCount(1);await expect(relatedPurchases.getByRole('button')).toHaveCount(2);await expect(relatedPurchases).not.toContainText((await unrelated.json()).reference);
  await checkLinkedRecordAppearance(relatedPurchases.getByRole('button').first());
  await relatedPurchases.getByRole('button').filter({hasText:directPurchase.reference}).click();
  const peerPurchases=purchase.locator('details').filter({has:page.locator('summary').filter({hasText:'Linked Purchase Orders (2)'})});
  await expandPanels(purchase,'Linked Purchase Orders');
  await expect(peerPurchases.getByRole('button')).toHaveCount(2);await expect(peerPurchases).not.toContainText(directPurchase.reference);
  await expect(purchase.locator('.commercial-side-panel summary').filter({hasText:'Linked Work Orders (0)'})).toHaveCount(1);await expect(purchase.locator('.commercial-side-panel summary').filter({hasText:'Linked Quotes (1)'})).toHaveCount(1);
  await purchase.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Purchase Orders',exact:true}).click();await openProjectSection(page,'quote');await card.locator('.project-title-button').click();
  await expandPanels(quote,'Linked Purchase Orders');
  await relatedPurchases.getByRole('button').filter({hasText:'PO-01'}).click();await expect(purchase.getByLabel('Purchase Order No.',{exact:true})).toHaveValue('PO-01');
  await expect(purchase.locator('.commercial-sidebar summary').filter({hasText:'Notes (1)'})).toHaveCount(1);await expect(purchase.locator('.commercial-sidebar summary').filter({hasText:'Files (1)'})).toHaveCount(1);
  checks.push('Quote Linked Purchase Orders follows the exact Quote→Work Order→Purchase Order chain or explicit direct Quote ID, excludes same-Company unrelated POs, and opens the owner with saved notes/files');
  // New Project now stages a popup and preserves the active Project on Cancel.
  // A fresh tab represents a separate user workspace with no active Project.
  const previousPage=page;
  page=await browser.newPage({viewport:{width:1600,height:1000}});page.setDefaultTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(`http://127.0.0.1:${info.port}/`);await idle();await previousPage.close();
  assert.equal(await page.evaluate(()=>window.CeasefireProject.hasCreatedProject()),false);
  const sourceWork=page.locator('#commercial-work-order-root'),sourcePurchase=page.locator('#commercial-purchase-order-root');
  await openProjectSection(page,'work-orders');
  const nativeWorkCard=sourceWork.locator(`.commercial-card[data-document-id="${source.id}"]`);
  await nativeWorkCard.locator('summary').click();
  const ownerFile=fs.readFileSync(info.project,'utf8'),nativeDefaults=page.waitForResponse(response=>response.url().endsWith('/api/commercial/saved-purchase-order-defaults'));
  await nativeWorkCard.getByRole('button',{name:'Create PO',exact:true}).click();assert.equal((await nativeDefaults).status(),200);
  await expect(sourcePurchase.getByLabel('Linked Work Order',{exact:true})).toHaveValue(source.id);
  for(const label of ['Supplier company','Supplier contact','Site contact'])await expect(sourcePurchase.getByRole('combobox',{name:label,exact:true})).toHaveValue('');
  await expect(sourcePurchase.getByLabel('Ship to address',{exact:true})).toHaveValue('17 Procurement Road');
  assert.equal(await page.evaluate(()=>window.CeasefireProject.context().project_path),null,'Native saved-source creation does not replace the active unsaved Project');
  assert.equal(fs.readFileSync(info.project,'utf8'),ownerFile,'Native source creation leaves owner file unchanged until Save');
  checks.push('a verified native saved-source Project can prepare its own PO with no active global Project, without changing owner file or replacing active workspace');
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,checks,sourceId:source.id,purchaseId:po.id,errors},null,2));console.log('PASS commercial project workflows. '+output);
})().catch(async error=>{console.error(error);console.error(logs);if(page)await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});process.exitCode=1;})
.finally(async()=>{await browser?.close();server.kill();});
