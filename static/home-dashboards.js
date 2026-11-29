/* Home dashboards use the signed-in member's live register projections. */
(() => {
  'use strict';
  const root = document.getElementById('home-dashboards-root');
  if (!root) return;
  const embeddedOnHome = !!root.closest('#view-home');
  const dashboardHeading = embeddedOnHome ? 'h2' : 'h1';
  const panelHeading = embeddedOnHome ? 'h3' : 'h2';
  const types = {aggregate:'Number', bar:'Bar chart', line:'Line chart', pie:'Pie chart', table:'Table'};
  const maxTabs=21, maxWidgetsPerTab=43;
  const factoryTitles={operations:'Operations',pipeline:'Pipeline','my-work':'My work','lead-count':'Total leads',
    'projects-and-orders':'Projects and Orders','projects-by-status':'Projects by status',
    'work-orders-by-status':'Work Orders by status','purchase-orders-by-status':'Purchase Orders by status',
    'presented-quotes':'Presented quote value (incl. GST)','open-followups':'Leads with open follow-ups',
    'lead-stages':'Leads by stage','requested-forms':'My requested forms'};
  function displayTitle(record){return record.title===factoryTitles[record.id]?tr(record.title):record.title;}
  const measures = {count:'Count records', sum:'Sum', average:'Average', min:'Minimum', max:'Maximum'};
  const periods = {all:'All time',this_month:'This month',last_month:'Last month',last_7_days:'Last 7 days',
    last_30_days:'Last 30 days',this_year:'This year',custom:'Custom range'};
  const operators = {eq:'Is', ne:'Is not', contains:'Contains', empty:'Is empty', not_empty:'Is not empty', gt:'Greater than', lt:'Less than',gte:'On or after',lte:'On or before'};
  const widths = [[1,'One column'],[2,'Two columns'],[3,'Full width']];
  const icons = {
    star:'m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.2l-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
    edit:'m4 16-1 5 5-1L20 8l-4-4ZM14 6l4 4', add:'M12 5v14M5 12h14',
    copy:'M7 16H4V3h12v3M9 8h12v13H9z', close:'m6 6 12 12M18 6 6 18',
    left:'m14.5 5-7 7 7 7', right:'m9.5 5 7 7-7 7', options:'M5 12h.1M12 12h.1M19 12h.1',
    aggregate:'M3 7h18M8 12h8m-5 5h2', bar:'M3 20h18M5 17V9h3v8m3 0V4h3v13m3 0v-6h3v6',
    line:'M3 4v16h18M5 15l5-5 4 3 7-8', pie:'M11 3v10h10A9 9 0 1 1 11 3ZM14 2.8A9 9 0 0 1 21.2 10H14Z',
    table:'M3 4h18v16H3zM3 10h18m-12-6v16', bookmark:'M6 4h12v17l-6-4-6 4z'
  };
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  function tr(source,args=[]) {
    return window.CeasefireI18n?.translate(source,args) ?? source.replace(/\{(\d+)\}/g, (_,n)=>String(args[n]));
  }
  function label(tag,cls,source,args=[]) { return el(tag,cls,tr(source,args)); }
  function svgElement(tag,attrs={}) {
    const node=document.createElementNS('http://www.w3.org/2000/svg',tag);
    for(const [key,value] of Object.entries(attrs)) node.setAttribute(key,String(value));
    return node;
  }
  function icon(name) {
    const svg=svgElement('svg',{viewBox:'0 0 24 24','aria-hidden':'true',focusable:false,class:'dash-icon'});
    svg.append(svgElement('path',{d:icons[name]})); return svg;
  }
  function button(name,run,{glyph,only=false,primary=false,standardIcon}={}) {
    const onClick=()=>{if(!busy) Promise.resolve().then(run).catch(showError);};
    if(standardIcon)return window.ClassifireFormControls.iconButton(name,standardIcon,onClick);
    const node=el('button','button '+(primary?'primary':'secondary')+(only?' dash-icon-only':''));
    node.type='button';
    if(glyph) node.append(icon(glyph));
    if(only) {node.setAttribute('aria-label',tr(name));node.title=tr(name);}
    else node.append(label('span','',name));
    node.addEventListener('click',onClick);
    return node;
  }
  function toolbarSymbol(name,kind,run) {
    const node=button(name,run,{only:true});
    node.classList.add('app-'+kind+'-button');
    const symbol=el('span','button-symbol',kind==='back'?'←':'↻');
    symbol.setAttribute('aria-hidden','true');
    node.append(symbol);
    return node;
  }
  function textInput(value,update,max=120) {
    const control=el('input'); control.value=value; control.maxLength=max;
    control.addEventListener('input',()=>update(control.value)); return control;
  }
  function field(name,control) {
    const wrapper=el('label','field dash-field');
    control.setAttribute('aria-label',tr(name));
    wrapper.append(label('span','',name),control);return wrapper;
  }
  function select(choices,value,change) {
    const node=el('select');
    for(const [id,name] of choices) node.add(new Option(tr(name),String(id)));
    node.value=String(value??'');
    node.addEventListener('change',()=>change(node.value));return node;
  }
  function check(name,checked,change) {
    const control=el('input');control.type='checkbox';control.checked=checked;
    control.setAttribute('aria-label',tr(name));
    const wrapper=el('label','dash-check');
    wrapper.append(control,label('span','',name));control.addEventListener('change',()=>change(control.checked));
    return wrapper;
  }
  function conditionLabel(op,field) {
    if(['money','number'].includes(field?.type)&&op==='gte')return 'At least';
    if(['money','number'].includes(field?.type)&&op==='lte')return 'At most';
    return operators[op]||op;
  }
  const clone=value=>structuredClone(value);
  const uid=()=>crypto.randomUUID();
  let active=false, generation=0, queryRevision=0, pendingQuery=null, queryTimer=0, tick=0;
  let member='', mode='dashboard', directory=[], sources=[], manager=false, saved=null, draft=null;
  const newTabPeriods=new Map();
  let tabId='', selected='', inspector='', results={}, busy=false, message='', failed=false;
  let listSearch='', favouritesOnly=false, detailsDialog=null, lastRead='', initialDraft='';
  let accessContext='',refreshError='';
  // Only the current record visit owns a return path. Keep the query in this
  // window; fetch the authorised rows again when the member comes back.
  let recordReturn=null,openingRecord=false,resumeView=null;
  const renderedResults=new WeakMap();
  const accessKey=()=>{
    const user=window.ClassifireAccess?.user;
    return JSON.stringify([user?.id,user?.role,user?.account_type]);
  };
  function tabPeriod() {
    if(draft&&newTabPeriods.has(tabId))return newTabPeriods.get(tabId);
    const choices=saved?.id===data()?.id?saved?.tab_periods:null;
    return choices&&Object.hasOwn(choices,tabId)?choices[tabId]:null;
  }
  function defaultDateField(source) {
    return source?.fields.find(f=>f.id==='created_at')||source?.fields.find(f=>f.type==='date');
  }
  function effectiveConfig(w) {
    const selection=tabPeriod(),config=w.config;
    if(!selection)return config;
    const {date_period:original,...rest}=config;
    if(selection.preset==='all')return rest;
    const field=original?.field||defaultDateField(getSource(config.source))?.id;
    if(!field)return config;
    const date_period={field,preset:selection.preset};
    if(selection.preset==='custom')Object.assign(date_period,{start:selection.start,end:selection.end});
    return {...rest,date_period};
  }
  const queryKey=w=>JSON.stringify([accessKey(),data()?.id,tabId,w.type,effectiveConfig(w),zone(),window.ClassifireCurrency.code]);
  function listSignature(w,c=w.config) {
    // Only a layout fingerprint is needed to detect reconfigured lists on return.
    // Presentation settings do not affect which rows a list contains.
    const source=getSource(c.source);
    const dateDependent=c.date_period||[c.dimension,c.group,...(c.filters||[]).map(filter=>filter.field)].some(id=>getField(source,id)?.type==='date');
    const definition=[w.type,c.source,c.dimension,c.group,c.granularity,c.filters,c.filter_mode,c.sort,c.columns,dateDependent?zone():null];
    if(c.date_period){
      const {field,preset,start,end}=c.date_period;
      definition.push([field,preset,start,end]);
    }
    const encoded=JSON.stringify(definition);
    let hash=0xcbf29ce484222325n;
    for(let i=0;i<encoded.length;i++)hash=BigInt.asUintN(64,(hash^BigInt(encoded.charCodeAt(i)))*0x100000001b3n);
    return hash.toString(16).padStart(16,'0');
  }
  function storeView(view) {
    if(!member||accessContext!==accessKey())return;
    resumeView=view;
    window.ClassifireDashboardResume?.remember(view);
  }
  function rememberLocation(drill=null) {
    if(!active||draft)return;
    const inDashboard=mode==='dashboard';
    storeView({active:true,dashboardId:inDashboard?saved?.id||null:null,tabId:inDashboard?tabId||null:null,drill});
  }
  async function shouldResume() {
    await window.ClassifireAccess?.ready;
    return Boolean((await window.ClassifireDashboardResume?.read())?.active);
  }
  function widgetResult(w) {
    const entry=results[w.id];
    return entry?.key===queryKey(w)?entry:null;
  }
  const data=()=>draft||saved;
  const currentTab=()=>data()?.tabs.find(tab=>tab.id===tabId);
  const getSource=id=>sources.find(source=>source.id===id);
  const getField=(source,id)=>source?.fields.find(f=>f.id===id);
  const currentWidget=()=>currentTab()?.widgets.find(w=>w.id===selected);
  const listTools=window.createDashboardListTools({el,tr,icon,button,field,api,openList:openSavedList});
  const hasReturn=()=>Boolean(recordReturn&&recordReturn.account===accessKey());
  function isReturnRecord(source,id,sourceFile) {
    return hasReturn()&&recordReturn.source===source&&recordReturn.recordId===id&&
      (!recordReturn.sourceFile||recordReturn.sourceFile===sourceFile);
  }
  function clearReturn() {
    if(recordReturn && !active && !openingRecord && resumeView?.active)storeView({...resumeView,active:false});
    recordReturn=null;
    window.ClassifireDashboardHistory?.clear();
  }
  const isDirty=()=>Boolean(draft && JSON.stringify(draft)!==initialDraft);
  const signedInId=()=>window.ClassifireAccess?.user?.id || '';
  async function api(path,body,signal) {
    const owner=member,scope=accessContext;
    const user=window.ClassifireAccess?.user;
    const response=await fetch('/api/dashboards'+path,{cache:'no-store',signal,keepalive:path==='/tab-period',headers:{'Content-Type':'application/json','X-CRM-Member':owner||'anonymous','X-Dashboard-Access':(user?.role||'')+':'+(user?.account_type||'')},
      ...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});
    const payload=response.ok?await response.json():await response.json().catch(()=>({}));
    if(owner!==signedInId()||scope!==accessKey()) throw new Error(tr('The signed-in account changed. Reopen Dashboards.'));
    if(!response.ok) throw Object.assign(new Error(tr(payload.error||'The dashboard request failed.')),{status:response.status});
    return payload;
  }
  function stopQueries() {
    ++queryRevision;pendingQuery?.abort();pendingQuery=null;clearTimeout(queryTimer);clearTimeout(tick);
  }
  function showError(err) {
    if(err?.name==='AbortError'||!active) return;
    if(member!==signedInId()||accessContext!==accessKey()) {
      clearReturn();deactivate();root.replaceChildren(label('p','message error','The signed-in account changed. Reopen Dashboards.'));return;
    }
    failed=true;message=err?.message||String(err);updateMessage();
    if(err?.status===409&&draft?.version){
      root.querySelector('.dash-message')?.append(' ',button('Reload saved dashboard',async()=>{
        if(await confirmAction('Discard changes?', 'Discard the unsaved dashboard changes?', 'Discard changes'))await loadDashboard(draft.id,tabId);
      }));
    }
  }
  function updateMessage() {
    const feedback=root.querySelector('.dash-message');
    if(!feedback)return;
    feedback.textContent=message;feedback.hidden=!message;
    feedback.classList.toggle('error',failed);feedback.setAttribute('role',failed?'alert':'status');
  }
  function stageNotice(text='',error=false) {message=text;failed=error;updateMessage();}
  function frame() {
    const feedback=el('p','dash-message message');root.replaceChildren(feedback);updateMessage();
  }
  async function open() {
    const current=++generation;
    await window.ClassifireAccess?.ready;
    if(current!==generation)return;
    const owner=signedInId(), scope=accessKey(), same=scope===accessContext;
    if(!same) {clearReturn();saved=null;draft=null;tabId='';selected='';inspector='';results={};directory=[];mode='dashboard';resumeView=null;}
    member=owner;accessContext=scope;results={};lastRead='';active=true;
    stopQueries();stageNotice();frame();
    root.append(label('p','helper','Loading dashboards…'));
    try {
      const [list, catalogue,remembered]=await Promise.all([api(''),api('/sources'),window.ClassifireDashboardResume?.read()]);
      if(current!==generation || !active)return;
      directory=list.dashboards;sources=catalogue.sources;manager=Boolean(list.can_manage);
      if(draft && manager) {render();scheduleQuery();return;}
      draft=null;
      const origin=hasReturn()?recordReturn:null;
      if(origin&&directory.some(item=>item.id===origin.dashboardId)){
        await loadDashboard(origin.dashboardId,origin.tabId,origin);return;
      }
      if(origin)clearReturn();
      resumeView=remembered||null;
      if(!directory.length || (resumeView ? !resumeView.dashboardId : mode==='list')){showList();return;}
      if(resumeView&&directory.some(item=>item.id===resumeView.dashboardId)){
        await loadDashboard(resumeView.dashboardId,resumeView.tabId,null,resumeView.drill);return;
      }
      const first=directory.find(item=>item.id===saved?.id)||directory.find(item=>item.id==='operations')||directory[0];
      await loadDashboard(first.id);
    }catch(error) {
      if(current!==generation||!active)return;
      if(error.status===401||error.status===403)clearReturn();
      frame();showError(error);root.append(button('Retry',open));
    }
  }
  async function loadDashboard(id,preferredTab=tabId,origin=null,resumeDrill=null) {
    const current=++generation;stopQueries();results={};lastRead='';
    frame();root.append(label('p','helper','Loading dashboard…'));
    try {
      const record=await api('/detail?id='+encodeURIComponent(id));
      if(current!==generation||!active)return;
      saved=record;draft=null;inspector='';selected='';mode='dashboard';
      tabId=record.tabs.find(tab=>tab.id===preferredTab)?.id||record.tabs[0]?.id||'';
      stageNotice();render();scheduleQuery();
      if(origin&&origin===recordReturn){
        await restoreRecordList(origin);
        if(!detailsDialog?.open)rememberLocation();
      }else if(resumeDrill){
        const w=currentTab()?.widgets.find(item=>item.id===resumeDrill.widgetId);
        const list=resumeDrill.list;
        if(tabId===preferredTab&&w&&listSignature(w,effectiveConfig(w))===resumeDrill.signature&&getSource(w.config.source)&&
            typeof list?.search==='string'&&Number.isSafeInteger(list.page)&&list.page>0&&[10,25,50,100,200].includes(list.pageSize)){
          await drill(w,list.group,list.series,list);
        }
        if(!detailsDialog?.open){
          rememberLocation();stageNotice(tr('The original list is no longer available in this dashboard.'));
        }
      }else rememberLocation();
      return current===generation&&active;
    }catch(error){if(current===generation&&active){
      if([401,403,404].includes(error.status))clearReturn();
      frame();showError(error);
      if(hasReturn()||resumeDrill)root.append(button('Retry',open));
      root.append(toolbarSymbol('Back to dashboards','back',showList));
    }}
  }
  function deactivate() {
    if(active&&!openingRecord&&resumeView?.active)storeView({...resumeView,active:false});
    active=false;++generation;stopQueries();results={};lastRead='';detailsDialog?.close();detailsDialog=null;root.replaceChildren();
  }
  async function leave() {
    if(busy)return false;
    if(isDirty() && !await confirmAction('Discard changes?', 'Discard the unsaved dashboard changes?', 'Discard changes'))return false;
    if(busy)return false;
    draft=null;inspector='';deactivate();return true;
  }
  function confirmAction(title,detail,action) {
    return window.CeasefireDialogs.confirm(tr(title),tr(detail),tr(action),tr('Cancel'));
  }
  function showList() {clearReturn();stopQueries();mode='list';rememberLocation();stageNotice();render();}
  function begin(record=saved,isNew=false) {
    newTabPeriods.clear();
    draft=clone(record);initialDraft=isNew?'':JSON.stringify(draft);
    mode='dashboard';inspector=isNew?'dashboard':'';selected='';
    tabId=draft.tabs.find(tab=>tab.id===tabId)?.id||draft.tabs[0].id;
    stageNotice();render();if(isNew)scheduleQuery();
  }
  function newDashboard() {
    const record={id:uid(),version:0,title:tr('New dashboard'),favourite:false,tabs:[{id:uid(),title:tr('Overview'),widgets:[]}]};
    begin(record,true);
  }
  function upsert(record) {
    const pos=directory.findIndex(item=>item.id===record.id);
    const summary={id:record.id,title:record.title,version:record.version,favourite:record.favourite,updated_at:record.updated_at};
    if(pos<0)directory.push(summary);else directory[pos]=summary;
  }
  async function mutate(run) {
    if(busy)return;
    const version=generation;
    busy=true;root.inert=true;
    try {const next=await run();if(version===generation&&active)next?.();}
    catch(error){if(version===generation&&active)showError(error);}
    finally {busy=false;root.inert=false;}
  }
  function save() {
    if(!draft.title.trim()||draft.tabs.some(tab=>!tab.title.trim()||tab.widgets.some(w=>!w.title.trim()))) {
      showError(new Error(tr('Enter a name for the dashboard, its tabs and its widgets.')));return;
    }
    for(const tab of draft.tabs){
      const invalid=tab.widgets.find(w=>periodProblem(w.config.date_period));
      if(invalid){
        tabId=tab.id;openInspector('widget',invalid.id);
        stageNotice(tr(periodProblem(invalid.config.date_period)),true);scheduleQuery();
        return;
      }
    }
    const {id,title,tabs,version}=draft;
    const staged=Object.fromEntries(tabs.filter(t=>newTabPeriods.has(t.id)).map(t=>[t.id,newTabPeriods.get(t.id)]));
    return mutate(async()=>{
      const record=await api('/save',{id,title,tabs,version,...(Object.keys(staged).length?{new_tab_periods:staged}:{})});
      return ()=>{saved=record;upsert(record);draft=null;inspector='';rememberLocation();stageNotice(tr('Dashboard saved.'));render();scheduleQuery();};
    });
  }
  function cancelEdit() {
    const newRecord=!draft.version;draft=null;inspector='';selected='';
    if(newRecord){showList();return;}
    tabId=saved.tabs.find(t=>t.id===tabId)?.id||saved.tabs[0].id;
    rememberLocation();stageNotice();render();scheduleQuery();
  }
  function setFavourite() {
    const id=saved.id;
    return mutate(async()=>{
      const result=await api('/favourite',{id,favourite:!saved.favourite});
      return ()=>{saved.favourite=result.favourite;upsert(saved);render();};
    });
  }
  function duplicateDashboard() {
    return mutate(async()=>{
      const copy=await api('/duplicate',{id:saved.id,version:saved.version,new_id:uid()});
      return ()=>{saved=copy;upsert(copy);tabId=copy.tabs[0].id;results={};rememberLocation();stageNotice();render();scheduleQuery();};
    });
  }
  async function deleteDashboard() {
    if(!await confirmAction('Delete dashboard?', 'Delete this dashboard and its tabs and widgets?', 'Delete'))return;
    const id=saved.id;
    return mutate(async()=>{
      await api('/delete',{id,version:saved.version});
      return ()=>{directory=directory.filter(item=>item.id!==id);saved=null;draft=null;showList();};
    });
  }
  function renderList() {
    if(root.closest('#view-dashboards')){
      const top=el('div','dash-top');
      top.append(label('h1','workspace-title-accent','Dashboards'));root.append(top);
    }
    const list=el('div','dash-list'),tools=el('div','dash-list-tools');
    const search=textInput(listSearch,value=>{listSearch=value;fillList();});search.type='search';
    tools.append(field('Search dashboards',search),check('Favourites',favouritesOnly,on=>{favouritesOnly=on;fillList();}));
    if(manager)tools.append(button('New dashboard',newDashboard,{glyph:'add',primary:true}));
    function fillList() {
      list.replaceChildren();
      for(const record of directory.filter(x=>(!favouritesOnly||x.favourite)&&displayTitle(x).toLocaleLowerCase().includes(listSearch.trim().toLocaleLowerCase()))) {
        const card=el('button','card dash-directory-card');card.type='button';
        card.append(el('strong','',displayTitle(record)));
        if(record.favourite)card.append(label('span','dash-favourite-label','Favourite'));
        card.addEventListener('click',()=>loadDashboard(record.id,''));list.append(card);
      }
      if(!list.children.length)list.append(label('p','helper','No matching dashboards.'));
    }
    fillList();root.append(tools,list);
  }
  function preserveInspectorFocus() {
    const focused=document.activeElement,panel=root.querySelector('.dash-inspector');
    if(!panel?.contains(focused)||!focused.matches('input,select,button'))return ()=>{};
    const name=element=>element.getAttribute('aria-label')||element.textContent;
    const matches=node=>[...node?.querySelectorAll(focused.tagName)||[]].filter(element=>name(element)===name(focused));
    const index=matches(panel).indexOf(focused);
    return ()=>matches(root.querySelector('.dash-inspector'))[index]?.focus({preventScroll:true});
  }
  function render() {
    if(!active)return;
    const restore=preserveInspectorFocus();frame();
    if(mode==='list'){renderList();return;}
    const record=data(),tab=currentTab();if(!record)return;
    const top=el('div','dash-top'),title=el('div','dash-title');
    if(!draft)title.append(toolbarSymbol('Back to dashboards','back',showList));
    title.append(el(dashboardHeading,'',displayTitle(record)));top.append(title);
    const actions=el('div','dash-actions');
    if(draft){
      const add=button('Add widget',()=>openInspector('add'),{glyph:'add'});
      add.disabled=!tab||tab.widgets.length>=maxWidgetsPerTab||!sources.length;
      actions.append(button('Dashboard settings',()=>openInspector('dashboard'),{glyph:'edit',only:true}),
        add,
        button('Cancel',cancelEdit),button('Save',save,{primary:true}));
    }else{
      const star=button('Favourite dashboard',setFavourite,{glyph:'star',only:true});
      star.setAttribute('aria-pressed',String(!!record.favourite));
      actions.append(listTools.savedMenu(record.id),star,toolbarSymbol('Refresh','refresh',()=>scheduleQuery(0,true)));
      if(manager){
        const duplicate=button('Duplicate dashboard',duplicateDashboard,{standardIcon:'copy'});
        duplicate.id='dash-duplicate-dashboard';
        actions.append(button('Edit',()=>begin(),{glyph:'edit',primary:true}),duplicate,
          button('Delete dashboard',deleteDashboard,{standardIcon:'remove'}));
      }
    }
    top.append(actions);root.append(top);
    if(!tab){root.append(label('p','helper','No tabs are available for your account.'));return;}
    const strip=el('div','dash-tabs workspace-section-tabs');strip.setAttribute('role','group');strip.setAttribute('aria-label',tr('Dashboard tabs'));
    for(const item of record.tabs) {
      const choose=el('button','dash-tab workspace-section-tab',displayTitle(item));choose.type='button';
      choose.dataset.tabId=item.id;
      choose.setAttribute('aria-pressed',String(tab.id===item.id));
      if(draft)enableDrag(choose,record.tabs,item,'tab');
      choose.addEventListener('click',()=>{
        if(tabId===item.id){
          if(draft)openInspector('tab');
          return;
        }
        window.CeasefireButtonSounds?.navigationOpened?.('cardTab');
        tabId=item.id;selected='';inspector='';lastRead='';rememberLocation();stageNotice();render();scheduleQuery();
      });strip.append(choose);
    }
    if(draft){
      const add=button('Add tab',()=>{const t={id:uid(),title:tr('New tab'),widgets:[]};draft.tabs.push(t);tabId=t.id;openInspector('tab');scheduleQuery();},{glyph:'add',only:true});
      add.disabled=record.tabs.length>=maxTabs;strip.append(add);
    }
    root.append(strip,tabPeriodControl());
    const workspace=el('div','dash-workspace'+(draft&&inspector?' has-inspector':''));
    const grid=el('div','dash-grid');grid.setAttribute('aria-label',displayTitle(tab));
    for(const w of tab.widgets)grid.append(widgetCard(w));
    if(!tab.widgets.length) {
      const empty=el('div','card dash-empty');empty.append(label('p','helper','This tab has no widgets.'));
      if(draft)empty.append(button('Add widget',()=>openInspector('add'),{glyph:'add'}));grid.append(empty);
    }
    workspace.append(grid);if(draft&&inspector)workspace.append(settingsPanel());
    root.append(workspace);
    const observed=el('time','dash-read-time helper');
    if(lastRead){observed.dateTime=lastRead;observed.textContent=tr('Checked {0}',[new Date(lastRead).toLocaleTimeString(document.documentElement.lang||'en-AU')]);}
    root.append(observed);restore();
  }
  function openInspector(kind,id) {
    inspector=kind;selected=id||'';render();
    root.querySelector('.dash-inspector '+panelHeading)?.focus({preventScroll:true});
  }
  function closeInspector() {
    const kind=inspector,id=selected;inspector='';selected='';render();
    const target=kind==='widget'?root.querySelector('[data-widget-id="'+CSS.escape(id)+'"] .dash-card-head button'):
      kind==='tab'?root.querySelector('.dash-tab[aria-pressed="true"]'):root.querySelector(kind==='add'?'.dash-actions button:nth-child(2)':'.dash-actions button');
    target?.focus({preventScroll:true});
  }
  function defaultColumns(source) {
    const preferred={
      leads:['name','stage','owner','follow_up_date'], quotes:['reference','client','status','amount'],
      forms:['name','status','creator','updated_at'], projects:['name','project_no','client','status'],
      work_orders:['reference','client','status','amount'], purchase_orders:['reference','supplier','status','amount'],
      invoices:['reference','client','status','amount'],time_entries:['member','start','work_order','amount']
    };
    return (preferred[source.id]||source.fields.map(f=>f.id).slice(0,4)).filter(id=>getField(source,id));
  }
  function configuration(type,source) {
    const base={source:source.id,measure:'count',filters:[]};
    if(type==='table')base.columns=defaultColumns(source);
    if(['bar','line','pie'].includes(type))base.dimension=source.fields.find(f=>f.type==='select')?.id||source.fields[0].id;
    return base;
  }
  function addWidget(type) {
    const tab=currentTab(),source=sources[0];if(!source||tab.widgets.length>=maxWidgetsPerTab)return;
    const widget={id:uid(),type,width:type==='aggregate'?1:3,title:tr(types[type]),config:configuration(type,source)};
    tab.widgets.push(widget);openInspector('widget',widget.id);scheduleQuery();
  }
  function reorder(items,id,offset) {
    const i=items.findIndex(item=>item.id===id),dest=i+offset;
    if(i<0||dest<0||dest>=items.length)return;
    const [move]=items.splice(i,1);items.splice(dest,0,move);render();
  }
  function placement(items,item) {
    const bars=el('div','dash-actions');
    const before=button('Move earlier',()=>reorder(items,item.id,-1),{glyph:'left',only:true});
    const after=button('Move later',()=>reorder(items,item.id,1),{glyph:'right',only:true});
    before.disabled=items[0].id===item.id;after.disabled=items.at(-1).id===item.id;bars.append(before,after);return bars;
  }
  function replaceConfig(widget,type,source) {
    const period=widget.config.date_period;
    widget.type=type;widget.config=configuration(type,source);
    if(period&&getField(source,period.field)?.type==='date')widget.config.date_period=period;
    delete results[widget.id];render();scheduleQuery();
  }
  function titleField(name,target) {
    return field(name,textInput(target.title,value=>{
      target.title=value;
      const heading=target===draft?root.querySelector('.dash-title '+dashboardHeading):target===currentTab()
        ? root.querySelector('.dash-tab[aria-pressed=true]'):root.querySelector('[data-widget-id="'+CSS.escape(target.id)+'"] '+panelHeading);
      if(heading)heading.textContent=value;
    }));
  }
  function settingsPanel() {
    const panel=el('aside','card dash-inspector'),head=el('div','dash-card-head');
    const names={dashboard:'Dashboard settings',tab:'Tab settings',add:'Add widget',widget:'Widget settings'};
    const title=label(panelHeading,'',names[inspector]);title.tabIndex=-1;
    head.append(title,button('Close settings',closeInspector,{glyph:'close',only:true}));panel.append(head);
    const tab=currentTab();
    if(inspector==='dashboard')panel.append(titleField('Dashboard name',draft));
    if(inspector==='add') {
      const list=el('div','dash-type-picker');list.setAttribute('role','group');
      for(const [type,name] of Object.entries(types)) {
        const pick=button(name,()=>addWidget(type),{glyph:type});pick.disabled=!sources.length||tab.widgets.length>=maxWidgetsPerTab;list.append(pick);
      }
      panel.append(list);if(!sources.length)panel.append(label('p','helper','No data sources are available.'));
    }
    if(inspector==='tab') {
      panel.append(titleField('Tab name',tab),placement(draft.tabs,tab));
      const duplicate=button('Duplicate tab',()=>{
        const copy=clone(tab);copy.id=uid();copy.title=tr('{0} (copy)',[tab.title]).slice(0,120);
        copy.widgets.forEach(w=>{w.id=uid();});draft.tabs.splice(draft.tabs.indexOf(tab)+1,0,copy);
        tabId=copy.id;openInspector('tab');scheduleQuery();
      },{glyph:'copy'});
      duplicate.disabled=draft.tabs.length>=maxTabs;
      const remove=button('Delete tab',async()=>{
        if(!await confirmAction('Delete tab?', 'Remove this tab and its widgets from the layout?', 'Delete'))return;
        draft.tabs.splice(draft.tabs.indexOf(tab),1);tabId=draft.tabs[0].id;inspector='';render();scheduleQuery();
      });
      remove.disabled=draft.tabs.length<=1;panel.append(duplicate,remove);
    }
    if(inspector==='widget') {
      const w=currentWidget();if(!w)return panel;
      const source=getSource(w.config.source);
      panel.append(titleField('Widget name',w));
      if(source) {
        panel.append(field('Widget type',select(Object.entries(types),w.type,type=>replaceConfig(w,type,source))),
          field('Source',select(sources.map(s=>[s.id,s.label]),source.id,id=>replaceConfig(w,w.type,getSource(id)))));
        widgetSettings(panel,w,source);
      }else panel.append(label('p','helper','This data source is unavailable.'));
      panel.append(field('Width',select(widths,w.width,value=>{w.width=Number(value);render();})),placement(tab.widgets,w));
      const duplicate=button('Duplicate widget',()=>{
        const copy=clone(w);copy.id=uid();copy.title=tr('{0} (copy)',[w.title]).slice(0,120);
        tab.widgets.splice(tab.widgets.indexOf(w)+1,0,copy);openInspector('widget',copy.id);scheduleQuery();
      },{standardIcon:'copy'});
      duplicate.disabled=tab.widgets.length>=maxWidgetsPerTab;
      const actions=el('div','dash-item-actions');
      actions.append(duplicate,button('Remove widget',()=>{
        tab.widgets.splice(tab.widgets.indexOf(w),1);selected='';inspector='';render();scheduleQuery();
      },{standardIcon:'remove'}));
      panel.append(actions);
    }
    return panel;
  }
  function periodProblem(period) {
    if(period?.preset!=='custom')return '';
    if(!period.start||!period.end)return 'Enter a start date and an end date.';
    if(![period.start,period.end].every(date=>/^\d{4}-\d{2}-\d{2}$/.test(date)))return 'Choose a valid reporting period.';
    if(period.end<period.start)return 'The end date must be on or after the start date.';
    return '';
  }
  function periodDates(period) {
    if(!period?.start||!period?.end)return '';
    const date=window.ClassifireDates.date;
    return date(period.start)+' – '+date(period.end);
  }
  function periodCaption(source,period,resolved) {
    return [tr(periods[period.preset]),tr(getField(source,period.field).label),periodDates(resolved)].filter(Boolean).join(' · ');
  }
  function customDates(resolved) {
    if(resolved?.start&&resolved?.end)return {start:resolved.start,end:resolved.end};
    const now=new Date();
    const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
    return {start:today.slice(0,8)+'01',end:today};
  }
  async function setTabPeriod(period) {
    const dashboardId=data().id,id=tabId;
    const onSavedTab=saved?.id===dashboardId&&saved.tabs.some(t=>t.id===id);
    await mutate(async()=>{
      const choice=onSavedTab?(await api('/tab-period',{dashboardId,tabId:id,period})).period:period;
      return ()=>{
        if(onSavedTab){
          saved.tab_periods={...saved.tab_periods,[id]:choice};
        }else if(choice)newTabPeriods.set(id,choice);
        else newTabPeriods.delete(id);
        lastRead='';stageNotice();render();scheduleQuery();
      };
    });
  }
  function tabPeriodControl() {
    const form=el('form','dash-tab-period'),current=tabPeriod(),preset=current?.preset||'widget';
    form.setAttribute('aria-label',tr('Tab reporting period'));
    const custom=el('div','dash-tab-custom');
    const start=el('input'),end=el('input');
    start.type=end.type='date';
    const apply=label('button','button secondary','Apply');
    apply.type='submit';
    const error=el('span','dash-period-error');
    error.setAttribute('role','status');
    const readCustom=()=>({preset:'custom',start:start.value,end:end.value});
    function checkDates() {
      const issue=periodProblem(readCustom());
      error.textContent=issue?tr(issue):'';
      apply.disabled=!!issue||(preset==='custom'&&start.value===current.start&&end.value===current.end);
    }
    function showCustom(show) {
      range.hidden=show;
      if(!show){custom.remove();return;}
      form.insertBefore(custom,range);
      const resolved=preset==='custom'?current:current&&currentTab()?.widgets.map(widgetResult).find(entry=>entry?.value?.date_period)?.value.date_period;
      const bounds=customDates(resolved);
      start.value=bounds.start;end.value=bounds.end;checkDates();
    }
    async function commit(period) {
      const dashboard=data().id,id=tabId,scope=accessContext;
      form.setAttribute('aria-busy','true');
      await setTabPeriod(period);
      if(!active||scope!==accessContext||dashboard!==data()?.id||tabId!==id)return;
      if(form.isConnected){
        form.removeAttribute('aria-busy');
        // The write failed. Keep custom inputs available to retry.
        if(period?.preset!=='custom'){picker.value=preset;showCustom(preset==='custom');}
      }
      root.querySelector('.dash-tab-period select')?.focus({preventScroll:true});
    }
    const picker=select([['widget','Widget settings'],...Object.entries(periods)],preset,value=>{
      if(value==='custom'){showCustom(true);return;}
      showCustom(false);
      void commit(value==='widget'?null:{preset:value});
    });
    const range=el('span','helper dash-tab-range',tabRangeText());
    form.append(field('Tab reporting period',picker),range);
    custom.append(field('Start date',start),field('End date',end),apply,error);
    custom.addEventListener('input',checkDates);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      if(picker.value==='custom'&&!apply.disabled)void commit(readCustom());
    });
    showCustom(preset==='custom');
    return form;
  }
  function tabRangeText() {
    const period=tabPeriod();
    if(!period||period.preset==='all'||period.preset==='custom')return '';
    const result=currentTab()?.widgets.map(widgetResult).find(entry=>!entry?.notice&&entry?.value?.date_period);
    return periodDates(result?.value.date_period);
  }
  function periodPreview(w) {
    const issue=periodProblem(w.config.date_period);
    if(tabPeriod()&&!issue)return '';
    return issue?tr(issue):periodDates(widgetResult(w)?.value.date_period);
  }
  function periodSettings(panel,w,source) {
    const fields=source.fields.filter(f=>f.type==='date');
    if(!fields.length)return;
    const box=el('div','dash-period-settings'),c=w.config,period=c.date_period;
    const picker=select(Object.entries(periods),period?.preset||'all',preset=>{
      if(preset==='all')delete c.date_period;
      else{
        const resolved=widgetResult(w)?.value.date_period;
        c.date_period={field:period?.field||defaultDateField(source).id,preset};
        if(preset==='custom'){
          // Start with the range on screen so it can be adjusted one day at a time.
          Object.assign(c.date_period,customDates(resolved));
        }
      }
      stageNotice();render();scheduleQuery();
    });
    box.append(field('Reporting period',picker));panel.append(box);
    if(tabPeriod())box.append(label('span','helper','The preview uses the tab reporting period.'));
    if(!period)return;
    box.append(field('Date field',select(fields.map(f=>[f.id,f.label]),period.field,id=>{
      period.field=id;stageNotice();scheduleQuery();
    })));
    if(period.preset==='custom'){
      const dates=el('div','dash-period-dates');
      for(const [key,name] of [['start','Start date'],['end','End date']]){
        const input=el('input');input.type='date';input.required=true;input.value=period[key];
        input.addEventListener('input',()=>{period[key]=input.value;stageNotice();scheduleQuery(200);});
        dates.append(field(name,input));
      }
      box.append(dates);
    }
    const preview=el('output','helper dash-period-preview',periodPreview(w));
    box.append(preview);
  }
  function widgetSettings(panel,w,source) {
    const c=w.config;
    const choices=source.fields.map(f=>[f.id,f.label]);
    const dimChoices=source.fields.filter(f=>!['money','number'].includes(f.type)).map(f=>[f.id,f.label]);
    function set(key,value,rebuild=false) {
      c[key]=value;
      if(rebuild)render();
      scheduleQuery(180);
    }
    periodSettings(panel,w,source);
    if(w.type==='table') {
      const columns=el('fieldset','dash-fieldset');columns.append(label('legend','','Columns'));
      const visible=c.columns||defaultColumns(source);
      for(const [id,name] of choices)columns.append(check(name,visible.includes(id),on=>{
        const current=c.columns||defaultColumns(source);
        const next=on?[...current,id]:current.filter(v=>v!==id);
        if(next.length)set('columns',next);else render();
      }));
      panel.append(columns,field('Rows',select([[10,'10'],[25,'25'],[50,'50'],[100,'100'],[200,'200']],c.limit||50,val=>set('limit',Number(val)))));
      panel.append(field('Sort by',select([['position','Position'],['alphabetical','Alphabetical'],['value_desc','Highest first'],['value_asc','Lowest first']],c.sort||'position',value=>set('sort',value))));
    }else{
      const available=getField(source,'amount')?Object.entries(measures):[['count',measures.count]];
      panel.append(field('Measure',select(available,c.measure||'count',value=>set('measure',value))));
      if(w.type!=='aggregate') {
        panel.append(field(w.type==='pie'?'Slices':'X axis',select(dimChoices,c.dimension,value=>{
          if(value===c.group)delete c.group;
          set('dimension',value,true);
        })));
        if(w.type!=='pie')panel.append(field('Group by',select([['','None'],...dimChoices.filter(([id])=>id!==c.dimension)],c.group||'',value=>set('group',value,true))));
        if(getField(source,c.dimension)?.type==='date'||getField(source,c.group)?.type==='date')
          panel.append(field('Date granularity',select([['day','Day'],['week','Week'],['month','Month'],['quarter','Quarter'],['year','Year']],c.granularity||'day',value=>set('granularity',value))));
        panel.append(field('Sort by',select([['position','Position'],['alphabetical','Alphabetical'],['value_desc','Highest first'],['value_asc','Lowest first']],c.sort||'position',value=>set('sort',value))),
          check('Omit zero values',!!c.omit_zero,on=>set('omit_zero',on)));
        if(w.type==='bar')panel.append(field('Orientation',select([['vertical','Vertical'],['horizontal','Horizontal']],c.orientation||'vertical',value=>set('orientation',value))));
        panel.append(check('Data labels',!!c.show_labels,on=>set('show_labels',on)));
        if(c.group||w.type==='pie')panel.append(check('Legend',c.show_legend!==false,on=>set('show_legend',on)));
        if(c.group)panel.append(check('Stacked',!!c.stacked,on=>set('stacked',on)));
      }
    }
    const box=el('fieldset','dash-fieldset');box.append(label('legend','','Filters'));
    const filters=c.filters||[];
    if(filters.length>1)box.append(field('Match',select([['and','All filters'],['or','Any filter']],c.filter_mode||'and',value=>set('filter_mode',value))));
    function filterValue(f) {
      if(f.type==='boolean')return true;
      if(f.type==='person')return '@me';
      if(f.options?.length)return f.options[0];
      return '';
    }
    function changeRule(){render();scheduleQuery(180);}
    for(const [i,rule] of filters.entries()) {
      const group=el('div','dash-filter-rule'),f=getField(source,rule.field);if(!f)continue;
      group.append(field('Field',select(choices,f.id,value=>{
        const next=getField(source,value);filters[i]={field:value,op:'eq',value:filterValue(next)};changeRule();
      })),field('Condition',select((f.operators||['eq','ne','empty','not_empty']).map(op=>[op,conditionLabel(op,f)]),rule.op,op=>{
        rule.op=op;if(['empty','not_empty'].includes(op))delete rule.value;else if(rule.value===undefined)rule.value=filterValue(f);changeRule();
      })));
      if(!['empty','not_empty'].includes(rule.op)){
        const bind=value=>{rule.value=value;scheduleQuery(250);};
        let input;
        if(f.type==='boolean')input=select([['true','Yes'],['false','No']],String(rule.value),val=>bind(val==='true'));
        else if(f.options?.length && ['eq','ne'].includes(rule.op))input=select(f.options.map(s=>[s,optionLabel(s,f)]),rule.value,bind);
        else if(f.type==='person' && ['eq','ne'].includes(rule.op)) {
          const choices=el('datalist');choices.id='dash-people-'+i;
          choices.append(new Option(tr('Current member'),'@me'));
          for(const item of currentTab().widgets){
            if(item.config.source!==source.id||item.config.dimension!==f.id)continue;
            for(const g of widgetResult(item)?.value.groups||[])if(g.key)choices.append(new Option(g.label,g.key));
          }
          input=textInput(rule.value??'@me',bind,250);input.setAttribute('list',choices.id);group.append(choices);
        }else{
          input=textInput(rule.value??'',bind,250);if(f.type==='date')input.type='date';if(['money','number'].includes(f.type))input.type='number';
        }
        group.append(field('Value',input));
      }
      group.append(button('Remove filter',()=>{filters.splice(i,1);changeRule();}));box.append(group);
    }
    const add=button('Add filter',()=>{
      const f=source.fields.find(field=>field.type==='select')||source.fields[0];
      c.filters=filters;filters.push({field:f.id,op:'eq',value:filterValue(f)});changeRule();
    },{glyph:'add'});add.disabled=filters.length>=20;box.append(add);panel.append(box);
  }
  function enableDrag(target,items,item,kind,handle=target) {
    const key='application/x-classifire-'+kind;
    handle.draggable=true;
    handle.addEventListener('dragstart',event=>{event.dataTransfer.effectAllowed='move';event.dataTransfer.setData(key,item.id);});
    target.addEventListener('dragover',event=>{if(event.dataTransfer.types.includes(key))event.preventDefault();});
    target.addEventListener('drop',event=>{
      const from=items.findIndex(x=>x.id===event.dataTransfer.getData(key));if(from<0)return;
      event.preventDefault();reorder(items,items[from].id,items.indexOf(item)-from);
    });
  }
  function resizeEdge(card,w) {
    const edge=el('div','dash-size-edge');
    edge.setAttribute('aria-hidden','true');
    edge.addEventListener('pointerdown',event=>{
      if(event.button!==0||!draft)return;
      event.preventDefault();edge.setPointerCapture(event.pointerId);
      const grid=card.parentElement,columns=getComputedStyle(grid).gridTemplateColumns.split(' ').length;
      if(columns<=1)return;
      const start=event.clientX,width=w.width,step=(grid.clientWidth+parseFloat(getComputedStyle(grid).columnGap))/columns;
      const direction=getComputedStyle(grid).direction==='rtl'?-1:1;
      const move=e=>{
        const size=Math.max(1,Math.min(3,width+Math.round(direction*(e.clientX-start)/step)));
        if(size===w.width)return;
        card.classList.replace('dash-width-'+w.width,'dash-width-'+size);w.width=size;
      };
      function end(e){
        if(e.type==='pointercancel')w.width=width;else move(e);
        edge.removeEventListener('pointermove',move);edge.removeEventListener('pointerup',end);edge.removeEventListener('pointercancel',end);render();
      }
      edge.addEventListener('pointermove',move);edge.addEventListener('pointerup',end);edge.addEventListener('pointercancel',end);
    });
    card.append(edge);
  }
  function widgetCard(w) {
    const card=el('article','card dash-widget dash-width-'+w.width);card.dataset.widgetId=w.id;
    const header=el('div','dash-card-head');header.append(el(panelHeading,'',displayTitle(w)));
    if(draft) {
      const edit=button('Widget settings',()=>openInspector('widget',w.id),{glyph:'edit',only:true});
      edit.setAttribute('aria-label',tr('Edit {0}',[displayTitle(w)]));header.append(edit);
      if(w.id===selected && inspector==='widget')card.classList.add('selected');
      enableDrag(card,currentTab().widgets,w,'widget',header);resizeEdge(card,w);
      card.addEventListener('click',event=>{
        if(!event.target.closest('button,summary,details,.dash-size-edge'))openInspector('widget',w.id);
      });
    }
    const body=el('div','dash-widget-body'),footer=el('div','dash-widget-footer');
    footer.hidden=true;
    const scope=el('span','dash-widget-scope'),view=button('Matching records',()=>drill(w));
    view.className='dash-view-records';
    view.append(icon('right'));
    footer.append(scope,view);
    card.append(header,body,footer);renderResult(w,body);return card;
  }
  function filterDescription(source,f) {
    const field=getField(source,f.field);
    if(!field)return '';
    const value=f.value==='@me'?tr('Current member'):f.value===undefined?'':displayValue(f.value,field);
    return [tr(field.label),tr(conditionLabel(f.op,field)),value].filter(Boolean).join(' ');
  }
  function renderWidgetFooter(w,body,result) {
    const footer=body.parentElement.querySelector('.dash-widget-footer'),source=getSource(w.config.source);
    footer.hidden=!!draft||!source||!result||!['ready','partial'].includes(result.state)||result.count==null;
    if(footer.hidden){
      footer.firstChild.textContent='';
      footer.lastChild.firstChild.textContent='';
      return;
    }
    const {filters=[],measure='count'}=w.config;
    const scope=[tr(source.label)];
    if(measure!=='count'){
      scope.push([tr(measures[measure]),tr(getField(source,'amount').label)].join(' · '));
      if(result.unit==='AUD'||result.unit==='NZD')scope.push(result.unit);
    }
    if(result.date_period)scope.push(periodCaption(source,result.date_period,result.date_period));
    if(filters.length===1)scope.push(filterDescription(source,filters[0]));
    if(filters.length>1)scope.push(tr('Filters ({0})',[filters.length]));
    const caption=scope.join(' · ');
    if(footer.firstChild.textContent!==caption)footer.firstChild.textContent=caption;
    const link=footer.lastChild,formatted=format(result.count,'count');
    const text=result.count===1?tr('View 1 record'):tr('View {0} records',[formatted]);
    if(link.firstChild.textContent!==text)link.firstChild.textContent=text;
    link.setAttribute('aria-haspopup','dialog');
  }
  function format(value,unit) {
    if(value===null||value===undefined||value==='')return '—';
    if(unit==='AUD'||unit==='NZD')return window.ClassifireCurrency.format(value,unit);
    const options={maximumFractionDigits:2};
    if(unit==='hours')Object.assign(options,{style:'unit',unit:'hour',unitDisplay:'short'});
    return new Intl.NumberFormat(document.documentElement.lang||'en-AU',options).format(value);
  }
  function displayValue(value,f,currency=window.ClassifireCurrency.code) {
    if(value===null||value===undefined||value==='')return '—';
    if(f?.type==='money')return format(value,currency);
    if(f?.type==='number')return format(value,'count');
    if(f?.type==='boolean')return tr(value?'Yes':'No');
    if(f?.type==='select')return tr(optionLabel(value,f));
    if(f?.type==='date')return window.ClassifireDates?.date(value)||String(value);
    return String(value);
  }
  function optionLabel(value,field){
    if(field===getField(getSource('work_orders'),'status'))return window.ClassifireDocumentBoard.workOrderStageLabel(value);
    const s=String(value);return s.charAt(0).toUpperCase()+s.slice(1);
  }
  function table(columns,rows) {
    const scroller=el('div','dash-table-scroll'),grid=el('table','dash-data-table'),head=grid.createTHead().insertRow();
    for(const name of columns){const cell=el('th','',name);cell.scope='col';head.append(cell);}
    const body=grid.createTBody();
    for(const values of rows){const row=body.insertRow();for(const value of values)row.insertCell().append(value);}
    scroller.append(grid);return scroller;
  }
  async function openDashboardRecord(w,row,list) {
    if(openingRecord||!active||draft||!row.link?.id)return;
    const origin={account:accessKey(),dashboardId:saved.id,tabId,widgetId:w.id,query:queryKey(w),
      source:w.config.source,recordId:row.link.id,sourceFile:row.link.source_file,rowKey:String(row.id),list};
    recordReturn=origin;
    openingRecord=true;
    try {
      const opened=await window.ClassifireDashboardNavigation.openRecord(origin.source,row);
      if(recordReturn!==origin)return;
      if(opened&&hasReturn())window.ClassifireDashboardHistory?.recordOpened();
      else clearReturn();
    }catch(error){
      if(recordReturn===origin)clearReturn();
      throw error;
    }finally{openingRecord=false;}
  }
  function focusRecord(container,key) {
    const link=Array.from(container.querySelectorAll('button[data-record-key]')).find(node=>node.dataset.recordKey===key);
    link?.focus();
  }
  async function restoreRecordList(origin) {
    const w=currentTab()?.widgets.find(item=>item.id===origin.widgetId);
    clearReturn();
    if(!w||queryKey(w)!==origin.query||!getSource(w.config.source)){
      stageNotice(tr('The original list is no longer available in this dashboard.'));return;
    }
    const card=Array.from(root.querySelectorAll('.dash-widget')).find(node=>node.dataset.widgetId===w.id);
    if(card){
      card.tabIndex=-1;
      if(origin.list?.expanded)card.dataset.expandValues='true';
      if(!origin.list)card.dataset.focusRecord=origin.rowKey;
      card.focus();
    }
    if(origin.list){
      await drill(w,origin.list.group,origin.list.series,{...origin.list,rowKey:origin.rowKey});
    }
  }
  function rowsTable(w,result,c=w.config,getListState) {
    const source=getSource(c.source),fields=(result.columns||c.columns||defaultColumns(source)).map(id=>getField(source,id));
    return table(fields.map(f=>tr(f?.label||'')),result.rows.map(row=>fields.map((f,i)=>{
      const cell=displayValue(row[f?.id],f,row.currency),nav=window.ClassifireDashboardNavigation;
      if(i===0&&!draft&&nav?.openRecord&&row.id){
        return recordLink(cell,()=>openDashboardRecord(w,row,getListState?.()),row.id);
      }
      return cell;
    })));
  }
  function summaryResult(result) {
    return ({restricted:'You do not have access to this data source.',unavailable:'Source unavailable.',updating:'Updating source…',
      invalid:'Invalid configuration.',partial:'Some source records are unavailable.'})[result.state];
  }
  function renderResult(w,body) {
    const entry=widgetResult(w),r=entry?.value;
    renderWidgetFooter(w,body,r&&['ready','partial'].includes(r.state)?r:null);
    let note=body.querySelector('.dash-refresh-note');
    if(entry?.notice){
      if(!note){note=el('p','helper dash-refresh-note');body.prepend(note);}
      const time=new Date(entry.observedAt).toLocaleString(document.documentElement.lang||'en-AU',{dateStyle:'short',timeStyle:'short'});
      note.textContent=tr(entry.notice,[time]);
    }else note?.remove();
    let view=body.querySelector('.dash-widget-result');
    if(!view){view=el('div','dash-widget-result');body.append(view);}
    // An unrelated source row can change the register revision while every
    // displayed value and native record link in this widget stays the same.
    const stamp=JSON.stringify([entry?.key,!!draft,r&&{...r,source_revision:undefined}]);
    if(renderedResults.get(body)===stamp)return;
    renderedResults.set(body,stamp);
    const expanded=view.querySelector('.dash-values')?.open;
    const focused=document.activeElement,hadFocus=view.contains(focused);
    view.replaceChildren();drawResult(w,view,r);
    const card=body.parentElement;
    if(card.dataset.focusRecord&&r&&r.state!=='updating'){
      if(document.activeElement===card)focusRecord(view,card.dataset.focusRecord);
      delete card.dataset.focusRecord;
    }
    const disclosure=view.querySelector('.dash-values');
    if(disclosure&&(expanded||card.dataset.expandValues)){
      disclosure.open=true;delete card.dataset.expandValues;
    }
    if(hadFocus){
      const key=node=>node.dataset.recordKey??node.getAttribute('aria-label')??node.textContent;
      const same=[...view.querySelectorAll('button,summary,[tabindex]')].find(node=>node.localName===focused.localName&&key(node)===key(focused));
      const next=same||disclosure?.querySelector('summary')||body;
      if(next===body)body.tabIndex=-1;
      next.focus({preventScroll:true});
    }
  }
  function drawResult(w,body,r) {
    if(!r){body.append(label('p','helper','Loading…'));return;}
    if(r.state!=='ready'){
      body.append(el('p','dash-state',tr(r.message||summaryResult(r)||'Source unavailable.')));
      if(r.state!=='partial')return;
    }
    if(w.type==='aggregate'){
      body.append(el('strong','dash-kpi',format(r.value,r.unit)));
      if(r.count===0)body.append(label('p','helper','No matching records.'));
    }else if(r.count===0&&!r.groups?.length)body.append(label('p','helper','No matching records.'));
    else if(r.count==null&&!r.rows?.length&&!r.groups?.length)return;
    else if(w.type==='table'){
      body.append(rowsTable(w,r));
      if(r.truncated)body.append(label('p','helper','Showing {0} of {1} records',[r.rows.length,r.count]));
    }else{
      drawChart(body,w,r);
      if(r.truncated)body.append(label('p','helper','Some groups are hidden. Narrow the filters to show all groups.'));
    }
    if(r.missing_amounts&&w.config.source!=='time_entries')body.append(label('p','helper','Missing amounts in {0} records',[r.missing_amounts]));
  }

  function chartText(svg,x,y,text,anchor='middle',cls='dash-axis-text') {
    // Plot coordinates stay fixed when the surrounding interface uses right-to-left text.
    if(document.documentElement.dir==='rtl'&&anchor!=='middle')anchor=anchor==='end'?'start':'end';
    const node=svgElement('text',{x,y,'text-anchor':anchor,class:cls});node.textContent=text;svg.append(node);
    return node;
  }
  function abbrev(value,max) {
    const s=String(value);return s.length>max?s.slice(0,max-1)+'…':s;
  }
  function seriesClass(i){return 'dash-series-'+(i%8);}
  function filterForGroup(w,group,id=w.config.dimension) {
    const c=w.config,field=getField(getSource(c.source),id);
    if(!field||draft||!group)return null;
    if(group.key===null)return field.operators.includes('empty')?[{field:field.id,op:'empty'}]:null;
    if(field.type==='date'&&c.granularity&&c.granularity!=='day'){
      const since=new Date(group.key+'T00:00:00Z'),until=new Date(since);
      if(!Number.isFinite(since.valueOf()))return null;
      if(c.granularity==='week')until.setUTCDate(until.getUTCDate()+7);
      else until.setUTCMonth(until.getUTCMonth()+({month:1,quarter:3,year:12})[c.granularity]);
      return [{field:field.id,op:'gte',value:group.key},{field:field.id,op:'lt',value:until.toISOString().slice(0,10)}];
    }
    return [{field:field.id,op:'eq',value:group.key}];
  }
  function wrapMark(node,w,group,name,series) {
    const title=svgElement('title');title.textContent=name;node.append(title);
    if(filterForGroup(w,group)){
      node.classList.add('dash-chart-link');
      const open=()=>drill(w,group,series);
      node.addEventListener('click',open);
      if(node.localName==='text'){
        node.setAttribute('role','button');node.setAttribute('tabindex','0');
        node.setAttribute('aria-label',name);node.setAttribute('aria-haspopup','dialog');
        node.addEventListener('keydown',event=>{
          if(event.key!=='Enter'&&event.key!==' ')return;
          event.preventDefault();if(!event.repeat)open();
        });
      }
    }
    return node;
  }
  function legend(body,labels) {
    const list=el('ul','dash-legend');
    labels.forEach((name,i)=>{const item=el('li');item.append(el('i',seriesClass(i)),el('span','',name));list.append(item);});
    body.append(list);
  }
  function drawPie(svg,w,r) {
    const total=r.groups.reduce((sum,g)=>sum+Number(g.value),0);
    if(total<=0||r.groups.some(g=>Number(g.value)<0))return false;
    svg.setAttribute('viewBox','0 0 340 210');
    let a=-Math.PI/2;
    for(const [i,g] of r.groups.entries()){
      const share=Number(g.value)/total;if(share<=0)continue;
      const end=a+2*Math.PI*share;
      const x=angle=>170+90*Math.cos(angle),y=angle=>104+90*Math.sin(angle);
      const mark=share===1?svgElement('circle',{cx:170,cy:104,r:90}):
        svgElement('path',{d:'M170 104 L'+x(a)+' '+y(a)+' A90 90 0 '+(share>.5?1:0)+' 1 '+x(end)+' '+y(end)+' Z'});
      mark.setAttribute('class',seriesClass(i));svg.append(wrapMark(mark,w,g,groupLabel(w,g)+' · '+format(g.value,r.unit)));
      if(w.config.show_labels&&share>.055){
        const mid=(a+end)/2;chartText(svg,170+57*Math.cos(mid),108+57*Math.sin(mid),Math.round(100*share)+'%','middle','dash-slice-text');
      }
      a=end;
    }
    return true;
  }
  function drawCartesian(svg,w,r,series) {
    const horizontal=w.type==='bar'&&w.config.orientation==='horizontal', stacked=!!w.config.stacked&&series.length>1;
    const rows=r.groups.map(g=>{
      let pos=0,neg=0;
      return series.map(s=>{
        const raw=w.config.group?g.series?.find(v=>v.key===s.key)?.value:g.value;
        if(raw===null||raw===undefined)return null;
        const v=Number(raw),start=stacked?(v<0?neg:pos):0,end=start+v;
        if(v<0)neg=end;else pos=end;
        return {v,start,end};
      });
    });
    const ends=rows.flat().filter(Boolean).map(d=>d.end);
    const min=Math.min(0,...ends),max=Math.max(0,...ends);
    const compact=horizontal&&w.width===1;
    const step=Math.max(compact?29:42,!stacked&&w.type==='bar'?14*series.length:0),n=rows.length;
    const width=horizontal?(compact?390:730):Math.max(730,n*step+95);
    const height=horizontal?Math.max(compact?115:180,n*step+38):235;
    const names=r.groups.map(g=>groupLabel(w,g));
    const labelWidth=compact?Math.max(76,...names.map(s=>Math.min(s.length,19)*9.3+21)):147;
    const left=horizontal?labelWidth:75,top=compact?12:20;
    const right=width-(compact&&w.config.show_labels?46:26),bottom=height-(horizontal?28:48);
    const axis=v=>(v-min)/(max-min||1);
    const scale=v=>horizontal?left+axis(v)*(right-left):bottom-axis(v)*(bottom-top);
    const band=(horizontal?bottom-top:right-left)/Math.max(n,1);
    const center=i=>(horizontal?top:left)+band*(i+.5);
    svg.setAttribute('viewBox','0 0 '+width+' '+height);
    if(compact)svg.classList.add('dash-compact-chart');
    if(!horizontal&&width>850)svg.setAttribute('width',width*.83);
    if(horizontal)svg.setAttribute('height',height);
    const ticks=max===min?1:5;
    for(let i=0;i<ticks;i++){
      const value=min+(max-min)*i/(ticks-1||1),p=scale(value);
      const a=horizontal?{x1:p,x2:p,y1:top,y2:bottom}:{x1:left,x2:right,y1:p,y2:p};
      svg.append(svgElement('line',{...a,class:'dash-gridline'}));
      const mark=r.unit==='count'&&!Number.isInteger(value)?'':new Intl.NumberFormat(document.documentElement.lang||'en-AU',{notation:'compact',maximumFractionDigits:1}).format(value);
      if(mark)chartText(svg,horizontal?p:left-10,horizontal?bottom+19:p+4,mark,horizontal?'middle':'end');
    }
    r.groups.forEach((g,i)=>{
      const text=names[i];
      const axisLabel=chartText(svg,horizontal?left-10:center(i),horizontal?center(i)+4:bottom+22,
        abbrev(text,horizontal?19:Math.max(5,Math.floor(band/7))),horizontal?'end':'middle');
      wrapMark(axisLabel,w,g,text);
    });
    series.forEach((s,j)=>{
      let path='',previous=false;const points=[];
      rows.forEach((row,i)=>{
        const d=row[j];if(!d){previous=false;return;}
        const g=r.groups[i],p=scale(d.end),base=scale(d.start),thick=band*.62/(stacked?1:series.length);
        const offset=center(i)-band*.31+(stacked?0:j*thick);
        let mark;
        if(w.type==='line'){
          path+=(previous?' L':' M')+center(i)+' '+p;previous=true;
          mark=svgElement('circle',{cx:center(i),cy:p,r:4.2});
        }else{
          const length=Math.max(d.v===0?1:0,Math.abs(p-base)),start=Math.min(p,base);
          mark=svgElement('rect',horizontal?{x:start,y:offset,width:length,height:thick,rx:2}:{x:offset,y:start,width:thick,height:length,rx:2});
        }
        mark.setAttribute('class',seriesClass(j));
        points.push(wrapMark(mark,w,g,[groupLabel(w,g),w.config.group?s.label:'',format(d.v,r.unit)].filter(Boolean).join(' · '),w.config.group?s:null));
        if(w.config.show_labels){
          const x=horizontal?p+4:w.type==='line'?center(i):offset+thick/2,y=horizontal?offset+thick/2:p-5;
          chartText(svg,x,y,format(d.v,r.unit),horizontal?'start':'middle','dash-value-text');
        }
      });
      if(w.type==='line')svg.append(svgElement('path',{d:path,class:'dash-line '+seriesClass(j)}));
      svg.append(...points);
    });
  }
  function groupLabel(w,g,dimension=w.config.dimension) {
    const f=getField(getSource(w.config.source),dimension);
    return f?.type==='select'&&g.key!=null?displayValue(g.key,f):g.label;
  }
  function drawChart(body,w,r) {
    if(!r.groups?.length){body.append(label('p','helper','No matching groups.'));return;}
    const svg=svgElement('svg',{role:draft||w.type==='pie'?'img':'group','aria-label':displayTitle(w),class:'dash-chart'});
    const scroller=el('div','dash-chart-scroll');scroller.append(svg);body.append(scroller);
    const seriesMap=new Map();
    for(const g of r.groups)for(const s of g.series||[])seriesMap.set(s.key,{...s,label:groupLabel(w,s,w.config.group)});
    const series=w.config.group?[...seriesMap.values()]:[{key:null,label:tr('Value')}];
    if(w.type==='pie'){
      if(r.truncated)scroller.remove();
      else if(drawPie(svg,w,r)){
        if(w.config.show_legend!==false)legend(body,r.groups.map(g=>groupLabel(w,g)));
      }else scroller.replaceChildren(label('p','helper','Pie charts require positive values.'));
    }else{
      drawCartesian(svg,w,r,series);
      if(w.config.group&&w.config.show_legend!==false)legend(body,series.map(s=>s.label));
    }
    const details=el('details','dash-values');details.append(label('summary','','Chart data'));
    const field=getField(getSource(w.config.source),w.config.dimension);
    const rows=r.groups.map(g=>{
      const name=groupLabel(w,g),cell=filterForGroup(w,g)?recordLink(name,()=>drill(w,g),JSON.stringify([g.key])):name;
      const vals=w.config.group?series.map(s=>{
        const bucket=g.series?.find(v=>v.key===s.key),value=format(bucket?.value,r.unit);
        if(!bucket||!filterForGroup(w,bucket,w.config.group))return value;
        const link=recordLink(value,()=>drill(w,g,bucket),JSON.stringify([g.key,bucket.key]));link.setAttribute('aria-label',[name,s.label,value].join(' · '));return link;
      }):[format(g.value,r.unit)];
      return [cell,...vals];
    });
    details.append(table([tr(field?.label||'Category'),...series.map(s=>s.label)],rows));body.append(details);
  }
  function recordLink(name,go,key) {
    const link=el('button','dash-record-link',name);link.type='button';
    if(key!==undefined)link.dataset.recordKey=key;
    link.addEventListener('click',()=>Promise.resolve().then(go).catch(showError));return link;
  }
  function updateCards() {
    const tab=currentTab();
    for(const card of root.querySelectorAll('.dash-widget')){
      const w=tab?.widgets.find(item=>item.id===card.dataset.widgetId);
      if(w)renderResult(w,card.querySelector('.dash-widget-body'));
    }
    const preview=root.querySelector('.dash-period-preview');
    if(preview&&currentWidget()){
      const text=periodPreview(currentWidget());
      if(preview.textContent!==text)preview.textContent=text;
    }
    const range=root.querySelector('.dash-tab-range');
    if(range)range.textContent=tabRangeText();
    const time=root.querySelector('.dash-read-time');
    if(time&&lastRead) {time.dateTime=lastRead;time.textContent=tr('Checked {0}',[new Date(lastRead).toLocaleTimeString(document.documentElement.lang||'en-AU')] );}
  }
  const zone=()=>Intl.DateTimeFormat().resolvedOptions().timeZone;
  async function openSavedList(id,shortcut) {
    if(!await loadDashboard(id,shortcut.tabId))return;
    if(!active||draft||saved?.id!==id||mode!=='dashboard')return;
    const w=currentTab()?.widgets.find(widget=>widget.id===shortcut.widgetId);
    if(tabId!==shortcut.tabId||!w||!getSource(w.config.source)||listSignature(w)!==shortcut.signature){
      stageNotice(tr('The original list is no longer available in this dashboard.'));return;
    }
    await drill(w,shortcut.list.group,shortcut.list.series,shortcut.list);
  }
  function statusPicker(w,group,change) {
    const source=getSource(w.config.source),id=w.config.dimension;
    if(!['status','stage'].includes(id))return null;
    const dimension=getField(source,id);
    if(!dimension?.options)return null;
    const choices=dimension.options.map(key=>({key,label:displayValue(key,dimension)}));
    const unspecified=widgetResult(w)?.value?.groups?.find(entry=>entry.key===null);
    if(unspecified||group?.key===null)choices.push({key:null,label:tr('Unspecified')});
    const node=el('select');
    node.add(new Option(tr(id==='stage'?'All stages':'All statuses'),''));
    const value=item=>item.key??'__unspecified__';
    for(const item of choices)node.add(new Option(item.label,value(item)));
    node.value=group?value(group):'';
    node.addEventListener('change',()=>change(choices.find(item=>value(item)===node.value)||null));
    return field(dimension.label,node);
  }
  async function drill(w,g,series,restored=null) {
    const rule=g?filterForGroup(w,g):[],source=getSource(w.config.source),secondary=series?filterForGroup(w,series,w.config.group):[];
    if(!rule||!source||!secondary||!active||draft)return;
    detailsDialog?.close();
    const dialog=el('dialog','card dash-drill'),head=el('div','dash-card-head'),content=el('div','dash-drill-data');
    detailsDialog=dialog;
    dialog.dataset.source=source.id;
    const heading=el('h2','',[displayTitle(w),g?groupLabel(w,g):tr('Matching records'),series?.label].filter(Boolean).join(' · '));heading.id='dash-drill-title';
    head.append(heading,button('Close',()=>{rememberLocation();dialog.close();},{glyph:'close',only:true}));
    dialog.setAttribute('aria-labelledby',heading.id);
    const filters=w.config.filters||[],drillFilters=[...rule,...secondary];
    const chips=el('ul','dash-filter-chips');
    const chip=f=>el('li','',filterDescription(source,f));
    dialog.append(head);
    const period=effectiveConfig(w).date_period;
    let periodChip;
    let displayedPeriod;
    if(period){
      const periodFilters=el('ul','dash-filter-chips');
      periodChip=el('li','',periodCaption(source,period,widgetResult(w)?.value.date_period));
      periodFilters.append(periodChip);dialog.append(periodFilters);
      // A record list can stay open into the next day or month.
      dialog.addEventListener('dashboard-period-check',()=>{
        const entry=widgetResult(w);
        const latest=!entry?.notice&&entry?.value.date_period;
        if(displayedPeriod&&latest&&(latest.start!==displayedPeriod.start||latest.end!==displayedPeriod.end)){
          void loadPage();
        }
      });
    }
    if(filters.length){
      dialog.append(label('strong','dash-filter-caption',w.config.filter_mode==='or'?'Any filter':'All filters'));
      chips.append(...filters.map(chip));dialog.append(chips);
    }
    if(drillFilters.length){
      const buckets=el('ul','dash-filter-chips');buckets.append(...drillFilters.map(chip));dialog.append(buckets);
    }
    const search=el('input');search.type='search';search.maxLength=200;
    const status=el('p','dash-search-status');status.setAttribute('role','status');
    const filtersRow=el('div','dash-drill-toolbar');
    const switchGroup=statusPicker(w,g,next=>{
      const loading=drill(w,next,series,{...listState(),page:1});
      detailsDialog?.querySelector('.dash-drill-toolbar select')?.focus();
      loading.catch(showError);
    });
    if(switchGroup)filtersRow.append(switchGroup);
    filtersRow.append(field('Search records',search));
    dialog.append(filtersRow,status,content);
    root.append(dialog);
    let pending=null, timer;
    const pager=window.ClassifirePagination.create('dashboard-'+source.id);
    if(restored){
      search.value=restored.search;
      pager.restore(restored.page,restored.pageSize);
    }
    const groupKey=group=>group?{key:group.key,label:group.label}:null;
    const widgetCard=Array.from(root.querySelectorAll('.dash-widget')).find(node=>node.dataset.widgetId===w.id);
    if(restored?.expanded && widgetCard){
      widgetCard.dataset.expandValues='true';
      const values=widgetCard.querySelector('.dash-values');
      if(values)values.open=true;
    }
    const listState=()=>({group:groupKey(g),series:groupKey(series),search:search.value,page:pager.page,pageSize:pager.pageSize,
      expanded:!!widgetCard?.querySelector('.dash-values')?.open || widgetCard?.dataset.expandValues==='true'});
    const signature=listSignature(w,effectiveConfig(w));
    const rememberList=()=>rememberLocation({widgetId:w.id,signature,list:listState()});
    listTools.addSaveAction({dialog,head,suggestTitle:()=>[heading.textContent,search.value.trim()].filter(Boolean).join(' · '),
      getTarget:()=>({dashboardId:saved.id,tabId,version:saved.version,target:{widgetId:w.id,signature:listSignature(w),list:listState()}})});
    dialog.addEventListener('close',()=>{
      clearTimeout(timer);pending?.abort();dialog.remove();
      if(dialog===detailsDialog){detailsDialog=null;rememberLocation();}
    },{once:true});
    dialog.addEventListener('cancel',()=>rememberLocation());
    search.addEventListener('input',()=>{
      clearTimeout(timer);pending?.abort();pager.reset();rememberList();
      status.textContent='';content.replaceChildren(label('p','helper','Loading…'));
      timer=setTimeout(loadPage,180);
    });
    dialog.showModal();
    const initialFocus=document.activeElement;
    async function loadPage(retry=false) {
      if(!dialog.open)return;
      if(!retry)rememberList();
      clearTimeout(timer);pending?.abort();
      const controller=new AbortController();pending=controller;
      const columns=w.type==='table'?w.config.columns:defaultColumns(source);
      const config={source:source.id,columns,filters,filter_mode:w.config.filter_mode||'and',measure:w.config.measure||'count',
        limit:pager.pageSize,sort:w.config.sort||'position'};
      if(period)config.date_period=period;
      if(!retry)content.replaceChildren(label('p','helper','Loading…'));
      try {
        const widget={id:'drill',type:'table',config,drill:drillFilters,page:pager.page,search:search.value.trim()};
        const response=await api('/query',{timezone:zone(),widgets:[widget]},controller.signal);
        if(controller.signal.aborted||!dialog.open)return;
        const r=response.results.drill;
        if(periodChip){
          displayedPeriod=r.date_period;
          periodChip.textContent=periodCaption(source,period,displayedPeriod);
        }
        content.replaceChildren();
        if(r.state!=='ready')content.append(el('p','dash-state',tr(r.message||summaryResult(r)||'Source unavailable.')));
        status.textContent='';
        if(r.state==='updating')timer=setTimeout(()=>loadPage(true),1800);
        if(['ready','partial'].includes(r.state)){
          if(widget.search&&r.count!=null){
            if(!r.count)status.textContent=tr('No matching records.');
            else status.textContent=r.count===1?tr('1 matching record'):tr('{0} matching records',[format(r.count,'count')]);
          }
          if(r.rows?.length)content.append(rowsTable(w,r,config,listState));
          else if(r.count===0&&!widget.search)content.append(label('p','helper','No matching records.'));
          if(r.count>0)content.append(pager.render(r.count,loadPage));
          else if(r.count===0)pager.reset();
          rememberList();
          if(restored){
            if(document.activeElement===initialFocus)focusRecord(content,restored.rowKey);
            restored=null;
          }
        }
      }catch(error){
        if(!controller.signal.aborted){status.textContent='';content.replaceChildren(el('p','dash-state',error.message));}
      }
    }
    await loadPage();
  }
  window.addEventListener('classifire:currency-changed', () => {
    if(!active)return;
    lastRead='';detailsDialog?.close();scheduleQuery();
  });
  function scheduleQuery(delay=0,manual=false) {
    stopQueries();
    if(!active||mode!=='dashboard'||!currentTab()||document.hidden)return;
    if(accessContext!==accessKey()){void open();return;}
    const version=queryRevision,tab=currentTab();
    if(!tab.widgets.length){results={};lastRead='';return;}
    // A filter input can change without rebuilding the editor. Hide the old
    // figures immediately, including during the debounce before the new query.
    updateCards();
    if(manual)stageNotice(tr('Refreshing…'));
    queryTimer=setTimeout(async()=>{
      const controller=new AbortController();pendingQuery=controller;
      const widgets=tab.widgets.map(w=>({id:w.id,type:w.type,config:effectiveConfig(w)}));
      const keys=Object.fromEntries(tab.widgets.map(w=>[w.id,queryKey(w)]));
      let retry=60000;
      function accept(values,observedAt,transportFailure=false) {
        const next={};
        for(const w of widgets){
          const value=values[w.id]||{state:'unavailable'};
          const previous=results[w.id];
          const canRetain=previous?.key===keys[w.id]&&['ready','partial'].includes(previous.value.state);
          if(canRetain&&(value.state==='updating'||transportFailure)){
            next[w.id]={...previous,notice:transportFailure?'Refresh failed · Showing data from {0}':'Updating · Showing data from {0}'};
          }else{
            next[w.id]={key:keys[w.id],value,observedAt};
          }
          if(!transportFailure&&['unavailable','restricted','invalid'].includes(value.state)&&
              detailsDialog?.dataset.source===w.config.source)detailsDialog.close();
        }
        results=next;updateCards();
        if(detailsDialog?.open)detailsDialog.dispatchEvent(new Event('dashboard-period-check'));
      }
      try {
        const response=await api('/query',{timezone:zone(),widgets},controller.signal);
        if(version!==queryRevision||!active)return;
        lastRead=response.observed_at;accept(response.results,lastRead);
        if(Object.values(response.results).some(r=>r.state==='updating'))retry=1800;
        if(manual||refreshError&&message===refreshError)stageNotice();
        refreshError='';
      }catch(error){
        if(version!==queryRevision||controller.signal.aborted)return;
        // A register can explicitly become unavailable or restricted. Only a
        // transport/server outage can keep its last authorised observation.
        const transient=accessContext===accessKey()&&
          (error instanceof TypeError||error.status>=500||error.status===408||error.status===429);
        accept(Object.fromEntries(widgets.map(w=>[w.id,{state:'unavailable',message:error.message}])),null,transient);
        if(transient)retry=15000;
        refreshError=error.message;showError(error);
      }finally{
        if(version===queryRevision&&active){pendingQuery=null;tick=setTimeout(scheduleQuery,retry);}
      }
    },delay);
  }
  document.addEventListener('visibilitychange',()=>{
    if(!active)return;
    if(document.hidden)stopQueries();else scheduleQuery();
  });
  window.addEventListener('ceasefire:languagechange',()=>{if(active&&!detailsDialog)render();});
  document.addEventListener('keydown',event=>{
    if(!active||draft||mode!=='dashboard'||!manager||event.key.toLowerCase()!=='k'||!(event.ctrlKey||event.metaKey))return;
    if(event.target.closest?.('input,textarea,select,[contenteditable=true]'))return;
    const duplicate=root.querySelector('#dash-duplicate-dashboard');if(!duplicate)return;
    event.preventDefault();duplicate.focus();
  });
  window.ClassifireHomeDashboards={open,leave,deactivate,isDirty,hasReturn,isReturnRecord,clearReturn,shouldResume,
    flushResume:()=>window.ClassifireDashboardResume?.flush(),
    isBusy:()=>busy,revision:()=>draft?JSON.stringify(draft):''};
})();
