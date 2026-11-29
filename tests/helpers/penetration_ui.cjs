const fs = require('node:fs');
const vm = require('node:vm');
const copy = value => JSON.parse(JSON.stringify(value));
function definition() {
  const field = (column,label,type,group,format='number',options=[]) => ({column,label,type,group,format,options,units:'',default:null});
  const metadata={id:'penetration',title:'Firestopping Estimator',source_sha256:'penetration-source',capacity:1000,
    // Baseline component fixtures isolate the existing calculation/lifecycle
    // behaviors. Entry-policy cases supply the server's six-field metadata.
    required_item_fields:[],
    defaults:{globals:{J:'No',K:null,L:0,M:0},rows:[{id:'line-1',inputs:{}}]},schedule_defaults:{globals:{J:'No',K:null,L:0,M:0},rows:[]},groups:['Penetration','Products and labour','Additional Allowances','Substrate'],
    // Legacy metadata may still describe globals; current views must not render them.
    global_fields:[field('J','LAFHA','select','Global settings','text',['No','Yes']),field('L','Global Labour','number','Global settings','percent')],
    row_fields:[field('T','Item(s)','text','Penetration','text'),field('U','System','text','Penetration','text'),field('O','Item QTY','number','Penetration'),field('J','Type','select','Penetration','text',['HVAC','Electrical']),field('W','Workers','select','Products and labour','text',['Installer']),field('AG','Material Wastage %','number','Additional Allowances','percent'),field('AW','Length','number','Substrate')],
    output_fields:[field('H','Item total','number','Summary','currency'),field('BQ','Wrap SQM Required','number','Material quantities'),field('DI','Labour days','number','Labour')]};
  metadata.row_fields.find(item=>item.column==='O').step=1;metadata.row_fields.find(item=>item.column==='AG').step=1;metadata.row_fields.find(item=>item.column==='AW').step=5;return metadata;
}
function result(draft,metadata=definition()) {
  return {source_sha256:metadata.source_sha256,draft:copy(draft),definition:copy(metadata),summary:{grand_total:123.456789,materials:65.4321,labour:58.024689,total_days:0.123456},errors:[],
    rows:draft.rows.map(row=>({id:row.id,inputs:copy(row.inputs),outputs:{H:123.456789,BQ:0,DI:'#VALUE!'},errors:[],breakdown:{rows:[{label:'Wrap',unit_prices:[],material_quantities:[{label:'Pipes',value:0,units:'m²'}],material_costs:null,labour_costs:null,task_hours:'#VALUE!'}],totals:{material_costs:65.4321,labour_costs:58.024689,task_hours:'#VALUE!'}}}))};
}
function allowanceDefinition() {
  const metadata=definition();metadata.groups.push('Pipes','SETTINGS');
  metadata.global_fields=[{column:'register_allowance_hours',label:'Register Allowance',group:'SETTINGS',type:'number',format:'number',units:'hrs',options:[],default:.25,min:0,step:.05,source:'application',address:null}];
  for(const draft of [metadata.defaults,metadata.schedule_defaults])draft.globals.register_allowance_hours=.25;
  metadata.row_fields.push({column:'pipe_labour_hours',label:'Pipe Labour',group:'Pipes',type:'number',format:'number',units:'hrs',options:[],default:null,automatic_default:true,source:'application',address:null,min:0});
  metadata.row_fields.push({column:'AL',label:'Diameter',group:'Pipes',type:'number',format:'number',units:'mm',options:[],default:null});
  return metadata;
}
function allowanceResult(draft,metadata=allowanceDefinition(),defaults={register_allowance_hours:.25,pipe_labour_hours:.3}) {
  const response=result(draft,metadata);for(const row of response.rows)row.input_defaults=copy(defaults);return response;
}
function install(context) {
  vm.runInContext(fs.readFileSync('static/calculation-queue.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/library-detail-text.js','utf8'),context);
  vm.runInContext(fs.readFileSync("static/penetration-presentation.js","utf8"),context);
  vm.runInContext(fs.readFileSync('static/penetration-breakdown.js','utf8'),context);
  const source=fs.readFileSync('static/penetration.js','utf8').replace(/\}\)\(\);\s*$/,`globalThis.penAudit={state,calculate,calculateSchedule,addToLibrary,addToSchedule,requestAddToSchedule,updateSchedule,cancelEdit,addRow,removeRow,undoRemove,selectRow,selectGroup,makeControl,renderFields,renderSchedule,renderBreakdown,render,download,downloadItem,changed,definitionFor,queueDiagram,chooseDiagram,setRequest(fn){request=fn;}};})();`);
  vm.runInContext(source,context);
  const audit=context.penAudit,calls=[];
  const setRequest=audit.setRequest;let validation=async()=>({valid:true});
  audit.setRequest=fn=>setRequest((path,payload)=>path.endsWith('/validate-item')?validation(path,payload):fn(path,payload));
  audit.setValidationRequest=fn=>{validation=fn;};
  audit.setRequest(async(path,payload)=>{calls.push({path,payload:copy(payload)});return path.endsWith('/definition')?definition():result(payload.draft);});
  return {audit,api:context.window.CeasefirePenetrations,calls};
}
function harness() {
  const elements=new Map(),timers=new Map(),intervals=new Map();let timerId=0;
  const temporary={viewers:[],downloads:[],urls:[],revoked:[]};
  const matches=(node,selector)=>selector.includes(',')?selector.split(',').some(part=>matches(node,part)):selector.startsWith('[data-penetration-scope=')?node.dataset.penetrationScope===selector.match(/scope="([^"]+)"/)[1]&&node.dataset.penetrationField===selector.match(/field="([^"]+)"/)[1]:selector==='[data-penetration-field]'?node.dataset.penetrationField!==undefined:selector==='[data-penetration-service-route]'?node.dataset.penetrationServiceRoute!==undefined:selector==='[data-penetration-band]'?node.dataset.penetrationBand!==undefined:selector==='[data-library-editor-field]'?node.dataset.libraryEditorField!==undefined:selector==='[data-penetration-remove]'?node.dataset.penetrationRemove!==undefined:false;
  const document={activeElement:null};
  function element(tagName='div') {
    const attrs=new Map();
    return {tagName,dataset:{},children:[],listeners:{},style:{},value:'',textContent:'',hidden:false,isConnected:true,
      setAttribute(key,value){attrs.set(key,String(value));},getAttribute(key){return attrs.get(key);},showModal(){this.open=true;},close(){this.open=false;},
      append(...nodes){for(const child of nodes){child.parentNode=this;child.parentElement=this;this.children.push(child);}},replaceChildren(...nodes){this.children=[];this.append(...nodes);},
      closest(){return null;},remove(){if(this.parentNode)this.parentNode.children=this.parentNode.children.filter(child=>child!==this);this.parentNode=null;this.parentElement=null;},
      querySelectorAll(selector){return this.children.flatMap(child=>[...(matches(child,selector)?[child]:[]),...child.querySelectorAll(selector)]);},
      addEventListener(name,fn){(this.listeners[name]||=[]).push(fn);},async emit(name,detail={}){for(const fn of this.listeners[name]||[])await fn({target:this,currentTarget:this,...detail});},
      click(){if(this.tagName==='a')temporary.downloads.push({filename:this.download,url:this.href});},
      focus(){document.activeElement=this;return this.emit('focus');},blur(){document.activeElement=null;return this.emit('blur');},select(){this.selectionStart=0;this.selectionEnd=this.value.length;},
    };
  }
  const byId=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
  Object.assign(document,{body:element('body'),documentElement:element('html'),getElementById:id=>id==='currency-form'?null:byId(id),createElement:element,querySelectorAll(selector){return [...elements.values()].flatMap(root=>[...(matches(root,selector)?[root]:[]),...root.querySelectorAll(selector)]);}});
  const pricing={inventory:{},rates:{original:{price:1}}},details={client:'Original client'},target={project_token:'original-token'};
  const context={document,window:{CeasefireProject:{configuration:()=>copy(pricing),details:()=>copy(details),downloadTarget:()=>copy(target),changed(){}},CeasefirePenetrationNavigation:{confirm:async()=>true,confirmDelete:async()=>true,notify:async()=>{},show(){},showSchedule(){}}},Intl,Number,String,JSON,Object,Set,Map,Array,Promise,Error,console,
    URL:{createObjectURL(blob){temporary.urls.push(blob);return 'blob:current-item';},revokeObjectURL(url){temporary.revoked.push(url);}},
    setInterval(fn){intervals.set(++timerId,fn);return timerId;},clearInterval(id){intervals.delete(id);},
    setTimeout(fn){timers.set(++timerId,fn);return timerId;},clearTimeout(id){timers.delete(id);}};
  context.window=Object.assign(new EventTarget(),context.window);
  context.window.open=()=>{const viewer={closed:false,opener:{},location:{replace(url){viewer.url=url;}},close(){this.closed=true;}};temporary.viewers.push(viewer);return viewer;};
  let operationFetch;
  Object.defineProperty(context,'fetch',{set(fn){operationFetch=fn;},get(){return(path,options)=>String(path).startsWith('/api/download-progress')?Promise.resolve({ok:true,json:async()=>String(path)==='/api/download-progress'?{token:'fixture-progress-token'}:{state:'preparing',percent:20}}):operationFetch(path,options);}});
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('static/currency.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/downloads.js','utf8'),context);
  const pen=install(context);
  const control=(column,row='line-1')=>[byId('penetration-item-quantity'),byId('penetration-row-fields')].flatMap(root=>root.querySelectorAll('[data-penetration-field]')).find(el=>el.dataset.penetrationField===column&&el.dataset.penetrationRow===(row||''));
  return {context,byId,element,control,pricing,details,target,timers,temporary,...pen};
}
module.exports={copy,definition,result,allowanceDefinition,allowanceResult,install,harness};
