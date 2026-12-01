const { assertParentControls, assertTransferIcon } = require('./parent_controls_helpers.cjs');
const { assertPhysicalTools, assertReadableControl } = require('./physical_tools_helpers.cjs');
const { chooseTakeoff } = require('./section_navigation.cjs');
const { chooseNewDefect, startDefect } = require('./physical_dialogs.cjs');
const { clickProjectControl, prepareProjectForSave } = require('./project_actions.cjs');
const { renderDrawing } = require('./viewer_helpers.cjs');
// Rendered physical-register acceptance. The fixture owns every record and save target.
const { chromium, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root=path.resolve(__dirname,'../..'), output=path.join(root,'.runtime/browser-qa',`physical-register-${Date.now()}`);
fs.mkdirSync(output,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'fixtures.py'),'--directory',output,'--sample-reference-library'],{cwd:root,windowsHide:true});
let logs='',browser,page,state,origin;
server.stderr.on('data',value=>{logs+=value;});
const ready=new Promise((resolve,reject)=>{let stdout='';const timer=setTimeout(()=>reject(new Error(`Startup timeout: ${logs}`)),120000);server.stdout.on('data',data=>{stdout+=data;if(stdout.includes('\n')){clearTimeout(timer);try{resolve(JSON.parse(stdout.split('\n')[0]));}catch(error){reject(error);}}});server.once('error',reject);server.once('exit',code=>{clearTimeout(timer);reject(new Error(`Server exited ${code}: ${logs}`));});});
const errors=[], previews=[], checks={},network=[];
const physical=()=>state.snapshot.physical;
const record=id=>['defects','barriers','services'].flatMap(kind=>physical()[kind]).find(entry=>entry.id===id);
const inspector=()=>page.getByRole('complementary',{name:'Item Details'});
const row=id=>page.locator(`tr[data-physical-id="${id}"]`);
 const all=()=>page.getByRole('checkbox',{name:'Select all matching physical records',exact:true});
const filter=()=>page.getByLabel('Filter physical hierarchy',{exact:true});
async function idle(){await expect(page.locator('#takeoffs-workspace')).not.toHaveAttribute('aria-busy','true');await expect(page.locator('.takeoff-physical-register')).not.toHaveAttribute('aria-busy','true');}
async function response(action,suffix){const wait=page.waitForResponse(reply=>new URL(reply.url()).pathname.endsWith(suffix));wait.catch(()=>{});await action();const reply=await wait,result=await reply.json();assert.equal(reply.status(),200,JSON.stringify(result));return result;}
async function fill(scope,values){for(const[label,value]of Object.entries(values)){const control=scope.getByLabel(label,{exact:true});if(await control.evaluate(el=>el.tagName)==='SELECT')await control.selectOption(String(value));else await control.fill(String(value));}}
async function edit(values){for(const[label,value]of Object.entries(values)){state=await response(async()=>{const control=inspector().getByLabel(label,{exact:true});if(await control.evaluate(el=>el.tagName)==='SELECT')await control.selectOption(String(value));else await control.fill(String(value));await control.press('Tab');},'/physical/apply');await idle();}}
async function dialog(title,values,submit){const modal=page.getByRole('dialog');await expect(modal.getByRole('heading',{name:title,exact:true})).toBeVisible({timeout:30000});await fill(modal,values);await modal.getByRole('button',{name:submit,exact:true}).click();}
async function apply(title){
 state=await response(async()=>{
  const modal=page.getByRole('dialog');await expect(modal.getByRole('heading',{name:title,exact:true})).toBeVisible();
  const navigation=modal.getByLabel('Review navigation',{exact:true});
  if(await navigation.count()){
   await dialog(title,{'Review navigation':'next'},'Continue');await expect(navigation.locator('option[value=previous]')).toHaveCount(1);await expect(modal).toContainText('Showing 101–105 of 105 relationship impacts');
   await dialog(title,{'Review navigation':'apply'},'Continue');
  }else await dialog(title,{},'Apply draft change');
 },'/physical/apply');await idle();return state;
}
async function create(kind,values,trigger){if(kind==='defect')await startDefect(page);else await page.getByRole('button',{name:trigger||`Add ${kind}`,exact:true}).click();if(kind==='defect')await chooseNewDefect(page);const preview=await response(()=>dialog(kind === 'defect' ? 'Add Defect' : `Create draft ${kind}`,values,'Preview new draft'),'/physical/preview');await apply(`Create one draft ${kind}?`);return preview.changed_ids[0];}
async function select(id){await row(id).locator('.takeoff-row-link').click();await idle();}
async function snapshot(){const session=await page.evaluate(()=>window.CeasefireTakeoffs.sessionId());const reply=await page.request.get(`${origin}/api/takeoffs/sessions/${session}`);assert.equal(reply.status(),200);return reply.json();}
async function fixture(commands){ // Seed only scale/retained-value cases through the validated API.
  state=await snapshot();const session=await page.evaluate(()=>window.CeasefireTakeoffs.sessionId());
  const previewReply=await page.request.post(`${origin}/api/takeoffs/sessions/${session}/physical/preview`,{data:{expected_revision:state.revision,commands}});assert.equal(previewReply.status(),200,await previewReply.text());const preview=await previewReply.json();
  const reply=await page.request.post(`${origin}/api/takeoffs/sessions/${session}/physical/apply`,{data:{expected_revision:preview.revision,request_id:randomUUID(),preview_id:preview.preview_id}});assert.equal(reply.status(),200,await reply.text());state=await reply.json();
  await page.evaluate(async()=>{const t=window.CeasefireTakeoffs; t.applyProject(await t.prepareProject(t.projectSnapshot(),t.sessionId()));await t.open();});await idle();
}
async function choices(control,expected){assert.equal(await control.evaluate(el=>el.tagName),'SELECT');assert.deepEqual(await control.locator('option').evaluateAll(options=>options.map(option=>option.value).filter(Boolean)),expected);}
async function selected(n){await expect(page.locator('.takeoff-physical-register .takeoff-register-controls strong')).toHaveText(`${n} selected`);}
async function restore(id,kind){await select(id);await page.getByRole('button',{name:'Restore draft record',exact:true}).click();await response(()=>dialog(`Restore draft ${kind}`,{'Restore scope':'same_deletion'},'Preview restoration'),'/physical/preview');await apply('Review retained identities to restore');}
(async()=>{
 const info=await ready;assert.notEqual(info.port,8765);origin=`http://127.0.0.1:${info.port}`;
 browser=await chromium.launch({headless:true});page=await browser.newPage({viewport:{width:1146,height:764},deviceScaleFactor:1});page.setDefaultTimeout(30000);
 page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(request.url().endsWith('/physical/preview'))previews.push(request.postDataJSON());if(/\/(?:commands|auto-calibrate|physical\/apply|project\/(?:open|save|save-as))$/.test(new URL(request.url()).pathname))network.push({at:Date.now(),event:'request',path:new URL(request.url()).pathname,op:request.postDataJSON()?.op});});page.on('response',response=>{if(/\/(?:commands|auto-calibrate|physical\/apply|project\/(?:open|save|save-as))$/.test(new URL(response.url()).pathname))network.push({at:Date.now(),event:'response',path:new URL(response.url()).pathname,status:response.status()});});
 await page.goto(origin); await prepareProjectForSave(page);await expect.poll(()=>page.evaluate(()=>window.CeasefireDesktop?.status().ready)).toBe(true);
 const calculatorBefore=await page.evaluate(()=>window.CeasefireCalculators.completeProjectSnapshot());
 const catalogue=await page.request.get(`${origin}/api/libraries`);assert.equal(catalogue.status(),200);const technical=(await catalogue.json()).libraries.find(library=>library.id==='technical'),frls=technical.filters.find(facet=>facet.key==='frl').options.map(option=>option.value);
 await page.getByRole('button',{name:'Takeoffs',exact:true}).click();await chooseTakeoff(page, 'physical');await idle();
 for(const name of ['Undo physical / takeoff edit','Physical / takeoff audit history','Add barrier','Add service'])await expect(page.getByRole('button',{name,exact:true})).toHaveCount(0);
 const register=page.locator('.takeoff-physical-register'),undo=register.getByRole('button',{name:'Undo last edit',exact:true});
 await expect(register.locator('.takeoff-physical-gallery')).toHaveCount(0);for(const name of ['Extract images from selected PDF page','Refresh retained images'])await expect(register.getByRole('button',{name,exact:true})).toHaveCount(0);
 await expect(page.locator('.takeoff-workspace-heading .takeoff-physical-document-host').getByRole('button',{name:'Document',exact:true}).locator('img')).toHaveAttribute('src','/icons/document.png');await expect(register.getByRole('button',{name:'Transfer to Firestopping Schedule',exact:true}).locator('img')).toHaveAttribute('src','/icons/takeoff-transfer.png');
 checks.transfer_original=await assertTransferIcon(page);
 checks.physical_tools_rows=await assertPhysicalTools(page);checks.preserved_evidence_ui=true;
 await expect(all()).toBeDisabled();
 await page.locator('#takeoff-upload').setInputFiles(info.fixture);await expect(page.locator('.takeoff-viewport canvas')).toBeVisible();await idle();
 await startDefect(page);await chooseNewDefect(page);await expect(page.getByRole('heading',{name:'Add Defect',exact:true})).toBeVisible();await expect(page.getByRole('dialog').getByLabel('Defect label',{exact:true})).toHaveCount(0);await choices(page.getByRole('dialog').getByLabel('FRL',{exact:true}),frls);
 const created=await response(()=>dialog('Add Defect',{'Defect Ref.':'REFERENCE-1','FRL':'-/120/120'},'Preview new draft'),'/physical/preview');await apply('Create one draft defect?');const defect=created.changed_ids[0];assert.equal(record(defect).fields.label,'REFERENCE-1');await choices(inspector().getByLabel('FRL',{exact:true}),frls);await choices(page.getByLabel('FRL for REFERENCE-1',{exact:true}),frls);
 const barrier=await create('barrier',{'Barrier type':'Core hole'},'Add barrier to D-0001');
 const service=await create('service',{'Category':'HVAC & Mechanical','Service type':technical.filters.find(facet=>facet.key==='services').options[0].value,'Explicit service quantity':2,'Service Size (mm)':'100 x 75'},'Add service to B-0001');
 // Row deletion uses the same server preview, recoverable tombstones and Undo
 // as existing physical edits; cancelling the dialog never submits apply.
 await expect(register.locator('table[aria-label="Draft penetration hierarchy register"] thead th').last()).toHaveText('Delete');
 for(const id of [defect,barrier,service]){const remove=row(id).locator('td').last().getByRole('button');await expect(remove).toHaveAttribute('data-physical-delete-id',id);await expect(remove.locator('svg')).toHaveAttribute('aria-hidden','true');}
 const retainedRowDelete=structuredClone(physical()),appliesBeforeCancel=network.filter(event=>event.event==='request'&&event.path.endsWith('/physical/apply')).length;
 await response(()=>row(service).locator(`[data-physical-delete-id="${service}"]`).click(),'/physical/preview');
 const deleteQuestion=page.getByRole('dialog');await expect(deleteQuestion.getByRole('heading',{name:'Are you sure you want to delete this item?',exact:true})).toBeVisible();await expect(deleteQuestion.getByRole('button',{name:'Yes',exact:true})).toBeVisible();await expect(deleteQuestion.getByRole('button',{name:'Cancel',exact:true})).toBeVisible();await deleteQuestion.getByRole('button',{name:'Cancel',exact:true}).click();await idle();state=await snapshot();assert.deepEqual(physical(),retainedRowDelete);assert.equal(network.filter(event=>event.event==='request'&&event.path.endsWith('/physical/apply')).length,appliesBeforeCancel);
 checks.row_delete_cancel_preserves_exact_graph=true;
 await response(()=>row(service).locator(`[data-physical-delete-id="${service}"]`).click(),'/physical/preview');state=await response(()=>page.getByRole('dialog').getByRole('button',{name:'Yes',exact:true}).click(),'/physical/apply');await idle();assert.equal(record(service).deleted,true);for(const key of ['id','display_id','barrier_id','fields','evidence','quantity'])assert.deepEqual(record(service)[key],retainedRowDelete.services[0][key]);
 state=await response(()=>undo.click(),'/commands');await idle();for(const kind of ['defects','barriers','services'])for(const prior of retainedRowDelete[kind])for(const key of ['id','display_id','defect_id','barrier_id','fields','evidence','quantity','deleted'])assert.deepEqual(record(prior.id)[key],prior[key]);
 checks.row_delete_leaf_yes_and_undo_retain_original_identity=true;
 await response(()=>row(defect).locator(`[data-physical-delete-id="${defect}"]`).click(),'/physical/preview');await expect(page.getByRole('dialog')).toContainText('D-0001');await expect(page.getByRole('dialog')).toContainText('B-0001');await expect(page.getByRole('dialog')).toContainText('S-0001');state=await response(()=>page.getByRole('dialog').getByRole('button',{name:'Yes',exact:true}).click(),'/physical/apply');await idle();for(const id of [defect,barrier,service])assert.equal(record(id).deleted,true);state=await response(()=>undo.click(),'/commands');await idle();for(const kind of ['defects','barriers','services'])for(const prior of retainedRowDelete[kind])for(const key of ['id','display_id','defect_id','barrier_id','fields','evidence','quantity','deleted'])assert.deepEqual(record(prior.id)[key],prior[key]);
 checks.row_delete_parent_cascade_and_undo_retain_exact_hierarchy=true;
 await page.screenshot({path:path.join(output,'physical-row-delete-restored.png')});
 checks.inspector_actions_below_notes=[];
 for(const [kind,id] of [['Defect',defect],['Barrier',barrier],['Service',service]]){
  await select(id);await expect(inspector().getByLabel(`${kind} ID in Item Details`,{exact:true})).toHaveValue(id);
  // Read the current pane atomically: automatic inspector refreshes can detach
  // a previously resolved button without changing the visible field order.
  const order=await inspector().evaluate(pane=>{
   const children=[...pane.children],notes=children.findIndex(child=>child.matches('.field')&&child.querySelector('[aria-label="Notes"]')),lastField=children.findLastIndex(child=>child.matches('.field'));
   const actions=children.findIndex(child=>child.matches('.takeoff-physical-inspector-actions')),row=children[actions];
   return {connected:pane.isConnected,notes,lastField,actions,labels:row?[...row.querySelectorAll('button')].map(button=>button.getAttribute('aria-label')):[],directChildren:row?[...row.children].every(child=>child.tagName==='BUTTON'):false};
  });
  assert.equal(order.connected,true);assert.equal(order.notes,-1,`${kind} retains no editable Notes field`);assert.equal(order.actions,order.lastField+1,`${kind} actions immediately follow the final field`);
  assert.deepEqual(order.labels,['Delete draft record','Discard unfinished physical edits']);assert.equal(order.directChildren,true);checks.inspector_actions_below_notes.push({kind,id,...order});
 }
 await select(service);const beforeUndo=structuredClone(physical());await edit({'Service Size (mm)':'125 x 75'});state=await response(()=>undo.click(),'/commands');await idle();
 for(const prior of [...beforeUndo.defects,...beforeUndo.barriers,...beforeUndo.services])for(const key of ['id','display_id','defect_id','barrier_id','fields','evidence','quantity'])assert.deepEqual(record(prior.id)[key],prior[key]);await expect(inspector().getByLabel('Service Size (mm)',{exact:true})).toHaveValue('100 x 75');await expect(page.getByRole('dialog')).toHaveCount(0);checks.undo_last_physical_edit=true;
 assert.equal(record(service).fields.size,'100 x 75');assert.ok(!Object.hasOwn(record(service).fields,'width_height_mm'));
 for(const label of ['Width (mm)','Height (mm)','Diameter (mm)'])await expect(inspector().getByLabel(label,{exact:true})).toHaveCount(0);
 await expect(page.locator('.takeoff-physical-add-row')).toBeHidden();
 await expect(page.getByRole('button',{name:'Add defect',exact:true})).toHaveCount(0);
 assert.equal(await page.getByRole('button',{name:'Delete selected records',exact:true}).evaluate(el=>el.previousElementSibling.textContent),'Unconfirm');
 const layout=await page.locator('.takeoff-physical-id-cell .takeoff-physical-add-child').first().evaluate(el=>({width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height}));
 assert.equal(layout.width,30);assert.equal(layout.height,30);
 const discard=inspector().getByRole('button',{name:'Discard unfinished physical edits',exact:true}),deletion=page.getByRole('button',{name:'Delete selected records',exact:true}),deleteRecord=inspector().getByRole('button',{name:'Delete draft record',exact:true});
 checks.inspectorActionPaint=await Promise.all([discard,deleteRecord].map(button=>button.evaluate(el=>{const css=getComputedStyle(el);return{label:el.getAttribute('aria-label'),color:css.color,background:css.backgroundColor,backgroundImage:css.backgroundImage,stroke:getComputedStyle(el.querySelector('svg')).stroke};})));
 fs.writeFileSync(path.join(output,'inspector-action-paint.json'),JSON.stringify(checks.inspectorActionPaint,null,2));
 const actionPaint=await page.evaluate(()=>{
   const reference=document.createElement('button');
   reference.className='button secondary';
   document.body.append(reference);
   try {
     const css=getComputedStyle(reference);
     return {color:css.color,background:css.backgroundColor,backgroundImage:css.backgroundImage};
   } finally {reference.remove();}
 });
 for(const {label,color,background,backgroundImage} of checks.inspectorActionPaint) {
   assert.deepEqual({color,background,backgroundImage},actionPaint,label+' uses the theme’s secondary action colours');
 }
 await expect(page.getByRole('button',{name:'Discard unfinished physical edits',exact:true})).toHaveCount(1);await expect(page.locator('.takeoff-physical-add-row button')).toHaveCount(1);
 checks.inspectorActionContrast=[];
 for(const button of [discard,deleteRecord]){await expect(button.locator('svg')).toHaveCount(1);const box=await button.boundingBox();assert.equal(box.width,38);assert.equal(box.height,38);assert.equal((await button.innerText()).trim(),'');assert.deepEqual(await button.locator('svg').evaluate(el=>({fill:getComputedStyle(el).fill,stroke:getComputedStyle(el).stroke,width:getComputedStyle(el).strokeWidth})),{fill:'none',stroke:actionPaint.color,width:'2px'});checks.inspectorActionContrast.push(await assertReadableControl(button));}await expect(deletion).toHaveText('Delete');await expect(deletion.locator('svg')).toHaveCount(0);
 for(const button of [deleteRecord]){const geometry=await button.evaluate(el=>{const box=el.getBoundingClientRect(),pane=el.closest('.takeoff-physical-inspector').getBoundingClientRect(),css=getComputedStyle(el);return {left:box.left,right:box.right,paneLeft:pane.left,paneRight:pane.right,justifySelf:css.justifySelf,color:css.color,background:css.backgroundColor,title:el.title,label:el.getAttribute('aria-label')};});assert.equal(geometry.justifySelf,'auto');assert.ok(Math.abs(geometry.left-geometry.paneLeft)<1);assert.ok(geometry.right<=geometry.paneRight);assert.equal(geometry.color,actionPaint.color);assert.equal(geometry.background,actionPaint.background);assert.equal(geometry.title,geometry.label);}
 await expect(inspector().getByRole('button',{name:'Preview physical edits',exact:true})).toHaveCount(0);checks.item_details_compact_actions=await assertParentControls(page,inspector());
 await expect(page.getByRole('columnheader',{name:'View/Edit',exact:true})).toBeVisible();await expect(page.getByRole('columnheader',{name:'State / uncertainty',exact:true})).toHaveCount(0);
 await fixture([{op:'update',entity_id:barrier,changes:{fields:{...record(barrier).fields,location:'Legacy child location must remain hidden'}}}]);await select(barrier);await expect(inspector().getByLabel('Location',{exact:true})).toHaveCount(0);await expect(row(barrier)).not.toContainText('Legacy child location must remain hidden');await expect(row(service)).not.toContainText('Legacy child location must remain hidden');await edit({'Barrier type':'Oversized core hole'});assert.equal(record(barrier).fields.location,'Legacy child location must remain hidden');assert.equal(record(defect).fields.location??'','');checks.blank_owner_location_has_no_child_fallback=true;await select(service);
 const retainedUncertainty=structuredClone(record(service).uncertainty),retainedQuantity=record(service).quantity;
 await expect(inspector().getByLabel('Status',{exact:true})).toHaveCount(0);await expect(inspector()).toContainText('inherited from Defect D-0001');await expect(inspector().getByLabel('Location',{exact:true})).toHaveCount(0);
 await select(defect);await choices(inspector().getByLabel('Status',{exact:true}),['unconfirmed','confirmed']);await edit({Status:'confirmed'});
 for(const id of [defect,barrier,service])await expect(row(id).locator('.takeoff-state')).toHaveText('Approved');assert.equal(record(defect).confirmation,'confirmed');assert.deepEqual(record(service).uncertainty,retainedUncertainty);assert.equal(record(service).quantity,retainedQuantity);
 await all().check();await selected(3);await response(()=>page.locator('.takeoff-physical-bulk').getByRole('button',{name:'Unconfirm',exact:true}).click(),'/physical/preview');assert.deepEqual(previews.at(-1).commands.map(command=>command.entity_id),[defect]);await apply('Unconfirm 1 owning Defects and their descendants?');
 for(const id of [defect,barrier,service])await expect(row(id).locator('.takeoff-state')).toHaveText('Draft');assert.equal(record(defect).confirmation,'unconfirmed');
 await response(()=>page.locator('.takeoff-physical-bulk').getByRole('button',{name:'Confirm',exact:true}).click(),'/physical/preview');assert.deepEqual(previews.at(-1).commands.map(command=>command.entity_id),[defect]);await apply('Confirm 1 owning Defects and their descendants?');
 await all().uncheck();await select(service);await edit({'Service Size (mm)':'125 x 80'});assert.equal(record(defect).confirmation,'unconfirmed');for(const id of [defect,barrier,service])await expect(row(id).locator('.takeoff-state')).toHaveText('Draft');assert.equal(record(service).quantity,retainedQuantity);assert.deepEqual(record(service).uncertainty,retainedUncertainty);checks.owner_confirmation_inheritance_deduplication_and_fact_invalidation=true;
 for(const action of ['View','Edit']){
  await page.getByRole('button',{name:'Close Item Details',exact:true}).click();await idle();await expect(page.locator('#takeoff-physical-details')).toBeHidden();
  await row(service).getByRole('button',{name:action,exact:true}).click();await idle();await expect(page.locator('#takeoff-physical-details')).toBeVisible();
  await expect(inspector().getByLabel('Service ID in Item Details',{exact:true})).toHaveValue(service);await expect(inspector().locator('.takeoff-physical-defect-id')).toHaveText('Defect ID: D-0001');
  const geometry=await page.evaluate(()=>({drawing:document.querySelector('.takeoff-viewport').getBoundingClientRect().top,header:document.querySelector('.app-header').getBoundingClientRect().bottom}));assert.ok(Math.abs(geometry.drawing-geometry.header-12)<3,`${action}: ${JSON.stringify(geometry)}`);
 }
 for(const name of ['Place count marker','Link original source page'])await expect(inspector().getByRole('button',{name,exact:true})).toHaveCount(0);checks.view_edit_and_removed_buttons=true;
 await page.getByRole('button',{name:'Collapse D-0001',exact:true}).click();await expect(page.getByRole('button',{name:'Expand D-0001',exact:true})).toHaveText('>');await expect(row(service)).toHaveCount(0);await all().check();await selected(3);await all().uncheck();await selected(0);await page.getByRole('button',{name:'Expand D-0001',exact:true}).click();await expect(page.getByRole('button',{name:'Collapse D-0001',exact:true})).toHaveText('<');checks.layout_and_disclosure=true;
 await page.locator('.takeoff-physical-register').evaluate(el=>window.scrollTo(0,window.scrollY+el.getBoundingClientRect().top-document.querySelector('.app-header').getBoundingClientRect().height-12));await page.screenshot({path:path.join(output,'register-controls-1146.png')});
 // An invalid quantity cannot partially alter another pending service field.
 await select(service);const initialFields=structuredClone(record(service).fields),beforeInvalid=previews.length;
 await fill(inspector(),{'Explicit service quantity':'-1','Service Size (mm)':'31'});await inspector().getByLabel('Service Size (mm)',{exact:true}).press('Tab');await expect(page.getByRole('alert')).toContainText('explicit positive');assert.equal(previews.length,beforeInvalid);state=await snapshot();assert.deepEqual(record(service).fields,initialFields);await discard.click();await expect(inspector().getByLabel('Service Size (mm)',{exact:true})).toHaveValue(initialFields.size);
 await edit({'Service Size (mm)':'120.5 x 80'});assert.equal(record(service).fields.size,'120.5 x 80');checks.atomic_service_edit=true;
 await fixture([{op:'update',entity_id:service,changes:{fields:{...record(service).fields,label:'Retained service'}}},{op:'update',entity_id:defect,changes:{fields:{...record(defect).fields,frl:' Historic FRL '}}}]);
 await select(defect);await expect(inspector().getByLabel('FRL',{exact:true})).toHaveValue(' Historic FRL ');await edit({'Location':'Keep historical FRL'});assert.equal(record(defect).fields.frl,' Historic FRL ');checks.retained_frl=true;
 // Header selection includes filter matches across pages, excludes contextual parents,
 // and includes children hidden by a collapsed parent when there is no text filter.
 const more=Array.from({length:103},(_,i)=>({op:'create',kind:'service',entity:{id:randomUUID(),barrier_id:barrier,quantity:1,fields:{notes:`BATCH-SERVICE ${i<2?'DELETE-ME':'KEEP-ME'}`},evidence:[],uncertainty:{state:'not_assessed',note:''}}}));
 await fixture(more.slice(0,100));await fixture(more.slice(100));await filter().fill('BATCH-SERVICE');await all().check();await selected(103);await expect(all()).toBeChecked();await page.getByRole('button',{name:'Next 100 records',exact:true}).click();await expect(all()).toBeChecked();await expect(row(defect).getByRole('checkbox', { name: /^Select / })).not.toBeChecked();await expect(row(barrier).getByRole('checkbox', { name: /^Select / })).not.toBeChecked();
 const last=more.at(-1).entity.id;await row(last).getByRole('checkbox', { name: /^Select / }).uncheck();await selected(102);assert.equal(await all().evaluate(el=>el.indeterminate),true);await all().check();await selected(103);await all().uncheck();await selected(0);
 await filter().fill('');await page.getByRole('button',{name:'Collapse D-0001',exact:true}).click();await all().check();await selected(106);await all().uncheck();await page.getByRole('button',{name:'Expand D-0001',exact:true}).click();checks.header_filter_pages_collapsed=true;
 await filter().fill('DELETE-ME');await all().check();await selected(2);const targets=more.slice(0,2).map(entry=>entry.entity.id),beforeDelete=targets.map(id=>structuredClone(record(id)));
 await response(()=>deletion.click(),'/physical/preview');await apply('Review recoverable deletion');for(const id of targets)assert.equal(record(id).deleted,true);assert.equal(record(service).deleted,false);assert.equal(record(barrier).deleted,false);await expect(all()).toBeDisabled();
 await register.getByLabel('Show deleted records',{exact:true}).check();await expect(all()).toBeDisabled();for(const id of targets)await restore(id,'service');for(let i=0;i<targets.length;i++){const restored=record(targets[i]);for(const key of ['id','display_id','barrier_id','fields','evidence','quantity'])assert.deepEqual(restored[key],beforeDelete[i][key]);assert.equal(restored.deleted,false);}checks.bulk_delete_restore=true;
 // Selecting a parent never deletes unselected descendants without the scope choice.
 await filter().fill('');await page.getByRole('checkbox',{name:'Select all matching physical records',exact:true}).check();await page.getByRole('checkbox',{name:'Select all matching physical records',exact:true}).uncheck();await row(barrier).getByRole('checkbox', { name: /^Select / }).check();const beforeScope=previews.length;await deletion.click();await dialog('Delete 1 selected records?',{'Deletion scope':'only'},'Preview deletion');await expect(page.getByRole('alert')).toContainText('unselected active descendants');assert.equal(previews.length,beforeScope);state=await snapshot();assert.equal(record(barrier).deleted,false);assert.ok(physical().services.every(entry=>!entry.deleted));checks.descendant_scope_guard=true;
 const retainedSubtree=[record(barrier),...physical().services].map(entry=>structuredClone(entry));
 await deletion.click();await response(()=>dialog('Delete 1 selected records?',{'Deletion scope':'cascade'},'Preview deletion'),'/physical/preview');await apply('Review recoverable deletion');assert.equal(record(defect).deleted,false);assert.equal(record(barrier).deleted,true);assert.ok(physical().services.every(entry=>entry.deleted));
 await restore(barrier,'barrier');assert.ok(physical().services.every(entry=>!entry.deleted));for(const prior of retainedSubtree){const current=record(prior.id);for(const key of ['id','display_id','barrier_id','defect_id','fields','evidence','quantity'])assert.deepEqual(current[key],prior[key]);}checks.explicit_cascade_restores_subtree=true;
 const retainedNotes='  Original source notes\r\nExact trailing whitespace\t  ';await fixture([{op:'update',entity_id:service,changes:{fields:{...record(service).fields,notes:retainedNotes}}}]);
 // Save As and Save flush the pending inspector through the automatic validated edit and persist it.
 await select(service);await fill(inspector(),{'Service Size (mm)':'130.5 x 80'});
 const saveWait=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/project/save-as');saveWait.catch(()=>{});await clickProjectControl(page, 'Save');assert.equal((await saveWait).status(),200);await idle();await expect(page.locator('#project-save-state')).toHaveText('Saved project');let saved=JSON.parse(fs.readFileSync(info.project,'utf8'));assert.equal(saved.takeoffs.physical.services.find(entry=>entry.id===service).fields.notes,retainedNotes);
 await select(service);await fill(inspector(),{'Service Size (mm)':'140.5 x 80'});const directSave=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/project/save');directSave.catch(()=>{});await clickProjectControl(page, 'Save');assert.equal((await directSave).status(),200);await idle();await expect(page.locator('#project-save-state')).toHaveText('Saved project');saved=JSON.parse(fs.readFileSync(info.project,'utf8'));const savedPhysical=saved.takeoffs.physical;
 const reopenedScale=page.waitForResponse(reply=>new URL(reply.url()).pathname.endsWith('/auto-calibrate'));reopenedScale.catch(()=>{});
 await renderDrawing(page,async()=>{await response(()=>clickProjectControl(page, 'Load'),'/api/project/open');await page.getByRole('dialog').getByRole('button',{name:'Load Project',exact:true}).click();await expect(page.locator('#project-save-state')).toHaveText('Saved project');await page.getByRole('button',{name:'Takeoffs',exact:true}).click();await chooseTakeoff(page, 'physical');const scaleReply=await reopenedScale;assert.equal(scaleReply.status(),200,await scaleReply.text());},1);state=await snapshot();assert.deepEqual(physical(),savedPhysical);await select(service);await expect(inspector().getByLabel('Notes',{exact:true})).toHaveCount(0);assert.equal(record(service).fields.notes,retainedNotes);await expect(inspector().getByLabel('Service Size (mm)',{exact:true})).toHaveValue('140.5 x 80');assert.equal(record(service).fields.label,'Retained service');assert.equal(record(defect).fields.frl,' Historic FRL ');checks.pending_save_save_as_reopen=true;checks.reopen_waits_fresh_scale_inspection=true;
 await inspector().screenshot({path:path.join(output,'service-fields-reopened.png')});await page.locator('.takeoff-physical-register').screenshot({path:path.join(output,'physical-register.png')});await filter().fill('REFERENCE-1');await page.locator('.takeoff-physical-register').evaluate(el=>window.scrollTo(0,window.scrollY+el.getBoundingClientRect().top-document.querySelector('.app-header').getBoundingClientRect().height-12));await page.screenshot({path:path.join(output,'reopened-filtered-register-1146.png')});
 assert.deepEqual(await page.evaluate(()=>window.CeasefireCalculators.completeProjectSnapshot()),calculatorBefore);assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({completed:true,checks,ids:{defect,barrier,service},frl_choices:frls,total_services:physical().services.length,errors},null,2));console.log(`PASS: physical register layout, exact FRL choices, atomic dimensions, selection across pages/filter/collapse, recoverable deletion and pending Save/Save As/reopen. Evidence: ${output}`);
})().catch(async error=>{console.error(error);console.error(logs.slice(-3000));if(page){const diagnostic=await page.evaluate(()=>({desktop:window.CeasefireDesktop?.status(),takeoffPending:window.CeasefireTakeoffs?.hasPendingOperation(),linkedRecovery:window.CeasefireTakeoffs?.hasLinkedRecovery(),busyNodes:[...document.querySelectorAll('[aria-busy=true]')].map(el=>({id:el.id,className:el.className,hidden:el.hidden,display:getComputedStyle(el).display})),canvas:[...document.querySelectorAll('.takeoff-viewport canvas')].map(el=>({width:el.width,height:el.height,displayWidth:el.style.width,displayHeight:el.style.height})),progress:document.querySelector('.takeoff-progress')?.textContent})).catch(failure=>({error:failure.message}));fs.writeFileSync(path.join(output,'failure-diagnostic.json'),JSON.stringify({error:error.message,diagnostic,network,errors},null,2));await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});fs.writeFileSync(path.join(output,'failure.txt'),await page.locator('body').innerText().catch(()=>''));}process.exitCode=1;}).finally(async()=>{fs.writeFileSync(path.join(output,'server.log'),logs);if(browser)await browser.close();server.kill();});
