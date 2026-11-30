'use strict';
// Real private fixture: sign, clear, save/reopen and edit an older PO without
// inventing delivery time or changing its existing approval/shipping history.
const {chromium,expect:baseExpect}=require('@playwright/test');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createNewProject,openProjectSection}=require('./project_actions.cjs');
const expect=baseExpect.configure({timeout:30000}),root=path.resolve(__dirname,'../..');
const output=path.join(root,'.runtime/browser-qa',`purchase-signatures-delivery-${Date.now()}`);fs.mkdirSync(output,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'fixtures.py'),'--directory',output],{cwd:root,windowsHide:true});
let stdout='',logs='',browser,page,host,info;server.stderr.on('data',chunk=>logs+=chunk);
const ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error(logs||'Fixture timeout')),120000);server.once('error',reject);server.once('exit',code=>{clearTimeout(timer);reject(Error('Fixture exited '+code));});server.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.includes('\n')){clearTimeout(timer);resolve(JSON.parse(stdout.split('\n')[0]));}});});
const errors=[],checks=[],geometry=[],writes=[];
const signers=[['requested_by','Requested by','requested_date'],['reviewed_by','Approved by','review_date'],['sent_by','Sent by','sent_date'],['verified_by','Verified by','verified_date']];
async function idle(){await page.waitForFunction(()=>window.CeasefireDesktop?.status()?.ready&&!window.CeasefireProject.hasPendingOperation()&&!document.querySelector('dialog[open],[aria-busy="true"],.commercial-editor-actions button:disabled'));}
async function personal(name){const url=new URL('/api/certifications/defaults',page.url()).href,current=await(await page.request.get(url)).json();const reply=await page.request.post(url,{data:{expected_version:current.version,fields:{...current.fields,name}}});assert.equal(reply.status(),200,await reply.text());}
async function save(){await host.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true}).click();await expect(host.locator('.commercial-message')).toContainText('Document saved.');await idle();return JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents.find(item=>item.kind==='purchase_order');}
function savedOrderStatus() {
 return JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents.find(doc=>doc.kind==='purchase_order')?.status;
}
async function reopen(){await host.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Purchase Orders',exact:true}).click();await host.getByRole('button',{name:'PO-01: Signature Supplier',exact:true}).click();await idle();}
(async()=>{
  info=await ready;assert.notEqual(info.port,8765);browser=await chromium.launch({headless:true});page=await browser.newPage({viewport:{width:1915,height:1000}});page.setDefaultTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(request.method()==='POST')writes.push(new URL(request.url()).pathname);});
  await page.addInitScript(()=>{const NativeDate=Date,offset=NativeDate.parse('2026-11-08T14:30:00Z')-NativeDate.now();window.Date=class extends NativeDate{constructor(...args){super(...args.length?args:[NativeDate.now()+offset]);}static now(){return NativeDate.now()+offset;}};});
  await page.goto(`http://127.0.0.1:${info.port}`);await idle();
  await page.evaluate(async()=>{await window.ClassifireAccess.ready;localStorage.setItem('ceasefire.takeoff-signature.v1.'+window.ClassifireAccess.user.id,JSON.stringify({version:1,ratio:3,strokes:[[[0,0],[.5,1],[1,0]]]}));});
  await createNewProject(page,{client:'PO SIGNATURE QA','site-address':'Current Project site\nSynthetic address'});
  await openProjectSection(page,'purchase-orders');host=page.locator('#commercial-purchase-order-root');await host.getByRole('button',{name:'New Purchase Order',exact:true}).click();await idle();
  await expect(host.getByLabel('Document title',{exact:true})).toHaveCount(0);
  await expect(host.locator('.commercial-work-layout>.commercial-sidebar')).toHaveCount(2);
  await expect(host.locator('.commercial-side-panel summary')).toHaveText(['Linked Companies (0)','Linked Contacts (0)',/^Linked Projects(?: \(\d+\))?$/,'Linked Quotes (0)','Linked Work Orders (0)','Linked Purchase Orders (0)','Linked Invoices (0)','Notes (0)','Files (0)','Activity history','Revisions (0)']);
  await expect(host.locator('.commercial-details [data-project-detail=site_address]')).toHaveAttribute('readonly','');
  await expect(host.getByLabel('Ship to address',{exact:true})).toHaveValue('Current Project site\nSynthetic address');
  const information=host.locator('.commercial-purchase-information'),supplier=information.getByRole('combobox',{name:'Supplier company',exact:true}),terms=information.getByLabel('Payment terms',{exact:true}),contact=information.getByRole('combobox',{name:'Supplier contact',exact:true}),email=information.getByLabel('Supplier email',{exact:true});
  const boxes=await Promise.all([supplier,terms,contact,email].map(control=>control.boundingBox()));
  const body=await information.boundingBox();
  assert.ok(boxes.every(box=>box.x>=body.x && box.x+box.width<=body.x+body.width+1),'Supplier fields fit in Purchase order information');
  await supplier.fill('Signature Supplier');await terms.fill('30 days');await email.fill('supplier@example.test');
  await expect(host.getByRole('group',{name:'Delivery date and time',exact:true})).toBeHidden();await host.getByLabel('Delivery or pickup',{exact:true}).selectOption('Delivery');
  await expect(host.getByRole('group',{name:'Delivery date and time',exact:true})).toBeVisible();await expect(host.getByLabel('Delivery time',{exact:true})).toHaveValue('');
  for (const width of [1868,1250,390]) {
    await page.setViewportSize({width,height:1000});
    const dimensions = await host.locator('.commercial-delivery-datetime').evaluate(group => ({
      available:group.clientWidth, extent:group.scrollWidth,
      widths:[...group.children].map(control => control.getBoundingClientRect().width)
    }));
    assert.ok(Math.abs(dimensions.widths[0] - dimensions.widths[1]) < 1, JSON.stringify(dimensions));
    if (width === 1868) assert.equal(dimensions.widths[0], 410);
    assert.ok(dimensions.extent <= dimensions.available + 1);
  }
  await page.setViewportSize({width:1915,height:1000});
  await host.getByLabel('Delivery date',{exact:true}).fill('2026-12-10');await host.getByLabel('Delivery time',{exact:true}).fill('14:35');await host.getByLabel('Ship to address',{exact:true}).fill('Manual delivery destination\nKeep this PO override');
  const approval=host.getByLabel('Approval',{exact:true}),reason=host.getByLabel('Rejection reason',{exact:true});
  await personal('');await host.getByRole('button',{name:'Sign Requested by',exact:true}).click();await expect(host.locator('.commercial-message')).toHaveText('Enter the signer name and date before signing.');await idle();
  await host.getByLabel('Requested by name',{exact:true}).fill('Hand-entered requester');
  await host.getByRole('button',{name:'Sign Requested by',exact:true}).click();await expect(host.locator('.commercial-message')).toHaveText('Enter the signer name and date before signing.');await idle();
  await host.locator('[data-order-field=requested_date]').fill('2026-11-04');
  let saved;
  await expect(approval).toBeHidden();await expect(host.getByRole('button',{name:'Sign Verified by',exact:true})).toBeHidden();
  const expectedStatus={requested_by:'Requested',reviewed_by:'Reviewed',sent_by:'Sent',verified_by:'Completed'};
  for(const [key,label,date] of signers){await expect(host.locator(`[data-signature-field="${key}"] button`)).toHaveCount(2);
    await expect(host.locator(`[data-order-field="${date}"]`)).toHaveCSS("height","42px");
    if(key==='reviewed_by') {
      await expect(approval.locator('option')).toHaveText(['','Approved','Rejected']);await expect(reason).toBeHidden();
      await approval.selectOption('Rejected');await expect(reason).toBeVisible();await reason.fill('Wrong quantities; please revise.');
      saved=await save();assert.equal(saved.fields.details.site_address,'Current Project site\nSynthetic address');assert.equal(saved.fields.order.delivery_time,'14:35');assert.equal(saved.fields.order.rejection_reason,'Wrong quantities; please revise.');
      await reopen();await expect(reason).toHaveValue('Wrong quantities; please revise.');await approval.selectOption('Approved');await expect(reason).toBeHidden();saved=await save();assert.equal(saved.fields.order.rejection_reason,'Wrong quantities; please revise.');
      checks.push('PO collects its supplier, contact, terms and email in Purchase order information; shipping is seeded once, editable, and separate from canonical Project site; Approval controls a persisted rejection reason without erasing it when hidden');

      await approval.selectOption('');await host.getByRole('button',{name:'Sign Approved by',exact:true}).click();
      await expect(host.locator('.commercial-message')).toHaveText('Choose an approval decision before signing.');await approval.selectOption('Approved');
    }
    await personal(label+' Person');const before=writes.filter(route=>route==='/api/certifications/defaults').length;await host.getByRole('button',{name:'Sign '+label,exact:true}).click();await idle();
    const expectedName=key==='requested_by'?'Hand-entered requester':label+' Person', expectedDate=key==='requested_by'?'2026-11-04':'2026-11-09';
    await expect(host.getByLabel(label+' name',{exact:true})).toHaveValue(expectedName);await expect(host.locator(`[data-order-field="${date}"]`)).toHaveValue(expectedDate);await expect(host.locator(`[data-signature-field="${key}"] svg[role=img]`)).toHaveCount(1);assert.equal(writes.filter(route=>route==='/api/certifications/defaults').length,before);
    saved=JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents.find(item=>item.kind==='purchase_order');assert.equal(saved.status,expectedStatus[key]);assert.ok(saved.fields.signatures[key]);assert.equal(saved.fields.order[key],expectedName);assert.equal(saved.fields.order[date],expectedDate);
  }
  await reopen();for(const [key,label] of signers)await expect(host.locator(`[data-signature-field="${key}"]`).getByRole('img',{name:label+' signature',exact:true})).toBeVisible();
  await host.getByRole('button',{name:'Change Verified by',exact:true}).click();await page.getByRole('dialog',{name:'Signatures',exact:true}).getByRole('button',{name:'Cancel',exact:true}).click();await idle();await expect(host.getByLabel('Verified by name',{exact:true})).toHaveValue('Verified by Person');
  for(const width of [1915,1213,390]){await page.setViewportSize({width,height:1000});const metrics=await host.locator('.commercial-purchase-layout').evaluate(layout=>({width:document.documentElement.scrollWidth,viewport:innerWidth,columns:getComputedStyle(layout).gridTemplateColumns.split(' ').length}));assert.ok(metrics.width<=metrics.viewport,JSON.stringify(metrics));assert.equal(metrics.columns,width>1050?3:1);geometry.push({width,...metrics});await page.screenshot({path:path.join(output,'purchase-signatures-'+width+'.png'),fullPage:true});}
  await page.setViewportSize({width:1915,height:1000});
  async function clearPurchase(label,choice='Clear section') {
    await host.getByRole('button',{name:'Clear '+label,exact:true}).click();
    await page.getByRole('dialog',{name:'Clear section and later sections?',exact:true}).getByRole('button',{name:choice,exact:true}).click();
    await idle();
  }
  await clearPurchase('Approved by','Cancel');
  await expect.poll(savedOrderStatus).toBe('Completed');
  const signedHistory=host.locator('.record-activity-history');
  await signedHistory.locator('summary').click();
  await expect(signedHistory.locator('li').first()).toBeVisible();
  await require('./purchase_summary_history.cjs').checkHistoryWindow(signedHistory,Math.min(5,await signedHistory.locator('li').count()));
  await signedHistory.locator('summary').click();
  await host.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Purchase Orders',exact:true}).click();
  const rewind=page.getByRole('dialog',{name:'Sign and move',exact:true});
  const orderCard=host.locator('.commercial-card').filter({hasText:'PO-01: Signature Supplier'});
  await orderCard.locator('summary').click();
  const status=orderCard.getByLabel('Move to',{exact:true});
  const beforeRewind=fs.readFileSync(info.project);
  await status.selectOption('Requested');
  await expect(rewind.locator('li')).toHaveCount(3);
  for (const label of ['Approved by','Sent by','Verified by']) await expect(rewind.locator('ul')).toContainText(label);
  await expect(rewind.locator('ul')).not.toContainText('Requested by');
  await page.keyboard.press('Escape');await idle();await expect(status).toHaveValue('Completed');
  assert.deepEqual(fs.readFileSync(info.project),beforeRewind);
  await expect(orderCard.locator('details.commercial-card-menu')).not.toHaveAttribute('open','');
  await orderCard.locator('summary').click();
  await status.selectOption('Requested');await rewind.getByRole('button',{name:'Clear section'}).click();await idle();
  await expect(host.locator('.commercial-column[data-status=Requested]')).toContainText('PO-01: Signature Supplier');
  await orderCard.getByRole('button',{name:'PO-01: Signature Supplier',exact:true}).click();await idle();
  await expect(approval).toHaveValue('');await expect(reason).toBeHidden();
  await reopen();
  await expect(host.getByLabel('Requested by name',{exact:true})).toHaveValue('Hand-entered requester');
  for(const [key,label,date] of signers.slice(1)){
    await expect(host.getByLabel(label+' name',{exact:true})).toHaveValue('');
    await expect(host.locator(`[data-order-field="${date}"]`)).toHaveValue('');
    await expect(host.locator(`[data-signature-field="${key}"] svg[role=img]`)).toHaveCount(0);
  }
  await expect(host.getByLabel('Ship to address',{exact:true})).toHaveValue('Manual delivery destination\nKeep this PO override');
  await clearPurchase('Requested by');await expect.poll(savedOrderStatus).toBe('Draft');
  saved=await save();assert.deepEqual(saved.fields.signatures||{},{});await reopen();for(const [key,label,date] of signers){await expect(host.getByLabel(label+' name',{exact:true})).toHaveValue('');await expect(host.locator(`[data-order-field="${date}"]`)).toHaveValue('');await expect(host.locator(`[data-signature-field="${key}"] svg[role=img]`)).toHaveCount(0);}
  checks.push('All four PO roles deliberately sign using current Settings name and organization date, preserve vector ink through Save/reopen, cancel changes safely, and Clear persists removal of ink/name/date without writing Settings');
  // Older project data has no delivery_time/rejection_reason and free-text approval.
  await host.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Purchase Orders',exact:true}).click();const file=JSON.parse(fs.readFileSync(info.project,'utf8')),legacy=file.commercial_documents.documents.find(item=>item.id===saved.id);legacy.status='Verified';legacy.fields.order.approval='Legacy finance review';legacy.fields.order.delivery_date='2026-12-11';delete legacy.fields.order.delivery_time;delete legacy.fields.order.rejection_reason;fs.writeFileSync(info.project,JSON.stringify(file));
  await page.reload();await idle();await openProjectSection(page,'purchase-orders');
  const historicalOrder=host.locator('.commercial-column[data-status=Completed]').getByRole('button',{name:'PO-01: Signature Supplier',exact:true});
  await expect(historicalOrder).toBeVisible();await historicalOrder.click();await idle();
  await expect(approval).toHaveValue('Legacy finance review');await expect(approval.locator('option')).toHaveText(['','Approved','Rejected','Legacy finance review']);await expect(reason).toBeHidden();await expect(host.locator('[data-order-field=delivery_date]')).toHaveValue('2026-12-11');await expect(host.getByLabel('Delivery time',{exact:true})).toHaveValue('');await expect(host.getByLabel('Ship to address',{exact:true})).toHaveValue('Manual delivery destination\nKeep this PO override');
  await host.getByLabel('Payment terms',{exact:true}).fill('Legacy terms kept');saved=await save();assert.equal(saved.fields.order.approval,'Legacy finance review');assert.equal(saved.fields.order.delivery_date,'2026-12-11');assert.equal(saved.fields.order.delivery_time??'','');assert.equal(saved.fields.order.ship_to_address,'Manual delivery destination\nKeep this PO override');assert.equal(saved.fields.details.site_address,'Current Project site\nSynthetic address');
  await host.getByRole('button',{name:'Sign Requested by',exact:true}).click();await idle();
  await approval.selectOption('Rejected');await reason.fill('Updated explicit decision');await host.getByLabel('Delivery time',{exact:true}).fill('08:05');saved=await save();assert.equal(saved.fields.order.approval,'Rejected');assert.equal(saved.fields.order.delivery_time,'08:05');assert.equal(saved.fields.order.rejection_reason,'Updated explicit decision');
  checks.push('An older free-text approval and date-only delivery survive an unrelated edit unchanged; an explicit new decision/time replaces them, while manual shipping and canonical Project address remain separate');
  await host.getByRole('button',{name:'Sign Approved by',exact:true}).click();await idle();
  await expect.poll(savedOrderStatus).toBe('Cancelled');
  await expect(host.getByRole('button',{name:'Sign Sent by',exact:true})).toBeHidden();
  await host.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Purchase Orders',exact:true}).click();await expect(host.locator('.commercial-column[data-status="Cancelled"]')).toContainText('PO-01: Signature Supplier');
  checks.push('Historical Verified is displayed as Completed. A rejected review auto-saves to the Cancelled board column and blocks sending.');
  const card=host.locator('.commercial-card').filter({hasText:'PO-01: Signature Supplier'});
  await card.locator('summary').click();const move=card.getByLabel('Move to',{exact:true});
  await expect(move.locator('option')).toHaveText(['Draft','Requested','Cancelled']);await move.selectOption('Requested');
  await expect(rewind.locator('ul')).toContainText('Approved by');
  const beforeCancel=fs.readFileSync(info.project);
  await rewind.getByRole('button',{name:'Cancel',exact:true}).click();await idle();
  assert.deepEqual(fs.readFileSync(info.project),beforeCancel);
  await card.dragTo(host.locator('.commercial-column[data-status="Requested"]'));
  await rewind.getByRole('button',{name:'Clear section'}).click();
  await expect(host.locator('.commercial-column[data-status="Requested"]')).toContainText('PO-01: Signature Supplier');
  saved=JSON.parse(fs.readFileSync(info.project,'utf8')).commercial_documents.documents.find(item=>item.id===saved.id);
  assert.equal(saved.status,'Requested');assert.deepEqual(Object.keys(saved.fields.signatures),['requested_by']);
  await card.locator('summary').click();await move.selectOption('Draft');await rewind.getByRole('button',{name:'Clear section'}).click();
  await expect(host.locator('.commercial-column[data-status="Draft"]')).toContainText('PO-01: Signature Supplier');
  checks.push('Board menu and drag rollback show the affected signers before confirmation. Cancelling preserves the owner file. Multi-stage and rejected-order rollback preserve earlier sign-offs.');
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,checks,geometry,errors},null,2));console.log('PASS Purchase Order signatures and delivery: '+output);
})().catch(async error=>{console.error(error);console.error(logs);if(page){console.error(await page.locator('.commercial-message').allTextContents().catch(()=>[]));await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});}process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
