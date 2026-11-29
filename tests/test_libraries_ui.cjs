// Synthetic reference data only. No source workbook or report contents belong in this suite.
const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const copy=value=>JSON.parse(JSON.stringify(value));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
const flush=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};
const walk=node=>[node,...node.children.flatMap(walk)];
const text=node=>walk(node).map(el=>el.textContent).join(' ');
const pageSelect=pane=>walk(pane.pagination).find(el=>el.tagName==='select');
const sizeSelect=pane=>walk(pane.pagination).filter(el=>el.tagName==='select')[1];
async function choose(control,value){control.value=String(value);await control.emit('change');await flush();}
const documentChevron='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="m6 9 6 6 6-6"></path></svg>';
const sourceImages=nodes=>nodes.filter(node=>node.tagName==='img'&&node.getAttribute('aria-hidden')!=='true'&&!(node.className==='calculator-document-icon'&&node.src==='/icons/document.png'&&node.alt===''));
function assertSourceHtmlSafe(nodes){for(const node of nodes)if(node.innerHTML!==undefined){if(node.className==='library-trash-icon'){assert.equal(node.innerHTML,'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 10.5v6M14 10.5v6"></path></svg>');}else{assert.equal(node.className,'calculator-document-chevron');assert.equal(node.innerHTML,documentChevron);}}}
const meta=()=>({notice:'Synthetic local reference library.',libraries:['penetration','technical'].map(id=>({id,title:id,available:true,count:2}))});
const filters=[{key:'category',label:'Category',options:[{value:'sample & test',label:'Sample & test'}]}];
const records=kind=>({items:[{id:kind+'-1',title:'Synthetic '+kind+' record',subtitle:'Source row 10',summary:'Synthetic summary',source_label:'Synthetic source',related_count:1}],offset:0,limit:50,total:1,filters});
const contact='Contact the manufacturer for further information';
const promatContact='https://www.promat.com/en-au/construction/contact-us/get-in-touch/';
const detail=(kind,id)=>({id, illustration_contact_url:promatContact,title:'Synthetic '+id,subtitle:'Literal reference',notice:'Record-specific source qualification.',fields:[{label:'Recorded condition',value:'<img src=x onerror=alert(1)>\nLiteral second line'},{label:'Blank',value:null},{label:'Zero',value:0}],
  sources:[{label:'Synthetic source reference',filename:'synthetic.pdf',document_id:'synthetic-document',page:12,sheet:'Synthetic sheet',row:10,sha256:'synthetic-hash'}],
  links:[{kind:kind==='penetration'?'technical':'penetration',id:kind==='penetration'?'technical-1':'penetration-1',title:'Related synthetic record',relationship:'Recorded reference only'}],images:[{id:'synthetic_image-1',caption:'Synthetic diagram'}]});
function harness(){
  const elements=new Map(),timers=new Map(),calls=[];let timerId=0;
  function element(tagName='div'){
    const attributes=new Map();
    return{tagName,children:[],dataset:{},style:{},listeners:{},textContent:'',value:'',hidden:false,disabled:false,
      get childElementCount(){return this.children.length;},
      get classList(){const node=this;const tokens=()=>String(node.className||'').split(/\s+/).filter(Boolean);return{
        add(...names){node.className=[...new Set([...tokens(),...names])].join(' ');},
        remove(...names){node.className=tokens().filter(name=>!names.includes(name)).join(' ');},
        contains(name){return tokens().includes(name);},
        toggle(name,force){const active=force===undefined?!this.contains(name):Boolean(force);if(active)this.add(name);else this.remove(name);return active;},
      };},
      append(...children){for(let child of children){if(typeof child==='string')child={...element('#text'),textContent:child};child.parentElement=this;child.parentNode=this;this.children.push(child);}},replaceChildren(...children){this.children=[];this.append(...children);},
      querySelectorAll(selector){const tags=selector.split(',');return walk(this).slice(1).filter(child=>tags.includes(child.tagName));},
      addEventListener(name,fn){(this.listeners[name]||=[]).push(fn);},removeEventListener(name,fn){this.listeners[name]=(this.listeners[name]||[]).filter(listener=>listener!==fn);},contains(target){return walk(this).includes(target);},async emit(name,options={}){const event={target:this,defaultPrevented:false,propagationStopped:false,preventDefault(){this.defaultPrevented=true;},stopPropagation(){this.propagationStopped=true;},...options};for(const fn of [...this.listeners[name]||[]])await fn(event);return event;},
      setAttribute(name,value){attributes.set(name,String(value));},getAttribute(name){return attributes.get(name);},focus(options){this.focused=true;this.focusOptions=options;context.document.activeElement=this;},scrollIntoView(options){this.scrolled=true;this.scrollOptions=options;},getBoundingClientRect(){return this.rect||{bottom:96};}};
  }
  const byId=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
  let route=path=>{if(path==='/api/libraries')return meta();const [, , ,kind,id]=path.split('/');return id?detail(kind,decodeURIComponent(id)):records(kind.split('?')[0]);};
  const context={document:{...element('document'),documentElement:element('html'),getElementById:id=>id==='currency-form'?null:byId(id),createElement:element,querySelector:selector=>selector==='.app-top-bar'?byId('synthetic-header'):null},window:{...element('window'),crypto:{randomUUID:()=> '01234567-89ab-cdef-0123-456789abcdef'}},URL,URLSearchParams,AbortController,Map,Set,JSON,Number,String,Object,Array,Promise,Error,console,
    setTimeout(fn){timers.set(++timerId,fn);return timerId;},clearTimeout(id){timers.delete(id);},fetch:async(path,options)=>{calls.push({path,options});const data=await route(path,options);return{ok:!data?.error,status:data?.error?400:200,json:async()=>data};}};
  vm.createContext(context);vm.runInContext(fs.readFileSync('static/currency.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/list-pagination.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/library-detail-text.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/libraries.js','utf8').replace(/\}\)\(\);\s*$/,`globalThis.audit={state,paneFor,loadList,loadDetail,navigate,back,refresh,showList,renderDetail};})();`),context);
  const api=context.window.CeasefireLibraries;
  context.window.CeasefireLibraryNavigation={open:(kind,selection)=>api.open(kind,selection)};
  const pane=kind=>context.audit.paneFor(kind);
  const runTimers=async()=>{const pending=[...timers.values()];timers.clear();for(const fn of pending)await fn();await flush();};
  return{context,api,pane,calls,byId,runTimers,setRoute(fn){route=fn;}};
}
let passed=0;
async function check(name,fn){await fn(harness());passed++;console.log('ok - '+name);}
(async()=>{
  await check('Technical entries omit the manufacturer source panel for both selector imports', async h=>{
    for(const [id, label, url] of [
      ['boss-fixture', 'BOSS Fire System Selector', 'https://bossfire.com/system/fixture/'],
      ['snap-fixture', 'Snap Fire Systems product filter', 'https://docs.snapcollars.com.au/fixture.pdf']
    ]){
      const record={...detail('technical',id),source_label:label,sources:[{label:'Selector record',url}]};
      h.setRoute(path=>path==='/api/libraries'?meta():record);
      await h.api.open('technical',id);
      const pane=h.pane('technical'), nodes=walk(pane.detailPanel);
      assert.equal(pane.detail.id,id);
      assert.equal(nodes.some(n=>n.tagName==='summary' && n.textContent==='Manufacturer sources'),false);
      assert.equal(nodes.some(n=>n.tagName==='a' && n.href===url),false);
      assert.deepEqual(pane.detail.sources,record.sources);
    }
  });
  await check('Legacy source links stay out of BOSS illustration captions',async h=>{
    const url='https://potters.co.nz/passivefire/C/C-SP-POW-001.pdf';
    const source=detail('technical','boss-ceiling');
    h.setRoute(path=>path==='/api/libraries'?meta():source);
    for(const [variant,href] of [['BF-2038-27',url,true],['BF-2039-25',url,false],['BF-2038-27',url+'?other',false]]){
      source.images=[{id:'archived-ceiling',caption:'BOSS Fire drawing '+variant+' — Ceiling cable seal',boss_drawing_url:href}];
      await h.api.open('technical',source.id);
      const nodes=walk(h.pane('technical').detailPanel);
      assert.equal(nodes.some(n=>n.tagName==='a'&&n.href===href),false);
      assert.equal(nodes.filter(n=>n.tagName==='figcaption'&&text(n).trim()===contact).length,1);
    }
  });
  await check('Full-report illustrations open approved originals at the selected page', async h=>{
    const ul='https://media.promat.com/cert_372004_gb/original/-1398617563/ul-eu-00924-cpr---silverseal-hs-compound.pdf?brand=promatconstruction&market=gb';
    const csiro='https://bossfire.com/documents/test-reports/CSIRO-FSP-2084.pdf';
    const holmes='https://bossfire.com/documents/test-reports/148817%20FTR%20V2.1.pdf';
    const empty='No diagram link was present in the supplied selector record.';
    const caption='Synthetic <drawing>';
    const source={...detail('technical','report-diagram'),images:[],fields:[],diagram_status:empty};
    h.setRoute(path=>path==='/api/libraries'?meta():source);
    for(const [url,page,fields] of [[ul,12,[]],[csiro,34,[{label:'Diagrams & Figures',value:empty}]],[holmes,16,[]]]) {
      source.fields=fields;
      source.boss_report_diagram={url,page,caption};
      const before=copy(source);
      await h.api.open('technical',source.id);
      const panel=h.pane('technical').detailPanel, nodes=walk(panel);
      assert.equal(nodes.some(n=>n.tagName==='dt'&&n.textContent==='Illustration'),false);
      const link=nodes.find(n=>n.tagName==='a'&&n.href===url+'#page='+page);
      assert.equal(link.href,url+'#page='+page);
      assert.equal(link.target,'_blank'); assert.equal(link.rel,'noopener noreferrer');
      assert.equal(link.textContent,caption+' (full PDF)');
      assert.equal(nodes.some(n=>n.textContent===empty),false);
      assert.equal(sourceImages(nodes).length,0); assertSourceHtmlSafe(nodes);
      assert.deepEqual(source,before);
    }
    source.fields=[];
    for(const diagram of [{url:csiro+'#page=4',page:7,caption},{url:'https://example.com/report.pdf',page:7,caption},
      {url:ul,page:0,caption},{url:ul,page:'2',caption},{url:ul,page:2,caption:' '}]) {
      source.boss_report_diagram=diagram;
      await h.api.open('technical',source.id);
      const nodes=walk(h.pane('technical').detailPanel);
      assert.equal(nodes.some(n=>n.tagName==='dt'&&n.textContent==='Illustration'),false);
      assert.ok(nodes.some(n=>n.textContent===empty));
    }
  });
  await check('Technical detail hides related Technical records and keeps linked Firestopping items', async h => {
    const source = {...detail('technical', 'reference-a'), related_technical_records: [
      {kind: 'technical', id: 'reference-b', title: 'Related fixture'}]};
    h.setRoute(path => path === '/api/libraries' ? meta() : source);
    await h.api.open('technical', source.id);
    const detailPane = h.pane('technical').detailPanel;
    assert.doesNotMatch(text(detailPane), /Related Technical records|Related fixture/);
    assert.match(text(detailPane), /Related firestopping records/);
    assert.ok(walk(detailPane).some(el => el.dataset.libraryRelated === 'penetration-1'));
  });
  await check('Record and field artwork share one position before reports, including linked illustrations and status only', async h=>{
    const report = {label:'Report Number',value:'FAS-123'};
    const install = {label:'Installation Details',value:'1. Fit the seal.'};
    const sheet = {id:'diagram_1',caption:'Drawing A'};
    const fixture = detail('technical','diagram-order');
    h.setRoute(path=>path==='/api/libraries'?meta():fixture);
    for (const [extraFields, images, status, reportDiagram, expected] of [
      [[], [sheet], '', null, ['Installation Details','Illustration','Report Number']],
      [[], [], 'Original drawing note.', null, ['Installation Details','Report Number']],
      [[{label:'Diagrams & Figures',value:'Detail A',images:[{id:'field_2',caption:'Drawing B'}]}],
        [sheet], '', null, ['Installation Details','Illustration','Report Number']],
      [[], [], '', {url:'https://bossfire.com/documents/test-reports/CSIRO-FSP-2084.pdf',page:8,caption:'Drawing C'},
        ['Installation Details','Report Number']],
      [[], [], '', null, ['Installation Details','Report Number']]
    ]) {
      Object.assign(fixture,{fields:[install,...extraFields,report],images,diagram_status:status,boss_report_diagram:reportDiagram});
      const before = copy(fixture);
      await h.api.open('technical',fixture.id);
      const dl = h.pane('technical').detailPanel.children.find(el=>el.tagName==='dl');
      assert.deepEqual(dl.children.map(pair=>pair.children[0].textContent),expected);
      const nodes = walk(dl);
      assert.ok(!nodes.some(node=>node.textContent==='Not recorded'));
      assert.equal(sourceImages(nodes).length,images.length+extraFields.length);
      if (images.length) assert.ok(sourceImages(nodes).every(n=>n.getAttribute('alt')==='Illustration'));
      if (status) assert.equal(walk(h.pane('technical').detailPanel).filter(n=>n.textContent===status).length,1);
      if (reportDiagram) assert.equal(walk(h.pane('technical').detailPanel).filter(n=>n.tagName==='a'&&n.href===reportDiagram.url+'#page=8').length,1);
      assert.deepEqual(fixture,before);
    }
  });
  await check('Single and paired illustrations retain their manufacturer contact without descriptive captions',async h=>{
    const product = {id:'product',caption:'Product drawing description'};
    const installation = {id:'installation',caption:'Installation drawing description',installation_detail:'Source figure and installation commentary'};
    const fixture = detail('technical','installation-figures');
    h.setRoute(path=>path==='/api/libraries'?meta():fixture);
    for (const images of [[product],[product,installation]]) {
      fixture.images = images;
      await h.api.open('technical',fixture.id);
      const figures = walk(h.pane('technical').detailPanel).filter(el=>el.tagName==='figure');
      assert.equal(figures.length,images.length);
      for (const [index,figure] of figures.entries()) {
        const tags = figure.children.map(child=>child.tagName);
        assert.deepEqual(tags,images.length===1 ? ['img','figcaption'] : ['strong','img','figcaption']);
        const expected = images.length===1 ? 'Illustration' : ['Product','Installation detail'][index];
        const image = figure.children.find(child=>child.tagName==='img');
        assert.equal(image.getAttribute('alt'),expected);
        const link = figure.children.at(-1).children[0];
        assert.equal(link.textContent,contact);
        assert.equal(link.href,promatContact);
      }
    }
  });
  await check('Reviewed report pipes are literal presentation while captions and native links stay separate',async h=>{
    const labels=['FAS190234','FAS190235'],url='https://systems.tbafirefly.com.au/reports';
    const report={label:'Report Number',value:labels.join('\n'),report_separator:' | ',report_links:labels.map(label=>({label,url}))},before=copy(report);
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','fas190235-system-v1'),fields:[report]}));
    await h.api.open('technical','fas190235-system-v1');const pane=h.pane('technical');
    const reportPair=()=>walk(pane.detailPanel).find(node=>node.className==='library-record-field'&&node.children[0].textContent==='Report Number');
    const pair=reportPair(),paragraph=pair.children[1].children[0];
    assert.equal(pair.children[1].children.length,1);assert.deepEqual(paragraph.children.map(node=>node.tagName),['a','span','a']);
    assert.deepEqual(paragraph.children.map(node=>node.textContent),[labels[0],' | ',labels[1]]);
    for(const anchor of paragraph.children.filter(node=>node.tagName==='a')){assert.equal(anchor.href,url);assert.equal(anchor.target,'_blank');assert.equal(anchor.rel,'noopener noreferrer');}
    assert.deepEqual(report,before);assertSourceHtmlSafe(walk(pair));
    report.report_links[0].url='javascript:alert(1)';h.context.audit.renderDetail(pane);
    const unsafePair=reportPair();
    assert.equal(walk(unsafePair).filter(node=>node.tagName==='a').length,0,'Unsafe report URLs never become native links');
  });
  await check('Related Firestopping lists start at two and expand without changing links or unlink authority',async h=>{
    for(const count of [0,1,2,3,117]){
      const links=Array.from({length:count},(_,index)=>({kind:'penetration',id:`penetration-${index}`,title:`Related item ${index}`,relationship:'Retained source'}));
      const source={...detail('technical','technical-1'),links},before=copy(source);
      h.setRoute(path=>path==='/api/libraries'?meta():source);
      await h.api.open('technical',source.id);const pane=h.pane('technical');
      const section=pane.detailPanel.children.find(node=>node.className==='library-detail-section');
      const targets=()=>walk(section).filter(node=>node.dataset.libraryRelated);
      const more=walk(section).find(node=>node.tagName==='button'&&node.textContent==='Show more related records');
      assert.equal(targets().length,Math.min(count,2));assert.equal(Boolean(more),count>2);
      if(more){
        assert.equal(more.getAttribute('aria-expanded'),'false');let shown=2;
        while(!more.hidden){await more.emit('click');assert.equal(h.context.document.activeElement.dataset.libraryRelated,links[shown].id);shown=Math.min(count,shown+50);assert.equal(targets().length,shown);}
        assert.equal(more.getAttribute('aria-expanded'),'true');
      }
      assert.equal(walk(section).filter(node=>node.dataset.libraryUnlink).length,count);
      assert.deepEqual(targets().map(node=>node.dataset.libraryRelated),links.map(link=>link.id));
      assert.deepEqual(source,before);assert.ok(h.calls.every(call=>!call.options?.method||call.options.method==='GET'));
    }
  });
  await check('Firestopping Category and opening Type keep distinct detail labels',async h=>{
    const fields=[{label:'Category',column:'J',value:'Electrical & Communications'},
      {label:'Services',column:'K',value:'D1 Power Cables'},
      {label:'Type',column:'L',value:'Oversized core hole'},
      {label:'Type',column:'J',value:'Legacy category'}],before=copy(fields);
    h.setRoute(path=>path==='/api/libraries'?meta():{...detail('penetration','penetration-1'),fields});
    await h.api.open('penetration','penetration-1');
    const labels=walk(h.pane('penetration').detailPanel).filter(node=>node.tagName==='dt').map(node=>node.textContent);
    assert.deepEqual(labels,['Category','Services','Type','Category','Illustration']);
    assert.deepEqual(fields,before);
  });
  await check('Compact list and link-picker wording preserves source objects and exact record IDs',async h=>{
    const item={...records('technical').items[0],title:'FIREFLYPenowrap with minimum 50 mm',subtitle:'Maximum 120 mm only',summary:'Use the wall requirements.',source_label:'Penowrap with report 123'},before=copy(item);
    h.setRoute(path=>path==='/api/libraries'?meta():path.startsWith('/api/libraries/technical')?{...records('technical'),items:[item]}:records('penetration'));
    await h.api.open('technical');const pane=h.pane('technical'),nodes=walk(pane.results);
    assert.equal(nodes.find(n=>n.dataset.libraryRecord).textContent,'Wrap w/ min. 50 mm');
    assert.equal(nodes.find(n=>n.dataset.libraryRecord).dataset.libraryRecord,'technical-1');
    assert.match(text(pane.results),/Max\. 120 mm only/);assert.match(text(pane.results),/Use wall requirements\./);assert.doesNotMatch(text(pane.results),/Penowrap/i);
    await h.api.open('penetration');const fire=h.pane('penetration');await walk(fire.results).find(n=>n.dataset.libraryLink).emit('click');await flush();
    assert.equal(fire.linkSession.choices[0].value,'technical-1');assert.match(text(fire.linkSession.results),/Wrap w\/ min\. 50 mm/);assert.doesNotMatch(text(fire.linkSession.results),/Penowrap/i);
    assert.deepEqual(item,before);
  });
  await check('Selector display titles omit only numeric IDs and counts across lists, details, related rows and picker',async h=>{
    const items=[
      {id:'promat-123',title:'Promat: 123 — Cable — -/120/120',subtitle:'FC12345 · Wall · 2 selector variants',source_label:'Promat Australian Selector'},
      {id:'trafalgar-selector-456',title:'Trafalgar: 456 — Pipe — 50 mm',subtitle:'Wall · 1 selector variant',source_label:'Trafalgar selector'},
      {id:'fas190235-v11a',title:'Firefly: V11A — Cable',subtitle:'FAS190235 · -/120/120',source_label:'Firefly report'},
      {id:'boss-123',title:'BOSS: 123 — 50 mm pipe',subtitle:'-/120/120',source_label:'BOSS source'},
    ];
    const expected=['Promat — Cable — -/120/120','Trafalgar — Pipe — 50 mm','Firefly: V11A — Cable','BOSS: 123 — 50 mm pipe'];
    const sources=items.map(item=>({...detail('technical',item.id),...item,fields:[{label:'ID',value:item.id==='promat-123'?'sys_var_123_au (+2 variants listed below)':item.id==='trafalgar-selector-456'?'456':item.id==='boss-123'?'123':'V11A'},{label:'Service size',value:'50 mm'}]}));
    const fire={...detail('penetration','penetration-1'),links:items.map(item=>({...item,kind:'technical'}))};
    const before=copy({items,sources,fire});
    h.setRoute(path=>path==='/api/libraries'?meta():path.startsWith('/api/libraries/technical?')?{...records('technical'),items,total:items.length}:path.startsWith('/api/libraries/technical/')?sources.find(item=>path.endsWith('/'+item.id)):path.startsWith('/api/libraries/penetration?')?records('penetration'):fire);
    await h.api.open('technical');let pane=h.pane('technical');
    assert.deepEqual(walk(pane.results).filter(n=>n.dataset.libraryRecord).map(n=>n.textContent),expected);
    assert.doesNotMatch(text(pane.results),/selector variants?|Australian Selector|Trafalgar selector|Firefly report|BOSS source/);
    assert.match(text(pane.results),/FC12345/);
    for(const [index,source] of sources.entries()){
      await h.api.open('technical',source.id);pane=h.pane('technical');const nodes=walk(pane.detailPanel);
      assert.equal(nodes.find(n=>n.tagName==='h3').textContent,expected[index]);
      assert.equal(nodes.filter(n=>n.tagName==='dt'&&n.textContent==='ID').length,index<2?0:1);
      assert.match(text(pane.detailPanel),/50 mm/);assert.equal(pane.selected,source.id);
      assert.doesNotMatch(text(pane.detailPanel),/selector variants?|Source information|Synthetic source reference/);
    }
    await h.api.open('penetration','penetration-1');pane=h.pane('penetration');
    const more=walk(pane.detailPanel).find(n=>n.tagName==='button'&&n.textContent==='Show more related records');
    assert.equal(walk(pane.detailPanel).filter(n=>n.dataset.libraryRelated).length,2);await more.emit('click');
    assert.deepEqual(walk(pane.detailPanel).filter(n=>n.dataset.libraryRelated).map(n=>n.textContent),expected);
    assert.deepEqual(walk(pane.detailPanel).filter(n=>n.dataset.libraryRelated).map(n=>n.dataset.libraryRelated),items.map(item=>item.id));
    await h.api.open('penetration',{list:true});pane=h.pane('penetration');await walk(pane.results).find(n=>n.dataset.libraryLink).emit('click');await flush();
    assert.deepEqual(walk(pane.linkSession.results).filter(n=>n.tagName==='strong').map(n=>n.textContent),expected);
    assert.deepEqual(copy(pane.linkSession.choices.map(n=>n.value)),items.map(item=>item.id));
    assert.doesNotMatch(text(pane.linkSession.results),/selector variants?|Australian Selector|Trafalgar selector|Firefly report|BOSS source/);
    assert.deepEqual({items,sources,fire},before);
  });
  await check('Selected configuration and source code stay visible while variant actions keep their original target', async h => {
    const id = 'tv-' + '1'.repeat(40), source_code = 'sys_var_1165_au';
    const configuration = 'Pipe with minimum 25 mm wrap (see Table 7)';
    const title = 'Promat: ' + source_code + ' — ' + configuration;
    const fields = [{label:'ID', value:source_code}, {label:'Manufacturer', value:'Promat'}];
    const item = {...detail('technical', id), id, title, source_code, configuration, fields, images:[]};
    h.setRoute(path => {
      if (path === '/api/libraries') return meta();
      if (path.endsWith('/edit')) return {revision:0, filters:[], record:{...item, filter_values:{}}};
      return path.includes('?') ? {...records('technical'), items:[item]} : item;
    });
    await h.api.open('technical');
    const pane = h.pane('technical'), row = walk(pane.results).find(node => node.dataset.libraryRecord === id);
    assert.equal(row.textContent, title);
    await row.emit('click'); await flush();
    assert.equal(pane.selected, id);
    const nodes = walk(pane.detailPanel);
    assert.equal(nodes.find(node => node.tagName === 'h3').textContent, title);
    assert.ok(nodes.some(node => node.tagName === 'dd' && node.textContent === source_code));
    assert.doesNotMatch(text(pane.detailPanel), /tv-/);
    assert.ok(nodes.every(node => !String(node.getAttribute('aria-label') || '').includes(id)));
    assert.ok(nodes.some(node => node.dataset.libraryAdd === id));
    assert.ok(nodes.every(node => !node.dataset.libraryEdit && !node.dataset.libraryDelete));
  });
  await check('Promat and Trafalgar real technical IDs remain visible and source-information fields stay hidden in both libraries',async h=>{
    for(const kind of ['technical','penetration'])for(const id of ['promat-v11a','trafalgar-selector-h28a']){
      const source={...detail(kind,id),title:'Promat: V11A — Pipe',fields:[{label:'ID',value:'V11A'},{label:'Source information',value:'Internal source note'}]},before=copy(source);
      h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open(kind,id);
      assert.match(text(h.pane(kind).detailPanel),/ID V11A/);assert.doesNotMatch(text(h.pane(kind).detailPanel),/Source information|Internal source note/);assert.deepEqual(source,before);
    }
  });
  await check('Mandarin library headings and shared filter choices translate while source table columns stay literal',async h=>{
    h.context.window.CeasefireI18n=require('./helpers/localized_i18n.cjs')();
    await h.api.open('penetration');const pane=h.pane('penetration');
    assert.ok(text(pane.list).includes(h.context.window.CeasefireI18n.translate('Search {0}',[h.context.window.CeasefireI18n.term('Firestopping Library')])));
    assert.equal(walk(pane.filterControls).find(el=>el.dataset.libraryFilter==='technical_reference'),undefined);
    const category=walk(pane.filterControls).find(el=>el.dataset.libraryFilter==='category');assert.equal(category.children[0].value,'');
    assert.equal(category.children[0].textContent,h.context.window.CeasefireI18n.translate('All {0}',[h.context.window.CeasefireI18n.term('Category')]));
    h.setRoute(path=>path==='/api/libraries'?meta():{...detail('technical','technical-1'),fields:[{label:'Source data',table:{columns:['Board','Primer','Home'],rows:[['Home','Board','Primer']]}}]});
    await h.api.open('technical','technical-1');const headings=walk(h.pane('technical').detailPanel).filter(el=>el.tagName==='th');
    assert.deepEqual(headings.map(el=>el.textContent),['Board','Primer','Home']);
  });
  await check('Localized library chrome preserves source facet and manufacturer names matching catalog keys',async h=>{
    const localized=(source,args=[])=>'translated:'+String(source).replace(/\{(\d+)\}/g,(match,index)=>index<args.length?String(typeof args[index]==='function'?args[index]():args[index]):match);
    h.context.window.CeasefireI18n={text(element,source,args){element.textContent=localized(source,args);return element;},attr(element,name,source,args){element.setAttribute(name,localized(source,args));return element;},translate:localized};
    const names=['Board','Primer','Home'];
    h.setRoute(path=>path==='/api/libraries'?meta():{...records('penetration'),filters:[{key:'manufacturer',label:'Manufacturer',options:names.map(name=>({value:name,label:name}))}],counts:{total:3,manufacturers:names.map(name=>({name,count:1})),unlinked:0}});
    await h.api.open('penetration');const pane=h.pane('penetration'),control=pane.filterControls.children[0].children[1];
    assert.deepEqual(control.children.slice(1).map(option=>option.textContent),names);assert.deepEqual(control.children.slice(1).map(option=>option.value),names);
    assert.match(control.children[0].textContent,/^translated:/);
  });
  await check('Project library drafts remain accessible when the shared source library is unavailable',async h=>{
    const opened=[];let records=[{id:'orphan-record',title:'Saved project copy',library_id:'PROJECT-1'}];
    h.context.window.CeasefireLibraryEditor={projectRecords:()=>records,open:async id=>opened.push(id)};
    h.setRoute(()=>({libraries:[{id:'penetration',available:false,notice:'Source unavailable'}]}));await h.api.open('penetration');
    const pane=h.pane('penetration');assert.equal(pane.projectDrafts.hidden,false);assert.match(text(pane.projectDrafts),/Saved project copy/);
    await walk(pane.projectDrafts).find(node=>node.dataset.projectLibraryDraft==='orphan-record').emit('click');assert.deepEqual(opened,['orphan-record']);assert.equal(h.calls.length,1);
    records=[];h.api.projectChanged();assert.equal(pane.projectDrafts.hidden,true);
  });
  await check('Opening is lazy and a revisited list retains its controls, query and fetched data',async h=>{
    assert.equal(h.calls.length,0);await h.api.open('penetration');const pane=h.pane('penetration'),search=pane.searchInput;
    assert.deepEqual(h.calls.map(call=>call.path),['/api/libraries','/api/libraries/penetration?offset=0&limit=50']);assert.equal(pane.results.children.length,1);assert.equal(search.maxLength,400);
    assert.equal(pane.refresh.children[0].textContent,'↻');assert.equal(pane.refresh.getAttribute('aria-label'),'Refresh');assert.equal(pane.refresh.title,'Refresh');assert.match(pane.refresh.className,/refresh-button/);
    await h.api.open('technical');await h.api.open('penetration');assert.equal(pane.searchInput,search);assert.equal(h.calls.length,3);assert.equal(pane.results.getAttribute('aria-busy'),'false');
  });
  await check('Search and filters use encoded server queries; page controls retain all active filters',async h=>{
    h.setRoute(path=>{
      if(path==='/api/libraries')return meta();
      const query=new URL('http://local'+path).searchParams,offset=Number(query.get('offset')),limit=Number(query.get('limit'));
      return {...records('penetration'),total:105,offset,limit,items:Array.from({length:Math.min(limit,105-offset)},(_,i)=>({id:'record-'+(i+offset),title:'Synthetic item '+(i+offset)}))};
    });
    await h.api.open('penetration');const pane=h.pane('penetration');pane.searchInput.value='  cable & wall / test  ';await pane.searchInput.emit('input');await h.runTimers();
    assert.match(h.calls.at(-1).path,/search=cable\+%26\+wall\+%2F\+test/);
    const control=walk(pane.filterControls).find(node=>node.tagName==='select');control.value='sample & test';await control.emit('change');await flush();assert.match(h.calls.at(-1).path,/category=sample\+%26\+test/);
    assert.equal(sizeSelect(pane).value,'50');assert.equal(pane.results.children.length,50);
    assert.deepEqual(sizeSelect(pane).children.map(el=>el.value),['10','25','50','100','200']);
    await choose(pageSelect(pane),2);assert.match(h.calls.at(-1).path,/offset=50/);assert.match(h.calls.at(-1).path,/category=/);
    await choose(sizeSelect(pane),25);assert.equal(pageSelect(pane).value,'1');assert.equal(pane.results.children.length,25);
    await choose(pageSelect(pane),5);assert.match(h.calls.at(-1).path,/offset=100&limit=25/);assert.equal(pane.results.children.length,5);
    assert.match(text(pane.pagination),/of 5 \(105 total items\)/);assert.match(text(pane.count),/101–105/);
    await choose(sizeSelect(pane),200);assert.equal(pane.results.children.length,105);assert.equal(pageSelect(pane).disabled,true);
  });
  await check('A late search response cannot replace the newer search result',async h=>{
    await h.api.open('penetration');const pane=h.pane('penetration'),old=deferred();
    h.setRoute(path=>path.includes('search=old')?old.promise:{...records('penetration'),items:[{id:'new',title:'Newest result'}]});
    pane.searchInput.value='old';await pane.searchInput.emit('input');const first=h.runTimers();await flush();
    pane.searchInput.value='new';await pane.searchInput.emit('input');await h.runTimers();old.resolve({...records('penetration'),items:[{id:'old',title:'Stale result'}]});await first;
    assert.match(text(pane.results),/Newest result/);assert.doesNotMatch(text(pane.results),/Stale result/);
  });
  await check('Wall, floor and ceiling default orientation while manual changes stay selected',async h=>{
    const options = [['Plasterboard wall','Walls'],['CLT floor','Floors'],['Test ceiling','Ceilings'],['Other','Other']].map(([value,group])=>({value,group}));
    const definitions = [{key:'substrate',label:'Substrate',options},{key:'orientation',label:'Orientation',options:['Horizontal','Vertical']}];
    h.setRoute(path=>path==='/api/libraries'?meta():({...records('technical'),filters:definitions}));
    await h.api.open('technical'); const pane=h.pane('technical');
    const change=async (key,value)=>{const control=walk(pane.filterControls).find(node=>node.dataset.libraryFilter===key);control.value=value;await control.emit('change');await flush();return new URL('http://local'+h.calls.at(-1).path).searchParams.get('orientation');};
    assert.equal(await change('substrate','Plasterboard wall'),'Vertical');
    assert.equal(await change('orientation','Horizontal'),'Horizontal');
    assert.equal(await change('substrate','Other'),'Horizontal');
    assert.equal(await change('orientation','Vertical'),'Vertical');
    assert.equal(await change('substrate','CLT floor'),'Horizontal');
    assert.equal(await change('orientation','Vertical'),'Vertical');
    assert.equal(await change('substrate','Test ceiling'),'Horizontal');
  });
  await check('Substrate filter replaces Table and carries its selection through search and paging',async h=>{
    const options=['Plasterboard wall','Concrete/masonry wall','CLT floor'].map(value=>({value,label:value}));
    h.setRoute(path=>path==='/api/libraries'?meta():({...records('technical'),total:105,offset:Number(new URL('http://local'+path).searchParams.get('offset')),filters:[{key:'substrate',label:'Substrate',options}]}));
    await h.api.open('technical');const pane=h.pane('technical');
    assert.match(text(pane.filterControls),/Substrate/);assert.doesNotMatch(text(pane.filterControls),/\bTable\b/);
    const control=walk(pane.filterControls).find(node=>node.dataset.libraryFilter==='substrate');
    control.value='Concrete/masonry wall';await control.emit('change');await flush();
    assert.equal(new URL('http://local'+h.calls.at(-1).path).searchParams.get('substrate'),'Concrete/masonry wall');
    pane.searchInput.value='synthetic';await pane.searchInput.emit('input');await h.runTimers();
    await choose(pageSelect(pane),2);
    const query=new URL('http://local'+h.calls.at(-1).path).searchParams;
    assert.equal(query.get('substrate'),'Concrete/masonry wall');assert.equal(query.get('search'),'synthetic');assert.equal(query.get('offset'),'50');
  });
  await check('Full technical detail hides source information and displays an accessible illustration preview',async h=>{
    await h.api.open('technical','technical-1');const pane=h.pane('technical'),nodes=walk(pane.detailPanel);
    assert.match(text(pane.detailPanel),/<img src=x onerror=alert\(1\)>/);assert.match(text(pane.detailPanel),/Literal second line/);assert.doesNotMatch(text(pane.detailPanel),/Not recorded/);assert.match(text(pane.detailPanel),/Zero 0/);
    assert.equal(nodes.filter(node=>node.tagName==='a'&&node.href.includes('documents/')).length,0);
    assert.equal(nodes.filter(node=>node.className==='library-source').length,0);assert.doesNotMatch(text(pane.detailPanel),/Source information|Synthetic source reference|synthetic\.pdf|Synthetic sheet|AI generated|AI replica/);
    assert.equal(pane.detail.sources[0].filename,'synthetic.pdf');
    const image=nodes.find(node=>node.tagName==='img'&&node.src==='/api/libraries/images/synthetic_image-1/preview');
    assert.equal(image.loading,'lazy');assert.equal(image.getAttribute('alt'),'Illustration');
    assert.equal(image.parentElement.tagName,'figure');assert.equal(image.draggable,false);
    for(const event of ['contextmenu','dragstart']) assert.equal((await image.emit(event)).defaultPrevented,true);
    const children=pane.detailPanel.children,fields=children.find(node=>node.tagName==='dl'),gallery=nodes.find(node=>node.getAttribute('aria-label')==='Illustration');
    const sections=children.filter(node=>node.className==='library-detail-section');
    assert.ok(fields.contains(gallery));assert.ok(children.indexOf(fields)<children.indexOf(sections[0]));
    assert.equal(fields.children.at(-1).children[0].textContent,'Illustration');
    assert.match(text(sections[0]),/Related firestopping records/);assert.equal(sections.length,1);
    assertSourceHtmlSafe(nodes);assert.equal(nodes.filter(node=>node.innerHTML!==undefined).length,1);assert.doesNotMatch(text(pane.detailPanel),/Source fingerprint|synthetic-hash/);assert.match(text(pane.detailPanel),/Related firestopping records/);
    const heading=nodes.find(node=>node.tagName==='h3');assert.equal(heading.focusOptions.preventScroll,true);assert.equal(pane.detailPanel.scrolled,true);assert.equal(heading.scrolled,undefined,'Keep Back navigation above the heading inside the scrolled view.');
    assert.equal(pane.detailPanel.children.filter(node=>node.textContent==='Record-specific source qualification.').length,1);assert.equal(pane.notice,undefined,'The general library notice is absent.');assert.equal(h.byId('technical-library-workspace').contains(pane.detailPanel),true);
  });
  await check('Reviewed AI replicas show the exact caption without original links or source-image fallback',async h=>{
    const assignedSources=[],create=h.context.document.createElement;
    h.context.document.createElement=tag=>{const el=create(tag);if(tag==='img'){let src;Object.defineProperty(el,'src',{get(){return src;},set(value){src=value;assignedSources.push(value);}});}return el;};
    const source={...detail('technical','technical-1'),image_replicas:{'synthetic_image-1':'/api/libraries/replicas/synthetic_image-1','field-image':'/api/libraries/replicas/field-image'},fields:[{label:'Manufacturer',value:'Promat'},{label:'Diagrams & Figures',value:'',images:[{id:'field-image',caption:'Field detail'}]}]};
    const before=copy(source);h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('technical','technical-1');const nodes=walk(h.pane('technical').detailPanel);
    const previewImages=sourceImages(nodes);
    assert.equal(previewImages.length,2);
    assert.deepEqual(assignedSources.filter(src=>src.startsWith('/api/libraries/')),['/api/libraries/images/field-image/preview','/api/libraries/images/synthetic_image-1/preview']);
    assert.equal(nodes.filter(node=>node.tagName==='a'&&node.href.startsWith('/api/libraries/')).length,0);
    assert.deepEqual(nodes.filter(node=>node.tagName==='figcaption').map(node=>text(node).trim()),Array(2).fill(contact));
    assert.equal(nodes.filter(node=>node.tagName==='a'&&node.href===promatContact).length,2);
    assert.ok(nodes.some(node=>node.tagName==='dt'&&node.textContent==='Illustration'));
    for(const image of previewImages){const url=image.src;await image.emit('error');assert.equal(image.src,url);}
    assert.doesNotMatch(text(h.pane('technical').detailPanel),/Open original source image|check original/);assert.deepEqual(source,before);
  });
  await check('Shared artwork uses each entry contact, with unsafe destinations left inactive',async h=>{
    const id='tv-'+'7'.repeat(40);
    for(const [url,expected] of [[promatContact,promatContact],['https://bossfire.com/contact-us/','https://bossfire.com/contact-us/'],['javascript:alert(1)',null],['https://user@bossfire.com/contact-us/',null],[null,null]]){
      const source={...detail('technical',id),illustration_contact_url:url,images:[{id:'shared',caption:'Old caption',caption_url:'https://example.org/untrusted'}],fields:[]};
      h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('technical',id);
      const caption=walk(h.pane('technical').detailPanel).find(n=>n.tagName==='figcaption');
      assert.equal(text(caption).trim(),contact);assert.equal(caption.getAttribute('lang'),'en');
      assert.deepEqual(walk(caption).filter(n=>n.tagName==='a').map(n=>n.href),expected?[expected]:[]);
    }
  });
  await check('Technical general notices stay absent while record errors and retry controls remain visible',async h=>{
    h.setRoute(path=>path==='/api/libraries'?meta():path.includes('?')?records('technical'):{error:'This linked library record was removed.'});await h.api.open('technical');const pane=h.pane('technical');assert.equal(walk(h.byId('technical-library-workspace')).some(node=>node.classList.contains('library-notice')),false);
    await h.api.open('technical','removed record');assert.match(h.calls.at(-1).path,/\/technical\/removed%20record$/);assert.match(text(pane.detailPanel),/linked library record was removed/);assert.equal(pane.detailPanel.getAttribute('aria-busy'),'false');assert.equal(walk(h.byId('technical-library-workspace')).some(node=>node.classList.contains('library-notice')),false);
    h.setRoute(path=>path==='/api/libraries'?meta():detail('technical','removed record'));await walk(pane.detailPanel).find(node=>node.textContent==='Retry record').emit('click');await flush();assert.match(text(pane.detailPanel),/Record-specific source qualification/);assert.doesNotMatch(text(pane.detailPanel),/linked library record was removed/);assert.equal(walk(h.byId('technical-library-workspace')).some(node=>node.classList.contains('library-notice')),false);
  });
  await check('Consolidated source IDs stay internal without changing historical navigation',async h=>{
    const source={...detail('technical','alias-source'),consolidated_ids:['canonical-source','alias-source'],canonical_id:'canonical-source'};
    h.setRoute(path=>path==='/api/libraries'?meta():source);
    await h.api.open('technical','alias-source');
    assert.doesNotMatch(text(h.pane('technical').detailPanel),/Consolidated source IDs|canonical-source/);
    assert.deepEqual(h.pane('technical').detail.consolidated_ids,['canonical-source','alias-source']);
    assert.equal(h.pane('technical').detail.id,'alias-source');
    assert.equal(h.pane('technical').selected,'alias-source');
  });
  await check('Firestopping labels and diagrams omit workbook locations while retaining technical captions and source data',async h=>{
    const source={...detail('penetration','source'),fields:[{label:'Item(s)',value:'Two insulated pipes'},{label:'System',value:'Install both face seals'},{label:'Service Size or Diameter',value:'Not stated'}],images:[
      {id:'diagram-1',caption:'Source diagram · CALC!S6'},
      {id:'diagram-2',caption:'Pair coil seal — CALC!$S$53'},
      {id:'diagram-3',caption:'Alternative view · CALC row 53'},
      {id:'diagram-4',caption:'Rated assembly H2 — 120 minutes'}
    ]},before=copy(source);
    h.setRoute(path=>path==='/api/libraries'?meta():path.includes('?')?({...records('penetration'),items:[{id:'source',title:'FL-ID-001',source_label:'CALC row 53'}]}):source);
    await h.api.open('penetration');assert.doesNotMatch(text(h.pane('penetration').results),/CALC row 53/);
    await h.api.open('penetration','source');const panel=h.pane('penetration').detailPanel,nodes=walk(panel);
    assert.ok(panel.children.findIndex(node=>node.tagName==='dl')<panel.children.findIndex(node=>node.className==='library-detail-section'));
    assert.deepEqual(nodes.filter(node=>node.tagName==='dt').map(node=>node.textContent),['Description','System/Install Details','Service Size or Diameter','Illustration']);
    assert.match(text(panel),/Two insulated pipes.*Install both face seals.*Not stated/);assert.doesNotMatch(text(panel),/CALC|Item\(s\)/);
    assert.deepEqual(nodes.filter(node=>node.tagName==='figcaption').map(n=>text(n).trim()),Array(4).fill(contact));
    assert.ok(sourceImages(nodes).every(n=>n.getAttribute('alt')==='Illustration'));
    assert.ok(sourceImages(nodes).every(image=>image.src.endsWith('/preview') && image.draggable===false));
    assert.equal(nodes.filter(node=>node.tagName==='a'&&node.href.includes('/images/')).length,0);
    await h.api.open('technical','source');assert.deepEqual(walk(h.pane('technical').detailPanel).filter(n=>n.tagName==='figcaption').map(n=>text(n).trim()),Array(4).fill(contact));assert.deepEqual(source,before);
  });
  await check('A saved Firestopping source diagram replaces the immutable gallery in the library detail',async h=>{
    const source={...detail('penetration','penetration-1'),diagram:{available:true,custom:true,url:'/api/libraries/penetration/penetration-1/image'},images:[{id:'original-source',caption:'Original source diagram'}]};
    h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('penetration','penetration-1');
    const nodes=walk(h.pane('penetration').detailPanel),images=nodes.filter(node=>node.tagName==='img'&&node.getAttribute('aria-hidden')!=='true'),links=nodes.filter(node=>node.tagName==='a'&&node.href?.includes('/image'));
    assert.equal(images.length,1);assert.equal(images[0].src,'/api/libraries/penetration/penetration-1/preview');assert.equal(images[0].getAttribute('alt'),'Illustration');
    assert.equal(links.length,0);assert.equal(images[0].draggable,false);assert.doesNotMatch(images[0].src,/original-source/);
  });
  await check('Uncaptioned manufacturer drawings have accessible previews without a full-size link',async h=>{
    const artwork={id:'technical-source-'+'a'.repeat(64),caption:''};
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','example'),images:[],fields:[
      {label:'Diagrams & Figures',value:'',images:[artwork]}
    ]}));
    await h.api.open('technical','example');
    const nodes=walk(h.pane('technical').detailPanel);
    assert.equal(nodes.filter(n=>n.tagName==='figcaption').length,1);
    assert.ok(nodes.some(n=>n.tagName==='img' && n.getAttribute('alt')==='Illustration'));
    assert.ok(nodes.some(n=>n.tagName==='img' && n.src===`/api/libraries/images/${artwork.id}/preview`));
    assert.ok(nodes.every(n=>n.tagName!=='a' || !n.href?.includes(artwork.id)));
  });
  await check('Untrusted asset IDs never become fetchable links; unresolved titles remain while relationship helpers stay hidden',async h=>{
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','technical-1'),diagram:{custom:true,url:'https://remote/image'},sources:[{filename:'Unavailable report',document_id:'../../private',page:-1}],images:[{id:'https://remote/image'},{id:'../private'}],links:[{title:'Unresolved original reference',relationship:'Ambiguous source association'}]}));
    await h.api.open('technical','technical-1');const nodes=walk(h.pane('technical').detailPanel);assert.equal(sourceImages(nodes).length,0);assert.equal(nodes.filter(node=>node.tagName==='a').length,0);assert.match(text(h.pane('technical').detailPanel),/Unresolved original reference/);assert.doesNotMatch(text(h.pane('technical').detailPanel),/Ambiguous source association/);
  });
  await check('Structured fields retain technical text and collect validated artwork under Illustration',async h=>{
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','technical-1'),images:[],fields:[
      {label:'Installation concept',value:'Exact source cell text',images:[{id:'source_cell-12',caption:'Source installation diagram'},{id:'../unregistered',caption:'Invalid'}]},
      {label:'Image-only source cell',value:'',images:[{id:'source_cell-13',caption:'Image-only diagram'}]},
    ]}));
    await h.api.open('technical','technical-1');const nodes=walk(h.pane('technical').detailPanel),fields=nodes.filter(node=>node.className==='library-record-field');
    assert.equal(fields.length,2);assert.match(text(fields[0]),/Installation concept Exact source cell text/);
    const images=sourceImages(nodes);assert.equal(images.length,2);assert.equal(images[0].src,'/api/libraries/images/source_cell-12/preview');assert.equal(images[0].loading,'lazy');assert.equal(images[0].getAttribute('alt'),'Illustration');
    assert.ok(walk(fields[1].children[1]).includes(images[0]));assert.ok(walk(fields[1].children[1]).includes(images[1]));assert.doesNotMatch(text(fields[1]),/Not recorded/);
    assert.deepEqual(walk(fields[1]).filter(node=>node.tagName==='a').map(node=>node.href),[promatContact,promatContact]);
  });
  await check('Library prices and edit controls use server metadata while reference notices remain beside their links',async h=>{
    const opened=[];h.context.window.CeasefireLibraryEditor={open:async id=>opened.push(id)};
    h.setRoute(path=>path==='/api/libraries'?meta():path.includes('?')?({...records('penetration'),items:[{id:'legacy-row-4',title:'FL-ID-001',price:{amount:123.456789,label:'Workbook price'},editable:true}]}):({...detail('technical','technical-1'),links:[{kind:'penetration',id:'legacy-row-4',title:'FL-ID-001',relationship:'Original source entry',notice:'This item has saved edits; the technical reference describes its original workbook entry.'}]}));
    await h.api.open('penetration');const pane=h.pane('penetration');assert.match(text(pane.results),/FL-ID-001.*Library price:\s+\$123\.46/);assert.doesNotMatch(text(pane.results),/Workbook price/);const edit=walk(pane.results).find(node=>node.dataset.libraryEdit);assert.equal(edit.textContent,'Edit');await edit.emit('click');assert.deepEqual(opened,['legacy-row-4']);
    await h.api.open('technical','technical-1');const related=walk(h.pane('technical').detailPanel).find(node=>node.className==='library-related-record');assert.match(text(related),/FL-ID-001.*saved edits/);assert.doesNotMatch(text(related),/Original source entry/);assert.deepEqual(walk(h.pane('technical').detailPanel).filter(node=>node.dataset.libraryEdit).map(node=>node.dataset.libraryEdit),[]);
  });
  await check('Presentation cleanup hides requested metadata without changing source evidence or main-table conditions',async h=>{
    const source={...detail('technical','source'),price:{amount:25.123456,label:'Workbook price'},fields:[
      {label:'Diagram captions (visually checked)',value:'Internal caption review'},
      {label:' workbook report revision ',value:'Internal workbook revision'},
      {label:'REFERENCE REVIEW',value:'Internal link review'},
      {label:'Reference qualification',value:'Internal reference qualification'},
      {label:'Workbook / source differences',value:'Internal source difference'},
      {label:'Workbook / source difference',value:'Internal singular source difference'},
      {label:'Source table notes',value:'Underlying shared table condition'},
      {label:'Source option alignment',value:'Internal option mapping'},
      {label:'Service',value:'Ordinary main-table condition',table:{columns:['Service','FRL'],rows:[['A','-/60/60'],['B','-/120/120']]}}
    ]},before=copy(source);
    h.setRoute(path=>path==='/api/libraries'?meta():source);
    for(const kind of ['penetration','technical']){
      await h.api.open(kind,'source');const pane=h.pane(kind),nodes=walk(pane.detailPanel),content=text(pane.detailPanel);
      assert.doesNotMatch(content,/Internal caption review|Internal workbook revision|Internal link review|Internal reference qualification|Internal source difference|Internal singular source difference|Source fingerprint|synthetic-hash|Workbook price/);assert.match(content,/Library price:\s+\$25\.12/);assert.match(content,/Ordinary main-table condition/);
      assert.deepEqual(copy(nodes.find(node=>node.tagName==='tbody').children.map(row=>row.children.map(cell=>cell.textContent))),[['A','-/60/60'],['B','-/120/120']]);
      if(kind==='technical'){assert.doesNotMatch(content,/Source table notes|Underlying shared table condition|Source option alignment|Internal option mapping|Source information|Synthetic source reference/);assert.equal(nodes.filter(node=>node.tagName==='a'&&node.href.includes('documents/')).length,0);}
      else{assert.doesNotMatch(content,/Source information|Synthetic source reference|synthetic.pdf/);assert.equal(nodes.filter(node=>node.tagName==='a'&&node.href.includes('documents/')).length,0);assert.match(content,/Underlying shared table condition/);}
      assert.deepEqual(source,before);assert.equal(pane.detail.sources[0].sha256,'synthetic-hash');
    }
  });
  await check('Source subtables preserve service wrap and FRL row pairing as literal accessible cells',async h=>{
    const paired=[['Service A','100 mm','-/60/60'],['Service B <script>','200 mm','-/120/120']];
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','technical-1'),images:[],fields:[{label:'Service options',value:'Common source condition',table:{columns:['Service','Wrap length','FRL'],rows:paired}},{label:'Sizes only',value:'',table:{columns:['Size'],rows:[['0']]}}]}));
    await h.api.open('technical','technical-1');const nodes=walk(h.pane('technical').detailPanel),tables=nodes.filter(node=>node.tagName==='table');assert.equal(tables.length,2);
    const headings=walk(tables[0]).filter(node=>node.tagName==='th');assert.deepEqual(headings.map(node=>node.textContent),['Service','Wrap length','FRL']);assert.ok(headings.every(node=>node.getAttribute('scope')==='col'));
    const body=tables[0].children.find(node=>node.tagName==='tbody');assert.deepEqual(copy(body.children.map(row=>row.children.map(cell=>cell.textContent))),paired);
    assert.equal(nodes.filter(node=>node.textContent==='Common source condition').length,1);assert.equal(nodes.filter(node=>node.textContent==='Service B <script>').length,1);assertSourceHtmlSafe(nodes);
    const scroll=nodes.filter(node=>node.className==='library-field-table-scroll');assert.equal(scroll[0].tabIndex,0);assert.equal(scroll[0].getAttribute('role'),'region');assert.equal(scroll[0].getAttribute('aria-label'),'Service options table');assert.doesNotMatch(text(scroll[1]),/Not recorded/);
  });
  await check('Configuration links preserve target indices with concise table names and retained source metadata',async h=>{
    const source={...detail('technical','a/#<script>'),images:[],fields:[
      {label:'FRL',value:'See the rating for the matching configuration.',table_links:[{field:'Service Size / Configuration',table_index:1},{field:'Service Size / Configuration',table_index:0}]},
      {label:'Service Size / Configuration',value:'',table:{columns:['Service','FRL'],rows:[['Service A','-/60/60'],['Service A2','-/90/90']]},tables:[{columns:['Service','FRL'],rows:[['Service B','-/120/120'],['Service B2','-/180/180']]}],table_captions:['Source A — page 1','Source B <img src=x onerror=alert(1)> — page 2']},
      {label:'Service Wrap',value:'',table_links:[{field:'Service Size / Configuration',table_index:1}]}
    ]},before=copy(source);
    h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('technical',source.id);
    const nodes=walk(h.pane('technical').detailPanel),tables=nodes.filter(n=>n.className==='library-field-table-scroll'),links=nodes.filter(n=>n.className==='library-configuration-link');
    assert.equal(tables.length,2);assert.equal(links.length,3);assert.deepEqual(links.map(n=>n.textContent),['View configuration table 2','View configuration table 1','View configuration table 2']);
    assert.deepEqual(links.map(n=>n.href),['#'+tables[1].id,'#'+tables[0].id,'#'+tables[1].id]);
    assert.equal(tables[0].getAttribute('aria-label'),'Service Size / Configuration table 1');assert.equal(tables[1].getAttribute('aria-label'),'Service Size / Configuration table 2');
    assert.ok(tables.every(n=>/^library-table-technical-[a-z0-9-]+$/.test(n.id)));assert.notEqual(tables[0].id,tables[1].id);
    assert.equal(nodes.filter(n=>n.tagName==='caption').length,0);assert.doesNotMatch(text(h.pane('technical').detailPanel),/Source A|Source B/);assertSourceHtmlSafe(nodes);
    const wrap=nodes.find(n=>n.className==='library-record-field'&&n.children[0].textContent==='Service Wrap');assert.doesNotMatch(text(wrap),/Not recorded|Service B|120/);
    assert.match(text(h.pane('technical').detailPanel),/See the rating for the matching configuration/);assert.deepEqual(source,before);
  });
  await check('Firefly blank-seal summaries link to one complete barrier variation table without generated labels',async h=>{
    const rows=[['600 × 600 mm','Minimum 100 mm concrete or masonry wall.','-/60/60'],['800 × 600 mm','Two layers of 13 mm fire-rated plasterboard to each wall face.','-/90/90'],['1000 × 600 mm','Minimum 130 mm CLT wall.','-/120/120']];
    const source={...detail('technical','fas190234-system-synthetic-blank'),images:[],fields:[
      {label:'Barrier Construction',value:'',table:{columns:['Max Aperture Size','Separating Element','FRL'],rows},table_row_ids:[['private-option-1','private-option-2','private-option-3']],table_captions:['Source option metadata retained for audit.']},
      {label:'Blank Seal FRL',value:'-/60/60 to -/120/120',table_links:[{field:'Barrier Construction',table_index:0}]},
      {label:'Maximum Opening Size',value:'1000 × 600 mm',table_links:[{field:'Barrier Construction',table_index:0}]}
    ]},before=copy(source);
    h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('technical',source.id);
    const panel=h.pane('technical').detailPanel,nodes=walk(panel),tables=nodes.filter(n=>n.className==='library-field-table-scroll');
    assert.equal(tables.length,1);assert.equal(tables[0].getAttribute('aria-label'),'Barrier Construction table');
    assert.deepEqual(nodes.filter(n=>n.tagName==='th').map(n=>n.textContent),['Max Aperture Size','Separating Element','FRL']);
    assert.deepEqual(nodes.filter(n=>n.tagName==='td').map(n=>n.textContent),[
      '600 × 600 mm','Minimum 100 mm concrete or masonry wall.','-/60/60',
      '800 × 600 mm','Two layers of 13 mm fire-rated plasterboard to each wall face.','-/90/90',
      '1000 × 600 mm','Minimum 130 mm CLT wall.','-/120/120']);
    assert.deepEqual(nodes.filter(n=>n.classList.contains('library-frl-value')&&['th','td'].includes(n.tagName)).map(n=>n.textContent),['FRL','-/60/60','-/90/90','-/120/120']);
    for(const [label,summary] of [['Blank Seal FRL','-/60/60 to -/120/120'],['Max. Opening Size','1000 × 600 mm']]) {
      const pair=nodes.find(n=>n.className==='library-record-field'&&n.children[0].textContent===label),value=pair.children[1],links=walk(value).filter(n=>n.className==='library-configuration-link');
      assert.equal(value.textContent,summary);assert.equal(links.length,1);assert.equal(links[0].textContent,'View barrier construction table');assert.equal(links[0].href,'#'+tables[0].id);
      await links[0].emit('click',{detail:0});assert.equal(h.context.document.activeElement,tables[0]);
    }
    assert.doesNotMatch(text(panel),/Source option|Source Configuration|private-option|retained for audit/);
    assertSourceHtmlSafe(nodes);assert.deepEqual(source,before);
  });
  await check('Projected single-condition barrier fields render without a table or navigation link',async h=>{
    const fields=[
      {label:'Barrier Construction',value:'Min. 51 mm thick Speedpanel wall'},
      {label:'Blank Seal FRL',value:'-/60/60'},
      {label:'Maximum Opening Size',value:'600 mm high × 1200 mm wide'}
    ],source={...detail('technical','single-barrier'),images:[],fields},before=copy(source);
    h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('technical',source.id);
    const nodes=walk(h.pane('technical').detailPanel),barrier=nodes.find(n=>n.className==='library-record-field'&&n.children[0].textContent==='Barrier Construction');
    assert.equal(barrier.children[1].textContent,'Min. 51 mm thick Speedpanel wall');
    assert.equal(nodes.filter(n=>n.tagName==='table').length,0);assert.equal(nodes.filter(n=>n.className==='library-configuration-link').length,0);
    assert.match(text(h.pane('technical').detailPanel),/600 mm high × 1200 mm wide/);assert.match(text(h.pane('technical').detailPanel),/-\/60\/60/);
    assert.deepEqual(source,before);
  });
  await check('Barrier conditions stay tabular unless both exact scalar summaries retain the complete single row',async h=>{
    const original=[{label:'Barrier Construction',value:'',table:{columns:['Max Aperture Size','Separating Element','FRL'],rows:[['600 × 600 mm','Speedpanel wall','-/60/60']]}},{label:'Blank Seal FRL',value:'-/60/60'},{label:'Maximum Opening Size',value:'600 × 600 mm'}];
    const cases=[f=>f[0].table.rows.push(['800 × 800 mm','Masonry wall','-/90/90']),f=>f[1].value='-/90/90',f=>f[2].value='800 × 800 mm',f=>f.splice(2,1),f=>f[0].value='Additional source condition.',f=>f[0].table.columns[0]='Service Size',f=>f[0].table.rows[0][2]='Up to -/60/60',f=>f[0].table.rows[0].push('Extra condition')];
    for(const change of cases){const fields=copy(original);change(fields);const source={...detail('technical','retain-barrier'),images:[],fields},before=copy(source);h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('technical',source.id);const nodes=walk(h.pane('technical').detailPanel);assert.equal(nodes.filter(n=>n.tagName==='table').length,1);assert.match(text(h.pane('technical').detailPanel),/Speedpanel wall/);assert.deepEqual(source,before);}
  });
  await check('Empty and single-row tables retain every source cell without redundant configuration links',async h=>{
    for(const owner of ['Service Size / Configuration','Barrier Construction']) {
      const source={...detail('technical','one-condition'),images:[],fields:[
        {label:owner,value:'Source conditions remain applicable.',tables:[{columns:['Condition'],rows:[]},{columns:['Condition'],rows:[['Only approved condition']]},{columns:['Condition'],rows:[['Alternative A'],['Alternative B']]}]},
        {label:'FRL',value:'-/120/120',table_links:[0,1,2].map(table_index=>({field:owner,table_index}))},
        {label:'Service Wrap',value:'300 mm for this item.',table_links:[{field:owner,table_index:1}]}
      ]},before=copy(source);
      h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('technical',source.id);
      const nodes=walk(h.pane('technical').detailPanel),tables=nodes.filter(n=>n.className==='library-field-table-scroll'),links=nodes.filter(n=>n.className==='library-configuration-link');
      assert.equal(tables.length,3);assert.equal(links.length,1);assert.equal(links[0].href,'#'+tables[2].id);assert.match(links[0].textContent,/table 3$/);
      assert.deepEqual(nodes.filter(n=>n.tagName==='td').map(n=>n.textContent),['Only approved condition','Alternative A','Alternative B']);
      const wrap=nodes.find(n=>n.className==='library-record-field'&&n.children[0].textContent==='Service Wrap');assert.equal(wrap.children[1].textContent,'300 mm for this item.');
      assert.deepEqual(source,before,'Presentation cannot alter source rows, references or conditions.');
    }
  });
  await check('Configuration links use native keyboard activation, focus the table and clear the sticky header',async h=>{
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','focus'),images:[],fields:[
      {label:'Service Wrap',value:'',table_links:[{field:'Service Size / Configuration',table_index:0}]},
      {label:'Service Size / Configuration',value:'',tables:[{columns:['Service'],rows:[['A'],['B']]}]}
    ]}));
    await h.api.open('technical','focus');const nodes=walk(h.pane('technical').detailPanel),link=nodes.find(n=>n.className==='library-configuration-link'),target=nodes.find(n=>n.className==='library-field-table-scroll');
    assert.equal(link.tagName,'a');assert.equal(link.textContent,'View configuration table');assert.equal(link.href,'#'+target.id);assert.equal(link.target,undefined);
    assert.equal(link.listeners.keydown,undefined,'Native anchor Enter activation should generate click, without duplicate custom keyboard handling.');
    h.byId('synthetic-header').rect={bottom:176};link.focus();const calls=h.calls.length,event=await link.emit('click',{detail:0});
    assert.equal(event.defaultPrevented,true);assert.equal(h.context.document.activeElement,target);assert.equal(target.tabIndex,0);assert.equal(target.getAttribute('role'),'region');
    assert.equal(target.focusOptions.preventScroll,true);assert.equal(target.style.scrollMarginTop,'192px');assert.deepEqual(copy(target.scrollOptions),{block:'start',inline:'nearest'});assert.equal(h.calls.length,calls);
    h.byId('synthetic-header').rect={bottom:302};await link.emit('click');assert.equal(target.style.scrollMarginTop,'318px','Recompute clearance after a narrow-screen header reflows.');
  });
  await check('Technical tables omit source preambles without losing construction conditions, printed rows or source metadata',async h=>{
    const field={label:'Barrier Construction',value:'Fixing alternatives do not establish approved wall or floor types.',tables:[
      {columns:['#','Substrate','Fixing'],rows:[['1','Concrete','M6 at 200 mm centres']]},
      {columns:['Substrate','FRL'],rows:[['Masonry','-/120/120']]}
    ],table_captions:['Complete source fixing alternatives by substrate. Source: D-synthetic.pdf, page 1. Substrate fixing alternatives.','Source: D-synthetic.pdf, page 2. Approved substrates.']};
    const source={...detail('technical','caption-review'),fields:[field],images:[]},before=copy(source);
    h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('technical',source.id);
    let nodes=walk(h.pane('technical').detailPanel);
    assert.equal(nodes.filter(n=>n.tagName==='caption').length,0);assert.doesNotMatch(text(h.pane('technical').detailPanel),/Complete source|D-synthetic|Approved substrates/);
    assert.match(text(h.pane('technical').detailPanel),/Fixing alternatives do not establish approved wall or floor types/);
    assert.deepEqual(nodes.filter(n=>n.tagName==='th').map(n=>n.textContent),['#','Substrate','Fixing','Substrate','FRL']);
    assert.deepEqual(nodes.filter(n=>n.tagName==='td').map(n=>n.textContent),['1','Concrete','M6 at 200 mm centres','Masonry','-/120/120']);
    for(const tag of ['table','div']){const named=nodes.filter(n=>n.tagName===tag&&(tag==='table'||n.getAttribute('role')==='region'));assert.deepEqual(named.map(n=>n.getAttribute('aria-label')),['Barrier Construction table 1','Barrier Construction table 2']);}
    assert.deepEqual(source,before,'Hiding presentation text must not modify the original source metadata.');
    await h.api.open('penetration',source.id);nodes=walk(h.pane('penetration').detailPanel);
    assert.deepEqual(nodes.filter(n=>n.tagName==='caption').map(n=>n.textContent),field.table_captions,'Firestopping table caption behavior is unchanged.');assert.deepEqual(source,before);
  });
  await check('Malformed, unavailable, duplicate and out-of-range configuration references are ignored',async h=>{
    const configuration={label:'Service Size / Configuration',value:'',tables:[{columns:['A'],rows:[['first']]},null,{columns:['B'],rows:[['third'],['third alternative']]}],table_captions:['First','Invalid','Third'],table_links:[{field:'Service Size / Configuration',table_index:0}]};
    const refs=[null,{}, {field:'javascript:alert(1)',table_index:0},{field:'Service Wrap',table_index:0},{field:'Service Size / Configuration',table_index:0,url:'javascript:alert(1)'},...[-1,1,3,0.5,'0',null].map(table_index=>({field:'Service Size / Configuration',table_index})),{field:'Service Size / Configuration',table_index:2},{field:'Service Size / Configuration',table_index:2}];
    let source={...detail('technical','invalid'),images:[],fields:[configuration,{label:'FRL',value:'Summary',table_links:refs},{label:'Absent links',value:'',table_links:[{field:'Service Size / Configuration',table_index:999}]}]};
    h.setRoute(path=>path==='/api/libraries'?meta():source);await h.api.open('technical','invalid');let nodes=walk(h.pane('technical').detailPanel),links=nodes.filter(n=>n.className==='library-configuration-link'),tables=nodes.filter(n=>n.className==='library-field-table-scroll');
    assert.equal(links.length,1);assert.equal(links[0].textContent,'View configuration table 3');assert.equal(links[0].href,'#'+tables[1].id);assert.deepEqual(tables.map(n=>n.getAttribute('aria-label')),['Service Size / Configuration table 1','Service Size / Configuration table 3']);assert.equal(nodes.filter(n=>n.tagName==='caption').length,0);assert.doesNotMatch(text(h.pane('technical').detailPanel),/Absent links/);
    source={...source,fields:[source.fields[1]]};h.pane('technical').detail=source;h.context.audit.renderDetail(h.pane('technical'));assert.equal(walk(h.pane('technical').detailPanel).filter(n=>n.className==='library-configuration-link').length,0);
    source={...source,fields:[configuration,copy(configuration),source.fields[0]]};h.pane('technical').detail=source;h.context.audit.renderDetail(h.pane('technical'));assert.equal(walk(h.pane('technical').detailPanel).filter(n=>n.className==='library-configuration-link').length,0,'Duplicate target labels are ambiguous.');
  });
  await check('Configuration anchors remain stable on rerender and cannot target another record',async h=>{
    const fields=[{label:'Service Size / Configuration',value:'',table:{columns:['A'],rows:[['value'],['alternative']]}},{label:'Service Wrap',value:'',table_links:[{field:'Service Size / Configuration',table_index:0}]}];
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical',decodeURIComponent(path.split('/').at(-1))),fields,images:[]}));
    await h.api.open('technical','first');const pane=h.pane('technical'),old=walk(pane.detailPanel).find(n=>n.className==='library-field-table-scroll');h.context.audit.renderDetail(pane);
    let nodes=walk(pane.detailPanel),next=nodes.find(n=>n.className==='library-field-table-scroll');assert.notEqual(next,old);assert.equal(next.id,old.id);await nodes.find(n=>n.className==='library-configuration-link').emit('click');assert.equal(h.context.document.activeElement,next);assert.equal(old.scrolled,undefined);
    await h.api.open('technical','second');nodes=walk(pane.detailPanel);const second=nodes.find(n=>n.className==='library-field-table-scroll');assert.notEqual(second.id,next.id);assert.equal(nodes.find(n=>n.className==='library-configuration-link').href,'#'+second.id);assert.ok(!nodes.some(n=>n.id===old.id));
    assert.equal(nodes.filter(n=>n.tagName==='caption').length,0,'Legacy tables without captions render as before.');
  });
  await check('Barrier and service links with equal table indices navigate to their distinct owners',async h=>{
    const fields=[
      {label:'FRL',value:'Use the matching service and substrate.',table_links:[{field:'Service Size / Configuration',table_index:0},{field:'Barrier Construction',table_index:0},{field:'Barrier Construction',table_index:1}]},
      {label:'Service Size / Configuration',value:'',table:{columns:['Service','Wrap'],rows:[['Pipe','300 mm'],['Cable','200 mm']]},table_row_ids:[['private-service-row','private-service-row-2']],table_links:[{field:'Barrier Construction',table_index:0}]},
      {label:'Barrier Construction',value:'All source alternatives.',table:{columns:['Substrate','FRL'],rows:[['Masonry','-/120/120'],['Panel','-/90/90'],['Framed wall','-/60/60']]},tables:[{columns:['Substrate','FRL'],rows:[['Floor','-/120/90'],['Thick floor','-/180/90']]}],table_row_ids:[['private-wall-1','private-wall-2','private-wall-3'],['private-floor-1','private-floor-2']],table_links:[{field:'Service Size / Configuration',table_index:0},{field:'Barrier Construction',table_index:0}]}
    ],before=copy(fields);
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','owners'),fields,images:[]}));await h.api.open('technical','owners');
    const nodes=walk(h.pane('technical').detailPanel),links=nodes.filter(n=>n.className==='library-configuration-link'),tables=nodes.filter(n=>n.className==='library-field-table-scroll');
    assert.deepEqual(links.map(n=>n.textContent),['View configuration table','View barrier construction table 1','View barrier construction table 2','View barrier construction table 1','View configuration table']);
    const targets=[tables[0],tables[1],tables[2]];
    assert.deepEqual(links.slice(0,3).map(n=>n.href),targets.map(n=>'#'+n.id));assert.equal(new Set(tables.map(n=>n.id)).size,3);
    for(let i=0;i<3;i++){await links[i].emit('click',{detail:0});assert.equal(h.context.document.activeElement,targets[i]);}
    assert.deepEqual(walk(tables[1]).filter(n=>n.tagName==='td').map(n=>n.textContent),['Masonry','-/120/120','Panel','-/90/90','Framed wall','-/60/60']);
    assert.doesNotMatch(text(h.pane('technical').detailPanel),/private-wall|private-service|private-floor/);assert.deepEqual(fields,before);
  });
  await check('Generated Source Configuration columns stay hidden in legacy tables without shifting source cells',async h=>{
    const field={label:'Barrier Construction',value:'',table:{columns:['Substrate',' Source Configuration ','FRL'],rows:[['Masonry','private-proof-1','-/120/120'],['Panel','private-proof-2','-/90/90']]},table_row_ids:[['private-proof-1','private-proof-2']]},before=copy(field);
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','legacy-column'),fields:[field],images:[]}));await h.api.open('technical','legacy-column');const nodes=walk(h.pane('technical').detailPanel);
    assert.deepEqual(nodes.filter(n=>n.tagName==='th').map(n=>n.textContent),['Substrate','FRL']);assert.deepEqual(nodes.filter(n=>n.tagName==='td').map(n=>n.textContent),['Masonry','-/120/120','Panel','-/90/90']);
    assert.doesNotMatch(text(h.pane('technical').detailPanel),/Source Configuration|private-proof/);assert.deepEqual(field,before);
  });
  await check('ID and Configuration columns are omitted for either library without changing table rows or link targets',async h=>{
    for(const kind of ['technical','penetration']) {
      const fields=[{label:'Service Size / Configuration',value:'',table:{columns:[' Configuration ','Service size / condition',' ID ','Wrap requirement','Source Configuration'],rows:[['Wrap configuration 1','up to 50 mm','sys_var_123_au','300 mm','proof-1'],['Wrap configuration 2','up to 100 mm','sys_var_456_au','600 mm','proof-2']]},tables:[{columns:['Substrate configuration','FRL'],rows:[['Wall','-/60/60']]}]},{label:'Service Wrap',value:'',table_links:[{field:'Service Size / Configuration',table_index:0}]}],before=copy(fields);
      h.setRoute(path=>path==='/api/libraries'?meta():({...detail(kind,'columns'),fields,images:[]}));await h.api.open(kind,'columns');
      const nodes=walk(h.pane(kind).detailPanel);
      assert.deepEqual(nodes.filter(n=>n.tagName==='th').map(n=>n.textContent),['Service size / condition','Wrap requirement','Substrate configuration','FRL']);
      assert.deepEqual(nodes.filter(n=>n.tagName==='td').map(n=>n.textContent),['up to 50 mm','300 mm','up to 100 mm','600 mm','Wall','-/60/60']);
      assert.deepEqual(fields,before);
      if(kind==='technical'){const link=nodes.find(n=>n.className==='library-configuration-link');await link.emit('click');assert.equal(h.context.document.activeElement,nodes.find(n=>n.className==='library-field-table-scroll'));}
    }
  });
  await check('Only Promat and Trafalgar Technical ID fields are hidden while titles and source IDs stay exact',async h=>{
    for(const kind of ['technical','penetration'])for(const manufacturer of ['Promat','Trafalgar','BOSS','Firefly','Other']) {
      const id='sys_var_123_au',fields=[{label:' ID ',value:id},{label:'Manufacturer',value:manufacturer},{label:'Report ID',value:'Reference 123'}],before=copy(fields);
      h.setRoute(path=>path==='/api/libraries'?meta():({...detail(kind,'display-id'),title:'Original '+id,fields,images:[]}));await h.api.open(kind,'display-id');
      const pane=h.pane(kind),labels=walk(pane.detailPanel).filter(n=>n.tagName==='dt').map(n=>n.textContent.trim());
      assert.equal(labels.includes('ID'),!(kind==='technical'&&['Promat','Trafalgar'].includes(manufacturer)));
      assert.ok(labels.includes('Report ID'));assert.equal(walk(pane.detailPanel).find(n=>n.tagName==='h3').textContent,'Original '+id);
      assert.deepEqual(fields,before);assert.equal(pane.detail.fields[0].value,id);assert.equal(pane.detail.id,'display-id');
    }
  });
  await check('Installation Details and Local Protection use paragraphs and real lists in both libraries without exposing page headings',async h=>{
    for(const kind of ['technical','penetration']) for(const label of ['Installation Details','Local Protection']) {
      const fields=[{label,value:'Source page 1, 2\nFit around the\nservice.\n\n1. Cut the board.\n2. Fill the gap.\nSource page 3\nProtect both faces.'}],before=copy(fields);
      h.setRoute(path=>path==='/api/libraries'?meta():({...detail(kind,'instructions'),fields,images:[]}));await h.api.open(kind,'instructions');
      const nodes=walk(h.pane(kind).detailPanel),prose=nodes.find(n=>n.className==='library-detail-text');
      assert.ok(prose);assert.doesNotMatch(text(prose),/Source page/);
      assert.match(text(prose),kind==='technical'&&label==='Installation Details' ? /Fit around the service\./ : /Fit around service\./);
      assert.equal(walk(prose).filter(n=>n.tagName==='ol').length,1);assert.equal(walk(prose).filter(n=>n.tagName==='li').length,2);assert.match(text(prose),/Protect both faces/);assert.deepEqual(fields,before);
    }
  });
  await check('Technical instructions keep unmatched field lines distinct and display source wording for seals',async h=>{
    const fields=[
      {label:'Installation Details',value:'Fit the frames with the listed fixings.\n\nService: uPVC pipe\nService Wrap: No wrap;one Unicorn collar layer\n\nUse the lower rating.'},
      {label:'Seal Depth / Fillet Size',value:'Use the seal with PEbackingrod.'},
      {label:'Service Size / Configuration',value:'',table:{columns:['Seal Depth / Fillet Size','Service'],rows:[['Seal with PEbackingrod.','uPVC pipe']]}}
    ],before=copy(fields);
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','structured-fields'),subtitle:'CLT floor minimum130mm;both faces',fields,images:[]}));
    await h.api.open('technical','structured-fields');
    const nodes=walk(h.pane('technical').detailPanel),prose=nodes.find(n=>n.className==='library-detail-text');
    assert.deepEqual(prose.children.map(n=>n.tagName),['p','dl','p']);
    assert.deepEqual(prose.children[1].children.map(n=>n.textContent),['Service','uPVC pipe','Service Wrap','No wrap; one Unicorn collar layer']);
    assert.equal(prose.children[0].textContent,'Fit the frames with the listed fixings.');
    assert.equal(prose.children[2].textContent,'Use the lower rating.');
    assert.ok(nodes.some(n=>n.tagName==='p'&&n.textContent==='CLT floor minimum 130 mm; both faces'));
    assert.ok(nodes.some(n=>n.tagName==='dd'&&n.textContent==='Use the seal with PE backing rod.'));
    assert.deepEqual(nodes.filter(n=>n.tagName==='td').map(n=>n.textContent),['Seal with PE backing rod.','uPVC pipe']);
    assert.deepEqual(fields,before);
  });
  await check('FRL keeps each scoped grade, literal table cells and the linked configuration',async h=>{
    const grades=['-/60/60 — With wrap, 90 mm wall','-/90/90 — With wrap, 116 mm wall','-/120/120 — Without wrap, 150 mm wall'];
    const fields=[
      {label:'FRL',value:grades.join('\n'),table_links:[{field:'Barrier Construction',table_index:0}]},
      {label:'Barrier Construction',value:'',table:{columns:['Wall','FRL With Wrap'],rows:[['A','-/60/60 with a 90mm wall'],['B','-/90/90 with a 116mm wall']]}}
    ], before=copy(fields);
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','scoped-frl'),fields,images:[]}));
    await h.api.open('technical','scoped-frl');
    const nodes=walk(h.pane('technical').detailPanel), frl=nodes.find(n=>n.tagName==='dd');
    assert.equal(frl.textContent,grades.join('\n'));
    assert.ok(frl.classList.contains('library-frl-conditions'));
    assert.deepEqual(nodes.filter(n=>n.tagName==='th').map(n=>n.textContent),fields[1].table.columns);
    assert.deepEqual(nodes.filter(n=>n.tagName==='td').map(n=>n.textContent),fields[1].table.rows.flat());
    const link=walk(frl).find(n=>n.className==='library-configuration-link'), target=nodes.find(n=>n.className==='library-field-table-scroll');
    assert.equal(link.href,'#'+target.id); await link.emit('click'); assert.equal(h.context.document.activeElement,target);
    assert.deepEqual(fields,before);
  });
  await check('Identical FRLs on different conditions remain separate in both libraries',async h=>{
    const content='-/120/120 — 60mm Maxilite with wrap\n\n-/120/120 — 90mm Maxilite without wrap';
    for(const kind of ['technical','penetration']){
      const fields=[{label:'FRL',value:content}];
      h.setRoute(path=>path==='/api/libraries'?meta():({...detail(kind,'same-frl'),fields,images:[]}));
      await h.api.open(kind,'same-frl');
      assert.ok(walk(h.pane(kind).detailPanel).some(n=>n.tagName==='dd' && n.textContent===content));
    }
  });
  await check('Incomplete or unavailable rating table links leave the supplied FRL and conditions intact',async h=>{
    const content='-/120/60 with TWrap\n-/90/90 without TWrap';
    const fields=[{label:'FRL',value:content,table_links:[null,{field:'Barrier Construction',table_index:2}]},
      {label:'Barrier Construction',value:'Concrete wall',table:{columns:['FRL'],rows:[['-/60/60']]}}];
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','incomplete-frl-link'),fields,images:[]}));
    await h.api.open('technical','incomplete-frl-link');
    const nodes=walk(h.pane('technical').detailPanel);
    assert.equal(nodes.find(n=>n.tagName==='dd').textContent,content);
    assert.equal(nodes.filter(n=>n.className==='library-configuration-link').length,0);
  });
  await check('Firefly service fields are formatted and Diagrams & Figures displays images without reference copy',async h=>{
    const fields=[{label:'Manufacturer',value:'TBA FIREFLY'},{label:'Service Wrap',value:'1. Wrap the service.\n2. Secure both ends.'},{label:'Service Size / Configuration',value:'First line of\na service description.'},{label:'Diagrams & Figures',value:'Reference figures: 1, 2, 3',images:[{id:'figure-1',role:'Reference figure',caption:'Refer Figure - PDF page 12'}]}],before=copy(fields);
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','firefly'),fields,images:[]}));await h.api.open('technical','firefly');let nodes=walk(h.pane('technical').detailPanel);
    assert.equal(nodes.filter(n=>n.className==='library-detail-text').length,2);assert.equal(nodes.filter(n=>n.tagName==='li').length,2);assert.equal(nodes.filter(n=>n.tagName==='figcaption').length,1);
    assert.doesNotMatch(text(h.pane('technical').detailPanel),/Reference figures:|Refer Figure/);assert.equal(sourceImages(nodes)[0].src,'/api/libraries/images/figure-1/preview');assert.equal(sourceImages(nodes)[0].getAttribute('alt'),'Illustration');assert.deepEqual(fields,before);
    fields[0].value='';h.pane('technical').detail.id='fas190235-system-synthetic';h.context.audit.renderDetail(h.pane('technical'));nodes=walk(h.pane('technical').detailPanel);assert.equal(nodes.filter(n=>n.className==='library-detail-text').length,2);assert.equal(nodes.filter(n=>n.tagName==='figcaption').length,1);
    h.pane('technical').detail.id='other-system';fields[0].value='Other manufacturer';h.context.audit.renderDetail(h.pane('technical'));nodes=walk(h.pane('technical').detailPanel);assert.equal(nodes.filter(n=>n.className==='library-detail-text').length,0);assert.equal(nodes.filter(n=>n.tagName==='figcaption').length,1);assert.doesNotMatch(text(h.pane('technical').detailPanel),/Reference figures: 1, 2, 3/);
  });
  await check('Image-only Firefly figures and provenance-only instructions leave no empty sections',async h=>{
    const fields=[{label:'Manufacturer',value:'Firefly'},{label:'Diagrams & Figures',value:'Reference figures: 12'},{label:'Installation Details',value:'Source page 1\n\nSource pages 2, 3'},{label:'Barrier Construction',value:'Wall',table:{columns:['Configuration'],rows:[['one']]}}];
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','empty'),fields,images:[]}));await h.api.open('technical','empty');const nodes=walk(h.pane('technical').detailPanel);
    assert.doesNotMatch(text(h.pane('technical').detailPanel),/Reference figures: 12|Diagrams & Figures|Installation Details|Source page/);assert.equal(nodes.filter(n=>n.tagName==='table').length,0);
  });
  await check('A saved item invalidates prices and details without losing list search and filters',async h=>{
    await h.api.open('penetration');const pane=h.pane('penetration');pane.searchInput.value='retained search';await pane.searchInput.emit('input');await h.runTimers();const filter=walk(pane.filterControls).find(node=>node.tagName==='select');filter.value='sample & test';await filter.emit('change');await flush();
    await h.api.open('penetration','penetration-1');h.api.invalidate();
    h.setRoute(path=>path==='/api/libraries'?meta():path.includes('?')?({...records('penetration'),items:[{id:'penetration-1',title:'FL-ID-001',price:{amount:987.654321,label:'Saved library price'},editable:true}]}):({...detail('penetration','penetration-1'),title:'FL-ID-001',price:{amount:987.654321,label:'Saved library price'},editable:true}));
    await h.api.open('penetration','penetration-1');assert.match(text(pane.detailPanel),/Saved library price:\s+\$987\.65/);assert.ok(walk(pane.detailPanel).find(node=>node.dataset.libraryEdit==='penetration-1'));
    await walk(pane.detailPanel).find(node=>node.dataset.libraryBackToResults).emit('click');await flush();assert.equal(pane.searchInput.value,'retained search');assert.match(h.calls.at(-1).path,/search=retained\+search.*category=sample\+%26\+test/);assert.match(text(pane.results),/\$987\.65/);
  });
  await check('Technical and Firestopping dropdowns filter and clear results after Back',async h=>{
    h.setRoute(path=>{
      const url=new URL(path,'http://local');
      if(url.pathname==='/api/libraries')return meta();
      const [, , ,kind,id]=url.pathname.split('/');
      if(id)return detail(kind,id);
      const data=records(kind);
      data.items[0].title=url.searchParams.has('category')?'Filtered result':'Unfiltered result';
      return data;
    });
    for(const kind of ['technical','penetration']){
      await h.api.open(kind);
      const pane=h.pane(kind);
      for(const value of ['sample & test','']){
        await walk(pane.results).find(node=>node.dataset.libraryRecord).emit('click');
        await walk(pane.detailPanel).find(node=>node.dataset.libraryBackToResults).emit('click');
        const category=walk(pane.filterControls).find(node=>node.dataset.libraryFilter==='category');
        assert.equal(category.value,value?'':'sample & test');
        await choose(category,value);
        const query=new URL(h.calls.at(-1).path,'http://local').searchParams;
        assert.equal(query.get('category'),value||null);
        assert.equal(walk(pane.results).find(node=>node.dataset.libraryRecord).textContent,value?'Filtered result':'Unfiltered result');
      }
    }
  });
  await check('Bidirectional links return to the original record and preserve filtered results',async h=>{
    await h.api.open('penetration');const pane=h.pane('penetration');pane.searchInput.value='original filter';await pane.searchInput.emit('input');await h.runTimers();
    const result=walk(pane.results).find(node=>node.dataset.libraryRecord);await result.emit('click');await flush();
    const related=walk(pane.detailPanel).find(node=>node.dataset.libraryRelated);await related.emit('click');await flush();const other=h.pane('technical');assert.equal(other.selected,'technical-1');
    assert.equal(walk(other.detailPanel).filter(node=>node.className?.includes('app-back-button')).length,1);
    await walk(other.detailPanel).find(node=>node.dataset.libraryBack).emit('click');await flush();assert.equal(h.context.audit.state.current,'penetration');assert.equal(pane.selected,'penetration-1');
    await walk(pane.detailPanel).find(node=>node.dataset.libraryBackToResults).emit('click');await flush();assert.equal(pane.list.hidden,false);assert.equal(pane.detailPanel.hidden,true);assert.equal(pane.searchInput.value,'original filter');assert.equal(pane.searchInput.focused,true);
  });
  await check('Both detail directions use accessible back and unlink symbols, and unlink reloads the same record',async h=>{
    let unlinked=false;const confirmations=[];h.context.window.CeasefirePenetrationNavigation={confirm:async(...args)=>{confirmations.push(args);return true;}};
    h.setRoute((path,options)=>{
      if(path==='/api/libraries')return meta();
      if(path.endsWith('/links/remove')){assert.equal(options.method,'POST');assert.deepEqual(JSON.parse(options.body),{technical_id:'technical-1'});unlinked=true;return{unlinked:true,penetration_id:'penetration-1',technical_id:'technical-1'};}
      if(path.includes('?'))return records(path.includes('/technical')?'technical':'penetration');
      const kind=path.includes('/technical/')?'technical':'penetration',id=decodeURIComponent(path.split('/').at(-1));return{...detail(kind,id),links:unlinked?[]:detail(kind,id).links};
    });
    for(const kind of ['penetration','technical']){
      await h.api.open(kind,kind+'-1');const pane=h.pane(kind),back=walk(pane.detailPanel).find(node=>node.dataset.libraryBackToResults),remove=walk(pane.detailPanel).find(node=>node.dataset.libraryUnlink);
      assert.equal(back.textContent,'');assert.equal(back.getAttribute('aria-label'),'Back to results');assert.equal(back.title,'Back to results');assert.match(text(back),/←/);
      assert.ok(remove);assert.match(remove.getAttribute('aria-label'),kind==='penetration'?/Unlink technical reference/:/Unlink firestopping record/);
      if(kind==='penetration'){await remove.emit('click');await flush();assert.equal(pane.selected,'penetration-1');assert.equal(walk(pane.detailPanel).filter(node=>node.dataset.libraryUnlink).length,0);assert.match(pane.message.textContent,/Technical reference unlinked/);}
      unlinked=false;
    }
    assert.deepEqual(confirmations[0],['Unlink technical reference?','Related synthetic record will be unlinked from this library record.','Unlink']);
  });
  await check('A pending record cannot reopen itself after Back to results',async h=>{
    await h.api.open('penetration');const pane=h.pane('penetration'),pending=deferred();h.setRoute(()=>pending.promise);
    const opening=h.api.open('penetration','slow');await flush();await walk(pane.detailPanel).find(node=>node.dataset.libraryBackToResults).emit('click');pending.resolve(detail('penetration','slow'));await opening;
    assert.equal(pane.selected,null);assert.equal(pane.detailPanel.hidden,true);assert.equal(pane.list.hidden,false);
  });
  await check('The standalone Technical Library opens a result and returns with one Back button',async h=>{
    delete h.context.window.CeasefireLibraryNavigation;
    await h.api.open('technical');
    const pane=h.pane('technical');
    await walk(pane.results).find(node=>node.dataset.libraryRecord).emit('click');await flush();
    const back=walk(pane.detailPanel).filter(node=>node.className?.includes('app-back-button'));
    assert.equal(back.length,1);assert.equal(back[0].title,'Back to results');
    await back[0].emit('click');await flush();
    assert.equal(pane.list.hidden,false);assert.equal(pane.searchInput.focused,true);
  });
  await check('Late older record responses cannot replace a newer selection',async h=>{
    await h.api.open('technical');const pending=deferred();h.setRoute(path=>path.endsWith('/old')?pending.promise:detail('technical','new'));
    const opening=h.api.open('technical','old');await flush();await h.api.open('technical','new');pending.resolve(detail('technical','old'));await opening;
    assert.equal(h.pane('technical').selected,'new');assert.match(text(h.pane('technical').detailPanel),/Synthetic new/);assert.doesNotMatch(text(h.pane('technical').detailPanel),/Synthetic old/);
  });
  await check('Unavailable local libraries show their reason without requesting nonexistent lists',async h=>{
    h.setRoute(()=>({libraries:[{id:'penetration',available:false,notice:'Local workbook is missing.'}]}));await h.api.open('penetration');
    assert.equal(h.calls.length,1);assert.match(text(h.pane('penetration').results),/Local workbook is missing/);assert.equal(h.pane('penetration').pagination.hidden,true);
  });
  await check('List errors can be retried without losing the query or enabling stale pages',async h=>{
    await h.api.open('technical');const pane=h.pane('technical');h.setRoute(()=>{throw new Error('Read failed');});pane.searchInput.value='keep query';await pane.searchInput.emit('input');await h.runTimers();
    assert.match(pane.message.textContent,/Read failed.*Refresh/);assert.equal(pane.pagination.hidden,true);
    h.setRoute(path=>path==='/api/libraries'?meta():records('technical'));await pane.refresh.emit('click');await flush();assert.equal(pane.searchInput.value,'keep query');assert.match(h.calls.at(-1).path,/search=keep\+query/);assert.equal(pane.message.hidden,true);
  });
  await check('Reopening the same results while they load reuses the current request',async h=>{
    const response=deferred();
    h.setRoute(path=>path==='/api/libraries'?meta():response.promise);
    const first=h.api.open('technical');await flush();
    const second=h.api.open('technical');await flush();
    const reads=h.calls.filter(call=>call.path.startsWith('/api/libraries/technical?'));
    response.resolve(records('technical'));await Promise.all([first,second]);
    assert.equal(reads.length,1);assert.equal(reads[0].options.signal.aborted,false);
    assert.match(text(h.pane('technical').results),/Synthetic technical record/);
  });
  await check('Repeated opens share a detail request and leaving it starts a fresh read on return',async h=>{
    const response=deferred();
    h.setRoute(path=>path==='/api/libraries'?meta():response.promise);
    const first=h.api.open('technical','technical-1');await flush();
    const second=h.api.open('technical','technical-1');await flush();
    assert.equal(h.calls.filter(c=>c.path.endsWith('/technical-1')).length,1);
    h.api.leave();h.setRoute(()=>detail('technical','technical-1'));
    await h.api.open('technical','technical-1');
    response.resolve(detail('technical','abandoned'));await Promise.all([first,second]);
    assert.equal(h.pane('technical').detail.id,'technical-1');
    assert.equal(h.calls.filter(c=>c.path.endsWith('/technical-1')).length,2);
  });
  await check('A dropped list connection recovers without refreshing the page',async h=>{
    let reads=0;
    h.setRoute(path=>{
      if(path==='/api/libraries')return meta();
      if(++reads===1)throw new TypeError('Failed to fetch');
      return records('penetration');
    });
    const opening=h.api.open('penetration');await flush();await h.runTimers();await opening;
    assert.equal(reads,2);assert.match(text(h.pane('penetration').results),/Synthetic penetration record/);
    assert.equal(h.pane('penetration').busy,false);
  });
  await check('An invalidation during bootstrap resumes the requested detail without a page refresh',async h=>{
    const old=deferred();let bootstraps=0;
    h.setRoute(path=>path==='/api/libraries'?(++bootstraps===1?old.promise:meta()):detail('technical','technical-2'));
    const opening=h.api.open('technical','technical-2');await flush();
    h.api.invalidate();await flush();old.resolve(meta());await opening;await flush();
    const pane=h.pane('technical');assert.equal(pane.selected,'technical-2');
    assert.ok(pane.detail);assert.equal(pane.detail.id,'technical-2');assert.equal(pane.loading.hidden,true);
  });
  await check('Concurrent opens share bootstrap and failures remain retryable',async h=>{
    const pending=deferred();h.setRoute(path=>path==='/api/libraries'?pending.promise:records(path.includes('technical')?'technical':'penetration'));
    const first=h.api.open('penetration'),second=h.api.open('technical');await flush();assert.equal(h.calls.length,1);
    assert.equal(h.pane('penetration').loading.hidden,true);assert.equal(h.pane('technical').loading.hidden,false);
    pending.reject(new Error('Library index unavailable'));await Promise.all([first,second]);
    assert.equal(h.pane('technical').loading.hidden,true);assert.equal(h.pane('penetration').message.textContent,'');assert.match(h.pane('technical').message.textContent,/index unavailable/);
    h.setRoute(path=>path==='/api/libraries'?meta():records('technical'));await h.pane('technical').refresh.emit('click');await flush();assert.equal(h.pane('technical').results.children.length,1);
  });
  await check('Leaving Libraries clears loading status and ignores a late response',async h=>{
    const pending=deferred();h.setRoute(()=>pending.promise);
    const opening=h.api.open('technical');await flush();const pane=h.pane('technical');
    assert.equal(pane.loading.hidden,false);assert.equal(pane.loading.textContent,'Loading library…');
    h.api.leave();assert.equal(h.calls[0].options.signal.aborted,true);assert.equal(pane.loading.hidden,true);
    pending.resolve(meta());await opening;assert.equal(h.calls.length,1);assert.equal(pane.message.textContent,'');
  });
  await check('Returning from a record reloads an interrupted search instead of displaying stale cached results',async h=>{
    await h.api.open('penetration');const pane=h.pane('penetration');pane.searchInput.value='new search';await pane.searchInput.emit('input');
    await h.api.open('penetration','penetration-1');h.setRoute(()=>({...records('penetration'),items:[{id:'new',title:'New search results'}]}));
    await walk(pane.detailPanel).find(node=>node.dataset.libraryBackToResults).emit('click');await flush();assert.match(h.calls.at(-1).path,/search=new\+search/);assert.match(text(pane.results),/New search results/);
  });
  await check('Leaving during a cleared search restores the cached count on return',async h=>{
    await h.api.open('technical');const pane=h.pane('technical');
    const count=pane.count.textContent, calls=h.calls.length;
    pane.searchInput.value='pipe';await pane.searchInput.emit('input');
    pane.searchInput.value='';await pane.searchInput.emit('input');
    h.api.leave();await h.api.open('technical');
    assert.equal(h.calls.length,calls);assert.equal(pane.count.textContent,count);
    assert.equal(pane.busy,false);assert.ok(pane.results.children.length);
  });
  await check('Refreshing a removed final results page moves to a valid page while retaining filters',async h=>{
    await h.api.open('technical');const pane=h.pane('technical');pane.pager.restore(3,50);pane.search='kept';pane.searchInput.value='kept';
    h.setRoute(path=>path==='/api/libraries'?meta():({...records('technical'),items:path.includes('offset=100')?[]:[{id:'remaining',title:'Remaining record'}],total:20,offset:path.includes('offset=100')?100:0}));
    await pane.refresh.emit('click');await flush();assert.equal(pane.pager.page,1);assert.match(text(pane.results),/Remaining record/);assert.match(h.calls.at(-1).path,/search=kept/);assert.equal(pageSelect(pane).disabled,true);
  });
  await check('Both library lists show searchable results without a record summary',async h=>{
    for(const kind of ['technical','penetration']){
      await h.api.open(kind);
      const pane=h.pane(kind),root=h.byId(kind+'-library-workspace');
      assert.equal(walk(root).some(node=>node.classList.contains('library-summary')),false);
      assert.equal(pane.list.hidden,false);
      assert.ok(pane.list.contains(pane.searchInput));
      assert.match(pane.count.textContent,/of 1 records/);
    }
  });
  await check('Firestopping filters preserve backend query compatibility and the filtered results count',async h=>{
    h.setRoute(path=>path==='/api/libraries'?{libraries:[{id:'penetration',available:true,count:100,unlinked_count:24}]}:({...records('penetration'),counts:{total:100,linked:76,unlinked:24,manufacturers:[{name:'Boss',count:40},{name:'Promat',count:60}]},filters:[...filters,{key:'technical_reference',label:'Server label',options:['any','linked','unlinked']}]}));
    await h.api.open('penetration');const pane=h.pane('penetration');assert.match(pane.count.textContent,/of 1 records/);
    assert.equal(walk(pane.filterControls).find(node=>node.dataset.libraryFilter==='technical_reference'),undefined);
    pane.searchInput.value='kept search';await pane.searchInput.emit('input');await h.runTimers();const category=walk(pane.filterControls).find(node=>node.dataset.libraryFilter==='category');category.value='sample & test';await category.emit('change');await flush();
    assert.equal(walk(pane.filterControls).find(node=>node.dataset.libraryFilter==='category').classList.contains('library-filter-active'),true);
    for(const value of ['linked','unlinked','any']){pane.filters.technical_reference=value;await h.context.audit.loadList(pane);assert.match(h.calls.at(-1).path,new RegExp('technical_reference='+value));assert.match(h.calls.at(-1).path,/search=kept\+search.*category=sample\+%26\+test/);assert.match(pane.count.textContent,/of 1 records/);}
  });
  await check('Every Firestopping card and detail has link and schedule actions; Add guards duplicates and reports errors next to the action',async h=>{
    const pending=deferred(),ids=[];h.context.window.CeasefirePenetrations={addLibraryItem:id=>{ids.push(id);return pending.promise}};
    h.setRoute(path=>path==='/api/libraries'?meta():path.includes('?')?({...records('penetration'),items:[{...records('penetration').items[0],editable:true}]}):({...detail('penetration','penetration-1'),editable:true}));
    await h.api.open('penetration');const pane=h.pane('penetration');const add=walk(pane.results).find(node=>node.dataset.libraryAdd),link=walk(pane.results).find(node=>node.dataset.libraryLink),edit=walk(pane.results).find(node=>node.dataset.libraryEdit),remove=walk(pane.results).find(node=>node.dataset.libraryDelete);assert.ok(link);assert.equal(link.getAttribute('aria-label'),'Link Library Item');assert.equal(link.textContent,'');assert.match(link.className,/link-action-button/);assert.match(edit.className,/library-edit-button/);assert.match(remove.className,/library-delete-button/);assert.match(add.className,/secondary takeoff-physical-icon-action library-add-transfer/);assert.equal(add.getAttribute('aria-label'),'Add to Schedule');assert.equal(add.children[0].tagName,'img');assert.equal(add.children[0].src,'/icons/takeoff-transfer.png');assert.equal(add.children[0].className,'takeoff-transfer-icon');assert.equal(add.children[0].width,24);assert.equal(add.children[0].height,24);assert.equal(add.children[0].alt,'');assert.equal(add.children[0].getAttribute('aria-hidden'),'true');assert.match(add.children[1].className,/sr-only/);const work=add.emit('click');await flush();assert.equal(add.disabled,true);await add.emit('click');assert.deepEqual(ids,['penetration-1']);pending.reject(new Error('Keep the invalid schedule value until corrected.'));await work;
    assert.equal(add.disabled,false);assert.match(text(pane.results),/could not be added.*invalid schedule value/);assert.equal(pane.selected,null);assert.equal(pane.list.hidden,false);
    await h.api.open('penetration','penetration-1');assert.ok(walk(pane.detailPanel).find(node=>node.dataset.libraryLink));assert.ok(walk(pane.detailPanel).find(node=>node.dataset.libraryAdd));
    await h.api.open('technical','technical-1');assert.equal(walk(h.pane('technical').detailPanel).filter(node=>node.dataset.libraryLink||node.dataset.libraryAdd).length,2);
  });
  await check('Every Firestopping item has an accessible trash icon and deletion requires confirmation',async h=>{
    const answers=[false,true],confirmations=[];h.context.window.CeasefirePenetrationNavigation={confirm:async(...args)=>{confirmations.push(args);return answers.shift();}};
    let deleted=false;h.setRoute((path,options)=>{
      if(path==='/api/libraries')return meta();
      if(path.includes('/technical/'))return detail('technical','technical-1');
      if(path.endsWith('/delete')){assert.equal(options.method,'POST');assert.deepEqual(JSON.parse(options.body),{});deleted=true;return{deleted:true,id:'penetration-1'};}
      return deleted?{...records('penetration'),items:[],total:0}:{...records('penetration'),items:[{...records('penetration').items[0],title:'FL-ID-001 — Synthetic item'}]};
    });
    await h.api.open('penetration');const pane=h.pane('penetration'),remove=walk(pane.results).find(node=>node.dataset.libraryDelete==='penetration-1');assert.ok(remove);assert.match(remove.title,/Remove FL-ID-001/);assert.equal(remove.getAttribute('aria-label'),remove.title);const trash=walk(remove).find(node=>node.className==='library-trash-icon');assert.match(trash.innerHTML,/<svg viewBox="0 0 24 24"/);assert.equal(trash.getAttribute('aria-hidden'),'true');
    await remove.emit('click');assert.equal(deleted,false);assert.equal(confirmations.length,1);assert.deepEqual(confirmations[0],['Remove Firestopping Library item?','FL-ID-001 — Synthetic item will be removed from the Firestopping Library.','Remove item']);
    await remove.emit('click');await flush();assert.equal(deleted,true);assert.equal(pane.selected,null);assert.equal(pane.results.children[0].className,'empty-state');assert.match(pane.message.textContent,/was removed from the Firestopping Library/);
    await h.api.open('technical','technical-1');assert.equal(walk(h.pane('technical').detailPanel).filter(node=>node.dataset.libraryDelete).length,0);
  });
  await check('A late Add failure cannot replace a newer record or leak its error into that record',async h=>{
    const pending=deferred();h.context.window.CeasefirePenetrations={addLibraryItem:()=>pending.promise};await h.api.open('penetration','first');const pane=h.pane('penetration'),work=walk(pane.detailPanel).find(node=>node.dataset.libraryAdd).emit('click');await flush();await h.api.open('penetration','second');pending.reject(new Error('Stale failure'));await work;
    assert.equal(pane.selected,'second');assert.doesNotMatch(text(pane.detailPanel),/Stale failure/);assert.equal(pane.addPending.size,0);assert.equal(walk(pane.detailPanel).find(node=>node.dataset.libraryAdd).disabled,false);
  });
  await check('Add confirms the recalculated price on the same library detail without navigating',async h=>{
    h.context.window.CeasefirePenetrations={addLibraryItem:async()=>({added:true,id:'line-7',message:'FL-ID-007 added. Recalculated item price: $131.26.'})};
    await h.api.open('penetration','penetration-1');const pane=h.pane('penetration');await walk(pane.detailPanel).find(node=>node.dataset.libraryAdd).emit('click');
    assert.equal(pane.selected,'penetration-1');assert.equal(pane.detailPanel.hidden,false);assert.match(text(pane.detailPanel),/Recalculated item price: \$131\.26/);
    const status=walk(pane.detailPanel).find(node=>node.className==='message library-action-message');assert.ok(status);assert.equal(status.hidden,false);
  });
  await check('A late successful Add does not announce its price on a newer library record',async h=>{
    const pending=deferred();h.context.window.CeasefirePenetrations={addLibraryItem:()=>pending.promise};await h.api.open('penetration','first');const pane=h.pane('penetration'),work=walk(pane.detailPanel).find(node=>node.dataset.libraryAdd).emit('click');await flush();await h.api.open('penetration','second');pending.resolve({added:true,message:'Old item added at $1.23'});await work;
    assert.equal(pane.selected,'second');assert.doesNotMatch(text(pane.detailPanel),/Old item added/);
  });
  await check('Manual multi-link selection saves only IDs, refreshes reciprocal caches and full totals, and preserves list controls',async h=>{
    let saved=false;h.setRoute((path,options)=>{
      if(path==='/api/libraries')return{libraries:[{id:'penetration',available:true,count:2,unlinked_count:saved?0:1},{id:'technical',available:true,count:2}]};
      if(path.endsWith('/links')){assert.equal(options.method,'POST');assert.deepEqual(JSON.parse(options.body),{technical_ids:['technical-1','technical-2']});saved=true;return{linked:true,penetration_id:'penetration-1',technical_ids:['technical-1','technical-2'],created_ids:['technical-1','technical-2'],existing_ids:[]}};
      if(path.includes('/technical?'))return{...records('technical'),items:[{id:'technical-1',title:'First choice'},{id:'technical-2',title:'Second choice'}],total:2};if(path.includes('?'))return{...records('penetration'),counts:{total:2,linked:saved?2:1,unlinked:saved?0:1}};
      return{...detail('technical','technical-1'),links:saved?[{kind:'penetration',id:'penetration-1',title:'New reciprocal link'}]:[]};
    });
    await h.api.open('technical','technical-1');await h.api.open('penetration');const pane=h.pane('penetration');pane.searchInput.value='keep';await pane.searchInput.emit('input');await h.runTimers();pane.filters.technical_reference='any';await h.context.audit.loadList(pane);
    await walk(pane.results).find(node=>node.dataset.libraryLink).emit('click');await flush();const session=pane.linkSession,choices=walk(session.results).filter(node=>node.dataset.libraryLinkChoice);assert.equal(pane.list.hidden,true);assert.equal(session.save.disabled,true);for(const choice of choices){choice.checked=true;await choice.emit('change');}assert.equal(session.save.disabled,false);assert.equal(session.save.textContent,'Save links (2)');await session.save.emit('click');await flush();
    assert.equal(pane.linkSession,null);assert.equal(pane.list.hidden,false);assert.equal(pane.searchInput.value,'keep');assert.equal(pane.filters.technical_reference,'any');assert.match(pane.message.textContent,/2 technical references linked/);assert.equal(pane.data.counts.unlinked,0);
    await h.api.open('technical','technical-1');assert.match(text(h.pane('technical').detailPanel),/New reciprocal link/);
  });
  await check('Link search is encoded and paginated; stale results cannot replace a later query or cancelled picker',async h=>{
    const old=deferred();h.setRoute(path=>path==='/api/libraries'?meta():path.includes('/technical?')?(path.includes('search=old')?old.promise:{...records('technical'),total:45,offset:Number(new URL('http://local'+path).searchParams.get('offset')),items:[{id:path.includes('search=new')?'new':'technical-1',title:path.includes('search=new')?'New choice':'Technical choice'}]}):records('penetration'));
    await h.api.open('penetration');const pane=h.pane('penetration');await walk(pane.results).find(node=>node.dataset.libraryLink).emit('click');await flush();const session=pane.linkSession;await session.next.emit('click');await flush();assert.match(h.calls.at(-1).path,/offset=20/);
    session.searchInput.value='old';await session.searchInput.emit('input');const first=h.runTimers();await flush();session.searchInput.value='new & /';await session.searchInput.emit('input');await h.runTimers();assert.match(h.calls.at(-1).path,/search=new\+%26\+%2F.*offset=0/);old.resolve({...records('technical'),items:[{id:'stale',title:'Stale choice'}]});await first;assert.match(text(session.results),/New choice/);assert.doesNotMatch(text(session.results),/Stale choice/);
    const late=deferred();h.setRoute(()=>late.promise);session.searchInput.value='late';await session.searchInput.emit('input');const loading=h.runTimers();await flush();const cancel=session.cancel.emit('click');await flush();late.resolve(records('technical'));await loading;await cancel;assert.equal(pane.linkSession,null);assert.equal(pane.linkPanel.hidden,true);assert.equal(pane.list.hidden,false);
  });
  await check('Link failures retain selection for retry, reject unconfirmed receipts, and duplicate receipts are successful',async h=>{
    let outcome='error';h.setRoute((path,options)=>{if(path==='/api/libraries')return meta();if(path.endsWith('/links'))return outcome==='error'?{error:'Target is unavailable'}:outcome==='unconfirmed'?{}:{linked:true,penetration_id:'penetration-1',technical_ids:['technical-1'],created_ids:[],existing_ids:['technical-1']};return records(path.includes('/technical')?'technical':'penetration')});
    await h.api.open('penetration');const pane=h.pane('penetration');await walk(pane.results).find(node=>node.dataset.libraryLink).emit('click');await flush();const session=pane.linkSession,choice=walk(session.results).find(node=>node.dataset.libraryLinkChoice);assert.match(session.save.className,/link-action-button/);choice.checked=true;await choice.emit('change');await session.save.emit('click');assert.equal(pane.linkSession,session);assert.deepEqual([...session.selected],['technical-1']);assert.equal(session.save.disabled,false);assert.match(session.message.textContent,/not confirmed.*Target is unavailable.*Retry to check the same links/);
    outcome='unconfirmed';await session.save.emit('click');assert.match(session.message.textContent,/did not confirm/);assert.equal(pane.linkSession,session);outcome='duplicate';await session.save.emit('click');assert.equal(pane.linkSession,null);assert.match(pane.message.textContent,/already linked/);
  });
  await check('A link save completing after navigation updates caches without reopening its abandoned picker',async h=>{
    const pending=deferred();h.setRoute(path=>path==='/api/libraries'?meta():path.endsWith('/links')?pending.promise:path.includes('?')?records(path.includes('/technical')?'technical':'penetration'):detail('technical','other'));
    await h.api.open('penetration');const pane=h.pane('penetration');await walk(pane.results).find(node=>node.dataset.libraryLink).emit('click');await flush();const session=pane.linkSession,choice=walk(session.results).find(node=>node.dataset.libraryLinkChoice);choice.checked=true;await choice.emit('change');const saving=session.save.emit('click');await flush();assert.equal(session.cancel.disabled,true);assert(session.choices.every(choice=>choice.disabled));await h.api.open('technical','other');pending.resolve({linked:true,penetration_id:'penetration-1',technical_ids:['technical-1'],created_ids:['technical-1'],existing_ids:[]});await saving;
    assert.equal(pane.linkSession,null);assert.equal(pane.linkPanel.hidden,true);assert.equal(h.context.audit.state.current,'technical');assert.equal(h.pane('technical').selected,'other');assert.match(text(h.pane('technical').detailPanel),/Synthetic other/);assert.equal(h.pane('technical').data,null);
  });
  await check('All eight picker facets delegate exact server values and remain separate from explicit selected links',async h=>{
    const keys=['report','substrate','orientation','manufacturer','type','category','services','frl'],labels=['Report','Substrate','Orientation','Manufacturer','Type','Category','Services','FRL'];
    const definitions=keys.map((key,index)=>({key,label:labels[index],options:[{value:`${key} & / literal`,label:`Exact ${labels[index]}`}]})),before=copy(definitions);let saved;
    h.setRoute((path,options)=>{if(path==='/api/libraries')return meta();if(path.endsWith('/links')){saved=JSON.parse(options.body);return{linked:true,penetration_id:'penetration-1',technical_ids:saved.technical_ids,created_ids:[],existing_ids:saved.technical_ids};}if(path.includes('/technical?')){const query=new URL('http://local'+path).searchParams,offset=Number(query.get('offset'));return{items:[{id:offset?'second':'first',title:offset?'Second page':'First page'}],offset,total:45,filters:definitions};}return records('penetration');});
    await h.api.open('penetration');const pane=h.pane('penetration');await walk(pane.results).find(n=>n.dataset.libraryLink).emit('click');await flush();const s=pane.linkSession;
    assert.deepEqual(copy(s.filterInputs.map(n=>n.dataset.libraryLinkFilter)),keys);assert.deepEqual(copy(s.filterControls.children.map(n=>n.children[0].textContent)),labels);
    s.choices[0].checked=true;await s.choices[0].emit('change');
    for(const key of keys){const select=s.filterInputs.find(n=>n.dataset.libraryLinkFilter===key);select.value=`${key} & / literal`;await select.emit('change');await flush();const query=new URL('http://local'+h.calls.at(-1).path).searchParams;assert.equal(query.get(key),`${key} & / literal`);assert.equal(query.get('offset'),'0');}
    await s.next.emit('click');await flush();const pageQuery=new URL('http://local'+h.calls.at(-1).path).searchParams;assert.equal(pageQuery.get('offset'),'20');for(const key of keys)assert.equal(pageQuery.get(key),`${key} & / literal`);
    s.choices[0].checked=true;await s.choices[0].emit('change');assert.deepEqual([...s.selected],['first','second']);assert.match(s.selectionCount.textContent,/2 selected references/);
    s.searchInput.value='literal & search';await s.searchInput.emit('input');await h.runTimers();assert.equal(new URL('http://local'+h.calls.at(-1).path).searchParams.get('offset'),'0');assert.equal(s.choices[0].checked,true);
    await s.clear.emit('click');await flush();const cleared=new URL('http://local'+h.calls.at(-1).path).searchParams;for(const key of keys)assert.equal(cleared.has(key),false);assert.equal(cleared.get('search'),'');assert.deepEqual([...s.selected],['first','second']);assert.equal(s.choices[0].checked,true);assert.equal(s.save.textContent,'Save links (2)');
    await s.save.emit('click');await flush();assert.deepEqual(saved,{technical_ids:['first','second']});assert.deepEqual(definitions,before);
  });
  await check('Facet races cannot restore stale result IDs or facet definitions and detached choices cannot alter selection',async h=>{
    const stale=deferred();h.setRoute(path=>{if(path==='/api/libraries')return meta();if(!path.includes('/technical?'))return records('penetration');const q=new URL('http://local'+path).searchParams;return q.get('report')==='old'?stale.promise:{items:[{id:q.get('report')==='new'?'new-choice':'initial',title:'Current'}],total:1,offset:0,filters:[{key:'report',options:['old','new']}]};});
    await h.api.open('penetration');const pane=h.pane('penetration');await walk(pane.results).find(n=>n.dataset.libraryLink).emit('click');await flush();const s=pane.linkSession,detached=s.choices[0];
    let select=s.filterInputs[0];select.value='old';await select.emit('change');await flush();select.value='new';await select.emit('change');await flush();assert.equal(s.choices[0].value,'new-choice');detached.checked=true;await detached.emit('change');assert.deepEqual([...s.selected],[]);
    stale.resolve({items:[{id:'stale'}],total:1,offset:0,filters:[{key:'report',options:['stale-only']}]});await flush();assert.equal(s.choices[0].value,'new-choice');assert.equal(s.filterInputs[0].value,'new');assert.ok(!s.filterInputs[0].children.some(n=>n.value==='stale-only'));
  });
  await check('Null or invalid link pages fail closed while retaining selected IDs for a valid retry',async h=>{
    let reply={items:[{id:'valid',title:'Valid'}],total:1,offset:0,filters:[]};h.setRoute(path=>path==='/api/libraries'?meta():path.includes('/technical?')?reply:records('penetration'));
    await h.api.open('penetration');const pane=h.pane('penetration');await walk(pane.results).find(n=>n.dataset.libraryLink).emit('click');await flush();const s=pane.linkSession;s.choices[0].checked=true;await s.choices[0].emit('change');
    for(const malformed of [null,{items:[null],total:1,offset:0},{items:[{id:null}],total:1,offset:0},{items:[{id:'duplicate'},{id:'duplicate'}],total:2,offset:0},{items:[],total:null,offset:0},{items:[{id:'bad-count'}],total:0,offset:0}]){reply=malformed;await s.refresh.emit('click');await flush();assert.equal(s.save.disabled,true);assert.equal(s.choices.length,0);assert.match(s.message.textContent,/invalid|inconsistent/);assert.deepEqual([...s.selected],['valid']);const calls=h.calls.length;await s.save.emit('click');assert.equal(h.calls.length,calls);}
    reply={items:[{id:'valid'}],total:1,offset:0,filters:[null,{key:'report',options:[null,{value:null},{value:'null-text',label:null},'Recorded report']}]};await s.refresh.emit('click');await flush();assert.equal(s.choices[0].checked,true);assert.equal(s.save.disabled,false);assert.deepEqual(copy(s.filterInputs[0].children.map(n=>n.value)),['','Recorded report']);assert(s.filterInputs.slice(1).every(n=>n.disabled));
  });
  await check('A pending multi-link save freezes facet/search/clear controls and a rejected save restores exact facet values',async h=>{
    const pending=deferred();h.setRoute(path=>path==='/api/libraries'?meta():path.endsWith('/links')?pending.promise:path.includes('/technical?')?{items:[{id:'valid'}],total:1,offset:0,filters:[{key:'report',options:['Recorded report']}]}:records('penetration'));
    await h.api.open('penetration');const pane=h.pane('penetration');await walk(pane.results).find(n=>n.dataset.libraryLink).emit('click');await flush();const s=pane.linkSession;s.filterInputs[0].value='Recorded report';await s.filterInputs[0].emit('change');await flush();s.choices[0].checked=true;await s.choices[0].emit('change');const saving=s.save.emit('click');await flush();assert(s.filterInputs.every(n=>n.disabled));assert.equal(s.clear.disabled,true);const count=h.calls.length;await s.clear.emit('click');assert.equal(h.calls.length,count);pending.reject(new Error('Synthetic failure'));await saving;assert.equal(s.filterInputs[0].disabled,false);assert.equal(s.filterInputs[0].value,'Recorded report');assert.equal(s.clear.disabled,false);assert.deepEqual([...s.selected],['valid']);
  });
  await check('Add to Schedule uses the exact original Transfer PNG bytes and the existing button visual contract',async h=>{
    const icon=fs.readFileSync('static/icons/takeoff-transfer.png');assert.equal(require('node:crypto').createHash('sha256').update(icon).digest('hex'),'1b5552f06a1cb61d246e969f70a5243883a8ba6b1ddaa5392ddd737d802f1d1b');assert.equal(icon.readUInt32BE(16),512);assert.equal(icon.readUInt32BE(20),512);
    await h.api.open('penetration');const add=walk(h.pane('penetration').results).find(n=>n.dataset.libraryAdd);assert.equal(add.children[0].src,'/icons/takeoff-transfer.png');assert.match(add.className,/button secondary takeoff-physical-icon-action/);assert.doesNotMatch(add.className,/primary|penetration-add-action/);
    const css=fs.readFileSync('static/libraries.css','utf8');assert.match(css,/\.library-item-actions \.library-add-transfer\{[^}]*border-radius:9px;[^}]*background:#fff/);
  });
  await check('Schedule quantities update card and detail badges without replacing results, controls, pagination or scroll',async h=>{
    const quantities=new Map();h.context.window.CeasefirePenetrations={libraryQuantity:id=>quantities.get(id)};await h.api.open('penetration');const pane=h.pane('penetration'),card=pane.results.children[0],search=pane.searchInput,listBadge=walk(card).find(node=>node.dataset.libraryQuantity==='penetration-1'),calls=h.calls.length;
    assert.equal(listBadge.hidden,true);pane.pager.restore(2,50);pane.filters.category='sample & test';pane.search='preserved search';search.value='preserved search';pane.results.scrollTop=412;
    quantities.set('penetration-1',3);h.api.scheduleChanged();assert.equal(listBadge.textContent,'Quantity: 3');assert.equal(listBadge.getAttribute('aria-label'),'Current schedule quantity: 3');assert.equal(listBadge.hidden,false);assert.equal(pane.results.children[0],card);assert.equal(pane.searchInput,search);assert.equal(pane.pager.page,2);assert.equal(pane.filters.category,'sample & test');assert.equal(pane.results.scrollTop,412);assert.equal(h.calls.length,calls);
    await h.api.open('penetration','penetration-1');const heading=walk(pane.detailPanel).find(node=>node.tagName==='h3'),detailBadge=walk(pane.detailPanel).find(node=>node.dataset.libraryQuantity==='penetration-1');assert.equal(detailBadge.textContent,'Quantity: 3');const panelNodes=[...pane.detailPanel.children];pane.detailPanel.scrollTop=640;
    quantities.set('penetration-1',4.1234567890123);h.api.scheduleChanged();assert.equal(detailBadge.textContent,'Quantity: 4.1234567890123');assert.equal(listBadge.textContent,detailBadge.textContent);assert.deepEqual(pane.detailPanel.children,panelNodes);assert.ok(walk(pane.detailPanel).includes(heading));assert.equal(pane.detailPanel.scrollTop,640);
    quantities.clear();h.api.scheduleChanged();assert.equal(detailBadge.hidden,true);assert.equal(listBadge.hidden,true);quantities.set('penetration-1',2);h.api.scheduleChanged();assert.equal(detailBadge.textContent,'Quantity: 2');await h.api.open('technical');assert.equal(walk(h.pane('technical').results).filter(node=>node.dataset.libraryQuantity).length,0);
  });
  await check('Unavailable and negative schedule quantities remain distinct from a removed or empty item',async h=>{
    let quantity=null;h.context.window.CeasefirePenetrations={libraryQuantity:()=>quantity};await h.api.open('penetration');const badge=walk(h.pane('penetration').results).find(node=>node.dataset.libraryQuantity);assert.equal(badge.hidden,false);assert.equal(badge.textContent,'Quantity unavailable');
    quantity=-1.25;h.api.scheduleChanged();assert.equal(badge.textContent,'Quantity: -1.25');assert.equal(badge.hidden,false);quantity=0;h.api.scheduleChanged();assert.equal(badge.hidden,false);assert.equal(badge.textContent,'Quantity: 0');quantity=undefined;h.api.scheduleChanged();assert.equal(badge.hidden,true);quantity=Infinity;h.api.scheduleChanged();assert.equal(badge.textContent,'Quantity unavailable');assert.equal(badge.hidden,false);
  });
  await check('Add completion refreshes from the current schedule, never a stale receipt quantity',async h=>{
    let quantity;const pending=deferred();h.context.window.CeasefirePenetrations={libraryQuantity:()=>quantity,addLibraryItem:()=>pending.promise};await h.api.open('penetration');const pane=h.pane('penetration'),card=pane.results.children[0],add=walk(card).find(node=>node.dataset.libraryAdd),badge=walk(card).find(node=>node.dataset.libraryQuantity);
    const adding=add.emit('click');await flush();quantity=1;h.api.scheduleChanged();assert.equal(badge.textContent,'Quantity: 1');quantity=undefined;h.api.scheduleChanged();pending.resolve({added:true,quantity:1,message:'Added to previous schedule'});await adding;assert.equal(badge.hidden,true);assert.equal(pane.results.children[0],card);
  });
  await check('Technical fields hide provenance and lead time, retain explicit None, paired tables and diagram status',async h=>{
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','technical-1'),technical_basis:{source_fields:[{label:'Private original',value:'Hidden original text'}]},diagram_status:'One source page is available.',fields:[
      {label:'Lead Time',value:'Hidden delivery text'}, {label:'Technical Basis',value:'Hidden metadata text'}, {label:'Empty',value:' '},
      {label:'Service Wrap',value:'None'},
      {label:'Service Size / Configuration',value:'',tables:[{columns:['Configuration','Service condition'],rows:[['A','up to NB50']]},{columns:['Configuration','Service condition'],rows:[['B','up to NB100']]}]},
      {label:'Diagrams & Figures',value:'',images:[{id:'synthetic_image-1',caption:'Figure A',role:'Installation concept',url:'/api/libraries/penetration/unrelated/image'}]}
    ]}));
    await h.api.open('technical','technical-1');const panel=h.pane('technical').detailPanel,nodes=walk(panel),display=text(panel);
    assert.doesNotMatch(display,/Hidden|Private original|Lead Time|Technical Basis|Empty/);assert.match(display,/Service Wrap None/);
    assert.equal(nodes.filter(node=>node.tagName==='table').length,2);assert.match(display,/up to NB50/);assert.match(display,/up to NB100/);
    assert.equal(nodes.filter(node=>node.textContent==='One source page is available.').length,0);
    assert(nodes.some(node=>node.tagName==='img'&&node.getAttribute('alt')==='Illustration'));
    assert(sourceImages(nodes).every(node=>node.src==='/api/libraries/images/synthetic_image-1/preview'));
  });
  await check('Report Number links use validated report metadata and unsafe links remain plain text',async h=>{
    const urls=['https://media.promat.com/example.pdf','https://etex.azureedge.net/example.pdf?brand=sample',
      'https://systems.tbafirefly.com.au/reports',
      'https://tfire.com.au/documents/Example-report',
      'https://bossfire.com/documents/test-reports/Synthetic-FAS990001.pdf',
      'javascript:alert(1)','https://media.promat.com.evil.test/a.pdf','https://user@media.promat.com/a.pdf','http://media.promat.com/a.pdf',
      'https://systems.tbafirefly.com.au/reports?redirect=evil','https://systems.tbafirefly.com.au.evil/reports',
      'https://tfire.com.au/documents/report?redirect=evil','https://user@tfire.com.au/documents/report',
      'https://tfire.com.au.evil/documents/report','https://tfire.com.au/documents/..',
      'https://bossfire.com/documents/test-reports/report.pdf?redirect=evil',
      'https://bossfire.com.evil/documents/test-reports/report.pdf',
      'https://bossfire.com/documents/test-reports/../report.pdf',
      'http://bossfire.com/documents/test-reports/report.pdf'];
    for(let i=0;i<urls.length;i++) {
      h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','technical-1'),fields:[{label:'Report Number',value:'EXAMPLE123',report_links:[{label:'EXAMPLE123',url:urls[i]}]}]}));
      await h.api.open('technical','technical-1');
      const anchors=walk(h.pane('technical').detailPanel).filter(n=>n.tagName==='a'&&n.textContent==='EXAMPLE123');
      assert.equal(anchors.length,i<5?1:0);
      if(i<5){assert.equal(anchors[0].href,urls[i]);assert.equal(anchors[0].target,'_blank');assert.equal(anchors[0].rel,'noopener noreferrer');}
      assert.match(text(h.pane('technical').detailPanel),/EXAMPLE123/);
    }
  });
  await check('Partial report links keep every unmatched report visible as plain text',async h=>{
    h.setRoute(path=>path==='/api/libraries'?meta():({...detail('technical','technical-1'),fields:[{
      label:'Report Number',value:'FIRST\nUNMATCHED\nLAST',report_links:[
        {label:'FIRST',url:'https://tfire.com.au/documents/First'},
        {label:'LAST',url:'https://tfire.com.au/documents/Last'}]}]}));
    await h.api.open('technical','technical-1');
    const nodes=walk(h.pane('technical').detailPanel),links=nodes.filter(n=>n.tagName==='a'&&['FIRST','UNMATCHED','LAST'].includes(n.textContent));
    assert.deepEqual(links.map(n=>n.textContent),['FIRST','LAST']);
    assert(nodes.some(n=>n.tagName==='p'&&n.textContent==='UNMATCHED'));
  });
  await check('A previously selected legacy Services filter stays usable beside the new choices',async h=>{
    const choices=['uPVC pipe','uPVC floorwaste','PEX pipe','HDPE pipe','Copper Pipes','Steel Pipes'];
    h.setRoute(path=>path==='/api/libraries'?meta():({...records('technical'),filters:[{key:'services',label:'Services',options:choices.map(value=>({value,label:value}))}]}));
    const pane=h.pane('technical');pane.filters.services='Plastic Pipes';await h.api.open('technical');
    const control=walk(pane.filterControls).find(el=>el.tagName==='select');assert.equal(control.value,'Plastic Pipes');assert.deepEqual(control.children.slice(1,-1).map(el=>el.value),choices);assert.equal(control.children.at(-1).value,'Plastic Pipes');assert.match(h.calls.at(-1).path,/services=Plastic\+Pipes/);
    control.value='HDPE pipe';await control.emit('change');await flush();assert.equal(pane.filters.services,'HDPE pipe');assert.match(h.calls.at(-1).path,/services=HDPE\+pipe/);
  });
  await check('Grouped substrates and Type preserve exact filters through search, details and Back',async h=>{
    const definitions=[{key:'report',label:'Report',options:['R1']},
      {key:'substrate',label:'Substrate',options:[{value:'A wall',label:'A wall',group:'Walls'},{value:'B floor',label:'B floor',group:'Floors'},{value:'C ceiling',label:'C ceiling',group:'Ceilings'},{value:'Saved custom',label:'Saved custom',group:'Other'}]},
      {key:'type',label:'Type',options:['Core hole','Oversized core hole']}],original=copy(definitions);
    h.setRoute(path=>path==='/api/libraries'?meta():path.includes('/technical?')?{...records('technical'),filters:definitions}:detail('technical','technical-1'));
    await h.api.open('technical');const pane=h.pane('technical'),control=key=>walk(pane.filterControls).find(node=>node.dataset.libraryFilter===key);
    assert.deepEqual(control('substrate').children.slice(1).map(group=>group.getAttribute('label')),['Walls','Floors','Ceilings','Other']);
    for(const[key,value]of[['report','R1'],['substrate','B floor'],['type','Oversized core hole']]){control(key).value=value;await control(key).emit('change');await flush();}
    assert.equal(walk(control('substrate')).filter(node=>node.tagName==='option'&&node.value==='B floor').length,1);
    pane.searchInput.value='test';await pane.searchInput.emit('input');await h.runTimers();
    const query=new URL('http://local'+h.calls.at(-1).path).searchParams;assert.equal(query.get('report'),'R1');assert.equal(query.get('substrate'),'B floor');assert.equal(query.get('type'),'Oversized core hole');
    await walk(pane.results).find(node=>node.dataset.libraryRecord).emit('click');await flush();
    await walk(pane.detailPanel).find(node=>node.dataset.libraryBackToResults!==undefined).emit('click');await flush();
    assert.equal(control('substrate').value,'B floor');assert.equal(control('type').value,'Oversized core hole');assert.equal(pane.searchInput.value,'test');
    pane.filters.substrate='Retained legacy wall';await h.context.audit.refresh(pane);await flush();assert.equal(control('substrate').value,'Retained legacy wall');assert.equal(walk(control('substrate')).filter(node=>node.tagName==='option'&&node.value==='Retained legacy wall').length,1);
    assert.deepEqual(definitions,original);
  });
  await check('Generated Type and substrate groups localize while canonical values stay exact',async h=>{
    let locale='one';const bindings=[];
    const translated=(source,args=[])=>`${locale}:${String(source).replace(/\{(\d+)\}/g,(match,index)=>index<args.length?String(typeof args[index]==='function'?args[index]():args[index]):match)}`;
    h.context.window.CeasefireI18n={translate:translated,term:source=>()=>`${locale}:${source}`,text(el,source,args){const update=()=>{el.textContent=translated(source,args);};bindings.push(update);update();return el;},attr(el,name,source,args){const update=()=>el.setAttribute(name,translated(source,args));bindings.push(update);update();return el;}};
    const definitions=[{key:'type',label:'Type',options:['Core hole','Oversized core hole']},{key:'substrate',label:'Substrate',options:[{value:'Exact wall',label:'Exact wall',group:'Walls'}]}];
    h.setRoute(path=>path==='/api/libraries'?meta():({...records(path.includes('technical')?'technical':'penetration'),filters:definitions}));
    await h.api.open('technical');const main=h.pane('technical'),select=walk(main.filterControls).find(n=>n.dataset.libraryFilter==='type'),substrate=walk(main.filterControls).find(n=>n.dataset.libraryFilter==='substrate');
    assert.equal(select.children[0].textContent,'one:All one:Type');assert.equal(select.children[1].textContent,'one:Core hole');assert.equal(select.children[1].value,'Core hole');assert.equal(substrate.children[1].getAttribute('label'),'one:Walls');assert.equal(substrate.children[1].children[0].textContent,'Exact wall');
    await h.api.open('penetration');const pane=h.pane('penetration');await walk(pane.results).find(n=>n.dataset.libraryLink).emit('click');await flush();const type=walk(pane.linkSession.filterControls).find(n=>n.dataset.libraryLinkFilter==='type');
    assert.equal(pane.linkSession.filterControls.children.find(n=>n.children[1]===type).children[0].textContent,'one:Type');assert.equal(type.children[0].textContent,'one:All one:Type');
    locale='two';bindings.forEach(update=>update());assert.equal(select.children[0].textContent,'two:All two:Type');assert.equal(type.children[0].textContent,'two:All two:Type');assert.equal(substrate.children[1].getAttribute('label'),'two:Walls');assert.equal(type.children[1].value,'Core hole');
  });
  await check('Service, centre-FRL and manufacturer groups retain exact values in main filters and the document-key link picker',async h=>{
    const definitions=[
      {key:'document',label:'Report',options:[{value:'Shared report',label:'Shared report'},{value:'Report & / A',label:'Report & / A',group:'Promat'}]},
      {key:'services',label:'Services',options:[{value:'N/A',label:'N/A'},{value:'Mixed Services',label:'Mixed Services'},{value:'Power Cables',label:'Power Cables',group:'Electrical & communications'},{value:'Pair Coils',label:'Pair Coils',group:'HVAC & Mechanical'},{value:'Copper Pipes',label:'Copper Pipes',group:'Unlagged metal pipes'}]},
      {key:'frl',label:'FRL',options:[{value:'-/90/60',label:'-/90/60',group:'90'},{value:'240/120/30',label:'240/120/30',group:'120'},{value:'-/300/180',label:'-/300/180',group:'300'}]},
    ],original=copy(definitions);
    h.setRoute(path=>path==='/api/libraries'?meta():({...records(path.includes('technical')?'technical':'penetration'),filters:definitions}));
    await h.api.open('technical');const main=h.pane('technical'),control=(root,key,attr)=>walk(root).find(n=>n.dataset[attr]===key);
    const report=control(main.filterControls,'document','libraryFilter'),services=control(main.filterControls,'services','libraryFilter'),frl=control(main.filterControls,'frl','libraryFilter');
    assert.deepEqual(report.children.map(n=>n.tagName),['option','option','optgroup']);assert.equal(report.children[2].getAttribute('label'),'Promat');
    assert.deepEqual(services.children.filter(n=>n.tagName==='optgroup').map(n=>n.getAttribute('label')),['Electrical & communications','HVAC & Mechanical','Unlagged metal pipes']);
    assert.deepEqual(frl.children.slice(1).map(n=>n.getAttribute('label')),['90 minutes','120 minutes','300 minutes']);
    for(const[key,value]of[['document','Report & / A'],['services','Pair Coils'],['frl','240/120/30']]){const select=control(main.filterControls,key,'libraryFilter');select.value=value;await select.emit('change');await flush();}
    const query=new URL('http://local'+h.calls.at(-1).path).searchParams;assert.equal(query.get('document'),'Report & / A');assert.equal(query.get('services'),'Pair Coils');assert.equal(query.get('frl'),'240/120/30');
    await h.api.open('penetration');const pane=h.pane('penetration');await walk(pane.results).find(n=>n.dataset.libraryLink).emit('click');await flush();
    const pickerReport=control(pane.linkSession.filterControls,'document','libraryLinkFilter');assert.ok(pickerReport);assert.equal(pickerReport.disabled,false);assert.equal(pickerReport.children[2].getAttribute('label'),'Promat');
    pickerReport.value='Report & / A';await pickerReport.emit('change');await flush();const picked=new URL('http://local'+h.calls.at(-1).path).searchParams;assert.equal(picked.get('document'),'Report & / A');assert.equal(picked.has('report'),false);
    assert.deepEqual(definitions,original);
  });
  await check('New application group labels rebind locale while manufacturer names and canonical query values stay literal',async h=>{
    let locale='one';const bindings=[],translated=(source,args=[])=>`${locale}:${String(source).replace(/\{(\d+)\}/g,(match,index)=>index<args.length?String(typeof args[index]==='function'?args[index]():args[index]):match)}`;
    h.context.window.CeasefireI18n={translate:translated,term:source=>()=>translated(source),text(el,source,args){const update=()=>{el.textContent=translated(source,args);};bindings.push(update);update();return el;},attr(el,name,source,args){const update=()=>el.setAttribute(name,translated(source,args));bindings.push(update);update();return el;}};
    const definitions=[{key:'document',label:'Report',options:[{value:'R1',label:'R1',group:'Promat'}]},{key:'services',label:'Services',options:[{value:'Copper Pipes',label:'Copper Pipes',group:'Unlagged metal pipes'}]},{key:'frl',label:'FRL',options:[{value:'-/120/30',label:'-/120/30',group:'120'}]}];
    h.setRoute(path=>path==='/api/libraries'?meta():({...records('technical'),filters:definitions}));await h.api.open('technical');
    const groups=walk(h.pane('technical').filterControls).filter(n=>n.tagName==='optgroup');assert.deepEqual(groups.map(n=>n.getAttribute('label')),['Promat','one:Unlagged metal pipes','one:120 minutes']);
    locale='two';bindings.forEach(update=>update());assert.deepEqual(groups.map(n=>n.getAttribute('label')),['Promat','two:Unlagged metal pipes','two:120 minutes']);assert.deepEqual(groups.map(n=>n.children[0].value),['R1','Copper Pipes','-/120/30']);
  });
  await check('Technical Document menu handles inside/outside events and keyboard focus, then removes obsolete document listeners',async h=>{
    await h.api.open('technical','technical-1');const pane=h.pane('technical'),doc=h.context.document;
    const menu=()=>walk(pane.detailPanel).find(node=>node.className==='calculator-document-menu library-document-menu');
    const wrapper=menu(),toggle=wrapper.children[0],list=wrapper.children[1],actions=list.children;
    assert.equal(doc.listeners.pointerdown.length,1);assert.equal(doc.listeners.focusin.length,1);assert.equal(list.hidden,true);
    await toggle.emit('click');assert.equal(toggle.getAttribute('aria-expanded'),'true');assert.equal(list.hidden,false);
    await doc.emit('pointerdown',{target:actions[0]});assert.equal(list.hidden,false,'A pointer inside the menu keeps it open.');
    await doc.emit('focusin',{target:actions[1]});assert.equal(list.hidden,false,'Focus inside the menu keeps it open.');
    await doc.emit('pointerdown',{target:h.byId('outside-menu')});assert.equal(list.hidden,true);
    const down=await wrapper.emit('keydown',{key:'ArrowDown'});assert.equal(down.defaultPrevented,true);assert.equal(down.propagationStopped,true);assert.equal(doc.activeElement,actions[0]);assert.equal(list.hidden,false);
    await wrapper.emit('keydown',{key:'End'});assert.equal(doc.activeElement,actions[1]);
    await wrapper.emit('keydown',{key:'ArrowDown'});assert.equal(doc.activeElement,actions[0]);
    await wrapper.emit('keydown',{key:'ArrowUp'});assert.equal(doc.activeElement,actions[1]);
    await wrapper.emit('keydown',{key:'Escape'});assert.equal(list.hidden,true);assert.equal(doc.activeElement,toggle);
    await toggle.emit('click');await doc.emit('focusin',{target:h.byId('outside-menu')});assert.equal(list.hidden,true);
    const oldPointer=doc.listeners.pointerdown[0],oldFocus=doc.listeners.focusin[0];
    await h.api.open('technical','technical-2');assert.notEqual(menu(),wrapper);assert.equal(doc.listeners.pointerdown.length,1);assert.equal(doc.listeners.focusin.length,1);assert.ok(!doc.listeners.pointerdown.includes(oldPointer));assert.ok(!doc.listeners.focusin.includes(oldFocus));
    const next=menu();await next.children[0].emit('click');assert.equal(next.children[1].hidden,false);
    await h.context.audit.showList(pane);assert.equal(next.children[1].hidden,true);assert.equal(doc.listeners.pointerdown.length,0);assert.equal(doc.listeners.focusin.length,0);assert.equal(pane.documentCleanup,null);
  });
  await check('Technical Library cards and details expose actions for using existing records', async h => {
    const item = {...detail('technical', 'technical-1'), editable: true};
    h.setRoute(path => path === '/api/libraries' ? meta() : path.includes('?') ? {...records('technical'), items:[item]} : item);
    await h.api.open('technical');
    const pane = h.pane('technical');
    function verify(container) {
      const nodes = walk(container);
      assert.ok(nodes.every(node => !node.dataset.libraryEdit && !node.dataset.libraryDelete && !node.dataset.libraryCreate));
      assert.ok(nodes.some(node => node.dataset.libraryAdd === item.id));
      assert.ok(nodes.some(node => node.dataset.libraryLink === item.id));
    }
    verify(pane.list);
    await h.api.open('technical', item.id);
    verify(pane.detailPanel);
  });
  await check('Documentation uses the selected Technical item or explicitly opens its selector without a false receipt',async h=>{
    assert.deepEqual(copy(await h.api.documentationExport({format:'pdf'})),{selectionRequired:true});await h.api.open('technical','technical-1');
    const pane=h.pane('technical'),before=copy(pane.detail),receipt={saved:true,path:'C:/Fixture/item.pdf',filename:'item.pdf',destination:'project'};let captured;
    h.context.window.CeasefireDownloads={save:async(path,payload,options)=>{captured={path,payload:copy(payload),button:options.button};return receipt;}};
    await h.api.open('penetration');const button=h.byId('documentation-export');assert.equal(await h.api.documentationExport({format:'pdf'},button),receipt);assert.deepEqual(captured,{path:'/api/technical/item.pdf',payload:{id:'technical-1'},button});assert.deepEqual(copy(pane.detail),before);
    h.context.window.CeasefireDownloads.save=async()=>{throw Error('Actual source error');};await assert.rejects(h.api.documentationExport({format:'xlsx'},button),/Actual source error/);assert.equal(pane.documentPending,null);
  });
  await check('Firestopping detail downloads refetch that saved item and leave composer/editor drafts untouched',async h=>{
    const source=detail('penetration','penetration-1');const draft={globals:{captured:'saved'},rows:[{id:'row-1',inputs:{K:'Saved service'}}]};
    h.setRoute(path=>path==='/api/libraries'?meta():path.endsWith('/edit')?{id:source.id,draft,configuration:{savedPrice:17},diagram:{available:false}}:source);
    const saved=[];h.context.window.CeasefireDownloads={save:async(...args)=>{saved.push(copy(args.slice(0,2)));return{filename:'FIRESTOPPING_ITEM-R1.pdf'};}};
    await h.api.open('penetration',source.id);const pane=h.pane('penetration');
    const menu=walk(pane.detailPanel).find(node=>String(node.className).includes('library-document-menu'));
    assert.ok(menu);assert.equal(menu.children[1].id,'firestopping-item-document-actions');
    await menu.children[0].emit('click');assert.equal(menu.children[1].hidden,false);
    await menu.children[1].children[0].emit('click');await flush();
    assert.equal(saved.length,1);assert.equal(saved[0][0],'/api/penetration/item.pdf');
    assert.deepEqual(saved[0][1],{item:{...draft.rows[0],library_item_id:source.id},globals:draft.globals,configuration:{savedPrice:17},diagram:null});
    assert.equal(pane.documentPending,null);assert.equal(menu.children[1].hidden,true);assert.match(pane.message.textContent,/FIRESTOPPING_ITEM/);
  });
  await check('A late saved Firestopping capture cannot download a newly selected item',async h=>{
    const pending=deferred();let downloads=0;
    h.setRoute(path=>path==='/api/libraries'?meta():path.endsWith('/edit')?pending.promise:detail('penetration',path.split('/').at(-1)));
    h.context.window.CeasefireDownloads={save:async()=>{downloads++;}};
    await h.api.open('penetration','penetration-1');const pane=h.pane('penetration');
    const menu=walk(pane.detailPanel).find(node=>String(node.className).includes('library-document-menu'));
    const download=menu.children[1].children[0].emit('click');await flush();
    await h.api.open('penetration','penetration-2');pending.resolve({id:'penetration-1',draft:{globals:{},rows:[{id:'row-1'}]},configuration:{}});
    await download;assert.equal(downloads,0);assert.equal(pane.selected,'penetration-2');assert.equal(pane.documentPending,null);
  });
  console.log(`${passed} library UI regression checks passed.`);
})().catch(error=>{console.error(error);process.exitCode=1;});
