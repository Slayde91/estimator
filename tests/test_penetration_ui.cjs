const assert=require('node:assert/strict'),fs=require('node:fs');
const {copy,definition,result,allowanceDefinition,allowanceResult,harness}=require('./helpers/penetration_ui.cjs');
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const referenceFileResponse=kind=>({ok:true,status:200,headers:{get:()=>kind==='pdf'?'application/pdf':'application/json'},blob:async()=>({size:100}),json:async()=>({saved:true,path:'C:/Fixture/CLASSIFIRE-Firestopping-Item.xlsx',filename:'CLASSIFIRE-Firestopping-Item.xlsx',destination:'project'})});
const entryFields=[['J','Category','HVAC'],['K','Service Type','Copper Pipes'],['L','Penetration Type','Core Hole'],['M','Substrate Orientation','Vertical'],['N','FRL','-/120/120'],['P','Substrate','Concrete/masonry wall']];
function entryPolicy(h){
  const metadata=definition();metadata.required_item_fields=entryFields.map(([column,label])=>({column,label}));
  for(const [column,label,value] of entryFields)if(!metadata.row_fields.some(field=>field.column===column))metadata.row_fields.push({column,label,type:'select',group:'Penetration',format:'text',options:[value],default:null});
  h.audit.state.definition=copy(metadata);h.audit.setRequest(async(path,payload)=>result(payload.draft,metadata));h.audit.render();return metadata;
}
function multiplierPolicy(h){
  const metadata=definition(),field=(column,label,group,type='number',options=[])=>({column,label,group,type,options,format:type==='select'?'text':'number',units:'',default:null});
  metadata.groups=['Penetration','Products and labour','Unlagged Pipes','Lagged Pipes','Plastic Pipes','Cables/Bundles','Cabletrays','Substrate','Bulkhead'];
  const routes={'Unlagged Pipes':['Copper Pipes'],'Lagged Pipes':['Lagged Copper Pipes'],'Plastic Pipes':['PEX pipe'],'Cables/Bundles':['Data Cables'],Cabletrays:['Data Cables','Cable Trays']};
  metadata.group_visibility={...Object.fromEntries(Object.entries(routes).map(([group,values])=>[group,{column:'K',route_key:group,values}])),Substrate:{column:'L',values:['Oversized','Oversized core hole']},Bulkhead:{column:'J',values:['Bulkheads']}};
  for(const draft of [metadata.defaults,metadata.schedule_defaults])draft.globals.service_routes=copy(routes);
  metadata.row_fields=[field('J','Category','Penetration','select',['Plumbing & Hydraulic','Electrical & Communications','Bulkheads']),field('K','Service Type','Penetration','select',['Copper Pipes','Lagged Copper Pipes','PEX pipe','Data Cables','Cable Trays','Other service']),field('L','Penetration Type','Penetration','select',['Core Hole','Oversized']),field('M','Substrate Orientation','Penetration','select',['Vertical','Horizontal','Saved custom orientation']),field('P','Substrate','Penetration','select',['Concrete/masonry wall','Concrete/masonry floor']),field('O','Item QTY','Penetration'),field('Y','Collar Type','Products and labour','select',['Collar']),field('AL','Diameter','Plastic Pipes'),field('AN','Wrap Multiplier','Pipes'),field('AT','Multiplier','Cabletrays'),field('AY','Board Multiplier','Substrate'),field('BE','Bulkhead Multiplier','Bulkhead')];
  metadata.row_fields.find(field=>field.column==='AN').display_groups=['Unlagged Pipes','Lagged Pipes','Plastic Pipes','Cables/Bundles'];
  h.audit.state.definition=metadata;for(const scope of [h.audit.state,h.audit.state.schedule])scope.draft.globals.service_routes=copy(routes);
  h.audit.setRequest(async(path,payload)=>path.endsWith('/definition')?metadata:result(payload.draft,metadata));h.audit.renderFields();return metadata;
}
async function composerField(h,column,value){
  const field=h.audit.state.definition.row_fields.find(field=>field.column===column),wrapper=h.audit.makeControl(field,h.audit.state.selected),control=wrapper.children[1];
  control.value=String(value);await control.emit(field.type==='select'?'change':'input');
}
const text=node=>[node.textContent,...node.children.map(text)].join(' ');
let passed=0;
async function check(name,fn){const h=harness();h.api.applyProject(await h.api.prepareDefaults());await fn(h);passed++;console.log(`ok - ${name}`);}
(async()=>{
  await check('Composer hides Report without discarding retained report and system selections through edit, update and reopen',async h=>{
    const saved=copy(h.api.projectSnapshot());Object.assign(saved.composer.rows[0],{report_reference:'Retained report Rev A',technical_reference_ids:['saved-system'],takeoff_reference_ids:['linked-system']});saved.composer.rows[0].inputs={T:'Retained item',O:2.34567890123456};
    h.api.applyProject(await h.api.prepareProject(saved));const before=copy(h.api.projectSnapshot());
    const nodes=node=>[node,...node.children.flatMap(nodes)];assert.equal(nodes(h.byId('penetration-row-fields')).some(node=>Object.hasOwn(node.dataset,'penetrationReport')),false);
    h.audit.renderFields();assert.deepEqual(copy(h.api.projectSnapshot()),before);await h.audit.addToSchedule();
    for(const key of ['report_reference','technical_reference_ids','takeoff_reference_ids'])assert.deepEqual(copy(h.api.projectSnapshot().draft.rows[0][key]),saved.composer.rows[0][key]);
    await h.audit.selectRow(h.api.projectSnapshot().draft.rows[0].id);await composerField(h,'T','Edited description');await h.audit.updateSchedule();
    const updated=copy(h.api.projectSnapshot());for(const key of ['report_reference','technical_reference_ids','takeoff_reference_ids'])assert.deepEqual(updated.draft.rows[0][key],saved.composer.rows[0][key]);assert.equal(updated.draft.rows[0].inputs.O,2.34567890123456);
    h.api.applyProject(await h.api.prepareProject(updated));assert.deepEqual(copy(h.api.projectSnapshot()),updated);assert.equal(nodes(h.byId('penetration-row-fields')).some(node=>Object.hasOwn(node.dataset,'penetrationReport')),false);
  });
  await check('Manual Takeoff provenance and literal size survive project save, schedule editing and cancellation', async h=>{
    const source={version:1,scope:'service_plans',project_id:'11111111-1111-4111-8111-111111111111',graph_id:'22222222-2222-4222-8222-222222222222',service_id:'33333333-3333-4333-8333-333333333333',service_revision:2,barrier_id:'44444444-4444-4444-8444-444444444444',barrier_revision:3,context_sha256:'a'.repeat(64),service_size:'600'};
    const snapshot=copy(h.api.projectSnapshot());snapshot.draft.rows=[{id:'physical-source',inputs:{O:2,T:'Manual Takeoff draft'},takeoff_source:source}];
    h.api.applyProject(await h.api.prepareProject(snapshot));assert.deepEqual(copy(h.api.projectSnapshot().draft.rows[0].takeoff_source),source);
    await h.audit.selectRow('physical-source');assert.deepEqual(copy(h.api.projectSnapshot().composer.rows[0].takeoff_source),source);
    await composerField(h,'T','Edited known description');await h.audit.updateSchedule();
    assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Edited known description');assert.deepEqual(copy(h.api.projectSnapshot().draft.rows[0].takeoff_source),source);
  });
  await check('Localized UI never translates product choices or breakdown source labels that match UI words',async h=>{
    const localized=(source,args=[])=>'translated:'+String(source).replace(/\{(\d+)\}/g,(match,index)=>index<args.length?String(typeof args[index]==='function'?args[index]():args[index]):match);
    h.context.window.CeasefireI18n={text(element,source,args){element.textContent=localized(source,args);return element;},attr(element,name,source,args){element.setAttribute(name,localized(source,args));return element;},translate:localized};
    const names=['Board','Primer','Home'],field={column:'X',label:'Board/Batt Type',type:'select',group:'Products and labour',format:'text',options:names,default:null};
    const control=h.audit.makeControl(field,h.audit.state.selected).children[1];
    assert.deepEqual(control.children.slice(1).map(option=>option.textContent),names);assert.deepEqual(control.children.slice(1).map(option=>option.value),names);
    const row={errors:[],inputs:{O:1},breakdown:{rows:[{label:'Board',unit_prices:names.map(label=>({label,value:12.3456789})),material_quantities:[],material_costs:1,labour_costs:0,task_hours:0}],totals:{material_costs:1,labour_costs:0,task_hours:0}}};
    const before=copy(row),rendered=h.context.window.CeasefirePenetrationBreakdown.render(definition(),row);
    const walk=node=>[node,...node.children.flatMap(walk)],source=walk(rendered).filter(node=>node.className==='penetration-breakdown-context');
    assert.deepEqual(source.map(node=>node.textContent),names);assert.deepEqual(row,before);assert.match(text(rendered),/translated:Subtotal/);
  });
  await check('Rapid calculations retain only the newest pending exact draft and recover after the active failure',async h=>{
    const held=deferred(),calls=[];h.audit.setRequest((path,payload)=>{calls.push(copy(payload));return calls.length===1?held.promise:Promise.resolve(result(payload.draft));});
    h.audit.state.draft.rows[0].inputs.O=1;const active=h.audit.calculate();await flush();
    h.audit.state.draft.rows[0].inputs.O=2;h.audit.state.revision++;const obsolete=h.audit.calculate();await flush();
    h.audit.state.draft.rows[0].inputs.O=3.123456789;h.audit.state.revision++;const latest=h.audit.calculate();await flush();
    assert.equal(calls.length,1);await obsolete;held.reject(Error('obsolete failure'));await Promise.all([active,latest]);
    assert.equal(calls.length,2);assert.equal(calls[1].draft.rows[0].inputs.O,3.123456789);assert.equal(h.audit.state.result.draft.rows[0].inputs.O,3.123456789);assert.equal(h.audit.state.calculating,false);
  });
  await check('Project replacement drops a queued Firestopping request before the server sees it',async h=>{
    const held=deferred();let calls=0;h.audit.setRequest(()=>{calls++;return held.promise;});
    const active=h.audit.calculate();await flush();h.audit.state.revision++;const pending=h.audit.calculate();await flush();
    h.api.applyProject({definition:definition(),draft:copy(definition().schedule_defaults),composer:copy(definition().defaults)});
    held.resolve(result({globals:{},rows:[]}));await Promise.all([active,pending]);assert.equal(calls,1);assert.equal(h.audit.state.result,null);assert.equal(h.audit.state.calculating,false);
  });
  await check('Each missing required entry field disables new additions and names/focuses the first missing field without mutating either draft',async h=>{
    entryPolicy(h);const notices=[];h.context.window.CeasefirePenetrationNavigation.notify=async(...args)=>notices.push(args);
    for(const [column,label] of entryFields){
      h.audit.state.draft.rows[0].inputs={...Object.fromEntries(entryFields.map(([key,,value])=>[key,value])),O:1.23456789012345,[column]:null};h.audit.render();
      assert.equal(h.byId('penetration-add-to-schedule').disabled,true);assert.equal(h.byId('penetration-add-to-library').disabled,true);assert.match(h.byId('penetration-required-fields').textContent,new RegExp(`Complete ${label} before adding`));
      const before=copy(h.api.projectSnapshot()),calls=h.calls.length;await h.audit.addToSchedule();await h.audit.addToLibrary();assert.deepEqual(copy(h.api.projectSnapshot()),before);assert.equal(h.calls.length,calls);
      assert.deepEqual(notices,[]);assert.equal(h.context.document.activeElement.dataset.penetrationField,column);assert.equal(h.control(column).required,true);assert.equal(h.control(column).getAttribute('aria-required'),'true');
    }
  });
  await check('Additional material requires a positive quantity in new and reopened schedule items',async h=>{
    const metadata = definition(), group = 'Additional Allowances';
    metadata.row_fields.push(
      {column:'AE',label:'Materials',type:'select',format:'text',group,options:['Seal strip']},
      {column:'AF',label:'Material QTY',type:'number',group}
    );
    h.audit.state.definition = metadata;
    h.audit.setRequest(async (path, payload) => result(payload.draft, metadata));
    h.audit.state.group = group;
    h.audit.render();
    const issue = /Material QTY greater than zero/;
    assert.equal(h.control('AF').required, false);
    await composerField(h, 'AE', 'Seal strip');
    for (const value of ['', '0', '-1']) {
      await composerField(h, 'AF', value);
      await h.control('AF').emit('blur');
      assert.equal(h.control('AF').getAttribute('aria-required'), 'true');
      assert.equal(h.control('AF').getAttribute('aria-invalid'), 'true');
      assert.doesNotMatch(text(h.control('AF').parentNode), issue);
      assert.equal(h.control('AF').getAttribute('aria-errormessage'),'penetration-required-fields');
      assert.match(h.byId('penetration-required-fields').textContent, issue);
      assert.equal(h.byId('penetration-add-to-library').disabled, true);
      assert.equal(h.byId('penetration-add-to-schedule').disabled, true);
    }
    await h.audit.addToSchedule();
    assert.equal(h.context.document.activeElement.dataset.penetrationField, 'AF');
    assert.equal(h.api.projectSnapshot().draft.rows.length, 0);
    await composerField(h, 'AE', '');
    assert.equal(h.control('AF').getAttribute('aria-invalid'), 'false');
    assert.equal(h.control('AF').required, false);
    await composerField(h, 'AE', 'Seal strip');
    await composerField(h, 'AF', '0.125');
    await h.audit.addToSchedule();
    const saved = copy(h.api.projectSnapshot());
    assert.equal(saved.draft.rows[0].inputs.AF, .125);
    saved.draft.rows[0].inputs.AF = null;
    h.api.applyProject({definition:metadata, ...saved});
    assert.match(h.api.scheduleProblem(), issue);
    await h.audit.selectRow(saved.draft.rows[0].id);
    assert.equal(h.byId('penetration-update-schedule').disabled, true);
    await h.audit.updateSchedule();
    assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.AF, null);
    await composerField(h, 'AF', '2.5');
    await h.audit.updateSchedule();
    assert.equal(h.api.scheduleProblem(), '');
    assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.AF, 2.5);
  });
  await check('Complete entry waits for server validation, blocks duplicate clicks and preserves unrounded inputs on append',async h=>{
    entryPolicy(h);const inputs={...Object.fromEntries(entryFields.map(([column,,value])=>[column,value])),O:1.23456789012345,AI:98.76543210987654};h.audit.state.draft.rows[0].inputs=inputs;h.audit.render();
    const pending=deferred(),calls=[];h.audit.setValidationRequest(async(path,payload)=>{calls.push({path,payload:copy(payload)});return pending.promise;});
    const adding=h.audit.addToSchedule();await flush();assert.equal(h.byId('penetration-add-to-schedule').disabled,true);assert.equal(h.api.projectSnapshot().draft.rows.length,0);await h.audit.addToSchedule();assert.equal(calls.length,1);assert.deepEqual(calls[0].payload.draft.rows[0].inputs,inputs);
    pending.resolve({valid:true});await adding;assert.deepEqual(copy(h.api.projectSnapshot().draft.rows[0].inputs),inputs);
  });
  for(const change of ['validation rejection','composer edit','pricing edit','project replacement'])await check(`New entry validation cannot append after ${change}`,async h=>{
    entryPolicy(h);Object.assign(h.audit.state.draft.rows[0].inputs,Object.fromEntries(entryFields.map(([column,,value])=>[column,value])),{O:2});h.audit.render();const pending=deferred();h.audit.setValidationRequest(()=>pending.promise);
    const adding=h.audit.addToSchedule();await flush();if(change==='composer edit'){h.control('T').value='Later edit';await h.control('T').emit('input');}else if(change==='pricing edit')h.pricing.rates.original.price=2;else if(change==='project replacement')h.api.applyProject(await h.api.prepareDefaults());
    const before=copy(h.api.projectSnapshot().draft);if(change==='validation rejection')pending.reject(new Error('Complete Category before adding this Firestopping item.'));else pending.resolve({valid:true});await adding;assert.deepEqual(copy(h.api.projectSnapshot().draft),before);assert.equal(h.audit.state.addingSchedule,false);
  });
  await check('Incomplete historical library rows can still increase existing quantities, while a new incomplete library row cannot be appended',async h=>{
    const metadata=entryPolicy(h);h.audit.state.schedule.draft.rows=[{id:'legacy-row',library_item_id:'pkb-002',inputs:{T:'Historic incomplete',O:3.1234567890123}}];h.audit.state.rowEpochs.set('legacy-row',++h.audit.state.nextEpoch);
    await h.api.addLibraryItem('pkb-002');assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,4.1234567890123);
    h.audit.setRequest(async(path,payload)=>path.endsWith('/edit')?{definition:metadata,library_id:'FL-ID-003',draft:{globals:{},rows:[{id:'source',inputs:{T:'Incomplete source',O:1}}]}}:result(payload.draft,metadata));
    const before=copy(h.api.projectSnapshot().draft);await assert.rejects(()=>h.api.addLibraryItem('pkb-003'),/Complete Category/);assert.deepEqual(copy(h.api.projectSnapshot().draft),before);
  });
  await check('Clear blanks every current item input and pending source binding while retaining schedule, master settings, prices and stable current identity',async h=>{
    const state=h.audit.state; state.draft.rows[0].inputs={T:'Precise draft',O:1.23456789012345,AL:950,W:'Installer',pipe_labour_hours:.123456789};state.draft.rows[0].library_item_id='OLD-SOURCE';
    state.schedule.draft.rows=[{id:'scheduled',inputs:{T:'Saved schedule',O:4.987654321},library_item_id:'KEEP-SOURCE'}];
    state.draft.globals.register_allowance_hours=.456789123;state.schedule.draft.globals.register_allowance_hours=.456789123;
    state.result=result(state.draft);state.diagramChange={filename:'pending.png',content_base64:'AAAA'};state.invalid.set('["line-1","O"]',{value:'1e',error:'Incomplete'});
    const id=state.selected,before=copy({schedule:state.schedule.draft,globals:state.draft.globals,pricing:h.pricing});
    await h.byId('penetration-clear').emit('click');
    assert.equal(state.selected,id);assert.deepEqual(copy(state.draft.rows),[{id,inputs:{}}]);assert.equal(state.diagramChange,undefined);assert.equal(state.invalid.size,0);assert.equal(state.result,null);
    assert.deepEqual(copy({schedule:state.schedule.draft,globals:state.draft.globals,pricing:h.pricing}),before);assert.equal(h.api.hasUnsavedChanges(),true);
    assert.equal(h.control('O').value,'');assert.equal(h.control('T').value,'');assert.equal(h.timers.size,0,'Clear does not let old calculation timers refill the composer');
  });
  await check('Clear preserves an editable schedule-copy recovery and rejects active linked destination leases',async h=>{
    const state=h.audit.state;state.schedule.draft.rows=[{id:'saved',inputs:{T:'Scheduled',O:2.345678912},library_item_id:'KEEP-SOURCE'}];state.rowEpochs.set('saved',++state.nextEpoch);
    state.draft.rows[0].inputs.T='Previous composer';await h.audit.selectRow('saved');const edit=state.edit,before=copy(state.schedule.draft);
    await h.byId('penetration-clear').emit('click');assert.equal(state.edit,edit);assert.deepEqual(copy(state.schedule.draft),before);await h.audit.cancelEdit();assert.equal(state.draft.rows[0].inputs.T,'Previous composer');
    state.takeoffLease={};const protectedDraft=copy(state.draft);await assert.rejects(()=>h.byId('penetration-clear').emit('click'),/Recover its outcome/);assert.deepEqual(copy(state.draft),protectedDraft);
  });
  await check('Clearing and refilling a valid library schedule edit preserves its original source and stable row identity on Update',async h=>{
    const state=h.audit.state;state.schedule.draft.rows=[{id:'retained-row',inputs:{T:'Scheduled source',O:2.34567891234567},library_item_id:'RETAINED-LIBRARY'}];state.rowEpochs.set('retained-row',++state.nextEpoch);
    state.draft.rows[0].inputs.T='Recovery composer';const previous=copy(state.draft),before=copy({schedule:state.schedule.draft,pricing:h.pricing});await h.audit.selectRow('retained-row');const edit=state.edit;
    // A capture made on this copy is pending, so Clear restores the retained
    // schedule identity rather than carrying that uncommitted source forward.
    state.draft.rows[0].library_item_id='PENDING-NEW-LIBRARY';await h.byId('penetration-clear').emit('click');
    assert.equal(state.edit,edit);assert.deepEqual(copy(edit.before.draft),previous);assert.deepEqual(copy(state.draft.rows),[{id:'retained-row',inputs:{},library_item_id:'RETAINED-LIBRARY'}]);assert.deepEqual(copy({schedule:state.schedule.draft,pricing:h.pricing}),before);assert.equal(h.byId('penetration-update-schedule').disabled,false);
    const description=h.control('T','retained-row'),quantity=h.control('O','retained-row');description.value='Refilled exact source edit';await description.emit('input');quantity.value='4.98765432109876';await quantity.emit('input');await h.byId('penetration-update-schedule').emit('click');
    assert.deepEqual(copy(state.schedule.draft.rows),[{id:'retained-row',inputs:{T:'Refilled exact source edit',O:4.98765432109876},library_item_id:'RETAINED-LIBRARY'}]);assert.deepEqual(copy(state.schedule.draft.globals),before.schedule.globals);assert.deepEqual(h.pricing,before.pricing);assert.equal(state.edit,null);
  });
  await check('Clear cannot restore stale schedule-source identity or enable Update after a row stamp or epoch changes',async h=>{
    for(const conflict of ['target','epoch']){const state=h.audit.state;state.schedule.draft.rows=[{id:'retained-row',inputs:{T:'Scheduled source',O:2},library_item_id:'RETAINED-LIBRARY'}];state.rowEpochs.set('retained-row',++state.nextEpoch);await h.audit.selectRow('retained-row');
      if(conflict==='target')state.schedule.draft.rows[0].library_item_id='CHANGED-LIBRARY';else state.rowEpochs.set('retained-row',++state.nextEpoch);const before=copy(state.schedule.draft);
      await h.byId('penetration-clear').emit('click');assert.deepEqual(copy(state.draft.rows),[{id:'retained-row',inputs:{}}]);assert.equal(h.byId('penetration-update-schedule').disabled,true);await h.byId('penetration-update-schedule').emit('click');assert.deepEqual(copy(state.schedule.draft),before);await h.audit.cancelEdit();
    }
  });
  await check('Item summary names missing Pipe Labour inputs without hiding native calculation errors or changing the draft',async h=>{
    const state=h.audit.state, draft=copy(state.draft), response=result(state.draft);
    response.summary.labour=response.summary.grand_total=response.summary.total_days=response.summary.labour_hours='#VALUE!';
    response.errors=[{row_id:'line-1',cell:'pipe_labour_hours',message:'Enter Pipe Labour hours for the selected collar; a positive diameter up to 300 mm is required for automatic hours.'},{row_id:null,cell:'F2',message:'#VALUE!'}];
    state.result=response;h.audit.render();assert.doesNotMatch(text(h.byId('penetration-summary')),/#VALUE!/);assert.match(h.byId('penetration-required-fields').textContent,/Item 1: Enter Pipe Labour hours.*positive diameter/);assert.deepEqual(copy(state.draft),draft);assert.equal(state.result.summary.labour,'#VALUE!');
  });
  await check('Unresolved item summary identifies selected missing quantities and crew inputs without exposing cell error codes',async h=>{
    const state=h.audit.state;state.draft.rows[0].inputs={Y:'Collar',O:null,AL:null,AN:null,W:null};const response=result(state.draft);
    response.summary.labour='#VALUE!';response.errors=[{row_id:'line-1',cell:'F4',message:'#VALUE!'}];state.result=response;h.audit.render();
    const notes=h.byId('penetration-required-fields').textContent;for(const name of ['Item QTY','Diameter','Pipe Labour','Collar Multiplier','Teams/Crews'])assert.ok(notes.includes(name));assert.ok(!notes.includes('#VALUE!'));
  });
  await check('Positive finite diameters above the final pipe band remain eligible for automatic hours without a false missing-diameter advisory',async h=>{
    const state=h.audit.state;for(const diameter of [300.00000000001,950.123456789]){
      state.draft.rows[0].inputs={Y:'Collar',O:1.23456789,AL:diameter,AN:1,W:'Installer'};const before=copy(state.draft),response=result(state.draft);
      response.summary.labour='#VALUE!';response.errors=[{row_id:'line-1',cell:'F4',message:'#VALUE!'}];state.result=response;h.audit.render();
      assert.doesNotMatch(h.byId('penetration-required-fields').textContent,/Diameter for automatic Pipe Labour/);assert.deepEqual(copy(state.draft),before);
    }
    state.draft.rows[0].inputs.AL=0;state.result=result(state.draft);state.result.summary.labour='#VALUE!';state.result.errors=[{row_id:'line-1',cell:'F4',message:'#VALUE!'}];h.audit.render();assert.match(h.byId('penetration-required-fields').textContent,/Diameter for automatic Pipe Labour/);
  });
  await check('Legacy workbook labels are presented as Category and Description',async h=>{
    assert.equal(h.control('J').getAttribute('aria-label'),'Item 1: Category');
    assert.equal(h.control('T').getAttribute('aria-label'),'Item 1: Description');
    assert.match(text(h.byId('penetration-row-fields')),/Description/);assert.match(text(h.byId('penetration-row-fields')),/Category/);
    assert.doesNotMatch(text(h.byId('penetration-row-fields')),/Item\(s\)|Items\/Services/);
  });
  await check('Projected category services and Type preserve saved raw inputs until an explicit taxonomy edit',async h=>{
    const metadata=definition();metadata.row_fields.find(field=>field.column==='J').options=['Mechanical','Blank Seal','Structural Timber','Electrical & Communications'];
    metadata.row_fields.push({column:'K',label:'Service Type',group:'Penetration',type:'select',format:'text',units:'',options:['N/A','Power Cables','Conduits'],default:null},{column:'L',label:'Penetration Type',group:'Penetration',type:'select',format:'text',units:'',options:['Core hole','Oversized core hole'],default:null});
    h.audit.state.definition=metadata;Object.assign(h.audit.state.draft.rows[0].inputs,{J:'Mechanical',K:'Blank Seal',L:'Core Hole',O:1.1234567890123});const before=copy(h.api.projectSnapshot());h.audit.renderFields();
    assert.equal(h.control('J').value,'Blank Seal');assert.equal(h.control('K').value,'N/A');assert.equal(h.control('L').value,'Core hole');
    assert.deepEqual(h.control('L').children.filter(option=>option.value&&!option.disabled).map(option=>option.value),['Core hole','Oversized core hole']);
    assert.deepEqual(copy(h.api.projectSnapshot()),before);
    const description=h.control('T');description.value='Unrelated text edit';await description.emit('input');for(const column of ['J','K','L'])assert.equal(h.api.projectSnapshot().composer.rows[0].inputs[column],before.composer.rows[0].inputs[column]);
    h.control('J').value='Structural Timber';await h.control('J').emit('change');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.J,'Structural Timber');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.K,'N/A');
    h.control('K').value='Power Cables';await h.control('K').emit('change');h.control('J').value='Blank Seal';await h.control('J').emit('change');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.K,'N/A');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.O,1.1234567890123);
    Object.assign(h.audit.state.draft.rows[0].inputs,{L:'Empty Opening'});h.audit.renderFields();assert.equal(h.control('L').value,'Empty Opening');assert.ok(h.control('L').children.some(option=>option.value==='Empty Opening'&&option.disabled));assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.L,'Empty Opening');
  });
  await check('Raw Details dropdown settings are hidden while historical custom lists remain unchanged',async h=>{
    const metadata=allowanceDefinition();metadata.settings={detail_option_columns:['J','K','M','N','P','V']};metadata.row_fields.push({column:'K',label:'Service Type',group:'Penetration',type:'select',format:'text',units:'',options:['N/A','Conduits','Power Cables'],default:null},{column:'L',label:'Penetration Type',group:'Penetration',type:'select',format:'text',units:'',options:['Core hole','Oversized core hole'],default:null});
    h.audit.state.definition=metadata;for(const scope of [h.audit.state,h.audit.state.schedule])scope.draft.globals.detail_options={L:['Empty Opening','Custom saved type'],K:['Conduits','Power Cables']};
    h.audit.state.group='SETTINGS';h.audit.renderFields();const walk=node=>[node,...node.children.flatMap(walk)];const controls=walk(h.byId('penetration-row-fields'));
    assert.ok(!controls.some(control=>control.dataset.penetrationDetailOptions));assert.doesNotMatch(text(h.byId('penetration-row-fields')),/DETAILS DROPDOWN VALUES/);
    for(const scope of ['composer','draft']){assert.deepEqual(copy(h.api.projectSnapshot()[scope].globals.detail_options.L),['Empty Opening','Custom saved type']);assert.deepEqual(copy(h.api.projectSnapshot()[scope].globals.detail_options.K),['Conduits','Power Cables']);}
    h.audit.state.group='Penetration';h.audit.renderFields();assert.deepEqual(h.control('L').children.filter(option=>option.value&&!option.disabled).map(option=>option.value),['Core hole','Oversized core hole']);
  });
  await check('Conditional Firestopping groups follow Type and Service Type without changing inputs',async h=>{
    const metadata=definition();metadata.groups=['Penetration','Additional Allowances','Unlagged Pipes','Lagged Pipes','Plastic Pipes','Cables/Bundles','Cabletrays','Substrate','Bulkhead'];metadata.group_labels={Penetration:'DETAILS',Cabletrays:'CABLE TRAYS','Cables/Bundles':'BUNDLES','Additional Allowances':'OTHER'};metadata.group_visibility={
      'Unlagged Pipes':{column:'K',route_key:'Unlagged Pipes',values:['Unlagged Pipes']},'Lagged Pipes':{column:'K',route_key:'Lagged Pipes',values:['Lagged Pipes']},'Plastic Pipes':{column:'K',route_key:'Plastic Pipes',values:['Plastic Pipes']},
      'Cables/Bundles':{column:'K',route_key:'Cables/Bundles',values:['Cable Bundles','D1 Power Cables']},Cabletrays:{column:'K',route_key:'Cabletrays',values:['D1 Power Cables','D2 Comms Cables','Cable Trays']},Substrate:{any:[{column:'L',values:['Oversized','Oversized core hole']},{column:'K',route_key:'Substrate',values:['Blank Seal','Access Panel','Linear Joints','Movement Joints','Fire Dampers']}]},Bulkhead:{column:'J',values:['Bulkheads']}};
    const routes={'Unlagged Pipes':['Unlagged Pipes'],'Lagged Pipes':['Lagged Pipes'],'Plastic Pipes':['Plastic Pipes'],'Cables/Bundles':['Cable Bundles','D1 Power Cables'],Cabletrays:['D1 Power Cables','D2 Comms Cables','Cable Trays'],Substrate:['Blank Seal','Access Panel','Linear Joints','Movement Joints','Fire Dampers']};
    for(const draft of [metadata.defaults,metadata.schedule_defaults])draft.globals.service_routes=copy(routes);
    metadata.row_fields.push({column:'K',label:'Service Type',group:'Penetration',type:'select',format:'text',units:'',options:['Unlagged Pipes','Lagged Pipes','Plastic Pipes','Cable Bundles','D1 Power Cables','Blank Seal'],default:null});
    metadata.row_fields.push({column:'L',label:'Penetration Type',group:'Penetration',type:'select',format:'text',units:'',options:['Core Hole','Oversized'],default:null});
    for(const group of metadata.groups.slice(1))metadata.row_fields.push({column:`field-${group}`,label:group,group,type:'number',format:'number',units:'',options:[],default:null});
    metadata.row_fields.push({column:'AL',label:'Diameter',group:'Pipes',display_groups:['Unlagged Pipes','Lagged Pipes','Plastic Pipes','Cables/Bundles'],type:'number',format:'number',units:'mm',options:[],default:null});
    metadata.row_fields.push({column:'AM',label:'Wrap Length required',group:'Pipes',display_groups:['Unlagged Pipes','Lagged Pipes','Cables/Bundles'],type:'number',format:'number',units:'mm',options:[],default:null});
    metadata.row_fields.push({column:'AN',label:'Wrap Multiplier',group:'Pipes',display_groups:['Unlagged Pipes','Lagged Pipes','Plastic Pipes','Cables/Bundles'],type:'number',format:'number',units:'',options:[],default:null});
    h.audit.state.definition=metadata;h.audit.state.draft.globals.service_routes=copy(routes);h.audit.state.schedule.draft.globals.service_routes=copy(routes);h.audit.state.draft.rows[0].inputs={J:'HVAC',K:'Unlagged Pipes',T:'Long source description'};h.audit.renderFields();
    assert.equal(h.byId('penetration-row-heading').textContent,'HVAC · Unlagged Pipes');
    assert.match(text(h.byId('penetration-input-groups')),/Details.*Unlagged pipes.*Other/);assert.equal(h.byId('penetration-input-groups').children.at(-1).textContent,'Other');assert.doesNotMatch(text(h.byId('penetration-input-groups')),/Plastic pipes|Bundles|Cable trays|Bulkhead/);
    const service=h.control('K');service.value='Plastic Pipes';await service.emit('change');assert.match(text(h.byId('penetration-input-groups')),/Plastic pipes/);assert.doesNotMatch(text(h.byId('penetration-input-groups')),/Unlagged pipes/);
    h.audit.state.group='Plastic Pipes';h.audit.renderFields();assert.ok(h.control('AL'));assert.ok(h.control('AN'));assert.equal(h.control('AN').parentNode.children[0].textContent,'Collar Multiplier');assert.equal(h.control('AM'),undefined);
    h.audit.state.group='Penetration';h.audit.renderFields();const lagged=h.control('K');lagged.value='Lagged Pipes';await lagged.emit('change');assert.match(text(h.byId('penetration-input-groups')),/Lagged pipes/);assert.doesNotMatch(text(h.byId('penetration-input-groups')),/Unlagged pipes/);
    h.audit.state.group='Lagged Pipes';h.audit.renderFields();assert.ok(h.control('AL'));assert.ok(h.control('AM'));assert.ok(h.control('AN'));assert.equal(h.control('AN').parentNode.children[0].textContent,'Multiplier');
    h.audit.state.draft.rows[0].inputs={J:'Bulkheads',K:'Cable Bundles'};h.audit.renderFields();assert.match(text(h.byId('penetration-input-groups')),/Bundles.*Bulkhead/);
    h.audit.state.draft.rows[0].inputs={J:'Electrical',K:'D1 Power Cables'};h.audit.renderFields();assert.match(text(h.byId('penetration-input-groups')),/Bundles.*Cable trays/);
    assert.doesNotMatch(text(h.byId('penetration-input-groups')),/Substrate/);const penetrationType=h.control('L');penetrationType.value='Oversized core hole';await penetrationType.emit('change');assert.match(text(h.byId('penetration-input-groups')),/Substrate/);
    h.audit.state.draft.rows[0].inputs={J:'Electrical',K:'Blank Seal',L:'Core Hole'};h.audit.renderFields();assert.match(text(h.byId('penetration-input-groups')),/Substrate/);
    h.audit.state.edit={rowId:'line-1'};h.audit.renderFields();assert.equal(h.byId('penetration-row-heading').textContent,'Editing schedule item · Blank Seal · N/A');
    h.audit.state.draft.rows[0].inputs.K='Cable Bundles';h.audit.state.group='Cables/Bundles';h.audit.renderFields();assert.match(text(h.byId('penetration-row-fields')),/Diameter/);
  });
  await check('Tab changes show labour advisories while opening the requested tab on the first attempt',async h=>{
    const metadata=definition();metadata.groups=['Products and labour','Additional Allowances','Unlagged Pipes'];metadata.row_fields=[
      {column:'W',label:'Teams/Crews',group:'Products and labour',type:'select',format:'text',units:'',options:['Installer'],default:null},
      {column:'X',label:'Board/Batt Type',group:'Products and labour',type:'select',format:'text',units:'',options:['Board'],default:null},
      {column:'AH',label:'Additional Labour',group:'Additional Allowances',type:'number',format:'number',units:'hrs',options:[],default:null},
      {column:'AL',label:'Diameter',group:'Unlagged Pipes',type:'number',format:'number',units:'mm',options:[],default:null},
    ];h.audit.state.definition=metadata;
    const notices=[];h.context.window.CeasefirePenetrationNavigation.notify=async(...args)=>notices.push(args);
    h.audit.state.draft.rows[0].inputs={X:'Board'};h.audit.state.group='Products and labour';h.audit.renderFields();
    await h.audit.selectGroup('Unlagged Pipes');assert.equal(h.audit.state.group,'Unlagged Pipes');assert.ok(h.byId('penetration-required-fields').textContent.includes('Please select Teams/Crews'));assert.deepEqual(notices,[]);
    await h.audit.selectGroup('Unlagged Pipes');assert.equal(h.audit.state.group,'Unlagged Pipes');
    h.audit.state.draft.rows[0].inputs={AH:1};h.audit.state.group='Additional Allowances';h.audit.renderFields();
    await h.audit.selectGroup('Unlagged Pipes');assert.equal(h.audit.state.group,'Unlagged Pipes');assert.ok(h.byId('penetration-required-fields').textContent.includes('Please select Teams/Crews under Products and Labour'));assert.deepEqual(notices,[]);
    await h.audit.selectGroup('Unlagged Pipes');assert.equal(h.audit.state.group,'Unlagged Pipes');
  });
  await check('Requested service multipliers default from orientation in either entry order and follow automatic orientation changes',async h=>{
    multiplierPolicy(h);
    for(const [service,columns] of [['Copper Pipes',['AN']],['Lagged Copper Pipes',['AN']],['PEX pipe',['AN']],['Data Cables',['AN','AT']],['Cable Trays',['AT']]])for(const order of ['orientation-first','service-first']){
      await h.audit.addRow();
      for(const [column,value] of order==='orientation-first'?[['M','Vertical'],['K',service]]:[['K',service],['M','Vertical']])await composerField(h,column,value);
      for(const column of columns)assert.equal(h.api.projectSnapshot().composer.rows[0].inputs[column],2,`${service} ${order} ${column}`);
      await h.audit.calculate();await composerField(h,'M','Horizontal');for(const column of columns)assert.equal(h.api.projectSnapshot().composer.rows[0].inputs[column],1);
      await composerField(h,'M','Vertical');for(const column of columns)assert.equal(h.api.projectSnapshot().composer.rows[0].inputs[column],2);
      await composerField(h,'M','Saved custom orientation');for(const column of columns)assert.equal(h.api.projectSnapshot().composer.rows[0].inputs[column],undefined,'Unknown orientation has no invented multiplier');
    }
  });
  await check('Substrate-derived orientation updates tracked defaults and board and bulkhead multipliers default to two',async h=>{
    multiplierPolicy(h);await composerField(h,'K','PEX pipe');await composerField(h,'P','Concrete/masonry wall');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.M,'Vertical');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AN,2);
    await composerField(h,'P','Concrete/masonry floor');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.M,'Horizontal');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AN,1);
    await composerField(h,'L','Oversized core hole');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AY,2);await composerField(h,'J','Bulkheads');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.BE,2);
    await composerField(h,'AY','3.12345678901234');await composerField(h,'BE','4.98765432109876');await composerField(h,'M','Vertical');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AY,3.12345678901234);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.BE,4.98765432109876);
  });
  await check('Manual, zero, same-as-default and blank multiplier edits retain ownership through orientation changes',async h=>{
    multiplierPolicy(h);await composerField(h,'K','Data Cables');await composerField(h,'M','Vertical');
    await composerField(h,'AN','2');await composerField(h,'AT','0');await composerField(h,'M','Horizontal');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AN,2);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AT,0);
    await composerField(h,'AN','1.23456789012345');await composerField(h,'AT','');await h.audit.calculate();assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AN,1.23456789012345);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AT,null,'A manual blank stays blank until another context selection');
    await composerField(h,'M','Vertical');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AN,1.23456789012345);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AT,2,'A blank relevant field defaults on an explicit context change');
    await composerField(h,'K','Other service');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AN,1.23456789012345);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AT,undefined,'Leaving a service removes only our unused automatic default');
  });
  await check('Saved, imported and historical composers remain exact on prepare, open, calculate and unrelated edits',async h=>{
    const metadata=multiplierPolicy(h);
    for(const inputs of [{K:'PEX pipe',M:'Vertical',AN:1.23456789012345,AT:0,AY:7.65432109876543,BE:0},{K:'Data Cables',M:'Horizontal',AN:null,AT:null},{K:'Lagged Pipes',M:'Saved custom orientation',AN:2}]){
      const snapshot={draft:copy(metadata.schedule_defaults),composer:{globals:copy(metadata.defaults.globals),rows:[{id:'historical',inputs:copy(inputs)}]}};
      h.api.applyProject(await h.api.prepareProject(snapshot));h.audit.renderFields();await h.audit.calculate();assert.deepEqual(copy(h.api.projectSnapshot().composer.rows[0].inputs),inputs);assert.equal(h.api.hasUnsavedChanges(),false);
      h.audit.state.draft.rows[0].inputs.T='An unrelated description';h.audit.renderFields();await h.audit.calculate();for(const [column,value]of Object.entries(inputs))assert.equal(h.api.projectSnapshot().composer.rows[0].inputs[column],value);
    }
  });
  await check('Clear and new reset multiplier ownership while schedule edit and cancellation preserve retained explicit values',async h=>{
    const metadata=multiplierPolicy(h);await composerField(h,'K','PEX pipe');await composerField(h,'M','Vertical');await h.audit.calculate();
    h.audit.state.schedule.draft.rows=[{id:'saved-row',inputs:{K:'PEX pipe',M:'Horizontal',AN:1.98765432109876}}];h.audit.state.rowEpochs.set('saved-row',++h.audit.state.nextEpoch);
    await h.audit.selectRow('saved-row');await composerField(h,'M','Vertical');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AN,1.98765432109876);assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.AN,1.98765432109876);
    await h.audit.cancelEdit();await composerField(h,'M','Horizontal');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AN,1,'Cancel restores the previous in-memory automatic ownership');
    await h.byId('penetration-clear').emit('click');assert.deepEqual(copy(h.api.projectSnapshot().composer.rows[0].inputs),{});await composerField(h,'M','Vertical');await composerField(h,'K','PEX pipe');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AN,2);
    await h.audit.addRow();assert.deepEqual(copy(h.api.projectSnapshot().composer.rows[0].inputs),metadata.defaults.rows[0].inputs);assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.AN,1.98765432109876);
  });
  await check('Collar warnings appear under Item Details and incomplete mutations remain rejected',async h=>{
    multiplierPolicy(h);h.audit.state.draft.rows[0].inputs={K:'PEX pipe',Y:'Collar',AL:null,AN:null};h.audit.state.group='Plastic Pipes';h.audit.renderFields();
    const notices=[];h.context.window.CeasefirePenetrationNavigation.notify=(...args)=>notices.push(args);const before=copy(h.api.projectSnapshot());
    await h.audit.selectGroup('Penetration');assert.equal(h.audit.state.group,'Penetration');assert.ok(h.byId('penetration-required-fields').textContent.includes('Please enter collar Diameter and Multiplier'));assert.deepEqual(notices,[]);assert.deepEqual(copy(h.api.projectSnapshot()),before);
    h.audit.setValidationRequest(async()=>{throw new Error('Enter a positive diameter and multiplier.');});await h.audit.addToSchedule();assert.equal(h.api.projectSnapshot().draft.rows.length,0);assert.match(h.byId('penetration-message').textContent,/positive diameter and multiplier/);
  });
  await check('Current-item calculation failures appear under Item Details even when the app banner is available',async h=>{
    const messages=[];h.context.window.CeasefirePenetrationNavigation.message=(...args)=>messages.push(args);h.audit.setRequest(async()=>{throw new Error('Synthetic calculator failure');});await h.audit.calculate();assert.match(h.byId('penetration-required-fields').textContent,/Synthetic calculator failure/);assert.deepEqual(messages,[]);assert.equal(h.byId('penetration-message').textContent,'');
  });
  await check('Entering Additional Labour immediately requests Teams/Crews once',async h=>{
    const metadata=definition();metadata.groups=['Additional Allowances','Products and labour'];metadata.row_fields=[
      {column:'AH',label:'Additional Labour',group:'Additional Allowances',type:'number',format:'number',units:'hrs',options:[],default:null},
      {column:'W',label:'Teams/Crews',group:'Products and labour',type:'select',format:'text',units:'',options:['Installer'],default:null},
    ];h.audit.state.definition=metadata;h.audit.state.group='Additional Allowances';h.audit.renderFields();
    const notices=[];h.context.window.CeasefirePenetrationNavigation.notify=async(...args)=>notices.push(args);
    const additional=h.control('AH'), notice=h.byId('penetration-required-fields'), crewMessage='Please select Teams/Crews under Products and Labour';
    additional.value='1.25';await additional.emit('input');assert.ok(notice.textContent.includes(crewMessage));
    additional.value='2';await additional.emit('input');assert.equal(notice.textContent.split(crewMessage).length,2);
    await h.audit.selectGroup('Products and labour');assert.equal(h.audit.state.group,'Products and labour');
    const team=h.control('W');team.value='Installer';await team.emit('change');assert.ok(!notice.textContent.includes(crewMessage));
    team.value='';await team.emit('change');assert.ok(notice.textContent.includes(crewMessage));assert.deepEqual(notices,[]);
  });
  await check('Bulkhead and collar requirements remain advisories and never trap the user in a tab',async h=>{
    const metadata=definition();metadata.groups=['Products and labour','Bulkhead','Plastic Pipes','Additional Allowances'];metadata.row_fields=[
      {column:'W',label:'Teams/Crews',group:'Products and labour',type:'select',format:'text',units:'',options:['Installer'],default:null},
      {column:'X',label:'Board/Batt Type',group:'Products and labour',type:'select',format:'text',units:'',options:['Board'],default:null},
      {column:'Y',label:'Collar Type',group:'Products and labour',type:'select',format:'text',units:'',options:['Collar'],default:null},
      {column:'Z',label:'Framing Type',group:'Products and labour',type:'select',format:'text',units:'',options:['Frame'],default:null},
      {column:'BB',label:'Bulkhead Width',group:'Bulkhead',type:'number',format:'number',units:'mm',options:[],default:null},
      {column:'AL',label:'Diameter',group:'Plastic Pipes',type:'number',format:'number',units:'mm',options:[],default:null},
      {column:'AN',label:'Wrap Multiplier',group:'Plastic Pipes',type:'number',format:'number',units:'',options:[],default:null},
    ];h.audit.state.definition=metadata;
    const notices=[];h.context.window.CeasefirePenetrationNavigation.notify=async(...args)=>notices.push(args);
    h.audit.state.draft.rows[0].inputs={BB:300};h.audit.state.group='Bulkhead';h.audit.renderFields();
    await h.audit.selectGroup('Additional Allowances');assert.equal(h.audit.state.group,'Additional Allowances');assert.ok(h.byId('penetration-required-fields').textContent.includes('Please select [Teams/Crews]; [Board/Batt Type]; [Framing Type] under Products and Labour.'));assert.deepEqual(notices,[]);
    Object.assign(h.audit.state.draft.rows[0].inputs,{W:'Installer',X:'Board'});h.audit.state.group='Bulkhead';await h.audit.selectGroup('Additional Allowances');assert.equal(h.audit.state.group,'Additional Allowances');assert.ok(h.byId('penetration-required-fields').textContent.includes('Please select [Framing Type] under Products and Labour.'));assert.deepEqual(notices,[]);
    h.audit.state.draft.rows[0].inputs.Z='Frame';await h.audit.selectGroup('Additional Allowances');assert.equal(h.audit.state.group,'Additional Allowances');
    h.audit.state.draft.rows[0].inputs={Y:'Collar'};h.audit.state.group='Plastic Pipes';h.audit.renderFields();
    await h.audit.selectGroup('Additional Allowances');assert.equal(h.audit.state.group,'Additional Allowances');assert.ok(h.byId('penetration-required-fields').textContent.includes('Please enter collar Diameter and Multiplier'));assert.deepEqual(notices,[]);
    Object.assign(h.audit.state.draft.rows[0].inputs,{AL:100,AN:1});h.audit.state.group='Plastic Pipes';await h.audit.selectGroup('Additional Allowances');assert.equal(h.audit.state.group,'Additional Allowances');assert.ok(h.byId('penetration-required-fields').textContent.includes('Please select Teams/Crews'));assert.deepEqual(notices,[]);
    await h.audit.selectGroup('Additional Allowances');assert.equal(h.audit.state.group,'Additional Allowances');
  });
  await check('Combined dimension controls preserve source cells and hidden pipe labour stays out of the item form',async h=>{
    const metadata=definition();metadata.groups=['Cabletrays','Substrate','Pipes'];metadata.row_fields=[
      {column:'AQ',label:'Cabletray W x D',group:'Cabletrays',type:'number',format:'number',units:'mm',paired_column:'AR',placeholder:'e.g. 300 x 50'},
      {column:'AR',label:'Cabletray Depth',group:'Cabletrays',type:'number',format:'number',units:'mm',hidden:true,paired_into:'AQ'},
      {column:'AW',label:'Board/Batt W x L',group:'Substrate',type:'number',format:'number',units:'mm',paired_column:'AX'},
      {column:'AX',label:'Board Length',group:'Substrate',type:'number',format:'number',units:'mm',hidden:true,paired_into:'AW'},
      {column:'pipe_labour_hours',label:'Pipe Labour',group:'Pipes',type:'number',format:'number',units:'hrs',hidden:true},
    ];metadata.defaults.rows[0].inputs={AQ:300,AR:50,AW:250,AX:250,pipe_labour_hours:.5};
    h.audit.state.definition=metadata;h.audit.state.draft=copy(metadata.defaults);h.audit.state.selected='line-1';h.audit.state.group='Cabletrays';h.audit.renderFields();
    const tray=h.control('AQ');assert.equal(tray.type,'text');assert.equal(tray.value,'300 x 50');assert.equal(h.control('AR'),undefined);
    tray.value='450x100';await tray.emit('input');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AQ,450);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AR,100);
    tray.value='invalid';await tray.emit('input');assert.match(h.api.inputProblem(),/invalid/);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AQ,450);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AR,100);
    tray.value='';await tray.emit('input');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AQ,null);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AR,null);
    h.audit.state.group='Substrate';h.audit.renderFields();const board=h.control('AW');board.value='1000 × 500';await board.emit('input');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AW,1000);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AX,500);
    h.audit.state.group='Pipes';h.audit.renderFields();assert.equal(h.control('pipe_labour_hours'),undefined);assert.doesNotMatch(text(h.byId('penetration-row-fields')),/Pipe Labour/);
  });
  await check('Requested estimator numbers use native step controls without changing stored precision',async h=>{
    let quantity=h.control('O');assert.equal(quantity.type,'number');assert.equal(quantity.step,'1');
    h.audit.state.group='Substrate';h.audit.renderFields();const length=h.control('AW');assert.equal(length.type,'number');assert.equal(length.step,'5');
    length.value='12.3456789012345';await length.emit('input');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AW,12.3456789012345);
    const metadata=allowanceDefinition();h.audit.state.definition=metadata;Object.assign(h.audit.state.draft.globals,metadata.defaults.globals);Object.assign(h.audit.state.schedule.draft.globals,metadata.schedule_defaults.globals);h.audit.state.group='SETTINGS';h.audit.renderFields();const allowance=h.control('register_allowance_hours',null);assert.equal(allowance.type,'number');assert.equal(allowance.step,'0.05');
  });
  await check('Automatic allowances display server defaults without dirtying inputs and support precise manual, zero and reset values',async h=>{
    const metadata=allowanceDefinition();h.audit.state.definition=metadata;Object.assign(h.audit.state.draft.globals,metadata.defaults.globals);Object.assign(h.audit.state.schedule.draft.globals,metadata.schedule_defaults.globals);const clean=copy(h.api.projectSnapshot());h.api.markProjectSaved(clean,clean);h.audit.state.group='Pipes';h.audit.renderFields();
    h.audit.setRequest(async(path,payload)=>allowanceResult(payload.draft,metadata));const before=copy(h.api.projectSnapshot());
    let control=h.control('pipe_labour_hours');await control.focus();assert.equal(control.value,'');await h.audit.calculate();assert.equal(control.value,'');assert.match(text(control.parentNode),/Automatic: 0\.30 hrs/);await control.blur();assert.equal(control.value,'0.30');assert.deepEqual(copy(h.api.projectSnapshot()),before);assert.equal(h.api.hasUnsavedChanges(),false);
    await control.focus();assert.equal(control.value,'0.3');await control.blur();assert.deepEqual(copy(h.api.projectSnapshot()),before);
    for(const value of [0,.123456789012345]){await control.focus();control.value=String(value);await control.emit('input');await control.blur();await h.audit.calculate();assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.pipe_labour_hours,value);await control.focus();assert.equal(control.value,String(value));await control.blur();assert.match(text(control.parentNode),/Manual allowance/);}
    control.value='-1';await control.emit('input');assert.match(h.api.inputProblem(),/invalid/);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.pipe_labour_hours,.123456789012345);
    await control.parentNode.children.find(el=>el.className==='penetration-automatic-tools').children[1].emit('click');await h.audit.calculate();assert.equal(h.api.inputProblem(),'');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.pipe_labour_hours,null);assert.equal(control.value,'0.30');
    await control.focus();control.value='';await control.emit('input');await control.blur();await h.audit.calculate();assert.equal(control.value,'0.30');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.pipe_labour_hours,null);
  });
  await check('Changed backend defaults refresh idle automatic fields without overwriting focused or manual values and stale responses stay rejected',async h=>{
    const metadata=allowanceDefinition();h.audit.state.definition=metadata;Object.assign(h.audit.state.draft.globals,metadata.defaults.globals);Object.assign(h.audit.state.schedule.draft.globals,metadata.schedule_defaults.globals);const clean=copy(h.api.projectSnapshot());h.api.markProjectSaved(clean,clean);h.audit.state.group='Pipes';h.audit.renderFields();let automatic=.3123456789;
    h.audit.setRequest(async(path,payload)=>allowanceResult(payload.draft,metadata,{pipe_labour_hours:automatic,register_allowance_hours:.25}));await h.audit.calculate();const pipe=h.control('pipe_labour_hours'),diameter=h.control('AL');await pipe.focus();assert.equal(pipe.value,String(automatic));
    automatic=.7123456789;await h.audit.calculate();assert.equal(pipe.value,'0.3123456789');await pipe.blur();assert.equal(pipe.value,'0.71');assert.equal(h.api.hasUnsavedChanges(),false);
    diameter.value='200';await diameter.emit('input');assert.equal(pipe.value,'');await h.audit.calculate();assert.equal(pipe.value,'0.71');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.pipe_labour_hours,undefined);
    pipe.value='0';await pipe.emit('input');automatic=null;await h.audit.calculate();assert.equal(pipe.value,'0.00');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.pipe_labour_hours,0);
    const pending=deferred(),captured=copy(h.audit.state.draft);h.audit.setRequest(()=>pending.promise);const calculating=h.audit.calculate();await flush();pipe.value='0.987654321';await pipe.emit('input');pending.resolve(allowanceResult(captured,metadata));await calculating;assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.pipe_labour_hours,.987654321);assert.equal(h.audit.state.result,null);
    h.audit.setRequest(async(path,payload)=>allowanceResult(payload.draft,metadata,{pipe_labour_hours:null,register_allowance_hours:.25}));await pipe.parentNode.children.find(el=>el.className==='penetration-automatic-tools').children[1].emit('click');await h.audit.calculate();assert.equal(pipe.value,'');assert.match(text(pipe.parentNode),/No automatic value/);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.pipe_labour_hours,null);
  });
  await check('Named allowance overrides survive Add, explicit Update, Remove Undo and project Save Open without changing independent composer state',async h=>{
    const metadata=allowanceDefinition();h.audit.setRequest(async(path,payload)=>path.endsWith('/definition')?metadata:allowanceResult(payload.draft,metadata));h.audit.state.definition=metadata;Object.assign(h.audit.state.draft.globals,metadata.defaults.globals);Object.assign(h.audit.state.schedule.draft.globals,metadata.schedule_defaults.globals);
    Object.assign(h.audit.state.draft.rows[0].inputs,{T:'Allowance fixture',O:2,pipe_labour_hours:.3456789012345});await h.audit.addToSchedule();const original=copy(h.api.projectSnapshot());assert.deepEqual(original.draft.rows[0].inputs,original.composer.rows[0].inputs);
    const id=original.draft.rows[0].id;await h.audit.selectRow(id);h.audit.state.group='Pipes';h.audit.renderFields();const pipe=h.control('pipe_labour_hours',id);pipe.value='.4567890123456';await pipe.emit('input');assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.pipe_labour_hours,.3456789012345);await h.audit.updateSchedule();assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.pipe_labour_hours,.4567890123456);
    h.audit.removeRow(id);h.audit.undoRemove();const saved=copy(h.api.projectSnapshot());h.api.markProjectSaved(saved,saved);assert.equal(h.api.hasUnsavedChanges(),false);h.api.applyProject(await h.api.prepareProject(saved));assert.deepEqual(copy(h.api.projectSnapshot()),saved);assert.equal(h.api.hasUnsavedChanges(),false);
  });
  await check('The shared breakdown preserves eight server rows, separate register and additional labour, and server subtotals without deriving amounts',async h=>{
    const labels=['Additional Labour','Register allowance','Board','Collars','Mastic','Framing','Wrap','Other'];
    const rows=labels.map((label,index)=>({label,unit_prices:[{value:10+index,format:'currency'}],material_quantities:[],material_costs:index+1,labour_costs:index*2,task_hours:index/10}));
    rows[2].material_quantities=[{label:'Substrate',value:1.23456789,units:'m²'},{label:'Bulkhead',value:2.3456789,units:'m²'}];
    rows[5].material_quantities=[{label:'Bulkhead',value:3.456789,units:'m'}];rows[6].material_quantities=[{label:'Pipes',value:4.56789,units:'m²'},{label:'Cabletrays',value:5.6789,units:'m²'}];
    const row={inputs:{AC:989898,AN:878787,AF:767676},outputs:{BQ:656565},errors:[],breakdown:{rows,totals:{material_costs:999.12,labour_costs:888.23,task_hours:777.34},note:'Server calculation basis'}};
    const original=copy(row),rendered=h.context.window.CeasefirePenetrationBreakdown.render(definition(),row),table=rendered.children[0].children[0],body=table.children[2],foot=table.children[3];
    assert.deepEqual(body.children.map(line=>line.children[0].textContent),labels);assert.deepEqual(copy(row),original);
    assert.deepEqual(table.children[1].children[0].children.map(cell=>cell.textContent),['Item','Unit Prices','Material Quantities','Material Costs','Labour Costs','Task Hours']);
    assert.equal(body.children.flatMap(line=>line.children[2].children).length,5);assert.match(text(body),/Substrate.*1\.23.*Bulkhead.*2\.35/);assert.match(text(body),/Pipes.*4\.57.*Cabletrays.*5\.68/);
    for(const index of [0,1,3,4,7])assert.equal(body.children[index].children[2].textContent,'—');
    const subtotal=foot.children[0].children;
    assert.deepEqual(subtotal.map(cell=>cell.textContent),['Subtotal','','$999.12','$888.23','777.34']);
    assert.equal(subtotal[0].colSpan ?? 1,1);assert.equal(subtotal[1].colSpan,2);
    assert.doesNotMatch(text(rendered),/989898|878787|767676|656565/);
    assert.equal(rendered.children[0].tabIndex,0);assert.equal(rendered.children[0].getAttribute('aria-label'),'Item cost breakdown');
  });
  await check('The shared breakdown exposes source errors, distinguishes zero and blank, and retains literal labels',async h=>{
    const row={errors:[{cell:'F4',message:'#VALUE!'}],breakdown:{rows:[{label:'<img src=x>',unit_prices:[{value:0}],material_quantities:[],material_costs:1,labour_costs:null,task_hours:'#DIV/0!'}],totals:{material_costs:0,labour_costs:'#VALUE!',task_hours:null}}};
    const rendered=h.context.window.CeasefirePenetrationBreakdown.render(definition(),row),content=text(rendered);
    assert.doesNotMatch(content,/F4|#VALUE!/);assert.match(content,/Enter Item QTY, Teams\/Crews/);assert.match(content,/<img src=x>/);assert.match(content,/\$0\.00/);assert.doesNotMatch(content,/#DIV\/0!/);assert.match(content,/Check inputs/);assert.match(content,/—/);
    const table=rendered.children[1].children[0],line=table.children[2].children[0];assert.equal(line.children[0].children.length,0);assert.equal(line.children[3].textContent,'$1.00');assert.equal(line.children[4].textContent,'—');
    assert.match(text(h.context.window.CeasefirePenetrationBreakdown.render(definition(),{outputs:{},errors:[]})),/unavailable/);
  });
  await check('The item breakdown omits the redundant Summary and Multipliers groups without changing source values',async h=>{
    const metadata=definition();metadata.output_fields.push({column:'B',label:'Substrate cost',group:'Summary',format:'currency'},{column:'BI',label:'Complexity',group:'Multipliers',format:'percent'},{column:'BJ',label:'Access',group:'Multipliers',format:'percent'});
    const row=result(metadata.defaults).rows[0];Object.assign(row.outputs,{B:37.89123,BI:.123456789,BJ:'#VALUE!'});
    row.breakdown.note='Retained calculation note, omitted from the item display.';
    const original=copy(row),rendered=h.context.window.CeasefirePenetrationBreakdown.render(metadata,row),sections=rendered.children.filter(child=>child.tagName==='details');
    assert.deepEqual(sections,[]);assert.deepEqual(copy(row),original);
    const walk=node=>[node,...node.children.flatMap(walk)];assert.doesNotMatch(text(rendered),/Retained calculation note/);assert.ok(!walk(rendered).some(node=>node.className==='helper penetration-breakdown-note'));
    assert.doesNotMatch(text(rendered),/Summary|Item total|Substrate cost|37\.89|Multipliers|Complexity|12\.35%|Access|Material quantities|Unit prices|Labour days/);
    delete row.breakdown;const unavailable=h.context.window.CeasefirePenetrationBreakdown.render(metadata,row);assert.match(text(unavailable),/unavailable/);assert.doesNotMatch(text(unavailable),/Summary|Item total|Substrate cost|Multipliers|Complexity|Access/);
  });
  await check('An uncertain library save retries the same key and does not claim success',async h=>{
    h.context.crypto={randomUUID:()=> 'stable-capture'};const keys=[];h.audit.state.draft.rows[0].inputs={T:'Pipe',O:1};
    h.audit.setRequest(async(path,payload)=>{keys.push(payload.idempotency_key);throw new Error('Connection lost');});
    await h.audit.addToLibrary();assert.match(h.byId('penetration-message').textContent,/not confirmed/);await h.audit.addToLibrary();assert.deepEqual(keys,['stable-capture','stable-capture']);
    assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.T,'Pipe');assert.equal(h.byId('penetration-add-to-library').disabled,false);
  });
  await check('Calculation normalization and object ordering do not duplicate an uncertain library capture',async h=>{
    let sequence=0;h.context.crypto={randomUUID:()=>`canonical-capture-${++sequence}`};const captured=[];
    h.audit.state.draft.globals={L:0};h.audit.state.draft.rows[0].inputs={T:'Pipe',U:'',O:1};
    h.audit.setRequest(async(path,payload)=>{
      if(path==='/api/libraries/penetration'){
        captured.push(copy(payload));if(captured.length===1)throw new Error('Connection lost after save');
        return{id:'new-1',library_id:'FL-ID-100001',draft:copy(payload.draft),price:{amount:12.34},created:false};
      }
      const normalized=copy(payload.draft);normalized.globals={M:0,L:0,K:null,J:'No'};normalized.rows[0].inputs={O:1,U:null,T:'Pipe'};return result(normalized);
    });
    await h.audit.addToLibrary();assert.match(h.byId('penetration-message').textContent,/not confirmed/);
    await h.audit.calculate();const inventory=h.pricing.inventory;delete h.pricing.inventory;h.pricing.inventory=inventory;
    await h.audit.addToLibrary();assert.equal(captured[0].idempotency_key,captured[1].idempotency_key);assert.deepEqual(captured[0].draft,captured[1].draft);
    assert.deepEqual(captured[0].draft.globals,{J:'No',K:null,L:0,M:0});assert.equal(captured[0].draft.rows[0].inputs.U,null);
    assert.match(h.byId('penetration-message').textContent,/already in/);assert.doesNotMatch(h.byId('penetration-message').textContent,/later edits/);
  });
  for(const transition of ['edit','new project','pricing'])await check(`Late calculations cannot overwrite a later ${transition}`,async h=>{
    const old=deferred(),captured=copy(h.audit.state.draft);h.audit.setRequest(()=>old.promise);const calculating=h.audit.calculate();await flush();
    if(transition==='edit'){h.control('T').value='Later';await h.control('T').emit('input');}
    if(transition==='new project')h.api.applyProject(await h.api.prepareDefaults());
    if(transition==='pricing')h.pricing.rates.original.price=2;
    const receipt=result(captured);receipt.draft.rows[0].inputs.T='Stale';old.resolve(receipt);await calculating;
    assert.notEqual(h.audit.state.draft.rows[0].inputs.T,'Stale');assert.equal(h.audit.state.result,null);
  });
  await check('Detached controls cannot write into a replacement project with the same row IDs',async h=>{
    const old=h.control('T');h.api.applyProject(await h.api.prepareDefaults());old.value='Stale input';await old.emit('input');assert.deepEqual(copy(h.audit.state.draft.rows[0].inputs),{});
  });
  await check('Pricing metadata updates preserve focused precise text and apply only the current snapshot',async h=>{
    const quantity=h.control('O');quantity.value='3.14159265358979';await quantity.emit('input');await quantity.focus();
    const old=deferred();h.audit.setRequest((path,payload)=>path.endsWith('/definition')?old.promise:Promise.resolve(result(payload.draft)));
    h.pricing.rates.original.price=2;const changing=h.api.pricingChanged();await flush();h.pricing.rates.original.price=3;
    const stale=definition();stale.row_fields[4].options=['Wrong historical price'];old.resolve(stale);await changing;assert.deepEqual(copy(h.audit.state.definition.row_fields[4].options),['Installer']);
    assert.equal(quantity.value,'3.14159265358979');assert.equal(h.audit.state.draft.rows[0].inputs.O,3.14159265358979);
  });
  await check('Numeric API bounds remain visibly invalid without replacing the last valid input',async h=>{
    const input=h.control('O');input.value='1000000000000';await input.emit('input');assert.equal(h.api.inputProblem(),'');
    for(const value of ['1000000000000.01','-1000000000000.01','1e309']){input.value=value;await input.emit('input');assert.equal(input.getAttribute('aria-invalid'),'true');assert.equal(h.audit.state.draft.rows[0].inputs.O,1000000000000);}
    input.value='-1000000000000';await input.emit('input');assert.equal(h.api.inputProblem(),'');assert.equal(h.audit.state.draft.rows[0].inputs.O,-1000000000000);
  });
  await check('Summary formula errors disclose the affected cell and message alongside unavailable totals',async h=>{
    h.audit.setRequest(async(path,payload)=>({...result(payload.draft),summary:{grand_total:'#VALUE!'},errors:[{row_id:null,cell:'H2',message:'A source formula returned #VALUE!'}]}));
    await h.audit.calculate();assert.doesNotMatch(text(h.byId('penetration-summary')),/#VALUE!/);assert.match(h.byId('penetration-required-fields').textContent,/A source formula returned an unavailable calculation value/);
  });

  await check('Fresh projects have an empty schedule and one independent composer; opening schedule does not calculate composer',async h=>{
    assert.deepEqual(copy(h.api.projectSnapshot().draft),definition().schedule_defaults);assert.deepEqual(copy(h.api.projectSnapshot().composer),definition().defaults);
    const count=h.calls.length;await h.api.openSchedule();assert.equal(h.calls.length,count+1);assert.equal(h.calls.at(-1).payload.draft.rows.length,0);assert.equal(h.audit.state.result,null);
    await h.api.open();assert.equal(h.calls.at(-1).payload.draft.rows.length,1);assert.equal(h.api.hasUnsavedChanges(),false);
  });
  await check('Estimate Outputs and Firestopping share schedule rows, breakdowns, summary errors and replacement state', async h => {
    const snapshot = copy(h.api.projectSnapshot());
    snapshot.draft.rows = [{id:'shared-row',inputs:{T:'Shared schedule item',O:2.3456789012345}}];
    h.api.applyProject(await h.api.prepareProject(snapshot));
    h.audit.setRequest(async (path,payload) => {
      const response = result(payload.draft);
      response.rows[0].breakdown.rows[0].material_costs = 65.4321;
      return {...response,schedule_breakdown:response.rows[0].breakdown};
    });
    await h.audit.calculateSchedule();
    const pairedText = suffix => {
      const main = text(h.byId(`penetration-main-schedule-${suffix}`));
      assert.equal(main,text(h.byId(`penetration-schedule-${suffix}`)));
      return main;
    };
    assert.equal(text(h.byId('penetration-schedule-body')),text(h.byId('penetration-estimator-schedule-body')));
    assert.match(pairedText('breakdown'),/Wrap/);
    assert.match(pairedText('summary'),/123\.46/);
    assert.notEqual(h.byId('penetration-main-schedule-breakdown').children[0],h.byId('penetration-schedule-breakdown').children[0]);
    const before = copy(h.api.projectSnapshot());
    await h.byId('penetration-schedule-tab-breakdown').emit('click');
    assert.equal(h.byId('penetration-schedule-panel-breakdown').hidden,false);
    assert.deepEqual(copy(h.api.projectSnapshot()),before);
    h.audit.setRequest(async (path,payload) => ({...result(payload.draft),summary:{grand_total:'#VALUE!'},errors:[{row_id:null,cell:'H2',message:'Review shared item'}]}));
    await h.audit.calculateSchedule();
    assert.match(pairedText('summary-notes'),/Review shared item/);
    assert.doesNotMatch(pairedText('summary'),/#VALUE!/);
    h.audit.setRequest(async () => {throw Error('Schedule calculation unavailable');});
    await h.audit.calculateSchedule();
    assert.match(pairedText('message'),/Schedule calculation unavailable/);
    h.api.applyProject({definition:definition(),draft:copy(definition().schedule_defaults),composer:copy(definition().defaults)});
    assert.doesNotMatch(text(h.byId('penetration-schedule-body')),/Shared schedule item/);
    assert.doesNotMatch(pairedText('breakdown'),/Wrap/);
    assert.doesNotMatch(pairedText('summary'),/123\.46/);
  });
  await check('Raw composer and schedule globals survive editing, calculation and reopening without editable allowance controls',async h=>{
    const snapshot={draft:copy(definition().schedule_defaults),composer:copy(definition().defaults)};
    snapshot.composer.globals={J:'Yes',K:3.14159265358979,L:.123456789012345,M:27.123456789};snapshot.draft.globals={J:'No',K:null,L:.076543210987654,M:0};
    h.api.applyProject(await h.api.prepareProject(snapshot));
    h.control('O').value='2.3456789012345';await h.control('O').emit('input');
    assert.equal(h.api.projectSnapshot().draft.rows.length,0);
    await h.audit.calculate();assert.equal(h.calls.at(-1).payload.draft.rows[0].inputs.O,2.3456789012345);assert.deepEqual(copy(h.calls.at(-1).payload.draft.globals),snapshot.composer.globals);assert.equal(h.audit.state.schedule.result,null);
    await h.audit.calculateSchedule();assert.deepEqual(copy(h.calls.at(-1).payload.draft.globals),snapshot.draft.globals);
    for(const group of h.audit.state.definition.groups){h.audit.state.group=group;h.audit.renderFields();assert.ok(h.byId('penetration-row-fields').querySelectorAll('[data-penetration-field]').every(control=>control.dataset.penetrationRow==='line-1'));assert.equal(h.control('L',null),undefined);}
    const captured=h.api.projectSnapshot();h.api.markProjectSaved(captured,captured);assert.equal(h.api.hasUnsavedChanges(),false);h.api.applyProject(await h.api.prepareProject(captured));
    assert.deepEqual(copy(h.api.projectSnapshot().composer.globals),snapshot.composer.globals);assert.deepEqual(copy(h.api.projectSnapshot().draft.globals),snapshot.draft.globals);
    const html=fs.readFileSync('static/index.html','utf8');for(const id of ['penetration-project-allowances','penetration-global-fields','penetration-schedule-global-fields'])assert.ok(!html.includes(`id="${id}"`),`${id} must not remain in HTML`);
  });
  await check('SETTINGS retains saved service routing while synchronizing band units, hours and waste across composer and schedule',async h=>{
    const metadata=definition();metadata.groups.push('SETTINGS');
    metadata.global_fields=[
      {column:'register_allowance_hours',label:'Register Allowance',group:'SETTINGS',type:'number',format:'number',units:'hrs',options:[],default:.25,min:0,step:.05,help:'Register Allowance hours applied to every Firestopping item.'},
      {column:'waste_unlagged_pipes',label:'Waste',group:'SETTINGS',type:'number',format:'percent',units:'%',options:[],default:0,min:0,step:1,help:'Applies to Unlagged Pipes.'},
      {column:'waste_lagged_pipes',label:'Waste',group:'SETTINGS',type:'number',format:'percent',units:'%',options:[],default:0,min:0,step:1,help:'Applies to Lagged Pipes.'},
      {column:'waste_plastic_pipes',label:'Waste',group:'SETTINGS',type:'number',format:'percent',units:'%',options:[],default:0,min:0,step:1,help:'Applies to Plastic Pipes.'},
      {column:'waste_bundles',label:'Waste',group:'SETTINGS',type:'number',format:'percent',units:'%',options:[],default:0,min:0,step:1,help:'Applies to Bundles.'}
    ];
    metadata.settings={service_routes:[{key:'Unlagged Pipes',label:'Unlagged Pipes'},{key:'Lagged Pipes',label:'Lagged Pipes'}],labour_bands:[
      {key:'pipe',label:'Pipe Labour',basis:'Collar diameter',units:'mm',overflow:'manual'},
      {key:'board',label:'Board Task Hours',basis:'Board area',units:'m²',overflow:'last'},
      {key:'mastic',label:'Mastic Task Hours',basis:'Mastic volume',units:'L',overflow:'last'},
      {key:'framing',label:'Framing Task Hours',basis:'Framing length',units:'m',overflow:'last'},
      {key:'wrap',label:'Wrap Task Hours',basis:'Wrap area',units:'m²',overflow:'last'}],structured_global_keys:['service_routes','labour_bands']};
    const routes={'Unlagged Pipes':['Unlagged Pipes'],'Lagged Pipes':['Lagged Pipes']},bands={pipe:[{maximum:50,hours:.25},{maximum:100,hours:.3}],board:[{maximum:.15,hours:.5}],mastic:[{maximum:1,hours:.2}],framing:[{maximum:1,hours:.3}],wrap:[{maximum:.1,hours:.25}]};
    for(const draft of [metadata.defaults,metadata.schedule_defaults])Object.assign(draft.globals,{register_allowance_hours:.25,waste_unlagged_pipes:0,waste_lagged_pipes:0,waste_plastic_pipes:0,waste_bundles:0,service_routes:copy(routes),labour_bands:copy(bands)});
    h.audit.state.definition=metadata;Object.assign(h.audit.state.draft.globals,metadata.defaults.globals);Object.assign(h.audit.state.schedule.draft.globals,metadata.schedule_defaults.globals);
    const settingsTab=h.byId('penetration-settings');settingsTab.dataset.penetrationGroup='SETTINGS';settingsTab.id='penetration-settings';settingsTab.setAttribute('role','tab');
    h.audit.renderFields();assert.equal(h.byId('penetration-input-groups').children.at(-1),settingsTab);assert.ok(h.byId('penetration-input-groups').children.every(button=>button.getAttribute('role')==='tab'));
    await settingsTab.emit('click');assert.equal(h.audit.state.group,'SETTINGS');assert.equal(settingsTab.getAttribute('aria-selected'),'true');assert.equal(h.byId('penetration-row-fields').getAttribute('aria-labelledby'),settingsTab.id);
    const settingsRoot=h.byId('penetration-row-fields');
    assert.match(text(settingsRoot),/Setting.*Applies to.*Value.*Labour allowances.*Every Firestopping item.*Material waste.*PRECALCULATED TASK-HOUR BANDS.*Board Task Hours.*Wrap Task Hours/);
    assert.doesNotMatch(text(settingsRoot),/Separate service types with semicolons|Edit both thresholds and hours/);
    const settingNodes=node=>[node,...node.children.flatMap(settingNodes)],settingsHeadings=settingNodes(settingsRoot).filter(node=>node.className==='penetration-settings-subheading');assert.deepEqual(settingsHeadings.map(node=>node.children[0].textContent),['Waste & Allowances','PRECALCULATED TASK-HOUR BANDS']);
    const settingsCss=fs.readFileSync('static/penetration.css','utf8');assert.match(settingsCss,/\.penetration-settings-table\{[^}]*min-width:0[^}]*table-layout:fixed/);
    const waste=h.control('waste_lagged_pipes',null),register=h.control('register_allowance_hours',null);assert.ok(waste&&register);assert.equal(waste.parentNode.children[0].textContent,'Waste (%)');assert.match(waste.title,/Lagged Pipes/);assert.equal(register.parentNode.children[0].textContent,'Register Allowance (hrs)');
    for(const key of ['waste_unlagged_pipes','waste_lagged_pipes','waste_plastic_pipes','waste_bundles'])assert.ok(h.control(key,null));
    waste.value='12.5';await waste.emit('input');assert.equal(h.audit.state.schedule.draft.globals.waste_lagged_pipes,.125);assert.equal(h.audit.state.draft.globals.waste_lagged_pipes,.125);
    register.value='.15';await register.emit('input');assert.equal(h.audit.state.schedule.draft.globals.register_allowance_hours,.15);assert.equal(h.audit.state.draft.globals.register_allowance_hours,.15);
    const root=h.byId('penetration-row-fields');
    assert.equal(root.querySelectorAll('[data-penetration-service-route]').length,0);
    const detailsIn=node=>[node,...node.children.flatMap(detailsIn)].filter(node=>node.className==='penetration-band-settings');
    let pipe=detailsIn(root).find(node=>/Pipe Labour/.test(text(node)));
    assert.equal(pipe.open,false,'Pipe Labour is initially collapsed');
    const unchangedBands=copy(h.audit.state.schedule.draft.globals.labour_bands);
    pipe.open=true;await pipe.emit('toggle');h.audit.renderFields();
    pipe=detailsIn(root).find(node=>/Pipe Labour/.test(text(node)));assert.equal(pipe.open,true,'Explicit expansion survives rerender');
    pipe.open=false;await pipe.emit('toggle');h.audit.renderFields();
    assert.equal(detailsIn(root).find(node=>/Pipe Labour/.test(text(node))).open,false,'Explicit collapse survives rerender');
    assert.deepEqual(copy(h.audit.state.schedule.draft.globals.labour_bands),unchangedBands,'View toggles do not alter band calculation inputs');
    assert.deepEqual(copy(h.audit.state.schedule.draft.globals.service_routes),routes);
    assert.deepEqual(copy(h.audit.state.draft.globals.service_routes),routes);
    const bandEditors=root.querySelectorAll('[data-penetration-band]');
    assert.equal(bandEditors.length,12);
    const maximum=bandEditors.find(editor=>editor.dataset.penetrationBand==='labour_bands.pipe.0.maximum'),hours=bandEditors.find(editor=>editor.dataset.penetrationBand==='labour_bands.pipe.0.hours');maximum.value='60';await maximum.emit('input');hours.value='.4';await hours.emit('input');assert.deepEqual(copy(h.audit.state.schedule.draft.globals.labour_bands.pipe[0]),{maximum:60,hours:.4});assert.deepEqual(copy(h.audit.state.draft.globals.labour_bands.pipe[0]),{maximum:60,hours:.4});
    const notice=h.byId('penetration-required-fields'), currentWaste=h.control('waste_lagged_pipes',null);
    currentWaste.value='-1';await currentWaste.emit('input');
    maximum.value='101';await maximum.emit('input');
    assert.match(notice.textContent,/Waste · Lagged Pipes: Enter a value of at least 0/);
    assert.match(notice.textContent,/Pipe Labour band 1 maximum mm: Enter a maximum below 100/);
    for(const field of [currentWaste,maximum]){
      assert.equal(field.getAttribute('aria-invalid'),'true');
      assert.equal(field.getAttribute('aria-errormessage'),'penetration-required-fields');
      assert.doesNotMatch(text(field.parentNode),/Enter a (value|maximum)/);
    }
    assert.match(h.api.inputProblem(),/invalid/);
    assert.equal(h.byId('penetration-recalculate').disabled,true);assert.equal(h.byId('penetration-schedule-recalculate').disabled,true);
    assert.equal(h.audit.state.schedule.draft.globals.labour_bands.pipe[0].maximum,60);
    maximum.value='60';await maximum.emit('input');
    assert.doesNotMatch(notice.textContent,/Enter a maximum/);assert.match(notice.textContent,/Lagged Pipes/);
    currentWaste.value='12.5';await currentWaste.emit('input');
    assert.doesNotMatch(notice.textContent,/Enter a value/);assert.equal(h.api.inputProblem(),'');
    const descendants=node=>[node,...node.children.flatMap(descendants)];
    const add=descendants(root).find(node=>node.getAttribute('aria-label')==='Add band');
    assert.equal(add.children[0].textContent, '+');
    assert.equal(add.title, 'Add band');
    await add.emit('click');assert.equal(h.audit.state.schedule.draft.globals.labour_bands.pipe.length,3);assert.equal(h.audit.state.draft.globals.labour_bands.pipe.length,3);
    const remove=descendants(h.byId('penetration-row-fields')).filter(node=>node.tagName==='button'&&/^Remove Pipe Labour band/.test(node.getAttribute('aria-label')||'')).at(-1);assert.equal(remove.title,remove.getAttribute('aria-label'));assert.match(remove.innerHTML, /<svg [^>]*aria-hidden="true"/);assert.notEqual(remove.textContent,'Remove');await remove.emit('click');assert.equal(h.audit.state.schedule.draft.globals.labour_bands.pipe.length,2);assert.equal(h.audit.state.draft.globals.labour_bands.pipe.length,2);
    assert.equal(waste.dataset.penetrationScope,'schedule');assert.equal(waste.dataset.penetrationRow,'');
  });
  await check('Current-item source diagram is saved with its new library record and follows that identity into the schedule',async h=>{
    h.context.crypto={randomUUID:()=>`source-diagram-${'1'.repeat(24)}`};h.audit.state.draft.rows[0].inputs={T:'Diagram item',O:1};
    assert.equal(h.byId('penetration-diagram').hidden,false);assert.equal(h.byId('penetration-diagram-preview').hidden,true);h.audit.queueDiagram('site detail.png','QUFB');assert.match(h.api.inputProblem(),/image\/diagram/);assert.equal(h.byId('penetration-add-to-schedule').disabled,true);assert.match(h.byId('penetration-diagram-image').src,/^data:image\/png;base64,QUFB$/);
    h.audit.state.group='Products and labour';h.audit.renderFields();assert.equal(h.byId('penetration-diagram').hidden,true);assert.equal(h.audit.state.diagramChange.filename,'site detail.png');
    h.audit.state.group='Additional Allowances';h.audit.renderFields();assert.equal(h.byId('penetration-diagram').hidden,true);assert.equal(h.audit.state.diagramChange.content_base64,'QUFB');
    h.audit.state.group='Penetration';h.audit.renderFields();assert.equal(h.byId('penetration-diagram').hidden,false);assert.match(h.byId('penetration-diagram-image').src,/^data:image\/png;base64,QUFB$/);
    let created;h.audit.setRequest(async(path,payload)=>{
      if(path==='/api/libraries/penetration'){created=copy(payload);return{id:'fl-user-100001',library_id:'FL-ID-100001',draft:payload.draft,price:{amount:12.34}};}
      return result(payload.draft);
    });
    await h.audit.addToLibrary();assert.deepEqual(created.diagram,{filename:'site detail.png',content_base64:'QUFB'});assert.equal(h.api.inputProblem(),'');assert.equal(h.api.projectSnapshot().composer.rows[0].library_item_id,'fl-user-100001');assert.equal(h.byId('penetration-diagram-image').src,'/api/libraries/penetration/fl-user-100001/image?v=1');
    await h.audit.addToSchedule();assert.equal(h.api.projectSnapshot().draft.rows[0].library_item_id,'fl-user-100001');assert.equal(h.byId('penetration-schedule-body').children[0].children[8].children[0].src,'/api/libraries/penetration/fl-user-100001/thumbnail?v=1');
  });
  await check('Item Summary uses the sticky quote-summary pattern and the requested title',async h=>{
    const html=fs.readFileSync('static/index.html','utf8'),css=fs.readFileSync('static/penetration.css','utf8');
    assert.match(html,/id="penetration-summary-heading"[^>]*>Item Summary</);assert.doesNotMatch(html,/Current item summary/);assert.match(css,/\.penetration-summary\{position:sticky;top:116px;align-self:start\}/);
    const main=html.indexOf('class="penetration-main"'),breakdown=html.indexOf('aria-labelledby="penetration-breakdown-heading"'),summary=html.indexOf('class="card penetration-summary"');assert.ok(main>0&&main<breakdown&&breakdown<summary);
  });
  await check('Substrate inputs remain available in the current item after allowance controls are removed',async h=>{
    const button=h.byId('penetration-input-groups').children.find(button=>button.textContent==='Substrate');assert.ok(button);await button.emit('click');assert.equal(button.dataset.penetrationGroup,'Substrate');
    const length=h.control('AW');assert.ok(length);length.value='450.123456789';await length.emit('input');await h.audit.calculate();assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AW,450.123456789);assert.equal(h.api.projectSnapshot().draft.rows.length,0);
  });
  await check('Adding composer copies inputs only, preserves independent raw globals and displays recalculated schedule receipt',async h=>{
    h.audit.state.draft.rows[0].inputs={T:'Pipe',O:1.23456789012345};h.audit.state.draft.globals.L=.9;h.audit.state.schedule.draft.globals.L=.17;
    const composer=copy(h.api.projectSnapshot().composer);const receipt=await h.audit.addToSchedule();assert.equal(receipt.added,true);assert.equal(receipt.total,123.456789);
    assert.deepEqual(copy(h.api.projectSnapshot().composer),composer);assert.deepEqual(copy(h.api.projectSnapshot().draft.rows[0].inputs),composer.rows[0].inputs);assert.equal(h.calls.at(-1).payload.draft.globals.L,.17);
    await h.audit.addToSchedule();assert.equal(h.api.projectSnapshot().draft.rows.length,2);assert.match(receipt.message,/current schedule prices/);assert.doesNotMatch(receipt.message,/allowances/);
  });
  await check('The Calculator schedule retains synchronized data in the hidden compatibility projection',async h=>{
    h.audit.state.draft.rows[0].inputs={K:'Pair coil',L:'Core hole',M:'Wall',N:'120/120/120',O:1};await h.audit.addToSchedule();
    const quoteBody=h.byId('penetration-schedule-body'),estimatorBody=h.byId('penetration-estimator-schedule-body');
    assert.equal(quoteBody.children.length,1);assert.equal(estimatorBody.children.length,1);assert.notEqual(quoteBody.children[0],estimatorBody.children[0]);
    assert.deepEqual(quoteBody.children[0].children.slice(1,7).map(cell=>cell.textContent),estimatorBody.children[0].children.slice(1,7).map(cell=>cell.textContent));
    const estimatorQuantity=estimatorBody.children[0].children[6].querySelectorAll('[data-penetration-field]')[0];estimatorQuantity.value='2.75';await estimatorQuantity.emit('input');
    assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,2.75);assert.equal(quoteBody.children[0].children[6].querySelectorAll('[data-penetration-field]')[0].value,'2.75');
    await estimatorBody.querySelectorAll('[data-penetration-remove]')[0].emit('click');await flush();assert.equal(quoteBody.children.length,0);assert.equal(estimatorBody.children.length,0);
    await h.byId('penetration-estimator-undo').emit('click');await flush();assert.equal(quoteBody.children.length,1);assert.equal(estimatorBody.children.length,1);
  });
  await check('Inline schedule quantity retains focus, exact precision and stable DOM without touching the composer',async h=>{
    await h.audit.addToSchedule();const body=h.byId('penetration-estimator-schedule-body'),row=body.children[0],quantity=row.children[6].querySelectorAll('[data-penetration-field]')[0];
    await quantity.focus();quantity.value='2.345678901234';quantity.selectionStart=quantity.selectionEnd=14;await quantity.emit('input');assert.equal(body.children[0],row);assert.equal(h.context.document.activeElement,quantity);assert.equal(quantity.selectionEnd,14);
    assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,2.345678901234);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.O,undefined);
    h.audit.setRequest(async(path,payload)=>{const r=result(payload.draft);r.rows[0].outputs.H=payload.draft.rows[0].inputs.O*10;return r;});await h.audit.calculateSchedule();assert.equal(body.children[0],row);assert.equal(quantity.value,'2.345678901234');assert.equal(row.children[7].textContent,'$23.46');
    await quantity.blur();assert.equal(quantity.value,'2.35');await quantity.focus();assert.equal(quantity.value,'2.345678901234');
  });
  await check('Invalid text stays in its own scope, blocks persistence, and schedule exports ignore unrelated invalid composer input',async h=>{
    await h.audit.addToSchedule();const quantity=h.byId('penetration-estimator-schedule-body').children[0].children[6].querySelectorAll('[data-penetration-field]')[0];
    quantity.value='1e-';await quantity.emit('input');assert.equal(h.control('O').value,'');assert.equal(h.byId('penetration-pdf').disabled,true);await assert.rejects(h.api.completeProjectSnapshot(),/marked invalid/);
    quantity.value='3.14159265358979';await quantity.emit('input');h.control('O').value='bad';await h.control('O').emit('input');assert.equal(h.byId('penetration-pdf').disabled,false);assert.equal(quantity.value,'3.14');
    h.audit.state.group='Products and labour';h.audit.renderFields();h.audit.state.group='Penetration';h.audit.renderFields();assert.equal(h.control('O').value,'bad');assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,3.14159265358979);
  });
  await check('Add to Schedule requires quantity and meaningful item input before adding a row',async h=>{
    const notices=[];h.context.window.CeasefirePenetrationNavigation.notify=async(...args)=>notices.push(args);
    await h.byId('penetration-add-to-schedule').emit('click');assert.ok(h.byId('penetration-required-fields').textContent.includes('Please select a quantity.'));assert.deepEqual(notices,[]);assert.equal(h.api.projectSnapshot().draft.rows.length,0);
    h.audit.state.draft.rows[0].inputs.O=2;h.audit.renderFields();await h.byId('penetration-add-to-schedule').emit('click');assert.ok(h.byId('penetration-required-fields').textContent.includes('Please enter details, products, and/or labour.'));assert.deepEqual(notices,[]);assert.equal(h.api.projectSnapshot().draft.rows.length,0);
    h.audit.state.draft.rows[0].inputs.T='Test item';h.audit.renderFields();await h.byId('penetration-add-to-schedule').emit('click');assert.equal(h.api.projectSnapshot().draft.rows.length,1);assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,2);
  });
  await check('Edit creates a copy; Update is explicit and Cancel restores the previous composer including raw invalid input',async h=>{
    h.audit.state.draft.rows[0].inputs={T:'Scheduled',O:2};await h.audit.addToSchedule();h.control('T').value='Prior current item';await h.control('T').emit('input');h.control('O').value='1e-';await h.control('O').emit('input');
    await h.audit.selectRow('line-1');assert.equal(h.control('T').value,'Scheduled');h.control('T').value='Edited copy';await h.control('T').emit('input');assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Scheduled');
    await h.audit.cancelEdit();assert.equal(h.control('T').value,'Prior current item');assert.equal(h.control('O').value,'1e-');assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Scheduled');
    await h.audit.selectRow('line-1');h.control('T').value='Updated';await h.control('T').emit('input');await h.audit.updateSchedule();assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Updated');assert.equal(h.audit.state.edit,null);
  });
  await check('New item preserves schedule, applies defaults, and declined replacement keeps dirty composer',async h=>{
    h.control('T').value='Keep';await h.control('T').emit('input');await h.audit.addToSchedule();h.audit.state.definition.row_fields.push({column:'Q',type:'select',group:'Penetration',label:'Access',default:'Standard',options:['Standard']});
    h.context.window.CeasefirePenetrationNavigation.confirm=async()=>false;await h.audit.addRow();assert.equal(h.control('T').value,'Keep');
    h.context.window.CeasefirePenetrationNavigation.confirm=async()=>true;await h.audit.addRow();assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.Q,'Standard');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.T,undefined);assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Keep');
  });
  for(const transition of ['composer edit','project replacement','remove and reuse'])await check(`Deferred Edit confirmation cannot overwrite after ${transition}`,async h=>{
    h.control('T').value='Before';await h.control('T').emit('input');await h.audit.addToSchedule();const pending=deferred();h.context.window.CeasefirePenetrationNavigation.confirm=()=>pending.promise;const editing=h.audit.selectRow('line-1');await flush();
    if(transition==='composer edit'){h.control('T').value='Later';await h.control('T').emit('input');}
    if(transition==='project replacement')h.api.applyProject(await h.api.prepareDefaults());
    if(transition==='remove and reuse'){h.audit.removeRow('line-1');await flush();await h.audit.addToSchedule();}
    pending.resolve(true);await editing;assert.equal(h.audit.state.edit,null);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.T,transition==='project replacement'?undefined:transition==='composer edit'?'Later':'Before');
  });
  await check('Deleted or changed schedule targets cannot be overwritten by an earlier edited copy, even after ID reuse or Undo',async h=>{
    await h.audit.addToSchedule();await h.audit.selectRow('line-1');h.control('T').value='Old edit';await h.control('T').emit('input');h.audit.removeRow('line-1');await flush();h.audit.undoRemove();await flush();await h.audit.updateSchedule();assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,undefined);
    await h.audit.selectRow('line-1');const qty=h.byId('penetration-estimator-schedule-body').children[0].children[6].querySelectorAll('[data-penetration-field]')[0];qty.value='4';await qty.emit('input');await h.audit.updateSchedule();assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,4);
  });
  await check('Add another copy while editing does not update the original target',async h=>{
    await h.audit.addToSchedule();await h.audit.selectRow('line-1');h.control('T').value='Copy';await h.control('T').emit('input');await h.audit.addToSchedule();assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,undefined);assert.equal(h.api.projectSnapshot().draft.rows[1].inputs.T,'Copy');assert.equal(h.audit.state.edit.id,'line-1');
  });
  await check('Adding an edited library row requires OK or Cancel and creates an independent copy while retaining the original',async h=>{
    const draft={...definition().schedule_defaults,rows:[{id:'line-1',inputs:{T:'Original library item',O:2},library_item_id:'pkb-002'}]};h.api.applyProject(await h.api.prepareProject({draft}));await h.audit.selectRow('line-1');h.control('T').value='Independent edit';await h.control('T').emit('input');
    const confirmations=[],pending=deferred();h.context.window.CeasefirePenetrationNavigation.confirm=(...args)=>{confirmations.push(args);return pending.promise;};const cancelled=h.audit.addToSchedule();await flush();assert.equal(h.byId('penetration-add-to-schedule').disabled,true);await h.audit.addToSchedule();assert.equal(confirmations.length,1);pending.resolve(false);await cancelled;assert.equal(h.byId('penetration-add-to-schedule').disabled,false);assert.equal(h.api.projectSnapshot().draft.rows.length,1);assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Original library item');
    h.context.window.CeasefirePenetrationNavigation.confirm=async(...args)=>{confirmations.push(args);return true;};await h.audit.addToSchedule();const rows=h.api.projectSnapshot().draft.rows;assert.equal(rows.length,2);assert.equal(rows[0].inputs.T,'Original library item');assert.equal(rows[0].library_item_id,'pkb-002');assert.equal(rows[1].inputs.T,'Independent edit');assert.equal(Object.hasOwn(rows[1],'library_item_id'),false);
    assert.deepEqual(confirmations,[['Add a new schedule item?','A new item will be added to the schedule and the original will also be retained. Do you want to proceed?','OK','Cancel'],['Add a new schedule item?','A new item will be added to the schedule and the original will also be retained. Do you want to proceed?','OK','Cancel']]);
  });
  await check('Library transfer preserves composer including invalid text and view, uses schedule prices and returns a receipt',async h=>{
    h.control('T').value='Unsaved composer';await h.control('T').emit('input');h.control('O').value='bad';await h.control('O').emit('input');h.audit.state.schedule.draft.globals.L=.17345;let navigation=0;h.context.window.CeasefirePenetrationNavigation.show=()=>navigation++;
    const item={library_id:'FL-ID-898',definition:definition(),draft:{globals:{L:.99},rows:[{id:'library-row',inputs:{T:'Library pipe',O:1.23456789012345}}]}};
    h.audit.setRequest(async(path,payload)=>path.endsWith('/edit')?item:result(payload.draft));const before=copy(h.api.projectSnapshot().composer),receipt=await h.api.addLibraryItem('library-id');
    assert.deepEqual(copy(h.api.projectSnapshot().composer),before);assert.equal(h.control('O').value,'bad');assert.equal(navigation,0);assert.equal(receipt.total,123.456789);assert.match(receipt.message,/123\.46/);assert.equal(h.api.projectSnapshot().draft.globals.L,.17345);
  });
  await check('Failed library schedule calculation leaves the added item with an explicit unavailable price',async h=>{
    h.audit.setRequest(async(path)=>{if(path.endsWith('/edit'))return{library_id:'FL-ID-1',definition:definition(),draft:definition().defaults};throw new Error('Service unavailable');});const receipt=await h.api.addLibraryItem('one');assert.equal(receipt.added,true);assert.equal(receipt.total,null);assert.match(receipt.message,/price is unavailable/);assert.equal(h.api.projectSnapshot().draft.rows.length,1);
  });
  for(const transition of ['project','editor','source'])await check(`Library transfer rejects a late ${transition} mismatch without adding rows`,async h=>{
    const pending=deferred();h.audit.setRequest(()=>pending.promise);const transfer=h.api.addLibraryItem('one');await flush();
    if(transition==='project')h.api.applyProject(await h.api.prepareDefaults());if(transition==='editor')h.context.window.CeasefireLibraryEditor={isOpen:()=>true};
    const metadata=definition();if(transition==='source')metadata.source_sha256='other';pending.resolve({library_id:'FL-ID-1',definition:metadata,draft:metadata.defaults});await assert.rejects(transfer);assert.equal(h.api.projectSnapshot().draft.rows.length,0);
  });
  await check('Double library clicks, capacity and invalid schedule inputs cannot add duplicate or hidden rows',async h=>{
    const pending=deferred();h.audit.setRequest((path,payload)=>path.endsWith('/edit')?pending.promise:Promise.resolve(result(payload.draft)));const transfer=h.api.addLibraryItem('one');await assert.rejects(h.api.addLibraryItem('one'),/already being added/);pending.resolve({definition:definition(),draft:definition().defaults,library_id:'FL-ID-1'});await transfer;
    h.audit.state.definition.capacity=1;await h.api.addLibraryItem('one');assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,2);h.audit.state.definition.capacity=1;h.audit.setRequest(async(path,payload)=>path.endsWith('/edit')?{definition:definition(),draft:{...definition().defaults,rows:[{id:'source',inputs:{T:'Other'}}]},library_id:'FL-ID-2'}:result(payload.draft));await assert.rejects(h.api.addLibraryItem('two'),/full/);assert.equal(h.api.projectSnapshot().draft.rows.length,1);
    h.audit.state.schedule.invalid.set('["line-1","O"]',{value:'bad',error:'bad'});await assert.rejects(h.api.addLibraryItem('one'),/marked invalid/);
  });
  await check('Add to Library captures composer only and preserves later edits while reusing its retry key',async h=>{
    let sequence=0;const confirmations=[];h.context.window.CeasefirePenetrationNavigation.confirm=async(...args)=>{confirmations.push(args);return true;};h.context.crypto={randomUUID:()=>`capture-${++sequence}`};h.control('T').value='Captured';await h.control('T').emit('input');await h.audit.addToSchedule();const pending=deferred(),calls=[];
    h.audit.setRequest(async(path,payload)=>{calls.push(copy(payload));return pending.promise;});const capture=h.audit.addToLibrary();assert.equal(h.byId('penetration-add-to-library').disabled,true);await h.audit.addToLibrary();assert.equal(calls.length,1);
    assert.deepEqual(confirmations[0],['Are you sure you want to add this item to the Firestopping Library?','The current item and its captured price will be saved in the Firestopping Library.','Yes','Cancel']);
    h.control('T').value='Later';await h.control('T').emit('input');pending.resolve({id:'new',library_id:'FL-ID-100001',draft:calls[0].draft,price:{amount:1}});await capture;assert.equal(calls[0].draft.rows.length,1);assert.equal(calls[0].draft.rows[0].inputs.T,'Captured');assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Captured');assert.equal(h.control('T').value,'Later');assert.match(h.byId('penetration-message').textContent,/later edits/);
    h.control('T').value='Captured';await h.control('T').emit('input');await h.audit.addToLibrary();assert.equal(calls[1].idempotency_key,calls[0].idempotency_key);
  });
  await check('Cancelling Add to Library makes no request and restores the action',async h=>{
    let confirmations=0;h.context.window.CeasefirePenetrationNavigation.confirm=async()=>{confirmations++;return false;};const before=h.calls.length;await h.audit.addToLibrary();
    assert.equal(confirmations,1);assert.equal(h.calls.length,before);assert.equal(h.byId('penetration-add-to-library').disabled,false);assert.equal(h.audit.state.creatingLibrary,false);
  });
  await check('Remove and Undo allow a truly empty schedule and retain precision without affecting composer',async h=>{
    h.audit.state.draft.rows[0].inputs={T:'Marker',AG:.123456789012345};await h.audit.addToSchedule();const composer=copy(h.api.projectSnapshot().composer),button=h.byId('penetration-estimator-schedule-body').querySelectorAll('[data-penetration-remove]')[0];assert.equal(button.title,'Delete item 1');assert.equal(button.getAttribute('aria-label'),'Delete firestopping item 1');
    h.audit.removeRow('line-1');await flush();assert.equal(h.api.projectSnapshot().draft.rows.length,0);h.audit.undoRemove();await flush();assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.AG,.123456789012345);assert.deepEqual(copy(h.api.projectSnapshot().composer),composer);
  });
  await check('The Calculator schedule exposes confirmed Delete and both projections retain the same action cells',async h=>{
    h.audit.state.draft.rows[0].inputs={T:'Linked source',O:2.34567890123456};await h.audit.addToSchedule();const before=copy(h.api.projectSnapshot()),calls=[];
    h.context.window.CeasefirePenetrationNavigation.confirmDelete=async(...args)=>{calls.push(args);return false;};
    for(const id of ['penetration-schedule-body','penetration-estimator-schedule-body']){const row=h.byId(id).children[0];assert.equal(row.children.length,13);assert.equal(row.children[11].children.length,1);assert.equal(row.children[11].children[0].textContent,'Edit');assert.equal(row.children[12].children[0].getAttribute('aria-label'),'Delete firestopping item 1');}
    for(let review=0;review<2;review++){await h.byId('penetration-estimator-schedule-body').children[0].children[12].children[0].emit('click');assert.deepEqual(copy(h.api.projectSnapshot()),before);}
    assert.equal(calls.length,2);h.context.window.CeasefirePenetrationNavigation.confirmDelete=async()=>true;await h.byId('penetration-estimator-schedule-body').children[0].children[12].children[0].emit('click');await flush();assert.equal(h.api.projectSnapshot().draft.rows.length,0);
    await h.byId('penetration-estimator-undo').emit('click');await flush();assert.deepEqual(copy(h.api.projectSnapshot()),before);
  });
  for(const conflict of ['row edit','remove and reuse','Undo epoch','project replacement','price change','invalid input','destination lease'])await check(`Pending Firestopping deletion rejects ${conflict} without deleting current content`,async h=>{
    await h.audit.addToSchedule();const state=h.audit.state,pending=deferred();h.context.window.CeasefirePenetrationNavigation.confirmDelete=()=>pending.promise;
    const deletion=h.byId('penetration-estimator-schedule-body').children[0].children[12].children[0].emit('click');await flush();assert.equal(h.byId('penetration-estimator-schedule-body').children[0].children[12].children[0].disabled,true);
    if(conflict==='row edit'){state.schedule.draft.rows[0].inputs.O=9.98765432109876;state.schedule.revision++;}
    else if(conflict==='remove and reuse'){h.audit.removeRow('line-1');state.schedule.draft.rows.push({id:'line-1',inputs:{T:'Replacement'}});state.rowEpochs.set('line-1',++state.nextEpoch);}
    else if(conflict==='Undo epoch'){h.audit.removeRow('line-1');h.audit.undoRemove();}
    else if(conflict==='project replacement')h.api.applyProject(await h.api.prepareProject({draft:{...definition().schedule_defaults,rows:[{id:'line-1',inputs:{T:'Other project'}}]}}));
    else if(conflict==='price change')h.pricing.rates.original.price=9.123456789;
    else if(conflict==='invalid input')state.schedule.invalid.set('["line-1","O"]',{value:'1e-',error:'bad'});
    else state.takeoffLease={};
    const before=copy(h.api.projectSnapshot());pending.resolve(true);await deletion;assert.deepEqual(copy(h.api.projectSnapshot()),before);assert.match(h.byId('penetration-schedule-message').textContent,/Nothing was deleted|still applying/);assert.equal(state.pendingDeletes.size,0);
  });
  await check('Repeated trash clicks share one pending review and an unavailable confirmation API fails closed',async h=>{
    await h.audit.addToSchedule();const pending=deferred();let count=0;h.context.window.CeasefirePenetrationNavigation.confirmDelete=()=>{count++;return pending.promise;};const button=h.byId('penetration-estimator-schedule-body').children[0].children[12].children[0],deletion=button.emit('click');await flush();await button.emit('click');assert.equal(count,1);pending.resolve(false);await deletion;assert.equal(h.api.projectSnapshot().draft.rows.length,1);
    delete h.context.window.CeasefirePenetrationNavigation.confirmDelete;await button.emit('click');assert.equal(h.api.projectSnapshot().draft.rows.length,1);assert.match(h.byId('penetration-schedule-message').textContent,/confirmation is unavailable/);
  });
  await check('Detached Delete buttons cannot review or delete a replaced row with a reused ID',async h=>{
    await h.audit.addToSchedule();const old=h.byId('penetration-estimator-schedule-body').children[0].children[12].children[0];let calls=0;h.context.window.CeasefirePenetrationNavigation.confirmDelete=async()=>{calls++;return true;};
    h.api.applyProject(await h.api.prepareProject({draft:{...definition().schedule_defaults,rows:[{id:'line-1',inputs:{T:'Other project'}}]}}));let blurs=0;h.context.document.activeElement={blur(){blurs++;h.audit.state.schedule.draft.rows[0].inputs.T='A replacement input was wrongly flushed';}};const before=copy(h.api.projectSnapshot());await old.emit('click');assert.deepEqual(copy(h.api.projectSnapshot()),before);assert.equal(calls,0);assert.equal(blurs,0,'A detached old Delete control must reject before touching the replacement editor');assert.match(h.byId('penetration-schedule-message').textContent,/replaced or edited/);
  });
  await check('Firestopping Delete rechecks the rendered row after a current input blur before opening review',async h=>{
    await h.audit.addToSchedule();const button=h.byId('penetration-estimator-schedule-body').children[0].children[12].children[0];let calls=0;h.context.window.CeasefirePenetrationNavigation.confirmDelete=async()=>{calls++;return true;};h.context.document.activeElement={blur(){h.audit.state.schedule.draft.rows[0].inputs.O=7.12345678901234;}};
    await button.emit('click');assert.equal(calls,0);assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,7.12345678901234);assert.match(h.byId('penetration-schedule-message').textContent,/replaced or edited/);
  });
  await check('A thousand scheduled rows render bounded pages and retain every precise row in calculations',async h=>{
    const draft=definition().schedule_defaults;draft.rows=Array.from({length:1000},(_,i)=>({id:`line-${i+1}`,inputs:i===999?{K:'Last service',L:'Core hole',M:'Floor',N:'120/120/120',O:9.123456789012345}:{}}));h.api.applyProject(await h.api.prepareProject({draft}));assert.equal(h.byId('penetration-schedule-body').children.length,50);assert.equal(h.byId('penetration-add-to-schedule').disabled,true);assert.equal(h.byId('penetration-add').disabled,false);
    h.audit.state.page=19;h.audit.renderSchedule();await h.audit.calculateSchedule();assert.equal(h.calls.at(-1).payload.draft.rows.length,1000);assert.equal(h.calls.at(-1).payload.draft.rows[999].inputs.O,9.123456789012345);assert.match(text(h.byId('penetration-row-count')),/951–1000/);const row=h.byId('penetration-schedule-body').children[49];assert.deepEqual(row.children.slice(1,6).map(el=>el.textContent),['Last service','—','Core hole','Floor','120/120/120']);
  });
  for(const transition of ['edit','new project','pricing'])await check(`Late schedule calculations cannot overwrite a later ${transition}`,async h=>{
    await h.audit.addToSchedule();const pending=deferred(),captured=copy(h.api.projectSnapshot().draft);h.audit.setRequest(()=>pending.promise);const calculating=h.audit.calculateSchedule();await flush();
    if(transition==='edit'){const qty=h.byId('penetration-estimator-schedule-body').children[0].children[6].querySelectorAll('[data-penetration-field]')[0];qty.value='7.123456789';await qty.emit('input');}if(transition==='new project')h.api.applyProject(await h.api.prepareDefaults());if(transition==='pricing')h.pricing.rates.original.price=2;
    const stale=result(captured);stale.draft.rows[0].inputs.O=999;pending.resolve(stale);await calculating;assert.notEqual(h.api.projectSnapshot().draft.rows[0]?.inputs.O,999);
  });
  await check('Detached composer and schedule controls cannot mutate replacements with reused row IDs',async h=>{
    await h.audit.addToSchedule();const oldComposer=h.control('T'),oldQty=h.byId('penetration-estimator-schedule-body').children[0].children[6].querySelectorAll('[data-penetration-field]')[0];await h.audit.addRow();oldComposer.value='stale';await oldComposer.emit('input');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.T,undefined);
    h.audit.removeRow('line-1');await flush();await h.audit.addToSchedule();oldQty.value='999';await oldQty.emit('input');assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,undefined);
  });
  await check('Save receipts preserve both scopes, later edits and invalid text; reopening clears edit mode only',async h=>{
    await h.audit.addToSchedule();await h.audit.selectRow('line-1');const captured=h.api.projectSnapshot(),receipt=copy(captured);receipt.composer.rows[0].inputs.T='Canonical';h.api.markProjectSaved(receipt,captured);assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.control('T').value,'Canonical');
    const next=h.api.projectSnapshot();h.control('T').value='Later';await h.control('T').emit('input');const qty=h.byId('penetration-estimator-schedule-body').children[0].children[6].querySelectorAll('[data-penetration-field]')[0];qty.value='8.123456789';await qty.emit('input');h.api.markProjectSaved(next,next);assert.equal(h.control('T').value,'Later');assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,8.123456789);assert.equal(h.api.hasUnsavedChanges(),true);
    h.control('O').value='bad';await h.control('O').emit('input');h.api.markProjectSaved(next,next);assert.equal(h.control('O').value,'bad');const prepared=await h.api.prepareProject(h.api.projectSnapshot());h.api.applyProject(prepared);assert.equal(h.audit.state.edit,null);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.T,'Later');
  });
  await check('Legacy schedules stay exact and get a separate fresh composer; wrong source hashes reject',async h=>{
    const draft={globals:{L:.12345},rows:[{id:'old',inputs:{T:'Historical',Q:null,R:null}}]},prepared=await h.api.prepareProject({draft});assert.deepEqual(copy(prepared.draft),draft);assert.deepEqual(copy(prepared.composer),definition().defaults);assert.equal(h.api.projectSnapshot().draft.rows.length,0);await assert.rejects(h.api.prepareProject({draft,source_sha256:'wrong'}),/different source workbook/);
  });
  await check('Historical dropdown values stay visible without custom input and percentage focus retains precision',async h=>{
    h.audit.state.draft.rows[0].inputs.J='Legacy';h.audit.renderFields();const input=h.control('J');assert.equal(input.children.at(-1).disabled,true);input.value='Invented';await input.emit('change');assert.equal(h.audit.state.draft.rows[0].inputs.J,'Legacy');input.value='HVAC';await input.emit('change');assert.equal(h.api.inputProblem(),'');
    h.audit.state.group='Additional Allowances';h.audit.renderFields();const allowance=h.control('AG');allowance.value='12.3456789012345';await allowance.emit('input');await allowance.blur();assert.equal(allowance.value,'12.35');await allowance.focus();assert.equal(allowance.value,'12.3456789012345');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.AG,.123456789012345);
  });
  await check('Every Firestopping document action supplies its actual clicked button for scoped progress without changing either draft',async h=>{
    await h.audit.addToSchedule();const before=copy(h.api.projectSnapshot()),calls=[],save=h.context.window.CeasefireDownloads.save;
    h.context.window.CeasefireDownloads.save=(path,payload,options)=>{calls.push({path,button:options.button});return save(path,payload,options);};
    h.context.fetch=async()=>({ok:true,headers:{get:()=> 'application/json'},json:async()=>({saved:true,path:'C:/Fixture/file',filename:'file',destination:'project'})});
    for(const[id,path]of[['penetration-pdf','/api/penetration/report.pdf'],['penetration-excel','/api/penetration/register.xlsx'],['penetration-item-pdf','/api/penetration/item.pdf'],['penetration-item-excel','/api/penetration/item.xlsx']]){await h.byId(id).emit('click');assert.deepEqual(calls.at(-1),{path,button:h.byId(id)});assert.deepEqual(copy(h.api.projectSnapshot()),before);}
  });
  for(const kind of ['pdf','xlsx'])await check(`${kind} exports schedule only and captures precision, prices, details and destination before later edits`,async h=>{
    h.control('O').value='123.456789012345';await h.control('O').emit('input');await h.audit.addToSchedule();h.control('O').value='99';await h.control('O').emit('input');const pending=deferred();let sent;h.context.fetch=(path,options)=>{sent={path,body:JSON.parse(options.body)};return pending.promise;};const saving=h.audit.download(kind);await flush();
    assert.equal(h.byId(`penetration-${kind==='pdf'?'pdf':'excel'}`).getAttribute('aria-busy'),'true');assert.equal(h.byId(`penetration-${kind==='pdf'?'excel':'pdf'}`).getAttribute('aria-busy'),'false');
    assert.equal(sent.body.draft.rows[0].inputs.O,123.456789012345);assert.equal(sent.body.composer,undefined);assert.equal(sent.body.download.project_token,'original-token');assert.equal(sent.body.project_details.client,'Original client');h.target.project_token='later';h.details.client='Later';h.pricing.rates.original.price=99;h.api.applyProject(await h.api.prepareDefaults());
    pending.resolve({ok:true,headers:{get:()=> 'application/json'},json:async()=>({saved:true,path:`C:/Original/report.${kind}`,filename:`report.${kind}`,destination:'project'})});await saving;assert.match(h.byId('penetration-schedule-message').textContent,/C:\/Original\/report/);assert.match(h.byId('penetration-schedule-message').textContent,/later changes are not included/);
  });
  await check('The composer Firestopping Schedule action exports the independent schedule even with invalid composer fields',async h=>{
    h.audit.state.draft.rows[0].inputs.T='SCHEDULE ONLY';h.audit.state.draft.rows[0].inputs.O=4.123456789012345;await h.audit.addToSchedule();
    h.audit.state.draft.rows[0].inputs.T='COMPOSER ONLY';h.control('O').value='1e-';await h.control('O').emit('input');h.audit.queueDiagram('composer.png','Y29tcG9zZXI=');h.audit.render();
    assert.equal(h.byId('penetration-item-pdf').disabled,true);assert.equal(h.byId('penetration-pdf').disabled,false);
    const before=copy(h.api.projectSnapshot());let sent;h.context.fetch=async(path,options)=>{sent={path,body:JSON.parse(options.body)};return{ok:true,headers:{get:()=> 'application/json'},json:async()=>({saved:true,path:'C:/Fixture/schedule.pdf',filename:'schedule.pdf',destination:'project'})};};
    await h.byId('penetration-pdf').emit('click');assert.equal(sent.path,'/api/penetration/report.pdf');
    assert.deepEqual(sent.body.draft,before.draft);assert.equal(sent.body.draft.rows[0].inputs.O,4.123456789012345);assert.equal(sent.body.item,undefined);assert.equal(sent.body.diagram,undefined);
    assert.deepEqual(sent.body.configuration,h.pricing);assert.deepEqual(copy(h.api.projectSnapshot()),before);assert.equal(h.audit.state.invalid.size,1);
    h.audit.state.schedule.invalid.set(JSON.stringify([h.audit.state.schedule.draft.rows[0].id,'O']),'invalid');h.audit.render();assert.equal(h.byId('penetration-pdf').disabled,true);
  });
  await check('Calculator Schedule and Breakdown tabs retain exact results, controls, drafts and prices without calculating',async h=>{
    const sounds=[];
    h.context.window.CeasefireButtonSounds={navigationOpened:kind=>sounds.push(kind)};
    h.control('O').value='4.123456789012345';await h.control('O').emit('input');await h.audit.addToSchedule();
    const before=copy(h.api.projectSnapshot()),fingerprint=h.api.projectFingerprint(),dirty=h.api.hasUnsavedChanges(),prices=copy(h.pricing),calls=h.calls.length;
    const resultBefore=copy(h.audit.state.schedule.result),breakdown=h.byId('penetration-schedule-breakdown'),original=[...breakdown.children];
    const schedule=h.byId('penetration-schedule-tab-schedule'),detail=h.byId('penetration-schedule-tab-breakdown');
    const assertView=view=>{for(const key of ['schedule','breakdown']){assert.equal(h.byId('penetration-schedule-panel-'+key).hidden,key!==view);assert.equal(h.byId('penetration-schedule-tab-'+key).getAttribute('aria-selected'),String(key===view));assert.equal(h.byId('penetration-schedule-tab-'+key).tabIndex,key===view?0:-1);}};
    assertView('schedule');await detail.emit('click');assertView('breakdown');
    await detail.emit('click');await detail.emit('keydown',{key:'End',preventDefault(){}});
    for(const [tab,key,view] of [[detail,'ArrowRight','schedule'],[schedule,'ArrowLeft','breakdown'],[detail,'Home','schedule'],[schedule,'End','breakdown']]){let prevented=false;await tab.emit('keydown',{key,preventDefault(){prevented=true;}});assert.equal(prevented,true);assertView(view);assert.equal(h.context.document.activeElement,h.byId('penetration-schedule-tab-'+view));}
    assert.deepEqual(breakdown.children,original,'Tabs preserve the rendered table nodes');assert.deepEqual(copy(h.audit.state.schedule.result),resultBefore);assert.deepEqual(copy(h.api.projectSnapshot()),before);assert.equal(h.api.projectFingerprint(),fingerprint);assert.equal(h.api.hasUnsavedChanges(),dirty);assert.deepEqual(h.pricing,prices);assert.equal(h.calls.length,calls);
    await h.audit.calculateSchedule();assertView('breakdown');assert.deepEqual(copy(h.api.projectSnapshot()),before);assert.deepEqual(copy(h.audit.state.schedule.result),resultBefore);
    h.api.applyProject(await h.api.prepareProject(before));assertView('schedule');assert.deepEqual(copy(h.api.projectSnapshot()),before);
    assert.deepEqual(sounds,Array(5).fill('cardTab'),'Only the click and four keyboard selections play, even after recalculation and project restore');
  });
  for(const kind of ['pdf','xlsx'])await check(`Current Item ${kind.toUpperCase()} captures only the unsaved composer and diagram, never Schedule rows`,async h=>{
    h.audit.state.draft.rows[0].inputs.T='SCHEDULE ONLY';await h.audit.addToSchedule();
    h.audit.state.draft.rows[0].inputs.T='CURRENT UNSAVED ONLY';h.audit.queueDiagram('current.png','aW1hZ2U=');
    const before=copy(h.api.projectSnapshot()),pending=deferred();let captured;
    h.context.fetch=async(path,options)=>{captured={path,body:JSON.parse(options.body)};return pending.promise;};
    const saving=h.audit.downloadItem(kind);await flush();
    assert.equal(captured.path,`/api/penetration/item.${kind}`);assert.equal(captured.body.item.inputs.T,'CURRENT UNSAVED ONLY');
    if(kind==='pdf')assert.equal(captured.body.download,undefined,'Viewing a current PDF item does not need a saved project destination');
    else assert.deepEqual(captured.body.download,{project_token:'original-token'},'Excel captures the native destination before later edits');
    assert.equal(captured.body.draft,undefined);assert.equal(captured.body.rows,undefined);assert.equal(captured.body.item.id,before.composer.rows[0].id);
    assert.deepEqual(captured.body.diagram,{filename:'current.png',content_base64:'aW1hZ2U='});
    assert.deepEqual(copy(h.api.projectSnapshot()),before,'Export launch does not alter composer/Schedule/project state');
    h.audit.state.draft.rows[0].inputs.T='LATER ITEM';h.pricing.rates.original.price=2;
    pending.resolve(referenceFileResponse(kind));
    const receipt=await saving;assert.equal(receipt.destination,kind==='pdf'?'temporary':'project');
    const notice=h.byId('penetration-message').textContent;assert.match(notice,/later changes are not included/);assert.doesNotMatch(notice,/undefined/);
    if(kind==='pdf'){assert.match(notice,/opened for viewing/);assert.equal(h.temporary.viewers[0].url,'blob:current-item');assert.equal(h.temporary.downloads.length,0);}
    else {assert.match(notice,/File saved to C:\/Fixture\/CLASSIFIRE-Firestopping-Item.xlsx/);assert.equal(h.temporary.viewers.length,0);assert.equal(h.temporary.downloads.length,0);}
    assert.equal(h.audit.state.schedule.draft.rows[0].inputs.T,'SCHEDULE ONLY');assert.equal(h.audit.state.diagramChange.filename,'current.png');
  });
  await check('Current-item export validity is independent of Schedule invalid fields',async h=>{
    h.audit.state.schedule.invalid.set('schedule-only','invalid');h.audit.render();
    assert.equal(h.byId('penetration-pdf').disabled,true);assert.equal(h.byId('penetration-item-pdf').disabled,false);
    h.control('O').value='1e-';await h.control('O').emit('input');h.audit.render();assert.equal(h.byId('penetration-item-pdf').disabled,true);
    let calls=0;h.context.fetch=async()=>{calls++;throw new Error('must not export');};await h.audit.downloadItem('pdf');
    assert.equal(calls,0);assert.match(h.byId('penetration-message').textContent,/Finish the current item input/);
  });
  await check('A newly chosen image blocks both item downloads until its actual FileReader completes',async h=>{
    let reader,captured;
    h.context.FileReader=class{constructor(){reader=this;}readAsDataURL(){}};
    h.audit.queueDiagram('previous.png','b2xk');
    const reading=h.audit.chooseDiagram({name:'new.png',size:3});await flush();
    assert.equal(h.byId('penetration-item-pdf').disabled,true);assert.equal(h.byId('penetration-item-excel').disabled,true);
    let calls=0;h.context.fetch=async(path,options)=>{calls++;captured=JSON.parse(options.body);return referenceFileResponse('pdf');};
    await h.audit.downloadItem('pdf');assert.equal(calls,0);assert.equal(h.audit.state.diagramChange.filename,'previous.png');
    reader.result='data:image/png;base64,bmV3';reader.onload();await reading;
    assert.equal(h.byId('penetration-item-pdf').disabled,false);assert.equal(h.byId('penetration-item-excel').disabled,false);
    await h.audit.downloadItem('pdf');assert.equal(calls,1);assert.deepEqual(captured.diagram,{filename:'new.png',content_base64:'bmV3'});
  });
  await check('An obsolete image reader cannot overwrite a replacement composer or keep downloads blocked',async h=>{
    let reader;h.context.FileReader=class{constructor(){reader=this;}readAsDataURL(){}};
    const reading=h.audit.chooseDiagram({name:'obsolete.png',size:3});await flush();
    h.api.applyProject(await h.api.prepareDefaults());
    assert.equal(h.audit.state.diagramReading,null);assert.equal(h.byId('penetration-item-pdf').disabled,false);
    reader.result='data:image/png;base64,b2xk';reader.onload();await reading;
    assert.equal(h.audit.state.diagramChange,undefined);assert.equal(h.audit.state.diagramReading,null);
  });
  await check('Unconfirmed downloads preserve drafts and disclose an actionable error',async h=>{
    const before=h.api.projectSnapshot();h.context.fetch=async()=>({ok:true,headers:{get:()=> 'application/json'},json:async()=>({saved:false})});await h.audit.download('pdf');assert.match(h.byId('penetration-schedule-message').textContent,/did not confirm/);assert.deepEqual(copy(h.api.projectSnapshot()),copy(before));
  });
  await check('Aggregate renderer retains server totals while omitting redundant Summary, allowance and Multiplier outputs',async h=>{
    const projection={rows:[{label:'<Wrap>',unit_prices:[{label:'Line 1 Product A',value:12.3,format:'currency'},{label:'Line 2 Product B',value:99,format:'currency'}],material_quantities:[{label:'Line 1 Pipes',value:0,units:'m²'}],material_costs:888.12,labour_costs:'#VALUE!',task_hours:0}],totals:{material_costs:777.65,labour_costs:'#VALUE!',task_hours:0},source_groups:[{label:'Summary',rows:[{row_id:'line-1',label:'Line 1',values:[{column:'B',label:'Substrate cost',value:41.23,format:'currency'},{column:'H',label:'Item total',value:123.456789,format:'currency'}]}]},{label:'Multipliers',rows:[{row_id:'line-2',label:'Line 2',values:[{column:'BJ',label:'Access',value:.125,format:'percent'}]}]}]};
    const output={schedule_breakdown:projection,errors:[]},original=copy(output);const rendered=h.context.window.CeasefirePenetrationBreakdown.renderSchedule(definition(),output),content=text(rendered);assert.match(content,/<Wrap>/);assert.match(content,/777\.65/);assert.doesNotMatch(content,/#VALUE!/);assert.match(content,/Check inputs/);assert.doesNotMatch(content,/Summary|Item total|123\.46|Multipliers|Access|12\.50%|Substrate cost|41\.23/);assert.deepEqual(copy(output),original);
  });
  await check('Item and schedule breakdowns hide blank or zero cost lines and retain their supplied totals',async h=>{
    const costRow=(label,material_costs,labour_costs)=>({label,material_costs,labour_costs,task_hours:2});
    const rows=[costRow('Zero costs',0,0),costRow('Below precision',-0.0049,0.0049),costRow('Blank material',null,0),costRow('Both blank',undefined,''),costRow('Material credit',-0.005,null),costRow('Labour only',null,0.005),costRow('Invalid labour',0,'#VALUE!')];
    const result={schedule_breakdown:{rows,totals:costRow('Total',0,0)},errors:[]};
    const render=(hideZeroSubtotal)=>h.context.window.CeasefirePenetrationBreakdown.renderSchedule(definition(),result,{hideZeroSubtotal}).children[0].children[0];
    const labels=table=>table.children[2].children.map(row=>row.children[0].textContent);
    const original=copy(result),estimate=render(true),specialist=render(false);
    const item=h.context.window.CeasefirePenetrationBreakdown.render(definition(),{breakdown:result.schedule_breakdown}).children[0].children[0];
    for(const table of [estimate,specialist,item])assert.deepEqual(labels(table),rows.slice(4).map(row=>row.label));
    assert.equal(estimate.children[3].children.length,0);assert.match(text(specialist.children[3]),/Subtotal/);assert.match(text(item.children[3]),/Subtotal/);
    assert.deepEqual(copy(result),original);
    result.schedule_breakdown.rows=rows.slice(0,2);assert.deepEqual(labels(render(true)),['No material or labour costs.']);
    result.schedule_breakdown.totals.material_costs=0.008;const accumulated=render(true);assert.deepEqual(labels(accumulated),[]);assert.match(text(accumulated.children[3]),/\$0\.01/);
  });
  await check('Pending composer Add appends once, disables its action, and shows recalculated feedback in the current item view',async h=>{
    const pending=deferred(),calls=[];h.audit.setRequest(async(path,payload)=>{calls.push(copy(payload));return pending.promise;});
    const adding=h.audit.addToSchedule();await flush();assert.equal(h.byId('penetration-add-to-schedule').disabled,true);assert.equal(h.byId('penetration-add-to-schedule').getAttribute('aria-busy'),'true');await h.audit.addToSchedule();assert.equal(h.api.projectSnapshot().draft.rows.length,1);assert.equal(calls.length,1);
    h.control('T').value='Later composer edit';await h.control('T').emit('input');pending.resolve(result(calls[0].draft));await adding;assert.equal(h.byId('penetration-add-to-schedule').disabled,false);assert.equal(h.byId('penetration-add-to-schedule').getAttribute('aria-busy'),'false');assert.match(h.byId('penetration-message').textContent,/Recalculated item price: \$123\.46/);assert.match(h.byId('penetration-message').textContent,/Later edits to the current item are not included/);assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,undefined);
    h.audit.setRequest(async(path,payload)=>result(payload.draft));await h.audit.addToSchedule();assert.equal(h.api.projectSnapshot().draft.rows.length,2);
  });
  await check('A pending receipt cannot report a replacement row as the original item or overwrite a new composer message',async h=>{
    const pending=deferred();let captured;h.audit.setRequest(async(path,payload)=>{captured=copy(payload.draft);return pending.promise;});const adding=h.audit.addToSchedule();await flush();
    h.audit.removeRow('line-1');h.audit.state.schedule.draft.rows.push({id:'line-1',inputs:{T:'Replacement'}});h.audit.state.rowEpochs.set('line-1',++h.audit.state.nextEpoch);h.audit.state.composerEpoch++;h.byId('penetration-message').textContent='New item feedback';
    pending.resolve(result(captured));const receipt=await adding;assert.equal(receipt.total,null);assert.match(receipt.message,/row has since changed/);assert.equal(h.byId('penetration-message').textContent,'New item feedback');
  });
  await check('Pending Update writes once, keeps later composer edits, and does not announce success on a replacement project',async h=>{
    await h.audit.addToSchedule();await h.audit.selectRow('line-1');h.control('T').value='Updated';await h.control('T').emit('input');const pending=deferred();let calls=0,captured;h.audit.setRequest(async(path,payload)=>{calls++;captured=copy(payload.draft);return pending.promise;});const updating=h.audit.updateSchedule();await flush();await h.audit.updateSchedule();assert.equal(calls,1);assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Updated');
    h.api.applyProject(await h.api.prepareDefaults());pending.resolve(result(captured));await updating;assert.equal(h.api.projectSnapshot().draft.rows.length,0);assert.doesNotMatch(h.byId('penetration-message').textContent,/updated/);
  });
  await check('The compatibility schedule API retains its initialization failure diagnostic',async h=>{
    h.audit.state.draft=null;h.audit.state.schedule.draft=null;h.pricing.rates.original.price=99;h.audit.setRequest(async()=>{throw new Error('Definition unavailable');});h.byId('penetration-schedule-workspace').hidden=true;await h.api.openSchedule();assert.equal(h.byId('penetration-schedule-workspace').hidden,false);assert.match(h.byId('penetration-schedule-message').textContent,/Definition unavailable/);
  });
  for(const route of ['save','calculate'])await check(`Accepted ${route} normalization keeps a matching schedule Edit target usable`,async h=>{
    h.audit.state.draft.rows[0].inputs.T='';await h.audit.addToSchedule();await h.audit.selectRow('line-1');const captured=h.api.projectSnapshot(),canonical=copy(captured);canonical.draft.rows[0].inputs.T=null;canonical.composer.rows[0].inputs.T=null;
    if(route==='save')h.api.markProjectSaved(canonical,captured);
    else{h.audit.setRequest(async()=>result(canonical.draft));await h.audit.calculateSchedule();}
    assert.equal(h.audit.state.schedule.draft.rows[0].inputs.T,null);assert.equal(h.byId('penetration-update-schedule').disabled,false);
    h.control('T').value='Updated after normalization';await h.control('T').emit('input');h.audit.setRequest(async(path,payload)=>result(payload.draft));await h.audit.updateSchedule();assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Updated after normalization');
  });
  for(const route of ['save','calculate'])for(const conflict of ['later edit','removed and restored'])await check(`${route} normalization cannot unlock an Edit target after a ${conflict}`,async h=>{
    h.audit.state.draft.rows[0].inputs.T='';await h.audit.addToSchedule();await h.audit.selectRow('line-1');
    if(conflict==='later edit'){const qty=h.byId('penetration-estimator-schedule-body').children[0].children[6].querySelectorAll('[data-penetration-field]')[0];qty.value='3.123456789';await qty.emit('input');}
    else{h.audit.removeRow('line-1');await flush();h.audit.undoRemove();await flush();}
    const captured=h.api.projectSnapshot(),canonical=copy(captured);canonical.draft.rows[0].inputs.T=null;
    if(route==='save')h.api.markProjectSaved(canonical,captured);
    else{h.audit.setRequest(async()=>result(canonical.draft));await h.audit.calculateSchedule();}
    assert.equal(h.byId('penetration-update-schedule').disabled,true);h.control('T').value='Obsolete edited copy';await h.control('T').emit('input');await h.audit.updateSchedule();assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,null);if(conflict==='later edit')assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O,3.123456789);
  });
  for(const scopeName of ['composer','schedule'])await check(`${scopeName} normalization during Save preserves the snapshot, fingerprint and clean saved state`,async h=>{
    h.audit.state.draft.rows[0].inputs={T:'Item',U:'',O:1.23456789012345};await h.audit.addToSchedule();await h.audit.selectRow('line-1');
    const scope=scopeName==='composer'?h.audit.state:h.audit.state.schedule;scope.draft.globals={L:0,J:'No'};scope.draft.rows[0].inputs={U:'',T:'Item',O:1.23456789012345};
    const captured=h.api.projectSnapshot(),stamp=h.api.projectFingerprint(),pending=deferred();h.audit.setRequest(()=>pending.promise);const calculating=scopeName==='composer'?h.audit.calculate():h.audit.calculateSchedule();await flush();
    const normalized=copy(scope.draft);normalized.globals={M:0,K:null,J:'No',L:0};normalized.rows[0].inputs={O:1.23456789012345,T:'Item',U:null};pending.resolve(result(normalized));await calculating;
    assert.equal(JSON.stringify(h.api.projectSnapshot()),JSON.stringify(captured));assert.equal(h.api.projectFingerprint(),stamp);h.api.markProjectSaved(copy(captured),captured);assert.equal(h.api.hasUnsavedChanges(),false);assert.equal(h.byId('penetration-update-schedule').disabled,false);assert.equal(h.api.projectSnapshot()[scopeName==='composer'?'composer':'draft'].rows[0].inputs.O,1.23456789012345);
  });
  for(const scopeName of ['composer','schedule'])await check(`${scopeName} genuine later changes remain dirty despite an earlier canonical save receipt`,async h=>{
    h.audit.state.draft.rows[0].inputs={U:'',O:0};await h.audit.addToSchedule();const captured=h.api.projectSnapshot(),stamp=h.api.projectFingerprint();
    const scope=scopeName==='composer'?h.audit.state:h.audit.state.schedule;scope.draft.rows[0].inputs.U=' ';scope.draft.rows[0].inputs.O=.00000000000001;h.audit.changed('line-1',scope);assert.notEqual(h.api.projectFingerprint(),stamp);h.api.markProjectSaved(copy(captured),captured);
    assert.equal(h.api.hasUnsavedChanges(),true);assert.equal(scope.draft.rows[0].inputs.U,' ');assert.equal(scope.draft.rows[0].inputs.O,.00000000000001);assert.equal(captured[scopeName==='composer'?'composer':'draft'].rows[0].inputs.O,0);
  });
  await check('Canonical fingerprints retain invalid raw text and transient project/composer/edit identities',async h=>{
    await h.audit.addToSchedule();const original=h.api.projectFingerprint();h.audit.state.invalid.set('["line-1","O"]',{value:'1e-',error:'Invalid'});const invalid=h.api.projectFingerprint();assert.notEqual(invalid,original);h.audit.state.invalid.get('["line-1","O"]').value='1e+';assert.notEqual(h.api.projectFingerprint(),invalid);h.audit.state.invalid.clear();
    assert.equal(h.api.projectFingerprint(),original);await h.audit.selectRow('line-1');const edited=h.api.projectFingerprint();assert.notEqual(edited,original);h.audit.state.composerEpoch++;assert.notEqual(h.api.projectFingerprint(),edited);const beforeContext=h.api.projectFingerprint();h.audit.state.context++;assert.notEqual(h.api.projectFingerprint(),beforeContext);
  });
  await check('Canonical snapshots preserve row order, literal whitespace, nulls and zero independently',async h=>{
    h.audit.state.draft.rows[0].inputs={U:' ',O:0,T:''};await h.audit.addToSchedule();await h.audit.addToSchedule();const captured=h.api.projectSnapshot(),stamp=h.api.projectFingerprint();assert.equal(captured.composer.rows[0].inputs.U,' ');assert.equal(captured.composer.rows[0].inputs.O,0);assert.equal(captured.composer.rows[0].inputs.T,null);
    h.audit.state.schedule.draft.rows.reverse();assert.notEqual(h.api.projectFingerprint(),stamp);assert.notEqual(h.api.projectSnapshot().draft.rows[0].id,captured.draft.rows[0].id);
  });
  await check('Repeated library Add retains one row and increments quantity using current schedule prices',async h=>{
    let reads=0;const item={library_id:'FL-ID-002',definition:definition(),draft:{globals:{L:.9},rows:[{id:'source',inputs:{T:'Library pipe',O:8,AB:'Fixture Mastic',AC:.5}}]}};
    h.audit.state.schedule.draft.globals.L=.17;
    h.audit.setRequest(async(path,payload)=>{if(path.endsWith('/edit')){reads++;return copy(item);}const response=result(payload.draft);response.rows[0].outputs.H=payload.draft.rows[0].inputs.O*10;return response;});
    assert.equal(h.api.libraryQuantity('pkb-002'),undefined);
    for(let qty=1;qty<=4;qty++){const receipt=await h.api.addLibraryItem('pkb-002');assert.equal(receipt.quantity,qty);assert.equal(receipt.total,qty*10);assert.equal(h.api.libraryQuantity('pkb-002'),qty);assert.equal(h.api.projectSnapshot().draft.rows.length,1);}
    const diagram=h.byId('penetration-schedule-body').children[0].children[8],thumbnail=diagram.children[0];assert.equal(diagram.children.length,1);assert.equal(thumbnail.tagName,'img');assert.equal(thumbnail.src,'/api/libraries/penetration/pkb-002/thumbnail');assert.match(thumbnail.alt,/Library pipe image\/diagram/);
    h.api.libraryDiagramChanged('pkb-002');const refreshed=diagram.children[0];assert.notEqual(refreshed,thumbnail);assert.equal(refreshed.src,'/api/libraries/penetration/pkb-002/thumbnail?v=1');
    await thumbnail.emit('error');assert.equal(diagram.children[0],refreshed);
    await refreshed.emit('error');assert.equal(diagram.children.length,0);
    assert.equal(reads,1);assert.equal(item.draft.rows[0].inputs.O,8);assert.equal(h.api.projectSnapshot().draft.globals.L,.17);assert.equal(h.api.projectSnapshot().draft.rows[0].library_item_id,'pkb-002');
  });
  await check('Library identity survives calculate, Save and Open; Add preserves edited row inputs and the composer',async h=>{
    h.audit.setRequest(async(path,payload)=>path.endsWith('/edit')?{library_id:'FL-ID-002',definition:definition(),draft:{...definition().defaults,rows:[{id:'source',inputs:{T:'Original',O:1}}]}}:result(payload.draft));
    await h.api.addLibraryItem('pkb-002');await h.audit.selectRow('line-1');h.control('T').value='Edited schedule item';await h.control('T').emit('input');await h.audit.updateSchedule();
    const snapshot=h.api.projectSnapshot();h.api.markProjectSaved(copy(snapshot),snapshot);assert.equal(h.api.hasUnsavedChanges(),false);h.api.applyProject(await h.api.prepareProject(copy(snapshot)));assert.equal(h.api.libraryQuantity('pkb-002'),1);
    const composer=copy(h.api.projectSnapshot().composer);await h.api.addLibraryItem('pkb-002');const row=h.api.projectSnapshot().draft.rows[0];assert.equal(row.inputs.T,'Edited schedule item');assert.equal(row.inputs.O,2);assert.equal(row.library_item_id,'pkb-002');assert.deepEqual(copy(h.api.projectSnapshot().composer),composer);
  });
  await check('Quantity notifications follow precise manual edits, invalid text, zero, remove, Undo and project replacement',async h=>{
    let notifications=0;h.context.window.CeasefireLibraries={scheduleChanged(){notifications++;}};
    h.audit.setRequest(async(path,payload)=>path.endsWith('/edit')?{library_id:'FL-ID-002',definition:definition(),draft:definition().defaults}:result(payload.draft));await h.api.addLibraryItem('pkb-002');
    const quantity=h.byId('penetration-estimator-schedule-body').children[0].children[6].querySelectorAll('[data-penetration-field]')[0];quantity.value='2.1234567890123';await quantity.emit('input');assert.equal(h.api.libraryQuantity('pkb-002'),2.1234567890123);await h.api.addLibraryItem('pkb-002');assert.equal(h.api.libraryQuantity('pkb-002'),3.1234567890123);
    quantity.value='1e-';await quantity.emit('input');assert.equal(h.api.libraryQuantity('pkb-002'),null);await assert.rejects(h.api.addLibraryItem('pkb-002'),/marked invalid/);
    quantity.value='0';await quantity.emit('input');assert.equal(h.api.libraryQuantity('pkb-002'),0);h.audit.removeRow('line-1');assert.equal(h.api.libraryQuantity('pkb-002'),undefined);h.audit.undoRemove();assert.equal(h.api.libraryQuantity('pkb-002'),0);
    h.api.applyProject(await h.api.prepareDefaults());assert.equal(h.api.libraryQuantity('pkb-002'),undefined);assert.ok(notifications>=7);
  });
  await check('Legacy Add adopts one exact row and preserves all other rows and fixed per-row charges',async h=>{
    const snapshot={draft:{...definition().schedule_defaults,rows:[{id:'a',inputs:{T:'Pipe',U:'',O:1.5}},{id:'b',inputs:{T:'Pipe',U:null,O:2.25}},{id:'c',inputs:{T:'Different',O:5}},{id:'d',inputs:{T:'Pipe',O:4},library_item_id:'other-id'}]}};
    h.api.applyProject(await h.api.prepareProject(snapshot));h.audit.setRequest(async(path,payload)=>path.endsWith('/edit')?{library_id:'FL-ID-002',definition:definition(),draft:{...definition().defaults,rows:[{id:'source',inputs:{T:'Pipe',O:9}}]}}:result(payload.draft));
    assert.equal(h.api.projectSnapshot().draft.rows.length,4);await h.api.addLibraryItem('pkb-002');const rows=h.api.projectSnapshot().draft.rows;assert.equal(rows.length,4);assert.equal(rows[0].id,'a');assert.equal(rows[0].inputs.O,2.5);assert.equal(rows[0].library_item_id,'pkb-002');assert.deepEqual(copy(rows.slice(1)),snapshot.draft.rows.slice(1));
    const fixed={draft:{...definition().schedule_defaults,rows:[{id:'a',inputs:{T:'Fixed',O:1,AJ:25}},{id:'b',inputs:{T:'Fixed',O:1,AJ:25}}]}};h.api.applyProject(await h.api.prepareProject(fixed));h.audit.setRequest(async(path,payload)=>path.endsWith('/edit')?{library_id:'FL-ID-002',definition:definition(),draft:{...definition().defaults,rows:[{id:'source',inputs:{T:'Fixed',O:1,AJ:25}}]}}:result(payload.draft));await h.api.addLibraryItem('pkb-002');assert.equal(h.api.projectSnapshot().draft.rows.length,2);assert.equal(h.api.projectSnapshot().draft.rows.reduce((sum,row)=>sum+row.inputs.AJ,0),50);assert.equal(h.api.libraryQuantity('pkb-002'),2);
  });
  await check('Removed library items cannot be restored by a late receipt or mistaken for a reused row ID',async h=>{
    const pending=deferred();h.audit.setRequest(async(path,payload)=>path.endsWith('/edit')?{library_id:'FL-ID-002',definition:definition(),draft:definition().defaults}:result(payload.draft));await h.api.addLibraryItem('pkb-002');
    h.audit.setRequest(()=>pending.promise);const adding=h.api.addLibraryItem('pkb-002');await flush();h.audit.removeRow('line-1');const replacement=h.audit.addToSchedule();assert.equal(h.api.libraryQuantity('pkb-002'),undefined);pending.resolve(result(h.api.projectSnapshot().draft));await Promise.all([adding,replacement]);assert.equal(h.api.libraryQuantity('pkb-002'),undefined);
  });
  await check('Library quantity bounds and metadata validation reject changes without losing current rows',async h=>{
    const draft={...definition().schedule_defaults,rows:[{id:'line-1',inputs:{O:1e12},library_item_id:'pkb-002'}]};h.api.applyProject(await h.api.prepareProject({draft}));await assert.rejects(h.api.addLibraryItem('pkb-002'),/supported range/);assert.equal(h.api.libraryQuantity('pkb-002'),1e12);
    await assert.rejects(h.api.prepareProject({draft:{...draft,rows:[...draft.rows,{...draft.rows[0],id:'other'}]}}),/repeated library/);await assert.rejects(h.api.addLibraryItem('../invalid'),/invalid/);
  });
  await check('Manufacturer filters the five material groups, including saved and custom manufacturers',async h=>{
    const metadata=definition(), state=h.audit.state;
    const products=['first','second','custom','unassigned'];
    const brands={first:'TBA Firefly',second:'Promat',custom:'Fixture brand',unassigned:''};
    metadata.manufacturer_aliases={'tba firefly':'firefly'};
    const field=(column,options,extra={})=>({column,label:column,type:'select',group:'Products and labour',options,...extra});
    metadata.row_fields.push({...field('V',['Firefly','Promat']),group:'Penetration'});
    const columns=['X','AA','AB','Y','AE'];
    for(const column of columns)metadata.row_fields.push(field(column,products,{option_manufacturers:brands}));
    metadata.row_fields.push(field('Z',products));
    state.definition=metadata;
    const inputs=state.draft.rows[0].inputs;
    Object.assign(inputs,{V:'FIREFLY',X:'second',AA:'first',AB:'first',AC:2,AE:'CUSTOM',AF:4,W:'Installer',Z:'custom'});
    const choices=column=>h.audit.makeControl(metadata.row_fields.find(item=>item.column===column),state.selected).children[1].children;
    const enabled=column=>choices(column).filter(option=>option.value && !option.disabled).map(option=>option.value);
    const before=copy(h.api.projectSnapshot()); h.audit.renderFields();
    for(const column of columns)assert.deepEqual(enabled(column),['first']);
    assert.deepEqual(enabled('Z'),products);assert.deepEqual(enabled('W'),['Installer']);
    assert.ok(choices('X').find(option=>option.value==='second').hidden);
    assert.deepEqual(copy(h.api.projectSnapshot()),before);
    const manufacturer=h.control('V');
    assert.ok(manufacturer.children.some(option=>option.value==='Fixture brand'));
    manufacturer.value='Fixture brand';await manufacturer.emit('change');
    for(const column of columns)assert.deepEqual(enabled(column),['custom']);
    assert.equal(inputs.AE,'CUSTOM');assert.equal(inputs.AF,4);
    for(const column of ['X','AA','AB','AC'])assert.equal(inputs[column],undefined);
    assert.equal(inputs.W,'Installer');assert.equal(inputs.Z,'custom');
    manufacturer.value='';await manufacturer.emit('change');
    for(const column of columns)assert.deepEqual(enabled(column),products);
  });
  for(const [raw,label] of [['FIREFLY','Firefly'],['TRAFALGAR','Trafalgar']])await check(`Known manufacturer ${raw} has one clean label and preserves its stored value`,async h=>{
    h.audit.state.definition.row_fields.push({column:'V',label:'Manufacturer',type:'select',group:'Penetration',format:'text',options:['Firefly','Trafalgar','Promat']});h.audit.state.draft.rows[0].inputs.V=raw;h.audit.renderFields();const control=h.control('V');assert.equal(control.value,raw);assert.equal(control.children.filter(option=>option.textContent===label).length,1);assert.equal(control.children.find(option=>option.value===raw).textContent,label);await control.emit('change');assert.equal(h.audit.state.draft.rows[0].inputs.V,raw);assert.equal(h.api.inputProblem(),'');
  });
  await check('Adding an open library edit preserves its copy and prevents Update from overwriting the new quantity',async h=>{
    h.audit.setRequest(async(path,payload)=>path.endsWith('/edit')?{library_id:'FL-ID-002',definition:definition(),draft:{...definition().defaults,rows:[{id:'source',inputs:{T:'Original',O:1}}]}}:result(payload.draft));await h.api.addLibraryItem('pkb-002');await h.audit.selectRow('line-1');h.control('T').value='Unsaved edit';await h.control('T').emit('input');await h.api.addLibraryItem('pkb-002');assert.equal(h.control('T').value,'Unsaved edit');assert.equal(h.api.libraryQuantity('pkb-002'),2);assert.equal(h.byId('penetration-update-schedule').disabled,true);await h.audit.updateSchedule();assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.T,'Original');assert.equal(h.api.libraryQuantity('pkb-002'),2);await h.audit.cancelEdit();await h.audit.selectRow('line-1');assert.equal(h.control('O').value,'2.00');
  });
  await check('Custom manufacturer names survive editing, calculation and reopening without changing library options',async h=>{
    const metadata=definition();metadata.row_fields.push({column:'V',label:'Manufacturer',type:'select',group:'Penetration',format:'text',options:['Firefly','Trafalgar'],default:null});
    for(const raw of ['constructor','toString','__proto__','Unlisted supplier']){
      h.audit.state.definition=copy(metadata);h.audit.state.draft.rows[0].inputs.V=raw;const before=h.api.projectFingerprint();h.audit.renderFields();
      const control=h.control('V'),other=control.children.find(option=>option.textContent==='Other'),custom=control.parentNode.parentNode.children[1].children[1];
      assert.equal(control.value,other.value);assert.equal(custom.value,raw);assert.equal(h.api.projectFingerprint(),before);assert.deepEqual(copy(h.audit.state.definition.row_fields.at(-1).options),['Firefly','Trafalgar']);
      h.control('T').value='Unrelated edit';await h.control('T').emit('input');let captured;h.audit.setRequest(async(path,payload)=>{captured=copy(payload.draft);return result(payload.draft,metadata);});await h.audit.calculate();assert.equal(captured.rows[0].inputs.V,raw);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.V,raw);
      control.value='Firefly';await control.emit('change');assert.equal(custom.parentNode.hidden,true);assert.equal(h.audit.state.draft.rows[0].inputs.V,'Firefly');
      control.value=other.value;await control.emit('change');assert.equal(custom.parentNode.hidden,false);custom.value='Custom Co';await custom.emit('input');
      assert.equal(h.api.inputProblem(),'');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.V,'Custom Co');
      h.audit.renderFields();assert.equal(h.control('V').parentNode.parentNode.children[1].children[1].value,'Custom Co');
    }
  });
  await check('Retired service labels remain literal saved selections through unrelated edits and calculation',async h=>{
    const options=['uPVC pipe','uPVC floorwaste','PEX pipe','HDPE pipe','Copper Pipes','Steel Pipes','Data Cables','TPS & Fire Alarm Cables'];
    const metadata=definition();metadata.row_fields.push({column:'K',label:'Service Type',type:'select',group:'Penetration',format:'text',options,default:null});
    for(const raw of ['Plastic Pipes','Lagged Pipes','Unlagged Pipes','Data Cable Bundles','TPS & Fire Alarm Cable Bundles','Saved custom service']){
      h.audit.state.definition=copy(metadata);h.audit.state.draft.rows[0].inputs.K=raw;const stamp=h.api.projectFingerprint();h.audit.renderFields();
      const control=h.control('K'),saved=control.children.find(option=>option.value===raw);assert.equal(control.value,raw);assert.equal(saved.disabled,true);assert.match(saved.textContent,/Saved value:/);assert.equal(h.api.projectFingerprint(),stamp);assert.deepEqual(copy(metadata.row_fields.at(-1).options),options);
      h.control('T').value='Independent description';await h.control('T').emit('input');let captured;h.audit.setRequest(async(path,payload)=>{captured=copy(payload.draft);return result(payload.draft,metadata);});await h.audit.calculate();assert.equal(captured.rows[0].inputs.K,raw);assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.K,raw);
      const current=h.control('K');current.value='HDPE pipe';await current.emit('change');assert.equal(h.api.inputProblem(),'');assert.equal(h.api.projectSnapshot().composer.rows[0].inputs.K,'HDPE pipe');
    }
  });
  await check('Technical Library assignment explicitly selects multiple rows and preserves all pricing inputs',async h=>{
    const state=h.audit.state;state.schedule.draft.rows=[
      {id:'row-one',inputs:{T:'First item',O:1.123456789},technical_reference_ids:['existing-system']},
      {id:'row-two',inputs:{T:'Unselected item',O:2.234567891}},
      {id:'row-three',inputs:{T:'Third item',O:3.345678912}}];
    const before=copy(state.schedule.draft),pricing=copy(h.pricing),calls=[];
    h.audit.renderSchedule();
    h.audit.setRequest(async(path,payload)=>{calls.push({path,payload:copy(payload)});return{row_references:Object.fromEntries(payload.draft.rows.map(row=>[row.id,{systems:(row.technical_reference_ids??['automatic-system']).map(id=>({id})),missing_ids:[]}]))};});
    const pending=h.api.applyTechnicalReference('chosen-system');await flush();
    const dialog=h.context.document.body.children.at(-1),choices=dialog.children[2],actions=dialog.children[4];
    const [apply,cancel]=actions.children;
    assert.equal(dialog.open,true);assert.equal(apply.className,'button primary');assert.equal(cancel.className,'button secondary');
    assert.equal(apply.disabled,true);assert.equal(choices.children.length,3);
    for(const index of [0,2]){choices.children[index].children[0].checked=true;await choices.children[index].children[0].emit('change');}
    assert.equal(apply.disabled,false);
    await apply.emit('click');const receipt=await pending;
    assert.deepEqual(copy(receipt.row_ids),['row-one','row-three']);assert.equal(receipt.applied,true);
    assert.deepEqual(copy(state.schedule.draft.rows.map(row=>row.inputs)),before.rows.map(row=>row.inputs));assert.deepEqual(copy(state.schedule.draft.globals),before.globals);assert.deepEqual(h.pricing,pricing);
    assert.deepEqual(copy(state.schedule.draft.rows[0].technical_reference_ids),['existing-system','chosen-system']);
    assert.equal(Object.hasOwn(state.schedule.draft.rows[1],'technical_reference_ids'),false);
    assert.deepEqual(copy(state.schedule.draft.rows[2].technical_reference_ids),['automatic-system','chosen-system']);
    assert.equal(calls.length,2);assert.ok(calls.every(call=>call.path==='/api/penetration/references'));assert.equal(dialog.open,false);
    const quantity = h.byId('penetration-estimator-schedule-body').children[0].children[6].querySelectorAll('[data-penetration-field]')[0];
    quantity.value = '9';
    await quantity.emit('input');
    assert.equal(h.api.projectSnapshot().draft.rows[0].inputs.O, 9, 'The visible quantity remains editable after reports are assigned');
  });
  await check('Technical assignment rejects a replaced schedule before any reference mutation',async h=>{
    h.audit.state.schedule.draft.rows=[{id:'one',inputs:{T:'Original',O:1}}];let calls=0;h.audit.setRequest(async()=>{calls++;throw new Error('Unexpected request');});
    const pending=h.api.applyTechnicalReference('chosen-system');await flush();const dialog=h.context.document.body.children.at(-1),choice=dialog.children[2].children[0].children[0],actions=dialog.children[4];
    choice.checked=true;await choice.emit('change');h.audit.state.schedule.draft.rows[0].inputs.O=2;
    await actions.children[0].emit('click');assert.equal(calls,0);assert.equal(Object.hasOwn(h.audit.state.schedule.draft.rows[0],'technical_reference_ids'),false);assert.match(dialog.children[3].textContent,/schedule changed/);
    await actions.children[1].emit('click');assert.equal((await pending).applied,false);
  });
  await check('Documentation Schedule returns the real receipt and preserves an independently invalid composer',async h=>{
    h.control('O').value='4.123456789012345';await h.control('O').emit('input');await h.audit.addToSchedule();h.control('O').value='1e-';await h.control('O').emit('input');h.audit.render();
    const before=copy(h.api.projectSnapshot()),receipt={saved:true,path:'C:/Fixture/schedule.xlsx',filename:'schedule.xlsx',destination:'project'},button=h.element('button');let captured;
    h.context.window.CeasefireDownloads.save=async(path,payload,options)=>{captured={path,payload:copy(payload),button:options.button};return receipt;};
    assert.equal(await h.api.documentationExport({scope:'schedule',format:'xlsx'},button),receipt);assert.equal(captured.path,'/api/penetration/register.xlsx');assert.equal(captured.button,button);assert.deepEqual(captured.payload.draft,before.draft);assert.deepEqual(copy(h.api.projectSnapshot()),before);
    await assert.rejects(h.api.documentationExport({scope:'current_item',format:'pdf'},button),/Correct the Firestopping/);
    h.context.window.CeasefireDownloads.save=async()=>{throw Error('Actual export failure');};await assert.rejects(h.api.documentationExport({scope:'schedule',format:'pdf'},button),/Actual export failure/);assert.equal(h.audit.state.downloading,false);
  });
  console.log(`${passed} penetration UI regression checks passed.`);
})().catch(error=>{console.error(error);process.exitCode=1;});
