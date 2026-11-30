// Synthetic values only. The private workbook and report contents stay outside tests.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const {copy,definition,result,allowanceDefinition,allowanceResult,harness:projectHarness}=require('./helpers/penetration_ui.cjs');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const walk=node=>[node,...node.children.flatMap(walk)],text=node=>walk(node).map(el=>el.textContent).join(' ');
const fixture=(draft=definition().defaults,extra={})=>({id:'legacy-row-4',library_id:'FL-ID-001',title:'FL-ID-001 — Synthetic item',revision:0,
  source_price:{amount:123.456789,currency:'AUD',label:'Workbook price'},price:{amount:123.456789,currency:'AUD',label:'Library price'},
  draft:copy(draft),definition:definition(),result:result(draft),pricing_token:'workbook-token',pricing_basis:'workbook',pricing_label:'Original workbook rates',configuration:{inventory:{},rates:{frozen:{price:12.3456789012345}}},diagram:{available:true,custom:false,url:'/api/libraries/penetration/legacy-row-4/image',thumbnail_url:'/api/libraries/penetration/legacy-row-4/thumbnail'},...extra});
function harness(){
  const h=projectHarness(),calls=[],returns=[];let shows=0,invalidations=0;
  h.context.window.CeasefireLibraryEditorNavigation={show(){shows++;},returnToLibrary(id){returns.push(id);}};
  h.context.window.CeasefireLibraries={invalidate(){invalidations++;}};
  vm.runInContext(fs.readFileSync('static/library-detail-text.js','utf8'),h.context);
  vm.runInContext(fs.readFileSync('static/library-editor.js','utf8').replace(/\}\)\(\);\s*$/,`globalThis.libraryAudit={state,calculate,refreshPricing,save,cancel,downloadItem,makeControl,selectGroup,message,renderFields,renderDiagram,queueDiagram,chooseDiagram,present,setRequest(fn){request=fn;},setProjectRequest(fn){projectRequest=fn;}};})();`),h.context);
  const audit=h.context.libraryAudit,api=h.context.window.CeasefireLibraryEditor;
  audit.setRequest(async(id,action,payload)=>{calls.push({id,action,payload:payload&&copy(payload)});return fixture(payload?.draft,{revision:action==='save'?payload.revision+1:payload?.revision||0,pricing_token:payload?.pricing_token||'workbook-token'});});
  const control=(column,global=false)=>[h.byId('library-editor-item-quantity'),h.byId('library-editor-fields')].flatMap(walk).find(el=>el.dataset.libraryEditorField===column&&el.dataset.libraryEditorGlobal===String(global));
  return{...h,projectApi:h.api,api,audit,calls,returns,control,shows:()=>shows,invalidations:()=>invalidations};
}
let passed=0;
async function check(name,fn){const h=harness();h.projectApi.applyProject(await h.projectApi.prepareDefaults());await fn(h);passed++;console.log('ok - '+name);}
(async()=>{
  await check('Library item with a selected material can be saved once its quantity is positive',async h=>{
    const record = fixture(), group = 'Additional Allowances';
    record.definition.row_fields.push(
      {column:'AE',label:'Materials',type:'select',format:'text',group,options:['Seal strip']},
      {column:'AF',label:'Material QTY',type:'number',group}
    );
    record.draft.rows[0].inputs.AE = 'Seal strip';
    h.api.present(record);
    h.audit.state.group = group;
    h.audit.renderFields();
    const qty = walk(h.byId('library-editor-fields')).find(control => control.dataset.libraryEditorField === 'AF');
    assert.equal(qty.getAttribute('aria-required'), 'true');
    assert.equal(qty.getAttribute('aria-invalid'), 'true');
    assert.match(qty.parentNode.children[2].textContent, /Material QTY greater than zero/);
    assert.equal(h.byId('library-editor-save').disabled, true);
    await h.audit.save();
    assert.equal(h.calls.length, 0);
    qty.value = '0.75';
    await qty.emit('input');
    assert.equal(qty.getAttribute('aria-invalid'), 'false');
    assert.equal(h.byId('library-editor-save').disabled, false);
    await h.audit.save();
    assert.equal(h.calls[0].payload.draft.rows[0].inputs.AF, .75);
  });
  await check('Mandarin library settings translate route and band table captions without changing routes or exact thresholds',async h=>{
    const ui=h.context.window.CeasefireI18n=require('./helpers/localized_i18n.cjs')(),metadata=definition();metadata.groups.push('SETTINGS');
    metadata.settings={service_routes:[{key:'lagged_pipes',label:'Lagged Pipes'}],labour_bands:[{key:'pipe',label:'Pipe Labour',units:'mm',basis:'Pipe diameter',overflow:'manual'}]};
    const draft=copy(metadata.defaults);Object.assign(draft.globals,{service_routes:{lagged_pipes:['Lagged Pipes','Home']},labour_bands:{pipe:[{maximum:123.456789012345,hours:.123456789012345}]}});
    h.api.present(fixture(draft,{definition:metadata,result:result(draft,metadata)}));h.audit.state.group='SETTINGS';h.audit.renderFields();
    const nodes=walk(h.byId('library-editor-fields'));
    assert.ok(nodes.some(el=>el.tagName==='th'&&el.textContent===ui.translate('Lagged Pipes').toUpperCase()));
    assert.ok(nodes.some(el=>el.tagName==='th'&&el.textContent===ui.translate('Up to ({0})',['mm'])));
    assert.ok(nodes.some(el=>el.dataset.libraryEditorServiceRoute==='lagged_pipes'&&el.value==='Lagged Pipes; Home'));
    assert.ok(nodes.some(el=>el.dataset.libraryEditorBand==='labour_bands.pipe.0.maximum'&&el.value==='123.456789012345'));
    assert.deepEqual(copy(h.audit.state.draft),draft);assert.equal(h.calls.length,0);
  });
  await check('Localized editor keeps custom product and pricing names literal even when they match UI terms',async h=>{
    const localized=(source,args=[])=>'translated:'+String(source).replace(/\{(\d+)\}/g,(match,index)=>index<args.length?String(typeof args[index]==='function'?args[index]():args[index]):match);
    h.context.window.CeasefireI18n={text(element,source,args){element.textContent=localized(source,args);return element;},attr(element,name,source,args){element.setAttribute(name,localized(source,args));return element;},translate:localized};
    const names=['Board','Primer','Home'];
    for(const name of names){const record=fixture(undefined,{pricing_label:name});h.audit.present(record);assert.equal(h.byId('library-editor-pricing-basis').textContent,name);assert.deepEqual(h.audit.state.draft,record.draft);}
    const field={column:'X',label:'Board/Batt Type',type:'select',group:'Products and labour',format:'text',options:names,default:null},control=h.audit.makeControl(field,false).children[1];
    assert.deepEqual(control.children.slice(1).map(option=>option.textContent),names);assert.deepEqual(control.children.slice(1).map(option=>option.value),names);
    assert.match(h.byId('library-editor-pricing-heading').textContent,/^translated:/);
  });
  const portable = (draft = definition().defaults, diagram = null) => ({id:'orphan-item',library_id:'FL-PROJECT',title:'Project copy',source_sha256:'library-source',draft:copy(draft),configuration:{inventory:{},rates:{}},diagram});
  const bundle = record => ({version:1,source_sha256:'calculator-source',records:[record]});
  const prepared = value => ({library_drafts:copy(value),records:value.records.map(record=>fixture(record.draft,{id:record.id,title:record.title,library_id:record.library_id,project_local:true,configuration:record.configuration,diagram:{available:!!record.diagram,url:record.diagram ? `data:image/png;base64,${record.diagram.content_base64}` : undefined}}))});
  await check('Library Details opens despite incomplete collar values and leaves the draft untouched',async h=>{
    const record=fixture();record.definition.groups.push('Plastic Pipes');record.definition.row_fields.push({column:'AL',label:'Diameter',group:'Plastic Pipes',type:'number',format:'number',units:'mm',default:null},{column:'AN',label:'Collar Multiplier',group:'Plastic Pipes',type:'number',format:'number',default:null});
    record.draft.rows[0].inputs.Y='Selected collar';h.api.present(record);h.audit.state.group='Plastic Pipes';h.audit.renderFields();
    const before=copy(h.audit.state.draft),fingerprint=h.api.projectFingerprint(),notices=[];
    h.context.window.CeasefirePenetrationNavigation.notify=async(...args)=>{notices.push(args);};
    await h.audit.selectGroup('Penetration');assert.equal(h.audit.state.group,'Penetration');assert.deepEqual(copy(h.audit.state.draft),before);assert.equal(h.calls.length,0);
    assert.deepEqual(notices,[['Selection required','Please enter collar Diameter and Multiplier','OK']]);assert.ok(h.control('T'),'Details fields remain reachable');
    assert.equal(h.api.projectFingerprint(),fingerprint,'Changing the visible group is display-only');
    h.audit.state.invalid.set('row:AL',{error:'Retained invalid diameter',value:'bad'});const invalidBefore=copy([...h.audit.state.invalid]);
    h.audit.state.group='Plastic Pipes';await h.audit.selectGroup('Substrate');assert.equal(h.audit.state.group,'Substrate');assert.deepEqual(copy([...h.audit.state.invalid]),invalidBefore);assert.deepEqual(copy(h.audit.state.draft),before);
  });
  await check('Library informational messages use the top banner and successful refreshes retain its advisory',async h=>{
    const top=[];h.context.window.CeasefirePenetrationNavigation.message=(...args)=>top.push(args);h.api.present(fixture());
    h.audit.message('Review the missing diameter.',true);assert.deepEqual(top,[['Review the missing diameter.',true]]);assert.equal(h.byId('library-editor-message').hidden,true);
    h.audit.message();assert.deepEqual(top,[['Review the missing diameter.',true]],'An automatic empty clear cannot erase an unrelated top notification');
  });
  await check('Scheduled project calculation preserves menu focus and exact edited values', async h => {
    h.api.applyProject(prepared(bundle(portable())));await h.api.open('orphan-item');
    const pending=deferred();let captured;
    h.audit.setProjectRequest(value=>{captured=copy(value);return pending.promise;});
    h.control('O').value='2.123456789012345';await h.control('O').emit('input');
    const menu=h.byId('library-editor-document-toggle');await menu.focus();
    const calculating=h.timers.get(h.audit.state.timer)();await flush();
    assert.equal(h.api.hasPendingOperation(),true);assert.equal(h.context.document.activeElement,menu);
    assert.equal(captured.records[0].draft.rows[0].inputs.O,2.123456789012345);
    pending.resolve(prepared(captured));await calculating;
    assert.equal(h.context.document.activeElement,menu);assert.equal(h.api.hasPendingOperation(),false);
    assert.equal(h.audit.state.draft.rows[0].inputs.O,2.123456789012345);
  });
  await check('An empty project library bridge does not make initial application bootstrap dirty', async h => {
    assert.equal(h.api.projectSnapshot(),undefined); assert.equal(h.api.hasProjectChanges(),false);
    h.api.applyProject(await h.api.prepareProject()); assert.equal(h.api.hasProjectChanges(),false); assert.deepEqual(copy(h.api.projectRecords()),[]);
  });
  await check('Project Save packages pending library fields and diagram without a global write', async h => {
    h.api.present(fixture());h.control('O').value='7.123456789';await h.control('O').emit('input');h.audit.queueDiagram('diagram.png','Ynl0ZXM=');
    const requests=[];h.audit.setRequest(async(id,action,payload)=>{requests.push({id,action,payload:copy(payload)});return{source_sha256:'calculator-source',record:{...portable(payload.draft,payload.diagram),id}};});
    h.audit.setProjectRequest(async value=>prepared(value));const captured=await h.api.completeProjectSnapshot();
    assert.equal(requests.length,1);assert.equal(requests[0].action,'project-draft');assert.equal(captured.records[0].draft.rows[0].inputs.O,7.123456789);assert.equal(captured.records[0].diagram.filename,'diagram.png');
    assert.equal(h.api.projectSnapshot(),undefined);assert.equal(h.api.hasUnsavedChanges(),true);
    h.api.markProjectSaved(captured,captured);assert.equal(h.api.hasProjectChanges(),false);assert.equal(h.audit.state.record.project_local,true);assert.equal(h.byId('library-editor-save').textContent,'Keep in project draft');assert.equal(h.byId('library-editor-refresh-pricing').hidden,true);
    assert.deepEqual(copy(h.api.projectSnapshot()),captured);assert.equal(requests.some(call=>call.action==='save'),false);
  });
  await check('Immediate project Save cancels the scheduled library calculation and captures the edit', async h => {
    h.api.present(fixture());h.control('O').value='7';await h.control('O').emit('input');const timer=h.audit.state.timer;assert.equal(h.timers.has(timer),true);
    h.audit.setRequest(async(id,action,payload)=>{assert.equal(action,'project-draft');return{source_sha256:'calculator-source',record:{...portable(payload.draft),id}};});h.audit.setProjectRequest(async value=>prepared(value));
    const captured=await h.api.completeProjectSnapshot();assert.equal(h.timers.has(timer),false);assert.equal(captured.records[0].draft.rows[0].inputs.O,7);
  });
  await check('Project Save awaits an active automatic calculation and retains edits made while it ran', async h => {
    const pending=deferred();h.api.present(fixture());h.control('O').value='3';await h.control('O').emit('input');let packed=0;
    h.audit.setRequest(async(id,action,payload)=>{if(action==='calculate')return pending.promise;packed++;return{source_sha256:'calculator-source',record:{...portable(payload.draft),id}};});h.audit.setProjectRequest(async value=>prepared(value));
    const calculated=copy(h.audit.state.draft),calculation=h.audit.calculate();await flush();const saving=h.api.completeProjectSnapshot();await flush();assert.equal(packed,0);
    h.control('O').value='9';await h.control('O').emit('input');pending.resolve(fixture(calculated));await calculation;const captured=await saving;
    assert.equal(captured.records[0].draft.rows[0].inputs.O,9);assert.equal(h.audit.state.draft.rows[0].inputs.O,9);assert.equal(h.timers.has(h.audit.state.timer),false);
  });
  await check('Project Save cannot follow a replaced editor while waiting for its calculation', async h => {
    const pending=deferred();h.api.present(fixture());h.audit.setRequest(()=>pending.promise);const calculation=h.audit.calculate();await flush();
    const saving=h.api.completeProjectSnapshot();h.api.close();h.api.present(fixture(undefined,{id:'replacement'}));pending.resolve(fixture());await calculation;
    await assert.rejects(saving,/editor changed/);assert.equal(h.audit.state.record.id,'replacement');
  });
  await check('Project Save awaits local draft calculation without treating newer values as already saved', async h => {
    const original=prepared(bundle(portable())),pending=deferred();h.api.applyProject(original);await h.api.open('orphan-item');let calls=0;
    h.audit.setProjectRequest(async value=>++calls===1?pending.promise:prepared(value));h.control('O').value='3';await h.control('O').emit('input');
    const calculation=h.audit.calculate();await flush();const saving=h.api.completeProjectSnapshot();await flush();assert.equal(calls,1);
    h.control('O').value='9';await h.control('O').emit('input');pending.resolve(original);await calculation;const captured=await saving;
    assert.equal(calls,2);assert.equal(captured.records[0].draft.rows[0].inputs.O,9);assert.equal(h.api.hasProjectChanges(),true);
  });
  await check('Project Save refuses a shared save operation rather than waiting for its mutation', async h => {
    const pending=deferred();h.api.present(fixture());h.audit.setRequest(()=>pending.promise);const saving=h.audit.save();await flush();
    await assert.rejects(h.api.completeProjectSnapshot(),/current library item operation/);pending.resolve(fixture());await saving;
  });
  await check('A portable orphan project item reopens and edits without the shared library record', async h => {
    const value=bundle(portable());let preparations=0;h.audit.setProjectRequest(async input=>{preparations++;return prepared(input);});
    h.api.applyProject(await h.api.prepareProject(value));await h.api.open('orphan-item');assert.equal(h.calls.length,0);assert.equal(h.api.hasProjectChanges(),false);
    h.control('O').value='4.87654321';await h.control('O').emit('input');await h.audit.calculate();assert.equal(h.api.hasProjectChanges(),true);await h.audit.save();
    assert.equal(h.calls.length,0);assert.equal(h.api.isOpen(),false);assert.equal(h.api.projectSnapshot().records[0].draft.rows[0].inputs.O,4.87654321);assert.ok(preparations>=3);
    await h.api.open('orphan-item');assert.equal(h.control('O').value,'4.88');assert.equal(h.api.projectRecords()[0].title,'Project copy');
  });
  await check('Cancelled file save retains a prepared library draft without marking or globally saving it', async h => {
    h.api.present(fixture());h.control('O').value='8';await h.control('O').emit('input');
    h.audit.setRequest(async(id,action,payload)=>({source_sha256:'calculator-source',record:{...portable(payload.draft),id}}));h.audit.setProjectRequest(async value=>prepared(value));
    await h.api.completeProjectSnapshot();assert.equal(h.api.projectSnapshot(),undefined);assert.equal(h.audit.state.record.project_local,undefined);assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.audit.state.draft.rows[0].inputs.O,8);
  });
  await check('A project save receipt preserves later library edits and retains the captured portable item', async h => {
    h.api.present(fixture());h.control('O').value='6';await h.control('O').emit('input');
    h.audit.setRequest(async(id,action,payload)=>({source_sha256:'calculator-source',record:{...portable(payload.draft),id}}));h.audit.setProjectRequest(async value=>prepared(value));const captured=await h.api.completeProjectSnapshot();
    h.control('O').value='9';await h.control('O').emit('input');h.api.markProjectSaved(captured,captured);
    assert.equal(h.audit.state.draft.rows[0].inputs.O,9);assert.equal(h.api.hasProjectChanges(),true);assert.equal(h.api.projectSnapshot().records[0].draft.rows[0].inputs.O,6);
  });
  await check('Invalid or failed project library preparation preserves editor values and diagram', async h => {
    h.api.present(fixture());h.control('O').value='1e';await h.control('O').emit('input');await assert.rejects(h.api.completeProjectSnapshot(),/input marked invalid/);assert.equal(h.calls.length,0);
    h.control('O').value='3';await h.control('O').emit('input');h.audit.queueDiagram('kept.png','Ynl0ZXM=');h.audit.setRequest(async()=>{throw new Error('No response');});
    await assert.rejects(h.api.completeProjectSnapshot(),/No response/);assert.equal(h.audit.state.draft.rows[0].inputs.O,3);assert.equal(h.audit.state.diagramChange.filename,'kept.png');assert.equal(h.api.hasProjectChanges(),true);
  });
  await check('A delayed file receipt preserves newer project library drafts kept after capture', async h => {
    h.audit.setProjectRequest(async value=>prepared(value));h.api.applyProject(prepared(bundle(portable())));await h.api.open('orphan-item');
    h.control('O').value='6';await h.control('O').emit('input');const captured=await h.api.completeProjectSnapshot();
    h.control('O').value='9';await h.control('O').emit('input');await h.audit.save();assert.equal(h.api.isOpen(),false);
    h.api.markProjectSaved(captured,captured);assert.equal(h.api.projectSnapshot().records[0].draft.rows[0].inputs.O,9);assert.equal(h.api.hasProjectChanges(),true);
    await h.api.open('orphan-item');assert.equal(h.audit.state.draft.rows[0].inputs.O,9);
  });
  await check('Image removal and restoration update project dirty notifications', async h => {
    let changes=0;h.context.window.CeasefireProject={changed(){changes++;}};h.api.present(fixture(undefined,{diagram:{available:true,custom:true,url:'/image'}}));
    await h.byId('library-editor-diagram-remove').emit('click');assert.equal(changes,1);assert.equal(h.api.hasProjectChanges(),true);
    await h.byId('library-editor-diagram-remove').emit('click');assert.equal(changes,2);assert.equal(h.api.hasProjectChanges(),false);
  });
  await check('Cancelling a library draft refreshes project dirty status after discarding its edits', async h => {
    let changes=0;h.context.window.CeasefireProject={changed(){changes++;}};h.api.present(fixture());h.control('O').value='7';await h.control('O').emit('input');const before=changes;
    assert.equal(h.api.hasProjectChanges(),true);h.audit.cancel();assert.ok(changes>before);assert.equal(h.api.hasProjectChanges(),false);
  });
  await check('Pending image reads cannot be lost by shared Save or project Keep', async h => {
    h.audit.setProjectRequest(async value=>prepared(value));
    for(const local of [false,true]){
      let reader;h.context.FileReader=class{readAsDataURL(){reader=this;}};
      if(local){h.api.applyProject(prepared(bundle(portable())));await h.api.open('orphan-item');}else h.api.present(fixture());
      const reading=h.audit.chooseDiagram({name:'pending.png',size:10}),calls=h.calls.length;await flush();assert.equal(h.byId('library-editor-save').disabled,true);
      await h.audit.save();h.audit.cancel();assert.equal(h.api.isOpen(),true);assert.equal(h.calls.length,calls);
      reader.result='data:image/png;base64,Ynl0ZXM=';reader.onload();await reading;assert.equal(h.audit.state.diagramChange.filename,'pending.png');assert.equal(h.byId('library-editor-save').disabled,false);
      h.api.close();
    }
  });
  await check('A late local calculation cannot change a replacement editor with the same record ID', async h => {
    const original=prepared(bundle(portable())),pending=deferred();h.api.applyProject(original);await h.api.open('orphan-item');h.audit.setProjectRequest(()=>pending.promise);
    const work=h.audit.calculate();await flush();h.api.applyProject(original);await h.api.open('orphan-item');h.audit.state.busy=true;
    pending.resolve(original);await work;assert.equal(h.audit.state.busy,true);assert.equal(h.byId('library-editor-message').textContent,'');
  });
  await check('A pending diagram read blocks project saving until its exact image is captured', async h => {
    let reader,changes=0;h.context.FileReader=class{readAsDataURL(){reader=this;}};h.context.window.CeasefireProject={changed(){changes++;}};h.api.present(fixture());
    const reading=h.audit.chooseDiagram({name:'pending.png',size:10});await flush();assert.equal(h.api.hasPendingOperation(),true);
    await assert.rejects(h.api.completeProjectSnapshot(),/diagram to finish loading/);assert.equal(h.calls.length,0);assert.equal(h.audit.state.diagramChange,undefined);
    reader.result='data:image/png;base64,Ynl0ZXM=';reader.onload();await reading;assert.equal(h.api.hasPendingOperation(),false);assert.equal(h.audit.state.diagramChange.filename,'pending.png');assert.equal(h.api.hasProjectChanges(),true);assert.ok(changes>=2);
  });
  await check('Library editor shows only the pipe category and Bulkhead relevant to the item',async h=>{
    const metadata=definition();metadata.groups=['Penetration','Additional Allowances','Unlagged Pipes','Plastic Pipes','Cables/Bundles','Bulkhead'];metadata.group_labels={'Additional Allowances':'OTHER'};metadata.group_visibility={
      'Unlagged Pipes':{column:'K',values:['Unlagged Pipes']},'Plastic Pipes':{column:'K',values:['Plastic Pipes']},
      'Cables/Bundles':{column:'K',values:['Cable Bundles']},Bulkhead:{column:'J',values:['Bulkheads']}};
    for(const group of metadata.groups.slice(1))metadata.row_fields.push({column:`field-${group}`,label:group,group,type:'number',format:'number',units:'',options:[],default:null});
    metadata.row_fields.push({column:'AL',label:'Diameter',group:'Pipes',display_groups:['Unlagged Pipes','Plastic Pipes','Cables/Bundles'],type:'number',format:'number',units:'mm',options:[],default:null});
    const draft=copy(metadata.defaults);draft.rows[0].inputs={J:'Bulkheads',K:'Cable Bundles'};h.api.present(fixture(draft,{definition:metadata,result:result(draft,metadata)}));
    assert.match(text(h.byId('library-editor-groups')),/Penetration.*Cables\/Bundles.*Bulkhead.*OTHER/);assert.equal(h.byId('library-editor-groups').children.at(-1).textContent,'OTHER');assert.doesNotMatch(text(h.byId('library-editor-groups')),/Unlagged Pipes|Plastic Pipes/);
    h.audit.state.group='Cables/Bundles';h.audit.renderFields();assert.match(text(h.byId('library-editor-fields')),/Diameter/);
  });
  await check('Library numeric fields use requested native steps and retain exact values',async h=>{
    h.api.present(fixture());let quantity=h.control('O');assert.equal(quantity.type,'number');assert.equal(quantity.step,'1');quantity.value='2.3456789012345';await quantity.emit('input');assert.equal(h.audit.state.draft.rows[0].inputs.O,2.3456789012345);
    h.audit.state.group='Substrate';h.audit.renderFields();const length=h.control('AW');assert.equal(length.type,'number');assert.equal(length.step,'5');
    const metadata=allowanceDefinition();h.api.present(fixture(undefined,{definition:metadata,result:allowanceResult(metadata.defaults,metadata)}));h.audit.state.group='SETTINGS';h.audit.renderFields();const allowance=h.control('register_allowance_hours',true);assert.equal(allowance.type,'number');assert.equal(allowance.step,'0.05');
  });
  await check('Library item dimension controls write both source columns and omit hidden labour',async h=>{
    const metadata=definition();metadata.groups=['Cabletrays','Pipes'];metadata.row_fields=[
      {column:'AQ',label:'Cabletray W x D',group:'Cabletrays',type:'number',format:'number',units:'mm',paired_column:'AR'},
      {column:'AR',label:'Cabletray Depth',group:'Cabletrays',type:'number',format:'number',units:'mm',hidden:true,paired_into:'AQ'},
      {column:'pipe_labour_hours',label:'Pipe Labour',group:'Pipes',type:'number',format:'number',units:'hrs',hidden:true},
    ];const draft=copy(metadata.defaults);draft.rows[0].inputs={AQ:300,AR:50,pipe_labour_hours:.25};h.api.present(fixture(draft,{definition:metadata,result:result(draft,metadata)}));
    const tray=h.control('AQ');assert.equal(tray.value,'300 x 50');assert.equal(h.control('AR'),undefined);tray.value='900X50';await tray.emit('input');assert.equal(h.audit.state.draft.rows[0].inputs.AQ,900);assert.equal(h.audit.state.draft.rows[0].inputs.AR,50);
    tray.value='900 only';await tray.emit('input');assert.match(h.api.inputProblem(),/invalid/);assert.equal(h.audit.state.draft.rows[0].inputs.AQ,900);assert.equal(h.audit.state.draft.rows[0].inputs.AR,50);
    h.audit.state.group='Pipes';h.audit.renderFields();assert.equal(h.control('pipe_labour_hours'),undefined);assert.doesNotMatch(text(h.byId('library-editor-fields')),/Pipe Labour/);
  });
  await check('Source diagram selection stays unsaved until Save and does not enter calculation requests',async h=>{
    await h.api.open('legacy-row-4');assert.equal(h.byId('library-editor-diagram-image').src,'/api/libraries/penetration/legacy-row-4/image');assert.equal(h.api.hasUnsavedChanges(),false);
    h.audit.queueDiagram('inspection screenshot.png','QUFB');assert.equal(h.api.hasUnsavedChanges(),true);assert.match(h.byId('library-editor-diagram-image').src,/^data:image\/png;base64,QUFB$/);assert.equal(h.byId('library-editor-diagram-caption').textContent,'Contact the manufacturer for further information');
    await h.audit.calculate();assert.equal(Object.hasOwn(h.calls.at(-1).payload,'diagram'),false);
    await h.audit.save();assert.deepEqual(h.calls.at(-1).payload.diagram,{filename:'inspection screenshot.png',content_base64:'QUFB'});assert.equal(h.api.isOpen(),false);
    h.api.present(fixture(undefined,{diagram:{available:true,custom:true,url:'/api/libraries/penetration/legacy-row-4/image'}}));await h.byId('library-editor-diagram-remove').emit('click');assert.equal(h.api.hasUnsavedChanges(),true);await h.audit.save();assert.equal(h.calls.at(-1).payload.diagram,null);
  });
  await check('Library automatic allowances remain raw and clean until manual input, retaining precise and zero overrides and reset',async h=>{
    const metadata=allowanceDefinition(),source=fixture(metadata.defaults,{definition:metadata,result:allowanceResult(metadata.defaults,metadata)});h.api.present(source);h.audit.state.group='Pipes';h.audit.renderFields();let control=h.control('pipe_labour_hours');const before=copy(h.audit.state.draft);
    assert.equal(control.value,'0.30');assert.equal(h.api.hasUnsavedChanges(),false);await control.focus();await control.blur();assert.deepEqual(copy(h.audit.state.draft),before);
    h.audit.setRequest(async(id,action,payload)=>fixture(payload.draft,{definition:metadata,result:allowanceResult(payload.draft,metadata)}));
    for(const value of [0,.123456789012345]){control=h.control('pipe_labour_hours');await control.focus();control.value=String(value);await control.emit('input');await control.blur();await h.audit.calculate();control=h.control('pipe_labour_hours');assert.equal(h.audit.state.draft.rows[0].inputs.pipe_labour_hours,value);await control.focus();assert.equal(control.value,String(value));await control.blur();}
    control=h.control('pipe_labour_hours');control.value='-1';await control.emit('input');assert.match(h.api.inputProblem(),/invalid/);assert.equal(h.audit.state.draft.rows[0].inputs.pipe_labour_hours,.123456789012345);await control.parentNode.children[3].children[1].emit('click');await h.audit.calculate();assert.equal(h.api.inputProblem(),'');assert.equal(h.audit.state.draft.rows[0].inputs.pipe_labour_hours,null);assert.equal(h.control('pipe_labour_hours').value,'0.30');
  });
  await check('Library automatic defaults update from backend only, preserve focused input, and missing defaults never become guessed values',async h=>{
    const metadata=allowanceDefinition(),source=fixture(undefined,{definition:metadata,result:allowanceResult(definition().defaults,metadata)});h.api.present(source);h.audit.state.group='Pipes';h.audit.renderFields();const pipe=h.control('pipe_labour_hours');await pipe.focus();
    h.audit.setRequest(async(id,action,payload)=>fixture(payload.draft,{definition:metadata,result:allowanceResult(payload.draft,metadata,{pipe_labour_hours:.7123456789,register_allowance_hours:.25})}));await h.audit.calculate();assert.equal(pipe.value,'0.3');assert.match(text(pipe.parentNode),/Automatic: 0\.71 hrs/);await pipe.blur();assert.equal(h.control('pipe_labour_hours').value,'0.71');assert.equal(h.api.hasUnsavedChanges(),false);
    const diameter=h.control('AL');await diameter.focus();diameter.value='200';await diameter.emit('input');assert.equal(h.control('pipe_labour_hours').value,'');await h.audit.calculate();assert.equal(h.control('pipe_labour_hours').value,'0.71');assert.equal(diameter.value,'200');await diameter.blur();const large=h.control('AL');large.value='500';await large.emit('input');assert.equal(h.control('pipe_labour_hours').value,'');
    h.audit.setRequest(async(id,action,payload)=>fixture(payload.draft,{definition:metadata,result:allowanceResult(payload.draft,metadata,{pipe_labour_hours:null,register_allowance_hours:.25})}));await h.audit.calculate();assert.equal(h.control('pipe_labour_hours').value,'');assert.match(text(h.control('pipe_labour_hours').parentNode),/No automatic value/);assert.equal(h.audit.state.draft.rows[0].inputs.pipe_labour_hours,undefined);
  });
  await check('Library named allowances are captured by Save and reopen while later edits survive an in-flight receipt',async h=>{
    const metadata=allowanceDefinition(),draft=copy(metadata.defaults);draft.rows[0].inputs={T:'Library fixture',O:1,pipe_labour_hours:.3456789012345};draft.globals.register_allowance_hours=0;h.api.present(fixture(draft,{definition:metadata,result:allowanceResult(draft,metadata)}));h.audit.state.group='Pipes';h.audit.renderFields();
    const pending=deferred();let capture;h.audit.setRequest(async(id,action,payload)=>{capture=copy(payload);return pending.promise;});const saving=h.audit.save();await flush();const pipe=h.control('pipe_labour_hours');pipe.value='.4567890123456';await pipe.emit('input');pending.resolve(fixture(capture.draft,{definition:metadata,revision:1,result:allowanceResult(capture.draft,metadata)}));await saving;
    assert.equal(capture.draft.globals.register_allowance_hours,0);assert.equal(capture.draft.rows[0].inputs.pipe_labour_hours,.3456789012345);assert.equal(h.audit.state.draft.rows[0].inputs.pipe_labour_hours,.4567890123456);assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.api.isOpen(),true);
    let saved;h.audit.setRequest(async(id,action,payload)=>saved=fixture(payload.draft,{definition:metadata,revision:2,result:allowanceResult(payload.draft,metadata)}));await h.audit.save();h.api.present(saved);assert.equal(h.audit.state.draft.rows[0].inputs.pipe_labour_hours,.4567890123456);assert.equal(h.api.hasUnsavedChanges(),false);
  });
  await check('Library price uses the item total independently of the server summary total',async h=>{
    const item=fixture();item.result.summary.grand_total=523.456789;
    h.api.present(item);assert.match(text(h.byId('library-editor-price')),/123\.46/);assert.doesNotMatch(text(h.byId('library-editor-price')),/523\.46/);assert.match(text(h.byId('library-editor-summary')),/523\.46/);
  });
  await check('Unavailable current library prices never fall back to historical workbook charges and zero remains a valid current price',async h=>{
    for(const value of [null,undefined,'#VALUE!',0]){
      const item=fixture();item.price.amount=987.65;item.source_price.amount=654.32;item.result.rows[0].outputs.H=value;const original=copy(item);
      h.api.present(item);assert.equal(h.byId('library-editor-price').textContent,value===0?'$0.00':value==='#VALUE!'?'#VALUE!':'—');assert.deepEqual(copy(item),original);
    }
    const unavailable=fixture(undefined,{result:null,price:{amount:null},source_price:{amount:654.32}});h.api.present(unavailable);assert.equal(h.byId('library-editor-price').textContent,'—');
    const current=fixture(undefined,{result:null,price:{amount:321.09},source_price:{amount:654.32}});h.api.present(current);assert.equal(h.byId('library-editor-price').textContent,'$321.09');
  });
  await check('Raw library globals remain portable but uneditable and the breakdown uses the source projection',async h=>{
    const item=fixture();item.draft.globals={J:'Yes',K:3.14159265358979,L:.123456789012345,M:27.123456789};h.api.present(item);const original=copy(item.draft.globals);
    for(const group of item.definition.groups){h.audit.state.group=group;h.audit.renderFields();assert.ok(walk(h.byId('library-editor-fields')).filter(node=>node.dataset.libraryEditorField).every(control=>control.dataset.libraryEditorGlobal==='false'));assert.equal(h.control('L',true),undefined);}
    const nodes=walk(h.byId('library-editor-breakdown')),table=nodes.find(node=>node.tagName==='table');assert.ok(table);
    assert.match(text(table),/Unit Prices.*Material Quantities.*Material Costs.*Labour Costs.*Task Hours/);
    assert.doesNotMatch(text(table),/Pipes/);assert.match(text(table),/Subtotal.*65\.43.*58\.02.*Check inputs/);assert.doesNotMatch(text(table),/#VALUE!/);
    assert.doesNotMatch(text(h.byId('library-editor-summary')),/Labour hours/);
    h.audit.state.group='Penetration';h.audit.renderFields();h.control('T').value='Edited row only';await h.control('T').emit('input');await h.audit.calculate();assert.deepEqual(h.calls.at(-1).payload.draft.globals,original);await h.audit.save();const saved=copy(h.calls.at(-1).payload.draft);assert.deepEqual(saved.globals,original);h.api.present(fixture(saved));assert.deepEqual(copy(h.audit.state.draft.globals),original);
    const html=fs.readFileSync('static/index.html','utf8');for(const id of ['library-editor-project-allowances','library-editor-globals'])assert.ok(!html.includes(`id="${id}"`),`${id} must not remain in HTML`);
  });
  await check('Library SETTINGS exposes contextual Waste and pipe band fields as saved globals',async h=>{
    const metadata=definition();metadata.groups.push('SETTINGS');metadata.global_fields=[
      {column:'register_allowance_hours',label:'Register Allowance',group:'SETTINGS',type:'number',format:'number',units:'hrs',options:[],default:.25,min:0,step:.05,help:'Register Allowance hours applied to every Firestopping item.'},
      {column:'pipe_labour_50_hours',label:'Pipe Labour up to 50 mm',group:'SETTINGS',type:'number',format:'number',units:'hrs',options:[],default:.25,min:0,step:.05,help:'Pipe Labour hours per collar for pipe diameters up to 50 mm.'},
      {column:'waste_cabletrays',label:'Waste',group:'SETTINGS',type:'number',format:'percent',units:'%',options:[],default:0,min:0,step:1,help:'Applies to Cabletrays.'}
    ];const draft=copy(metadata.defaults);Object.assign(draft.globals,{register_allowance_hours:.25,pipe_labour_50_hours:.25,waste_cabletrays:0});
    h.api.present(fixture(draft,{definition:metadata,result:result(draft,metadata)}));h.audit.state.group='SETTINGS';h.audit.renderFields();
    const waste=h.control('waste_cabletrays',true),pipe=h.control('pipe_labour_50_hours',true),register=h.control('register_allowance_hours',true);assert.ok(waste&&pipe&&register);assert.equal(waste.parentNode.children[0].textContent,'Waste (%)');assert.equal(waste.title,'Applies to Cabletrays.');assert.equal(register.parentNode.children[0].textContent,'Register Allowance (hrs)');
    waste.value='8.5';await waste.emit('input');pipe.value='.6';await pipe.emit('input');register.value='.1';await register.emit('input');assert.equal(h.audit.state.draft.globals.waste_cabletrays,.085);assert.equal(h.audit.state.draft.globals.pipe_labour_50_hours,.6);assert.equal(h.audit.state.draft.globals.register_allowance_hours,.1);
    let capture;h.audit.setRequest(async(id,action,payload)=>{capture=copy(payload);return fixture(payload.draft,{definition:metadata,result:result(payload.draft,metadata)});});await h.audit.calculate();assert.equal(capture.draft.globals.waste_cabletrays,.085);
  });
  await check('Library editor separates Settings and edits the same routing and task-hour bands as the main estimator',async h=>{
    const metadata=definition();metadata.groups=['Penetration','Lagged Pipes','Unlagged Pipes','SETTINGS'];metadata.group_visibility={
      'Lagged Pipes':{column:'K',route_key:'lagged_pipes'},'Unlagged Pipes':{column:'K',route_key:'unlagged_pipes'}};
    metadata.row_fields.push({column:'lagged-field',label:'Lagged detail',group:'Lagged Pipes',type:'number',format:'number',units:'mm',options:[],default:null});
    metadata.global_fields=[{column:'register_allowance_hours',label:'Register Allowance',group:'SETTINGS',type:'number',format:'number',units:'hrs',options:[],default:.25,min:0,step:.05,help:'Register Allowance hours applied to every Firestopping item.'}];
    metadata.settings={service_routes:[{key:'lagged_pipes',label:'Lagged Pipes'},{key:'unlagged_pipes',label:'Unlagged Pipes'}],labour_bands:[{key:'board',label:'Board Task Hours',units:'m²',basis:'Board area',overflow:'final'}]};
    const draft=copy(metadata.defaults);draft.rows[0].inputs.K='Lagged Pipes';Object.assign(draft.globals,{register_allowance_hours:.25,service_routes:{lagged_pipes:['Lagged Pipes'],unlagged_pipes:['Unlagged Pipes']},labour_bands:{board:[{maximum:.15,hours:.5},{maximum:50,hours:5.6}]}});
    h.api.present(fixture(draft,{definition:metadata,result:result(draft,metadata)}));
    assert.doesNotMatch(text(h.byId('library-editor-groups')),/SETTINGS/);assert.ok(walk(h.byId('library-editor-groups')).filter(node=>node.dataset.libraryEditorGroup).every(button=>button.getAttribute('role')==='tab'));
    assert.match(text(h.byId('library-editor-groups')),/Lagged Pipes/);assert.doesNotMatch(text(h.byId('library-editor-groups')),/Unlagged Pipes/);
    await h.byId('library-editor-settings').emit('click');assert.equal(h.byId('library-editor-settings').getAttribute('aria-pressed'),'true');
    const settingsText=text(h.byId('library-editor-fields'));assert.match(settingsText,/SERVICE-TAB ROUTING.*Service Tab.*Service Types.*LAGGED PIPES.*UNLAGGED PIPES.*PRECALCULATED TASK-HOUR BANDS.*Board Task Hours/);assert.doesNotMatch(settingsText,/Separate service types with semicolons|Edit both thresholds and hours/);
    const settingsHeadings=walk(h.byId('library-editor-fields')).filter(node=>node.className==='penetration-settings-subheading');assert.deepEqual(settingsHeadings.map(node=>node.children[0].textContent),['Waste & Allowances','SERVICE-TAB ROUTING','PRECALCULATED TASK-HOUR BANDS']);
    const route=walk(h.byId('library-editor-fields')).find(node=>node.dataset.libraryEditorServiceRoute==='lagged_pipes');route.value='Lagged Pipes; Insulated Pipes';await route.emit('input');assert.deepEqual(copy(h.audit.state.draft.globals.service_routes.lagged_pipes),['Lagged Pipes','Insulated Pipes']);
    let maximum=walk(h.byId('library-editor-fields')).find(node=>node.dataset.libraryEditorBand==='labour_bands.board.0.maximum');maximum.value='.2';await maximum.emit('input');
    let hours=walk(h.byId('library-editor-fields')).find(node=>node.dataset.libraryEditorBand==='labour_bands.board.0.hours');hours.value='.75';await hours.emit('input');assert.deepEqual(copy(h.audit.state.draft.globals.labour_bands.board[0]),{maximum:.2,hours:.75});
    const add=walk(h.byId('library-editor-fields')).find(node=>node.getAttribute('aria-label')==='Add band');
    assert.equal(add.children[0].textContent, '+');
    assert.equal(add.title, 'Add band');
    await add.emit('click');assert.equal(h.audit.state.draft.globals.labour_bands.board.length,3);
    const remove=walk(h.byId('library-editor-fields')).find(node=>/^Remove Board Task Hours band/.test(node.getAttribute('aria-label')||''));assert.equal(remove.title,remove.getAttribute('aria-label'));assert.match(remove.innerHTML, /<svg [^>]*aria-hidden="true"/);assert.notEqual(remove.textContent,'Remove');await remove.emit('click');assert.equal(h.audit.state.draft.globals.labour_bands.board.length,2);
    let capture;h.audit.setRequest(async(id,action,payload)=>{capture=copy(payload);return fixture(payload.draft,{definition:metadata,result:result(payload.draft,metadata)});});await h.audit.save();assert.deepEqual(capture.draft.globals.service_routes.lagged_pipes,['Lagged Pipes','Insulated Pipes']);assert.equal(capture.draft.globals.labour_bands.board[0].maximum,50);
  });
  await check('Opening the library item leaves the full project state and raw invalid inputs intact',async h=>{
    const project=h.context.penAudit;project.state.draft.rows[0].inputs.T='Unsaved project';project.makeControl(definition().row_fields.find(f=>f.column==='O'),'line-1');
    const projectQuantity=h.byId('penetration-item-quantity').querySelectorAll('[data-penetration-field]').find(el=>el.dataset.penetrationField==='O');projectQuantity.value='1e-';await projectQuantity.emit('input');
    const fingerprint=h.projectApi.projectFingerprint();await h.api.open('legacy-row-4');assert.equal(h.projectApi.projectFingerprint(),fingerprint);assert.equal(projectQuantity.value,'1e-');assert.equal(h.projectApi.hasUnsavedChanges(),true);
    assert.equal(h.api.hasUnsavedChanges(),false);assert.match(text(h.byId('library-editor-price')),/123\.46/);assert.equal(h.byId('firestopping-project-workspace').hidden,true);assert.equal(h.shows(),1);
  });
  await check('Precise numeric and percentage inputs stay exact; invalid text survives input groups',async h=>{
    await h.api.open('legacy-row-4');let input=h.control('O');input.value='12.3456789012345';await input.emit('input');await input.blur();assert.equal(input.value,'12.35');await input.focus();assert.equal(input.value,'12.3456789012345');assert.equal(input.selectionEnd,input.value.length);
    h.audit.state.group='Additional Allowances';h.audit.renderFields();const percent=h.control('AG');percent.value='12.3456789012345';await percent.emit('input');await percent.blur();assert.equal(percent.value,'12.35');await percent.focus();assert.equal(percent.value,'12.3456789012345');assert.equal(h.audit.state.draft.rows[0].inputs.AG,0.123456789012345);
    h.audit.state.group='Penetration';h.audit.renderFields();input=h.control('O');input.value='1e-';await input.emit('input');h.audit.state.group='Additional Allowances';h.audit.renderFields();assert.equal(h.control('AG').value,'12.35');h.audit.state.group='Penetration';h.audit.renderFields();assert.equal(h.control('O').value,'1e-');assert.equal(h.audit.state.draft.rows[0].inputs.O,12.3456789012345);assert.equal(h.byId('library-editor-save').disabled,true);assert.equal(h.audit.state.result,null);
  });
  await check('Header Item QTY remains available once in every input section and Settings, without changing its source value',async h=>{
    const metadata=allowanceDefinition(),draft=copy(metadata.defaults);draft.rows[0].inputs.O=3.123456789012345;
    h.api.present(fixture(draft,{definition:metadata,result:allowanceResult(draft,metadata)}));
    for(const group of metadata.groups){
      h.audit.state.group=group;h.audit.renderFields();
      const header=walk(h.byId('library-editor-item-quantity')).filter(el=>el.dataset.libraryEditorField==='O');
      assert.equal(header.length,1);assert.equal(walk(h.byId('library-editor-fields')).some(el=>el.dataset.libraryEditorField==='O'),false);
      assert.equal(h.byId('library-editor-item-quantity').hidden,false);assert.equal(h.audit.state.draft.rows[0].inputs.O,3.123456789012345);
      await header[0].focus();assert.equal(header[0].value,'3.123456789012345');await header[0].blur();
    }
    assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.calls.length,0);
  });
  await check('Calculation sends only the one-row draft, item revision and opaque pricing token',async h=>{
    await h.api.open('legacy-row-4');assert.equal(h.control('T').getAttribute('aria-label'),'Library item: Description');assert.equal(h.control('U').getAttribute('aria-label'),'Library item: System/Install Details');h.control('T').value='Exact service description';await h.control('T').emit('input');h.control('U').value='Exact installation description';await h.control('U').emit('input');h.control('O').value='1.23456789012345';await h.control('O').emit('input');await h.audit.calculate();
    const call=h.calls.at(-1);assert.equal(call.action,'calculate');assert.deepEqual(Object.keys(call.payload).sort(),['draft','pricing_token','revision']);assert.equal(call.payload.pricing_token,'workbook-token');assert.equal(call.payload.draft.rows[0].inputs.O,1.23456789012345);assert.equal(call.payload.draft.rows.length,1);
    assert.equal(call.payload.draft.rows[0].inputs.T,'Exact service description');assert.equal(call.payload.draft.rows[0].inputs.U,'Exact installation description');assert.equal(h.audit.state.definition.row_fields.find(field=>field.column==='T').label,'Item(s)');assert.equal(h.audit.state.definition.row_fields.find(field=>field.column==='U').label,'System');
  });
  await check('A late calculation cannot overwrite later library inputs',async h=>{
    await h.api.open('legacy-row-4');const pending=deferred(),captured=copy(h.audit.state.draft);h.audit.setRequest(()=>pending.promise);const work=h.audit.calculate();await flush();h.control('O').value='88.123456789';await h.control('O').emit('input');pending.resolve(fixture(captured));await work;
    assert.equal(h.audit.state.draft.rows[0].inputs.O,88.123456789);assert.equal(h.audit.state.result,null);assert.equal(h.audit.state.busy,false);
  });
  await check('Refreshing saved shared pricing stays unsaved and all subsequent requests retain its token',async h=>{
    await h.api.open('legacy-row-4');h.audit.setRequest(async(id,action,payload)=>{h.calls.push({id,action,payload:copy(payload)});return fixture(payload.draft,{revision:payload.revision,pricing_token:action==='refresh-pricing'?'shared-token':payload.pricing_token,pricing_basis:'shared',pricing_label:'Saved Pricing Library rates'});});
    await h.audit.refreshPricing();assert.equal(h.audit.state.record.pricing_token,'shared-token');assert.equal(h.api.hasUnsavedChanges(),true);assert.match(h.byId('library-editor-message').textContent,/Save Library Item/);
    await h.audit.calculate();assert.equal(h.calls.at(-1).payload.pricing_token,'shared-token');assert.equal(h.api.hasUnsavedChanges(),true);await h.audit.save();assert.equal(h.calls.at(-1).payload.pricing_token,'shared-token');assert.equal(h.returns.at(-1),'legacy-row-4');
  });
  await check('Pricing refresh preserves edits made while waiting and recalculates using the new token',async h=>{
    await h.api.open('legacy-row-4');const pending=deferred(),before=copy(h.audit.state.draft);h.audit.setRequest(()=>pending.promise);const work=h.audit.refreshPricing();await flush();h.control('O').value='7.7654321';await h.control('O').emit('input');pending.resolve(fixture(before,{pricing_token:'new-shared',pricing_basis:'shared'}));await work;
    assert.equal(h.audit.state.draft.rows[0].inputs.O,7.7654321);assert.equal(h.audit.state.record.pricing_token,'new-shared');assert.equal(h.audit.state.result,null);assert.equal(h.api.hasUnsavedChanges(),true);
    h.audit.setRequest(async(id,action,payload)=>{assert.equal(payload.pricing_token,'new-shared');assert.equal(payload.draft.rows[0].inputs.O,7.7654321);return fixture(payload.draft,{pricing_token:payload.pricing_token});});await h.audit.calculate();assert.equal(h.audit.state.result.rows[0].inputs.O,7.7654321);
  });
  await check('Successful save invalidates reference caches and returns to the original library record only',async h=>{
    const project=h.projectApi.projectFingerprint();await h.api.open('legacy-row-4');h.control('T').value='Library-only description';await h.control('T').emit('input');await h.audit.save();
    assert.equal(h.invalidations(),1);assert.deepEqual(h.returns,['legacy-row-4']);assert.equal(h.api.isOpen(),false);assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.projectApi.projectFingerprint(),project);assert.equal(h.byId('firestopping-project-workspace').hidden,false);
  });
  await check('Save receipts retain later edits, update the item revision and do not navigate away',async h=>{
    await h.api.open('legacy-row-4');h.control('T').value='Captured';await h.control('T').emit('input');const pending=deferred(),captured=copy(h.audit.state.draft);h.audit.setRequest(()=>pending.promise);const work=h.audit.save();await flush();h.control('T').value='Later unsaved';await h.control('T').emit('input');pending.resolve(fixture(captured,{revision:1}));await work;
    assert.equal(h.api.isOpen(),true);assert.equal(h.audit.state.draft.rows[0].inputs.T,'Later unsaved');assert.equal(h.audit.state.record.revision,1);assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.returns.length,0);assert.match(h.byId('library-editor-message').textContent,/later edits/);
    h.audit.setRequest(async(id,action,payload)=>{assert.equal(payload.revision,1);assert.equal(payload.draft.rows[0].inputs.T,'Later unsaved');return fixture(payload.draft,{revision:2});});await h.audit.save();assert.equal(h.api.isOpen(),false);
  });
  await check('A stale item conflict leaves the complete local draft and pricing token visible',async h=>{
    await h.api.open('legacy-row-4');h.control('O').value='3.141592653589';await h.control('O').emit('input');const before=copy(h.audit.state.draft);h.audit.setRequest(async()=>{throw new Error('The item changed. Reopen it before saving.');});await h.audit.save();
    assert.deepEqual(copy(h.audit.state.draft),before);assert.equal(h.audit.state.record.pricing_token,'workbook-token');assert.equal(h.api.isOpen(),true);assert.equal(h.returns.length,0);assert.match(h.byId('library-editor-message').textContent,/not saved.*item changed/);assert.equal(h.byId('library-editor-save').disabled,false);
  });
  await check('Cancel discards only the library session and detached controls cannot alter a later item',async h=>{
    await h.api.open('legacy-row-4');const project=h.projectApi.projectFingerprint(),old=h.control('T');old.value='Discarded library edit';await old.emit('input');h.audit.cancel();assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.projectApi.projectFingerprint(),project);
    h.api.present(fixture(undefined,{id:'second',library_id:'FL-ID-002'}));old.value='Late detached event';await old.emit('input');assert.equal(h.audit.state.draft.rows[0].inputs.T,undefined);assert.equal(h.audit.state.record.id,'second');
  });
  await check('Opening another record cannot silently replace an unfinished library editor',async h=>{
    await h.api.open('legacy-row-4');h.control('T').value='Keep this';await h.control('T').emit('input');const calls=h.calls.length;await h.api.open('second');assert.equal(h.calls.length,calls);assert.equal(h.audit.state.record.id,'legacy-row-4');assert.equal(h.audit.state.draft.rows[0].inputs.T,'Keep this');assert.match(h.byId('library-editor-message').textContent,/Finish editing/);
  });
  await check('Old session responses cannot reopen or mutate a cancelled editor',async h=>{
    await h.api.open('legacy-row-4');const pending=deferred(),captured=copy(h.audit.state.draft);h.audit.setRequest(()=>pending.promise);const work=h.audit.calculate();await flush();h.api.close();h.api.present(fixture(undefined,{id:'second'}));pending.resolve(fixture(captured));await work;assert.equal(h.audit.state.record.id,'second');assert.equal(h.audit.state.version,0);
  });
  await check('Formula errors remain readable and unknown historical choices are retained for correction',async h=>{
    const source=fixture();source.draft.rows[0].inputs.J='Legacy service';source.result.errors=[{row_id:null,cell:'H2',message:'#VALUE!'}];source.result.summary.grand_total='#VALUE!';h.api.present(source);
    assert.equal(h.control('J').value,'Legacy service');assert.equal(h.control('J').children.at(-1).disabled,true);assert.match(h.byId('library-editor-price').textContent,/123\.46/);assert.match(text(h.byId('library-editor-summary')),/#VALUE!/);assert.match(h.byId('library-editor-summary-notes').textContent,/H2: #VALUE!/);source.result.rows[0].outputs.H='#VALUE!';h.api.present(source);assert.match(h.byId('library-editor-price').textContent,/#VALUE!/);
    h.control('J').value='Invented';await h.control('J').emit('change');assert.equal(h.audit.state.draft.rows[0].inputs.J,'Legacy service');assert.equal(h.byId('library-editor-save').disabled,true);
  });
  await check('Numeric range errors preserve prior values and block save without requests',async h=>{
    await h.api.open('legacy-row-4');h.control('O').value='1000000000001';await h.control('O').emit('input');const calls=h.calls.length;await h.audit.save();assert.equal(h.calls.length,calls);assert.equal(h.audit.state.draft.rows[0].inputs.O,undefined);assert.match(h.api.inputProblem(),/invalid/);
  });
  await check('Known manufacturer casing displays clear names and preserves original raw values through calculation and unrelated edits',async h=>{
    for(const [raw,label] of [['FIREFLY','Firefly'],['tRaFaLgAr','Trafalgar']]){
      const item=fixture();item.definition.row_fields.push({column:'V',label:'Manufacturer',type:'select',group:'Penetration',format:'text',options:['Firefly','Trafalgar'],default:null});item.draft.rows[0].inputs.V=raw;h.api.present(item);
      const control=h.control('V'),selected=control.children.find(option=>option.value===raw);assert.equal(control.value,raw);assert.equal(selected.textContent,label);assert.notEqual(selected.disabled,true);assert.equal(control.children.filter(option=>option.textContent===label).length,1);assert.doesNotMatch(text(control),/Saved value/);assert.equal(h.api.hasUnsavedChanges(),false);
      h.control('T').value='Unrelated edit';await h.control('T').emit('input');assert.equal(h.audit.state.draft.rows[0].inputs.V,raw);await control.emit('change');assert.equal(h.audit.state.draft.rows[0].inputs.V,raw);assert.equal(h.api.inputProblem(),'');
      let payload;h.audit.setRequest(async(id,action,captured)=>{payload=copy(captured);return fixture(captured.draft,{definition:item.definition});});await h.audit.calculate();assert.equal(payload.draft.rows[0].inputs.V,raw);
    }
  });
  await check('Manufacturer options retain their values and unknown manufacturers or other fields keep strict saved-value handling',async h=>{
    const item=fixture();item.definition.row_fields.push({column:'V',label:'Manufacturer',type:'select',group:'Penetration',format:'text',options:['FIREFLY','TRAFALGAR'],default:null});item.draft.rows[0].inputs.V='Unknown supplier';item.draft.rows[0].inputs.J='FIREFLY';h.api.present(item);
    const control=h.control('V');assert.deepEqual(control.children.slice(1,3).map(option=>[option.textContent,option.value]),[['Firefly','FIREFLY'],['Trafalgar','TRAFALGAR']]);assert.match(control.children.at(-1).textContent,/Saved value: Unknown supplier/);assert.equal(control.children.at(-1).disabled,true);assert.match(h.control('J').children.at(-1).textContent,/Saved value: FIREFLY/);
    control.value='Invented';await control.emit('change');assert.equal(h.audit.state.draft.rows[0].inputs.V,'Unknown supplier');assert.match(h.api.inputProblem(),/invalid/);control.value='TRAFALGAR';await control.emit('change');assert.equal(h.audit.state.draft.rows[0].inputs.V,'TRAFALGAR');assert.equal(h.api.inputProblem(),'');
  });
  await check('Prototype-key and ordinary unknown manufacturers retain literal disabled saved labels and raw values',async h=>{
    for(const raw of ['constructor','toString','__proto__','Unlisted supplier']){
      const item=fixture();item.definition.row_fields.push({column:'V',label:'Manufacturer',type:'select',group:'Penetration',format:'text',options:['Firefly','Trafalgar'],default:null});item.draft.rows[0].inputs.V=raw;h.api.present(item);const control=h.control('V'),saved=control.children.find(option=>option.value===raw);
      assert.equal(control.value,raw);assert.equal(saved.textContent,`Saved value: ${raw} (choose a listed value)`);assert.equal(saved.disabled,true);assert.equal(h.api.hasUnsavedChanges(),false);assert.deepEqual(copy(h.audit.state.draft),item.draft);assert.deepEqual(copy(h.audit.state.definition.row_fields.at(-1).options),['Firefly','Trafalgar']);
      h.control('T').value='Unrelated edit';await h.control('T').emit('input');let captured;h.audit.setRequest(async(id,action,payload)=>{captured=copy(payload);return fixture(payload.draft,{definition:item.definition});});await h.audit.calculate();assert.equal(captured.draft.rows[0].inputs.V,raw);assert.equal(h.audit.state.draft.rows[0].inputs.V,raw);
      const current=h.control('V');current.value=raw;await current.emit('change');assert.match(h.api.inputProblem(),/invalid/);assert.equal(h.audit.state.draft.rows[0].inputs.V,raw);current.value='Trafalgar';await current.emit('change');assert.equal(h.api.inputProblem(),'');assert.equal(h.audit.state.draft.rows[0].inputs.V,'Trafalgar');
    }
  });
  await check('Retired service choices survive presentation and unrelated library calculations',async h=>{
    const options=['uPVC pipe','uPVC floorwaste','PEX pipe','HDPE pipe','Copper Pipes','Steel Pipes','Data Cables','TPS & Fire Alarm Cables'];
    for(const raw of ['Plastic Pipes','Lagged Pipes','Unlagged Pipes','Data Cable Bundles','TPS & Fire Alarm Cable Bundles','Saved custom service']){
      const item=fixture();item.definition.row_fields.push({column:'K',label:'Service Type',type:'select',group:'Penetration',format:'text',options,default:null});item.draft.rows[0].inputs.K=raw;h.api.present(item);
      const control=h.control('K'),saved=control.children.find(option=>option.value===raw);assert.equal(control.value,raw);assert.equal(saved.disabled,true);assert.equal(h.api.hasUnsavedChanges(),false);assert.deepEqual(copy(h.audit.state.draft),item.draft);
      h.control('T').value='Independent description';await h.control('T').emit('input');let captured;h.audit.setRequest(async(id,action,payload)=>{captured=copy(payload.draft);return fixture(payload.draft,{definition:item.definition});});await h.audit.calculate();assert.equal(captured.rows[0].inputs.K,raw);assert.equal(h.audit.state.draft.rows[0].inputs.K,raw);
      const current=h.control('K');current.value='HDPE pipe';await current.emit('change');assert.equal(h.api.inputProblem(),'');assert.equal(h.audit.state.draft.rows[0].inputs.K,'HDPE pipe');
    }
  });
  for (const kind of ['pdf','xlsx']) await check(`Library Item Details ${kind} captures unsaved fields, frozen prices and pending diagram without saving`,async h=>{
    h.api.present(fixture()); h.control('O').value='2.123456789012345'; await h.control('O').emit('input');
    h.control('T').value='EDITOR ONLY UNSAVED'; await h.control('T').emit('input');
    h.audit.queueDiagram('editor.png','cGVuZGluZw==');
    const before={draft:copy(h.audit.state.draft),baseline:h.audit.state.baseline,record:copy(h.audit.state.record),diagram:copy(h.audit.state.diagramChange),project:copy(h.projectApi.projectSnapshot())};
    const pending=deferred();let captured;h.context.window.CeasefireDownloads.save=(path,payload)=>{captured={path,payload:copy(payload)};return pending.promise;};
    const downloading=h.audit.downloadItem(kind);await flush();
    assert.equal(captured.path,`/api/penetration/item.${kind}`); assert.equal(captured.payload.item.inputs.O,2.123456789012345);
    assert.equal(captured.payload.item.inputs.T,'EDITOR ONLY UNSAVED'); assert.equal(captured.payload.item.library_item_id,'legacy-row-4');
    assert.deepEqual(captured.payload.configuration,before.record.configuration); assert.notDeepEqual(captured.payload.configuration,h.pricing);
    assert.deepEqual(captured.payload.diagram,before.diagram);assert.deepEqual(captured.payload.globals,before.draft.globals);
    assert.equal(captured.payload.draft,undefined);assert.equal(captured.payload.revision,undefined);assert.equal(captured.payload.pricing_token,undefined);
    assert.equal(h.byId(`library-editor-item-${kind==='pdf'?'pdf':'excel'}`).getAttribute('aria-busy'),'true');
    assert.equal(h.byId('library-editor-save').disabled,true);assert.equal(h.byId('library-editor-refresh-pricing').disabled,true);
    pending.resolve({filename:`editor.${kind}`,path:`C:/Fixture/editor.${kind}`,preview:kind==='pdf'});await downloading;
    assert.deepEqual(copy(h.audit.state.draft),before.draft);assert.deepEqual(copy(h.audit.state.record),before.record);
    assert.deepEqual(copy(h.audit.state.diagramChange),before.diagram);assert.equal(h.audit.state.baseline,before.baseline);
    assert.deepEqual(copy(h.projectApi.projectSnapshot()),before.project);assert.equal(h.calls.length,0);assert.equal(h.invalidations(),0);
    if(kind==='xlsx')assert.equal(h.byId('library-editor-message').textContent,'editor.xlsx','Native Excel notification names the saved file for its open link');
    assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(h.audit.state.busy,false);assert.equal(h.byId('library-editor-item-pdf').disabled,false);
  });
  await check('Library exports bind retained shared images and portable project images independently',async h=>{
    const captures=[];h.context.window.CeasefireDownloads.save=async(path,payload)=>{captures.push(copy(payload));return{path:'C:/Fixture/item.pdf'};};
    h.api.present(fixture());await h.audit.downloadItem('pdf');assert.equal(captures[0].item.library_item_id,'legacy-row-4');assert.equal(Object.hasOwn(captures[0],'diagram'),false);
    h.api.present(fixture(undefined,{diagram:{available:false}}));await h.audit.downloadItem('pdf');assert.equal(captures[1].diagram,null);
    const diagram={filename:'portable.png',content_base64:'cG9ydGFibGU='};
    h.api.present(fixture(undefined,{id:'project-only',project_local:true,portable:{diagram},diagram:{available:true}}));await h.audit.downloadItem('pdf');
    assert.deepEqual(captures[2].diagram,diagram);assert.equal(captures[2].item.library_item_id,undefined);
    h.audit.state.diagramChange=null;await h.audit.downloadItem('pdf');assert.equal(captures[3].diagram,null);
    assert.equal(h.calls.length,0);
  });
  await check('Library export receipts retain later edits and cannot alter a replacement editor',async h=>{
    h.api.present(fixture());const pending=deferred();let captured;h.context.window.CeasefireDownloads.save=async(path,payload)=>{captured=copy(payload);return pending.promise;};
    const downloading=h.audit.downloadItem('pdf');h.control('T').value='LATER UNSAVED';await h.control('T').emit('input');
    pending.resolve({filename:'captured.pdf',preview:true});await downloading;assert.equal(captured.item.inputs.T,undefined);
    assert.equal(h.audit.state.draft.rows[0].inputs.T,'LATER UNSAVED');assert.match(h.byId('library-editor-message').textContent,/later edits/);assert.ok(h.timers.size>0);
    const delayed=deferred();h.context.window.CeasefireDownloads.save=()=>delayed.promise;const old=h.audit.downloadItem('pdf');
    h.api.present(fixture(undefined,{id:'new-session'}));h.byId('library-editor-message').textContent='New editor notice';
    delayed.resolve({path:'C:/Fixture/old.pdf'});await old;assert.equal(h.audit.state.record.id,'new-session');assert.equal(h.byId('library-editor-message').textContent,'New editor notice');assert.equal(h.audit.state.busy,false);
  });
  await check('Invalid input, active operations and missing frozen prices refuse Library exports; failures retain drafts',async h=>{
    h.api.present(fixture());let count=0;h.context.window.CeasefireDownloads.save=async()=>{count++;throw new Error('Fixture failure');};
    h.audit.state.invalid.set('row:O','Invalid');await h.audit.downloadItem('pdf');assert.equal(count,0);h.audit.state.invalid.clear();
    h.audit.state.diagramReading={};await h.audit.downloadItem('pdf');assert.equal(count,0);h.audit.state.diagramReading=null;
    h.audit.state.busy=true;await h.audit.downloadItem('pdf');assert.equal(count,0);h.audit.state.busy=false;
    delete h.audit.state.record.configuration;await h.audit.downloadItem('pdf');assert.equal(count,0);assert.match(h.byId('library-editor-message').textContent,/captured pricing/);
    h.api.present(fixture());const before=copy(h.audit.state.draft);await h.byId('library-editor-item-pdf').emit('click');assert.equal(count,1);
    assert.deepEqual(copy(h.audit.state.draft),before);assert.match(h.byId('library-editor-message').textContent,/Fixture failure/);assert.equal(h.audit.state.busy,false);assert.equal(h.calls.length,0);
  });
  await check('Documentation retains frozen library pricing and propagates actual export failures without saving the item',async h=>{
    const opened=[];h.context.window.CeasefireLibraryNavigation={open:async kind=>opened.push(kind)};assert.deepEqual(copy(await h.api.documentationExport({format:'pdf'})),{selectionRequired:true});assert.deepEqual(opened,['penetration']);
    h.api.present(fixture());const before=copy(h.audit.state.draft),receipt={saved:true,path:'C:/Fixture/item.xlsx',filename:'item.xlsx',destination:'project'},button=h.element('button');let captured;
    h.context.window.CeasefireDownloads.save=async(path,payload,options)=>{captured={path,payload:copy(payload),button:options.button};return receipt;};
    assert.equal(await h.api.documentationExport({format:'xlsx'},button),receipt);assert.equal(captured.path,'/api/penetration/item.xlsx');assert.deepEqual(captured.payload.configuration,h.audit.state.record.configuration);assert.equal(captured.button,button);assert.deepEqual(copy(h.audit.state.draft),before);assert.equal(h.calls.length,0);
    h.context.window.CeasefireDownloads.save=async()=>{throw Error('Actual source failure');};await assert.rejects(h.api.documentationExport({format:'pdf'},button),/Actual source failure/);assert.equal(h.audit.state.busy,false);
  });
  console.log(`${passed} library editor UI regression checks passed.`);
})().catch(error=>{console.error(error);process.exitCode=1;});
