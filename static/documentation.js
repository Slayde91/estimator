(() => {
  "use strict";
  const $ = id => document.getElementById(id), copy = value => JSON.parse(JSON.stringify(value));
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const NUMBERED_REVISION_PDF = /^[A-Z]{1,12}-(?=[0-9]*[1-9])[0-9]{2,10}-[1-9][0-9]*(?: \([1-9][0-9]*\))?\.pdf$/;
  const PDF = "application/pdf", XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  // These exports remain available in their source workspaces and keep their
  // saved history, but do not have rows in the Documentation list.
  const omittedRows = new Set(['firestopping.current_item.pdf','library.technical.item.pdf','takeoff.pdf_tools.pdf',
    'statements.pdf',
    'takeoff.defect_reports.matrix.pdf','takeoff.service_plans.matrix.pdf',
    'firestopping.current_item.xlsx','library.technical.item.xlsx','pricing.library.xlsx',
    ...['steel_vermiculite','steel_intumescent','steel_board','ductwork'].map(id=>`calculator.${id}.template.xlsx`),
    ...['steel','duct','walls_floors','defect_reports','service_plans'].map(id=>`takeoff.${id}.register.xlsx`)]);
  const state = { epoch:0, scope:null, model:null, baseline:0, opening:null, catalog:null, catalogLoading:null,
    refreshRevision:0, action:null, uncertain:false, pending:new Map(), sources:new Map(), revisions:null };
  const revisionButtons = new Map();
  const expandedGroups = new Set();
  const captures = new WeakMap();
  function publicFilename(value) {
    if (!/ceasefire/i.test(value) || NUMBERED_REVISION_PDF.test(value)) return value;
    const dot=value.lastIndexOf('.'),stem=dot<0?value:value.slice(0,dot),suffix=dot<0?'':value.slice(dot);
    return (stem.replace(/ceasefire/ig,'').replace(/([ _-])[ _-]+/g,'$1').replace(/^[ ._-]+|[ ._-]+$/g,'')||'Download')+suffix;
  }
  const projectAvailable = () => Boolean(window.CeasefireProject?.hasCreatedProject?.());
  function requireProject() {
    if(!projectAvailable())throw new Error('Create or load a project before creating documents.');
  }
  function text(element, value, args = []) {
    if (window.CeasefireI18n) return window.CeasefireI18n.text(element,value,args);
    element.textContent=String(value).replace(/\{(\d+)\}/g,(match,index)=>args[index] ?? match); return element;
  }
  function node(tag, className, value, args) {
    const element=document.createElement(tag); if(className)element.className=className;
    if(value!==undefined)text(element,value,args); return element;
  }
  function status(value,error=false,args=[]) { const host=$("documentation-status"); if(!host)return;
    text(host,value,args);host.classList.toggle("error",error);window.CeasefireNotifications?.show(host); }
  async function request(path) {
    const response=await fetch(path), value=await response.json();
    if(!response.ok)throw new Error(value?.error||"Project documents could not be loaded.");return value;
  }
  function current(scope,epoch=state.epoch) {
    return epoch===state.epoch && state.scope?.workspace_id===scope.workspace_id && state.scope?.project_id===scope.project_id
      && window.CeasefireCertification?.sessionId?.()===scope.workspace_id;
  }
  function checkedScope(value) {
    if(!value||!UUID.test(value.workspace_id)||!UUID.test(value.project_id))throw new Error("The current project document workspace is invalid.");
    return {workspace_id:value.workspace_id,project_id:value.project_id};
  }
  function checkedModel(value,scope) {
    if(!value||value.workspace_id!==scope.workspace_id||value.project_id!==scope.project_id||!Number.isSafeInteger(value.workspace_revision)
      ||value.workspace_revision<0||!Array.isArray(value.items)||value.items.length>2000)throw new Error("The project document history does not match the current project.");
    const seen=new Set();
    for(const item of value.items) {
      if(!item||!UUID.test(item.id)||seen.has(item.id)||typeof item.kind!=="string"||item.kind.length>100||typeof item.label!=="string"
        ||item.label.length>200||typeof item.filename!=="string"||item.filename.length>255||!Number.isSafeInteger(item.revision)||item.revision<1
        ||![PDF,XLSX].includes(item.media_type)||item.url!==`/api/documentation/${item.id}?workspace=${scope.workspace_id}`)
        throw new Error("A project document revision has an invalid identity or link.");
      seen.add(item.id);
    }
    return copy(value);
  }
  async function catalog() {
    if(state.catalog)return state.catalog;
    if(!state.catalogLoading)state.catalogLoading=request('/api/documentation/catalog').then(value=>{
      if(!Array.isArray(value.documents)||value.documents.length>100)throw new Error("The document download list is invalid.");
      const seen=new Set();
      for(const row of value.documents) {
        if(!row||typeof row.id!=="string"||!row.id||seen.has(row.id)||!["pdf","xlsx"].includes(row.format)
          ||typeof row.label!=="string"||!["estimate","calculator","firestopping","pricing","certification","library","takeoff","commercial","statements","swms","passive_fire_register","calculator_inspections"].includes(row.adapter)
          ||!row.spec||typeof row.spec!=="object")throw new Error("The document download list is invalid.");
        seen.add(row.id);
      }
      state.catalog=copy(value.documents);return state.catalog;
    }).finally(()=>{state.catalogLoading=null;});
    return state.catalogLoading;
  }
  async function ensureWorkspace() {
    if(state.scope&&state.model&&current(state.scope))return state.scope;
    if(state.opening)return state.opening;
    const epoch=state.epoch;
    const task=(async()=>{
      const scope=checkedScope(await window.CeasefireCertification.projectWorkspace());
      if(epoch!==state.epoch)throw new Error("The project changed while loading its documents. Open Documents again.");
      const model=await readHistory(scope);
      if(epoch!==state.epoch||window.CeasefireCertification.sessionId()!==scope.workspace_id)
        throw new Error("The project changed while loading its documents. Open Documents again.");
      state.scope=scope;state.model=model;state.baseline=model.workspace_revision;return scope;
    })();
    state.opening=task;
    try{return await task;}finally{if(state.opening===task)state.opening=null;}
  }
  async function readHistory(scope) {
    return checkedModel(await request(`/api/documentation?workspace=${scope.workspace_id}`),scope);
  }
  async function refresh(scope=state.scope) {
    if(!scope||!current(scope))return;
    const epoch=state.epoch, revision=++state.refreshRevision;
    const model=await readHistory(scope);
    if(!current(scope,epoch)||revision!==state.refreshRevision)return;
    state.model=model;state.uncertain=false;render();window.CeasefireProject?.changed?.();
    return model;
  }
  function groupedRows(format,rows) {
    const schedules=[],inspections=[],registers=[],summaries=[],other=[];
    for(const row of rows) {
      if(['passive_fire_register','calculator_inspections'].includes(row.adapter)) {
        const group=row.spec.action==='register'?registers:inspections;
        group.push(row);
      }
      else if(row.id==='project.full_schedule.pdf'||/^firestopping\.schedule\.(pdf|xlsx)$/.test(row.id)||/^calculator\.[^.]+\.(schedule\.pdf|register\.xlsx)$/.test(row.id))schedules.push(row);
      else if(row.id==='project.full_product_summary.pdf'||/^calculator\.[^.]+\.product_summary\.pdf$/.test(row.id))summaries.push(row);
      else other.push(row);
    }
    const section=(label,items)=>items.length?[{groupHeading:label},...items]:[];
    if(format==='xlsx')return [...other,...section('Schedules',schedules),...section('Registers',registers)];
    return [...section('Schedules',schedules),...section('Inspections',inspections),...section('Registers',registers),
      ...section('Product summaries',summaries),...section('Other documents',other)];
  }
  function closeRevisions(restoreFocus=false) {
    const kind=state.revisions?.id;state.revisions=null;render();
    if(restoreFocus)revisionButtons.get(kind)?.focus();
  }
  function renderRevisions() {
    const pane=$("documentation-revisions-pane"),layout=$("documentation-layout"),list=$("documentation-revisions-list");
    if(!pane||!layout||!list)return;
    const selected=state.revisions;
    const visible=!!selected&&!!state.scope&&current(state.scope);
    pane.hidden=!visible;layout.classList.toggle('has-revisions',visible);
    text($("documentation-revisions-document"),visible?selected.label:"");
    if(!visible){list.replaceChildren();return;}
    const items=(state.model?.items||[]).filter(item=>item.kind===selected.id);
    renderRevisionList(list,items);
  }
  function renderRevisionList(list,items,emptyLabel="No revisions generated in this project.") {
    list.replaceChildren();
    if(!items.length){list.append(node('li','documentation-empty',emptyLabel));return;}
    for(const item of items) {
      const line=node('li','documentation-revision'),link=node('a','',"Revision {0}",[item.revision]);
      link.href=item.url;
      if(item.media_type===PDF){link.target='_blank';link.rel='noopener noreferrer';}
      else link.addEventListener('click',event=>{
        if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey)return;
        event.preventDefault();void openWorkbookRevision(item,link);
      });
      const filename=publicFilename(item.filename);
      link.title=filename;
      const name=node('small');
      if(item.media_type===XLSX) {
        const download=node('a');download.href=item.url;download.download=filename;download.textContent=filename;
        if(window.CeasefireI18n)window.CeasefireI18n.attr(download,'aria-label','Download {0}',[filename]);
        else download.setAttribute('aria-label','Download '+filename);
        name.append(download);
      } else name.textContent=filename;
      line.append(link,name);
      const date=new Date(item.created_at);
      if(!Number.isNaN(date.getTime())) {
        const time=node('time');time.dateTime=date.toISOString();
        time.textContent=window.ClassifireDates.dateTime(date,{seconds:false});line.append(time);
      }
      list.append(line);
    }
  }
  function render() {
    if(!state.catalog)return;
    revisionButtons.clear();
    const rows=[...state.catalog], known=new Set(rows.map(row=>row.id));
    for(const item of state.model?.items||[])if(!known.has(item.kind)) {
      known.add(item.kind);rows.push({id:item.kind,label:item.label,format:item.media_type===PDF?'pdf':'xlsx',historyOnly:true});
    }
    for(const format of ['pdf','xlsx']) {
      const host=$("documentation-"+format+"-rows");if(!host)continue;
      const documents=rows.filter(row=>row.format===format&&!omittedRows.has(row.id));
      let groupRows, groupExpanded;
      host.replaceChildren(...groupedRows(format,documents).map(row=>{
        if(row.groupHeading) {
          const tr=node('tr','documentation-group'),cell=node('th');cell.colSpan=5;
          const heading=node('h3','documentation-group-heading'), toggle=node('button','documentation-group-toggle',row.groupHeading);
          const members=groupRows=[];
          const groupKey=format+'.'+row.groupHeading;
          groupExpanded=expandedGroups.has(groupKey);
          toggle.type='button';toggle.setAttribute('aria-expanded',String(groupExpanded));
          toggle.addEventListener('click',()=>{
            const expanded=!expandedGroups.has(groupKey);
            if(expanded)expandedGroups.add(groupKey);else expandedGroups.delete(groupKey);
            members.forEach(member=>{member.hidden=!expanded;});
            toggle.setAttribute('aria-expanded',String(expanded));
          });
          heading.append(toggle);cell.append(heading);tr.append(cell);return tr;
        }
        const tr=node('tr'), name=node('td','documentation-name',row.label), action=node('td','documentation-action'), history=node('td'), controls=node('div','documentation-download');
        if(groupRows){groupRows.push(tr);tr.hidden=!groupExpanded;}
        tr.dataset.documentKind=row.id;
        const breakdown=row.id==='estimate.summary.pdf', newDocument=row.adapter==='commercial';
        const variant = format === 'pdf' ? 'primary' : 'excel-button';
        const button = node('button', `button ${variant} ${newDocument ? 'documentation-new-button' : 'icon-only documentation-download-button'}`);
        button.type = 'button';
        button.dataset.documentKind = row.id;
        if(newDocument) {
          const plus=node('span','button-symbol add-symbol');plus.textContent='+';plus.setAttribute('aria-hidden','true');
          button.append(plus,node('span','','New'));
        } else {
          const icon = node('span', 'download-format-icon');
          icon.setAttribute('aria-hidden', 'true');
          const arrow = node('span', 'download-arrow'), extension = node('span', 'download-format');
          arrow.textContent = '⇩';
          extension.textContent = format.toUpperCase();
          icon.append(arrow, extension);
          button.append(icon);
        }
        const actionLabel=newDocument ? 'New ' + row.label : 'Download {0}', actionArgs=newDocument ? [] : [row.historyOnly ? row.label : window.CeasefireI18n?.term?.(row.label) ?? row.label];
        for(const attribute of ['aria-label','title']){
          if(window.CeasefireI18n)window.CeasefireI18n.attr(button,attribute,actionLabel,actionArgs);
          else button.setAttribute(attribute,actionLabel.replace('{0}',row.label));
        }
        button.disabled=!!state.action||row.historyOnly;
        const access=window.ClassifireAccess;
        if((breakdown || newDocument) && access){button.disabled=true;void access.ready.then(()=>{if(button.isConnected)button.disabled=!!state.action||row.historyOnly||!access.can('edit');});}
        button.addEventListener('click',()=>run(row,button));controls.append(button);
        if(row.adapter==='firestopping'&&row.spec.scope==='current_item') {
          const select=node('select');
          if(window.CeasefireI18n)window.CeasefireI18n.attr(select,'aria-label',"Document source");
          else select.setAttribute('aria-label',"Document source");
          for(const [value,label] of [['current','Current item'],['library','Firestopping Library item']]) {
            const option=node('option','',label);option.value=value;select.append(option);
          }
          select.value=state.sources.get(row.id)||'current';select.addEventListener('change',()=>state.sources.set(row.id,select.value));controls.append(select);
        }
        action.append(controls);
        if(row.historyOnly)action.append(node('p','helper',"This download is not available in this edition."));
        const items=(state.model?.items||[]).filter(item=>item.kind===row.id);
        const view=node('button','button secondary documentation-view-revisions','View Revisions ({0})',[items.length]);
        if(items.length){
          const highlightCount=()=>{
            const label=view.textContent, suffix=label.match(/[(（]\d+[)）]$/);
            if(!suffix)return;
            const count=node('span','documentation-revision-count');
            count.textContent=suffix[0];
            view.replaceChildren(label.slice(0,suffix.index),count);
          };
          if(window.CeasefireI18n?.decorateText)window.CeasefireI18n.decorateText(view,highlightCount);
          else highlightCount();
        }
        view.type='button';view.dataset.revisionsKind=row.id;view.setAttribute('aria-controls','documentation-revisions-pane');
        view.setAttribute('aria-expanded',String(state.revisions?.id===row.id));
        if(window.CeasefireI18n && !row.historyOnly)window.CeasefireI18n.attr(view,'title',row.label);
        else view.title=row.label;
        const scope=state.scope,epoch=state.epoch;
        view.addEventListener('click',()=>{
          if(!scope||!current(scope,epoch))return;
          state.revisions={id:row.id,label:row.label};render();$("documentation-revisions-heading")?.focus();
        });
        revisionButtons.set(row.id,view);history.append(view);
        tr.append(name,history,action);if(format==='pdf')window.CeasefireCoverSheets?.attach(tr,row.id);
        else {const spacer=node('td');spacer.colSpan=2;spacer.setAttribute('aria-hidden','true');tr.append(spacer);}
        return tr;
      }));
    }
    renderRevisions();
  }
  async function run(row,button) {
    try{requireProject();}catch(error){status(error.message,true);return;}
    if(state.action||hasPendingOperation())return;
    const scope=await ensureWorkspace(),epoch=state.epoch;
    if(state.action||state.pending.size||!current(scope,epoch))return;
    state.action=row.id;button.setAttribute('aria-busy','true');status("Preparing document…");
    try {
      const spec=copy(row.spec);let result;
      if(row.adapter==='calculator')result=await window.CeasefireCalculators.documentationExport(spec,button);
      else if(row.adapter==='firestopping')result=spec.scope==='current_item'&&state.sources.get(row.id)==='library'
        ?await window.CeasefireLibraryEditor.documentationExport({format:spec.format},button)
        :await window.CeasefirePenetrations.documentationExport(spec,button);
      else if(row.adapter==='takeoff')result=await window.CeasefireTakeoffs.documentationExport(spec,button);
      else if(row.adapter==='library')result=await window.CeasefireLibraries.documentationExport(spec,button);
      else result=await window.CeasefireDocumentationApp.run(row.adapter,spec,button);
      if(!current(scope,epoch))return;
      await refresh(scope);
      if(result?.selectionRequired)status("Complete the document options in the selected workspace, then generate the file.");
      else if(result?.saved) {
        window.CeasefireNotifications?.rememberDownload(result);
        status("{0}",false,[result.filename]);
      }
      else status("");
    } catch(error) {if(current(scope,epoch))status(error.message,true);}
    finally {if(epoch===state.epoch){state.action=null;button.removeAttribute('aria-busy');render();}}
  }
  async function openWorkbookRevision(item,link) {
    try{requireProject();}catch(error){status(error.message,true);return;}
    if(state.action||hasPendingOperation()||item.media_type===PDF)return;
    const scope=state.scope,epoch=state.epoch;
    if(!scope||!current(scope,epoch))return;
    state.action=item.id;link.setAttribute('aria-busy','true');status('Preparing document…');
    try {
      const saved=await window.CeasefireDownloads.save(item.url,{}, {button:link});
      if(current(scope,epoch)) {
        await window.CeasefireNotifications.openWorkbook(saved);
        if(current(scope,epoch))status('');
      }
    } catch(error) {if(current(scope,epoch))status(error.message,true);}
    finally {if(epoch===state.epoch){state.action=null;link.removeAttribute('aria-busy');render();}}
  }
  async function revisionsFor(kind,logicalKey) {
    const scope=await ensureWorkspace(), epoch=state.epoch;
    const model=await readHistory(scope);
    if(!current(scope,epoch))return [];
    return copy(model.items.filter(item=>item.kind===kind && item.logical_key===logicalKey));
  }
  async function open() {requireProject();await catalog();await ensureWorkspace();await refresh();requireProject();render();}
  async function prepareProject(manifest,workspaceId) {
    if(!workspaceId) return null;
    if(!UUID.test(workspaceId))throw new Error("The current project document workspace is invalid.");
    const value=await request(`/api/documentation?workspace=${workspaceId}`),scope=checkedScope(value),model=checkedModel(value,scope);
    if(manifest&&(manifest.project_id!==scope.project_id||manifest.revision_count!==model.workspace_revision))
      throw new Error("The saved document history does not match this project.");
    return {scope,model};
  }
  function applyProject(prepared) {
    window.ClassifireStatements?.close();
    expandedGroups.clear();
    state.epoch++;state.scope=prepared?checkedScope(prepared.scope):null;
    state.model=prepared?checkedModel(prepared.model,state.scope):null;
    state.baseline=state.model?.workspace_revision||0;state.opening=null;state.refreshRevision++;
    state.action=null;state.uncertain=false;state.sources.clear();state.revisions=null;status("");render();
  }
  function projectFingerprint() {return JSON.stringify({project_id:state.scope?.project_id||null,revision:state.model?.workspace_revision||0,uncertain:state.uncertain});}
  async function completeProjectSnapshot() {
    if(hasPendingOperation())throw new Error("Finish the current document download before saving the project.");
    const scope=await ensureWorkspace();await refresh(scope);
    const snapshot={workspace_id:scope.workspace_id,expected_revision:state.model.workspace_revision};
    captures.set(snapshot,projectFingerprint());return snapshot;
  }
  function markProjectSaved(manifest,captured) {
    if(!state.uncertain&&manifest?.project_id===state.scope?.project_id&&captures.get(captured)===projectFingerprint()
      &&manifest.revision_count===state.model?.workspace_revision)state.baseline=state.model.workspace_revision;
  }
  function hasPendingOperation() {return !!state.action||!!state.opening||state.pending.size>0;}
  function supported(path) {
    return path === '/api/swms/issue' || path === '/api/commercial/issue' || path === '/api/project/passive-fire-register.pdf'
      || path === '/api/project/duct-inspections.pdf' || path === '/api/project/structural-steel-inspections.pdf'
      || /^\/api\/project\/(?:passive-fire-registers|duct-register|structural-steel-register)\.(?:pdf|xlsx)$/.test(path)
      || /^\/api\/(?:quote-report|quotes\/[^/]+\/report\.pdf|pricing\/export|project\/(?:full-schedule|full-product-summary)\.pdf)$/.test(path)
      ||/^\/api\/calculators\/(?:steel_vermiculite|steel_intumescent|steel_board|ductwork)\/(?:report\.pdf|summary\.pdf|register\.xlsx|template)$/.test(path)
      ||/^\/api\/(?:technical\/item\.(?:pdf|xlsx)|penetration\/(?:item\.(?:pdf|xlsx)|report\.pdf|register\.xlsx))$/.test(path)
      ||/^\/api\/takeoffs\/sessions\/[a-z0-9-]+\/(?:physical\/export\/(?:pdf|xlsx|register-xlsx)|export\/(?:xlsx|register-xlsx|schedule-xlsx|markup-pdf|marked-pdf)|pdf-tools)$/.test(path);
  }
  async function downloadHeaders(path, payload) {
    // Standalone tools can export without adding a revision to an unsaved
    // project. Documentation and its history require an actual saved owner.
    if(!supported(path))return {};
    const spreadsheet = /(?:xlsx|\/template|\/pricing\/export)$/.test(path);
    const theme = window.CeasefireTheme?.downloadHeaders(spreadsheet ? 'xlsx' : 'pdf') || {};
    if(!projectAvailable())return theme;
    const epoch=state.epoch,scope=await ensureWorkspace();
    if(!current(scope,epoch))throw new Error("The project changed while preparing the document.");
    const id=(path==='/api/commercial/issue' && payload?.request_id) || crypto.randomUUID();
    state.pending.set(id,{scope,epoch});
    return {...theme,'X-Estimator-Documentation-Workspace':scope.workspace_id,'X-Estimator-Documentation-Request':id};
  }
  async function downloadCompleted(headers,result) {
    const id=headers?.['X-Estimator-Documentation-Request'],pending=state.pending.get(id);
    if(!pending)return;
    try {
      if(current(pending.scope,pending.epoch))await refresh(pending.scope);
    } catch(error) {
      if(current(pending.scope,pending.epoch)){state.uncertain=true;status(error.message,true);window.CeasefireProject?.changed?.();}
    } finally {state.pending.delete(id);}
  }
  window.addEventListener('ceasefire:certification-revision-saved',event=>{
    if(state.scope&&event.detail?.workspace_id===state.scope.workspace_id&&event.detail?.project_id===state.scope.project_id)
      void refresh(state.scope).catch(error=>status(error.message,true));
  });
  $("documentation-revisions-close")?.addEventListener('click',()=>closeRevisions(true));
  $("documentation-revisions-pane")?.addEventListener('keydown',event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeRevisions(true);}
  });
  window.CeasefireDocumentation={open,revisionsFor,renderRevisionList,prepareProject,applyProject,completeProjectSnapshot,markProjectSaved,projectFingerprint,
    hasProjectChanges:()=>state.uncertain||!!state.model&&state.model.workspace_revision!==state.baseline,hasPendingOperation,downloadHeaders,downloadCompleted};
})();
