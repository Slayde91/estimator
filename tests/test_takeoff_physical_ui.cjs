global.CeasefireI18n = require("./english_i18n_fixture.cjs")();
// Physical hierarchy and real component event tests. A separate browser journey
// proves rendered PDF/image interaction; these checks do not claim visual QA.
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const geometry = require('../static/takeoff-geometry.js');
const physical = require('../static/takeoff-physical.js');
const uuid = n => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const copy = value => JSON.parse(JSON.stringify(value));
const defer = () => { let resolve; const promise=new Promise(done=>resolve=done); return {promise,resolve}; };
const flush = async () => { for(let i=0;i<80;i++)await Promise.resolve();await new Promise(resolve=>setTimeout(resolve,0));for(let i=0;i<80;i++)await Promise.resolve(); };
const make = (id,fields={},more={}) => ({id:uuid(id),revision:1,deleted:false,deleted_at_revision:null,fields,evidence:[],uncertainty:{state:'not_assessed',note:''},...more});
const legacyGraph = () => ({version:1,id:uuid(99),project_id:uuid(98),revision:1,state:'draft',barriers:[make(1,{label:'Wall A',substrate:'Concrete'})],defects:[make(2,{label:'Defect 01',frl:'-/120/120'},{barrier_id:uuid(1)})],openings:[make(3,{label:'Core A',opening_type:'Corehole'},{defect_id:uuid(2)}),make(4,{label:'Empty core'},{defect_id:uuid(2)})],services:[make(5,{label:'Pipe',service:'Copper pipe',size:'25 mm'},{opening_id:uuid(3),quantity:1}),make(6,{label:'Cable',service:'Cable bundle'},{opening_id:uuid(3),quantity:3})]});
const graph = () => ({version:2,id:uuid(99),project_id:uuid(98),revision:1,state:'draft',defects:[make(2,{label:'Defect 01',frl:'-/120/120'},{display_id:'D-0001'})],barriers:[make(1,{label:'Wall A',substrate:'Concrete'},{display_id:'B-0001',defect_id:uuid(2)}),make(4,{label:'Empty barrier'},{display_id:'B-0002',defect_id:uuid(2)})],services:[make(5,{label:'Pipe',service:'Copper pipe',size:'25 mm'},{display_id:'S-0001',barrier_id:uuid(1),quantity:1}),make(6,{label:'Cable',service:'Cable bundle'},{display_id:'S-0002',barrier_id:uuid(1),quantity:3})]});
const servicePlanGraph = () => { const value=graph();value.version=3;value.id=uuid(97);delete value.defects;for(const barrier of value.barriers){delete barrier.defect_id;barrier.fields.frl='-/90/90';}return value; };
const snapshot = value => ({version:1,project_id:uuid(98),revision:1,documents:[{id:uuid(80),sha256:'d'.repeat(64),name:'Inspection.pdf',pages:[{page:1},{page:2}]}],physical:value,image_extractions:[{id:uuid(90),document_id:uuid(80),pages:[1]}]});
const fieldChoices = {substrate:['Concrete','Masonry','Custom library substrate'],orientation:['Horizontal','Vertical'],service:['HVAC & Mechanical','Electrical & Communications'],service_type:['Copper pipe','Cable bundle','Custom library service'],frl:['N/A','-/60/60','-/90/90','-/120/120','-/180/180','-/240/240']};
const optionsOf = control => control.children.flatMap(child=>child.tagName==='OPTGROUP'?child.children:[child]).filter(child=>child.tagName==='OPTION').map(child=>child.value).filter(value=>value!=='');
const definitionOptions = definition => definition[2].map(option=>Array.isArray(option)?option[0]:option);
function documentHarness(){
  let doc;
  class Element {
    constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.attributes={};this.events={};this.className='';this._text='';this.value='';this.style={};this.ownerDocument=doc;this.disabled=false;this.checked=false;
      this.classList={toggle:(value,on)=>{const set=new Set(this.className.split(/\s+/).filter(Boolean));on?set.add(value):set.delete(value);this.className=[...set].join(' ');},contains:value=>this.className.split(/\s+/).includes(value)};
    }
    get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
    set textContent(value){this._text=String(value);this.children=[];}
    append(...values){for(const value of values){value.parentElement=this;this.children.push(value);}}
    replaceChildren(...values){this.children=[];this._text='';this.append(...values);}
    remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;}
    setAttribute(key,value){this.attributes[key]=String(value);if(key==='class')this.className=String(value);}
    addEventListener(name,listener){(this.events[name]||=[]).push(listener);}
    removeEventListener(name,listener){this.events[name]=(this.events[name]||[]).filter(value=>value!==listener);}
    getBoundingClientRect(){return {left:10,bottom:20,width:260,height:300};}
    focus(){doc.activeElement=this;}
    contains(element){return element===this||this.children.some(child=>child.contains(element));}
    showModal(){this.open=true;}
    close(value){this.returnValue=value;this.open=false;this.emit('close');}
    emit(name,extra={}){for(const listener of this.events[name]||[])listener({target:this,preventDefault(){},...extra});}
    querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
    querySelectorAll(selector){const matches=element=>selector.split(',').some(part=>part.startsWith('[data-')?Object.hasOwn(element.dataset,part.slice(6,-1).replace(/-([a-z])/g,(_,char)=>char.toUpperCase())):part.startsWith('.')?element.className.split(/\s+/).includes(part.slice(1)):element.tagName===part.toUpperCase());return this.children.flatMap(child=>[...(matches(child)?[child]:[]),...child.querySelectorAll(selector)]);}
  }
  doc={createElement:tag=>new Element(tag),createElementNS:(_namespace,tag)=>new Element(tag)};doc.body=new Element('body');doc.querySelector=selector=>doc.body.querySelector(selector);
  return {container:new Element('div'),all(root){return root.children.flatMap(child=>[child,...this.all(child)]);}};
}
function component(initial=graph(),extra={}){
  const dom=documentHarness(),calls={previews:[],applied:[],notifications:[],asks:[],choosers:[],confirmations:[],sources:[],exports:[],changed:0},answers=[],current=snapshot(initial);let controller,preview;
  if(extra.inspectorContainer===true){extra={...extra,inspectorContainer:dom.container.ownerDocument.createElement('div')};dom.inspectorHost=extra.inspectorContainer;dom.closeButton=dom.container.ownerDocument.createElement('button');dom.closeButton.textContent='Close Item Details';dom.inspectorHost.append(dom.closeButton);}
  if(extra.documentMenuContainer===true){extra={...extra,documentMenuContainer:dom.container.ownerDocument.createElement('div')};dom.documentHost=extra.documentMenuContainer;}
  const bridge={
    fieldOptions:async()=>copy(fieldChoices),
    async ask(title,definitions,text,button){if(definitions.some(([key])=>key==='action')){calls.choosers.push({title,definitions,text,button});return {action:'new'};}calls.asks.push({title,definitions,text,button});return answers.shift()??null;},
    async confirm(title,text,button){calls.confirmations.push({title,text,button});return true;},
    async preview(commands){
      calls.previews.push(copy(commands)); preview=copy(commands);
      const prefixes={defect:'D',barrier:'B',service:'S'}, counters={};
      for(const command of preview)if(command.op==='create'){
        const prefix=prefixes[command.kind]; counters[prefix]??=Math.max(0,...[...physical.indexGraph(current.physical).values()].filter(entry=>entry.kind===command.kind).map(entry=>Number(entry.entity.display_id.slice(2))));
        command.entity.display_id=`${prefix}-${String(++counters[prefix]).padStart(4,'0')}`;
      }
      return {preview_id:'opaque-preview',affected_ids:commands.map(command=>command.entity_id||command.entity.id),changed_ids:commands.map(command=>command.entity_id||command.entity.id),relationships:preview.map(command=>({id:command.entity_id||command.entity.id,kind:command.kind||physical.indexGraph(current.physical).get(command.entity_id).kind,display_id:command.entity?.display_id||physical.indexGraph(current.physical).get(command.entity_id).entity.display_id,parent_before:null,parent_after:command.parent_id||command.entity?.defect_id||command.entity?.barrier_id||null,deleted_before:command.op==='create'?null:false,deleted_after:command.op==='delete'}))};
    },
    async apply(id){calls.applied.push(id);if(!current.physical)current.physical=extra.scope?.()==='service_plans'?{...servicePlanGraph(),barriers:[],services:[]}:{...graph(),barriers:[],defects:[],services:[]};const collections={barrier:'barriers',defect:'defects',service:'services'};
      for(const command of preview){current.physical.revision++;if(command.op==='create')current.physical[collections[command.kind]].push({...copy(command.entity),revision:1,deleted:false,deleted_at_revision:null});else if(command.op==='update'){const entry=physical.indexGraph(current.physical).get(command.entity_id);Object.assign(entry.entity,copy(command.changes));entry.entity.revision++;}}
      current.revision++;controller.render(copy(current));return {snapshot:copy(current)};
    },
    notify(text,error){calls.notifications.push({text,error});},source(ref){calls.sources.push(ref);},images:async()=>[],imageUrl:()=>'/api/takeoffs/local/images/asset',extract:async()=>({snapshot:copy(current)}),export:async (format,confirmation)=>calls.exports.push({format,confirmation}),undo:async()=>({snapshot:copy(current)}),changed(){calls.changed++;},...extra,
  };
  controller=physical.mount(dom.container,bridge);controller.render(copy(current));
  const all=()=>[...dom.all(dom.container),...dom.all(dom.container.ownerDocument.body),...(dom.inspectorHost?dom.all(dom.inspectorHost):[]),...(dom.documentHost?dom.all(dom.documentHost):[])],button=label=>{const control=all().find(element=>element.tagName==='BUTTON'&&(element.textContent===label||element.attributes['aria-label']===label));assert.ok(control,`Missing button: ${label}`);return control;};
  return {dom,controller,calls,answers,current,bridge,all,button,editInput(){const entry=physical.indexGraph(current.physical).get(controller.inspectedId());assert.ok(entry);return this.input(entry.kind==='service'?'Service Size (mm)':entry.kind==='barrier'&&current.physical.version!==3?'Barrier type':'Location');},async click(label){button(label).emit('click');await flush();},async select(id){const row=all().find(element=>element.dataset.physicalId===uuid(id));assert.ok(row);row.children[0].children[0].emit('change');await flush();},input(label){const control=all().find(element=>element.attributes['aria-label']===label);assert.ok(control,`Missing field: ${label}`);return control;}};
}
function overlayHarness(value,controller){
  const dom=documentHarness(),document=dom.container.ownerDocument,create=document.createElement;
  document.getElementById=()=>null;document.createElement=tag=>{const el=create(tag);if(tag==='canvas')el.getContext=()=>({font:'9px Arial',measureText:text=>({width:String(text).length*5})});return el;};
  const context={window:{CeasefireTakeoffGeometry:geometry},document,crypto:require('node:crypto'),setTimeout,clearTimeout,console};vm.createContext(context);
  const source=fs.readFileSync('static/takeoffs.js','utf8').replace('  window.CeasefireTakeoffs = {','  globalThis.audit={state,physicalDrawingLocator,physicalMarkerReference,physicalMarkerTarget,renderPhysicalOverlay};\n  window.CeasefireTakeoffs = {');vm.runInContext(source,context);
  const audit=context.audit,status=create('p'),overlay=create('svg');Object.assign(audit.state,{session:{session_id:'test-session',snapshot:snapshot(value)},mode:'physical',physicalScope:'defect_reports',physicalUI:controller,document:uuid(80),page:1,tool:'select',viewport:{width:500,height:500,transform:[1,0,0,-1,0,500]},physicalVisible:new Set(value.defects.map(entity=>entity.id)),ui:{physicalOverlayStatus:status}});
  audit.state.session.snapshot.documents[0].pages=[{page:1,view:[0,0,500,500],user_unit:1},{page:2,view:[0,0,500,500],user_unit:1}];
  return {audit,dom,overlay,status,all:()=>dom.all(overlay),render(){overlay.replaceChildren();audit.renderPhysicalOverlay(overlay);}};
}
let passed=0;
async function check(label,test){await test();passed++;console.log(`ok - ${label}`);}
(async()=>{
  await check('Visual Search creates checked service callouts through one guarded preview and explicit quantity form',async()=>{
    const h=component(servicePlanGraph(),{scope:()=> 'service_plans'});await flush();await h.controller.select(uuid(1),false,false);
    const hits=[40,120].map(x=>({document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[x,60],region:[[x-8,52],[x+8,52],[x+8,68],[x-8,68]],score:.98,rotation:0}));
    h.answers.push({service:'HVAC & Mechanical',service_type:'Copper pipe',size:'25 mm',quantity:'2'});
    const ids=await h.controller.createFromVisualSearch('service',hits);assert.equal(ids.length,2);assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.equal(h.calls.confirmations.length,1);
    const commands=h.calls.previews[0];assert.ok(commands.every(c=>c.kind==='service'&&c.entity.barrier_id===uuid(1)&&c.entity.quantity===2&&c.entity.uncertainty.state==='not_assessed'&&!('confirmation' in c.entity)));
    assert.deepEqual(commands.map(c=>c.entity.annotation.point),hits.map(h=>h.point));assert.deepEqual(commands.map(c=>c.entity.evidence[0].region),hits.map(h=>h.region));
    assert.equal(h.current.physical.barriers.length,2);assert.equal(h.current.physical.services.length,4);assert.ok(h.calls.asks[0].text.includes('EACH match'));
    const summary=h.controller.summary(ids[0]);assert.ok(summary.includes('Copper pipe'));assert.ok(!summary.includes('Cable bundle'));
  });
  await check('Visual Search cancellation, stale sources, duplicates, scope and batch bounds do not apply records',async()=>{
    const h=component(servicePlanGraph(),{scope:()=> 'service_plans'});await flush();const hit={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[40,60],region:[[32,52],[48,52],[48,68],[32,68]]};
    assert.deepEqual(await h.controller.createFromVisualSearch('barrier',[hit]),[]);assert.equal(h.calls.previews.length,0);
    await assert.rejects(h.controller.createFromVisualSearch('barrier',[{...hit,document_sha256:'f'.repeat(64)}]),/original PDF location/);
    await assert.rejects(h.controller.createFromVisualSearch('barrier',[hit,hit]),/repeated source match/);
    await assert.rejects(h.controller.createFromVisualSearch('barrier',Array(101).fill(hit)),/one to 100/);
    const other=component(graph());await flush();await assert.rejects(other.controller.createFromVisualSearch('barrier',[hit]),/Service Plans only/);
    assert.equal(h.calls.applied.length,0);assert.equal(other.calls.applied.length,0);
  });
  await check('Read-only reference cells preserve private labels, guarded navigation and stale draft isolation',async()=>{
    const previous=global.CeasefireRegisterReferences,oldNavigation=global.CeasefireLibraryNavigation;
    global.CeasefireRegisterReferences=require('../static/register-references.js');const navigation=[],requests=[];
    global.CeasefireLibraryNavigation={open:async(kind,id)=>navigation.push([kind,id])};let h, catalogueRevision=0;
    try{
      h=component(graph(),{fieldOptionsRevision:()=>catalogueRevision,registerReferences:async ids=>{const pending=defer();requests.push({ids,pending});return pending.promise;}});await flush();
      assert.equal(requests.length,1);const before=copy(h.current);
      const fields=['Report','System','Delete'],table=h.all().find(el=>el.tagName==='TABLE'&&el.attributes['aria-label']==='Draft penetration hierarchy register');assert.ok(table);assert.deepEqual(table.querySelectorAll('th').slice(-3).map(el=>el.textContent),fields);assert.ok(!table.querySelectorAll('th').some(el=>el.textContent==='Source evidence'));
      const reply=(request,label)=>({library_revision:'e'.repeat(64),row_references:Object.fromEntries(request.ids.map(id=>[id,{basis:'filtered',reports:[{label,url:null},{label:'Public report',url:'https://tfire.com.au/documents/test.pdf'}],systems:[{id:'system-one',manufacturer:'Alpha',number:1,title:'Actual Technical record'}],total:1,offset:0,limit:100,has_more:false}]))});
      h.current.revision++;h.current.physical.revision++;h.controller.render(copy(h.current));await flush();assert.equal(requests.length,1);
      requests[0].pending.resolve(reply(requests[0],'Stale private caption'));await flush();assert.equal(requests.length,2);assert.ok(!h.all().some(el=>el.textContent==='Stale private caption'));
      // A catalogue edit can remove a report without touching this project's graph or revision.
      const sameDraft=copy(h.current);
      catalogueRevision++;
      h.controller.render(copy(sameDraft));
      await flush();
      const priorChanged=h.calls.changed;
      requests[1].pending.resolve(reply(requests[1],'Removed catalogue caption'));
      await flush();
      assert.equal(requests.length,3,'Rendering the new catalogue must fetch its own references');
      assert.ok(!h.all().some(el=>el.textContent==='Removed catalogue caption'));
      const refreshed={...reply(requests[2],'Exact private caption'),library_revision:'f'.repeat(64)};
      requests[2].pending.resolve(refreshed);
      await flush();
      assert.deepEqual(h.current,sameDraft);
      const label=h.all().find(el=>el.tagName==='SPAN'&&el.textContent==='Exact private caption');assert.ok(label);assert.equal(label.href,undefined);
      assert.ok(h.all().some(el=>el.tagName==='A'&&el.href==='https://tfire.com.au/documents/test.pdf'));
      h.all().find(el=>el.dataset.technicalReference==='system-one').emit('click');await flush();assert.deepEqual(navigation,[['technical','system-one']]);
      assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);assert.equal(h.calls.changed,priorChanged);
      const expected=copy(before);expected.revision++;expected.physical.revision++;assert.deepEqual(h.current,expected);
    }finally{h?.controller.destroy();global.CeasefireRegisterReferences=previous;global.CeasefireLibraryNavigation=oldNavigation;}
  });
  await check('Shared reference rendering rejects unsafe URLs, retains literal labels and expands manufacturer numbers without loss',async()=>{
    const refs=require('../static/register-references.js'),dom=documentHarness(),document=dom.container.ownerDocument;
    const reports=refs.renderReports([{label:'<script>literal</script>',url:'javascript:alert(1)'},{label:'Private',url:null},{label:'Wrong credentials',url:'https://user:secret@example.com/report.pdf'},{label:'Actual public',url:'https://tfire.com.au/documents/test.pdf'}],{document});
    assert.equal(reports.querySelectorAll('a').length,1);assert.equal(reports.querySelectorAll('script').length,0);assert.ok(reports.textContent.includes('<script>literal</script>'));
    const paged=refs.renderReports([{label:'Private',url:null}],{document,pagination:{report_offset:0,report_total:2,report_has_more:true},loadMore:async report_offset=>{assert.equal(report_offset,1);return{reports:[{label:'Public',url:'https://tfire.com.au/documents/test.pdf'}],report_offset:1,report_total:2,report_has_more:false};}});
    paged.querySelectorAll('button')[0].emit('click');await flush();assert.equal(paged.textContent,'Private | Public');assert.equal(paged.querySelectorAll('a').length,1);assert.equal(paged.querySelectorAll('button').length,0);
    const systems=refs.renderSystems({systems:[{id:'one',manufacturer:'Alpha',number:1,title:'One'}],total:2,offset:0,limit:1,has_more:true},{document,loadMore:async offset=>{assert.equal(offset,1);return{systems:[{id:'two',manufacturer:'Alpha',number:2,title:'Two'}],total:2,offset:1,limit:1,has_more:false};}});
    systems.querySelectorAll('button').at(-1).emit('click');await flush();assert.equal(systems.textContent,'Alpha-1, 2');assert.equal(systems.querySelectorAll('button').length,2);
    const sequential=refs.renderSystems({systems:[{id:'one',manufacturer:'Alpha',number:1,title:'One'},{id:'two',manufacturer:'Zulu',number:1,title:'Two'}]},{document,plainNumbers:true});assert.equal(sequential.textContent,'1 | 2');assert.deepEqual(sequential.querySelectorAll('button').map(button=>button.textContent),['1','2']);
  });
  await check('Physical Report uses the shared explicit chooser, applies once and preserves cancellation and stale guards',async()=>{
    const previous=global.CeasefireRegisterReferences,oldPicker=global.CeasefirePenetrationReferences;
    global.CeasefireRegisterReferences=require('../static/register-references.js');
    let opened,h;const referenceRequests=[];
    global.CeasefirePenetrationReferences={validateIds(values){assert.ok(Array.isArray(values)&&values.length<=128);return values;},open:async options=>{opened=options;}};
    try{
      const references=async ids=>({library_revision:'e'.repeat(64),row_references:Object.fromEntries(ids.map(id=>{
        const selected=physical.indexGraph(h.current.physical).get(id).entity.technical_reference_ids||[];
        return[id,{reports:selected.map(value=>({label:'Exact report',url:null})),systems:selected.map((value,index)=>({id:value,title:'Exact system',number:index+1})),total:selected.length,offset:0,has_more:false,initial_filters:{substrate:'Concrete/masonry wall'}}];
      }))});
      h=component(graph(),{registerReferences:(ids,options)=>{referenceRequests.push(copy(options||{}));return Promise.resolve().then(()=>references(ids));}});await flush();
      const choose=()=>h.all().find(el=>el.dataset.physicalReferences===uuid(5));
      assert.equal(choose().textContent,'Choose reports');const original=copy(h.current);
      choose().emit('click');await flush();assert.deepEqual(opened.reference.initial_filters,{substrate:'Concrete/masonry wall'});assert.ok(referenceRequests.some(request=>request.own_only===true),'The picker reads own selections, never copies inherited child reports');assert.deepEqual(h.current,original);assert.equal(h.calls.applied.length,0,'Opening/cancelling never selects candidates');
      global.CeasefirePenetrationReferences.open=async options=>{opened=options;await options.apply(['system-one']);};
      choose().emit('click');await flush();assert.deepEqual(h.current.physical.services[0].technical_reference_ids,['system-one']);assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.equal(h.calls.confirmations.length,0,'Use selected references is the explicit confirmation');assert.equal(choose().textContent,'Change reports');
      const gate=defer();global.CeasefirePenetrationReferences.open=async options=>{opened=options;await gate.promise;};choose().emit('click');await flush();assert.equal(h.controller.hasUnfinishedChanges(),true);
      h.current.revision++;h.current.physical.revision++;h.controller.render(copy(h.current));const before=copy(h.current);await assert.rejects(opened.apply(['system-two']),/physical draft changed/);assert.deepEqual(h.current,before);assert.equal(h.calls.applied.length,1);gate.resolve();await flush();
    }finally{h?.controller.destroy();global.CeasefireRegisterReferences=previous;global.CeasefirePenetrationReferences=oldPicker;}
  });
  await check('Mandarin physical table IDs and status translate without changing retained labels or graph values',async()=>{
    const previous=global.CeasefireI18n;global.CeasefireI18n=require('./helpers/localized_i18n.cjs')();
    let h;
    try{
      const value=graph();value.defects[0].fields.label='Home';value.barriers[0].fields.substrate='Board';value.services[0].fields.service_type='Primer';
      h=component(value);await flush();const all=h.all();
      for(const source of ['Defect ID','Barrier ID','Service ID'])assert.ok(all.some(el=>el.tagName==='TH'&&el.textContent===global.CeasefireI18n.translate(source)));
      assert.ok(all.some(el=>el.className.startsWith('takeoff-state')&&el.textContent==='草稿'));
      assert.ok(all.some(el=>el.textContent==='Home'));assert.ok(all.some(el=>el.value==='Board'));assert.ok(all.some(el=>el.value==='Primer'));
      assert.deepEqual(h.current.physical,value);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);
    }finally{h?.controller.destroy();global.CeasefireI18n=previous;}
  });
  await check('Removed callout Notes editors preserve exact stored text through every unrelated root, barrier and service edit',async()=>{
    for(const [value,scope]of[[graph(),'defect_reports'],[servicePlanGraph(),'service_plans']]){
      const literal='  Retained source note\r\nOriginal second line\n\tExact final whitespace  ';
      const entries=[...(value.defects||[]),...value.barriers,...value.services];for(const entry of entries)entry.fields.notes=literal;
      const h=component(value,{scope:()=>scope});await flush();
      for(const entry of entries){await h.controller.select(entry.id);assert.ok(!h.all().some(control=>control.attributes['aria-label']==='Notes'));const field=h.editInput();field.value='Oversized';field.emit('input');await h.controller.completePendingEdits();assert.equal(physical.indexGraph(h.current.physical).get(entry.id).entity.fields.notes,literal);}
      await h.controller.create(scope==='service_plans'?'barrier':'defect');assert.ok(!h.calls.asks.at(-1).definitions.some(([key])=>key==='notes'));h.controller.destroy();
    }
    const retained={notes:'\r\n literal source \t '};assert.equal(physical.fieldsFromValues('service',{size:'125'},retained).notes,retained.notes);assert.equal(physical.fieldsFromValues('service',{notes:''},retained).notes,undefined,'An explicit existing bulk/API clear remains available');
  });
  await check('Physical Document omits markup and matrix choices without altering retained records',async()=>{
    for(const scope of ['defect_reports','service_plans']){
      const h=component(scope==='service_plans'?servicePlanGraph():graph(),{scope:()=>scope});await flush();const before=copy(h.current);
      const toggle=h.button('Document'),list=h.all().find(element=>element.id===toggle.attributes['aria-controls']);
      assert.equal(list.children.length,4);assert.ok(list.children.every(control=>!/Matrix|Download/i.test(control.attributes['aria-label'])));assert.equal(h.button('Markups').parentElement,list);
      assert.deepEqual(h.current,before);h.controller.destroy();
    }
  });
  await check('Physical Document menu exposes only three scoped XLSX exports without mutating records',async()=>{
    const markupCalls=[];const h=component(graph(),{documentationExport:async(spec)=>markupCalls.push(copy(spec))}),before=copy(h.current);await flush();const toggle=h.button('Document'),list=h.all().find(element=>element.id===toggle.attributes['aria-controls']);
    const icon=toggle.children[0];assert.equal(icon.tagName,'IMG');assert.equal(icon.src,'/icons/document.png');assert.equal(icon.alt,'');assert.equal(icon.attributes['aria-hidden'],'true');
    const tools=h.input('Filter physical hierarchy').parentElement,actions=toggle.parentElement.parentElement;assert.notEqual(actions,tools);assert.equal(h.button('Select filtered records').parentElement,tools);assert.equal(h.button('Undo last edit').parentElement,tools);assert.equal(tools.children[tools.children.indexOf(h.button('Undo last edit'))+1].textContent,'Show deleted records');assert.equal(tools.parentElement.children[tools.parentElement.children.indexOf(tools)+1],actions);assert.deepEqual(actions.children.map(control=>control.attributes['aria-label']||control.className),['Transfer to Firestopping Schedule','Update linked rows','Unlink from Firestopping Schedule','calculator-document-menu takeoff-document-menu takeoff-physical-document-menu']);
    assert.ok(list.hidden);toggle.emit('click');assert.equal(list.hidden,false);assert.equal(toggle.attributes['aria-expanded'],'true');
    for(const [label,format,confirmation] of [['Confirmed items','xlsx','confirmed'],['Unconfirmed items','xlsx','unconfirmed'],['All items','xlsx','all']]){
      assert.equal(h.button(label).parentElement,list);await h.click(label);assert.ok(list.hidden);assert.deepEqual(h.calls.exports.at(-1),{format,confirmation});
    }
    await h.click('Markups');assert.deepEqual(markupCalls,[{action:'markups'}]);assert.ok(list.hidden);
    assert.deepEqual(h.current,before);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);h.controller.destroy();assert.equal(h.dom.container.ownerDocument.body.events.pointerdown.length,0);
  });
  await check('Physical Document in a separate heading closes on graph changes and removes its node and listener on destroy',async()=>{
    const h=component(graph(),{documentMenuContainer:true});await flush();const toggle=h.button('Document'),menu=toggle.parentElement,list=h.all().find(element=>element.id===toggle.attributes['aria-controls']);
    assert.equal(menu.parentElement,h.dom.documentHost);assert.equal(h.dom.container.querySelectorAll('.takeoff-physical-document-menu').length,0);assert.equal(h.dom.documentHost.children.length,1);
    toggle.emit('click');assert.equal(list.hidden,false);h.current.physical.revision++;h.controller.render(copy(h.current));assert.equal(list.hidden,true);assert.equal(toggle.attributes['aria-expanded'],'false');
    h.controller.destroy();assert.equal(h.dom.documentHost.children.length,0);assert.equal(h.dom.container.ownerDocument.body.events.pointerdown.length,0);assert.equal(h.calls.exports.length,0);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);
  });
  await check('Relocated physical Document participates in busy locking and its existing export guard prevents a second request',async()=>{
    const pending=defer(),requests=[],h=component(graph(),{documentMenuContainer:true,export:async(format,confirmation)=>{requests.push({format,confirmation});return pending.promise;}});await flush();const before=copy(h.current),toggle=h.button('Document');
    await h.click('Confirmed items');assert.deepEqual(requests,[{format:'xlsx',confirmation:'confirmed'}]);assert.equal(toggle.disabled,true);assert.equal(toggle.parentElement.attributes['aria-busy'],'true');for(const name of ['Confirmed items','Unconfirmed items','All items'])assert.equal(h.button(name).disabled,true);
    // A scripted invocation still cannot bypass the component's settled-work guard.
    await h.click('All items');assert.equal(requests.length,1);assert.match(h.calls.notifications.at(-1).text,/Finish the current physical edit first/);
    pending.resolve();await flush();assert.equal(toggle.disabled,false);assert.equal(toggle.parentElement.attributes['aria-busy'],'false');assert.deepEqual(h.current,before);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);h.controller.destroy();
  });
  await check('Manual Defect creation first offers Search Item or New Item without consuming its field answer',async()=>{
    const h=component();await flush();h.answers.push({label:'Chooser proof',uncertainty_state:'not_assessed'});await h.click('Add defect');
    assert.equal(h.calls.choosers.length,1);assert.equal(h.calls.choosers[0].title,'Add Defect');assert.equal(h.calls.choosers[0].button,'Continue');
    assert.deepEqual(h.calls.choosers[0].definitions[0].slice(0,2),['action','Choose item']);assert.deepEqual(definitionOptions(h.calls.choosers[0].definitions[0]),['search','new']);
    assert.equal(h.calls.asks.length,1);assert.equal(h.current.physical.defects.at(-1).fields.label,'Chooser proof');h.controller.destroy();
  });
  await check('Manual Service Plans Barrier creation offers the same explicit Search Item or New Item choice',async()=>{
    const h=component(null,{scope:()=> 'service_plans'});await flush();h.answers.push({location:'PLAN-A',frl:'-/120/120'});await h.click('Add substrate');
    assert.equal(h.calls.choosers.length,1);assert.equal(h.calls.choosers[0].title,'Add Barrier');assert.deepEqual(definitionOptions(h.calls.choosers[0].definitions[0]),['search','new']);assert.equal(h.calls.asks[0].title,'Create draft barrier');assert.equal(h.current.physical.version,3);assert.equal(h.current.physical.barriers[0].fields.location,'PLAN-A');assert.equal(h.current.physical.barriers[0].fields.frl,'-/120/120');assert.ok(!Object.hasOwn(h.current.physical,'defects'));assert.ok(!Object.hasOwn(h.current.physical.barriers[0],'defect_id'));assert.equal(h.current.physical.services.length,0);h.controller.destroy();
  });
  await check('Service Plans library creation keeps an exact Barrier source and imports only an explicit service quantity',async()=>{
    const previous=global.CeasefireTakeoffLibraryLinks,links=require('../static/takeoff-library-links.js'),marker={document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,point:[100,200]},library={id:'pkb-001',metadata_sha256:'a'.repeat(64),import_fields:{defect:{frl:'-/120/120'},barrier:{substrate:'Concrete',orientation:'Vertical'},service:{service:'Mechanical',service_type:'Copper pipe'}}};let h;
    try {
      for(const [service,details] of [[library.import_fields.service,{item_quantity:7,draft_quantity:7,draft_location:'PLAN-A'}],[library.import_fields.service,{draft_location:'PLAN-A'}],[null,{item_quantity:3,draft_quantity:3,draft_location:'PLAN-A'}]]){
        const chosen={...copy(library),import_fields:{...copy(library.import_fields),service:copy(service)}},requests=[],choices=[];global.CeasefireTakeoffLibraryLinks={...links,choose:async(...args)=>{choices.push(args);return {kind:'library',record:chosen,details};}};
        h=component(null,{scope:()=> 'service_plans',libraryCommand:async(op,payload)=>{requests.push({op,payload:copy(payload)});return {snapshot:copy(h.current)};}});await flush();let guards=0;const original=copy(marker);const id=await h.controller.create('barrier',undefined,marker,undefined,()=>guards++);
        assert.equal(choices[0][2].title,'Add Barrier');assert.ok(guards>=4);assert.equal(h.calls.asks.length,0);assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.deepEqual(h.calls.previews[0].map(command=>command.kind),service?['barrier','service']:['barrier']);
        const barrier=h.current.physical.barriers[0];assert.equal(barrier.id,id);assert.deepEqual(barrier.fields,{substrate:'Concrete',orientation:'Vertical',frl:'-/120/120',location:'PLAN-A'});assert.deepEqual(barrier.marker,original);assert.ok(!Object.hasOwn(barrier,'defect_id'));assert.ok(!Object.hasOwn(h.current.physical,'defects'));assert.equal(h.current.physical.version,3);assert.deepEqual(h.controller.selection(),[id]);
        const assignment=requests[0];assert.equal(assignment.op,'draft_library_assignment');assert.equal(assignment.payload.assignment.scope,'service_plans');assert.deepEqual(assignment.payload.assignment.member_ids,[id,...h.current.physical.services.map(entity=>entity.id)]);
        if(service){const entity=h.current.physical.services[0];assert.equal(entity.barrier_id,id);assert.equal(entity.quantity,details.item_quantity??null);assert.equal(Object.hasOwn(entity,'library_quantity'),details.item_quantity===undefined);if(details.item_quantity)assert.deepEqual(assignment.payload.assignment.quantity_source,{version:1,kind:'services'});}
        else {assert.equal(h.current.physical.services.length,0);assert.ok(!Object.hasOwn(barrier,'quantity'));assert.deepEqual(assignment.payload.assignment.quantity_source,{version:1,kind:'blank_seals',quantity:3});}
        assert.equal(h.current.items,undefined);h.controller.destroy();h=null;
      }
    } finally {h?.controller.destroy();global.CeasefireTakeoffLibraryLinks=previous;}
  });
  await check('Service Plans chooser cancellation and a replaced drawing reservation cannot create or associate drafts',async()=>{
    const previous=global.CeasefireTakeoffLibraryLinks,links=require('../static/takeoff-library-links.js');let h;
    try {
      for(const stage of ['cancel','choice','preview']){
        let valid=true;const library={id:'pkb-001',metadata_sha256:'a'.repeat(64),import_fields:{defect:{frl:'-/120/120'},barrier:{},service:null}},requests=[];global.CeasefireTakeoffLibraryLinks={...links,choose:async()=>{if(stage==='choice')valid=false;return stage==='cancel'?null:{kind:'library',record:library,details:{item_quantity:2,draft_quantity:2,draft_location:'PLAN-A'}};}};
        h=component(null,{scope:()=> 'service_plans',libraryCommand:async()=>requests.push(true)});await flush();const preview=h.bridge.preview;h.bridge.preview=async commands=>{const reply=await preview(commands);if(stage==='preview')valid=false;return reply;};const guard=()=>{if(!valid)throw Error('Exact placement changed');};
        const work=h.controller.create('barrier',undefined,{document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,point:[100,200]},undefined,guard);if(stage==='cancel')assert.equal(await work,undefined);else await assert.rejects(work,/Exact placement changed/);assert.equal(h.current.physical,null);assert.equal(h.calls.applied.length,0);assert.deepEqual(requests,[]);h.controller.destroy();h=null;
      }
    } finally {h?.controller.destroy();global.CeasefireTakeoffLibraryLinks=previous;}
  });
  await check('Service Plans Add Library Item pins the selected root and flushes its pending fields before explicit import',async()=>{
    const previous=global.CeasefireTakeoffLibraryLinks,links=require('../static/takeoff-library-links.js'),contexts=[];let h;
    try {global.CeasefireTakeoffLibraryLinks={...links,addUnderServicePlans:async(_bridge,context,guard)=>{guard();contexts.push(copy(context));return null;}};h=component(servicePlanGraph(),{scope:()=> 'service_plans',libraryCommand:async()=>{throw Error('Cancelled import must not assign');}});await flush();await h.controller.select(uuid(5));const notes=h.editInput();notes.value='Review before appending';notes.emit('input');await h.click('Add Library Item');assert.equal(h.current.physical.services[0].fields.size,'Review before appending');assert.equal(contexts.length,1);assert.deepEqual(contexts[0],{scope:'service_plans',barrier:copy(h.current.physical.barriers[0]),selectedIds:[uuid(5)],barriers:[copy(h.current.physical.barriers[0])]});assert.equal(h.calls.previews.length,1);assert.deepEqual(h.controller.selection(),[uuid(5)]);assert.equal(h.current.physical.services.length,2);assert.ok(!Object.hasOwn(contexts[0],'defect'));h.controller.destroy();h=null;
      const value=servicePlanGraph();value.services.push(make(7,{service:'Mechanical'},{display_id:'S-0003',barrier_id:uuid(4),quantity:1}));h=component(value,{scope:()=> 'service_plans',libraryCommand:async()=>null});await flush();await h.controller.select(uuid(5));await h.controller.select(uuid(7),true);await h.click('Add Library Item');assert.ok(h.calls.notifications.at(-1).text.includes('cross-Barrier'));assert.equal(contexts.length,1);assert.equal(h.calls.previews.length,0);assert.deepEqual(h.current.physical,value);
    } finally {h?.controller.destroy();global.CeasefireTakeoffLibraryLinks=previous;}
  });
  await check('Service Plans explicit existing-record association retains grouping and per-service reviewed quantities separately from import',async()=>{
    const previous=global.CeasefireTakeoffLibraryLinks,links=require('../static/takeoff-library-links.js'),library={id:'pkb-001',metadata_sha256:'a'.repeat(64),import_fields:{defect:{},barrier:{},service:{}}},requests=[];let h;
    try {global.CeasefireTakeoffLibraryLinks={...links,choose:async()=>({kind:'library',record:library,details:{item_quantity:4,draft_quantity:4,draft_location:'PLAN-A'}}),addUnderServicePlans:async()=>{throw Error('Associating existing members must not import records');}};h=component(servicePlanGraph(),{scope:()=> 'service_plans',libraryCommand:async(op,value)=>requests.push({op,value:copy(value)})});await flush();await h.controller.select(uuid(5));await h.controller.select(uuid(6),true);assert.equal(h.button('Associate Existing Records').hidden,false);assert.ok(h.button('Associate Existing Records').parentElement.className.includes('takeoff-physical-bulk'));const before=copy(h.current);h.answers.push({mode:'combined_installation',note:'Reviewed physical group'},{quantity_0:1,quantity_1:3});await h.click('Associate Existing Records');assert.equal(requests.length,1);assert.equal(requests[0].op,'draft_library_assignment');const assignment=requests[0].value.assignment;assert.deepEqual(assignment.member_ids,[uuid(5),uuid(6)]);assert.equal(assignment.installation.mode,'combined_installation');assert.equal(assignment.installation.note,'Reviewed physical group');assert.deepEqual(assignment.service_quantities,[{id:uuid(5),revision:1,quantity:1},{id:uuid(6),revision:1,quantity:3}]);assert.deepEqual(assignment.quantity_source,{version:1,kind:'services'});assert.deepEqual(h.current,before);assert.equal(h.calls.previews.length,0);h.controller.destroy();h=null;
      h=component(graph(),{libraryCommand:async()=>null});await flush();await h.controller.select(uuid(5));assert.equal(h.button('Associate Existing Records').hidden,true);
    } finally {h?.controller.destroy();global.CeasefireTakeoffLibraryLinks=previous;}
  });
  await check('Mixed services share a barrier while empty barriers remain explicit and quantity-free',()=>{
    const value=graph(),original=copy(value),rows=physical.hierarchyRows(value);
    assert.equal(rows.filter(row=>row.kind==='barrier').length,2);assert.equal(rows.filter(row=>row.kind==='service').length,2);
    assert.ok(!rows.some(row=>row.kind==='service'&&row.entity.barrier_id===uuid(4)));assert.deepEqual(value,original);
    assert.deepEqual(rows.filter(row=>row.kind==='service').map(row=>row.entity.quantity).sort(),[1,3]);
  });
  await check('Search retains ancestor context and ignores collapsed ancestors without inventing duplicate children',()=>{
    const rows=physical.hierarchyRows(graph(),{filter:'Cable bundle',collapsed:new Set([uuid(1),uuid(2),uuid(3)])});
    assert.deepEqual(rows.map(row=>row.entity.id),[uuid(2),uuid(1),uuid(6)]);assert.deepEqual(rows.map(row=>row.context),[true,true,false]);
    assert.equal(new Set(rows.map(row=>row.entity.id)).size,rows.length);
  });
  await check('Final hierarchy pagination repeats only necessary parent context around stable entity identities',()=>{
    const value=graph();value.services=Array.from({length:250},(_,i)=>make(100+i,{label:`Service ${i}`},{barrier_id:uuid(1),display_id:`S-${String(i+1).padStart(4,'0')}`,quantity:i+1}));
    const rows=physical.hierarchyRows(value),index=physical.indexGraph(value),page=physical.hierarchyPage(rows,index,100);
    assert.equal(page.length,102);assert.deepEqual(page.slice(0,2).map(row=>row.entity.id),[uuid(2),uuid(1)]);assert.ok(page.slice(0,2).every(row=>row.context&&row.continued));assert.equal(new Set(page.map(row=>row.entity.id)).size,page.length);
    assert.deepEqual(page.slice(2).map(row=>row.entity.id),rows.slice(100,200).map(row=>row.entity.id));
  });
  await check('Deleted hierarchy is hidden by default and retained with exact parent identities for restoration',()=>{
    const value=graph();value.barriers[1].deleted=true;value.barriers[1].deleted_at_revision=1;
    assert.ok(!physical.hierarchyRows(value).some(row=>row.entity.id===uuid(4)));assert.ok(physical.hierarchyRows(value,{showDeleted:true}).some(row=>row.entity.id===uuid(4)&&row.entity.defect_id===uuid(2)));
  });
  await check('Unknown fields stay absent and service quantity never receives a fallback',()=>{
    assert.deepEqual(physical.fieldsFromValues('barrier',{location:' L02 ',notes:''},{},'service_plans'),{location:'L02'});
    for(const invalid of ['',null,undefined,0,-1,1.5,Infinity,'NaN'])assert.throws(()=>physical.fieldValue('service','quantity',invalid),/explicit positive/);
    assert.equal(physical.fieldValue('service','quantity','2'),2);assert.throws(()=>physical.fieldValue('barrier','frl','120'),/belonging/);
  });
  await check('Combined service dimensions are strict, atomic and preserve untouched partial legacy dimensions',()=>{
    for(const [text,width_mm,height_mm] of [['100x200',100,200],[' .5 X 20.25 ',.5,20.25],['30 × 40',30,40]])assert.deepEqual(physical.parseDimensions(text),{width_mm,height_mm});
    for(const text of ['100','100x','x100','1x2x3','0x2','-1x2','NaNx2','Infinityx2','1000000000001x2'])assert.throws(()=>physical.parseDimensions(text),/Width x Height/);
    assert.deepEqual(physical.parseDimensions(''),{});
    const entry={kind:'service',entity:make(5,{label:'Hidden label',service:'Mechanical',width_mm:100,future_property:'Keep',diameter_mm:25},{quantity:2})},before=copy(entry);
    assert.equal(physical.formatDimensions(entry.entity.fields),'100 x ');
    const retained=physical.fieldsFromValues('service',{service:'Mechanical',width_height_mm:'100 x ',diameter_mm:'25',notes:'New note'},entry.entity.fields);
    assert.deepEqual(retained,{...entry.entity.fields,notes:'New note'});
    const image={id:uuid(70),occurrence_id:uuid(71),sha256:'a'.repeat(64),document_id:uuid(80),document_sha256:'d'.repeat(64),page:1};
    assert.deepEqual(physical.imageEvidence(image,'Dimensions shown','width_height_mm').fields,['width_mm','height_mm']);
  });
  await check('Defect FRL is a shared native choice in create, inspector, table and bulk; legacy strings stay exact',async()=>{
    const value=graph();value.defects[0].fields.frl=' Historic FRL ';const h=component(value);await flush();
    await h.click('Add defect');const definitions=h.calls.asks.at(-1).definitions;assert.equal(definitions.find(([key])=>key==='label')[1],'Defect Ref.');assert.deepEqual(definitionOptions(definitions.find(([key])=>key==='frl')),fieldChoices.frl);
    await h.select(2);assert.equal(h.input('FRL').tagName,'SELECT');assert.equal(h.input('FRL for Defect 01').tagName,'SELECT');assert.equal(h.input('FRL').value,' Historic FRL ');assert.deepEqual(optionsOf(h.input('FRL')),[...fieldChoices.frl,' Historic FRL ']);
    h.editInput().value='Retain prior choice';h.editInput().emit('input');await h.controller.completePendingEdits();assert.equal(h.current.physical.defects[0].fields.frl,' Historic FRL ');
    h.input('Bulk physical edit field').value='frl';h.input('Bulk physical edit value').value='-/90/90';await h.click('Apply to selected');assert.equal(h.current.physical.defects[0].fields.frl,'-/90/90');assert.equal(h.calls.asks.length,1);h.controller.destroy();
  });
  await check('Service form keeps Size and hides obsolete dimensions without changing retained data',async()=>{
    const h=component();await flush();await h.select(5);
    const before=copy(h.current.physical.services[0]);
    for(const label of ['Width x Height (mm)','Overall Diameter (mm)','Insulation (mm)'])assert.ok(!h.all().some(node=>node.attributes['aria-label']===label));
    h.editInput().value='New note';h.editInput().emit('input');await h.controller.completePendingEdits();
    for(const key of ['width_mm','height_mm','diameter_mm','insulation_mm'])assert.deepEqual(h.current.physical.services[0].fields[key],before.fields[key]);
    h.answers.push({service:'HVAC & Mechanical',service_type:'Copper pipe',size:'25',quantity:2,uncertainty_state:'not_assessed'});await h.click('Add service to B-0001');
    const fields=h.calls.asks.at(-1).definitions;assert.ok(fields.some(([key])=>key==='size'));
    assert.ok(!fields.some(([key])=>['width_height_mm','width_mm','height_mm','diameter_mm','insulation_mm'].includes(key)));
    assert.equal(h.calls.previews.at(-1)[0].entity.fields.size,'25');h.controller.destroy();
  });
  await check('Register actions hide redundant Add defect and expose the selection bar and schedule actions',async()=>{
    const h=component(graph(),{history:async()=>{throw new Error('Removed history must not run');}});await flush();
    for(const label of ['Undo physical / takeoff edit','Physical / takeoff audit history'])assert.ok(!h.all().some(node=>node.tagName==='BUTTON'&&node.textContent===label));
    const table=h.all().find(node=>node.className==='takeoff-register-table'),siblings=table.parentElement.children,index=siblings.indexOf(table);assert.equal(siblings[index+1].className,'takeoff-physical-add-row');assert.equal(siblings[index+1].children[0],h.button('Add defect'));assert.ok(h.button('Add defect').className.includes('add-icon-action'));assert.equal(h.button('Add defect').children[0].textContent,'+');assert.equal(h.button('Add defect').attributes['aria-label'],'Add defect');assert.equal(h.button('Add defect').title,'Add defect');assert.equal(siblings[index+2].className,'takeoff-register-controls');
    const disclosure=h.button('Collapse D-0001');assert.equal(disclosure.textContent,'<');assert.equal(disclosure.attributes['aria-expanded'],'true');await h.click('Collapse D-0001');assert.equal(h.button('Expand D-0001').textContent,'>');assert.equal(h.button('Expand D-0001').attributes['aria-expanded'],'false');
    for(const label of ['Discard unfinished physical edits','Select filtered records','Update linked rows','Unlink from Firestopping Schedule']){const button=h.button(label);assert.equal(button.textContent,'');assert.equal(button.children[0].tagName,'SVG');assert.equal(button.children[0].attributes['aria-hidden'],'true');assert.equal(button.attributes['aria-label'],label);}
    const undo=h.button('Undo last edit');assert.equal(undo.children[0].tagName,'SPAN');assert.equal(undo.children[0].className,'button-symbol');assert.equal(undo.children[0].textContent,'↶');assert.equal(undo.children[0].attributes['aria-hidden'],'true');assert.equal(undo.children[1].className,'sr-only');assert.equal(undo.attributes['aria-label'],'Undo last edit');assert.equal(undo.title,'Undo last edit');assert.ok(undo.className.includes('button secondary icon-only takeoff-undo-button'));
    const transfer=h.button('Transfer to Firestopping Schedule');assert.equal(transfer.textContent,'');assert.equal(transfer.children[0].tagName,'IMG');assert.equal(transfer.children[0].src,'/icons/takeoff-transfer.png');assert.equal(transfer.children[0].className,'takeoff-transfer-icon');assert.equal(transfer.children[0].alt,'');assert.equal(transfer.title,'Add to Firestopping Schedule');assert.equal(transfer.children[0].attributes['aria-hidden'],'true');assert.ok(h.button('Undo last edit').className.includes('takeoff-undo-button'));
    assert.ok(!h.all().some(node=>node.attributes['aria-label']==='Bulk edit same-type records'));
    assert.equal(siblings[index+1].hidden,true);assert.deepEqual(siblings[index+1].children,[h.button('Add defect')]);const bulk=h.button('Delete selected records').parentElement;assert.ok(bulk.className.includes('takeoff-physical-bulk'));assert.equal(bulk.hidden,true);assert.equal(h.button('Delete selected records').textContent,'Delete');await h.controller.select(uuid(5));assert.equal(bulk.hidden,false);assert.equal(h.input('Bulk physical edit field').value,'quantity');
    assert.equal(h.button('Discard unfinished physical edits').parentElement.className,'takeoff-physical-inspector-actions');
    for(const format of ['CSV','XLSX'])assert.ok(!h.all().some(node=>node.attributes?.['aria-label']===`Export draft ${format}`));
    h.controller.destroy();
  });
  await check('View and Edit select the exact row and reveal drawing with Item Details',async()=>{
    for(const value of [graph(),servicePlanGraph()]){
      const reference={document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,point:[12,34]};if(value.version===3)value.barriers[0].marker=reference;else value.defects[0].annotation=reference;
      const changes=[],reveals=[],h=component(value,{selectionChanged:value=>changes.push(value),revealDrawing:()=>reveals.push(true)});await flush();const row=h.all().find(node=>node.dataset.physicalId===uuid(6));
      const view=row.children[2].children[0],edit=row.children[2].children[1];assert.equal(view.textContent,'View');assert.equal(edit.textContent,'Edit');view.emit('click');await flush();assert.deepEqual(h.controller.selection(),[uuid(6)]);assert.equal(changes.at(-1).openDetails,true);assert.deepEqual(h.calls.sources,[reference]);assert.equal(reveals.length,1);
      edit.emit('click');await flush();assert.equal(h.controller.inspectedId(),uuid(6));assert.equal(changes.at(-1).focus,false);assert.equal(changes.at(-1).openDetails,true);assert.equal(h.calls.previews.length,0);assert.equal(reveals.length,2);h.controller.destroy();
    }
  });
  await check('Confirmation is edited only on the owning root and children inherit without rewriting retained bytes',async()=>{
    for(const scope of ['defect_reports','service_plans']){
      const value=scope==='service_plans'?servicePlanGraph():graph(),ownerId=scope==='service_plans'?uuid(1):uuid(2);
      value.services[0].confirmation='confirmed';value.services[0].uncertainty={state:'conflicting',note:'Retain exact evidence conflict.'};
      const h=component(value,{scope:()=>scope});await flush();await h.controller.select(uuid(5));const child=copy(h.current.physical.services[0]);
      assert.ok(!h.all().some(node=>node.attributes['aria-label']==='Status'));assert.ok(h.all().some(node=>node.textContent.includes('Status: Draft')&&node.textContent.includes('inherited from')));assert.ok(!h.all().some(node=>node.className==='helper takeoff-retained-uncertainty'||node.textContent.includes('This does not approve technical compliance or add schedule quantity.')));
      await h.controller.select(ownerId);const control=h.input('Status');assert.deepEqual(control.children.map(option=>option.value),['unconfirmed','confirmed']);const ownerFields=control.parentElement.parentElement.children;assert.equal(ownerFields[ownerFields.indexOf(control.parentElement)+1].className,'takeoff-physical-inspector-actions');assert.ok(!h.all().some(node=>node.attributes['aria-label']==='Notes'));control.value='confirmed';control.emit('change');await flush();
      assert.ok(!h.all().some(node=>node.textContent.includes("Confirmation records your manual review of this draft's fields.")));
      assert.equal(physical.effectiveConfirmation(physical.indexGraph(h.current.physical).get(uuid(5)),physical.indexGraph(h.current.physical)),'confirmed');assert.deepEqual(h.current.physical.services[0],child);assert.equal(h.current.physical.state,'draft');assert.equal(h.current.library_assignments,undefined);
      await h.controller.select(uuid(5));await h.controller.select(uuid(6),true);const before=h.calls.previews.length;await h.click('Confirm');assert.equal(h.calls.previews.length,before);await h.click('Unconfirm');assert.deepEqual(h.calls.previews.at(-1).map(command=>command.entity_id),[ownerId]);assert.deepEqual(h.current.physical.services[0],child);h.controller.destroy();
    }
  });
  await check('Selection bulk input reviews all selected IDs including filtered-out records and preserves unrelated values',async()=>{
    const h=component();await flush();await h.select(5);await h.select(6);const before=copy(h.current.physical.services),field=h.input('Bulk physical edit field'),value=h.input('Bulk physical edit value');field.value='quantity';value.value='7';const filter=h.input('Filter physical hierarchy');filter.value='Copper pipe';filter.emit('input');await h.click('Apply to selected');
    assert.equal(h.calls.previews.length,1);assert.deepEqual(h.calls.previews[0].map(command=>command.entity_id),[uuid(5),uuid(6)]);for(let i=0;i<2;i++){assert.equal(h.current.physical.services[i].quantity,7);assert.deepEqual(h.current.physical.services[i].fields,before[i].fields);assert.equal(h.current.physical.services[i].barrier_id,before[i].barrier_id);}assert.ok(h.calls.confirmations[0].text.includes('2 affected physical IDs'));
    await h.click('Confirm');assert.deepEqual(h.calls.previews.at(-1).map(command=>command.entity_id),[uuid(2)]);assert.equal(h.current.physical.defects[0].confirmation,'confirmed');assert.ok(h.current.physical.services.every(entry=>entry.confirmation===undefined));assert.ok(h.calls.confirmations.at(-1).text.includes('unapproved draft'));h.controller.destroy();
  });
  await check('Top Update and Unlink actions retain separate multi-member reviews and preserve operation scope',async()=>{
    const value=graph();value.defects[0].confirmation='confirmed';value.services[1].quantity=4;const requests=[],applied=[],h=component(value,{libraryCommand:async()=>{},libraryPreview:async request=>{requests.push(copy(request));return {preview_id:request.assignment_id,notice:'Reviewed schedule contribution only',library:{library_id:'LIB',title:'Literal library item',revision:1,import_fields:{defect:{},barrier:{},service:{}}},change:{confirmed_contribution:request.quantity,row_id:'row-1',previous_quantity:10,next_quantity:10+request.quantity,prior_contribution:request.operation==='unlink'?2:0}};},libraryApply:async id=>{applied.push(id);const record=h.current.library_assignments.records.find(entry=>entry.id===id),request=requests.at(-1);record.schedule_binding=request.operation==='unlink'?null:{row_id:'row-1'};record.confirmation=request.operation==='unlink'?null:{quantity:request.quantity};record.state=request.operation==='unlink'?'draft':'confirmed';return {snapshot:copy(h.current)};}});await flush();
    const assignment=(id,members,mode='repeated_installations')=>({id:uuid(id),scope:'defect_reports',state:'confirmed',library:{id:'literal-library',library_id:`LIB-${id}`,title:'Literal item'},members:members.map(id=>({id:uuid(id),kind:'service',revision:1})),installation:{mode},schedule_binding:{row_id:'row-1'}});h.current.library_assignments={version:1,records:[assignment(201,[5,6],'combined_installation'),assignment(202,[6])]};h.controller.render(copy(h.current));await h.controller.select(uuid(6));h.answers.push({},{quantity:3});await h.click('Update linked rows');assert.equal(requests.length,0);assert.equal(applied.length,0);assert.match(h.calls.notifications.at(-1).text,/transfer quantity must match/);
    h.answers.push({},{quantity:1},{quantity:4});await h.click('Update linked rows');assert.deepEqual(requests.map(value=>[value.assignment_id,value.quantity]),[[uuid(201),1],[uuid(202),4]]);assert.equal(applied.length,2);assert.deepEqual(h.current.physical,value);assert.match(h.calls.asks[0].text,/retained library associations/);assert.match(h.calls.asks[0].text,/one combined installation/);h.answers.push({});await h.click('Unlink from Firestopping Schedule');assert.ok(requests.slice(-2).every(value=>value.operation==='unlink'&&value.quantity===0));assert.ok(h.current.library_assignments.records.every(value=>value.schedule_binding===null));assert.deepEqual(h.current.physical,value);const before=requests.length;await h.click('Update linked rows');assert.equal(requests.length,before);assert.match(h.calls.notifications.at(-1).text,/No linked/);h.controller.destroy();
  });
  await check('Unconfirmed Update uses exact selected physical identities and cancellation does not edit either draft',async()=>{
    for(const scope of ['defect_reports','service_plans']){
      const value=scope==='service_plans'?servicePlanGraph():graph(),requests=[],confirmations=[];let allow=false,h;
      h=component(value,{scope:()=>scope,confirm:async(...args)=>{confirmations.push(args);return allow;},removeUnconfirmedLibraryRegister:async(currentScope,ids)=>{requests.push({scope:currentScope,ids:copy(ids)});return{snapshot:copy(h.current),library_link:{removed:1}};}});
      await flush();await h.controller.select(uuid(5));const before=copy(h.current);await h.click('Update linked rows');assert.deepEqual(requests,[]);assert.deepEqual(h.current,before);
      allow=true;await h.click('Update linked rows');assert.deepEqual(requests,[{scope,ids:[uuid(5)]}]);assert.deepEqual(h.current,before);assert.equal(confirmations.at(-1)[1],'Remove selected unconfirmed items from the calculator? You can confirm and add them again.');assert.match(h.calls.notifications.at(-1).text,/1 unconfirmed items removed/);h.controller.destroy();
    }
  });
  await check('Confirmed register transfer sends the whole current scope without selection or quantity dialogs',async()=>{
    for(const scope of ['defect_reports','service_plans']){
      const value=scope==='service_plans'?servicePlanGraph():graph(),requests=[];let h;
      h=component(value,{scope:()=>scope,transferConfirmedLibraryRegister:async currentScope=>{requests.push({scope:currentScope,snapshot:copy(h.current)});return {snapshot:copy(h.current),library_link:{action:'transfer_confirmed',scope,transferred:2,skipped:{unconfirmed:1,already_linked:0,unassociated:0}}};}});await flush();
      const before=copy(h.current);h.input('Filter physical hierarchy').value='no matching record';h.input('Filter physical hierarchy').emit('input');await h.click('Transfer to Firestopping Schedule');
      assert.deepEqual(requests,[{scope,snapshot:before}]);assert.deepEqual(h.controller.selection(),[]);assert.equal(h.calls.asks.length,0);assert.equal(h.calls.confirmations.length,0);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);assert.deepEqual(h.current,before);assert.match(h.calls.notifications.at(-1).text,/2 confirmed items transferred/);assert.match(h.calls.notifications.at(-1).text,/1 unconfirmed associations skipped; confirm their records before transfer/);
      await h.controller.select(uuid(5));h.editInput().value='Flush before transferring';h.editInput().emit('input');await h.click('Transfer to Firestopping Schedule');assert.equal(requests.length,2);assert.equal(requests[1].snapshot.physical.services[0].fields.size,'Flush before transferring');assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
    }
  });
  await check('Failed confirmed register transfer preserves records and reports the failure without opening dialogs',async()=>{
    const h=component(graph(),{transferConfirmedLibraryRegister:async()=>{throw Error('Confirm the current service before transfer');}});await flush();const before=copy(h.current);await h.click('Transfer to Firestopping Schedule');assert.deepEqual(h.current,before);assert.equal(h.calls.asks.length,0);assert.equal(h.calls.confirmations.length,0);assert.match(h.calls.notifications.at(-1).text,/Confirm the current service/);assert.equal(h.calls.notifications.at(-1).error,true);h.controller.destroy();
  });
  await check('Item Details retains Discard without an inspected record and Delete uses the accessible trash icon',async()=>{
    const h=component(servicePlanGraph(),{scope:()=>'service_plans',inspectorContainer:true});await flush();const discard=h.button('Discard unfinished physical edits'),original=copy(h.current.physical);
    assert.equal(discard.parentElement.className,'takeoff-physical-inspector-actions');assert.equal(discard.disabled,false);
    const location=h.input('Location for Wall A');location.value='Unfinished table value';location.emit('input');assert.equal(h.controller.inspectedId(),null);await h.click('Discard unfinished physical edits');assert.equal(h.controller.hasUnfinishedChanges(),false);assert.deepEqual(h.current.physical,original);assert.equal(h.button('Discard unfinished physical edits'),discard);
    await h.controller.select(uuid(5));const remove=h.button('Delete draft record');assert.equal(remove.parentElement.className,'takeoff-physical-inspector-actions');assert.equal(remove.parentElement.children[1],discard);assert.equal(remove.textContent,'');assert.equal(remove.title,'Delete draft record');assert.equal(remove.children[0].tagName,'SVG');assert.equal(remove.children[0].attributes['aria-hidden'],'true');assert.ok(remove.children[0].children[0].attributes.d.includes('M3 6h18'));
    await h.controller.select(uuid(1),true);assert.equal(h.controller.inspectedId(),null);assert.equal(h.button('Discard unfinished physical edits'),discard);assert.equal(discard.parentElement.className,'takeoff-physical-inspector-actions');
    await h.controller.clearSelection();const deleted=copy(h.current);deleted.physical.services[0].deleted=true;h.controller.render(deleted);await h.controller.select(uuid(5));assert.equal(h.button('Discard unfinished physical edits'),discard);assert.ok(!h.all().some(control=>control.attributes['aria-label']==='Delete draft record'));h.controller.destroy();
  });
  await check('Delete and Discard follow the final editable field without Notes while Visibility stays beside Add',async()=>{
    for(const [value,scope,ids] of [[graph(),'defect_reports',[2,1,5]],[servicePlanGraph(),'service_plans',[1,5]]]){
      const owner=scope==='service_plans'?value.barriers[0]:value.defects[0];owner.marker={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[10,20]};
      const h=component(value,{scope:()=>scope,inspectorContainer:true});await flush();
      for(const id of ids){await h.controller.select(uuid(id));const actions=h.button('Delete draft record').parentElement,siblings=actions.parentElement.children;
        assert.ok(!h.all().some(control=>control.attributes['aria-label']==='Notes'));assert.equal(siblings[siblings.indexOf(actions)-1].className,'field');assert.equal(actions.children[1],h.button('Discard unfinished physical edits'));assert.equal(h.button('Visibility').parentElement,h.button('Add').parentElement.parentElement);assert.ok(!actions.children.includes(h.button('Visibility')));
      }
      h.controller.destroy();
    }
  });
  await check('Undo flushes pending fields once, locks concurrent actions and preserves toolbar focus and record selection',async()=>{
    const pending=defer(),seen=[];let h;h=component(graph(),{undo:async()=>{seen.push(copy(h.current));await pending.promise;Object.assign(h.current,copy(before));return {snapshot:copy(h.current)};}});await flush();const before=copy(h.current);await h.controller.select(uuid(5));
    const notes=h.editInput(),undo=h.button('Undo last edit'),changed=h.calls.changed;notes.focus();notes.value='Oversized';notes.emit('input');undo.emit('pointerdown');undo.focus();undo.emit('click');await flush();
    assert.equal(seen.length,1);assert.equal(seen[0].physical.services[0].fields.size,'Oversized');assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.equal(undo.disabled,true);assert.equal(h.editInput().disabled,true);assert.equal(h.controller.hasUnfinishedChanges(),true);
    undo.emit('click');await flush();assert.equal(seen.length,1);pending.resolve();await flush();assert.deepEqual(h.current,before);assert.deepEqual(h.controller.selection(),[uuid(5)]);assert.equal(h.dom.container.ownerDocument.activeElement,undo);assert.equal(undo.disabled,false);assert.equal(h.controller.hasUnfinishedChanges(),false);assert.ok(h.calls.changed>changed);assert.equal(h.calls.asks.length,0);assert.equal(h.calls.confirmations.length,0);h.controller.destroy();
  });
  await check('Undo validation failures preserve unfinished input and do not call undo',async()=>{
    let undone=0;const h=component(graph(),{undo:async()=>{undone++;throw Error('Must not run');}});await flush();await h.controller.select(uuid(5));const quantity=h.input('Explicit service quantity'),before=copy(h.current);quantity.value='-1';quantity.emit('input');h.button('Undo last edit').emit('pointerdown');await h.click('Undo last edit');
    assert.equal(undone,0);assert.deepEqual(h.current,before);assert.equal(quantity.value,'-1');assert.equal(h.controller.hasUnfinishedChanges(),true);assert.equal(h.calls.notifications.at(-1).error,true);h.controller.destroy();
  });
  await check('Undo failures release busy state, reject late replies from another project and allow returning to an empty draft',async()=>{
    const h=component(graph(),{undo:async()=>{throw Error('Nothing to undo');}});await flush();const before=copy(h.current);await h.click('Undo last edit');assert.deepEqual(h.current,before);assert.equal(h.button('Undo last edit').disabled,false);assert.equal(h.controller.hasUnfinishedChanges(),false);assert.match(h.calls.notifications.at(-1).text,/Nothing to undo/);
    const pending=defer();h.bridge.undo=()=>pending.promise;h.button('Undo last edit').emit('click');await flush();const next=copy(h.current);next.project_id=uuid(501);next.physical.services[0].fields.label='New project pipe';h.controller.render(next);pending.resolve({snapshot:copy(before)});await flush();assert.ok(h.dom.container.textContent.includes('New project pipe'));assert.deepEqual(h.controller.selection(),[]);assert.match(h.calls.notifications.at(-1).text,/current workspace has been preserved/);h.controller.destroy();
    const empty=component();await flush();await empty.controller.select(uuid(5));empty.bridge.undo=async()=>({snapshot:{...copy(empty.current),physical:null}});await empty.click('Undo last edit');assert.deepEqual(empty.controller.selection(),[]);assert.equal(empty.controller.inspectedId(),null);assert.equal(empty.calls.notifications.length,0);empty.controller.destroy();
    const unavailable=component(graph(),{undo:undefined});await flush();assert.equal(unavailable.button('Undo last edit').disabled,true);unavailable.controller.destroy();
  });
  await check('Select-all spans collapsed pages, excludes deleted and ancestor-context rows, and preserves other selections',async()=>{
    const value=graph();value.services=Array.from({length:205},(_,index)=>make(100+index,{service:index<2?'Needle':'Other'},{display_id:`S-${String(index+1).padStart(4,'0')}`,barrier_id:uuid(1),quantity:1}));value.services[204].deleted=true;value.services[204].deleted_at_revision=1;
    let selected=[];const h=component(value,{viewChanged:(_visible,ids)=>selected=ids,confirm:async()=>false});await flush();await h.click('Collapse D-0001');let header=h.input('Select all matching physical records');header.checked=true;header.emit('change');await flush();assert.equal(selected.length,207);assert.ok(!selected.includes(uuid(304)));assert.equal(h.input('Select all matching physical records').checked,true);
    await h.click('Delete selected records');assert.deepEqual(h.calls.previews[0],[{op:'delete',entity_id:uuid(2),cascade:true}]);assert.equal(h.calls.applied.length,0);
    const filter=h.input('Filter physical hierarchy');filter.value='Needle';filter.emit('input');await flush();header=h.input('Select all matching physical records');assert.equal(header.checked,true);header.checked=false;header.emit('change');await flush();assert.equal(selected.length,205);assert.ok(selected.includes(uuid(2)));assert.ok(!selected.includes(uuid(100)));assert.ok(!selected.includes(uuid(101)));
    await h.controller.clearSelection();header=h.input('Select all matching physical records');header.checked=true;header.emit('change');await flush();assert.deepEqual(selected,[uuid(100),uuid(101)]);await h.select(100);assert.equal(h.input('Select all matching physical records').indeterminate,true);h.controller.destroy();
  });
  await check('Filtered selection toggles across pages and preserves records outside the filter',async()=>{
    const value=graph();value.services=Array.from({length:205},(_,index)=>make(100+index,{service:index<203?'Needle':'Other'},{display_id:`S-${index+1}`,barrier_id:uuid(1),quantity:1}));value.services[202].deleted=true;
    const h=component(value);await flush();await h.controller.select(uuid(303));const filter=h.input('Filter physical hierarchy');filter.value='Needle';filter.emit('input');await flush();
    await h.click('Select filtered records');assert.equal(h.controller.selection().length,203);assert.equal(h.button('Select filtered records').attributes['aria-pressed'],'true');assert.ok(!h.controller.selection().includes(uuid(302)));assert.ok(!h.all().some(node=>node.attributes['aria-label']==='Clear physical selection'));
    await h.click('Select filtered records');assert.deepEqual(h.controller.selection(),[uuid(303)]);assert.equal(h.button('Select filtered records').attributes['aria-pressed'],'false');h.controller.destroy();
  });
  await check('Drawing appearance precedes Item Details and hierarchy navigation',async()=>{
    const h=component(graph(),{renderDrawingAppearance:(container)=>{const marker=container.ownerDocument.createElement('div');marker.textContent='Marker Settings';container.append(marker);}});await flush();await h.controller.select(uuid(1));const inspector=h.all().find(node=>node.tagName==='ASIDE');assert.equal(inspector.children[0].textContent,'Marker Settings');assert.equal(inspector.children[1].textContent,'Item Details');h.controller.destroy();
  });
  await check('Physical Visibility targets the nearest current callout and retains pending inspector and table inputs',async()=>{
    for(const scope of ['defect_reports','service_plans'])for(const editor of ['inspector','table']){
      const value=scope==='service_plans'?servicePlanGraph():graph(),owner=scope==='service_plans'?value.barriers[0]:value.defects[0],reference={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[100,200]},views=[];owner[scope==='service_plans'?'marker':'annotation']=reference;
      const h=component(value,{scope:()=>scope,viewChanged:(visible,selected,hidden)=>views.push({visible,selected,hidden}),drawingOwner:id=>id===uuid(5)?owner.id:null});await flush();await h.controller.select(uuid(5));const before=copy(h.current),control=h.input(editor==='inspector'?'Service Size (mm)':'Service quantity for Pipe');control.focus();control.value=editor==='inspector'?'Keep this pending note':'-1';control.emit('input');
      const button=h.button('Visibility');assert.equal(button.attributes['aria-pressed'],'false');assert.equal(button.title,`Hide callout ${owner.display_id}`);assert.equal(button.children[0].src,'/icons/takeoff-visibility.png');assert.equal(button.children[0].width,24);assert.equal(button.children[0].height,24);assert.ok(button.className.includes('icon-only'));assert.ok(button.className.includes('takeoff-current-visibility'));
      await h.click('Visibility');assert.deepEqual(views.at(-1).hidden,[owner.id]);assert.deepEqual(views.at(-1).selected,[uuid(5)]);assert.equal(button.attributes['aria-pressed'],'true');assert.equal(button.title,`Show callout ${owner.display_id}`);assert.equal(h.input(editor==='inspector'?'Service Size (mm)':'Service quantity for Pipe'),control);assert.ok(h.dom.container.contains(control));assert.equal(control.value,editor==='inspector'?'Keep this pending note':'-1');assert.equal(h.controller.hasUnfinishedChanges(),true);assert.equal(h.controller.inspectedId(),uuid(5));assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);assert.deepEqual(h.current,before);
      const hide=h.all().find(element=>element.dataset.physicalHide===owner.id);assert.equal(hide.checked,true);await h.click('Visibility');assert.deepEqual(views.at(-1).hidden,[]);assert.equal(hide.checked,false);assert.equal(button.attributes['aria-pressed'],'false');assert.deepEqual(h.current,before);h.controller.destroy();
    }
  });
  await check('Physical Visibility remains view-only on legacy records and rejects missing, unrelated or replaced source owners',async()=>{
    const value=legacyGraph();value.barriers[0].marker={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[100,200]};const views=[],h=component(value,{viewChanged:(_visible,_selected,hidden)=>views.push(hidden)});await flush();await h.controller.select(uuid(5));const before=copy(h.current);assert.equal(h.button('Visibility').disabled,false);await h.click('Visibility');assert.deepEqual(views.at(-1),[uuid(1)]);assert.deepEqual(h.current,before);assert.equal(h.calls.previews.length,0);h.controller.destroy();
    const owner=graph();owner.defects[0].annotation={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[100,200]};const replacement=component(owner,{drawingOwner:()=>uuid(2)});await flush();await replacement.controller.select(uuid(5));const stale=replacement.button('Visibility'),next=copy(replacement.current);next.project_id=uuid(500);next.physical.project_id=uuid(500);replacement.controller.render(next);stale.emit('click');await flush();assert.ok(replacement.calls.notifications.at(-1).text.includes('current physical item'));await replacement.controller.select(uuid(5));assert.equal(replacement.button('Visibility').attributes['aria-pressed'],'false');assert.equal(replacement.calls.previews.length,0);replacement.controller.destroy();
    for(const drawingOwner of [()=>null,()=>uuid(4)]){const noOwner=component(graph(),{drawingOwner});await flush();await noOwner.controller.select(uuid(5));assert.ok(!noOwner.all().some(element=>element.attributes['aria-label']==='Visibility'));noOwner.controller.destroy();}
  });
  await check('Bulk deletion deduplicates fully selected subtrees and requires explicit consent for additional descendants',async()=>{
    const value=graph(),index=physical.indexGraph(value),all=[...index.values()],plan=physical.deletionPlan(all,index);
    assert.deepEqual(plan.commands,[{op:'delete',entity_id:uuid(2),cascade:true}]);assert.deepEqual(plan.additional,[]);
    const parent=[index.get(uuid(1)),index.get(uuid(5))];assert.deepEqual(physical.deletionPlan(parent,index).additional.map(entry=>entry.entity.id),[uuid(6)]);assert.deepEqual(physical.deletionPlan(parent,index).commands,[]);assert.deepEqual(physical.deletionPlan(parent,index,true).commands,[{op:'delete',entity_id:uuid(1),cascade:true}]);
    const h=component(value);await flush();await h.select(1);h.answers.push({scope:'only'});await h.click('Delete selected records');assert.equal(h.calls.previews.length,0);assert.ok(h.calls.notifications.at(-1).text.includes('No records have been deleted'));
    h.answers.push({scope:'cascade'});await h.click('Delete selected records');assert.deepEqual(h.calls.previews[0],[{op:'delete',entity_id:uuid(1),cascade:true}]);assert.ok(h.calls.asks.at(-1).text.includes('2 unselected active descendants'));assert.equal(h.calls.confirmations.at(-1).title,'Review recoverable deletion');h.controller.destroy();
    const cancel=component(value,{confirm:async()=>false});await flush();await cancel.select(5);await cancel.select(6);await cancel.click('Delete selected records');assert.deepEqual(cancel.calls.previews[0],[{op:'delete',entity_id:uuid(5),cascade:false},{op:'delete',entity_id:uuid(6),cascade:false}]);assert.equal(cancel.calls.applied.length,0);assert.deepEqual(cancel.current.physical,value);cancel.controller.destroy();
  });
  await check('Bulk deletion enforces the backend command limit without partially deleting independent selections',()=>{
    const value=graph();value.services=Array.from({length:101},(_,n)=>make(100+n,{}, {display_id:`S-${n+1}`,barrier_id:uuid(1),quantity:1}));const index=physical.indexGraph(value),leaves=value.services.map(entity=>index.get(entity.id));
    assert.throws(()=>physical.deletionPlan(leaves,index),/at most 100 independent/);assert.equal(physical.deletionPlan(leaves.slice(0,100),index).commands.length,100);
    const complete=[index.get(uuid(1)),...leaves];assert.deepEqual(physical.deletionPlan(complete,index).commands,[{op:'delete',entity_id:uuid(1),cascade:true}]);assert.deepEqual(physical.deletionPlan(complete.slice(0,-1),index).additional.map(entry=>entry.entity.id),[uuid(200)]);assert.deepEqual(physical.deletionPlan(complete.slice(0,-1),index).commands,[]);
  });
  await check('Save completion validates and automatically applies pending inspector values',async()=>{
    const h=component();await flush();await h.select(5);const size=h.input('Explicit service quantity'),notes=h.editInput();size.value='-1';size.emit('input');notes.value='Keep pending note';notes.emit('input');
    await assert.rejects(h.controller.completePendingEdits(),/quantity/i);assert.equal(h.calls.previews.length,0);assert.equal(size.value,'-1');assert.equal(notes.value,'Keep pending note');assert.equal(h.controller.hasUnfinishedChanges(),true);
    size.value='2';size.emit('input');await h.controller.completePendingEdits();assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.equal(h.calls.confirmations.length,0);assert.equal(h.current.physical.services[0].quantity,2);assert.equal(h.current.physical.services[0].fields.size,'Keep pending note');assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
  });
  await check('Routine inspector and table edits need no confirmation while failed validation preserves unfinished input',async()=>{
    for(const mode of ['inspector','table']){
      const h=component(servicePlanGraph(),{scope:()=>'service_plans',confirm:async()=>false});await flush();if(mode==='inspector')await h.select(1);const control=h.input(mode==='inspector'?'Location':'Location for Wall A');control.value='Unsaved value';control.emit('input');
      await h.controller.completePendingEdits();assert.equal(h.calls.applied.length,1);assert.equal(h.calls.confirmations.length,0);assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
    }
    const h=component(servicePlanGraph(),{scope:()=>'service_plans',preview:async()=>{throw new Error('Preview unavailable');}});await flush();await h.select(1);const notes=h.editInput();notes.value='Keep on outage';notes.emit('input');await assert.rejects(h.controller.completePendingEdits(),/Preview unavailable/);assert.equal(notes.value,'Keep on outage');assert.equal(h.controller.hasUnfinishedChanges(),true);h.controller.destroy();
  });
  await check('Save completion rejects stale or unrelated physical pending controls before applying',async()=>{
    const h=component(servicePlanGraph(),{scope:()=>'service_plans'});await flush();await h.select(1);const notes=h.editInput();notes.value='Retain stale note';notes.emit('input');const next=copy(h.current);next.physical.revision++;next.physical.barriers[0].revision++;h.controller.render(next);await assert.rejects(h.controller.completePendingEdits(),/draft changed/);assert.equal(h.calls.applied.length,0);assert.equal(notes.value,'Retain stale note');h.controller.destroy();
    const separate=component(servicePlanGraph(),{scope:()=>'service_plans'});await flush();await separate.select(1);for(const label of ['Barrier type','Location for Wall A']){const control=separate.input(label);control.value='Oversized';control.emit('input');}await assert.rejects(separate.controller.completePendingEdits(),/separate physical field edits/);assert.equal(separate.calls.previews.length,0);assert.equal(separate.controller.hasUnfinishedChanges(),true);separate.controller.destroy();
  });
  await check('A replacement project with the same entity IDs cannot receive a save started in the old inspector',async()=>{
    const h=component();await flush();await h.select(1);const notes=h.editInput();notes.value='Oversized';notes.emit('input');
    const saving=h.controller.completePendingEdits(),replacement=copy(h.current);replacement.project_id=uuid(500);replacement.physical.project_id=uuid(500);replacement.physical.id=uuid(501);h.controller.render(replacement);
    await assert.rejects(saving,/draft changed/);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);assert.ok(!h.all().some(control=>control.tagName!=='OPTION'&&control.dataset.physicalField==='barrier_type'&&control.value==='Oversized'));h.controller.destroy();
  });
  await check('Barrier and service forms share catalogue dropdowns in creation, inspector and register',async()=>{
    const value=graph();Object.assign(value.barriers[0].fields,{barrier_type:'Core hole',orientation:'Vertical'});Object.assign(value.services[0].fields,{service:'HVAC & Mechanical',service_type:'Copper pipe'});
    const h=component(value);await flush();
    await h.click('Add barrier to D-0001');const barrier=h.calls.asks.at(-1).definitions;
    assert.ok(!barrier.some(([key])=>['label','thickness_mm'].includes(key)));
    assert.deepEqual(definitionOptions(barrier.find(([key])=>key==='barrier_type')),['Core hole','Oversized core hole']);
    for(const key of ['substrate','orientation'])assert.deepEqual(definitionOptions(barrier.find(([name])=>name===key)),fieldChoices[key]);
    await h.click('Add service to B-0001');const service=h.calls.asks.at(-1).definitions;
    assert.ok(!service.some(([key])=>key==='label'));assert.equal(service.find(([key])=>key==='service')[1],'Category');assert.equal(service.find(([key])=>key==='size')[1],'Service Size (mm)');
    assert.equal(service.findIndex(([key])=>key==='quantity'),service.findIndex(([key])=>key==='service_type')+1);
    for(const key of ['service','service_type'])assert.deepEqual(definitionOptions(service.find(([name])=>name===key)),fieldChoices[key]);
    await h.select(1);
    for(const [label,choices] of [['Barrier type',['Core hole','Oversized core hole']],['Substrate',fieldChoices.substrate],['Substrate orientation',fieldChoices.orientation]]){const control=h.input(label);assert.equal(control.tagName,'SELECT');assert.deepEqual(optionsOf(control),choices);}
    for(const label of ['Barrier label','Thickness (mm)'])assert.ok(!h.all().some(control=>control.attributes['aria-label']===label));
    for(const [label,choices] of [['Substrate for Wall A',fieldChoices.substrate],['Substrate orientation for Wall A',fieldChoices.orientation]]){const control=h.input(label);assert.equal(control.tagName,'SELECT');assert.deepEqual(optionsOf(control),choices);}
    await h.controller.clearSelection();await h.select(5);
    for(const [label,choices] of [['Category',fieldChoices.service],['Service type',fieldChoices.service_type],['Category for Pipe',fieldChoices.service],['Service type for Pipe',fieldChoices.service_type]]){const control=h.input(label);assert.equal(control.tagName,'SELECT');assert.deepEqual(optionsOf(control),choices);}
    const inspector=h.all().find(control=>control.tagName==='ASIDE'),controls=h.dom.all(inspector).filter(control=>['INPUT','SELECT','TEXTAREA'].includes(control.tagName));
    assert.equal(controls.findIndex(control=>control.name==='quantity'),controls.findIndex(control=>control.name==='service_type')+1);assert.equal(h.input('Service Size (mm)').value,'25 mm');assert.ok(!h.all().some(control=>control.attributes['aria-label']==='Service label'));
    h.controller.destroy();
  });
  await check('Canonical grouped choices and automatic orientation preserve quantities, IDs and retained facts',async()=>{
    const choices={...copy(fieldChoices),substrate:['Concrete/masonry wall','Concrete/masonry floor','Plasterboard ceiling'],option_details:{substrate:[{value:'Concrete/masonry wall',label:'Concrete/masonry wall',group:'Walls'},{value:'Concrete/masonry floor',label:'Concrete/masonry floor',group:'Floors'},{value:'Plasterboard ceiling',label:'Plasterboard ceiling',group:'Ceilings'}],service_type:[{value:'Copper pipe',label:'Copper pipe',group:'Unlagged Pipes'},{value:'Cable bundle',label:'Cable bundle',group:'Cables'}]}};
    const h=component(graph(),{fieldOptions:async()=>choices});await flush();await h.select(1);
    const substrate=h.input('Substrate');assert.deepEqual(optionsOf(substrate).filter(value=>value!=='Concrete'),choices.substrate);assert.deepEqual(substrate.children.filter(child=>child.tagName==='OPTGROUP').map(group=>group.attributes.label),['Walls','Floors','Ceilings']);
    const before=copy(h.current.physical);substrate.value='Concrete/masonry floor';substrate.emit('change');await flush();await h.controller.completePendingEdits();
    assert.equal(h.current.physical.barriers[0].fields.orientation,'Horizontal');assert.equal(h.current.physical.barriers[0].id,before.barriers[0].id);assert.deepEqual(h.current.physical.services,before.services);
    for(const [value,orientation] of [['Hebel wall','Vertical'],['CLT floor','Horizontal'],['Plasterboard ceiling','Horizontal']]){
      assert.equal(physical.fieldsFromValues('barrier',{substrate:value,orientation:'retained contrary orientation'},{},'service_plans').orientation,orientation);
      assert.equal(physical.changedFields(physical.indexGraph(graph()).get(uuid(1)),'substrate',value).fields.orientation,orientation);
    }
    assert.equal(physical.fieldsFromValues('barrier',{substrate:'Historic board',orientation:'Historic orientation'},{}).orientation,'Historic orientation');h.controller.destroy();
  });
  await check('A refreshed or empty Technical Library facet keeps retained values and leaves other draft fields usable', async () => {
    const choices = {...copy(fieldChoices), substrate: []};
    let revision = 0;
    const h = component(graph(), {fieldOptionsRevision: () => revision, fieldOptions: async () => copy(choices)});
    await flush(); await h.select(1);
    assert.deepEqual(optionsOf(h.input('Substrate')), ['Concrete']);
    assert.equal(h.input('Substrate orientation').disabled, false);
    choices.substrate.push('CLT floor'); ++revision;
    h.controller.render(copy(h.current)); await flush();
    assert.deepEqual(optionsOf(h.input('Substrate')), ['CLT floor', 'Concrete']);
    assert.equal(h.current.physical.barriers[0].fields.substrate, 'Concrete');
    h.controller.destroy();
  });
  await check('Hidden labels and barrier thickness survive visible-field edits and old dropdown values remain explicit',async()=>{
    const value=graph();Object.assign(value.barriers[0].fields,{thickness_mm:175,substrate:' Historic substrate ',orientation:'Historic orientation',barrier_type:'Historic barrier',future_property:'retained barrier data',location:'Retained old child location'});Object.assign(value.services[0].fields,{service:'Historic category',service_type:'Historic type',future_property:'retained service data'});
    const barrierBefore=copy(value.barriers[0].fields),serviceBefore=copy(value.services[0].fields);
    const h=component(value);await flush();await h.select(1);
    for(const [label,retained] of [['Barrier type','Historic barrier'],['Substrate',' Historic substrate '],['Substrate orientation','Historic orientation']]){const control=h.input(label);assert.equal(control.value,retained);assert.ok(optionsOf(control).includes(retained));assert.ok(control.children.some(option=>option.value===retained&&option.textContent.includes('retained')));}
    assert.ok(!h.all().some(node=>node.attributes['aria-label']==='Location'));const notes=h.editInput();notes.value='Oversized';notes.emit('input');await h.controller.completePendingEdits();
    assert.deepEqual(h.current.physical.barriers[0].fields,{...barrierBefore,barrier_type:'Oversized'});assert.equal(h.current.physical.barriers[0].defect_id,uuid(2));
    await h.controller.clearSelection();await h.select(5);for(const [label,retained] of [['Category','Historic category'],['Service type','Historic type']]){const control=h.input(label);assert.equal(control.value,retained);assert.ok(optionsOf(control).includes(retained));}
    const size=h.input('Service Size (mm)');size.value='32';size.emit('input');await h.controller.completePendingEdits();
    assert.deepEqual(h.current.physical.services[0].fields,{...serviceBefore,size:'32'});assert.equal(h.current.physical.services[0].quantity,1);assert.equal(h.current.physical.services[0].barrier_id,uuid(1));
    const retained=physical.fieldsFromValues('barrier',{location:'',notes:''},barrierBefore);assert.equal(retained.label,'Wall A');assert.equal(retained.thickness_mm,175);assert.equal(retained.future_property,'retained barrier data');assert.equal(retained.location,'Retained old child location');
    h.controller.destroy();
  });
  await check('Delayed catalogue choices preserve unfinished text and a failed load can retry before creation',async()=>{
    const held=defer(),h=component(graph(),{fieldOptions:()=>held.promise});await flush();await h.select(1);
    const notes=h.editInput(),substrate=h.input('Substrate');assert.equal(substrate.disabled,true);notes.value='Oversized';notes.emit('input');
    held.resolve(copy(fieldChoices));await flush();assert.equal(h.editInput(),notes);assert.equal(notes.value,'Oversized');assert.equal(h.controller.hasUnfinishedChanges(),true);assert.equal(substrate.disabled,false);assert.deepEqual(optionsOf(substrate),fieldChoices.substrate);assert.equal(h.calls.previews.length,0);h.controller.destroy();
    let attempts=0;const retry=component(graph(),{fieldOptions:async()=>{if(++attempts===1)throw new Error('Temporary catalogue outage');return copy(fieldChoices);}});await flush();assert.ok(retry.calls.notifications.some(notice=>notice.error&&notice.text.includes('Temporary catalogue outage')));
    await retry.click('Add barrier to D-0001');assert.equal(attempts,2);assert.deepEqual(definitionOptions(retry.calls.asks.at(-1).definitions.find(([key])=>key==='substrate')),fieldChoices.substrate);assert.equal(retry.calls.previews.length,0);retry.controller.destroy();
  });
  await check('Bulk service changes use the same typed catalogue values and preserve hidden labels and relationships',async()=>{
    const h=component(),before=copy(h.current.physical.services);await flush();await h.select(5);await h.select(6);assert.ok(!optionsOf(h.input('Bulk physical edit field')).includes('label'));h.input('Bulk physical edit field').value='service_type';h.input('Bulk physical edit value').value='Custom library service';await h.click('Apply to selected');assert.equal(h.calls.asks.length,0);
    for(const [index,service] of h.current.physical.services.entries()){assert.deepEqual(service.fields,{...before[index].fields,service_type:'Custom library service'});assert.equal(service.barrier_id,before[index].barrier_id);assert.equal(service.quantity,before[index].quantity);}h.controller.destroy();
  });
  await check('Bulk field replacement preserves unrelated facts and every parent while counting unchanged entries explicitly',()=>{
    const index=physical.indexGraph(graph()),entries=[index.get(uuid(5)),index.get(uuid(6))],original=copy(entries),batch=physical.bulkCommands(entries,'size','25 mm');
    assert.equal(batch.commands.length,1);assert.deepEqual(batch.unchanged,[uuid(5)]);assert.equal(batch.commands[0].entity_id,uuid(6));assert.equal(batch.commands[0].changes.fields.service,'Cable bundle');assert.equal(batch.commands[0].changes.fields.size,'25 mm');assert.equal(batch.commands[0].changes.opening_id,undefined);assert.deepEqual(entries,original);
    assert.throws(()=>physical.bulkCommands([index.get(uuid(1)),index.get(uuid(5))],'label','Same'),/one entity type/);assert.throws(()=>physical.bulkCommands(Array(101).fill(entries[0]),'label','Same'),/at most 100/);
    const clear=physical.bulkCommands(entries,'size','');assert.equal(clear.commands[0].changes.fields.size,undefined);assert.equal(clear.commands[0].changes.fields.service,'Copper pipe');
  });
  await check('Image associations bind exact bytes, source and occurrence without changing object identity or count',()=>{
    const image={id:uuid(70),occurrence_id:uuid(71),sha256:'a'.repeat(64),document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,region:[[1,2],[3,2],[3,4],[1,4]],name:'Source image'},original=copy(image);
    const association=physical.imageEvidence(image,'Copper shown here','service');assert.equal(association.image_id,image.id);assert.equal(association.image_sha256,image.sha256);assert.equal(association.occurrence_id,image.occurrence_id);assert.deepEqual(association.fields,['service']);assert.deepEqual(image,original);assert.equal(association.quantity,undefined);assert.equal(association.id,undefined);
    association.region[0][0]=999;assert.deepEqual(image,original);assert.equal(physical.imageEvidence({...image,issues:['Appearance unverified']}).image_sha256,image.sha256);assert.throws(()=>physical.imageEvidence({...image,association_available:false}),/verified source rendition/);assert.throws(()=>physical.imageEvidence({...image,document_sha256:'x'}),/exact source/);
  });
  await check('Preview displays exact ID/relationship counts, change values and explicit unapproved draft authority',()=>{
    const index=physical.indexGraph(graph()),preview={preview_id:'opaque',affected_ids:[uuid(3),uuid(5),uuid(6)],changed_ids:[uuid(3)],relationships:[{id:uuid(1),kind:'barrier',display_id:'B-0001',parent_before:uuid(2),parent_after:uuid(20),deleted_before:false,deleted_after:false}]};
    const text=physical.previewText(preview,index);for(const value of ['3 affected','1 changed','D-0001',uuid(20),'unapproved draft','Undo restores'])assert.ok(text.includes(value),value);
    const change=physical.commandText([{op:'update',entity_id:uuid(5),changes:{quantity:4,fields:{label:'Pipe',service:'Copper pipe'}}}],index);assert.ok(change.includes('quantity: 1 → 4'));assert.ok(change.includes('25 mm → unknown'));assert.throws(()=>physical.previewText({...preview,preview_id:null},index),/complete/);
  });
  await check('Mounted register leads with three serial ID columns, contextual creation and no Opening fields',async()=>{
    const h=component();await flush();const text=h.dom.container.textContent;
    for(const phrase of ['Defect ID','Barrier ID','Service ID','0 services','Unapproved draft'])assert.ok(text.includes(phrase),phrase);
    assert.ok(!text.includes('UNAPPROVED DRAFT. These are recorded physical assertions'));
    assert.deepEqual(h.all().filter(element=>element.tagName==='TH').slice(0,7).map(element=>element.textContent),['Select','Hide','View/Edit','Defect ID','Barrier ID','Service ID','Status']);
    assert.ok(!text.includes('Opening'));assert.ok(!h.all().some(element=>element.tagName==='BUTTON'&&['Add barrier','Add service','Add opening'].includes(element.textContent)));
    assert.equal(h.button('Add barrier to D-0001').textContent,'+');assert.equal(h.button('Add service to B-0001').textContent,'+');
    assert.ok(!text.includes(uuid(1)));assert.ok(text.includes('B-0001'));
    assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();assert.equal(h.dom.container.children.length,0);
  });
  await check('Manual create retains explicit parent IDs; invalid service quantity cannot reach preview or apply',async()=>{
    const h=component();await flush();await h.select(4);h.answers.push({label:'Unknown service',quantity:'',uncertainty_state:'missing',uncertainty_note:'Quantity not evidenced'});await h.click('Add service to B-0002');assert.equal(h.calls.previews.length,0);assert.ok(h.calls.notifications.at(-1).text.includes('explicit positive'));
    h.answers.push({label:'Pipe 2',service:'Copper',quantity:2,uncertainty_state:'human_review_required',uncertainty_note:''});await h.click('Add service to B-0002');
    const command=h.calls.previews[0][0];assert.equal(command.op,'create');assert.equal(command.kind,'service');assert.equal(command.entity.barrier_id,uuid(4));assert.equal(command.entity.quantity,2);assert.deepEqual(command.entity.evidence,[]);assert.equal(command.entity.confirmation,undefined);assert.equal(h.calls.applied[0],'opaque-preview');assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
  });
  await check('New projects create root defects and display the server-assigned ID in the preview and row',async()=>{
    const h=component(null);await flush();h.answers.push({label:'First defect',uncertainty_state:'not_assessed'});await h.click('Add defect');
    const command=h.calls.previews[0][0];assert.equal(command.kind,'defect');assert.equal(command.entity.defect_id,undefined);assert.equal(command.entity.barrier_id,undefined);assert.equal(command.entity.display_id,undefined);
    assert.equal(h.current.physical.version,2);assert.equal(h.current.physical.defects[0].display_id,'D-0001');assert.ok(h.calls.confirmations[0].text.includes('D-0001'));assert.ok(!h.calls.confirmations[0].text.includes(command.entity.id));
    assert.equal(h.button('D-0001').className,'takeoff-row-link');assert.equal(h.calls.asks.length,1);h.controller.destroy();
  });
  await check('Row child buttons bind the clicked defect and barrier even when another row is selected',async()=>{
    const h=component();await flush();await h.select(6);h.answers.push({label:'Second wall',uncertainty_state:'not_assessed'});await h.click('Add barrier to D-0001');
    const barrier=h.calls.previews[0][0];assert.equal(barrier.kind,'barrier');assert.equal(barrier.entity.defect_id,uuid(2));assert.equal(barrier.entity.display_id,undefined);assert.equal(h.current.physical.barriers.at(-1).display_id,'B-0003');
    await h.controller.clearSelection();await h.select(4);h.answers.push({label:'Another pipe',quantity:1,uncertainty_state:'not_assessed'});await h.click('Add service to B-0001');
    const service=h.calls.previews[1][0];assert.equal(service.entity.barrier_id,uuid(1));assert.equal(h.current.physical.services.at(-1).display_id,'S-0003');assert.equal(h.calls.asks.length,2);assert.ok(h.calls.asks[1].text.includes('Parent ID: B-0001'));h.controller.destroy();
  });
  await check('Serial IDs survive label changes and reparented snapshots and remain searchable',async()=>{
    const value=graph();value.defects.push(make(20,{label:'Defect B'},{display_id:'D-0002'}));const originalIds=value.barriers.map(entity=>entity.display_id),h=component(value);await flush();
    const next=copy(h.current);next.physical.revision++;next.physical.barriers[0].fields.label='Renamed wall';next.physical.barriers[0].defect_id=uuid(20);h.controller.render(next);await flush();
    assert.deepEqual(next.physical.barriers.map(entity=>entity.display_id),originalIds);assert.equal(h.button('B-0001').textContent,'B-0001');
    const filter=h.input('Filter physical hierarchy');filter.value='S-0002';filter.emit('input');await flush();
    assert.deepEqual(h.all().filter(element=>element.dataset.physicalId).map(element=>element.dataset.physicalId),[uuid(20),uuid(1),uuid(6)]);assert.ok(h.dom.container.textContent.includes('D-0002'));assert.ok(h.dom.container.textContent.includes('B-0001'));h.controller.destroy();
  });
  await check('Legacy hierarchy preserves original topology and evidence as read-only while exports remain available',async()=>{
    const value=legacyGraph();value.openings[0].evidence=[{document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,note:'Legacy opening evidence'}];const original=copy(value),h=component(value);await flush();
    assert.deepEqual(physical.hierarchyRows(value).filter(row=>!row.context).map(row=>row.kind),['barrier','defect','opening','service','service','opening']);
    assert.ok(h.dom.container.textContent.includes('Legacy hierarchy — read-only'));assert.ok(h.dom.container.textContent.includes('Opening ID'));
    for(const label of ['Add defect','Delete selected records','Undo last edit'])assert.equal(h.button(label).disabled,true,label);assert.ok(!h.all().some(node=>node.attributes['aria-label']==='Bulk edit same-type records'));
    for(const label of ['Undo physical / takeoff edit','Physical / takeoff audit history'])assert.ok(!h.all().some(element=>element.tagName==='BUTTON'&&element.textContent===label));
    await h.select(3);const inspector=h.all().find(element=>element.tagName==='ASIDE');assert.deepEqual(inspector.querySelectorAll('input,select,textarea').map(control=>control.attributes['aria-label']),['Defect ID in Item Details','Barrier ID in Item Details','Service ID in Item Details']);assert.ok(inspector.textContent.includes('Opening type: Corehole'));assert.ok(!inspector.textContent.includes('Legacy opening evidence'));assert.equal(value.openings[0].evidence[0].note,'Legacy opening evidence');
    for(const label of ['Preview physical edits','Delete draft record','Change Parent','Remove source association'])assert.ok(!h.all().some(element=>element.tagName==='BUTTON'&&(element.textContent===label||element.attributes['aria-label']===label)));
    assert.equal(h.button('Discard unfinished physical edits').parentElement.parentElement,inspector);assert.equal(h.button('Discard unfinished physical edits').disabled,false);
    // Authentic pre-v2 records have a root Barrier and an intervening Opening.
    // Inspecting them must stay possible without rewriting that original topology.
    for(const [label,id] of [['Defect',2],['Barrier',1],['Service',5]]){
      const control=h.input(`${label} ID in Item Details`);assert.equal(control.disabled,false,label);assert.ok(optionsOf(control).includes(uuid(id)),label);
      control.value=uuid(id);control.emit('change');await flush();assert.deepEqual(h.controller.selection(),[uuid(id)]);
      assert.deepEqual(inspector.querySelectorAll('input,select,textarea').map(field=>field.attributes['aria-label']),['Defect ID in Item Details','Barrier ID in Item Details','Service ID in Item Details']);
      assert.deepEqual(h.current.physical,original);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);
    }
    // Even a programmatically delivered event on a disabled mutation button cannot reach the bridge.
    await h.click('Add defect');assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);assert.ok(h.calls.notifications.at(-1).text.includes('read-only'));
    assert.ok(!h.all().some(node=>node.attributes?.['aria-label']==='Export draft CSV'));assert.deepEqual(h.calls.exports,[]);assert.deepEqual(h.current.physical,original);h.controller.destroy();
  });
  await check('Legacy Barrier Item Details retains its original raw Location as read-only text',async()=>{
    const value=legacyGraph();value.barriers[0].fields.location='Original legacy location';const before=copy(value),h=component(value);await flush();await h.controller.select(uuid(1));assert.ok(h.all().some(node=>node.tagName==='P'&&node.textContent==='Location: Original legacy location'));assert.ok(!h.all().some(node=>node.attributes['aria-label']==='Location'));assert.deepEqual(h.current.physical,before);h.controller.destroy();
  });
  await check('Inherited locations follow the legacy nearest parent or modern owner without child fallback',async()=>{
    for(const value of [legacyGraph(),graph()]){
      value.barriers[0].fields.location='Barrier location';value.defects[0].fields.location='Defect location';
      const original=copy(value),h=component(value);await flush();if(value.version===2){assert.ok(h.controller.summary(uuid(1)).includes('Defect location'));assert.ok(!h.controller.summary(uuid(1)).includes('Barrier location'));}
      const locationOf=id=>{const column=h.all().filter(element=>element.tagName==='TH').findIndex(element=>element.textContent==='Location');return h.all().find(element=>element.dataset.physicalId===uuid(id)).children[column].textContent;};
      const ids=value.version===1?[3,5]:[5],nearest='Defect location';
      for(const id of ids)assert.equal(locationOf(id),nearest);
      assert.deepEqual(h.current.physical,original);
      const next=copy(h.current);delete next.physical.defects[0].fields.location;h.controller.render(next);await flush();
      for(const id of ids)assert.equal(locationOf(id),value.version===1?'Barrier location':'—');
      h.controller.destroy();
    }
  });
  await check('Inline editing validates then applies automatically without a review dialog',async()=>{
    const h=component(graph(),{confirm:async()=>false});await flush();const control=h.input('Substrate for Wall A');control.value='Masonry';control.emit('input');assert.equal(h.controller.hasUnfinishedChanges(),true);control.emit('change');await flush();
    assert.equal(h.calls.previews.length,1);assert.equal(h.calls.previews[0][0].changes.fields.substrate,'Masonry');assert.equal(h.calls.applied.length,1);assert.equal(h.calls.confirmations.length,0);assert.equal(h.input('Substrate for Wall A').value,'Masonry');assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
  });
  await check('Draft changes during preview cannot apply a stale review receipt',async()=>{
    const pending=defer(),h=component(graph(),{preview:()=>pending.promise});await flush();const control=h.input('Substrate for Wall A');control.value='Masonry';control.emit('input');control.emit('change');await flush();
    const next=copy(h.current);next.physical.revision++;h.controller.render(next);pending.resolve({preview_id:'stale',affected_ids:[uuid(1)],changed_ids:[uuid(1)],relationships:[]});await flush();assert.equal(h.calls.applied.length,0);assert.ok(h.calls.notifications.some(value=>value.text.includes('changed before review')));h.controller.destroy();
  });
  await check('Inline table edits cannot discard unrelated unfinished inspector values',async()=>{
    const h=component(servicePlanGraph(),{scope:()=>'service_plans'});await flush();await h.select(1);const inspector=h.input('Substrate');inspector.value='Unfinished masonry inspection';inspector.emit('input');const table=h.input('Location for Wall A');table.value='New location';table.emit('input');table.emit('change');await flush();
    assert.equal(h.calls.previews.length,0);assert.equal(inspector.value,'Unfinished masonry inspection');assert.equal(table.value,'New location');assert.equal(h.controller.hasUnfinishedChanges(),true);assert.ok(h.calls.notifications.at(-1).text.includes('separate physical field edits'));await h.click('Discard unfinished physical edits');assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
  });
  await check('Each later unfinished keystroke advances the project race fingerprint',async()=>{
    const h=component();await flush();await h.select(1);const notes=h.editInput(),before=h.controller.editRevision();notes.value='Oversized';notes.emit('input');const first=h.controller.editRevision();notes.value='Core hole';notes.emit('input');assert.ok(first>before);assert.ok(h.controller.editRevision()>first);assert.equal(h.controller.hasUnfinishedChanges(),true);h.controller.destroy();
  });
  await check('Overlay selection can preserve its clicked source instead of navigating to the first evidence',async()=>{
    const calls=[],value=graph();value.services[0].evidence=[{document_id:uuid(80),document_sha256:'d'.repeat(64),page:2}];const h=component(value,{selection:(ids,reference,focus)=>calls.push({ids,reference,focus})});await flush();await h.controller.select(uuid(5),false,false);assert.equal(calls.at(-1).focus,false);await h.controller.select(uuid(5));assert.equal(calls.at(-1).focus,true);assert.equal(calls.at(-1).reference.page,2);h.controller.destroy();
  });
  await check('Reparent and cascade delete use explicit server-preview commands without local topology inference',async()=>{
    const value=graph();value.defects.push(make(20,{label:'Defect B'},{display_id:'D-0002'}));const h=component(value);await flush();await h.select(1);
    h.answers.push({search:'D-0002'},{parent_id:uuid(20)});await h.click('Change Parent');assert.deepEqual(h.calls.previews[0],[{op:'reparent',entity_id:uuid(1),parent_id:uuid(20)}]);
    h.answers.push({scope:'cascade'});await h.click('Delete draft record');assert.deepEqual(h.calls.previews[1],[{op:'delete',entity_id:uuid(1),cascade:true}]);assert.ok(h.calls.asks.at(-1).text.includes('2 active descendants'));h.controller.destroy();
  });
  await check('Deleted records expose retained fields and evidence and selected restoration sends only the explicit IDs',async()=>{
    const value=graph();value.barriers[0].fields.notes='Retain original inspection';value.barriers[0].evidence=[{document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,note:'Original source'}];
    for(const collection of ['barriers','defects','services'])for(const entity of value[collection]){entity.deleted=true;entity.deleted_at_revision=1;}
    const h=component(value);await flush();const showLabel=h.all().find(element=>element.tagName==='LABEL'&&element.textContent==='Show deleted records');showLabel.children[0].checked=true;showLabel.children[0].emit('change');await flush();await h.select(1);
    assert.ok(h.dom.container.textContent.includes('Retain original inspection'));assert.ok(!h.dom.container.textContent.includes('Original source'));assert.equal(value.barriers[0].evidence[0].note,'Original source');assert.ok(!h.all().some(element=>element.tagName==='BUTTON'&&element.textContent==='Remove source association'));
    h.answers.push({mode:'selected',entity_ids:`${uuid(1)}\n${uuid(2)}`});await h.click('Restore draft record');assert.deepEqual(h.calls.previews[0],[{op:'restore',entity_id:uuid(1),mode:'selected',entity_ids:[uuid(1),uuid(2)]}]);h.controller.destroy();
  });
  await check('Unchanged inspector values avoid a no-op command and replacement projects clear selection without fetching images',async()=>{
    let count=0;const h=component(graph(),{images:async()=>{count++;return [];}});await h.select(1);await h.controller.completePendingEdits();assert.equal(h.calls.previews.length,0);
    const next=copy(h.current);next.project_id=uuid(500);h.controller.render(next);await flush();assert.equal(count,0);assert.ok(h.dom.container.textContent.includes('0 selected'));h.controller.destroy();
  });
  await check('Closing a component during automatic validation prevents application and clears unfinished state',async()=>{
    const pending=defer(),h=component(graph(),{preview:()=>pending.promise});await flush();const control=h.input('Substrate for Wall A');control.value='Masonry';control.emit('input');control.emit('change');await flush();assert.equal(h.controller.hasUnfinishedChanges(),true);h.controller.destroy();pending.resolve({preview_id:'closed',affected_ids:[],changed_ids:[],relationships:[]});await flush();assert.equal(h.calls.applied.length,0);assert.equal(h.controller.hasUnfinishedChanges(),false);assert.equal(h.dom.container.children.length,0);
  });
  await check('Removing the gallery and extract controls preserves retained source identities and never invokes image APIs',async()=>{
    const value=graph(),evidence={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,image_id:uuid(70),image_sha256:'a'.repeat(64),occurrence_id:uuid(71),note:'Retained source interpretation'};value.services[0].evidence=[evidence];
    let images=0,extracts=0;const h=component(value,{images:async()=>{images++;throw Error('Hidden gallery must not load');},extract:async()=>{extracts++;throw Error('Hidden gallery must not extract');}}),before=copy(h.current);await flush();
    for(const label of ['Extract images from selected PDF page','Refresh retained images','Retained image gallery','Retained image extraction'])assert.ok(!h.all().some(control=>control.attributes['aria-label']===label||control.textContent===label),label);
    assert.ok(!h.dom.container.textContent.includes('RETAINED SOURCE IMAGES'));await h.controller.select(uuid(5));const next=copy(h.current);next.image_extractions.push({id:uuid(91),document_id:uuid(80),pages:[2]});h.controller.render(next);await flush();
    assert.equal(images,0);assert.equal(extracts,0);assert.deepEqual(h.current,before);assert.deepEqual(h.current.physical.services[0].evidence,[evidence]);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);h.controller.destroy();
  });
  await check('Removed draft export buttons cannot invoke commercial or physical mutations',async()=>{
    const h=component();await flush();for(const label of ['Export draft CSV','Export draft XLSX','Download PDF'])assert.ok(!h.all().some(node=>node.attributes?.['aria-label']===label));assert.deepEqual(h.calls.exports,[]);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);h.controller.destroy();
  });
  await check('Service Plans starts at Barrier with no defect columns, root parents or defect create flow',async()=>{
    const value=servicePlanGraph(),original=copy(value),rows=physical.hierarchyRows(value),index=physical.indexGraph(value);
    assert.deepEqual(rows.map(row=>[row.kind,row.depth]),[['barrier',0],['service',1],['service',1],['barrier',0]]);
    assert.deepEqual(physical.hierarchyRows(value,{filter:'Cable bundle',collapsed:new Set([uuid(1)])}).map(row=>row.entity.id),[uuid(1),uuid(6)]);
    assert.deepEqual(physical.deletionPlan([...index.values()],index).commands,[{op:'delete',entity_id:uuid(1),cascade:true},{op:'delete',entity_id:uuid(4),cascade:false}]);assert.deepEqual(value,original);
    const h=component(value,{scope:()=> 'service_plans'});await flush();assert.ok(!h.all().some(node=>node.tagName==='TH'&&node.textContent==='Defect ID'));assert.ok(h.dom.container.textContent.includes('SERVICE PLANS'));
    await h.click('Add substrate');assert.equal(h.calls.asks.at(-1).title,'Create draft barrier');assert.ok(!h.calls.asks.at(-1).definitions.some(([key])=>key==='defect_id'));assert.deepEqual(definitionOptions(h.calls.asks.at(-1).definitions.find(([key])=>key==='frl')),fieldChoices.frl);
    await h.controller.select(uuid(1));assert.ok(!h.all().some(node=>node.tagName==='BUTTON'&&node.textContent==='Change Parent'));await assert.rejects(h.controller.create('defect'),/record type/);h.controller.destroy();
  });
  await check('Service Plan Barrier owns FRL through create, inspector, table and bulk with exact shared choices',async()=>{
    const h=component(null,{scope:()=> 'service_plans'});await flush();h.answers.push({location:'L03',frl:'-/120/120',substrate:'Concrete',uncertainty_state:'not_assessed'});const id=await h.controller.create('barrier');
    assert.equal(h.current.physical.version,3);assert.equal(h.current.physical.defects,undefined);const barrier=h.current.physical.barriers[0];assert.equal(barrier.id,id);assert.equal(barrier.defect_id,undefined);assert.equal(barrier.fields.frl,'-/120/120');assert.equal(h.input('FRL').tagName,'SELECT');assert.equal(h.input('FRL for B-0001').tagName,'SELECT');
    h.input('FRL').value='-/180/180';h.input('FRL').emit('input');await h.controller.completePendingEdits();assert.equal(barrier.fields.frl,'-/180/180');h.input('Bulk physical edit field').value='frl';h.input('Bulk physical edit value').value='-/90/90';await h.click('Apply to selected');assert.equal(barrier.fields.frl,'-/90/90');assert.equal(h.calls.asks.length,1);h.controller.destroy();
  });
  await check('External Item Details owns pending fields, survives option loading, and leaves the pane Close button intact',async()=>{
    const choices=defer(),h=component(servicePlanGraph(),{scope:()=> 'service_plans',inspectorContainer:true,fieldOptions:()=>choices.promise});await h.controller.select(uuid(1));
    assert.ok(!h.dom.all(h.dom.container).some(node=>node.attributes['aria-label']==='Item Details'));assert.equal(h.dom.inspectorHost.children[0],h.dom.closeButton);const notes=h.editInput();notes.value='Kept beside drawing';notes.emit('input');assert.equal(h.controller.hasUnfinishedChanges(),true);
    choices.resolve(copy(fieldChoices));await flush();assert.equal(notes.value,'Kept beside drawing');assert.deepEqual(optionsOf(h.input('FRL')),fieldChoices.frl);await h.controller.completePendingEdits();assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Kept beside drawing');assert.equal(h.controller.hasUnfinishedChanges(),false);
    const pending=defer(),preview=h.bridge.preview;h.bridge.preview=async commands=>{const result=await preview(commands);await pending.promise;return result;};const marking=h.controller.setMarker(uuid(1),{document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[10,20]});await flush();assert.equal(h.editInput().disabled,true);assert.equal(h.input('FRL').disabled,true);assert.equal(h.button('Discard unfinished physical edits').disabled,true);assert.equal(h.button('Delete draft record').disabled,true);await h.click('Discard unfinished physical edits');assert.ok(h.calls.notifications.at(-1).text.includes('Finish the current review first'));pending.resolve();await marking;assert.equal(h.editInput().disabled,false);assert.equal(h.button('Discard unfinished physical edits').disabled,false);assert.equal(h.button('Delete draft record').disabled,false);
    h.controller.destroy();assert.deepEqual(h.dom.inspectorHost.children,[h.dom.closeButton]);
  });
  await check('Count creation stays reviewed while marker movement applies automatically and flushes pending fields',async()=>{
    const marker={document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,point:[150,225]},selections=[],h=component(null,{scope:()=> 'service_plans',selection:(ids,reference,focus)=>selections.push({ids,reference,focus})});await flush();
    h.answers.push({substrate:'Concrete',frl:'-/120/120',uncertainty_state:'not_assessed'});const id=await h.controller.create('barrier',undefined,marker);assert.deepEqual(h.current.physical.barriers[0].marker,marker);assert.equal(h.calls.previews.length,1);assert.ok(h.calls.confirmations[0].text.includes('p2 · (150, 225)'));assert.equal(h.controller.selectedBarrier().id,id);assert.deepEqual(selections.at(-1),{ids:[id],reference:marker,focus:false});
    const moved={...marker,point:[300,350]};h.bridge.confirm=async()=>false;assert.equal(await h.controller.setMarker(id,moved),true);assert.deepEqual(h.current.physical.barriers[0].marker,moved);
    h.bridge.confirm=async()=>true;assert.equal(await h.controller.setMarker(id,moved),false);assert.deepEqual(h.current.physical.barriers[0].marker,moved);assert.equal(await h.controller.setMarker(id,moved),false);assert.equal(await h.controller.setMarker(id,null),true);assert.equal(h.current.physical.barriers[0].marker,null);
    const notes=h.editInput();notes.value='Pending';notes.emit('input');await h.controller.setMarker(id,marker);assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Pending');assert.deepEqual(h.current.physical.barriers[0].marker,marker);h.controller.destroy();
    const cancelled=component(null,{scope:()=> 'service_plans',confirm:async()=>false});await flush();cancelled.answers.push({substrate:'Concrete',uncertainty_state:'not_assessed'});assert.equal(await cancelled.controller.create('barrier',undefined,marker),undefined);assert.equal(cancelled.current.physical,null);assert.equal(cancelled.calls.applied.length,0);cancelled.controller.destroy();
  });
  await check('Callout summaries use the linked Barrier and active Services and refresh only from applied values',async()=>{
    const value=servicePlanGraph();Object.assign(value.barriers[0].fields,{location:'L02',orientation:'Vertical',thickness_mm:120});Object.assign(value.services[0].fields,{service:'Mechanical',service_type:'Copper pipe',width_mm:100,height_mm:80,diameter_mm:25,insulation_mm:0});value.services[1].deleted=true;
    const marker={document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,point:[150,225]};value.barriers[0].marker=marker;
    const changes=[],selections=[],h=component(value,{scope:()=> 'service_plans',selectionChanged:change=>changes.push(change),selection:(ids,reference,focus)=>selections.push({ids,reference,focus})});await flush();await h.controller.select(uuid(5));assert.equal(h.controller.selectedBarrier().id,uuid(1));assert.deepEqual(h.controller.selection(),[uuid(5)]);assert.equal(changes.at(-1).barrierId,uuid(1));assert.equal(changes.length,1);assert.deepEqual(selections.at(-1),{ids:[uuid(5)],reference:marker,focus:true});
    const summary=h.controller.summary(uuid(5));assert.equal(summary,'B-0001 · Wall A · L02 · Concrete · Vertical · 120 mm thick · FRL -/90/90\nS-0001 · 1 × · Pipe · Mechanical · Copper pipe · 25 mm · 100 x 80 mm · Ø 25 mm · Insulation 0 mm');assert.ok(!summary.includes('S-0002'));
    const type=h.input('Service type');type.value='Custom library service';type.emit('input');assert.equal(h.controller.summary(uuid(1)),summary);await h.controller.completePendingEdits();assert.ok(h.controller.summary(uuid(1)).includes('Custom library service'));assert.equal(changes.length,1);assert.equal(h.controller.summary(uuid(4)).split('\n').at(-1),'0 services');await assert.rejects(h.controller.setMarker(uuid(5),null),/active barrier/);h.controller.destroy();
    const defects=component(graph());await flush();assert.ok(defects.controller.summary(uuid(1)).includes('FRL -/120/120'));assert.ok(defects.controller.summary(uuid(1)).startsWith('D-0001'));assert.ok(defects.controller.summary(uuid(1)).includes('\nB-0001 · Wall A'));defects.controller.destroy();
  });
  await check('Item Details creates children under its selected parent after flushing its fields',async()=>{
    const h=component(servicePlanGraph(),{scope:()=> 'service_plans',inspectorContainer:true});await flush();await h.controller.select(uuid(1));assert.equal(h.button('Add service in Item Details').title,'Add service to B-0001');
    const notes=h.editInput();notes.value='Pending barrier details';notes.emit('input');await h.click('Add service in Item Details');assert.equal(h.calls.asks.length,1);assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Pending barrier details');assert.equal(h.button('Add service in Item Details').children[0].src,'/icons/takeoff-add-service.png');
    await h.controller.completePendingEdits();h.answers.push({service:'HVAC & Mechanical',service_type:'Copper pipe',quantity:2,uncertainty_state:'not_assessed'});await h.click('Add service in Item Details');const command=h.calls.previews.at(-1)[0];assert.equal(command.kind,'service');assert.equal(command.entity.barrier_id,uuid(1));assert.equal(command.entity.quantity,2);assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Pending barrier details');h.controller.destroy();
    const defect=component();await flush();await defect.controller.select(uuid(2));assert.equal(defect.button('Add barrier in Item Details').title,'Add barrier to D-0001');defect.answers.push({substrate:'Concrete',uncertainty_state:'not_assessed'});await defect.click('Add barrier in Item Details');assert.equal(defect.calls.previews.at(-1)[0].entity.defect_id,uuid(2));defect.controller.destroy();
  });
  await check('Item Details child dropdowns follow the selected Defect across pages and reject unrelated families',async()=>{
    const value=graph();value.defects.push(make(20,{label:'Other defect'},{display_id:'D-0002'}));value.barriers.push(make(21,{location:'Other location'},{display_id:'B-0003',defect_id:uuid(20)}));
    value.services=Array.from({length:105},(_,index)=>make(100+index,{service:'Mechanical'},{display_id:`S-${String(index+1).padStart(4,'0')}`,barrier_id:index===104?uuid(21):uuid(1),quantity:1}));value.services[3].deleted=true;
    const h=component(value);await flush();await h.click('Collapse D-0001');const filter=h.input('Filter physical hierarchy');filter.value='Other defect';filter.emit('input');await flush();
    const navigation=h.all().find(node=>node.attributes['aria-label']==='Item Details navigation');assert.deepEqual(navigation.children[0].children[0].children.map(node=>node.textContent),['Defect','Barrier','Service']);
    assert.deepEqual(optionsOf(h.input('Defect ID in Item Details')),[uuid(2),uuid(20)]);assert.deepEqual(optionsOf(h.input('Barrier ID in Item Details')),[]);
    assert.deepEqual(optionsOf(h.input('Service ID in Item Details')),[]);
    await h.controller.select(uuid(2));
    assert.deepEqual(optionsOf(h.input('Barrier ID in Item Details')),[uuid(1),uuid(4)]);
    assert.equal(optionsOf(h.input('Service ID in Item Details')).length,103);assert.ok(!optionsOf(h.input('Service ID in Item Details')).includes(uuid(103)));assert.ok(!optionsOf(h.input('Service ID in Item Details')).includes(uuid(204)));
    const unrelated=h.input('Service ID in Item Details');unrelated.value=uuid(204);unrelated.emit('change');await flush();assert.equal(h.controller.inspectedId(),uuid(2));
    const defect=h.input('Defect ID in Item Details');defect.value=uuid(20);defect.emit('change');await flush();
    assert.deepEqual(optionsOf(h.input('Barrier ID in Item Details')),[uuid(21)]);assert.deepEqual(optionsOf(h.input('Service ID in Item Details')),[uuid(204)]);
    assert.ok(h.all().some(node=>node.textContent==='Defect ID: D-0002'));
    const control=h.input('Service ID in Item Details');control.value=uuid(204);control.emit('change');await flush();assert.deepEqual(h.controller.selection(),[uuid(204)]);assert.equal(h.controller.inspectedId(),uuid(204));assert.equal(h.input('Defect ID in Item Details').value,'');assert.equal(h.input('Defect ID in Item Details').children[0].textContent,'View D-0002');assert.equal(h.input('Barrier ID in Item Details').children[0].textContent,'View B-0003');assert.equal(h.input('Explicit service quantity').value,1);assert.equal(h.calls.previews.length,0);
    assert.ok(!h.all().some(node=>node.tagName==='BUTTON'&&/^(Defect|Barrier):/.test(node.textContent)));h.controller.destroy();
  });
  await check('Detail navigation retains unfinished input and rejects stale dropdowns after a changed graph',async()=>{
    const h=component();await flush();await h.controller.select(uuid(1));const notes=h.editInput(),control=h.input('Service ID in Item Details');notes.value='Oversized';notes.emit('input');control.value=uuid(5);control.emit('change');await flush();
    assert.equal(control.value,'');assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Oversized');assert.deepEqual(h.controller.selection(),[uuid(5)]);assert.equal(h.controller.inspectedId(),uuid(5));assert.equal(h.calls.previews.length,1);
    await h.click('Discard unfinished physical edits');const stale=h.input('Service ID in Item Details'),next=copy(h.current);next.physical.revision++;next.physical.services[1].deleted=true;h.controller.render(next);stale.value=uuid(6);stale.emit('change');await flush();assert.equal(h.controller.inspectedId(),uuid(5));assert.ok(h.calls.notifications.at(-1).text.includes('physical draft changed'));assert.ok(!optionsOf(h.input('Service ID in Item Details')).includes(uuid(6)));h.controller.destroy();
  });
  await check('Drawing selection opens Defect details while retaining the exact Barrier marker selection and edit target',async()=>{
    const value=graph(),marker={document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,point:[150,225]};value.barriers[0].marker=marker;
    const selected=[],changes=[],h=component(value,{selection:(ids,reference,focus)=>selected.push({ids,reference,focus}),selectionChanged:change=>changes.push(change)});await flush();await h.controller.selectDrawing(uuid(1));
    assert.deepEqual(h.controller.selection(),[uuid(1)]);assert.equal(h.controller.selectedBarrier().id,uuid(1));assert.equal(h.controller.inspectedId(),uuid(2));assert.equal(changes.at(-1).inspectedId,uuid(2));assert.deepEqual(selected.at(-1),{ids:[uuid(1)],reference:marker,focus:false});assert.equal(h.input('Defect ID in Item Details').value,uuid(2));assert.equal(h.input('Barrier ID in Item Details').value,'');assert.equal(h.input('Defect Ref.').value,'Defect 01');
    const notes=h.editInput();notes.value='Oversized';notes.emit('input');await h.controller.selectDrawing(uuid(4));assert.deepEqual(h.controller.selection(),[uuid(4)]);await h.controller.completePendingEdits();assert.equal(h.calls.previews.at(-1)[0].entity_id,uuid(2));assert.equal(h.current.physical.defects[0].fields.location,'Oversized');assert.deepEqual(h.current.physical.barriers[0].marker,marker);assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],undefined);
    const barrier=h.input('Barrier ID in Item Details');barrier.value=uuid(1);barrier.emit('change');await flush();assert.equal(h.controller.inspectedId(),uuid(1));assert.equal(h.input('Substrate').value,'Concrete');
    await h.controller.selectDrawing(uuid(5));assert.deepEqual(h.controller.selection(),[uuid(5)]);assert.equal(h.controller.inspectedId(),uuid(2));await h.controller.selectDrawing(uuid(6),true,false);assert.deepEqual(h.controller.selection(),[uuid(5),uuid(6)]);assert.equal(h.controller.inspectedId(),null);await h.controller.selectDrawing(uuid(6),true,false);assert.deepEqual(h.controller.selection(),[uuid(5)]);assert.equal(h.controller.inspectedId(),uuid(2));await h.controller.clearSelection();assert.equal(h.controller.inspectedId(),null);
    const next=copy(h.current);next.physical.barriers[0].deleted=true;h.controller.render(next);assert.throws(()=>h.controller.selectDrawing(uuid(1)),/no longer available/);assert.deepEqual(h.controller.selection(),[]);h.controller.destroy();
  });
  await check('Service Plans detail navigation remains Barrier and Service only and drawing selection inspects the actual record',async()=>{
    const h=component(servicePlanGraph(),{scope:()=> 'service_plans'});await flush();const navigation=h.all().find(node=>node.attributes['aria-label']==='Item Details navigation');assert.deepEqual(navigation.children[0].children[0].children.map(node=>node.textContent),['Barrier','Service']);
    await h.controller.selectDrawing(uuid(1));assert.equal(h.controller.inspectedId(),uuid(1));assert.equal(h.input('FRL').value,'-/90/90');await h.controller.selectDrawing(uuid(5));assert.equal(h.controller.inspectedId(),uuid(5));assert.equal(h.input('Barrier ID in Item Details').value,'');assert.equal(h.input('Barrier ID in Item Details').children[0].textContent,'View B-0001');assert.ok(!h.all().some(node=>node.attributes['aria-label']==='Defect ID in Item Details'));await assert.rejects(h.controller.createFromSelection('defect'),/record type/);h.controller.destroy();
    const legacy=component(legacyGraph());await flush();const notice=legacy.all().find(node=>node.className.includes('takeoff-physical-legacy-notice'));assert.equal(notice.hidden,false);assert.ok(notice.textContent.includes('read-only'));assert.throws(()=>legacy.controller.createFromSelection('barrier'),/read-only/);legacy.controller.destroy();
  });
  await check('Count creation actions resolve actual ancestor parents and use reviewed commands without changing marker identity',async()=>{
    const value=graph(),marker={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[10,20]};value.barriers[0].marker=marker;const h=component(value);await flush();await h.controller.selectDrawing(uuid(5));
    h.answers.push({substrate:'Masonry',uncertainty_state:'not_assessed'});const barrierId=await h.controller.createFromSelection('barrier');assert.equal(h.calls.previews.at(-1)[0].entity.defect_id,uuid(2));assert.equal(h.current.physical.barriers.at(-1).id,barrierId);assert.equal(h.current.physical.barriers.at(-1).marker,undefined);assert.equal(h.controller.selectedBarrier().id,barrierId);
    await h.controller.selectDrawing(uuid(5));h.answers.push({service:'HVAC & Mechanical',quantity:2,uncertainty_state:'not_assessed'});const serviceId=await h.controller.createFromSelection('service');assert.equal(h.calls.previews.at(-1)[0].entity.barrier_id,uuid(1));assert.equal(h.current.physical.services.at(-1).id,serviceId);assert.equal(h.current.physical.services.at(-1).quantity,2);assert.deepEqual(h.current.physical.barriers[0].marker,marker);
    h.answers.push({label:'Second defect',uncertainty_state:'not_assessed'});const defectId=await h.controller.createFromSelection('defect');assert.equal(h.current.physical.defects.at(-1).id,defectId);assert.equal(h.calls.previews.at(-1)[0].entity.defect_id,undefined);assert.equal(h.calls.asks.length,3);h.controller.destroy();
  });
  await check('Count creation preserves pending input, cancelled parent choice and project replacement guards',async()=>{
    const h=component();await flush();await h.controller.select(uuid(1));const notes=h.editInput();notes.value='Oversized';notes.emit('input');assert.throws(()=>h.controller.createFromSelection('service'),/unfinished/);assert.equal(h.calls.asks.length,0);assert.equal(notes.value,'Oversized');await h.click('Discard unfinished physical edits');await h.controller.clearSelection();assert.equal(await h.controller.createFromSelection('service'),undefined);assert.equal(h.calls.asks.at(-1).title,'Choose parent barrier');assert.equal(h.calls.previews.length,0);
    await h.controller.select(uuid(1));const creating=h.controller.createFromSelection('service'),replacement=copy(h.current);replacement.project_id=uuid(500);replacement.physical.project_id=uuid(500);replacement.physical.id=uuid(501);h.controller.render(replacement);await assert.rejects(creating,/draft changed/);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);assert.equal(h.controller.inspectedId(),null);h.controller.destroy();
  });
  await check('New services choose from every active barrier in one dropdown and show only their draft details', async () => {
    for (const scope of ['defect_reports', 'service_plans']) {
      const value = scope === 'defect_reports' ? graph() : servicePlanGraph();
      const template = value.barriers[0];
      value.barriers = Array.from({length: 105}, (_, i) => ({
        ...copy(template), id: uuid(200 + i), display_id: `B-${String(i + 1).padStart(4, '0')}`, deleted: i === 0
      }));
      value.services = [];
      const h = component(value, {scope: () => scope});
      await flush();
      h.answers.push({parent_id: value.barriers.at(-1).id}, {quantity: 2, service_type: 'Copper pipe'});
      await h.controller.createFromSelection('service');
      const chooser = h.calls.asks[0].definitions;
      assert.equal(chooser.length, 1);
      assert.equal(chooser[0][0], 'parent_id');
      assert.deepEqual(definitionOptions(chooser[0]), value.barriers.slice(1).map(barrier => barrier.id));
      assert.equal(h.calls.previews[0][0].entity.barrier_id, value.barriers.at(-1).id);
      assert.match(h.calls.confirmations[0].text, /Copper pipe/);
      assert.match(h.calls.confirmations[0].text, /Explicit service quantity: 2/);
      assert.doesNotMatch(h.calls.confirmations[0].text, /not_assessed|affected physical IDs|relationship impacts/);
      h.controller.destroy();
    }
  });
  await check('Placed Defect creation binds its copied source annotation without creating a barrier or quantity',async()=>{
    const h=component();await flush();const reference={document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,region:[[10,20],[11,20],[11,21],[10,21]],note:'Defect source-location annotation at PDF point [10.5,20.5].'},before=copy(h.current.physical);
    const annotation={document_id:reference.document_id,document_sha256:reference.document_sha256,page:2,point:[10.123456789,20.987654321]},originalAnnotation=copy(annotation);
    h.answers.push({label:'Placed defect',uncertainty_state:'not_assessed'});const work=h.controller.create('defect',undefined,undefined,reference,undefined,annotation);reference.note='Caller changed';annotation.point[0]=99;const id=await work;
    const created=h.current.physical.defects.find(entity=>entity.id===id);assert.equal(created.evidence.length,1);assert.notEqual(created.evidence[0].note,reference.note);assert.deepEqual(created.evidence[0].region,reference.region);assert.deepEqual(created.annotation,originalAnnotation);assert.equal(created.marker,undefined);assert.equal(created.quantity,undefined);assert.deepEqual(h.current.physical.barriers,before.barriers);assert.deepEqual(h.current.physical.services,before.services);assert.equal(h.calls.asks[0].text, "");assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);h.controller.destroy();
  });
  await check('Defect source changes during its form or review prevent physical apply',async()=>{
    for(const stage of ['form','preview','review']){
      const reference={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,region:[[10,20],[11,20],[11,21],[10,21]],note:'Source location'},h=component();await flush();let context={document_id:uuid(80),page:1};h.bridge.imageContext=()=>context;
      const answer={label:'Stale source',uncertainty_state:'not_assessed'},oldAsk=h.bridge.ask,oldPreview=h.bridge.preview;
      if(stage==='form')h.bridge.ask=async(...args)=>{const reply=await oldAsk(...args);if(args[1].some(([key])=>key==='action'))return reply;context={document_id:uuid(80),page:2};return answer;};
      else {h.answers.push(answer);if(stage==='preview')h.bridge.preview=async(...args)=>{const preview=await oldPreview(...args);context.page=2;return preview;};else h.bridge.confirm=async()=>{context.page=2;return true;};}
      const before=copy(h.current.physical);await assert.rejects(h.controller.create('defect',undefined,undefined,reference),/source location changed/);assert.equal(h.calls.applied.length,0);assert.deepEqual(h.current.physical,before);h.controller.destroy();
    }
  });
  await check('The exact placement reservation is checked after each asynchronous creation boundary and before apply',async()=>{
    for(const stage of ['entry','form','preview','review']){
      const h=component();await flush();const reference={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,region:[[10,20],[11,20],[11,21],[10,21]],note:'Source location'},answer={label:'Reservation',uncertainty_state:'not_assessed'};let current=true,checks=0;
      const guard=()=>{checks++;if(!current)throw Error('Exact placement changed');};
      if(stage==='entry')current=false;
      else if(stage==='form'){const oldAsk=h.bridge.ask;h.bridge.ask=async(...args)=>{if(args[1].some(([key])=>key==='action'))return oldAsk(...args);current=false;return answer;};}
      else {h.answers.push(answer);if(stage==='preview'){const old=h.bridge.preview;h.bridge.preview=async commands=>{const preview=await old(commands);current=false;return preview;};}else h.bridge.confirm=async()=>{current=false;return true;};}
      const before=copy(h.current.physical);await assert.rejects(h.controller.create('defect',undefined,undefined,reference,guard),/Exact placement changed/);assert.ok(checks>0);assert.equal(h.calls.applied.length,0);assert.deepEqual(h.current.physical,before);h.controller.destroy();
    }
  });
  await check('A placement replacement during delayed field choices cannot open Add Defect or create its annotation',async()=>{
    const pending=defer(),h=component(graph(),{fieldOptions:()=>pending.promise});await flush();let valid=true;
    const reference={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,region:[[10,20],[11,20],[11,21],[10,21]],note:'Source location'},before=copy(h.current.physical);
    const creating=h.controller.create('defect',undefined,undefined,reference,()=>{if(!valid)throw Error('Placement replaced while choices loaded');});await flush();assert.equal(h.calls.asks.length,0);valid=false;pending.resolve(copy(fieldChoices));
    await assert.rejects(creating,/Placement replaced/);assert.equal(h.calls.asks.length,0);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);assert.deepEqual(h.current.physical,before);h.controller.destroy();
  });
  await check('Inspector omits count-placement, page-link, open/remove marker buttons while retaining View and marker APIs',async()=>{
    for(const value of [graph(),servicePlanGraph()]){
      const calls=[],h=component(value,{placeMarker:id=>calls.push(id)});await flush();await h.controller.select(uuid(1));assert.ok(!h.all().some(node=>node.tagName==='BUTTON'&&['Place count marker','Link original source page'].includes(node.textContent)));assert.deepEqual(calls,[]);
      const next=copy(h.current);next.physical.revision++;next.physical.barriers[0].marker={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[10,20]};h.controller.render(next);for(const label of ['Open count marker','Remove count marker'])assert.ok(!h.all().some(node=>node.tagName==='BUTTON'&&node.textContent===label));const retained=copy(next.physical.barriers[0].marker),row=h.all().find(node=>node.dataset.physicalId===uuid(1));row.children[2].children[0].emit('click');await flush();assert.deepEqual(h.calls.sources,[retained]);assert.equal(h.calls.previews.length,0);assert.equal(await h.controller.setMarker(uuid(1),null),true);assert.deepEqual(h.calls.previews.at(-1),[{op:'update',entity_id:uuid(1),changes:{marker:null}}]);h.controller.destroy();
    }
  });
  await check('Finished inspector and table edits apply automatically while unfinished typing remains intact',async()=>{
    for(const mode of ['inspector','table']){
      const h=component(servicePlanGraph(),{scope:()=>'service_plans',confirm:async()=>{throw new Error('Routine edits must not request confirmation');}});await flush();if(mode==='inspector')await h.controller.select(uuid(1));
      assert.ok(!h.all().some(control=>control.tagName==='BUTTON'&&control.textContent==='Preview physical edits'));
      const control=h.input(mode==='inspector'?'Location':'Location for Wall A');control.value='L05';control.emit('input');await flush();assert.equal(h.calls.previews.length,0);assert.equal(control.value,'L05');
      control.emit('change');await flush();assert.equal(h.current.physical.barriers[0].fields.location,'L05');assert.equal(h.current.physical.state,'draft');assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.equal(h.calls.confirmations.length,0);assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
    }
  });
  await check('Save and drawing navigation join one automatic apply instead of creating overlapping previews',async()=>{
    const pending=defer(),h=component();await flush();await h.controller.select(uuid(1));const preview=h.bridge.preview;
    h.bridge.preview=async commands=>{const reply=await preview(commands);await pending.promise;return reply;};
    const notes=h.editInput();notes.value='Oversized';notes.emit('input');notes.emit('change');await flush();assert.equal(notes.disabled,false);assert.equal(h.controller.isAutoApplying(),true);assert.equal(h.controller.hasUnfinishedChanges(),true);
    const saving=h.controller.completePendingEdits(),navigation=h.controller.selectDrawing(uuid(4));await flush();assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,0);pending.resolve();await Promise.all([saving,navigation]);
    assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Oversized');assert.deepEqual(h.controller.selection(),[uuid(4)]);h.controller.destroy();
  });
  await check('Invalid automatic input and preview outages preserve input until corrected or discarded',async()=>{
    const h=component();await flush();await h.controller.select(uuid(5));const dimensions=h.input('Explicit service quantity');dimensions.value='-1';dimensions.emit('input');dimensions.emit('change');await flush();
    assert.equal(h.calls.previews.length,0);assert.equal(dimensions.value,'-1');assert.equal(h.controller.hasUnfinishedChanges(),true);assert.ok(/quantity/i.test(h.calls.notifications.at(-1).text));
    dimensions.value='2';dimensions.emit('input');dimensions.emit('change');await flush();assert.equal(h.current.physical.services[0].quantity,2);assert.equal(h.controller.hasUnfinishedChanges(),false);
    h.bridge.preview=async()=>{throw new Error('Validation temporarily unavailable');};const notes=h.editInput();notes.value='Retain this unsent edit';notes.emit('input');notes.emit('change');await flush();
    assert.equal(notes.value,'Retain this unsent edit');assert.equal(notes.disabled,false);assert.equal(h.controller.hasUnfinishedChanges(),true);await h.click('Discard unfinished physical edits');assert.equal(h.controller.hasUnfinishedChanges(),false);assert.equal(h.current.physical.services[0].fields.size,'25 mm');h.controller.destroy();
  });
  await check('Typing during automatic validation queues the later value and drains it without losing input',async()=>{
    const pending=defer(),h=component();await flush();await h.controller.select(uuid(1));const preview=h.bridge.preview;
    h.bridge.preview=async commands=>{const reply=await preview(commands);await pending.promise;return reply;};const notes=h.editInput();notes.value='Oversized';notes.emit('input');notes.emit('change');await flush();
    notes.value='Core hole';notes.emit('input');pending.resolve();await flush();await h.controller.completePendingEdits();assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Core hole');assert.equal(h.calls.applied.length,2);assert.equal(h.calls.previews[0][0].changes.fields.barrier_type,'Oversized');assert.equal(h.calls.previews[1][0].changes.fields.barrier_type,'Core hole');assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
  });
  await check('Returning a field to its former value during an in-flight apply remains an explicit queued change',async()=>{
    for(const mode of ['inspector','table']){
      const pending=defer(),h=component(servicePlanGraph(),{scope:()=>'service_plans'});await flush();if(mode==='inspector')await h.controller.select(uuid(1));const preview=h.bridge.preview;
      h.bridge.preview=async commands=>{const reply=await preview(commands);await pending.promise;return reply;};const control=h.input(mode==='inspector'?'Location':'Location for Wall A');control.value='Temporary';control.emit('input');control.emit('change');await flush();
      control.value='';control.emit('input');pending.resolve();await flush();await h.controller.completePendingEdits();assert.equal(h.current.physical.barriers[0].fields.location,undefined);assert.equal(h.calls.applied.length,2);assert.equal(h.calls.previews[0][0].changes.fields.location,'Temporary');assert.equal(h.calls.previews[1][0].changes.fields.location,undefined);assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
    }
  });
  await check('Focused typing controls survive automatic responses and the 350ms debounce applies without a click',async()=>{
    const h=component();await flush();await h.controller.select(uuid(1));const notes=h.editInput();notes.focus();notes.value='Oversized';notes.emit('input');await new Promise(resolve=>setTimeout(resolve,370));await flush();
    assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Oversized');assert.equal(h.editInput(),notes);assert.equal(h.dom.container.ownerDocument.activeElement,notes);assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
  });
  await check('A pointer click on Discard cancels automatic blur application while Add service flushes on its first click',async()=>{
    const h=component(servicePlanGraph(),{scope:()=> 'service_plans'});await flush();await h.controller.select(uuid(1));let notes=h.editInput();notes.value='Discard me';notes.emit('input');h.button('Discard unfinished physical edits').emit('pointerdown');notes.emit('change');await h.click('Discard unfinished physical edits');assert.equal(h.calls.previews.length,0);assert.equal(h.controller.hasUnfinishedChanges(),false);
    notes=h.editInput();notes.value='Before adding child';notes.emit('input');h.button('Add service in Item Details').emit('pointerdown');notes.emit('change');await h.click('Add service in Item Details');assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Before adding child');assert.equal(h.calls.asks.at(-1).title,'Create draft service');assert.equal(h.calls.confirmations.length,0);h.controller.destroy();
  });
  await check('Physical column filters use inherited displayed values, intersect columns and retain only required ancestors',()=>{
    for(const value of [graph(),servicePlanGraph()]){
      Object.assign(value.barriers[0].fields,{location:'L01',substrate:'Concrete',orientation:'Vertical'});Object.assign(value.services[0].fields,{service:'Mechanical',service_type:'Copper pipe'});Object.assign(value.services[1].fields,{service:'Electrical & Communications',service_type:'Cable bundle'});value.services[1].uncertainty.state='missing';value.services[1].confirmation='confirmed';(value.version===3?value.barriers[0]:value.defects[0]).confirmation='confirmed';if(value.version===2)value.defects[0].fields.location='L01';
      const index=physical.indexGraph(value),entry=index.get(uuid(5));assert.equal(physical.columnValue(entry,'location',index),'L01');assert.equal(physical.columnValue(entry,'frl',index),value.version===3?'-/90/90':'-/120/120');assert.equal(physical.columnValue(entry,'substrate',index),'Concrete');
      const filters=new Map([['location',new Set(['L01'])],['orientation',new Set(['Vertical'])],['service',new Set(['Mechanical'])]]),rows=physical.hierarchyRows(value,{columnFilters:filters,collapsed:new Set([uuid(1),uuid(2)])});
      assert.deepEqual(rows.map(row=>row.entity.id),value.version===3?[uuid(1),uuid(5)]:[uuid(2),uuid(1),uuid(5)]);assert.deepEqual(rows.filter(row=>!row.context).map(row=>row.entity.id),[uuid(5)]);
      assert.deepEqual(physical.hierarchyRows(value,{columnFilters:filters,filter:'L01'}).map(row=>row.entity.id),rows.map(row=>row.entity.id));assert.equal(physical.hierarchyRows(value,{columnFilters:filters,filter:'Cable bundle'}).length,0);
      const blank=physical.hierarchyRows(value,{columnFilters:new Map([['service',new Set([''])],['substrate',new Set([''])]])});assert.ok(blank.some(row=>row.entity.id===uuid(4)));assert.ok(!blank.some(row=>row.kind==='service'));
      const state=physical.hierarchyRows(value,{columnFilters:new Map([['state',new Set(['Approved'])]])});assert.deepEqual(state.filter(row=>!row.context).map(row=>row.entity.id),value.version===3?[uuid(1),uuid(5),uuid(6)]:[uuid(2),uuid(1),uuid(5),uuid(6),uuid(4)]);
    }
  });
  await check('Column filter dialogs search values, keep choices from other filters, support cancel/reset and select matching rows only',async()=>{
    const value=servicePlanGraph();value.barriers[0].fields.location='L01';value.barriers[1].fields.location='L02';value.services[0].fields.service='Mechanical';value.services[1].fields.service='Electrical & Communications';const h=component(value,{scope:()=> 'service_plans'});await flush();
    for(const label of ['Status','Location','FRL','Substrate','Orientation','Category','Service type'])assert.equal(h.button(`Filter ${label}`).attributes['aria-haspopup'],'dialog');
    await h.click('Filter Category');const all=h.input('Select all values');all.checked=false;all.emit('change');const mechanical=h.input('Mechanical');mechanical.checked=true;mechanical.emit('change');await h.click('Apply filter');
    assert.deepEqual(h.all().filter(node=>node.dataset.physicalId).map(node=>node.dataset.physicalId),[uuid(1),uuid(5)]);assert.equal(h.button('Filter Category').attributes['aria-pressed'],'true');const header=h.input('Select all matching physical records');header.checked=true;header.emit('change');await flush();assert.deepEqual(h.controller.selection(),[uuid(5)]);
    await h.click('Filter Location');assert.ok(h.input('L02'));const search=h.input('Search Location values');search.value='L02';search.emit('input');assert.ok(!h.all().some(node=>node.attributes['aria-label']==='L01'));assert.equal(h.input('Select all values').checked,true);await h.click('Cancel');assert.equal(h.button('Filter Location').attributes['aria-pressed'],'false');
    await h.click('Filter Category');await h.click('Reset filter');assert.equal(h.button('Filter Category').attributes['aria-pressed'],'false');assert.equal(h.all().filter(node=>node.dataset.physicalId).length,4);assert.deepEqual(h.controller.selection(),[uuid(5)]);h.controller.destroy();
  });
  await check('Open column filters cannot apply to a replacement project and are closed on destruction',async()=>{
    const h=component();await flush();await h.click('Filter Location');const dialog=h.all().find(node=>node.tagName==='DIALOG');assert.ok(dialog.open);const replacement=copy(h.current);replacement.project_id=uuid(500);replacement.physical.project_id=uuid(500);h.controller.render(replacement);await flush();assert.equal(h.all().filter(node=>node.tagName==='DIALOG').length,0);assert.equal(h.button('Filter Location').attributes['aria-pressed'],'false');
    await h.click('Filter FRL');h.controller.destroy();await flush();assert.equal(h.all().filter(node=>node.tagName==='DIALOG').length,0);
  });
  await check('Clearing a callout selection flushes input and emits an empty selection for hiding Item Details',async()=>{
    const selections=[],h=component(servicePlanGraph(),{scope:()=> 'service_plans',selectionChanged:change=>selections.push(change)});await flush();await h.controller.selectDrawing(uuid(1));const notes=h.editInput();notes.value='Before closing';notes.emit('input');await h.controller.clearSelection();
    assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Before closing');assert.deepEqual(h.controller.selection(),[]);assert.deepEqual(selections.at(-1),{selected:[],barrierId:null,entry:null,inspectedId:null,focus:false});h.controller.destroy();
  });
  await check('Callout drawing selection retains its pane option through automatic edits and both selection callbacks',async()=>{
    for(const servicePlans of [false,true]){
      const changes=[],selections=[],h=component(servicePlans?servicePlanGraph():graph(),{scope:()=>servicePlans?'service_plans':'defect_reports',selectionChanged:change=>changes.push(change),selection:(...args)=>selections.push(args)});await flush();await h.controller.select(uuid(1));const before=copy(h.current.physical);const notes=h.editInput();notes.value='Saved before callout selection';notes.emit('input');await h.controller.selectDrawing(uuid(1),false,false,false);
      assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],'Saved before callout selection');assert.equal(changes.at(-1).openDetails,false);assert.equal(selections.at(-1)[3],false);assert.deepEqual(h.controller.selection(),[uuid(1)]);assert.equal(h.controller.inspectedId(),servicePlans?uuid(1):uuid(2));assert.deepEqual(h.current.physical.services,before.services);assert.equal(h.calls.confirmations.length,0);
      await h.controller.selectDrawing(uuid(1));assert.equal(changes.at(-1).openDetails,true);assert.equal(selections.at(-1)[3],true);h.controller.destroy();
    }
  });
  await check('Item Details Add Service keeps its original accessible icon and visible name in Add while register Add Substrate remains compact',async()=>{
    const h=component(servicePlanGraph(),{scope:()=> 'service_plans',inspectorContainer:true});await flush();await h.controller.select(uuid(1));const service=h.button('Add service in Item Details'),substrate=h.button('Add substrate');assert.equal(service.textContent,'Add Service');assert.equal(service.children[0].tagName,'IMG');assert.equal(service.children[0].src,'/icons/takeoff-add-service.png');assert.equal(substrate.textContent,'+');assert.ok(service.className.includes('button secondary'));assert.ok(!service.className.includes('takeoff-physical-add-child'));assert.ok(!service.className.includes('takeoff-physical-add-defect'));assert.ok(substrate.className.includes('button primary add-icon-action'));assert.equal(service.title,'Add service to B-0001');assert.equal(service.parentElement.hidden,true);h.controller.destroy();
  });
  await check('Root Defect callouts use explicit linked values without aggregating quantities or child ratings',async()=>{
    const value=graph();value.defects[0].fields.location='Level 1';value.barriers[0].fields.frl='custom child rating';value.services[0].quantity=700;value.services[0].fields.service_type='Copper pipe';value.services[1].deleted=true;
    const h=component(value);await flush();const lines=h.controller.summary(uuid(2)).split('\n');assert.match(lines[0],/^D-0001 · Defect 01 · Level 1 · FRL -\/120\/120$/);assert.match(lines[1],/^B-0001 .*Concrete/);assert.match(lines[2],/^S-0001 · 700 ×/);assert.ok(lines[2].includes('Copper pipe'));assert.match(lines[3],/^B-0002 .*Substrate not recorded/);
    const before=copy(h.current.physical);await h.controller.selectDrawing(uuid(2),false,false,false);assert.equal(h.controller.inspectedId(),uuid(2));assert.deepEqual(h.current.physical,before);
    delete h.current.physical.defects[0].fields.frl;h.controller.render(copy(h.current));assert.equal(h.controller.summary(uuid(2)).split('\n')[0],'D-0001 · Defect 01 · Level 1');assert.ok(h.controller.summary(uuid(2)).includes('700 ×'));assert.ok(!h.controller.summary(uuid(2)).includes('child rating'));h.controller.destroy();
  });
  await check('Defect summaries retain duplicate linked values, explicit parent IDs and collection order while excluding other and deleted records',async()=>{
    const value=graph();value.barriers[1].fields.substrate='Masonry';value.services[0].fields.service_type='Copper pipe';value.services[1].fields.service_type='Cable bundle';
    value.defects.push(make(20,{label:'Other defect'},{display_id:'D-0002'}));
    value.barriers.push(make(21,{substrate:'Concrete'},{display_id:'B-0003',defect_id:uuid(2)}),make(22,{substrate:'Unrelated substrate'},{display_id:'B-0004',defect_id:uuid(20)}),make(23,{substrate:'Deleted substrate'},{display_id:'B-0005',defect_id:uuid(2),deleted:true}));
    value.services.push(make(24,{service_type:'Copper pipe'},{display_id:'S-0003',barrier_id:uuid(4),quantity:700}),make(25,{service_type:'Unrelated service'},{display_id:'S-0004',barrier_id:uuid(22),quantity:1}),make(26,{service_type:'Deleted child'},{display_id:'S-0005',barrier_id:uuid(23),quantity:1,deleted:true}),make(27,{service_type:'Deleted service'},{display_id:'S-0006',barrier_id:uuid(1),quantity:1,deleted:true}));
    [value.barriers[0],value.barriers[1]]=[value.barriers[1],value.barriers[0]];[value.services[0],value.services[1]]=[value.services[1],value.services[0]];
    const h=component(value);await flush();const before=copy(h.current.physical);
    const lines=h.controller.summary(uuid(2)).split('\n');assert.equal(lines[0],'D-0001 · Defect 01 · FRL -/120/120');assert.match(lines[1],/^B-0002 .*Masonry/);assert.match(lines[2],/^S-0003 · 700 ×/);assert.match(lines[3],/^B-0001 .*Concrete/);assert.match(lines[4],/^S-0001 .*Copper pipe/);assert.match(lines[5],/^S-0002 .*Cable bundle/);assert.match(lines[6],/^B-0003 .*Concrete/);assert.ok(!h.controller.summary(uuid(2)).includes('Unrelated'));assert.ok(!h.controller.summary(uuid(2)).includes('Deleted'));
    assert.deepEqual(h.current.physical,before);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);h.controller.destroy();
  });
  await check('Missing Defect substrate and service type stay explicit and summaries refresh from current committed fields without category inference',async()=>{
    const value=graph();delete value.barriers[0].fields.substrate;value.services[0].fields.service='Not a recorded service type';value.services[1].fields.service_type='';
    const h=component(value);await flush();assert.ok(h.controller.summary(uuid(2)).includes('Substrate not recorded'));assert.ok(h.controller.summary(uuid(2)).includes('Not a recorded service type'));assert.ok(!h.controller.summary(uuid(2)).includes('S-0001 · B-0001'));
    h.current.physical.barriers[0].fields.substrate='New\nsubstrate';h.current.physical.services[0].fields.service_type='New\nservice\ttype';h.controller.render(copy(h.current));
    assert.ok(h.controller.summary(uuid(2)).includes('New substrate'));assert.ok(h.controller.summary(uuid(2)).includes('New service type'));assert.ok(h.controller.summary(uuid(2)).includes('Not a recorded service type'));assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);h.controller.destroy();
  });
  await check('Defect annotation layout edits flush fields and preserve exact evidence and every child without review prompts',async()=>{
    const value=graph(),reference={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,region:[[10,20],[11,20],[11,21],[10,21]],note:'Original evidence'};value.defects[0].evidence=[reference];
    const h=component(value);await flush();await h.controller.selectDrawing(uuid(2));const before=copy(h.current.physical),notes=h.editInput();notes.value='Oversized';notes.emit('input');
    const annotation={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[10.5,20.5],callout:{offset:[13.123456789,-7.987654321],width:90.25,height:42.75}};
    await h.controller.setAnnotation(uuid(2),annotation);assert.deepEqual(h.current.physical.defects[0].annotation,annotation);assert.equal(h.current.physical.defects[0].fields.location,'Oversized');assert.deepEqual(h.current.physical.defects[0].evidence,before.defects[0].evidence);assert.deepEqual(h.current.physical.barriers,before.barriers);assert.deepEqual(h.current.physical.services,before.services);assert.equal(h.calls.confirmations.length,0);assert.equal(h.current.physical.defects[0].marker,undefined);assert.equal(h.current.physical.defects[0].quantity,undefined);
    assert.equal(await h.controller.setAnnotation(uuid(2),annotation),false);await assert.rejects(h.controller.setAnnotation(uuid(1),annotation),/active defect/);h.controller.destroy();
  });
  await check('Defect source annotations reject cross-page creation and keep callout versus marker pane choices',async()=>{
    const changes=[],h=component(graph(),{selectionChanged:change=>changes.push(change)});await flush();const source={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,region:[[0,0],[1,0],[1,1],[0,1]]},annotation={document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,point:[0.5,0.5]};
    await assert.rejects(h.controller.create('defect',undefined,undefined,source,undefined,annotation),/different source page/);assert.equal(h.calls.asks.length,0);assert.equal(h.calls.previews.length,0);
    await h.controller.selectDrawing(uuid(2),false,false,false);assert.equal(changes.at(-1).openDetails,false);await h.controller.selectDrawing(uuid(2));assert.equal(changes.at(-1).openDetails,true);h.controller.destroy();
  });
  await check('Legacy multi-page Defects share one deterministic original-region anchor with export and retain all source evidence',async()=>{
    const value=graph();value.defects[0].evidence=[{document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,region:[[40,50],[60,50],[60,70],[40,70]]},{document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,region:[[10,20],[12,20],[12,22],[10,22]]}];const before=copy(value),h=component(value);await flush();const drawing=overlayHarness(value,h.controller);
    for(const page of [1,2]){drawing.audit.state.page=page;const locator=drawing.audit.physicalDrawingLocator(value.defects[0]);assert.deepEqual(copy(locator),{document_id:uuid(80),document_sha256:'d'.repeat(64),page:2,point:[50,60]});drawing.render();assert.equal(drawing.all().filter(el=>el.className.includes('takeoff-physical-callout-frame')).length,page===2?1:0);}
    const callout=drawing.all().find(el=>el.className==='takeoff-physical-callout');assert.ok(callout);assert.match(callout.textContent,/D-0001/);for(const text of ['B-0001','Concrete','B-0002','Substrate not recorded','S-0001','S-0002'])assert.ok(callout.textContent.includes(text));assert.equal(callout.attributes.role,'button');assert.equal(callout.attributes.tabindex,'0');assert.deepEqual(value,before);assert.equal(value.defects[0].annotation,undefined);h.controller.destroy();
  });
  await check('An exact inherited new-library Barrier marker shares its rendered parent callout without changing graph, source or summary',async()=>{
    const value=graph(),annotation={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[120.123456789,300.987654321],appearance:{stroke_color:'#ff0000',stroke_width:2,marker_size:10},callout:{offset:[20,-20],width:180,height:90,appearance:{font_color:'#000000',opacity:.8}}};
    const reordered=value=>Array.isArray(value)?value.map(reordered):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).reverse().map(([key,item])=>[key,reordered(item)])):value;
    value.defects[0].annotation=annotation;value.barriers[0].marker=reordered(annotation);const before=copy(value),h=component(value);await flush();const drawing=overlayHarness(value,h.controller);
    drawing.audit.state.session.snapshot.library_assignments={version:1,records:[{version:4,scope:'defect_reports',barrier_selection:{version:1,choice:'new',defect_id:uuid(2),barrier_id:uuid(1)}}]};const snapshotBefore=copy(drawing.audit.state.session.snapshot);drawing.render();
    const callouts=drawing.all().filter(el=>el.className==='takeoff-physical-callout');assert.equal(callouts.length,1);assert.equal(callouts[0].attributes['data-physical-id'],uuid(2));for(const text of ['D-0001','B-0001','Concrete','B-0002','S-0001','S-0002'])assert.ok(callouts[0].textContent.includes(text));
    assert.match(drawing.status.textContent,/0 barrier count markers and 1 source annotations/);assert.deepEqual(copy(drawing.audit.state.session.snapshot),snapshotBefore);assert.deepEqual(value,before);h.controller.destroy();
  });
  await check('Inherited Barrier markers remain drawn when parent is filtered, absent, moved or provenance is not an exact new-library choice',async()=>{
    const cases=[['parent filtered',drawing=>drawing.audit.state.physicalVisible.clear()],['parent deleted',drawing=>drawing.audit.state.session.snapshot.physical.defects[0].deleted=true],['parent absent',drawing=>drawing.audit.state.session.snapshot.physical.defects=[]],['parent annotation removed',drawing=>drawing.audit.state.session.snapshot.physical.defects[0].annotation=null],['parent on another page',drawing=>drawing.audit.state.session.snapshot.physical.defects[0].annotation.page=2],['marker moved',drawing=>drawing.audit.state.session.snapshot.physical.barriers[0].marker.point[0]+=.000001],['marker resized',drawing=>drawing.audit.state.session.snapshot.physical.barriers[0].marker.callout.width+=1],['marker appearance edited',drawing=>drawing.audit.state.session.snapshot.physical.barriers[0].marker.callout.appearance.opacity=.7],['parent appearance edited',drawing=>drawing.audit.state.session.snapshot.physical.defects[0].annotation.appearance.stroke_color='#0000ff'],['no assignment',drawing=>drawing.audit.state.session.snapshot.library_assignments.records=[]],['other assignment scope',drawing=>drawing.audit.state.session.snapshot.library_assignments.records[0].scope='service_plans'],['other selection version',drawing=>drawing.audit.state.session.snapshot.library_assignments.records[0].barrier_selection.version=2],['existing choice',drawing=>drawing.audit.state.session.snapshot.library_assignments.records[0].barrier_selection.choice='existing'],['other Defect ID',drawing=>drawing.audit.state.session.snapshot.library_assignments.records[0].barrier_selection.defect_id=uuid(900)],['other Barrier ID',drawing=>drawing.audit.state.session.snapshot.library_assignments.records[0].barrier_selection.barrier_id=uuid(900)]];
    for(const [name,change]of cases){const value=graph(),annotation={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[120,300],appearance:{stroke_color:'#ff0000',marker_size:10},callout:{offset:[20,-20],width:180,height:90,appearance:{opacity:.8}}};value.defects[0].annotation=annotation;value.barriers[0].marker=copy(annotation);const h=component(value);await flush();const drawing=overlayHarness(value,h.controller);drawing.audit.state.session.snapshot.library_assignments={version:1,records:[{scope:'defect_reports',barrier_selection:{version:1,choice:'new',defect_id:uuid(2),barrier_id:uuid(1)}}]};change(drawing);const before=copy(drawing.audit.state.session.snapshot);drawing.render();assert.ok(drawing.all().some(el=>el.className==='takeoff-physical-callout'&&el.attributes['data-physical-id']===uuid(1)),name);assert.deepEqual(copy(drawing.audit.state.session.snapshot),before,name);h.controller.destroy();}
  });
  await check('Hiding a shared Defect callout cannot resurrect its identical inherited Barrier marker',async()=>{
    const value=graph(),annotation={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[120,300]};value.defects[0].annotation=annotation;value.barriers[0].marker=copy(annotation);const h=component(value);await flush();const drawing=overlayHarness(value,h.controller);drawing.audit.state.session.snapshot.library_assignments={version:1,records:[{scope:'defect_reports',barrier_selection:{version:1,choice:'new',defect_id:uuid(2),barrier_id:uuid(1)}}]};const before=copy(drawing.audit.state.session.snapshot);
    drawing.render();assert.equal(drawing.all().filter(el=>el.className==='takeoff-physical-callout').length,1);drawing.audit.state.physicalHidden.add(uuid(2));drawing.render();assert.equal(drawing.all().filter(el=>el.className==='takeoff-physical-callout').length,0);assert.equal(drawing.all().filter(el=>el.className==='takeoff-physical-marker-hit').length,0);drawing.audit.state.physicalHidden.delete(uuid(2));drawing.render();assert.equal(drawing.all().filter(el=>el.className==='takeoff-physical-callout').length,1);assert.deepEqual(copy(drawing.audit.state.session.snapshot),before);h.controller.destroy();
  });
  await check('Defect framed callouts use the shared resize handles and reject changed annotation or scope references',async()=>{
    const value=graph();value.defects[0].annotation={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[120,300],callout:{offset:[50,-40],width:180,height:65}};const before=copy(value),h=component(value);await flush();const drawing=overlayHarness(value,h.controller);drawing.audit.state.physicalSelected.add(uuid(2));drawing.render();
    assert.equal(drawing.all().filter(el=>el.className==='takeoff-physical-callout-handle').length,4);const marker=drawing.all().find(el=>el.className==='takeoff-physical-marker-hit');assert.match(marker.attributes['aria-label'],/^Source annotation D-0001/);const ref=drawing.audit.physicalMarkerReference(value.defects[0]);assert.equal(ref.kind,'defect');assert.equal(drawing.audit.physicalMarkerTarget(ref).id,uuid(2));drawing.audit.state.physicalScope='service_plans';assert.throws(()=>drawing.audit.physicalMarkerTarget(ref),/changed/);drawing.audit.state.physicalScope='defect_reports';drawing.audit.state.session.snapshot.physical.defects[0].annotation.point[0]++;assert.throws(()=>drawing.audit.physicalMarkerTarget(ref),/changed/);drawing.audit.state.session.snapshot.physical.defects[0].annotation.point[0]--;assert.deepEqual(value,before);h.controller.destroy();
  });
  await check('Removing a legacy evidence-derived callout records explicit null and preserves its original source association',async()=>{
    const value=graph(),source={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,region:[[10,20],[12,20],[12,22],[10,22]]};value.defects[0].evidence=[source];const h=component(value);await flush();const drawing=overlayHarness(value,h.controller);drawing.render();assert.equal(drawing.all().filter(el=>el.className==='takeoff-physical-callout-frame').length,1);
    await h.controller.setAnnotation(uuid(2),null);assert.equal(h.current.physical.defects[0].annotation,null);assert.deepEqual(h.calls.previews.at(-1),[{op:'update',entity_id:uuid(2),changes:{annotation:null}}]);assert.deepEqual(h.current.physical.defects[0].evidence,[source]);drawing.audit.state.session.snapshot.physical=copy(h.current.physical);drawing.render();assert.equal(drawing.all().filter(el=>el.className==='takeoff-physical-callout-frame').length,0);assert.equal(await h.controller.setAnnotation(uuid(2),null),false);assert.equal(h.calls.applied.length,1);h.controller.destroy();
  });
  await check('A linked legacy combined blank seal update reviews a whole seal count while preserving its historical draft quantity',async()=>{
    const previous=global.CeasefireTakeoffLibraryLinks,hash='a'.repeat(64),library={id:'pkb-001',library_id:'FL-ID-001',metadata_sha256:hash,title:'Blank seal',revision:1,import_fields:{defect:{},barrier:{},service:null}};let h;const requests=[];
    try {
      global.CeasefireTakeoffLibraryLinks={...require('../static/takeoff-library-links.js'),record:async()=>library};
      const value=graph();value.defects[0].confirmation='confirmed';h=component(value,{libraryCommand:async()=>null,libraryPreview:async request=>{requests.push(copy(request));return {preview_id:'legacy-blank',notice:'Reviewed count',library,change:{confirmed_contribution:1,row_id:'row-1',previous_quantity:0,next_quantity:1,prior_contribution:0}};},libraryApply:async()=>({snapshot:copy(h.current)})});await flush();
      h.current.library_assignments={version:1,records:[{id:uuid(201),scope:'defect_reports',library:{id:library.id,library_id:library.library_id,metadata_sha256:hash},members:[{id:uuid(1),kind:'barrier',revision:1}],installation:{mode:'combined_installation',note:'Explicit group'},draft_quantity:.375,state:'confirmed',confirmation:null,schedule_binding:{row_id:'row-1'}}]};h.controller.render(copy(h.current));await h.controller.select(uuid(1));
      h.answers.push({quantity:1,seal_quantity:8});await h.click('Update linked rows');
      assert.equal(requests.length,1);assert.deepEqual(requests[0],{assignment_id:uuid(201),quantity:1,quantity_source:{version:1,kind:'blank_seals',quantity:8}});
      assert.ok(h.calls.asks.at(-1).definitions.some(field=>field[0]==='seal_quantity'));assert.equal(h.current.library_assignments.records[0].draft_quantity,.375);assert.equal(h.current.physical.services.length,2);
    } finally {h?.controller.destroy();global.CeasefireTakeoffLibraryLinks=previous;}
  });
  await check('Item Details keeps Barrier Service Library in Add, Visibility beside it and Delete Discard below the fields',async()=>{
    for (const scope of ['defect_reports','service_plans']) {
      const value=scope==='service_plans'?servicePlanGraph():graph();value.barriers[0].marker={document_id:uuid(80),document_sha256:'d'.repeat(64),page:1,point:[25,30]};const before=copy(value),h=component(value,{scope:()=>scope,libraryCommand:async()=>null});await flush();
      h.current.library_assignments={version:1,records:[201,202].map((id,index)=>({id:uuid(id),scope,library:{id:`literal-${id}`,library_id:`FL-ID-00${index+1}`,metadata_sha256:'a'.repeat(64)},members:[1,5,6,...(scope==='defect_reports'?[2]:[])].map(id=>({id:uuid(id),kind:id===2?'defect':id===1?'barrier':'service',revision:1})),installation:{mode:'repeated_installations'},state:'draft',schedule_binding:null}))};h.controller.render(copy(h.current));
      const order=hasParent=>{
        const inspector=h.all().find(node=>node.tagName==='ASIDE'),children=inspector.children,choose=h.button('Add Library Item'),list=choose.parentElement,icons=list.parentElement.parentElement,start=children.indexOf(icons),navigation=children.find(node=>node.className==='takeoff-physical-navigation');
        assert.ok(start>=0);assert.ok(icons.className.startsWith('takeoff-physical-item-actions'));assert.equal(icons.children[0],list.parentElement);assert.equal(list.children.at(-1),choose);assert.equal(list.children.at(-2),h.button('Add service in Item Details'));assert.equal(choose.children[0].tagName,'SVG');assert.equal(choose.textContent,'Add Library Item');assert.equal(h.button('Add').attributes['aria-expanded'],'false');assert.equal(list.hidden,true);
        const actions=h.button('Discard unfinished physical edits').parentElement;assert.equal(actions.className,'takeoff-physical-inspector-actions');assert.equal(children[start+1+(hasParent?1:0)],navigation);assert.ok(children.indexOf(actions)>children.indexOf(navigation));
        const visibility=h.all().find(node=>node.attributes['aria-label']==='Visibility');if(visibility){assert.equal(visibility.parentElement,icons);assert.equal(icons.children.at(-1),visibility);assert.ok(!actions.contains(visibility));}
        const addBarrier=list.children.find(node=>node.attributes['aria-label']==='Add barrier in Item Details');if(addBarrier){assert.equal(list.children[0],addBarrier);assert.equal(addBarrier.children[0].tagName,'IMG');assert.equal(addBarrier.children[0].src,'/icons/takeoff-add-barrier.png');assert.equal(addBarrier.textContent,'Add Barrier');}
        if(hasParent)assert.equal(children[children.indexOf(navigation)-1],h.button('Change Parent'));
        const summaries=children.filter(node=>node.className.includes('takeoff-library-summary'));assert.equal(summaries.length,2);assert.deepEqual(children.slice(-2),summaries);
        const fields=children.filter(node=>node.className==='field');for(const field of fields)assert.ok(children.indexOf(field)>children.indexOf(navigation)&&children.indexOf(field)<children.indexOf(actions));if(fields.length)assert.equal(children[children.indexOf(fields.at(-1))+1],actions);
        for(const action of children.filter(node=>node.tagName==='BUTTON'))assert.ok(!fields.length||children.indexOf(action)<children.indexOf(fields[0]));
      };
      await h.controller.select(uuid(5));order(true);assert.ok(h.button('Delete draft record').parentElement.contains(h.button('Discard unfinished physical edits')));
      await h.controller.select(uuid(1));order(scope==='defect_reports');assert.ok(h.button('Add service in Item Details'));for(const label of ['Open count marker','Remove count marker'])assert.ok(!h.all().some(node=>node.tagName==='BUTTON'&&node.textContent===label));
      if(scope==='defect_reports'){await h.controller.select(uuid(2));order(false);}
      await h.controller.select(uuid(5));await h.controller.select(uuid(6),true);order(false);assert.ok(!h.all().some(node=>node.attributes['aria-label']==='Delete draft record'));assert.deepEqual(h.current.physical,before);assert.equal(h.calls.previews.length,0);h.controller.destroy();
    }
  });
  await check('Add disclosure keyboard dismissal and rerender preserve pending fields and release outside listeners',async()=>{
    const h=component(graph(),{libraryCommand:async()=>null});await flush();await h.controller.select(uuid(2));
    const toggle=h.button('Add'),menu=toggle.parentElement,list=menu.children[1],notes=h.editInput(),before=copy(h.current),doc=h.dom.container.ownerDocument,reveals=[];list.scrollIntoView=options=>reveals.push(options);
    notes.value='Oversized';notes.emit('input');toggle.emit('click');assert.equal(list.hidden,false);assert.equal(toggle.attributes['aria-expanded'],'true');assert.equal(h.calls.previews.length,0);assert.equal(h.editInput(),notes);assert.equal(notes.value,'Oversized');assert.deepEqual(h.current,before);
    menu.emit('keydown',{key:'ArrowDown'});assert.equal(doc.activeElement,h.button('Add barrier in Item Details'));menu.emit('keydown',{key:'End'});assert.equal(doc.activeElement,h.button('Add Library Item'));menu.emit('keydown',{key:'ArrowDown'});assert.equal(doc.activeElement,h.button('Add barrier in Item Details'));menu.emit('keydown',{key:'ArrowUp'});assert.equal(doc.activeElement,h.button('Add Library Item'));menu.emit('keydown',{key:'Escape'});assert.equal(doc.activeElement,toggle);assert.equal(list.hidden,true);
    assert.deepEqual(reveals,[{block:'nearest',inline:'nearest'}],'Reveal the complete Add popup once per opening, without repeated keyboard scrolls');
    toggle.emit('click');doc.body.emit('pointerdown',{target:doc.body});assert.equal(list.hidden,true);assert.equal(notes.value,'Oversized');assert.equal(h.calls.previews.length,0);
    toggle.emit('click');menu.emit('focusout',{relatedTarget:doc.body});assert.equal(list.hidden,true);
    await h.click('Discard unfinished physical edits');for(let i=0;i<5;i++)await h.controller.select(uuid(i%2?1:2));assert.equal(doc.body.events.pointerdown.length,2,'Only the current Add disclosure and persistent Document disclosure remain registered');
    h.controller.destroy();assert.equal(doc.body.events.pointerdown.length,0);assert.equal(h.current.physical.defects[0].fields.location,undefined);
  });
  await check('Automatic field responses preserve only the current open Add disclosure and its fresh focused action',async()=>{
    for(const scope of ['defect_reports','service_plans'])for(const mode of ['toggle','action','escape','outside','focusout','selection']){
      const pending=defer(),h=component(scope==='service_plans'?servicePlanGraph():graph(),{scope:()=>scope,libraryCommand:async()=>null});await flush();await h.controller.select(uuid(scope==='service_plans'?1:2));
      const preview=h.bridge.preview;h.bridge.preview=async commands=>{const value=await preview(commands);await pending.promise;return value;};
      const notes=h.editInput();notes.value=`Held ${mode}`;notes.emit('input');notes.emit('change');await flush();assert.equal(h.calls.previews.length,1);
      const toggle=h.button('Add'),menu=toggle.parentElement,list=menu.children[1],doc=h.dom.container.ownerDocument;toggle.focus();toggle.emit('click');assert.equal(list.hidden,false);
      if(mode==='action')menu.emit('keydown',{key:'End'});
      if(mode==='escape')menu.emit('keydown',{key:'Escape'});
      if(mode==='outside')doc.body.emit('pointerdown',{target:doc.body});
      if(mode==='focusout'){notes.focus();menu.emit('focusout',{relatedTarget:notes});}
      const selection=mode==='selection'?h.controller.select(uuid(4)):null;
      pending.resolve();await h.controller.completePendingEdits();if(selection)await selection;await flush();
      const current=h.button('Add'),open=['toggle','action'].includes(mode);assert.equal(current.attributes['aria-expanded'],String(open),`${scope} ${mode}`);
      if(mode==='toggle')assert.equal(doc.activeElement,current);
      if(mode==='action')assert.equal(doc.activeElement,h.button('Add Library Item'));
      if(mode==='selection')assert.deepEqual(h.controller.selection(),[uuid(4)]);
      assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.equal(h.controller.hasUnfinishedChanges(),false);
      assert.equal((scope==='service_plans'?h.current.physical.barriers[0]:h.current.physical.defects[0]).fields.location,`Held ${mode}`);
      assert.equal(doc.body.events.pointerdown.length,2);h.controller.destroy();assert.equal(doc.body.events.pointerdown.length,0);
    }
  });
  await check('An automatic response retains a pressed Add option, while cancelled presses release the old disclosure',async()=>{
    for(const scope of ['defect_reports','service_plans'])for(const mode of ['click','pointercancel','pointerleave']){
      const pending=defer(),h=component(scope==='service_plans'?servicePlanGraph():graph(),{scope:()=>scope});await flush();await h.controller.select(uuid(1));
      const preview=h.bridge.preview;h.bridge.preview=async commands=>{const value=await preview(commands);await pending.promise;return value;};
      const notes=h.editInput();notes.value=`Pressed ${mode}`;notes.emit('input');notes.emit('change');await flush();
      const toggle=h.button('Add'),action=h.button('Add service in Item Details');toggle.focus();toggle.emit('click');action.focus();action.emit('pointerdown');
      pending.resolve();await h.controller.completePendingEdits();await flush();
      assert.equal(h.button('Add service in Item Details'),action);
      if(mode!=='click')action.emit(mode);
      assert.equal(h.button('Add service in Item Details')===action,mode==='click',`${scope} ${mode}`);assert.equal(h.button('Add').attributes['aria-expanded'],String(mode==='click'));
      if(mode==='click'){await h.click('Add service in Item Details');assert.equal(h.calls.asks.at(-1).title,'Create draft service');assert.ok(h.calls.asks.at(-1).text.includes('B-0001'));assert.equal(h.button('Add').attributes['aria-expanded'],'false');}
      await h.click('Delete draft record');assert.equal(h.calls.asks.at(-1).title,'Delete draft barrier');
      if(scope==='defect_reports'){await h.click('Change Parent');assert.equal(h.calls.asks.at(-1).title,'Change barrier parent');}
      assert.equal(h.calls.notifications.some(value=>value.error),false);
      assert.equal(h.current.physical.barriers[0].fields[h.bridge.scope?.()==='service_plans'?'location':'barrier_type'],`Pressed ${mode}`);assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.equal(h.controller.hasUnfinishedChanges(),false);h.controller.destroy();
    }
  });
  await check('Open Add intent cannot leak into a replacement project, scope, graph or physical parent while fields are pending',async()=>{
    for(const mode of ['project','scope','graph','version','parent']){
      let scope='defect_reports';const pending=defer(),h=component(graph(),{scope:()=>scope});await flush();await h.controller.select(uuid(1));
      const preview=h.bridge.preview;h.bridge.preview=async commands=>{const value=await preview(commands);await pending.promise;return value;};
      const notes=h.editInput();notes.value='Preserve unresolved original input';notes.emit('input');notes.emit('change');await flush();
      const toggle=h.button('Add'),list=toggle.parentElement.children[1];toggle.focus();toggle.emit('click');assert.equal(list.hidden,false);
      const replacement=copy(h.current);replacement.revision++;replacement.physical.revision++;
      if(mode==='project'){replacement.project_id=uuid(501);replacement.physical.project_id=uuid(501);}
      if(mode==='scope'){scope='service_plans';replacement.physical=servicePlanGraph();}
      if(mode==='graph')replacement.physical.id=uuid(502);
      if(mode==='version')replacement.physical.version=1;
      if(mode==='parent')replacement.physical.barriers[0].defect_id=null;
      h.controller.render(replacement);assert.equal(list.hidden,true,mode);pending.resolve();await flush();
      assert.equal(h.calls.applied.length,0,mode);assert.ok(h.calls.notifications.some(value=>value.error));
      assert.equal(h.all().some(value=>value.tagName==='BUTTON'&&value.textContent.startsWith('Add')&&value.attributes['aria-expanded']==='true'),false,mode);
      if(['graph','version','parent'].includes(mode))assert.equal(notes.value,'Preserve unresolved original input');h.controller.destroy();
    }
  });
  await check('A selected Service cannot retain Add intent after its ancestor Barrier changes parent or deletion state',async()=>{
    for(const mode of ['service','service-defect','barrier-defect','ancestor-deleted']){
      const pending=defer(),h=component(graph());await flush();
      await h.controller.select(uuid(mode==='barrier-defect'?1:5),false,false,mode.endsWith('-defect'));
      const preview=h.bridge.preview;h.bridge.preview=async commands=>{const value=await preview(commands);await pending.promise;return value;};
      const notes=h.editInput();notes.value='Oversized';notes.emit('input');notes.emit('change');await flush();
      const toggle=h.button('Add'),list=toggle.parentElement.children[1];toggle.focus();toggle.emit('click');assert.equal(list.hidden,false);
      const replacement=copy(h.current);replacement.revision++;replacement.physical.revision++;
      if(mode==='ancestor-deleted')replacement.physical.barriers[0].deleted=true;
      else {replacement.physical.defects.push(make(503,{label:'New parent'},{display_id:'D-0002'}));replacement.physical.barriers[0].defect_id=uuid(503);}
      h.controller.render(replacement);assert.equal(list.hidden,true,mode);assert.deepEqual(h.controller.selection(),[uuid(mode==='barrier-defect'?1:5)]);
      pending.resolve();await flush();assert.equal(h.calls.applied.length,0);assert.ok(h.calls.notifications.some(value=>value.error));
      assert.equal(notes.value,'Oversized');assert.equal(h.all().some(value=>value.attributes['aria-expanded']==='true'&&value.attributes['aria-label']==='Add item actions'),false);h.controller.destroy();
    }
  });
  await check('Read-only library enrichment preserves a focused untouched editor and never adds schedule actions',async()=>{
    const previous=global.CeasefireTakeoffLibraryLinks,pending=defer(),hash='a'.repeat(64);
    const links=require('../static/takeoff-library-links.js');let h;
    try {
      global.CeasefireTakeoffLibraryLinks={...links,record:()=>pending.promise};h=component(graph(),{libraryCommand:async()=>null});await flush();
      h.current.library_assignments={version:1,records:[{id:uuid(201),scope:'defect_reports',library:{id:'pkb-001',library_id:'FL-ID-001',metadata_sha256:hash},members:[{id:uuid(5),kind:'service',revision:1}],installation:{mode:'repeated_installations'},state:'draft',schedule_binding:null}]};h.controller.render(copy(h.current));await h.controller.select(uuid(5));
      const notes=h.editInput();notes.focus();const before=copy(h.current);
      pending.resolve({id:'pkb-001',metadata_sha256:hash,display_fields:{service_type:'Literal service',penetration_type:'Core Hole',substrate:'Concrete',orientation:'Vertical',service_size:'25 mm'}});await flush();
      assert.equal(h.editInput(),notes);assert.ok(h.dom.container.contains(notes));assert.equal(h.dom.container.ownerDocument.activeElement,notes);assert.deepEqual(h.current,before);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);
      const card=h.all().find(node=>node.className.includes('takeoff-library-summary'));assert.ok(card.textContent.includes('Service Type: Literal service'));assert.equal(card.children.filter(node=>node.tagName==='BUTTON').length,0);assert.equal(card.querySelectorAll('button').length,1);assert.equal(card.querySelectorAll('button')[0].className,'takeoff-library-record-link');assert.equal(card.parentElement.children.at(-1),card);
    } finally { h?.controller.destroy();global.CeasefireTakeoffLibraryLinks=previous; }
  });
  await check('The inspector library title opens its canonical record without changing its linked snapshot or physical data',async()=>{
    const previous=global.CeasefireLibraryNavigation,opened=[];let h;
    try {
      global.CeasefireLibraryNavigation={open:async(kind,id)=>opened.push([kind,id])};h=component(graph(),{libraryCommand:async()=>null});await flush();
      h.current.library_assignments={version:1,records:[{id:uuid(201),scope:'defect_reports',library:{id:'pkb-001',library_id:'FL-ID-045',metadata_sha256:'a'.repeat(64)},members:[{id:uuid(5),kind:'service',revision:1}],installation:{mode:'repeated_installations'},state:'draft',schedule_binding:null}]};h.controller.render(copy(h.current));await h.controller.select(uuid(5));
      const before=copy(h.current),link=h.button('Open FL-ID-045 in Firestopping Library');assert.equal(link.textContent,'FL-ID-045');assert.equal(link.title,'Open FL-ID-045 in Firestopping Library');assert.equal(link.parentElement.tagName,'H4');assert.equal(link.type,'button');
      await h.click('Open FL-ID-045 in Firestopping Library');assert.deepEqual(opened,[['penetration','pkb-001']]);assert.deepEqual(h.current,before);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);assert.equal(h.calls.confirmations.length,0);assert.equal(h.calls.notifications.length,0);
    } finally {h?.controller.destroy();global.CeasefireLibraryNavigation=previous;}
  });
  await check('Opening a library title keeps invalid unfinished fields and opens only after a successful automatic flush',async()=>{
    const previous=global.CeasefireLibraryNavigation,opened=[];let h;
    try {
      global.CeasefireLibraryNavigation={open:async(kind,id)=>opened.push([kind,id])};h=component(graph(),{libraryCommand:async()=>null});await flush();
      h.current.library_assignments={version:1,records:[{id:uuid(201),scope:'defect_reports',library:{id:'pkb-001',library_id:'FL-ID-045',metadata_sha256:'a'.repeat(64)},members:[{id:uuid(5),kind:'service',revision:1}],installation:{mode:'repeated_installations'},state:'draft',schedule_binding:null}]};h.controller.render(copy(h.current));await h.controller.select(uuid(5));const assignments=copy(h.current.library_assignments);
      const quantity=h.input('Explicit service quantity'),notes=h.editInput();quantity.value='-1';quantity.emit('input');notes.value='Oversized';notes.emit('input');await h.click('Open FL-ID-045 in Firestopping Library');
      assert.deepEqual(opened,[]);assert.equal(quantity.value,'-1');assert.equal(notes.value,'Oversized');assert.equal(h.controller.hasUnfinishedChanges(),true);assert.equal(h.calls.applied.length,0);assert.ok(h.calls.notifications.some(value=>value.error&&/quantity/i.test(value.text)));
      quantity.value='2';quantity.emit('input');await h.click('Open FL-ID-045 in Firestopping Library');assert.deepEqual(opened,[['penetration','pkb-001']]);assert.equal(h.current.physical.services[0].quantity,2);assert.equal(h.current.physical.services[0].fields.size,'Oversized');assert.deepEqual(h.current.library_assignments,assignments);assert.equal(h.calls.previews.length,1);assert.equal(h.calls.applied.length,1);assert.equal(h.calls.confirmations.length,0);assert.equal(h.controller.hasUnfinishedChanges(),false);
    } finally {h?.controller.destroy();global.CeasefireLibraryNavigation=previous;}
  });
  await check('A library title cannot open an old assignment after a project replacement while fields are flushing',async()=>{
    const previous=global.CeasefireLibraryNavigation,opened=[];let h;
    try {
      global.CeasefireLibraryNavigation={open:async(kind,id)=>opened.push([kind,id])};h=component(graph(),{libraryCommand:async()=>null});await flush();
      h.current.library_assignments={version:1,records:[{id:uuid(201),scope:'defect_reports',library:{id:'pkb-001',library_id:'FL-ID-045',metadata_sha256:'a'.repeat(64)},members:[{id:uuid(5),kind:'service',revision:1}],installation:{mode:'repeated_installations'},state:'draft',schedule_binding:null}]};h.controller.render(copy(h.current));await h.controller.select(uuid(5));const notes=h.editInput();notes.value='Oversized';notes.emit('input');
      h.button('Open FL-ID-045 in Firestopping Library').emit('click');const replacement=copy(h.current);replacement.project_id=uuid(500);replacement.physical.project_id=uuid(500);replacement.physical.id=uuid(501);h.controller.render(replacement);await flush();
      assert.deepEqual(opened,[]);assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);assert.ok(h.calls.notifications.some(value=>value.error&&/workspace|draft changed/.test(value.text)));assert.ok(!h.all().some(control=>control.tagName!=='OPTION'&&control.dataset.physicalField==='barrier_type'&&control.value==='Oversized'));
    } finally {h?.controller.destroy();global.CeasefireLibraryNavigation=previous;}
  });
  await check('A library title rechecks assignment identity and selected membership after automatically saving an edit',async()=>{
    const previous=global.CeasefireLibraryNavigation;
    try {
      for(const mode of ['removed','replaced','different-member']){
        const opened=[],h=component(graph(),{libraryCommand:async()=>null});global.CeasefireLibraryNavigation={open:async(kind,id)=>opened.push([kind,id])};await flush();
        try {
          h.current.library_assignments={version:1,records:[{id:uuid(201),scope:'defect_reports',library:{id:'pkb-001',library_id:'FL-ID-045',metadata_sha256:'a'.repeat(64)},members:[{id:uuid(5),kind:'service',revision:1}],installation:{mode:'repeated_installations'},state:'draft',schedule_binding:null}]};h.controller.render(copy(h.current));await h.controller.select(uuid(5));
          const apply=h.bridge.apply;h.bridge.apply=async id=>{await apply(id);if(mode==='removed')h.current.library_assignments.records=[];else if(mode==='replaced')h.current.library_assignments.records[0].library.id='replacement-item';else h.current.library_assignments.records[0].members=[{id:uuid(6),kind:'service',revision:1}];h.controller.render(copy(h.current));return{snapshot:copy(h.current)};};
          const notes=h.editInput();notes.value='Oversized';notes.emit('input');await h.click('Open FL-ID-045 in Firestopping Library');assert.deepEqual(opened,[],mode);assert.equal(h.calls.applied.length,1,mode);assert.equal(h.current.physical.services[0].fields.size,'Oversized',mode);assert.ok(h.calls.notifications.some(value=>value.error),mode);
        } finally {h.controller.destroy();}
      }
    } finally {global.CeasefireLibraryNavigation=previous;}
  });
  await check('An unavailable library navigation API reports an error and preserves the inspector snapshot',async()=>{
    const previous=global.CeasefireLibraryNavigation;let h;
    try {
      delete global.CeasefireLibraryNavigation;h=component(graph(),{libraryCommand:async()=>null});await flush();h.current.library_assignments={version:1,records:[{id:uuid(201),scope:'defect_reports',library:{id:'pkb-001',library_id:'FL-ID-045',metadata_sha256:'a'.repeat(64)},members:[{id:uuid(5),kind:'service',revision:1}],installation:{mode:'repeated_installations'},state:'draft',schedule_binding:null}]};h.controller.render(copy(h.current));await h.controller.select(uuid(5));const before=copy(h.current);await h.click('Open FL-ID-045 in Firestopping Library');
      assert.deepEqual(h.current,before);assert.equal(h.calls.applied.length,0);assert.ok(h.calls.notifications.some(value=>value.error&&/unavailable/.test(value.text)));
    } finally {h?.controller.destroy();global.CeasefireLibraryNavigation=previous;}
  });
  await check('Long Unicode notes use the narrow note bound while ordinary fields keep their existing bound',()=>{
    assert.equal(physical.fieldValue('service','notes','🙂'.repeat(3000)), '🙂'.repeat(3000));
    assert.throws(()=>physical.fieldValue('service','notes','a'.repeat(128001)),/128,000/);
    assert.throws(()=>physical.fieldValue('service','size','a'.repeat(2001)),/2,000/);
    assert.equal(physical.fieldValue('defect','location','🙂'.repeat(2000)), '🙂'.repeat(2000));
    assert.throws(()=>physical.fieldValue('defect','location','🙂'.repeat(2001)),/2,000/);
    assert.throws(()=>physical.fieldValue('service','quantity','999999999999.999999999999'),/whole quantity/);
    assert.throws(()=>physical.fieldValue('service','quantity','1.000000000000000001'),/whole quantity/);
  });
  await check('Every modern and legacy physical register ends in accessible locked Delete buttons',async()=>{
    for(const [value,scope]of [[graph(),'defect_reports'],[servicePlanGraph(),'service_plans'],[legacyGraph(),'defect_reports']]){
      const h=component(value,{scope:()=>scope});await flush();
      const table=h.all().find(node=>node.tagName==='TABLE'&&node.attributes['aria-label']==='Draft penetration hierarchy register');
      assert.equal(table.children[0].children[0].children.at(-1).textContent,'Delete');
      const rows=table.children[1].children;
      for(const row of rows){const remove=row.children.at(-1).children[0];assert.equal(remove.dataset.physicalDeleteId,row.dataset.physicalId);assert.ok(remove.attributes['aria-label'].startsWith('Delete '));assert.equal(remove.children[0].tagName,'SVG');assert.equal(remove.children[0].attributes['aria-hidden'],'true');assert.equal(remove.disabled,value.version===1);}
      h.controller.destroy();
    }
    const value=graph();value.services[0].deleted=true;value.services[0].deleted_at_revision=1;const h=component(value);await flush();
    const show=h.all().find(node=>node.tagName==='LABEL'&&node.textContent==='Show deleted records').children[0];show.checked=true;show.emit('change');await flush();assert.equal(h.button('Delete S-0001').disabled,true);h.controller.destroy();
    const context=component();await flush();const filter=context.input('Filter physical hierarchy');filter.value='S-0001';filter.emit('input');await flush();assert.equal(context.button('Delete D-0001').disabled,true);assert.equal(context.button('Delete B-0001').disabled,true);assert.equal(context.button('Delete S-0001').disabled,false);context.controller.destroy();
  });
  await check('Physical row Delete uses exact question and Yes with recoverable leaf or parent commands; Cancel applies nothing',async()=>{
    for(const [value,scope,label,id,cascade]of [[graph(),'defect_reports','S-0001',uuid(5),true],[graph(),'defect_reports','D-0001',uuid(2),true],[servicePlanGraph(),'service_plans','B-0001',uuid(1),true]]){
      const h=component(value,{scope:()=>scope});await flush();await h.click(`Delete ${label}`);
      assert.deepEqual(h.calls.previews[0],[{op:'delete',entity_id:id,cascade}]);
      assert.equal(h.calls.confirmations[0].title,'Are you sure you want to delete this item?');assert.equal(h.calls.confirmations[0].button,'Yes');assert.match(h.calls.confirmations[0].text,/IDs are retained/);assert.equal(h.calls.applied.length,1);h.controller.destroy();
    }
    const cancelled=component(graph(),{confirm:async()=>false});await flush();const before=copy(cancelled.current);await cancelled.click('Delete S-0001');assert.equal(cancelled.calls.previews.length,1);assert.equal(cancelled.calls.applied.length,0);assert.deepEqual(cancelled.current,before);cancelled.controller.destroy();
  });
  await check('Physical row Delete locks duplicate work and rejects project or graph changes during review',async()=>{
    for(const change of [snapshot=>{snapshot.project_id=uuid(700);},snapshot=>{snapshot.physical.id=uuid(701);},snapshot=>{snapshot.physical.revision++;},snapshot=>{snapshot.physical.services[0].fields.notes='Different source with reused revision';}]){
      const pending=defer(),h=component(graph(),{confirm:()=>pending.promise});await flush();const remove=h.button('Delete S-0001');remove.emit('click');await flush();assert.equal(remove.disabled,true);remove.emit('click');await flush();assert.equal(h.calls.previews.length,1);
      const next=copy(h.current);change(next);h.controller.render(next);pending.resolve(true);await flush();assert.equal(h.calls.applied.length,0);assert.ok(h.calls.notifications.some(note=>/changed/.test(note.text)));h.controller.destroy();
    }
  });
  await check('A retained physical row Delete cannot target reused entity IDs in a replacement project or graph',async()=>{
    for(const change of [snapshot=>{snapshot.project_id=uuid(700);},snapshot=>{snapshot.physical.id=uuid(701);},snapshot=>{snapshot.physical.revision++;},snapshot=>{snapshot.physical.services[0].fields.notes='Different row stamp';}]){
      const h=component();await flush();const stale=h.button('Delete S-0001'),next=copy(h.current);change(next);h.controller.render(next);await flush();stale.emit('click');await flush();assert.equal(h.calls.previews.length,0);assert.equal(h.calls.applied.length,0);h.controller.destroy();
    }
  });
  await check('Current physical row Delete flushes its own pending fields once and then reviews their retained source',async()=>{
    const h=component(graph(),{confirm:async()=>false});await flush();const control=h.input('Service Size (mm) for Pipe');control.value='48 mm';control.emit('input');await h.click('Delete S-0001');
    assert.equal(h.calls.previews.length,2);assert.equal(h.calls.previews[0][0].op,'update');assert.equal(h.current.physical.services[0].fields.size,'48 mm');assert.equal(h.calls.previews[1][0].op,'delete');assert.equal(h.calls.applied.length,1);assert.equal(h.calls.confirmations.length,0);h.controller.destroy();
  });
  await check('Physical row Delete preserves paginated review above100impacts with explicit Yes and Cancel',async()=>{
    const value=graph();value.services=Array.from({length:105},(_,i)=>make(100+i,{service:'Cable'},{display_id:`S-${String(i+1).padStart(4,'0')}`,barrier_id:uuid(1),quantity:1}));
    const index=physical.indexGraph(value),relationships=[...index.values()].map(entry=>({id:entry.entity.id,kind:entry.kind,display_id:entry.entity.display_id,parent_before:entry.entity.barrier_id||entry.entity.defect_id||null,parent_after:entry.entity.barrier_id||entry.entity.defect_id||null,deleted_before:false,deleted_after:true}));
    const reviews=[],h=component(value,{preview:async()=>({preview_id:'large-delete',affected_ids:relationships.map(row=>row.id),changed_ids:relationships.map(row=>row.id),relationships}),ask:async(title,definitions,text,button)=>{reviews.push({title,definitions,text,button});return reviews.length===1?{action:'next'}:null;}});await flush();const before=copy(h.current);await h.click('Delete D-0001');assert.equal(reviews.length,2);assert.ok(reviews[0].text.includes('Showing 1–100'));assert.ok(reviews[1].text.includes('Showing 101–108'));assert.ok(reviews.every(review=>review.title==='Are you sure you want to delete this item?'&&review.button==='Yes'));assert.equal(h.calls.applied.length,0);assert.deepEqual(h.current,before);h.controller.destroy();
    const applied=[],approved=component(value,{preview:async()=>({preview_id:'large-approved',affected_ids:relationships.map(row=>row.id),changed_ids:relationships.map(row=>row.id),relationships}),ask:async()=>({action:'apply'}),apply:async id=>{applied.push(id);return {};}});await flush();await approved.click('Delete D-0001');assert.deepEqual(applied,['large-approved']);approved.controller.destroy();
  });
  console.log(`${passed} physical draft UI checks passed.`);
})().catch(error=>{console.error(error);process.exitCode=1;});
