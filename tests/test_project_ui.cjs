// Run both production browser modules together. The DOM is minimal; project
// capture, confirmation, loading, request guards and downloads are unmodified.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const copy = value => JSON.parse(JSON.stringify(value));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const ids = ['steel_vermiculite', 'steel_board', 'ductwork'];
const titles = ['Steel (spray)', 'Steel (board)', 'Ductwork (spray/wrap)'];
const listing = ids.map((id, index) => ({ id, title: titles[index] }));
const projectFilename = 'CEASEFIRE-Project.cf.json';
const penetrationHelper = require('./helpers/penetration_ui.cjs');
const fileResponse = type => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({saved:true,path:`C:/Projects/report.${type.includes('spreadsheet')?'xlsx':'pdf'}`,filename:`report.${type.includes('spreadsheet')?'xlsx':'pdf'}`,destination:'project'}) });
function definition(id) {
  const pages = id === 'steel_vermiculite' ? ['CALCULATOR', 'SCHEDULE'] : ['CALCULATOR'];
  return { id, title: titles[ids.indexOf(id)], pages, inputs: { CALCULATOR: { A9: 'Local saved value' } },
    sheets: pages.map(name => ({ name, header_rows: [], hidden_columns: [], merges: [] })), documents: [] };
}
function project() {
  return { estimate: { id: null, title: 'Imported project', project_no: 'CF-2000', client: 'Imported client', site_address: '20 Imported Road',
    workflow: 'Imported workflow', measurements: 'Imported notes', inputs: { D15: 'Imported product', B15: 234 },
    configuration: { inventory: {}, rates: { imported: { price: 98.76543 } }, catalog: { name: 'Frozen imported pricing' } }, pricing_selection:{source:'project'}, result: { summary: { total: 456 } } },
    fields: [{ cell: 'D15', label: 'Product', type: 'select', options: ['Imported product'], default: 'Imported product' }],
    project_details: { project_no: 'CF-2000', client: 'Imported client', site_address: '20 Imported Road', contact_name:'', contact_phone:'', contact_email:'', account_id:'', contact_id:'', billing_address:'', abn_acn:'' },
    calculators: Object.fromEntries(ids.map(id => [id, { source_sha256: 'matching-source', inputs: { CALCULATOR: { A9: `Imported ${id}` } } }])) };
}

function projectCards(h) {
  return h.byId('project-list').children.flatMap(board =>
    board.children.flatMap(column => column.children.filter(child => child.className?.split(' ').includes('project-kanban-card'))));
}
function projectPart(card, name) {
  if(card.className?.split(' ').includes(name))return card;
  for(const child of card.children || []){const match=projectPart(child,name);if(match)return match;}
}
function projectActions(card) { return projectPart(card,'project-menu-options').children; }
function projectPageControl(h, label) {
  function find(node) {
    if (node.tagName === 'label' && node.children[0]?.textContent === label) return node.children[1];
    for (const child of node.children || []) {
      const match = find(child);
      if (match) return match;
    }
  }
  return find(h.byId('project-list-pagination'));
}

function harness({ penetration = false } = {}) {
  const elements = new Map();
  function element(tagName = 'div') {
    const attrs = new Map(), classes = new Set();
    return { tagName, value: '', textContent: '', children: [], options: [], dataset: {}, style: {}, listeners: {}, parts: new Map(), files: [], validity: { badInput: false },
      classList: { add(...names) { names.forEach(name => classes.add(name)); }, remove(...names) { names.forEach(name => classes.delete(name)); }, contains(name) { return classes.has(name); }, toggle(name, force) { if (force ?? !classes.has(name)) classes.add(name); else classes.delete(name); } },
      setAttribute(name, value) { attrs.set(name, value); }, getAttribute(name) { return attrs.get(name); },
      removeAttribute(name) { attrs.delete(name); if (name === 'id') this.id = ''; },
      append(...nodes) { this.children.push(...nodes); this.options = this.children; }, replaceChildren(...nodes) { this.children = []; this.append(...nodes); },
      createTHead() { return this.appendTestElement('thead'); }, createTBody() { return this.appendTestElement('tbody'); },
      insertRow() { return this.appendTestElement('tr'); }, insertCell() { return this.appendTestElement('td'); },
      appendTestElement(tag) { const child = element(tag); this.append(child); return child; },
      after(node) {
        const siblings = this.parentNode.children;
        siblings.splice(siblings.indexOf(this) + 1, 0, node);
        node.parentNode = this.parentNode;
      },
      cloneNode(deep = false) {
        const cloned = element(this.tagName);
        cloned.id = this.id;
        cloned.textContent = this.textContent;
        if (deep) cloned.append(...this.children.map(child => child.cloneNode?.(true) ?? child));
        return cloned;
      },
      querySelector(selector) { if (!this.parts.has(selector)) this.parts.set(selector, element()); return this.parts.get(selector); },
      querySelectorAll(selector) {
        if (selector === 'button' || selector === 'button[id]') {
          return this.children.filter(child => child.tagName === 'button' && (selector === 'button' || child.id));
        }
        return [];
      },
      closest() { return null; },
      addEventListener(name, fn, options = {}) { (this.listeners[name] ||= []).push({ fn, once: options.once }); },
      async emit(name, event) { const callbacks = [...this.listeners[name] || []]; this.listeners[name] = callbacks.filter(item => !item.once); for (const item of callbacks) await item.fn(event); },
      showModal() { assert.ok(!this.open); this.open = true; }, async close(value) { this.returnValue = value; this.open = false; await this.emit('close'); },
      click() { this.clicked = true; }, remove() {}, focus() { context.document.activeElement = this; }, blur() { this.blurred = true; }, setCustomValidity() {},
      checkValidity() { return !this.validity.badInput; }, reportValidity() { return this.checkValidity(); },
    };
  }
  const byId = id => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };
  const windowListeners = {};
  const context = { document: { documentElement: element(), getElementById: id => id === 'currency-form' ? null : byId(id),
    querySelector: selector => selector.startsWith('dialog[open]') ? [...elements.values()].find(item => item.open || item.getAttribute('aria-busy') === 'true') || null : byId(selector), querySelectorAll: () => [], createElement: element, createTextNode: text => text, body: element(), activeElement: null, addEventListener() {} },
    window: { addEventListener(name, fn) { (windowListeners[name] ||= []).push(fn); }, scrollTo() {}, location: { origin: 'http://127.0.0.1:8765' } },
    Intl, Number, String, JSON, Object, Set, Map, WeakMap, Array, Promise, Error, AbortController, console, queueMicrotask,
    URL: { createObjectURL: () => 'blob:project-audit', revokeObjectURL() {} }, setTimeout: () => 1, clearTimeout() {},
    FileReader: class { readAsDataURL() { this.result = 'data:application/octet-stream;base64,QUFBQQ=='; queueMicrotask(() => this.onload()); } },
  };
  require('./helpers/download_progress_vm.cjs').installProgressReceipts(context);
  context.window.CeasefireI18n = require('./english_i18n_fixture.cjs')();
  context.window.CeasefireProjectDetails = {prepareSave: async () => '10000000-0000-0000-0000-000000000001', saved() {}};
  context.window.ClassifireHomeDashboards = {open() {}, leave: async () => true, hasReturn: () => false,
    isReturnRecord: () => false, isBusy: () => false, isDirty: () => false};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync('static/currency.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/dates.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/calculation-queue.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/downloads.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/document-workflow-board.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/list-pagination.js','utf8'),context);
  context.crypto = require('node:crypto').webcrypto;
  vm.runInContext(fs.readFileSync('static/form-controls.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/follow-up-actions.js','utf8'),context);
  vm.runInContext(fs.readFileSync('static/pricing-groups.js','utf8'),context);
  let calculatorSource = fs.readFileSync('static/calculators.js', 'utf8');
  const bridge = '  window.CeasefireCalculators = { open, projectSnapshot, projectFingerprint, prepareProject, applyProject };';
  assert.ok(calculatorSource.includes(bridge), 'Calculator test hook must match the actual project bridge');
  calculatorSource = calculatorSource.replace(bridge, `${bridge}
    globalThis.calcAudit = {state, current, dirty, setInput, calculate, save, selectCalculator,
      downloadSchedulePdf, downloadExcelRegister, downloadMaterialsSummaryPdf,
      setRequest(fn) { request = fn; }};
    renderGrid = () => {};
  `);
  vm.runInContext(calculatorSource, context);
  const pen = penetration ? penetrationHelper.install(context) : null;
  vm.runInContext(fs.readFileSync('static/dashboard-record-navigation.js','utf8'),context);
  let appSource = fs.readFileSync('static/app.js', 'utf8');
  const appEnd = /  bootstrap\(\);\s*\}\)\(\);\s*$/;
  assert.ok(appEnd.test(appSource), 'Estimator test hook must replace bootstrap only');
  appSource = appSource.replace(appEnd, `
    globalThis.appAudit = {state, openHeaderProjectDetails, saveProject, loadProject, openNativeProject, newQuote, projectStamp, saveQuote, openQuote, calculate, reportPayload, projectEstimate, downloadFullReport,
      applyProjectPricing,savePricing,switchPricingScope,useCurrentPricing,loadProjects,linkProjectFolder,openProjectFile,openProjectBrowser,loadProjectFiles,openProjectFolderFile,closeProjectBrowser,projectPricingChanged,resetProjectPricing,pricingInputProblem,updateProjectStatus,showView,requestViewNavigation,requestDocumentsNavigation,requestCalculatorNavigation,uploadProjectFiles,reviewDesktopClose,
      renderInputs, selectMainSection, changeProjectStage, changeCurrentProjectStage, renderProjectList, addProjectEstimate, selectEstimate, setRequest(fn) { request = fn; }};
  })();`);
  vm.runInContext(appSource, context);
  const app = context.appAudit, calc = context.calcAudit, bridgeApi = context.window.CeasefireCalculators;
  Object.assign(app.state, { configuration: { inventory: {}, rates: { local: { price: 12 } } }, draft: { inventory: {}, rates: { local: { price: 12 } } },
    quote: { id: 'existing-quote' }, quoteConfiguration: { inventory: {}, rates: { frozen: { price: 17.12345 } } },
    inputs: { D15: 'Local product', B15: 123 }, fields: [{ cell: 'D15', label: 'Product', type: 'select', options: ['Local product'] }],
    currentFields: [{ cell: 'D15', options: ['Current library product'] }], workflow: 'Local workflow', dirty: true, pricingDirty: true });
  byId('project-no').value = ' CF-1000 '; byId('client').value = 'Local client'; byId('site-address').value = '10 Local Road'; byId('measurements').value = 'Local notes';
  Object.assign(calc.state, { list: copy(listing), current: 'steel_board' });
  function addEntry(id, inputs = { CALCULATOR: { A9: `Unsaved ${id}` } }) {
    const entry = { definition: definition(id), inputs: copy(inputs), saved: JSON.stringify({ CALCULATOR: { A9: `Saved ${id}` } }),
      revision: 2, page: 'CALCULATOR', sheet: 'CALCULATOR', needsRender: true, invalid: new Map(), result: null, pendingResult: null, labels: {} };
    calc.state.entries.set(id, entry); return entry;
  }
  addEntry('steel_vermiculite'); addEntry('steel_board');
  const calls = [];
  calc.setRequest(async (path, options) => { calls.push({ path, options }); if (path === '/api/calculators') return { calculators: copy(listing) }; return definition(path.split('/').at(-1)); });
  app.setRequest(async (path, options) => { calls.push({ path, options }); assert.equal(path, '/api/project/import'); return project(); });
  function chooseFile() { byId('project-import-file').files = [{ name: projectFilename, size: 600 }]; }
  function snapshot() { return copy({ estimate: { inputs: app.state.inputs, configuration: app.state.quoteConfiguration, quote: app.state.quote },
    pricing: app.state.configuration, pricingDraft: app.state.draft, calculators: bridgeApi.projectSnapshot(), details: context.window.CeasefireProject.details(), ...(pen ? {penetration:pen.api.projectSnapshot()} : {}) }); }
  async function loadAccepted() { chooseFile(); const pending = app.loadProject(); await flush(); assert.equal(byId('discard-dialog').open, true); await byId('discard-dialog').close('confirm'); await pending; }
  return { context, app, calc, bridgeApi, byId, element, addEntry, calls, chooseFile, snapshot, loadAccepted, pen, windowListeners };
}

function loadProjectPane(h) {
  const toolbar = h.byId('project-details-actions'), pane = h.byId('project-details-pane');
  const home = h.element();
  home.append(toolbar, pane);
  pane.parentNode = home;
  for (const id of ['project-details-close', 'project-details-toolbar-save', 'project-details-load', 'project-details-create-quote', 'project-refresh-records']) {
    const control = h.byId(id);
    control.tagName = 'button';
    control.id = id;
    toolbar.append(control);
  }
  vm.runInContext(fs.readFileSync('static/project-pane.js','utf8'),h.context);
}

let passed = 0;
function projectCertificates(h) {
  const state={workspace:'project-A',fields:{client:'Certificate A'},revision:1,pending:false,applied:[],discarded:[],saved:[],next:0};
  const captures=new WeakMap(),fingerprint=()=>JSON.stringify({workspace:state.workspace,fields:state.fields,revision:state.revision});
  state.baseline=fingerprint();
  const api={projectFingerprint:fingerprint,hasProjectChanges:()=>state.baseline!==fingerprint(),hasPendingOperation:()=>state.pending,
    fingerprint,hasUnsavedChanges:()=>state.baseline!==fingerprint(),
    async completeProjectSnapshot(){const captured={workspace_id:state.workspace,draft:{id:null,version:null,fields:copy(state.fields),options:{scopes:[]}}};captures.set(captured,fingerprint());state.capture=captured;return captured;},
    async prepareProject(manifest,workspace){return {workspace_id:workspace||`fresh-${++state.next}`,draft:manifest?.draft||null};},
    applyProject(prepared){state.workspace=prepared.workspace_id;state.fields=copy(prepared.draft?.fields||{});state.revision=0;state.applied.push({workspace:state.workspace,details:copy(h.context.window.CeasefireProject.details())});state.baseline=fingerprint();},
    async discardPreparedSession(workspace){if(workspace&&workspace!==state.workspace)state.discarded.push(workspace);},
    markProjectSaved(manifest,captured){assert.equal(captured,state.capture,'Pass the original capture object so its complete fingerprint remains bound');state.saved.push(manifest);if(captures.get(captured)===fingerprint())state.baseline=fingerprint();},
  };
  h.context.window.CeasefireCertification=api;return {state,api};
}
async function deadline(name, run) { let timer; try { await Promise.race([run(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(`Timed out: ${name}`)),5000);})]); } finally { clearTimeout(timer); } }
async function check(name, fn) { await deadline(name,()=>fn(harness())); passed++; console.log(`ok - ${name}`); }
async function penetrationCheck(name, fn) {
  const h=harness({penetration:true});h.pen.api.applyProject(await h.pen.api.prepareDefaults());
  h.pen.control=column=>h.pen.audit.makeControl(h.pen.audit.state.definition.row_fields.find(field=>field.column===column),'line-1').children[1];
  await deadline(name,()=>fn(h));passed++;console.log(`ok - ${name}`);
}
(async () => {
  await check('Unsaved project identity remains readable for schedule rendering and deletion guards',async h=>{
    h.app.state.projectFile=null;
    const target=h.context.window.CeasefireProject.downloadTarget();
    assert.equal(target.project_token,null);assert.equal(target.project_path,null);
    assert.equal(target.project_context,h.app.state.quoteContext);
    h.app.state.projectBusy=true;
    assert.deepEqual(h.context.window.CeasefireProject.downloadTarget(),target);
  });
  await check('Document creation requires a native saved project and assigned number, not typed identity',async h=>{
    const api=h.context.window.CeasefireProject,before=h.snapshot();let writes=0;
    h.app.setRequest(async()=>{writes++;throw Error('Guard must not save automatically');});
    assert.equal(api.hasCreatedProject(),false);assert.equal(api.requireCreatedProject(),false);
    assert.match(h.byId('app-message').textContent,/Create or load a project/);
    assert.equal(writes,0);assert.deepEqual(h.snapshot(),before);
    h.app.state.projectFile={name:'Browser imported.cf.json'};assert.equal(api.hasCreatedProject(),false);
    h.app.state.projectFile={save_token:'native-receipt',path:'C:/Project.cf.json'};assert.equal(api.hasCreatedProject(),false);
    h.app.state.projectFile.project_no='PN-01';assert.equal(api.hasCreatedProject(),true);
    h.byId('project-no').value='';assert.equal(api.hasCreatedProject(),true,'A new estimate does not erase its saved Project identity');
    h.app.state.projectFile.project_no='';assert.equal(api.hasCreatedProject(),false);
  });
  await check('Commercial linking skips duplicate preparation while full capture keeps canonical preparation',async h=>{
    h.addEntry('ductwork');const sent=[];
    h.app.setRequest(async(path,options)=>{sent.push(path);assert.equal(path,'/api/project/estimate/prepare');return JSON.parse(options.body);});
    const fast=await h.context.window.CeasefireEstimates.capture({readOnly:true,commercial:true});
    assert.equal(sent.length,0);assert.equal(fast.estimates[0].workspace.estimate.client,'Local client');
    const complete=await h.context.window.CeasefireEstimates.capture({readOnly:true});
    assert.deepEqual(sent,['/api/project/estimate/prepare']);assert.deepEqual(copy(fast),copy(complete));
  });
  await check('Commercial capture retains project-context guards while awaiting its snapshots',async h=>{
    h.addEntry('ductwork');const pending=deferred();let writes=0;
    h.context.window.CeasefireTakeoffs={completeProjectSnapshot:()=>pending.promise,projectSnapshot:()=>undefined};
    h.app.setRequest(async()=>{writes++;throw Error('No duplicate preparation expected');});
    const captured=h.context.window.CeasefireEstimates.capture({readOnly:true,commercial:true});await flush();
    h.app.state.quoteContext++;pending.resolve(undefined);
    await assert.rejects(captured,/estimate changed while preparing/);assert.equal(writes,0);
  });
  await check('Changes during client-history preparation stop a stale first save before its file chooser', async h => {
    const pending = deferred();let writes = 0;
    h.context.window.CeasefireProjectDetails.prepareSave = () => pending.promise;
    h.app.setRequest(async () => { writes++; });
    const saving = h.app.saveProject();await flush();
    h.byId('client').value = 'Later edit while checking history';
    pending.resolve('10000000-0000-0000-0000-000000000001');await saving;
    assert.equal(writes, 0);assert.equal(h.byId('client').value, 'Later edit while checking history');
    assert.match(h.byId('app-message').textContent, /changed while checking/);
  });
  await check('A successful first save applies the server number while retaining later nonidentity edits', async h => {
    const pending = deferred();let sent;const assigned = [];
    h.context.window.CeasefireCommercial = {projectNumberAssigned: value => assigned.push(copy(value))};
    h.app.setRequest((path, options) => { sent = JSON.parse(options.body);return pending.promise; });
    const saving = h.app.saveProject();await flush();
    h.byId('client').value = 'Later client';
    const saved = {...project(),estimate: {...sent.estimate,project_no:'PN-00001'},calculators:sent.calculators,
      estimates: sent.estimates.map(entry => ({...entry,workspace:{...entry.workspace,estimate:{...entry.workspace.estimate,project_no:'PN-00001'}}}))};
    pending.resolve({file:{path:'C:/saved/PN-00001.cf.json',save_token:'saved-number'},project:saved});await saving;
    assert.equal(h.byId('project-no').value, 'PN-00001');assert.equal(h.byId('client').value, 'Later client');
    assert.ok(h.app.state.projectEstimates.filter(entry => entry.workspace).every(entry => entry.workspace.estimate.project_no === 'PN-00001'));
    assert.equal(assigned[0].project_no, 'PN-00001');assert.match(h.byId('app-message').textContent, /Later edits are not included/);
  });
  await check('Project Save captures document history with the exact certificate workspace and acknowledges its original capture',async h=>{
    projectCertificates(h);const captured={workspace_id:'project-A',expected_revision:2},acknowledged=[];let sent;
    h.context.window.CeasefireDocumentation={hasPendingOperation:()=>false,projectFingerprint:()=> 'documents:2',
      completeProjectSnapshot:async()=>captured,markProjectSaved:(manifest,value)=>acknowledged.push({manifest,value})};
    h.app.setRequest(async(path,options)=>{sent=JSON.parse(options.body);return {file:{path:'C:/saved/A.cf.json',save_token:'saved-A'},
      project:{...project(),estimate:sent.estimate,calculators:sent.calculators,certifications:{archive_sha256:'certificate-A'},documentation:{project_id:'A',revision_count:2}}};});
    await h.app.saveProject();assert.deepEqual(sent.documentation,captured);assert.equal(sent.documentation.workspace_id,sent.certifications.workspace_id);
    assert.equal(acknowledged.length,1);assert.equal(acknowledged[0].value,captured);assert.equal(acknowledged[0].manifest.revision_count,2);
  });
  await check('Document completion pending blocks Save, New and desktop close without changing current drafts',async h=>{
    const before=h.snapshot();let writes=0;h.context.window.CeasefireDocumentation={hasPendingOperation:()=>true,projectFingerprint:()=> 'pending'};
    h.app.setRequest(async()=>{writes++;});await h.app.saveProject();assert.match(h.byId('app-message').textContent,/document download/);
    await h.app.newQuote();assert.equal(await h.app.reviewDesktopClose(),false);assert.equal(writes,0);assert.deepEqual(h.snapshot(),before);
  });
  await check('Document history changing during later project preparation stops a mixed Save',async h=>{
    let revision=2,writes=0;const pending=deferred();
    h.context.window.CeasefireDocumentation={hasPendingOperation:()=>false,projectFingerprint:()=>String(revision),completeProjectSnapshot:async()=>({workspace_id:'project-A',expected_revision:revision})};
    h.context.window.CeasefireTakeoffs={hasUnsavedChanges:()=>true,completeProjectSnapshot:()=>pending.promise,projectSnapshot:()=>undefined};
    h.app.setRequest(async()=>{writes++;});const saving=h.app.saveProject();await flush();revision++;pending.resolve(undefined);await saving;
    assert.equal(writes,0);assert.match(h.byId('app-message').textContent,/Project documents changed/);
  });
  await check('Project Save captures its scoped certificate draft and acknowledges the original capture only',async h=>{
    const cert=projectCertificates(h);let sent;
    h.app.setRequest(async(path,options)=>{sent=JSON.parse(options.body);assert.equal(sent.certifications.workspace_id,'project-A');return {file:{path:'C:/saved/A.cf.json',save_token:'saved-A'},project:{...project(),estimate:sent.estimate,calculators:sent.calculators,certifications:{archive_sha256:'frozen-A'}}};});
    await h.app.saveProject();assert.deepEqual(sent.certifications.draft.fields,{client:'Certificate A'});assert.deepEqual(cert.state.saved,[{archive_sha256:'frozen-A'}]);assert.equal(cert.api.hasProjectChanges(),false);
  });
  await check('Certificate edits during a pending project Save keep the later draft dirty',async h=>{
    const cert=projectCertificates(h),pending=deferred();let sent;
    h.app.setRequest((path,options)=>{sent=JSON.parse(options.body);return pending.promise;});const saving=h.app.saveProject();await flush();
    cert.state.fields.client='Later certificate edit';cert.state.revision++;
    pending.resolve({file:{path:'C:/saved/A.cf.json',save_token:'saved-A'},project:{...project(),estimate:sent.estimate,calculators:sent.calculators,certifications:{archive_sha256:'older-A'}}});await saving;
    assert.equal(sent.certifications.draft.fields.client,'Certificate A');assert.equal(cert.state.fields.client,'Later certificate edit');assert.equal(cert.api.hasProjectChanges(),true);assert.match(h.byId('app-message').textContent,/Later edits are not included/);
  });
  await check('New project adopts a fresh empty certificate workspace after estimate details reset',async h=>{
    const cert=projectCertificates(h);h.app.state.initialized=true;const signer={name:'Shared signer'},cover={name:'Shared cover'};
    h.context.window.CeasefireCoverSheets={hasPendingOperation:()=>false,fingerprint:()=>JSON.stringify(cover)};
    const creating=h.app.newQuote();await flush();await h.byId('discard-dialog').close('confirm');await creating;
    assert.equal(cert.state.workspace,'fresh-1');assert.deepEqual(cert.state.fields,{});assert.deepEqual(cert.state.applied[0].details,{project_no:'',client:'',site_address:'',contact_name:'',contact_phone:'',contact_email:'',account_id:'',contact_id:'',billing_address:'',abn_acn:''});assert.deepEqual(signer,{name:'Shared signer'});assert.deepEqual(cover,{name:'Shared cover'});assert.equal(h.app.state.projectFile,null);
  });
  await check('Failed New-project preparation discards its prepared certificate workspace and keeps current drafts',async h=>{
    const cert=projectCertificates(h);h.app.state.initialized=true;const before=h.snapshot();h.bridgeApi.prepareDefaults=async()=>{throw new Error('Calculator preparation failed');};
    const creating=h.app.newQuote();await flush();await h.byId('discard-dialog').close('confirm');await creating;
    assert.equal(cert.state.workspace,'project-A');assert.deepEqual(cert.state.discarded,['fresh-1']);assert.deepEqual(h.snapshot(),before);assert.match(h.byId('app-message').textContent,/Calculator preparation failed/);
  });
  await check('Project load cancellation discards only its prepared certificate workspace; acceptance adopts its membership',async h=>{
    const cert=projectCertificates(h),incoming={...project(),certifications:{draft:{fields:{client:'Certificate B'}}},certification_workspace_id:'project-B',file:{name:'B.cf.json',save_token:'B'}};
    h.app.setRequest(async()=>incoming);let loading=h.app.openNativeProject();await flush();await h.byId('discard-dialog').close('cancel');await loading;
    assert.equal(cert.state.workspace,'project-A');assert.deepEqual(cert.state.discarded,['project-B']);assert.deepEqual(cert.state.applied,[]);
    loading=h.app.openNativeProject();await flush();await h.byId('discard-dialog').close('confirm');await loading;
    assert.equal(cert.state.workspace,'project-B');assert.deepEqual(cert.state.fields,{client:'Certificate B'});assert.equal(cert.state.applied[0].details.client,'Imported client');
  });
  await check('Certificate edits during pending project load stop adoption and discard the incoming workspace',async h=>{
    const cert=projectCertificates(h),pending=deferred(),before=h.snapshot();h.app.setRequest(()=>pending.promise);
    const loading=h.app.openNativeProject();await flush();cert.state.fields.client='Edit while native chooser was open';cert.state.revision++;
    pending.resolve({...project(),certification_workspace_id:'project-B',file:{name:'B.cf.json'}});await loading;
    assert.equal(cert.state.workspace,'project-A');assert.equal(cert.state.fields.client,'Edit while native chooser was open');assert.deepEqual(cert.state.discarded,['project-B']);assert.deepEqual(h.snapshot(),before);assert.match(h.byId('app-message').textContent,/draft changed while reading/);
  });
  await check('Pending certificate generation blocks project replacement before any file request',async h=>{
    const cert=projectCertificates(h);cert.state.pending=true;let calls=0;h.app.setRequest(async()=>{calls++;return project();});
    await h.app.newQuote();await h.app.openNativeProject();h.chooseFile();await h.app.loadProject();await h.app.openQuote('older',h.element('button'));
    assert.equal(calls,0);assert.equal(cert.state.workspace,'project-A');assert.match(h.byId('app-message').textContent,/certification operation/);
  });
  await check('Full-report preparation and shared save remain silent without changing their busy lifecycle', async h => {
    h.app.state.projectFile={save_token:'authorized',path:'C:/Projects/current.cf.json'};
    const prepare = deferred(), artifact = deferred(), feedback = require('./helpers/download_sound_vm.cjs').downloadSoundHarness();
    h.context.window.CeasefireDownloadSound = feedback.sound;
    h.bridgeApi.completeProjectSnapshot = () => prepare.promise;
    h.context.window.CeasefirePenetrations = { completeProjectSnapshot: async () => ({}), projectSnapshot: () => ({ draft: { rows: [] } }) };
    let requests = 0;
    h.context.fetch = async path => { assert.equal(path, '/api/project/full-schedule.pdf'); requests++; return artifact.promise; };
    const button = h.byId('download-full-schedule'), operation = h.app.downloadFullReport(false, button);
    assert.equal(feedback.audioAttempts, 0); assert.equal(requests, 0);
    await flush(); assert.equal(requests, 0, 'Pending project snapshots precede the shared file request');
    prepare.resolve(h.bridgeApi.projectSnapshot()); await flush();
    assert.equal(requests, 1); assert.equal(feedback.audioAttempts, 0, 'Nested downloader never accesses media');
    assert.equal(button.disabled, true);
    artifact.resolve(fileResponse('pdf')); await operation;
    assert.equal(feedback.audioAttempts, 0); assert.equal(button.disabled, false);
  });
  for (const phase of ['snapshot', 'file']) await check(`Full-report ${phase} failure stays silent and retires its busy control`, async h => {
    h.app.state.projectFile={save_token:'authorized',path:'C:/Projects/current.cf.json'};
    const prepare = deferred(), artifact = deferred(), feedback = require('./helpers/download_sound_vm.cjs').downloadSoundHarness();
    h.context.window.CeasefireDownloadSound = feedback.sound;
    h.bridgeApi.completeProjectSnapshot = () => prepare.promise;
    h.context.window.CeasefirePenetrations = { completeProjectSnapshot: async () => ({}), projectSnapshot: () => ({ draft: { rows: [] } }) };
    let requests = 0; h.context.fetch = async () => { requests++; return artifact.promise; };
    const button = h.byId('download-full-product-summary'), operation = h.app.downloadFullReport(true, button);
    assert.equal(feedback.audioAttempts, 0); assert.equal(button.disabled, true);
    if (phase === 'snapshot') prepare.reject(new Error('Fixture snapshot cancelled'));
    else { prepare.resolve(h.bridgeApi.projectSnapshot()); await flush(); artifact.reject(new Error('Fixture file cancelled')); }
    await operation;
    assert.equal(feedback.audioAttempts, 0); assert.equal(button.disabled, false);
    assert.equal(requests, phase === 'snapshot' ? 0 : 1); assert.match(h.byId('app-message').textContent, /cancelled/);
  });
  await check('Desktop close cancellation keeps all unsaved project and pricing drafts', async h => {
    h.app.state.initialized = true; const before = h.snapshot();
    const closing = h.app.reviewDesktopClose(); await flush();
    assert.equal(h.byId('discard-dialog').open,true);
    await h.byId('discard-dialog').close('cancel'); assert.equal(await closing,false);
    assert.deepEqual(h.snapshot(),before);
  });
  await check('Desktop close approval is rejected when a draft changes during review', async h => {
    h.app.state.initialized = true; const closing = h.app.reviewDesktopClose(); await flush();
    h.byId('client').value = 'Changed while review was open';
    for (const listener of h.windowListeners.input) listener({});
    await h.byId('discard-dialog').close('confirm'); assert.equal(await closing,false);
    assert.match(h.byId('app-message').textContent,/draft changed/);
    const retry = h.app.reviewDesktopClose(); await flush();
    await h.byId('discard-dialog').close('confirm'); assert.equal(await retry,true);
  });
  await check('Desktop close refuses a pending calculator save or application request', async h => {
    h.app.state.initialized = true; h.calc.state.action = true;
    assert.equal(await h.app.reviewDesktopClose(),false);
    h.calc.state.action = false; h.app.state.desktopRequests = 1;
    assert.equal(await h.app.reviewDesktopClose(),false);
    assert.notEqual(h.byId('discard-dialog').open,true);
  });
  for (const area of ['Forms', 'Scheduler']) await check(`${area} drafts are visible to sign-out and protected on browser reload`, async h => {
    h.app.state.initialized = true;
    h.app.state.dirty = false;
    h.app.state.quoteConfiguration = null;
    h.calc.state.entries.clear();
    const app = h.context.window.CeasefireProject;
    assert.equal(app.hasApplicationChanges(), false);
    let dirty = true, busy = false;
    const workspace = {hasUnsavedChanges: () => dirty, isBusy: () => busy, revision: () => 0};
    if (area === 'Forms') h.context.window.ClassifireForms = workspace;
    else h.context.window.CeasefireScheduler = {...workspace,hasPendingOperation: () => busy || dirty};
    assert.equal(app.hasApplicationChanges(), true);
    let prevented = false;
    for (const listener of h.windowListeners.beforeunload) listener({preventDefault() { prevented = true; }});
    assert.equal(prevented, true);
    dirty = false; busy = true;
    prevented = false;
    for (const listener of h.windowListeners.beforeunload) listener({preventDefault() { prevented = true; }});
    assert.equal(prevented, true);
    busy = false;
    prevented = false;
    for (const listener of h.windowListeners.beforeunload) listener({preventDefault() { prevented = true; }});
    assert.equal(prevented, false);
  });
  await check('Desktop close waits for the dashboard location to be saved', async h => {
    h.app.state.initialized = true;
    const write = deferred(), messages = [];
    let saving = false;
    h.context.window.ClassifireHomeDashboards = {
      isBusy: () => false, isDirty: () => false, flushResume() { saving = true; return write.promise; }
    };
    h.context.window.chrome = {webview:{postMessage: value => messages.push(copy(value))}};
    const pending = h.context.window.CeasefireDesktop.requestClose('b'.repeat(64));
    await flush();
    await h.byId('discard-dialog').close('confirm');
    await flush();
    assert.equal(saving, true);
    assert.deepEqual(messages.map(message => message.action), ['ack']);
    write.resolve();
    await pending;
    assert.equal(messages[1].allowed, true);
  });
  await check('Desktop native reply is bounded to an explicit nonce and boolean result', async h => {
    h.app.state.initialized = true; const messages = [];
    h.context.window.chrome = {webview:{postMessage: value => messages.push(copy(value))}};
    await h.context.window.CeasefireDesktop.requestClose('invalid'); assert.equal(messages.length,0);
    const pending = h.context.window.CeasefireDesktop.requestClose('a'.repeat(64)); await flush();
    assert.equal(messages[0].action,'ack');
    await h.byId('discard-dialog').close('cancel'); await pending;
    assert.deepEqual(messages.at(-1),{type:'ceasefire.close',action:'resolve',nonce:'a'.repeat(64),allowed:false});
  });
  await check('Standard edition cannot navigate into an absent TAKEOFFS workspace', async h => {
    h.app.state.takeoffsEnabled = false; const view = h.app.state.currentView;
    h.app.showView('takeoffs'); assert.equal(h.app.state.currentView,view);
    assert.match(h.byId('app-message').textContent,/not included/);
  });
  await check('The redundant project summary card stays hidden without changing any draft', async h => {
    const names = ['home','estimate','calculators','takeoffs','pricing','quotes','help'];
    const views = names.map(name => Object.assign(h.element(), { id: `view-${name}` }));
    const buttons = names.map(name => Object.assign(h.element('button'), { dataset: { view: name } }));
    h.context.document.querySelectorAll = selector => selector === '.view' ? views : selector === '[data-view]' ? buttons : [];
    h.app.state.takeoffsEnabled = true; h.app.state.libraryKind = 'technical'; h.app.state.estimatorKind = 'penetration';
    h.context.window.CeasefireCalculators.open = async () => {};
    h.context.window.CeasefireCalculators.select = async () => {};
    h.app.setRequest(async pathname => { assert.equal(pathname,'/api/projects?compact=1'); return {files:[]}; });
    const before = h.snapshot();
    for (const name of ['quotes',...names.filter(name => name !== 'quotes'),'quotes']) {
      await h.app.showView(name); await flush();
      assert.equal(h.byId('project-tools').hidden,true);
      assert.deepEqual(views.filter(view => !view.hidden).map(view => view.id),[`view-${name}`]);
      assert.deepEqual(buttons.filter(button => button.getAttribute('aria-current') === 'page').map(button => button.dataset.view),[name]);
    }
    h.app.state.takeoffsEnabled = false; h.app.showView('takeoffs');
    assert.equal(h.app.state.currentView,'quotes'); assert.equal(h.byId('project-tools').hidden,true);
    assert.deepEqual(h.snapshot(),before);
  });
  await check('Project files is an icon button with a separate live status and retained file input', async () => {
    const html = fs.readFileSync('static/index.html','utf8');
    const button = html.match(/<button id="project-attachment-zone"[^>]*>([\s\S]*?)<\/button>/);
    assert.ok(button); assert.match(button[0],/class="button secondary icon-only project-attachment-zone"/);
    assert.match(button[0],/aria-label="Project files"/); assert.match(button[0],/aria-describedby="project-attachment-status"/);
    assert.match(button[1],/<svg[^>]*stroke="currentColor"[^>]*aria-hidden="true"[^>]*focusable="false"/);
    assert.doesNotMatch(button[1],/project-attachment-status|Drop files here|choose files/);
    assert.match(html,/<\/button><small id="project-attachment-status" class="sr-only" role="status"[^>]*>/);
    assert.match(html,/<input id="project-attachment-input" type="file" multiple hidden>/);
  });
  await check('Calculator menu cancellation preserves Pricing Library and every calculator draft', async h => {
    Object.assign(h.app.state,{currentView:'pricing',libraryKind:'pricing',pricingScope:'library'});
    h.app.state.draft.rates.local.price=99.12345;const before=h.snapshot();let selected=false;
    h.context.window.CeasefireCalculators.select=async()=>{selected=true;};
    const navigating=h.app.requestCalculatorNavigation('ductwork');await flush();
    assert.equal(h.byId('discard-dialog').open,true);assert.equal(h.byId('discard-dialog').querySelector('h2').textContent,'Unsaved Pricing Library');
    await h.byId('discard-dialog').close('cancel');assert.equal(await navigating,false);
    assert.equal(selected,false);assert.equal(h.app.state.currentView,'pricing');assert.deepEqual(h.snapshot(),before);
  });
  await check('Calculator menu rejects a changed Pricing Library confirmation then opens only the chosen workbook', async h => {
    Object.assign(h.app.state,{currentView:'pricing',libraryKind:'pricing',pricingScope:'library'});
    h.app.state.draft.rates.local.price=99;const selected=[];
    h.context.window.CeasefireCalculators.select=async id=>selected.push(id);
    const stale=h.app.requestCalculatorNavigation('steel_board');await flush();
    h.app.state.draft.rates.local.price=100;await h.byId('discard-dialog').close('confirm');assert.equal(await stale,false);
    assert.deepEqual(selected,[]);assert.equal(h.app.state.currentView,'pricing');
    const before=h.snapshot(),accepted=h.app.requestCalculatorNavigation('steel_board');await flush();
    await h.byId('discard-dialog').close('confirm');assert.equal(await accepted,true);
    assert.deepEqual(selected,['steel_board']);assert.equal(h.app.state.currentView,'calculators');assert.deepEqual(h.snapshot(),before);
    h.calc.state.action=true;assert.equal(await h.app.requestCalculatorNavigation('ductwork'),false);assert.deepEqual(selected,['steel_board']);
  });
  await check('Project import rejects every other extension before uploading and keeps the current drafts', async h => {
    const before = h.snapshot(); let requested = false;
    h.app.setRequest(async () => { requested = true; throw new Error('Unexpected project upload'); });
    for (const name of ['legacy.json', 'legacy.ceasefire-project.json', 'near.cf.json.backup', 'copy.cf (1).json', 'project.xlsx']) {
      h.byId('project-import-file').files = [{ name, size: 600 }];
      await h.app.loadProject();
      assert.equal(requested, false);
      assert.match(h.byId('app-message').textContent, /\.cf\.json/);
      assert.deepEqual(h.snapshot(), before);
    }
    const html = fs.readFileSync('static/index.html', 'utf8');
    assert.match(html, /id="project-import-file"[^>]*accept="\.cf\.json"/);
  });
  await check('Save As captures estimate and every loaded calculator, preserving edits made while the dialog is open', async h => {
    const before = h.snapshot(), pending = deferred(); let sent;
    h.app.setRequest((path, options) => { sent = { path, body: JSON.parse(options.body), method: options.method }; return pending.promise; });
    const saving = h.app.saveProject(); await flush();
    assert.equal(sent.path, '/api/project/save-as'); assert.equal(sent.method, 'POST');
    assert.deepEqual(sent.body.estimate.configuration, before.estimate.configuration);
    assert.equal(sent.body.estimate.project_no, 'CF-1000'); assert.equal(sent.body.estimate.source_quote_id, undefined);
    assert.deepEqual(sent.body.calculators.steel_board, before.calculators.steel_board); assert.equal(sent.body.calculators.ductwork.inputs.CALCULATOR.A9,'Local saved value');
    const saved = { ...project(), estimate: { ...sent.body.estimate }, calculators: { ...project().calculators, ...sent.body.calculators } };
    h.app.state.inputs.B15 = 999; h.calc.setInput(h.calc.current(), 'CALCULATOR', 'A9', 'Later board edit');
    pending.resolve({ cancelled:false, file:{name:projectFilename,path:'C:/estimates/'+projectFilename}, project:saved }); await saving;
    assert.equal(h.app.state.inputs.B15, 999); assert.equal(h.calc.current().inputs.CALCULATOR.A9, 'Later board edit');
    assert.equal(h.app.state.dirty, true); assert.equal(h.calc.dirty(h.calc.current()), true);
    assert.match(h.byId('app-message').textContent, /Later edits are not included/);
    assert.equal(h.calc.dirty(h.calc.state.entries.get('steel_vermiculite')),false);
    assert.equal(h.context.document.body.children.length,0);
  });

  await check('Export rejects invalid inputs or an active calculator save without requesting a file', async h => {
    let calls = 0; h.context.fetch = async () => { calls++; };
    h.app.state.inputErrors.set('B15', 'Whole numbers required'); await h.app.saveProject();
    assert.match(h.byId('app-message').textContent, /Whole numbers/); h.app.state.inputErrors.clear();
    h.calc.current().invalid.set('A9', 'Invalid cell'); await h.app.saveProject(); h.calc.current().invalid.clear();
    h.calc.state.action = true; await h.app.saveProject(); assert.equal(calls, 0); assert.equal(h.app.state.projectBusy, false);
  });

  await check('Canceling Load Project keeps every draft and local pricing after read-only preparation', async h => {
    const before = h.snapshot(); h.chooseFile(); const loading = h.app.loadProject(); await flush();
    assert.equal(h.byId('discard-dialog').open, true);
    const summary=h.byId('discard-dialog').querySelector('p').textContent;
    assert.match(summary,/Project No\.: CF-2000/);assert.match(summary,/\nClient: /);assert.match(summary,/\nSite Address: /);
    assert.equal(summary.split('\n').length,4);
    assert.deepEqual(h.snapshot(), before); await h.byId('discard-dialog').close('cancel'); await loading;
    assert.deepEqual(h.snapshot(), before); assert.match(h.byId('app-message').textContent, /cancelled/);
    assert.ok(h.calls.some(call => call.path === '/api/calculators/ductwork'));
    assert.ok(h.calls.every(call => !call.options || call.options.method !== 'PUT'));
  });

  await check('Accepted project atomically restores a clean estimate and all calculators while keeping shared pricing isolated', async h => {
    const pricing = copy(h.app.state.configuration), libraryDraft = copy(h.app.state.draft), currentFields = copy(h.app.state.currentFields);
    const loadRevision = h.calc.state.loadRevision, requestRevision = h.calc.state.requestRevision;
    h.calc.state.optionLists.set('stale', {}); await h.loadAccepted();
    assert.equal(h.app.state.quote, null); assert.equal(h.app.state.dirty, false);
    assert.deepEqual(copy(h.app.state.inputs), project().estimate.inputs);
    assert.deepEqual(copy(h.app.state.quoteConfiguration), project().estimate.configuration);
    assert.deepEqual(copy(h.app.state.fields), project().fields);
    assert.deepEqual(copy(h.app.state.configuration), pricing); assert.deepEqual(copy(h.app.state.libraryDraft), libraryDraft); assert.deepEqual(copy(h.app.state.draft), project().estimate.configuration);
    assert.deepEqual(copy(h.app.state.currentFields), currentFields);
    assert.deepEqual(copy(h.context.window.CeasefireProject.details()), project().project_details);
    assert.equal(h.byId('measurements').value, 'Imported notes'); assert.equal(h.calc.state.entries.size, 3);
    for (const id of ids) { const entry = h.calc.state.entries.get(id); assert.equal(entry.saved, JSON.stringify(project().calculators[id].inputs)); assert.equal(h.calc.dirty(entry), false); assert.equal(entry.inputs.CALCULATOR.A9, `Imported ${id}`); }
    assert.equal(h.calc.state.current, null); assert.equal(h.calc.state.optionLists.size, 0);
    assert.equal(h.calc.state.loadRevision, loadRevision + 1); assert.equal(h.calc.state.requestRevision, requestRevision + 1);
    assert.equal(h.byId('calculator-workspace').hidden, true);
    assert.ok(h.calls.every(call => !call.options || call.options.method !== 'PUT'));
  });

  await check('Portable project imports use the server file limit', async h => {
    h.app.state.maxProjectFileBytes = 256 * 1024 * 1024;
    let requests = 0;
    h.app.setRequest(async () => { requests++; throw new Error('File read by fixture'); });
    const selectSize = async size => {
      h.chooseFile();
      h.byId('project-import-file').files[0].size = size;
      await h.app.loadProject();
    };
    await selectSize(20 * 1024 * 1024);
    assert.equal(requests, 1);
    await selectSize(h.app.state.maxProjectFileBytes + 1);
    assert.equal(requests, 1);
    assert.match(h.byId('app-message').textContent, /256 MB/);
  });

  for (const editing of ['estimate', 'calculator', 'project details']) await check(`Edits to ${editing} during file loading prevent replacement`, async h => {
    const pending = deferred(); h.app.setRequest(() => pending.promise); h.chooseFile(); const loading = h.app.loadProject(); await flush();
    if (editing === 'estimate') h.app.state.inputs.B15 = 777;
    else if (editing === 'calculator') h.calc.setInput(h.calc.current(), 'CALCULATOR', 'A9', 'New edit');
    else h.byId('client').value = 'New client';
    const before = h.snapshot(); pending.resolve(project()); await loading;
    assert.deepEqual(h.snapshot(), before); assert.match(h.byId('app-message').textContent, /changed while reading/); assert.ok(!h.byId('discard-dialog').open);
  });

  await check('Edits made while the confirmation is open prevent replacement even after confirmation', async h => {
    h.chooseFile(); const loading = h.app.loadProject(); await flush(); h.calc.setInput(h.calc.current(), 'CALCULATOR', 'A9', 'Review-time change');
    const before = h.snapshot(); await h.byId('discard-dialog').close('confirm'); await loading;
    assert.deepEqual(h.snapshot(), before); assert.match(h.byId('app-message').textContent, /changed during review/);
  });

  for (const stage of ['import', 'calculator definitions']) await check(`${stage} network failure leaves both workspaces intact`, async h => {
    const before = h.snapshot();
    if (stage === 'import') h.app.setRequest(async () => { throw new Error('Import offline'); });
    else h.calc.setRequest(async () => { throw new Error('Definitions offline'); });
    h.chooseFile(); await h.app.loadProject(); assert.deepEqual(h.snapshot(), before);
    assert.match(h.byId('app-message').textContent, /offline/); assert.equal(h.app.state.projectBusy, false); assert.ok(!h.byId('discard-dialog').open);
  });

  await check('Late saved-quote load cannot replace the newly loaded project', async h => {
    const old = deferred(); h.app.setRequest(path => path === '/api/project/import' ? Promise.resolve(project()) : old.promise);
    const loadingQuote = h.app.openQuote('old', h.element('button')); await h.loadAccepted();
    const before = h.snapshot(); old.resolve({ id: 'old', inputs: { B15: 1 }, configuration: {} }); await loadingQuote;
    assert.deepEqual(h.snapshot(), before); assert.equal(h.app.state.quote, null); assert.ok(!h.byId('discard-dialog').open);
  });

  await check('Late quote-save response cannot attach its saved identity or pricing to the loaded project', async h => {
    const old = deferred(); h.app.setRequest(path => path === '/api/project/import' ? Promise.resolve(project()) : old.promise);
    const savingQuote = h.app.saveQuote(); await h.loadAccepted(); const before = h.snapshot();
    old.resolve({ id: 'old-save', configuration: { old: true }, inputs: { B15: 1 } }); await savingQuote;
    assert.deepEqual(h.snapshot(), before); assert.equal(h.app.state.quote, null); assert.equal(h.app.state.dirty, false);
  });

  await check('Late worksheet result cannot replace imported calculator inputs', async h => {
    const old = deferred(); h.calc.setRequest(path => path.endsWith('/worksheet') ? old.promise : Promise.resolve(definition(path.split('/').at(-1))));
    const calculating = h.calc.calculate(); await h.loadAccepted(); const before = h.snapshot();
    old.resolve({ inputs: { CALCULATOR: { A9: 'Stale calculated input' } }, rows: [] }); await calculating;
    assert.deepEqual(h.snapshot(), before); assert.equal(h.calc.state.entries.get('steel_board').result, null);
  });

  await check('Late first-open definition cannot restore a calculator from before the project load', async h => {
    const old = deferred(); let definitions = 0;
    h.calc.setRequest(path => { assert.equal(path, '/api/calculators/ductwork'); return ++definitions === 1 ? old.promise : Promise.resolve(definition('ductwork')); });
    const selecting = h.calc.selectCalculator('ductwork'); await h.loadAccepted(); const before = h.snapshot();
    old.resolve(definition('ductwork')); await selecting; assert.deepEqual(h.snapshot(), before); assert.equal(h.calc.state.current, null);
  });

  await check('An in-flight calculator save blocks project apply until it finishes and keeps the current drafts', async h => {
    h.chooseFile(); const loading = h.app.loadProject(); await flush();
    const old = deferred(); h.calc.setRequest(() => old.promise); const entry = h.calc.current(), savedInputs = copy(entry.inputs);
    const saving = h.calc.save(); await h.byId('discard-dialog').close('confirm'); await loading;
    assert.equal(h.app.state.quote.id, 'existing-quote'); assert.equal(h.calc.current(), entry);
    assert.match(h.byId('app-message').textContent, /changed during review/);
    old.resolve({ inputs: savedInputs }); await saving; assert.equal(h.calc.current(), entry); assert.equal(h.app.state.quote.id, 'existing-quote');
  });

  await check('Preparation supports a never-opened Calculators view without applying saved defaults over imported inputs', async h => {
    h.calc.state.entries.clear(); h.calc.state.list = null; h.calc.state.current = null;
    await h.loadAccepted(); assert.equal(h.calc.state.entries.size, 3);
    assert.ok(h.calls.some(call => call.path === '/api/calculators'));
    for (const id of ids) assert.equal(h.calc.state.entries.get(id).inputs.CALCULATOR.A9, `Imported ${id}`);
  });

  for (const id of ids) for (const action of ['schedule', 'summary', 'xlsx']) await check(`${id} ${action} download captures project identity only for PDFs`, async h => {
    h.app.state.projectFile={save_token:'authorized',path:'C:/Projects/current.cf.json'};
    const entry = h.calc.state.entries.get(id) || h.addEntry(id); h.calc.state.current = id;
    const pending = deferred(); let sent;
    h.context.fetch = (path, options) => { sent = { path, body: JSON.parse(options.body) }; return pending.promise; };
    const details = copy(h.context.window.CeasefireProject.details()), inputs = copy(entry.inputs);
    const download = ({ schedule: h.calc.downloadSchedulePdf, summary: h.calc.downloadMaterialsSummaryPdf, xlsx: h.calc.downloadExcelRegister })[action]();
    await flush();
    assert.deepEqual(sent.body.inputs, inputs);
    if (action === 'xlsx') assert.deepEqual(Object.keys(sent.body), ['inputs','download']);
    else assert.deepEqual(sent.body.project_details, details);
    assert.deepEqual(sent.body.download,{project_token:'authorized'});
    h.byId('client').value = 'Client changed after click';
    pending.resolve(fileResponse(action === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf')); await download;
    if (action !== 'xlsx') assert.match(h.byId('calculator-message').textContent, /later edits are not included/);
    assert.equal(h.byId('client').value, 'Client changed after click'); assert.deepEqual(copy(entry.inputs), inputs); assert.equal(h.calc.dirty(entry), true);
    const next = deferred(); h.context.fetch = (path, options) => { sent = { path, body: JSON.parse(options.body) }; return next.promise; };
    const downloadAgain = ({ schedule: h.calc.downloadSchedulePdf, summary: h.calc.downloadMaterialsSummaryPdf, xlsx: h.calc.downloadExcelRegister })[action]();
    await flush();
    if (action !== 'xlsx') assert.equal(sent.body.project_details.client, 'Client changed after click');
    next.resolve(fileResponse(action === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf')); await downloadAgain;
  });
  await check('Cancelled Save As keeps dirty state and writes no independent quote, calculator or shared pricing record', async h => {
    h.app.setRequest(async(path)=>{assert.equal(path,'/api/project/save-as');return {cancelled:true};});
    await h.app.saveProject();assert.equal(h.app.state.dirty,true);assert.equal(h.calc.dirty(h.calc.current()),true);
    assert.equal(h.app.state.projectFile,null);assert.match(h.byId('app-message').textContent,/cancelled/);
  });
  await check('Successful Save As marks every captured calculator saved and freezes project pricing', async h => {
    const shared=copy(h.app.state.configuration);let captured;
    h.app.setRequest(async(path,options)=>{assert.equal(path,'/api/project/save-as');captured=JSON.parse(options.body);return {cancelled:false,file:{name:'saved.cf.json',path:'C:/estimates/saved.cf.json'},project:{...project(),estimate:captured.estimate,calculators:captured.calculators}};});
    await h.app.saveProject();assert.equal(h.app.state.dirty,false);assert.equal(h.app.state.quote,null);
    assert.equal(h.calc.state.entries.size,3);for(const entry of h.calc.state.entries.values())assert.equal(h.calc.dirty(entry),false);
    assert.deepEqual(copy(h.app.state.configuration),shared);assert.deepEqual(copy(h.app.state.quoteConfiguration),captured.estimate.configuration);
  });
  await check('Ordinary Save stays quiet and new calculator input updates the dirty badge without replacing unrelated errors', async h => {
    h.app.setRequest(async(path,options)=>{const payload=JSON.parse(options.body);return {file:{path:'C:/estimates/saved.cf.json'},project:{...project(),estimate:payload.estimate,calculators:payload.calculators}};});
    await h.app.saveProject();const notice=h.byId('app-message');assert.equal(notice.textContent,'');assert.equal(h.byId('project-save-state').textContent,'Saved project');
    const entry=h.calc.current();h.calc.setInput(entry,'CALCULATOR','A9','New native input');assert.equal(notice.textContent,'');assert.equal(h.byId('project-save-state').textContent,'Unsaved changes');
    notice.textContent='Specific unrelated error';notice.hidden=false;notice.setAttribute('role','alert');h.calc.setInput(entry,'CALCULATOR','A9','Another edit');
    assert.equal(notice.hidden,false);assert.equal(notice.textContent,'Specific unrelated error');assert.equal(notice.getAttribute('role'),'alert');
  });
  await check('A late successful file response explains later unsaved input and preserves its error', async h => {
    for(const laterError of [false,true]) {
      const pending=deferred();let payload;h.app.setRequest((path,options)=>{payload=JSON.parse(options.body);return pending.promise;});
      const saving=h.app.saveProject();await flush();h.calc.setInput(h.calc.current(),'CALCULATOR','A9',laterError?'Latest value with error':'Latest value');
      const notice=h.byId('app-message');if(laterError){notice.textContent='Later actionable error';notice.hidden=false;notice.setAttribute('role','alert');}
      pending.resolve({file:{path:'C:/estimates/saved.cf.json'},project:{...project(),estimate:payload.estimate,calculators:payload.calculators}});await saving;
      assert.equal(h.byId('project-save-state').textContent,'Unsaved changes');
      if(laterError){assert.equal(notice.hidden,false);assert.equal(notice.textContent,'Later actionable error');}else {assert.equal(notice.hidden,false);assert.match(notice.textContent,/Later edits are not included/);}
    }
  });
  await check('Save without an authorized file opens the existing save dialog and preserves cancellation', async h => {
    await h.context.window.CeasefireCalculators.completeProjectSnapshot();
    const paths=[];
    h.app.setRequest(async(path,options)=>{paths.push(path);assert.equal(JSON.parse(options.body).save_token,undefined);return{cancelled:true};});
    for(const file of [null,{name:'uploaded.cf.json',path:'C:/fakepath/uploaded.cf.json'}]) {
      h.app.state.projectFile=file;const before=h.snapshot();await h.app.saveProject();
      assert.deepEqual(h.snapshot(),before);assert.equal(h.app.state.projectFile,file);
    }
    assert.deepEqual(paths,['/api/project/save-as','/api/project/save-as']);
    assert.doesNotMatch(fs.readFileSync('static/index.html','utf8'),/save-required-dialog|id="save-project"/);
  });
  for(const saveAs of [true,false])await check(`${saveAs?'Save As':'Save'} adopts canonical calculator receipt only for the captured draft`, async h => {
    const duct=h.addEntry('ductwork',{CALCULATOR:{C11:'CAFCO',E11:120,H11:'Mixed',I11:'Mixed',D11:1.23456789012345}});
    duct.scheduleRows=[11];h.app.state.projectFile=saveAs?null:{name:'existing.cf.json',path:'C:/estimates/existing.cf.json',save_token:'current'};
    let canonical;
    h.app.setRequest(async(path,options)=>{
      assert.equal(path,saveAs?'/api/project/save-as':'/api/project/save');const payload=JSON.parse(options.body);
      canonical=copy(payload.calculators);Object.assign(canonical.ductwork.inputs.CALCULATOR,{C11:'CAFCO 300',E11:'120/120/120',H11:'Both',I11:'Both'});
      return {file:{name:'saved.cf.json',path:'C:/estimates/saved.cf.json',save_token:'next'},project:{...project(),estimate:payload.estimate,calculators:canonical}};
    });
    const revision=duct.revision;await h.app.saveProject(saveAs);
    assert.deepEqual(copy(duct.inputs),canonical.ductwork.inputs);assert.equal(duct.inputs.CALCULATOR.D11,1.23456789012345);
    assert.equal(h.calc.dirty(duct),false);assert.equal(duct.revision,revision+1);assert.equal(duct.needsRender,true);
    assert.equal(h.app.state.dirty,false);assert.doesNotMatch(h.byId('app-message').textContent,/Later edits/);
  });
  for(const later of ['input','row','invalid'])await check(`Canonical save receipt preserves a later calculator ${later} edit`, async h => {
    const duct=h.addEntry('ductwork',{CALCULATOR:{E11:120,D11:1.23456789012345}});duct.scheduleRows=[11];
    const pending=deferred();let payload;
    h.app.setRequest((path,options)=>{payload=JSON.parse(options.body);return pending.promise;});
    const saving=h.app.saveProject();await flush();
    if(later==='input')h.calc.setInput(duct,'CALCULATOR','D11',9.87654321012345);
    else if(later==='row')duct.scheduleRows=[11,12];
    else duct.invalid.set('CALCULATOR!D11','unfinished 1e');
    const inputs=copy(duct.inputs),rows=copy(duct.scheduleRows),invalid=[...duct.invalid],canonical=copy(payload.calculators);
    canonical.ductwork.inputs.CALCULATOR.E11='120/120/120';
    pending.resolve({file:{name:'saved.cf.json',path:'C:/estimates/saved.cf.json'},project:{...project(),estimate:payload.estimate,calculators:canonical}});await saving;
    assert.deepEqual(copy(duct.inputs),inputs);assert.deepEqual(copy(duct.scheduleRows),rows);assert.deepEqual([...duct.invalid],invalid);
    assert.equal(JSON.parse(duct.saved).CALCULATOR.E11,'120/120/120');assert.equal(h.calc.dirty(duct),true);
    assert.match(h.byId('app-message').textContent,/Later edits are not included/);
  });
  await check('Canonical save receipt invalidates an older worksheet response', async h => {
    const duct=h.addEntry('ductwork',{CALCULATOR:{E11:120}});h.calc.state.current='ductwork';
    const old=deferred();h.calc.setRequest(()=>old.promise);const calculating=h.calc.calculate();
    h.app.setRequest(async(path,options)=>{
      const payload=JSON.parse(options.body),canonical=copy(payload.calculators);canonical.ductwork.inputs.CALCULATOR.E11='120/120/120';
      return {file:{name:'saved.cf.json',path:'C:/estimates/saved.cf.json'},project:{...project(),estimate:payload.estimate,calculators:canonical}};
    });
    await h.app.saveProject();const after=copy(duct.inputs);
    old.resolve({inputs:{CALCULATOR:{E11:120}},rows:[]});await calculating;
    assert.deepEqual(copy(duct.inputs),after);assert.equal(duct.inputs.CALCULATOR.E11,'120/120/120');assert.equal(h.calc.dirty(duct),false);
  });
  await check('Save sends the current capability and complete precise state, then keeps the rotated target', async h => {
    h.addEntry('ductwork');
    h.app.state.projectFile={name:'existing.cf.json',path:'C:/estimates/existing.cf.json',save_token:'authorized-original'};
    h.app.state.inputs.B15=432.123456789;
    for(const [index,id] of ids.entries())h.calc.state.entries.get(id).inputs.CALCULATOR.F9=1.234567890123+index;
    const before=h.snapshot(),paths=[];
    h.app.setRequest(async(path,options)=>{
      paths.push(path);const body=JSON.parse(options.body);assert.equal(body.save_token,'authorized-original');assert.equal(body.path,undefined);
      assert.equal(body.estimate.inputs.B15,432.123456789);assert.deepEqual(body.estimate.configuration,before.estimate.configuration);
      assert.deepEqual(body.calculators,before.calculators);
      return {cancelled:false,file:{name:'existing.cf.json',path:'C:/estimates/existing.cf.json',save_token:'authorized-next'},project:{...project(),estimate:body.estimate,calculators:body.calculators}};
    });
    await h.app.saveProject(false);assert.deepEqual(paths,['/api/project/save']);assert.equal(h.app.state.projectFile.save_token,'authorized-next');
    assert.equal(h.app.state.inputs.B15,432.123456789);assert.equal(h.app.state.dirty,false);
    for(const entry of h.calc.state.entries.values())assert.equal(h.calc.dirty(entry),false);
  });
  await check('Edits during Save remain unsaved while its returned capability points to the saved snapshot', async h => {
    h.addEntry('ductwork');h.app.state.projectFile={name:'saved.cf.json',path:'C:/estimates/saved.cf.json',save_token:'old'};
    const pending=deferred();let payload;h.app.setRequest((path,options)=>{assert.equal(path,'/api/project/save');payload=JSON.parse(options.body);return pending.promise;});
    const saving=h.app.saveProject(false);await flush();h.app.state.inputs.B15=789.123456789;h.calc.setInput(h.calc.current(),'CALCULATOR','A9','Later board');
    pending.resolve({cancelled:false,file:{name:'saved.cf.json',path:'C:/estimates/saved.cf.json',save_token:'new'},project:{...project(),estimate:payload.estimate,calculators:payload.calculators}});await saving;
    assert.equal(h.app.state.projectFile.save_token,'new');assert.equal(h.app.state.inputs.B15,789.123456789);
    assert.equal(h.app.state.dirty,true);assert.equal(h.calc.dirty(h.calc.current()),true);assert.match(h.byId('app-message').textContent,/Later edits are not included/);
  });
  for(const failure of ['cancel','failure'])await check(`Save As ${failure} retains the previous target and unapplied project pricing draft`, async h => {
    h.addEntry('ductwork');const file={name:'original.cf.json',path:'C:/estimates/original.cf.json',save_token:'keep-me'};h.app.state.projectFile=file;
    h.app.switchPricingScope('project');h.app.state.draft.rates.frozen.price=123.456789;const before=h.snapshot();
    h.app.setRequest(async(path,options)=>{
      if(path==='/api/configuration/preview')return {configuration:JSON.parse(options.body).configuration,fields:copy(h.app.state.fields)};
      assert.equal(path,'/api/project/save');if(failure==='failure')throw new Error('File locked');return {cancelled:true};
    });
    await h.app.saveProject();assert.equal(h.app.state.projectFile,file);assert.deepEqual(h.snapshot(),before);
    assert.equal(h.app.state.quoteConfiguration.rates.frozen.price,17.12345);assert.equal(h.app.state.draft.rates.frozen.price,123.456789);
  });
  await check('Native Load cancellation retains the existing target and native Load acceptance enables Save', async h => {
    const original={name:'old.cf.json',save_token:'old'};h.app.state.projectFile=original;const before=h.snapshot();
    h.app.setRequest(async(path,options)=>{assert.equal(path,'/api/project/open');assert.deepEqual(JSON.parse(options.body),{});return {cancelled:true};});
    await h.app.openNativeProject();assert.equal(h.app.state.projectFile,original);assert.deepEqual(h.snapshot(),before);
    const loaded={name:'loaded.cf.json',path:'C:/estimates/loaded.cf.json',save_token:'loaded'};
    h.app.setRequest(async()=>({...project(),file:loaded,cancelled:false}));
    let loading=h.app.openNativeProject();await flush();await h.byId('discard-dialog').close('cancel');await loading;
    assert.equal(h.app.state.projectFile,original);assert.deepEqual(h.snapshot(),before);
    loading=h.app.openNativeProject();await flush();await h.byId('discard-dialog').close('confirm');await loading;
    assert.equal(h.app.state.projectFile.save_token,'loaded');
    h.app.setRequest(async(path,options)=>{assert.equal(path,'/api/project/save');assert.equal(JSON.parse(options.body).save_token,'loaded');return {cancelled:true};});
    await h.app.saveProject(false);
  });
  await check('A browser-imported project cannot grant a writable target', async h => {
    await h.loadAccepted();assert.equal(h.app.state.projectFile.save_token,undefined);let requested=false;
    h.app.setRequest(async(path,options)=>{requested=true;assert.equal(path,'/api/project/save-as');assert.equal(JSON.parse(options.body).save_token,undefined);return{cancelled:true};});await h.app.saveProject();
    assert.equal(requested,true);assert.equal(h.app.state.projectFile.save_token,undefined);
  });
  await check('Project file uploads require Save As and use only the current project capability', async h => {
    await h.app.uploadProjectFiles([{name:'scope.pdf',size:4}]);
    assert.match(h.byId('app-message').textContent,/There is no saved project.*Save.*project folder/);
    h.app.state.projectFile={name:'saved.cf.json',path:'C:/estimates/saved.cf.json',save_token:'opaque-project'};
    const calls=[];h.app.setRequest(async(path,options)=>{calls.push({path,body:JSON.parse(options.body)});return {saved:true,filename:calls.length===1?'scope.pdf':'scope (1).pdf',path:'C:/estimates/scope.pdf'};});
    await h.app.uploadProjectFiles([{name:'scope.pdf',size:4},{name:'scope.pdf',size:4}]);
    assert.deepEqual(calls.map(call=>call.path),['/api/project/attachment','/api/project/attachment']);
    assert.ok(calls.every(call=>call.body.project_token==='opaque-project'&&call.body.content_base64==='QUFBQQ=='));
    assert.match(h.byId('project-attachment-status').textContent,/2 files saved.*scope\.pdf.*scope \(1\)\.pdf/);
    assert.match(h.byId('app-message').textContent,/2 files saved to the project folder/);
    assert.equal(h.app.state.projectFile.save_token,'opaque-project');
  });
  await check('Project icon opens its picker only for a saved project and preserves drafts', async h => {
    const before = h.snapshot(), button = h.byId('project-attachment-zone'), input = h.byId('project-attachment-input');
    await button.emit('click',{}); assert.notEqual(input.clicked,true);
    assert.match(h.byId('project-attachment-status').textContent,/There is no saved project.*Save/);
    h.app.state.projectFile = {name:'saved.cf.json',save_token:'opaque-project'};
    await button.emit('click',{}); assert.equal(input.clicked,true);
    input.clicked = false; h.app.state.projectBusy = true;
    await button.emit('click',{}); assert.equal(input.clicked,false);
    assert.equal(h.calls.length,0); assert.deepEqual(h.snapshot(),before);
  });
  await check('Project icon drag/drop uses the saved capability, announces progress and ignores busy drops', async h => {
    h.app.state.projectFile = {name:'saved.cf.json',save_token:'opaque-project'};
    const before = h.snapshot(), pending = deferred(), requests = [];
    h.app.setRequest((pathname,options) => { requests.push({pathname,body:JSON.parse(options.body)}); return pending.promise; });
    const button = h.byId('project-attachment-zone'), input = h.byId('project-attachment-input');
    let prevented = 0; const event = {preventDefault(){prevented++;},dataTransfer:{files:[{name:'drawing.pdf',size:4}]}};
    await button.emit('dragover',event); assert.ok(button.classList.contains('is-dragover'));
    await button.emit('drop',event); await flush();
    assert.ok(!button.classList.contains('is-dragover')); assert.equal(prevented,2);
    assert.equal(requests.length,1); assert.equal(requests[0].pathname,'/api/project/attachment');
    assert.equal(requests[0].body.project_token,'opaque-project'); assert.equal(requests[0].body.filename,'drawing.pdf');
    assert.equal(requests[0].body.content_base64,'QUFBQQ==');
    assert.equal(button.disabled,true); assert.equal(button.getAttribute('aria-busy'),'true'); assert.equal(input.disabled,true);
    assert.match(h.byId('project-attachment-status').textContent,/Saving 1 of 1: drawing.pdf/);
    await button.emit('dragover',event); assert.ok(!button.classList.contains('is-dragover'));
    await button.emit('drop',event); await flush(); assert.equal(requests.length,1);
    pending.resolve({saved:true,filename:'drawing.pdf'}); await flush();
    assert.equal(button.disabled,false); assert.equal(input.disabled,false); assert.equal(button.getAttribute('aria-busy'),'false');
    assert.match(h.byId('project-attachment-status').textContent,/1 file saved.*drawing.pdf/);
    assert.deepEqual(h.snapshot(),before);
  });
  await check('Project file upload validates size before any write and reports partial batches', async h => {
    h.app.state.projectFile={name:'saved.cf.json',save_token:'opaque-project'};let calls=0;
    h.app.setRequest(async()=>{calls++;if(calls===2)throw new Error('Folder is read only');return {saved:true,filename:'first.txt'};});
    await h.app.uploadProjectFiles([{name:'first.txt',size:1},{name:'second.txt',size:1}]);
    assert.equal(calls,2);assert.match(h.byId('app-message').textContent,/1 file was saved before the upload stopped.*Folder is read only/);
    calls=0;await h.app.uploadProjectFiles([{name:'large.bin',size:16*1024*1024+1}]);assert.equal(calls,0);assert.match(h.byId('app-message').textContent,/16 MB or smaller/);
  });
  await check('Starting a new project clears the previous Save target', async h => {
    h.app.state.projectFile={name:'old.cf.json',save_token:'old'};h.app.state.initialized=true;
    const creating=h.app.newQuote();await flush();await h.byId('discard-dialog').close('confirm');await creating;
    assert.equal(h.app.state.projectFile,null);let path;h.app.setRequest(async(value)=>{path=value;return{cancelled:true};});await h.app.saveProject();assert.equal(path,'/api/project/save-as');
  });
  await check('Project pricing changes are validated without changing shared rates and are included by Save Project', async h => {
    h.app.switchPricingScope('project');h.app.state.draft.rates.frozen.price=42.75;
    const shared=copy(h.app.state.configuration),library=copy(h.app.state.libraryDraft),paths=[];let saved;
    h.app.setRequest(async(path,options)=>{paths.push(path);const body=JSON.parse(options.body);
      if(path==='/api/configuration/preview')return {configuration:body.configuration,fields:copy(h.app.state.fields)};
      assert.equal(path,'/api/project/save-as');saved=body;return {cancelled:false,file:{name:'saved.cf.json',path:'C:/estimates/saved.cf.json'},project:{...project(),estimate:body.estimate,calculators:body.calculators}};
    });
    await h.app.saveProject();assert.deepEqual(paths,['/api/configuration/preview','/api/project/save-as']);assert.equal(saved.estimate.configuration.rates.frozen.price,42.75);
    assert.deepEqual(copy(h.app.state.configuration),shared);assert.deepEqual(copy(h.app.state.libraryDraft),library);assert.equal(h.app.state.dirty,false);
  });
  await check('Saving pending project pricing refreshes visible totals with the saved prices', async h => {
    h.app.switchPricingScope('project');h.app.state.draft.rates.frozen.price=42.123456789;
    h.app.state.result={summary:{total:111}};const timers=[];let calculated;
    h.context.setTimeout=(callback,delay)=>{if(delay!==5000)timers.push(callback);return timers.length;};
    h.app.setRequest(async(path,options)=>{
      const body=JSON.parse(options.body);
      if(path==='/api/configuration/preview')return {configuration:body.configuration,fields:copy(h.app.state.fields)};
      if(path==='/api/calculate'){calculated=body;return {summary:{total:987.65},cells:{},materials:[],errors:{},labour:[]};}
      assert.equal(path,'/api/project/save-as');return {cancelled:false,file:{name:'saved.cf.json',path:'C:/estimates/saved.cf.json',save_token:'saved'},project:{...project(),estimate:body.estimate,calculators:body.calculators}};
    });
    await h.app.saveProject();assert.equal(h.app.state.result,null);assert.match(h.byId('calculation-status').textContent,/Calculating/);
    assert.ok(timers.length);timers.at(-1)();await flush();
    assert.equal(calculated.configuration.rates.frozen.price,42.123456789);assert.equal(h.app.state.result.summary.total,987.65);
    assert.equal(h.byId('sum-total').textContent,'$987.65');assert.equal(h.app.state.dirty,false);
  });
  await check('New estimate follows newly saved shared library and Save Project does not restore stale prices', async h => {
    h.app.state.quote=null;h.app.state.quoteConfiguration=null;h.app.state.projectPricingDraft=copy(h.app.state.configuration);
    h.app.state.draft=copy(h.app.state.configuration);h.app.state.draft.rates.local.price=99;h.app.state.libraryDraft=h.app.state.draft;
    const next=copy(h.app.state.draft);let saved;
    h.app.setRequest(async(path,options)=>{
      if(path==='/api/configuration')return next;
      if(path==='/api/bootstrap')return {configuration:next,fields:copy(h.app.state.currentFields)};
      assert.equal(path,'/api/project/save-as');saved=JSON.parse(options.body);return {cancelled:true};
    });
    await h.app.savePricing();assert.equal(h.app.state.projectPricingDraft.rates.local.price,99);
    await h.app.saveProject();assert.equal(saved.estimate.configuration.rates.local.price,99);
  });
  await check('Invalid estimate edits arriving during pricing preview prevent Save As and stay visible', async h => {
    h.app.switchPricingScope('project');h.app.state.draft.rates.frozen.price=123;
    const pending=deferred();let calls=0;h.app.setRequest(()=>{calls++;return pending.promise;});
    const saving=h.app.saveProject();await flush();h.app.state.inputRevision++;h.app.state.inputErrors.set('B15','Whole number required');h.app.state.inputDrafts.set('B15','1.5');
    pending.resolve({configuration:copy(h.app.state.draft),fields:copy(h.app.state.fields)});await saving;
    assert.equal(calls,1);assert.equal(h.app.state.inputDrafts.get('B15'),'1.5');assert.match(h.byId('app-message').textContent,/Whole number/);
  });
  await check('Scope switching retains both unsaved pricing drafts without applying either to the other', async h => {
    const library=h.app.state.draft;h.app.switchPricingScope('project');const local=h.app.state.draft;local.rates.frozen.price=345;
    h.app.switchPricingScope('library');assert.equal(h.app.state.draft,library);h.app.switchPricingScope('project');assert.equal(h.app.state.draft,local);
    assert.equal(h.app.state.quoteConfiguration.rates.frozen.price,17.12345);assert.equal(h.app.state.configuration.rates.local.price,12);
  });
  await check('Late shared pricing save updates only its own scope after a project editor is opened', async h => {
    h.app.state.libraryDraft=h.app.state.draft;const pending=deferred();const draft=copy(h.app.state.draft);
    h.app.setRequest(path=>path==='/api/configuration'?pending.promise:Promise.resolve({configuration:draft,fields:copy(h.app.state.currentFields)}));
    const saving=h.app.savePricing();h.app.switchPricingScope('project');const local=h.app.state.draft;local.rates.frozen.price=76;
    pending.resolve(draft);await saving;assert.equal(h.app.state.draft,local);assert.equal(h.app.state.draft.rates.frozen.price,76);assert.equal(h.app.state.pricingScope,'project');
  });
  await check('Switching to unchanged project prices during a shared save follows the new baseline', async h => {
    h.app.state.quote=null;h.app.state.quoteConfiguration=null;h.app.state.projectPricingDraft=copy(h.app.state.configuration);
    h.app.state.draft=copy(h.app.state.configuration);h.app.state.draft.rates.local.price=111;h.app.state.libraryDraft=h.app.state.draft;
    const next=copy(h.app.state.draft),pending=deferred();
    h.app.setRequest(path=>path==='/api/configuration'?pending.promise:Promise.resolve({configuration:next,fields:copy(h.app.state.currentFields)}));
    const saving=h.app.savePricing();h.app.switchPricingScope('project');assert.equal(h.app.state.draft.rates.local.price,12);
    pending.resolve(next);await saving;assert.equal(h.app.state.draft,h.app.state.projectPricingDraft);assert.equal(h.app.state.draft.rates.local.price,111);assert.equal(h.app.projectPricingChanged(),false);
  });
  await check('Save As failure retains estimate and calculator edits for retry', async h => {
    h.app.setRequest(async()=>{throw new Error('Folder is read only');});await h.app.saveProject();
    assert.equal(h.app.state.dirty,true);assert.equal(h.calc.dirty(h.calc.current()),true);assert.equal(h.app.state.projectFile,null);assert.equal(h.app.state.projectBusy,false);assert.match(h.byId('app-message').textContent,/Folder is read only/);
  });
  await check('Folder library loads the selected opaque file and restores the entire project', async h => {
    const paths=[];h.app.setRequest(async(path,options)=>{paths.push(path);if(path==='/api/projects?compact=1')return {folder:'C:/estimates',files:[{id:'opaque',name:'project.cf.json',title:'Project',modified_at:'2026-09-16T00:00:00Z'}],errors:[]};assert.equal(JSON.parse(options.body).id,'opaque');return {...project(),file:{name:'project.cf.json'}};});
    await h.app.loadProjects();assert.match(h.byId('project-folder').textContent,/C:\/estimates/);assert.equal(h.byId('project-list').children.length,1);
    const opening=h.app.openProjectFile({id:'opaque',name:'project.cf.json'},h.element('button'));await flush();await h.byId('discard-dialog').close('confirm');await opening;
    assert.deepEqual(paths,['/api/projects?compact=1','/api/projects/load']);assert.equal(h.app.state.dirty,false);assert.equal(h.calc.state.entries.size,3);
  });
  await check('Persistent project status reflects saved path, file time and calculator-only edits', async h => {
    h.app.state.dirty=false;h.app.state.projectPricingDraft=copy(h.app.state.quoteConfiguration);
    h.app.state.projectFile={name:'Quote.cf.json',path:'C:/Estimates/Client/Quote.cf.json',modified_at:'2026-09-17T01:23:00Z'};
    h.bridgeApi.markProjectSaved(h.bridgeApi.projectSnapshot());h.app.updateProjectStatus();
    assert.equal(h.byId('project-save-state').textContent,'Saved project');assert.equal(h.byId('project-file-location').textContent,'C:/Estimates/Client/Quote.cf.json');
    assert.match(h.byId('project-last-saved').textContent,/File saved/);assert.match(h.byId('project-pricing-source').textContent,/project snapshot/);
    h.calc.setInput(h.calc.current(),'CALCULATOR','A9','Changed calculator');
    assert.equal(h.byId('project-save-state').textContent,'Unsaved changes');
  });
  await check('Main input and output tabs retain independent selection, keyboard bounds and original controls', async h => {
    const sounds=[];
    h.context.window.CeasefireButtonSounds={navigationOpened:kind=>sounds.push(kind)};
    const inputContainers=['input-sections','post-material-input-sections','adjustment-sections'].map(h.byId);
    const outputKeys=['material-breakdown','labour-breakdown','firestopping-schedule','firestopping-breakdown'];
    const outputs=outputKeys.map(key=>{const panel=h.byId(`main-panel-${key}`);panel.id=`main-panel-${key}`;panel.dataset.mainSection=key;panel.dataset.mainSectionTitle=key;return panel;});
    const materials=h.byId('main-panel-materials');materials.id='main-panel-materials';materials.dataset.mainSection='materials';
    h.app.state.fields=[['B2','Access'],['D2','Teams'],['D7','Masking teams'],['B9','Masking'],['B26','Global'],['E26','Addition'],['A50','Other']].map(([cell,label])=>({cell,label,type:cell==='D7'?'select':'number',options:cell==='D7'?['N/A','1']:undefined}));
    h.app.state.inputs={D7:'1',B2:12.34567891,B9:0.1,E26:98.7654321};
    h.app.state.inputDrafts.set('B2','12.34567891');h.app.state.inputErrors.set('A50','Existing validation error');
    const inputCards=()=>[...inputContainers.flatMap(container=>container.children),materials];
    const visibleInputs=()=>inputCards().filter(card=>!card.hidden).map(card=>card.dataset.mainSection);
    const visibleOutputs=()=>outputs.filter(panel=>!panel.hidden).map(panel=>panel.dataset.mainSection);
    const tabs=id=>h.byId(id).children,keys=id=>tabs(id).map(tab=>tab.dataset.mainSectionTab);
    h.app.renderInputs();const before=h.snapshot(),requests=h.calls.length,errors=[...h.app.state.inputErrors],drafts=[...h.app.state.inputDrafts];
    assert.deepEqual(keys('main-section-tabs'),['access-travel','teams-crews','materials','masking-cleaning','additions','other-inputs']);
    assert.deepEqual(keys('main-output-tabs'),outputKeys);assert.deepEqual(visibleInputs(),['access-travel']);assert.deepEqual(visibleOutputs(),['material-breakdown']);
    h.app.selectMainSection('additions');const additions=inputCards().find(card=>card.dataset.mainSection==='additions');
    const fields=additions.children[1],controls=[...fields.children];
    for(const key of outputKeys){h.app.selectMainSection(key);assert.deepEqual(visibleInputs(),['additions']);assert.deepEqual(visibleOutputs(),[key]);assert.equal(h.app.state.mainSection,'additions');assert.equal(h.app.state.mainOutputSection,key);assert.deepEqual(fields.children,controls);}
    h.app.selectMainSection('teams-crews');assert.deepEqual(visibleOutputs(),['firestopping-breakdown']);
    assert.deepEqual(sounds,[],'Rendering the main estimate and programmatic navigation stay silent');
    const press=async(tab,key)=>{let prevented=false;await tab.emit('keydown',{key,preventDefault(){prevented=true;}});assert.equal(prevented,true);};
    await press(tabs('main-section-tabs')[0],'End');assert.equal(h.context.document.activeElement.dataset.mainSectionTab,'other-inputs');assert.deepEqual(visibleOutputs(),['firestopping-breakdown']);
    await press(tabs('main-section-tabs').at(-1),'ArrowRight');assert.equal(h.context.document.activeElement.dataset.mainSectionTab,'access-travel');
    await press(tabs('main-output-tabs')[0],'End');assert.equal(h.context.document.activeElement.dataset.mainSectionTab,'firestopping-breakdown');assert.deepEqual(visibleInputs(),['access-travel']);
    await press(tabs('main-output-tabs').at(-1),'ArrowRight');assert.equal(h.context.document.activeElement.dataset.mainSectionTab,'material-breakdown');
    await press(tabs('main-output-tabs')[0],'ArrowLeft');assert.equal(h.context.document.activeElement.dataset.mainSectionTab,'firestopping-breakdown');
    await press(tabs('main-output-tabs').at(-1),'Home');assert.equal(h.context.document.activeElement.dataset.mainSectionTab,'material-breakdown');
    await press(tabs('main-output-tabs')[0],'Home');
    await tabs('main-output-tabs')[0].emit('click');
    await tabs('main-section-tabs')[0].emit('click');
    assert.deepEqual(sounds,Array(5).fill('cardTab'),'Only the five selections that changed a tab play');
    for(const id of ['main-section-tabs','main-output-tabs'])assert.equal(tabs(id).filter(tab=>tab.tabIndex===0&&tab.getAttribute('aria-selected')==='true').length,1);
    for(const panel of [...inputCards(),...outputs])assert.equal(panel.getAttribute('aria-labelledby'),`main-tab-${panel.dataset.mainSection}`);
    h.app.selectMainSection('unknown-section');assert.deepEqual(visibleInputs(),['access-travel']);assert.deepEqual(visibleOutputs(),['material-breakdown']);
    assert.deepEqual(h.snapshot(),before,'Tab navigation preserves project, prices, calculator drafts and exact precision');assert.equal(h.calls.length,requests,'Tab navigation makes no requests');
    assert.deepEqual([...h.app.state.inputErrors],errors);assert.deepEqual([...h.app.state.inputDrafts],drafts);
  });
  await check('Main tabs retain current selection and exact inputs across conditional masking rebuilds', async h => {
    const containers=['input-sections','post-material-input-sections','adjustment-sections'].map(h.byId);
    h.app.state.fields=[['B2','Access'],['D2','Teams'],['D7','Masking teams'],['B9','Masking percentage'],['B26','Global'],['E26','Addition'],['A50','Other']].map(([cell,label])=>({cell,label,type:cell==='D7'?'select':'number',options:cell==='D7'?['N/A','1']:undefined}));
    h.app.state.inputs={D7:'1',B2:12.34567,B9:0.1,E26:98.76543};
    const cards=()=>containers.flatMap(container=>container.children).filter(card=>card.dataset?.inputSection);
    const visible=()=>cards().filter(card=>!card.hidden).map(card=>card.dataset.inputSection);
    const output=h.byId('main-panel-material-breakdown');output.id='main-panel-material-breakdown';output.dataset.mainSection='material-breakdown';output.dataset.mainSectionTitle='Material Breakdown';
    h.app.renderInputs();h.app.selectMainSection('additions');h.app.selectMainSection('material-breakdown');const original=copy(h.app.state.inputs);
    assert.deepEqual(visible(),['additions']);
    h.app.state.inputs.D7='N/A';h.app.renderInputs();assert.deepEqual(visible(),['additions']);
    assert.ok(!cards().some(card=>card.dataset.inputSection==='masking-cleaning'));
    h.app.state.fields.reverse();h.app.state.inputs.D7='1';h.app.renderInputs();assert.deepEqual(visible(),['additions']);
    assert.deepEqual(copy(h.app.state.inputs),original,'Tab rendering cannot change estimate inputs or precision');
    h.app.selectMainSection('masking-cleaning');h.app.state.inputs.D7='N/A';h.app.renderInputs();
    assert.deepEqual(visible(),['access-travel'],'Removing the selected conditional tab falls back to the first available section');
    h.app.state.inputs.D7='1';h.app.renderInputs();assert.deepEqual(visible(),['access-travel']);
    h.app.selectMainSection('masking-cleaning');assert.deepEqual(visible(),['masking-cleaning']);assert.deepEqual(copy(h.app.state.inputs),original);
    h.app.selectMainSection('other-inputs');h.app.state.fields=h.app.state.fields.filter(field=>field.cell!=='A50');h.app.renderInputs();
    assert.deepEqual(visible(),['access-travel']);assert.equal(h.app.state.mainOutputSection,'material-breakdown');assert.equal(output.hidden,false);
    assert.deepEqual(copy(h.app.state.inputs),original,'Conditional tab removal preserves inputs and the selected lower output');
  });
  await check('Header project name keeps authoritative file title through dirty and busy state and shows Projects on New', async h => {
    const title='CF-7000 <saved quote> & Client';h.app.state.projectFile={title,name:'private-filename.cf.json',path:'C:/Private/Folder/private-filename.cf.json'};
    const before=h.snapshot();h.app.updateProjectStatus();const name=h.byId('header-project-name');
    assert.equal(name.textContent,title);assert.equal(name.title,title);assert.ok(!name.hidden);assert.deepEqual(h.snapshot(),before);
    h.byId('client').value='Later unsaved client';h.app.state.dirty=true;h.app.state.projectBusy=true;h.app.updateProjectStatus();
    assert.equal(name.textContent,title);assert.equal(h.byId('project-save-state').textContent,'Working…');
    h.app.state.projectBusy=false;h.app.state.projectFile=null;h.app.updateProjectStatus();assert.equal(name.textContent,'Projects');assert.equal(name.title,'Projects');assert.ok(!name.hidden);
    await h.loadAccepted();assert.equal(name.textContent,project().estimate.title);assert.equal(name.title,project().estimate.title);assert.ok(!name.hidden);
    assert.notEqual(name.textContent,projectFilename,'Imported project title comes from validated contents rather than its filename');
  });
  await check('Header shortcut opens the current details immediately and leaves a dirty editor in place', async h => {
    let opened=0;h.context.window.CeasefireProjectPane={showHeaderDetails:()=>{opened++;}};
    h.app.state.projectFile={title:'Saved A',save_token:'saved-a'};h.app.state.currentView='pricing';h.app.state.pricingDirty=true;
    const before=h.snapshot();
    h.app.openHeaderProjectDetails();
    assert.equal(opened,1);assert.equal(h.app.state.currentView,'pricing');assert.deepEqual(h.snapshot(),before);
    assert.ok(!h.byId('discard-dialog').open);
    h.app.state.projectBusy=true;await h.app.openHeaderProjectDetails();assert.equal(opened,1);
    h.app.state.projectBusy=false;h.app.state.projectFile=null;
    h.app.state.libraryKind='pricing';h.app.state.pricingScope='library';h.app.state.draft={...h.app.state.configuration,notes:'Unsaved edit'};
    const navigation=h.app.openHeaderProjectDetails();await flush();
    assert.equal(h.byId('discard-dialog').open,true);await h.byId('discard-dialog').close('cancel');
    await navigation;assert.equal(opened,1);assert.equal(h.app.state.currentView,'pricing');
  });
  await check('Project status includes project pricing edits but excludes shared library edits', async h => {
    h.app.state.dirty=false;h.app.state.projectFile={name:'saved.cf.json'};h.app.state.projectPricingDraft=copy(h.app.state.quoteConfiguration);
    h.bridgeApi.markProjectSaved(h.bridgeApi.projectSnapshot());h.app.updateProjectStatus();
    assert.equal(h.byId('project-save-state').textContent,'Saved project');
    h.app.switchPricingScope('project');h.app.state.draft.rates.frozen.price=200;h.app.updateProjectStatus();
    assert.equal(h.byId('project-save-state').textContent,'Unsaved changes');
    h.app.state.draft.rates.frozen.price=17.12345;h.app.updateProjectStatus();
    assert.equal(h.byId('project-save-state').textContent,'Saved project');
  });
  await check('Folder search retains relative-path matching without showing file paths in project rows', async h => {
    const calls=[];h.byId('project-search').value='Client & north';h.byId('project-sort').value='name_asc';
    h.app.setRequest(async path=>{calls.push(path);return {folder:'C:/Estimates',files:[{id:'nested',name:'Quote.cf.json',relative_path:'Client/north/Quote.cf.json',title:'Quote',modified_at:'2026-09-17T00:00:00Z'}],total:500,matched:120,offset:100,errors:[],scan_pending:true,scanned_entries:2000};});
    await h.app.loadProjects();
    assert.equal(calls[0],'/api/projects?compact=1&search=Client%20%26%20north&sort=name_asc');
    const details=projectCards(h)[0].children[0];
    assert.equal(details.children.length,2);
    assert.ok(details.children.every(child=>!child.textContent.includes('Client/north/Quote.cf.json')));
    assert.match(h.byId('project-list-status').textContent,/120 matching projects/);assert.equal(h.byId('project-continue').hidden,false);
    assert.equal(projectPageControl(h, 'Page').disabled,true);
  });
  await check('Browse files remains an explicit action and opens files through opaque project requests', async h => {
    const calls=[];
    h.app.setRequest(async(path,options)=>{
      const body=options?.body?JSON.parse(options.body):null;calls.push({path,body});
      if(path==='/api/projects?compact=1')return {folder:'C:/Estimates',files:[{id:'opaque-project',name:'Quote.cf.json',title:'Quote files',modified_at:'2026-09-17T00:00:00Z'}],total:1,matched:1,errors:[]};
      if(path==='/api/projects/files'&&body.relative_path==='')return {project:{id:'opaque-project',name:'Quote.cf.json',title:'Quote files'},relative_path:'',entries:[{type:'folder',name:'Photos',relative_path:'Photos'},{type:'file',name:'Quote.cf.json',relative_path:'Quote.cf.json',size:2048,modified_at:'2026-09-17T00:00:00Z'}],errors:[]};
      if(path==='/api/projects/files')return {project:{id:'opaque-project',name:'Quote.cf.json',title:'Quote files'},relative_path:'Photos',entries:[{type:'file',name:'site.jpg',relative_path:'Photos/site.jpg',size:512,modified_at:'2026-09-18T00:00:00Z'}],errors:[]};
      if(path==='/api/projects/open-file')return {opened:true,name:'site.jpg',relative_path:'Photos/site.jpg'};
      throw new Error(`Unexpected ${path}`);
    });
    await h.app.loadProjects();const row=projectCards(h)[0],title=row.children[0].children[0].children[0];
    assert.equal(projectPart(row,'project-load-button').textContent,'Load');
    assert.equal(title.textContent,'Quote files');assert.equal(title.getAttribute('aria-label'),'Project details for Quote files');
    await projectActions(row).find(button=>button.textContent==='Browse files').emit('click');
    assert.equal(h.byId('project-list-card').hidden,true);assert.equal(h.byId('project-browser').hidden,false);assert.equal(h.byId('project-browser-list').children.length,2);
    await h.byId('project-browser-list').children[0].emit('click');assert.equal(h.app.state.projectBrowserPath,'Photos');
    const file=h.byId('project-browser-list').children[0];assert.equal(file.children[1].textContent,'site.jpg');await file.emit('click');
    assert.deepEqual(calls.map(call=>call.path),['/api/projects?compact=1','/api/projects/files','/api/projects/files','/api/projects/open-file']);
    assert.deepEqual(calls.at(-1).body,{id:'opaque-project',relative_path:'Photos/site.jpg'});assert.match(h.byId('project-browser-message').textContent,/default application/);
    await h.byId('refresh-quotes').emit('click');assert.equal(calls.at(-1).path,'/api/projects/files');assert.equal(calls.at(-1).body.relative_path,'Photos');
    await h.byId('project-browser-close').emit('click');assert.equal(h.byId('project-browser').hidden,true);assert.equal(h.byId('project-list-card').hidden,false);
  });
  for (const control of ['estimate row','menu']) await check(`Load from ${control} loads a saved Project without choosing an Estimate or opening its file browser`, async h => {
    const file={id:'opaque-project',name:'Project.cf.json',title:'Saved Project',path:'C:/Estimates/Project.cf.json',save_token:'receipt',modified_at:'2026-09-17T00:00:00Z'},calls=[];
    h.app.state.currentView='quotes';h.app.state.projectCards=[file];h.app.renderProjectList();
    h.app.setRequest(async(path,options)=>{calls.push({path,body:options?.body?JSON.parse(options.body):null});return path==='/api/projects/load'?{...project(),file}:{files:[file],total:1,matched:1,errors:[]};});
    const row=projectCards(h)[0],actions=projectActions(row);
    assert.notEqual(actions.find(button=>button.textContent==='Open').disabled,true);
    assert.equal(actions.find(button=>button.textContent==='Edit').disabled,true);
    const button=control==='estimate row'?projectPart(row,'project-load-button'):actions.find(button=>button.textContent==='Load');
    const opening=button.emit('click');await flush();assert.equal(h.byId('discard-dialog').open,true);await h.byId('discard-dialog').close('confirm');await opening;await flush();
    assert.deepEqual(calls[0],{path:'/api/projects/load',body:{id:'opaque-project'}});
    assert.ok(calls.every(call=>!call.path.includes('/files')));assert.equal(h.app.state.currentView,'quotes');
    assert.equal(h.app.state.projectFile.path,file.path);assert.equal(h.app.state.projectFile.save_token,file.save_token);
    assert.equal(h.byId('measurements').value,'Imported notes');assert.equal(h.app.state.dirty,false);
    assert.equal(h.byId('header-project-name').textContent,'Imported project');
  });
  for (const control of ['Project name','Open']) await check(`${control} opens metadata without loading or changing current pricing identity`,async h=>{
    const file={id:'other-project',title:'Another Project'},loaded={title:'Loaded Project',path:'C:/Loaded.cf.json'};
    h.app.state.projectFile=loaded;h.app.state.projectCards=[file];h.app.renderProjectList();h.app.updateProjectStatus();
    let opened;h.context.window.CeasefireProjectPane={open:async selected=>{opened=selected;}};let reads=0;h.app.setRequest(async()=>{reads++;});
    const before=h.snapshot(),card=projectCards(h)[0];
    await (control==='Open'?projectActions(card).find(button=>button.textContent==='Open'):projectPart(card,'project-title-button')).emit('click');
    assert.equal(opened,file);assert.equal(reads,0);assert.deepEqual(h.snapshot(),before);assert.equal(h.byId('header-project-name').textContent,'Loaded Project');
  });
  await check('Legacy project opens with current pricing, switches back to its own prices, and retains both sources when saved',async h=>{
    const legacy=project();delete legacy.estimate.pricing_selection;
    h.app.setRequest(async()=>legacy);await h.loadAccepted();
    const toggle=h.byId('use-current-pricing');
    assert.equal(toggle.getAttribute('aria-checked'),'true');
    assert.equal(h.byId('project-pricing-state').textContent,'ON');
    assert.equal(h.app.state.quoteConfiguration,null);
    assert.deepEqual(copy(h.app.state.savedProjectPricing),legacy.estimate.configuration);
    const timers=[];
    h.context.setTimeout=(callback,delay)=>{if(delay!==5000)timers.push(callback);return timers.length;};
    let saved;
    h.app.setRequest(async(path,options)=>{
      const body=JSON.parse(options.body);
      if(path==='/api/configuration/preview')return {configuration:body.configuration,fields:legacy.fields};
      if(path==='/api/calculate')return {summary:{total:Object.values(body.configuration.rates)[0].price},cells:{},materials:[],errors:{},labour:[]};
      saved=body;return {cancelled:false,file:{name:'saved.cf.json',path:'C:/saved.cf.json'},project:{...legacy,estimate:saved.estimate,calculators:saved.calculators}};
    });
    await h.app.useCurrentPricing();timers.at(-1)();await flush();
    assert.equal(toggle.getAttribute('aria-checked'),'false');
    assert.equal(h.byId('project-pricing-state').textContent,'OFF');
    assert.equal(h.app.state.result.summary.total,98.76543);
    await h.app.saveProject();assert.equal(saved.estimate.pricing_selection.source,'project');
    await h.app.useCurrentPricing();timers.at(-1)();await flush();
    assert.equal(toggle.getAttribute('aria-checked'),'true');
    assert.equal(h.app.state.result.summary.total,12);
    assert.equal(h.byId('project-pricing-state').textContent,'ON');
    await h.app.saveProject();assert.equal(saved.estimate.pricing_selection.source,'current');
    assert.deepEqual(saved.estimate.pricing_selection.project_configuration,legacy.estimate.configuration);
    assert.equal(h.app.state.configuration.rates.local.price,12);
  });
  await check('Late pricing preview cannot alter a replacement Project or discard edited project prices',async h=>{
    h.app.switchPricingScope('project');h.app.state.draft.rates.frozen.price=777;
    await h.app.useCurrentPricing();assert.equal(h.app.state.draft.rates.frozen.price,777);
    const pending=deferred();h.app.setRequest(()=>pending.promise);
    const using=h.app.useCurrentPricing();await flush();
    h.app.state.projectFile={title:'Replacement Project',path:'C:/Replacement.cf.json'};h.app.state.quoteContext++;
    h.app.updateProjectStatus();const before=h.snapshot();pending.resolve({fields:[]});await using;
    assert.deepEqual(h.snapshot(),before);assert.equal(h.byId('header-project-name').textContent,'Replacement Project');
  });
  await check('Late folder search cannot replace a newer search result', async h => {
    const pending=deferred();let count=0;h.app.setRequest(()=>++count===1?pending.promise:Promise.resolve({files:[],folder:'New folder',total:0,matched:0,errors:[]}));
    const first=h.app.loadProjects();h.byId('project-search').value='new';await h.app.loadProjects();
    pending.resolve({folder:'Old folder',files:[],errors:[]});await first;assert.equal(h.byId('project-folder').textContent,'New folder');
    assert.equal(h.app.state.projectCards.length,0);assert.equal(h.byId('project-list').children.length,1);
  });
  await check('Saved projects view has no request or control for older estimate-only records', async h => {
    const calls=[];h.app.setRequest(async path=>{calls.push(path);return {files:[],errors:[]};});h.app.showView('quotes');await flush();
    assert.deepEqual(calls,['/api/projects?compact=1']);const html=fs.readFileSync('static/index.html','utf8');
    assert.ok(!html.includes('Older estimate-only saves'));assert.ok(!html.includes('id="quote-list"'));
  });
  await check('Leaving Projects clears a superseded scan busy indicator', async h => {
    const pending=deferred();h.app.setRequest(()=>pending.promise);
    const loading=h.app.loadProjects();assert.equal(h.byId('project-list').getAttribute('aria-busy'),'true');
    h.app.showView('home');assert.equal(h.byId('project-list').getAttribute('aria-busy'),'false');
    pending.resolve({files:[],errors:[]});await loading;
    assert.equal(h.byId('project-list').getAttribute('aria-busy'),'false');
  });
  await check('Project list fetches all matching server pages', async h => {
    const paths=[];h.app.setRequest(async path=>{paths.push(path);return {folder:'C:/estimates',files:[{id:paths.length===1?'first':'second',name:'Quote.cf.json',project_status:paths.length===1?'New':'Quote',modified_at:'2026-09-17T00:00:00Z'}],total:2,matched:2,scan_pending:false,errors:[]};});
    await h.app.loadProjects();assert.deepEqual(paths,['/api/projects?compact=1','/api/projects?compact=1&offset=1']);
    assert.equal(h.app.state.projectCards.length,2);
    assert.equal(projectCards(h).length,2);
    assert.deepEqual(h.app.state.projectCards.map(file=>file.project_status),['New','Quote']);
    assert.match(h.byId('project-list-status').textContent,/2 matching projects/);
  });
  await check('Project footer pages the full sorted result and filters hidden stages before slicing', async h => {
    const files = Array.from({length: 52}, (_, i) => ({
      id: String(i + 1), title: 'Project ' + (i + 1), project_status: i < 37 ? 'New' : 'Won',
      modified_at: '2026-09-17T00:00:00Z'
    }));
    const requests = [];
    h.app.setRequest(async url => {
      requests.push(url);
      return {files: url.endsWith('offset=15') ? files.slice(15) : files.slice(0, 15), matched:files.length, total:files.length};
    });
    await h.app.loadProjects();
    assert.equal(projectPageControl(h, 'Items per page').value, '50');
    assert.equal(projectCards(h).length, 50);
    assert.equal(projectPageControl(h, 'Page').options.length, 2);
    let page = projectPageControl(h, 'Page');
    page.value = '2'; await page.emit('change');
    assert.deepEqual(projectCards(h).map(card => card.dataset.projectId), files.slice(50).map(file => file.id));
    const size = projectPageControl(h, 'Items per page');
    size.value = '25'; await size.emit('change');
    assert.equal(projectPageControl(h, 'Page').value, '1');
    assert.equal(projectCards(h).length, 25);
    page = projectPageControl(h, 'Page');
    page.value = '3'; await page.emit('change');
    const views = h.byId('project-view-picker').children[0].children[1].children[1];
    await views.children.find(button => button.value === 'table').emit('click');
    const table = h.byId('project-list').children[0].children[0];
    assert.deepEqual(table.children[1].children.map(row => row.dataset.projectId), ['51', '52']);
    assert.equal(projectPageControl(h, 'Page').value, '3');
    await views.children.find(button => button.value === 'kanban').emit('click');
    const hideNew = h.byId('project-columns').querySelector('.commercial-menu-options').children[0].children[0];
    hideNew.checked = false; await hideNew.emit('change');
    assert.equal(projectPageControl(h, 'Page').value, '1');
    assert.equal(projectPageControl(h, 'Items per page').value, '25');
    assert.deepEqual(projectCards(h).map(card => card.dataset.projectId), files.slice(37).map(file => file.id));
    assert.deepEqual(requests, ['/api/projects?compact=1', '/api/projects?compact=1&offset=15']);
  });
  await check('Status changes refresh only the matching current project revision and retain drafts', async h => {
    const file={id:'first',path:'C:/estimates/First.cf.json',revision:'original',project_status:'New'};
    h.app.state.projectFile=file;h.app.state.projectStatus='New';
    const before=h.snapshot();
    h.app.setRequest(async(path,options)=>{
      if(path==='/api/projects/status'){assert.deepEqual(JSON.parse(options.body),{id:'first',revision:'original',project_status:'Quote'});return {file:{...file,revision:'updated',save_token:'new-token',project_status:'Quote'}};}
      return {files:[],errors:[]};
    });
    await h.app.changeProjectStage(file,'Quote');
    assert.equal(h.app.state.projectFile.save_token,'new-token');assert.equal(h.app.state.projectStatus,'Quote');assert.deepEqual(h.snapshot(),before);
    h.app.state.projectFile={...file,revision:'older'};h.app.state.projectStatus='New';
    await h.app.changeProjectStage(file,'Quote');
    assert.equal(h.app.state.projectFile.revision,'older');assert.equal(h.app.state.projectStatus,'New');
  });
  await check('Editing an estimate name keeps the selected identity even when two names match', async h => {
    const secondId='estimate-'+'2'.repeat(32);
    h.app.state.projectEstimates.push({id:secondId,name:'Second',workspace:project()});
    const input=h.byId('project-estimate-current-name');
    input.value='  Second  ';await input.emit('input');
    h.app.updateProjectStatus();assert.equal(input.value,'  Second  ');
    await input.emit('blur');
    assert.equal(h.app.state.projectEstimates[0].name,'Second');
    assert.equal(h.app.state.activeEstimateId,'estimate-1');assert.equal(h.app.state.estimatesDirty,true);
    input.value='Late blur';await input.emit('input');
    h.app.state.projectEstimates=[{id:'estimate-1',name:'Replacement'}];
    await input.emit('blur');assert.equal(h.app.state.projectEstimates[0].name,'Replacement');
  });
  await check('Unrelated edits retain the option nodes of a 50-estimate project', async h => {
    const estimates = h.app.state.projectEstimates;
    for (let i = 2; i <= 50; i++) estimates.push({id:'estimate-' + i, name:'Option ' + i});
    h.app.updateProjectStatus();
    const select = h.byId('project-estimate-select'), options = [...select.options];
    assert.equal(options.length, 50);
    for (let i = 0; i < 10; i++) {
      h.byId('measurements').value += 'x'; h.app.updateProjectStatus();
    }
    assert.ok(options.every((option, i) => option === select.options[i]));
    estimates[49].name = 'Updated last estimate'; h.app.updateProjectStatus();
    assert.equal(select.options[49].textContent, 'Updated last estimate');
    assert.equal(select.value, h.app.state.activeEstimateId);
  });
  await check('Cancelled new-estimate naming keeps all drafts and clears its busy guard', async h => {
    const original=h.app.projectStamp();
    const naming=h.app.addProjectEstimate();await flush();
    assert.equal(h.app.state.projectBusy,true);
    await h.byId('project-estimate-dialog').close('cancel');await naming;
    assert.equal(h.app.projectStamp(),original);assert.equal(h.app.state.projectBusy,false);
  });
  await check('Unsaved project status participates in save and replacement fingerprints', async h => {
    const before=h.app.projectStamp();
    await h.app.changeCurrentProjectStage('Won');assert.equal(h.app.state.projectStatus,'Won');assert.notEqual(h.app.projectStamp(),before);
    h.app.setRequest(async(path,options)=>{const request=JSON.parse(options.body);assert.equal(request.project_status,'Won');return {cancelled:true};});
    await h.app.saveProject();assert.equal(h.app.state.projectStatus,'Won');
  });
  await check('Loaded schedule row lists survive project saving for every calculator', async h => {
    const incoming=project();
    for(const [index,id] of ids.entries()) incoming.calculators[id].schedule_rows=[9,12+index,1008];
    h.app.setRequest(async()=>incoming);await h.loadAccepted();
    for(const id of ids){
      const entry=h.calc.state.entries.get(id);assert.deepEqual(copy(entry.scheduleRows),incoming.calculators[id].schedule_rows);assert.equal(h.calc.dirty(entry),false);
      assert.deepEqual(copy(h.bridgeApi.projectSnapshot()[id].schedule_rows),incoming.calculators[id].schedule_rows);
    }
    let saved;
    h.app.setRequest(async(path,options)=>{saved=JSON.parse(options.body);return {cancelled:false,file:{name:'rows.cf.json',path:'C:/estimates/rows.cf.json',save_token:'rows'},project:{...incoming,estimate:saved.estimate,calculators:saved.calculators}};});
    await h.app.saveProject();for(const id of ids)assert.deepEqual(saved.calculators[id].schedule_rows,incoming.calculators[id].schedule_rows);
  });
  await check('Changing only schedule rows during project save remains unsaved after completion', async h => {
    const entry=h.calc.current();entry.scheduleRows=[9];entry.savedRows=JSON.stringify([9]);
    const pending=deferred();let sent;
    h.app.setRequest((path,options)=>{sent=JSON.parse(options.body);return pending.promise;});const saving=h.app.saveProject();await flush();
    entry.scheduleRows=[9,10];entry.revision++;
    pending.resolve({cancelled:false,file:{name:'rows.cf.json',path:'C:/estimates/rows.cf.json',save_token:'rows'},project:{...project(),estimate:sent.estimate,calculators:sent.calculators}});await saving;
    assert.deepEqual(sent.calculators.steel_board.schedule_rows,[9]);assert.deepEqual(copy(entry.scheduleRows),[9,10]);assert.equal(h.calc.dirty(entry),true);
    assert.match(h.byId('app-message').textContent,/Later edits are not included/);
  });
  await check('New project prepares one blank source row for all calculators without changing their settings', async h => {
    for(const [index,id] of ids.entries()){
      const entry=h.calc.state.entries.get(id)||h.addEntry(id);entry.definition.schedule={sheet:'CALCULATOR',first_row:9+index,last_row:1008+index};
      entry.definition.defaults={CALCULATOR:{[`A${9+index}`]:null},SETTINGS:{B6:0.123456789012345}};
    }
    const prepared=await h.bridgeApi.prepareDefaults();
    for(const [index,[id,entry]] of prepared.entries.entries()){
      assert.deepEqual(copy(entry.scheduleRows),[9+index]);assert.equal(entry.inputs.CALCULATOR[`A${9+index}`],null);
      assert.equal(entry.inputs.SETTINGS.B6,0.123456789012345);assert.equal(h.calc.dirty(entry),false);assert.equal(id,ids[index]);
    }
  });
  await penetrationCheck('Save As captures schedule and composer separately with frozen pricing; later composer edits remain dirty',async h=>{
    const input=h.pen.control('O');input.value='1.23456789012345';await input.emit('input');const pending=deferred();let sent;
    await h.pen.audit.addToSchedule();await flush();
    h.app.setRequest((path,options)=>{sent=JSON.parse(options.body);return pending.promise;});const saving=h.app.saveProject();await flush();
    assert.equal(sent.penetration.draft.rows[0].inputs.O,1.23456789012345);assert.equal(sent.penetration.composer.rows[0].inputs.O,1.23456789012345);assert.deepEqual(sent.estimate.configuration,copy(h.app.state.quoteConfiguration));
    input.value='9.87654321098765';await input.emit('input');pending.resolve({file:{name:'penetration.cf.json',path:'C:/estimates/penetration.cf.json',save_token:'saved'},project:{...project(),estimate:sent.estimate,calculators:sent.calculators,penetration:{...sent.penetration,source_sha256:'penetration-source'}}});await saving;
    assert.equal(h.pen.api.projectSnapshot().composer.rows[0].inputs.O,9.87654321098765);assert.equal(h.pen.api.projectSnapshot().draft.rows[0].inputs.O,1.23456789012345);assert.equal(h.pen.api.hasUnsavedChanges(),true);assert.match(h.byId('app-message').textContent,/Later edits are not included/);
  });
  await penetrationCheck('Successful Save preserves precise composer values and an empty schedule, marking both saved',async h=>{
    const input=h.pen.control('O');input.value='7.123456789012345';await input.emit('input');h.app.state.projectFile={save_token:'original'};let sent;
    h.app.setRequest(async(path,options)=>{assert.equal(path,'/api/project/save');sent=JSON.parse(options.body);return{file:{name:'saved.cf.json',path:'C:/estimates/saved.cf.json',save_token:'rotated'},project:{...project(),estimate:sent.estimate,calculators:sent.calculators,penetration:sent.penetration}};});
    await h.app.saveProject(false);await flush();assert.equal(sent.save_token,'original');assert.equal(h.app.state.projectFile.save_token,'rotated');assert.equal(h.pen.api.projectSnapshot().composer.rows[0].inputs.O,7.123456789012345);assert.deepEqual(copy(sent.penetration.draft.rows),[]);assert.deepEqual(copy(h.pen.api.projectSnapshot()),sent.penetration);assert.equal(h.pen.api.hasUnsavedChanges(),false);
  });
  for(const calculationFirst of [true,false])await penetrationCheck(`Blank normalization ${calculationFirst?'before':'after'} a pending Save receipt does not invent later edits`,async h=>{
    const input=h.pen.control('U');input.value='Keep the scheduled description';await input.emit('input');
    await h.pen.audit.addToSchedule();await flush();
    input.value='';await input.emit('input');
    const calculation=deferred(),save=deferred();let calculatedDraft,sent;
    h.pen.audit.setRequest((path,payload)=>{
      if(path.endsWith('/definition'))return Promise.resolve(penetrationHelper.definition());
      assert.equal(path,'/api/penetration/calculate');
      if(!calculatedDraft){calculatedDraft=copy(payload.draft);return calculation.promise;}
      return Promise.resolve(penetrationHelper.result(payload.draft));
    });
    const calculating=h.pen.audit.calculate();await flush();
    h.app.setRequest((path,options)=>{assert.equal(path,'/api/project/save-as');sent=JSON.parse(options.body);return save.promise;});
    const saving=h.app.saveProject();await flush();
    const canonical=copy(sent.penetration);canonical.composer.rows[0].inputs.U=null;
    calculatedDraft.rows[0].inputs.U=null;
    const resolveCalculation=async()=>{calculation.resolve(penetrationHelper.result(calculatedDraft));await calculating;await flush();};
    if(calculationFirst)await resolveCalculation();
    save.resolve({file:{name:'normalized.cf.json',path:'C:/estimates/normalized.cf.json',save_token:'normalized'},project:{...project(),estimate:sent.estimate,calculators:sent.calculators,penetration:canonical}});await saving;
    if(!calculationFirst)await resolveCalculation();
    assert.equal(h.pen.api.projectSnapshot().draft.rows[0].inputs.U,'Keep the scheduled description');
    assert.equal(h.pen.api.projectSnapshot().composer.rows[0].inputs.U,null);
    assert.equal(h.pen.api.hasUnsavedChanges(),false);assert.equal(h.byId('project-save-state').textContent,'Saved project');
    assert.doesNotMatch(h.byId('app-message').textContent,/Later edits/);
  });
  await penetrationCheck('Invalid penetration edits while other calculator preparation is pending block project writing',async h=>{
    const pending=deferred(),original=h.bridgeApi.completeProjectSnapshot;h.bridgeApi.completeProjectSnapshot=()=>pending.promise;let writes=0;h.app.setRequest(async()=>{writes++;});
    const saving=h.app.saveProject();await flush();const input=h.pen.control('O');input.value='1e';await input.emit('input');pending.resolve(h.bridgeApi.projectSnapshot());await saving;
    assert.equal(writes,0);assert.match(h.byId('app-message').textContent,/firestopping input marked invalid/);assert.equal(h.pen.api.hasUnsavedChanges(),true);h.bridgeApi.completeProjectSnapshot=original;
  });
  await penetrationCheck('Cancelled project load retains composer edits; legacy schedule load keeps rows and gets an independent composer',async h=>{
    const input=h.pen.control('T');input.value='Keep before confirmation';await input.emit('input');const incoming=project();incoming.penetration={source_sha256:'penetration-source',draft:{globals:{J:'Yes',L:0.123456789},rows:[{id:'imported-42',inputs:{T:'Imported penetration',O:42.123456789}}]}};
    h.app.setRequest(async()=>incoming);h.chooseFile();let loading=h.app.loadProject();await flush();await h.byId('discard-dialog').close('cancel');await loading;assert.equal(h.pen.api.projectSnapshot().composer.rows[0].inputs.T,'Keep before confirmation');
    await h.loadAccepted();await flush();assert.deepEqual(copy(h.pen.api.projectSnapshot()),{draft:{...incoming.penetration.draft,globals:{J:'Yes',K:null,L:0.123456789,M:0}},composer:penetrationHelper.definition().defaults,library_tracking_version:1});assert.equal(h.pen.api.hasUnsavedChanges(),false);
    assert.deepEqual(h.pen.calls.filter(call=>call.path.endsWith('/definition')).at(-1).payload.configuration,incoming.estimate.configuration);assert.deepEqual(h.pen.calls.filter(call=>call.path.endsWith('/calculate')).at(-1).payload.configuration,incoming.estimate.configuration);
  });
  await penetrationCheck('Legacy project without penetration opens an empty schedule and clean default composer',async h=>{
    const input=h.pen.control('T');input.value='Previous penetration';await input.emit('input');await h.loadAccepted();await flush();
    assert.deepEqual(copy(h.pen.api.projectSnapshot()),{draft:penetrationHelper.definition().schedule_defaults,composer:penetrationHelper.definition().defaults,library_tracking_version:1});assert.equal(h.pen.api.hasUnsavedChanges(),false);
  });
  await penetrationCheck('Penetration source mismatch blocks load atomically without changing any project workspace',async h=>{
    const before=h.snapshot(),incoming=project();incoming.penetration={source_sha256:'other-source',draft:penetrationHelper.definition().defaults};h.app.setRequest(async()=>incoming);h.chooseFile();await h.app.loadProject();
    assert.deepEqual(h.snapshot(),before);assert.match(h.byId('app-message').textContent,/different source workbook/);assert.ok(!h.byId('discard-dialog').open);
  });
  await penetrationCheck('Penetration edits during project review prevent replacement',async h=>{
    h.chooseFile();const loading=h.app.loadProject();await flush();const input=h.pen.control('T');input.value='Review-time penetration edit';await input.emit('input');const before=h.snapshot();
    await h.byId('discard-dialog').close('confirm');await loading;assert.deepEqual(h.snapshot(),before);assert.match(h.byId('app-message').textContent,/changed during review/);
  });
  await penetrationCheck('New project clears schedule, composer, Undo history and download target while returning to shared pricing',async h=>{
    h.app.state.initialized=true;h.app.state.projectFile={save_token:'old'};const input=h.pen.control('T');input.value='Old penetration';await input.emit('input');await h.pen.audit.addToSchedule();await flush();h.pen.audit.removeRow(h.pen.api.projectSnapshot().draft.rows[0].id);await flush();
    const creating=h.app.newQuote();await flush();await h.byId('discard-dialog').close('confirm');await creating;await flush();
    assert.deepEqual(copy(h.pen.api.projectSnapshot()),{draft:penetrationHelper.definition().schedule_defaults,composer:penetrationHelper.definition().defaults,library_tracking_version:1});assert.equal(h.pen.audit.state.removed.length,0);assert.equal(h.app.state.projectFile,null);assert.equal(h.app.state.quoteConfiguration,null);assert.equal(h.pen.api.hasUnsavedChanges(),false);
    assert.deepEqual(h.pen.calls.filter(call=>call.path.endsWith('/calculate')).at(-1).payload.configuration,copy(h.app.state.configuration));
  });
  await penetrationCheck('Applying current library pricing recalculates penetration without changing precise row inputs',async h=>{
    const input=h.pen.control('O');input.value='3.33333333333333';await input.emit('input');const before=h.pen.api.projectSnapshot();await h.app.useCurrentPricing();await flush();
    assert.deepEqual(copy(h.pen.api.projectSnapshot()),copy(before));assert.deepEqual(h.pen.calls.filter(call=>call.path.endsWith('/calculate')).at(-1).payload.configuration,copy(h.app.state.configuration));
  });
  await penetrationCheck('Opening a current-format project restores distinct schedule and composer allowances without touching the shared library',async h=>{
    const incoming=project(),shared=copy(h.app.state.configuration);
    incoming.penetration={source_sha256:'penetration-source',
      draft:{globals:{J:'Yes',K:2.123456789,L:.15,M:.2},rows:[{id:'schedule-91',inputs:{T:'Scheduled item',O:2.3456789012345,AI:14.123456789}}]},
      composer:{globals:{J:'No',K:8.987654321,L:.35,M:.45},rows:[{id:'composer-73',inputs:{T:'Unscheduled item',O:6.7890123456789,AI:72.987654321}}]}};
    h.app.setRequest(async()=>incoming);await h.loadAccepted();await flush();
    assert.deepEqual(copy(h.pen.api.projectSnapshot()),{draft:incoming.penetration.draft,composer:incoming.penetration.composer,library_tracking_version:1});
    assert.deepEqual(copy(h.app.state.configuration),shared);assert.deepEqual(copy(h.app.state.inputs),incoming.estimate.inputs);
    assert.equal(h.pen.api.hasUnsavedChanges(),false);
    const calculations=h.pen.calls.filter(call=>call.path.endsWith('/calculate'));
    assert.ok(calculations.some(call=>JSON.stringify(call.payload.draft)===JSON.stringify(incoming.penetration.composer)));
    assert.ok(calculations.some(call=>JSON.stringify(call.payload.draft)===JSON.stringify(incoming.penetration.draft)));
    assert.ok(calculations.every(call=>JSON.stringify(call.payload.configuration)===JSON.stringify(incoming.estimate.configuration)));
  });
  await penetrationCheck('Malformed saved composer blocks project replacement before any workspace changes',async h=>{
    const before=h.snapshot(),incoming=project();
    incoming.penetration={source_sha256:'penetration-source',draft:penetrationHelper.definition().schedule_defaults,
      composer:{globals:{},rows:[{id:'one',inputs:{}},{id:'two',inputs:{}}]}};
    h.app.setRequest(async()=>incoming);h.chooseFile();await h.app.loadProject();
    assert.deepEqual(h.snapshot(),before);assert.ok(!h.byId('discard-dialog').open);
    assert.match(h.byId('app-message').textContent,/firestopping inputs .*row capacity/i);
  });
  await penetrationCheck('Late composer calculation cannot restore the old item after a complete project load',async h=>{
    const pending=deferred();let deferredOnce=false;
    h.pen.audit.setRequest(async(path,payload)=>{
      if(path.endsWith('/definition'))return penetrationHelper.definition();
      if(!deferredOnce){deferredOnce=true;return pending.promise;}
      return penetrationHelper.result(payload.draft);
    });
    const calculating=h.pen.audit.calculate();await flush();
    const incoming=project();incoming.penetration={source_sha256:'penetration-source',
      draft:{globals:{J:'No',K:null,L:0,M:0},rows:[{id:'new-schedule',inputs:{T:'Loaded schedule',O:12}}]},
      composer:{globals:{J:'Yes',K:1.5,L:.22,M:.11},rows:[{id:'new-composer',inputs:{T:'Loaded composer',O:6.543210987654}}]}};
    h.app.setRequest(async()=>incoming);await h.loadAccepted();await flush();const before=h.snapshot();
    pending.resolve(penetrationHelper.result({globals:{J:'No',K:null,L:0,M:0},rows:[{id:'line-1',inputs:{T:'Stale response',O:999}}]}));
    await calculating;await flush();assert.deepEqual(h.snapshot(),before);assert.equal(h.pen.api.hasUnsavedChanges(),false);
  });
  await penetrationCheck('Quote calculation and report capture schedule only while native files retain separate drafts',async h=>{
    h.pen.audit.state.draft.rows[0].inputs={T:'Unscheduled composer',O:99};
    h.pen.audit.state.schedule.draft.rows=[{id:'scheduled',library_item_id:'FL-2',inputs:{T:'Scheduled material',O:3}}];
    let sent;h.app.setRequest(async(path,options)=>{sent={path,payload:JSON.parse(options.body)};return {summary:{material:123.45,labour:87,total:210.45,days:.75},materials:[{name:'Batt · Substrate',quantity:1.23456789,price:100,total:123.456789,days:.125}],cells:{},errors:{},labour:{tasks:[],total_days:.75}};});
    await h.app.calculate();assert.equal(sent.path,'/api/calculate');
    assert.deepEqual(sent.payload.penetration,copy(h.pen.api.quoteSnapshot()));
    assert.equal(sent.payload.penetration.draft.rows.length,1);assert.equal(sent.payload.penetration.draft.rows[0].inputs.O,3);
    assert.equal(h.byId('sum-total').textContent,'$210.45');
    assert.equal(h.byId('material-results').children[0].children[0].textContent,'Batt · Substrate');
    assert.equal(h.byId('material-results').children[0].children[4].textContent,'0.13');
    assert.deepEqual(copy(h.app.reportPayload().penetration),sent.payload.penetration);
    assert.equal(h.app.projectEstimate().penetration,undefined);
    assert.equal(h.pen.api.projectSnapshot().composer.rows[0].inputs.O,99);
  });
  for(const alreadyDirty of [false,true])await check(`First schedule initialization preserves ${alreadyDirty?'existing user edits':'a pristine estimate'} while still scheduling combined calculation`,async()=>{
    const h=harness({penetration:true}),prepared=await h.pen.api.prepareDefaults();
    h.app.state.initialized=true;h.app.state.dirty=alreadyDirty;
    assert.equal(h.app.state.firestoppingStamp,undefined);const initialRevision=h.app.state.revision;
    h.pen.api.applyProject(prepared);
    assert.equal(h.app.state.dirty,alreadyDirty);assert.ok(h.app.state.revision>initialRevision);assert.equal(h.pen.api.hasUnsavedChanges(),false);assert.equal(h.pen.api.quoteSnapshot().draft.rows.length,0);
    const revision=h.app.state.revision;h.context.window.CeasefireProject.scheduleChanged();assert.equal(h.app.state.revision,revision);assert.equal(h.app.state.dirty,alreadyDirty);
    h.app.state.dirty=false;h.pen.audit.state.draft.rows[0].inputs.T='Independent current item';h.pen.audit.changed('line-1');
    assert.equal(h.app.state.dirty,false);assert.equal(h.app.state.revision,revision);
    h.pen.audit.state.schedule.draft.rows.push({id:'scheduled',inputs:{O:2}});h.pen.audit.changed('scheduled',h.pen.audit.state.schedule);
    assert.equal(h.app.state.dirty,true);assert.ok(h.app.state.revision>revision);assert.equal(h.byId('sum-total').textContent,'—');
  });
  await penetrationCheck('Schedule edits invalidate pending combined totals but composer edits do not',async h=>{
    h.app.state.initialized=true;h.context.window.CeasefireProject.scheduleChanged();
    const pending=deferred();h.app.setRequest(()=>pending.promise);
    const calculating=h.app.calculate();await flush();const revision=h.app.state.revision;
    h.pen.audit.state.draft.rows[0].inputs.O=99;h.pen.audit.changed('line-1');
    assert.equal(h.app.state.revision,revision);
    h.pen.audit.state.schedule.draft.rows=[{id:'scheduled',inputs:{O:2}}];h.pen.audit.changed('scheduled',h.pen.audit.state.schedule);
    assert.ok(h.app.state.revision>revision);assert.equal(h.byId('sum-total').textContent,'—');
    pending.resolve({summary:{total:999999},cells:{},materials:[],errors:{}});await calculating;
    assert.equal(h.app.state.result,null);assert.equal(h.byId('sum-total').textContent,'—');
  });
  await penetrationCheck('Invalid schedule quantity blocks quote calculations without blocking an unscheduled composer',async h=>{
    let requests=0;h.app.setRequest(async()=>{requests++;return {summary:{},cells:{},materials:[],errors:{}};});
    h.pen.audit.state.invalid.set('["line-1","O"]',{value:'bad',error:'Invalid number'});
    await h.app.calculate();assert.equal(requests,1);
    h.pen.audit.state.schedule.invalid.set('["scheduled","O"]',{value:'bad',error:'Invalid number'});
    await h.app.calculate();assert.equal(requests,1);assert.match(h.byId('calculation-errors').textContent,/firestopping schedule input/);
  });
  await penetrationCheck('Invalid raw schedule entry during quote saving remains dirty even when parsed values match the saved draft',async h=>{
    const pending=deferred();let payload;
    h.app.setRequest((path,options)=>{payload=JSON.parse(options.body);return pending.promise;});
    const saving=h.app.saveQuote();await flush();
    h.pen.audit.state.schedule.invalid.set('["scheduled","O"]',{value:'1e',error:'Invalid number'});
    pending.resolve({...payload,id:'saved-quote'});await saving;
    assert.equal(h.app.state.dirty,true);assert.match(h.byId('app-message').textContent,/Changes made while saving still need/);
    assert.equal(h.pen.audit.state.schedule.invalid.get('["scheduled","O"]').value,'1e');
  });
  await check('Takeoff Save captures the evidence session separately and accepts only the captured portable receipt',async h=>{
    const takeoffs={version:1,project_id:'takeoff-project',revision:2,documents:[{id:'doc'}],items:[]};let receipt;
    h.context.window.CeasefireTakeoffs={projectSnapshot:()=>copy(takeoffs),completeProjectSnapshot:async()=>copy(takeoffs),projectFingerprint:()=>JSON.stringify(takeoffs),hasUnsavedChanges:()=>false,sessionId:()=> 'private-session',markProjectSaved:(saved,captured)=>{receipt={saved,captured};}};
    h.app.setRequest(async(path,options)=>{const payload=JSON.parse(options.body);assert.equal(payload.takeoffs_session_id,'private-session');assert.equal(payload.takeoffs.session_id,undefined);assert.deepEqual(payload.takeoffs,takeoffs);return {file:{name:'saved.cf.json',path:'C:/estimates/saved.cf.json'},project:{...project(),estimate:payload.estimate,calculators:payload.calculators,takeoffs:{...payload.takeoffs,companion_folder:'saved.takeoffs'}}};});
    await h.app.saveProject();assert.equal(receipt.saved.companion_folder,'saved.takeoffs');assert.deepEqual(copy(receipt.captured),takeoffs);
  });
  for (const saveAs of [true,false]) await check(`${saveAs?'Save As':'Save'} keeps Pricing Library edits in the current project without changing shared prices`, async h => {
    h.app.state.draft.rates.local.price=67.123456789;h.app.state.projectFile=saveAs?null:{save_token:'target'};const shared=copy(h.app.state.configuration),paths=[];let saved;
    h.app.setRequest(async(path,options)=>{paths.push(path);const body=JSON.parse(options.body);if(path==='/api/configuration/preview')return{configuration:body.configuration,fields:copy(h.app.state.fields)};saved=body;return{file:{path:'C:/estimates/all.cf.json',save_token:'saved'},project:{...project(),estimate:body.estimate,calculators:body.calculators}};});
    await h.app.saveProject(saveAs);assert.deepEqual(paths,['/api/configuration/preview',saveAs?'/api/project/save-as':'/api/project/save']);assert.equal(saved.estimate.configuration.rates.local.price,67.123456789);
    assert.deepEqual(copy(h.app.state.configuration),shared);assert.deepEqual(copy(h.app.state.libraryDraft),shared);assert.equal(h.app.state.quoteConfiguration.rates.local.price,67.123456789);assert.equal(h.app.state.pricingScope,'project');assert.equal(h.app.projectPricingChanged(),false);assert.equal(h.byId('app-message').textContent,'');assert.equal(h.byId('project-save-state').textContent,'Saved project');
  });
  await check('Read-only estimate capture uses applied prices without choosing or mutating conflicting pricing drafts', async h => {
    await h.bridgeApi.completeProjectSnapshot();
    h.app.state.draft.rates.local.price = 55;
    h.app.switchPricingScope('project');
    h.app.state.draft.rates.frozen.price = 99;
    const before = h.snapshot(), drafts = copy([h.app.state.libraryDraft, h.app.state.projectPricingDraft]);
    const estimates = copy(h.app.state.projectEstimates), paths = [];
    h.app.setRequest(async (path, options) => {
      paths.push(path);
      const body = JSON.parse(options.body);
      if (path === '/api/configuration/preview') return {configuration:body.configuration, fields:copy(h.app.state.fields)};
      assert.equal(path, '/api/project/estimate/prepare');
      return {...body, fields:copy(h.app.state.fields)};
    });
    const preview = await h.context.window.CeasefireEstimates.capture({readOnly:true});
    assert.equal(!!h.byId('discard-dialog').open, false);
    assert.deepEqual(paths, ['/api/project/estimate/prepare']);
    assert.deepEqual(copy(preview.estimates[0].workspace.estimate.configuration), before.estimate.configuration);
    assert.deepEqual(h.snapshot(), before);
    assert.deepEqual(copy([h.app.state.libraryDraft, h.app.state.projectPricingDraft]), drafts);
    assert.deepEqual(copy(h.app.state.projectEstimates), estimates);
    const normal = h.context.window.CeasefireEstimates.capture();
    await flush();
    assert.equal(h.byId('discard-dialog').open, true);
    assert.equal(paths.length, 1);
    await h.byId('discard-dialog').close('confirm');
    const selected = await normal;
    assert.equal(selected.estimates[0].workspace.estimate.configuration.rates.frozen.price, 99);
    assert.deepEqual(paths, ['/api/project/estimate/prepare', '/api/configuration/preview', '/api/project/estimate/prepare']);
    assert.deepEqual(h.snapshot(), before);
    assert.deepEqual(copy([h.app.state.libraryDraft, h.app.state.projectPricingDraft]), drafts);
  });
  await check('Read-only estimate capture rejects edits made during server validation', async h => {
    const pending = deferred();
    h.app.setRequest(async path => {assert.equal(path, '/api/project/estimate/prepare'); return pending.promise;});
    const captured = h.context.window.CeasefireEstimates.capture({readOnly:true});
    await flush();
    h.app.state.inputs.B15 = 456;
    pending.resolve({});
    await assert.rejects(captured, /estimate changed during validation/);
    assert.equal(h.app.state.inputs.B15, 456);
  });
  for(const choice of ['confirm','library','cancel']) await check(`Conflicting pricing drafts require an explicit project save choice: ${choice}`, async h=>{
    h.app.state.draft.rates.local.price=55;h.app.switchPricingScope('project');h.app.state.draft.rates.frozen.price=99;const before=h.snapshot(),paths=[];let saved;
    h.app.setRequest(async(path,options)=>{paths.push(path);const body=JSON.parse(options.body);if(path==='/api/configuration/preview')return{configuration:body.configuration,fields:copy(h.app.state.fields)};saved=body;return{file:{path:'C:/estimates/prices.cf.json'},project:{...project(),estimate:body.estimate,calculators:body.calculators}};});
    const saving=h.app.saveProject();await flush();assert.equal(h.byId('discard-dialog').open,true);assert.equal(paths.length,0);await h.byId('discard-dialog').close(choice);await saving;
    assert.deepEqual(copy(h.app.state.configuration),before.pricing);
    if(choice==='cancel'){assert.equal(paths.length,0);assert.deepEqual(h.snapshot(),before);assert.match(h.byId('app-message').textContent,/Both pricing drafts were kept/);}
    else if(choice==='confirm'){assert.equal(saved.estimate.configuration.rates.frozen.price,99);assert.equal(h.app.state.libraryDraft.rates.local.price,55);assert.match(h.byId('app-message').textContent,/other pricing draft/);}
    else{assert.equal(saved.estimate.configuration.rates.local.price,55);assert.equal(h.app.state.projectPricingDraft.rates.frozen.price,99);assert.equal(h.app.projectPricingChanged(),true);}
  });
  for (const outcome of ['cancel','failure']) await check(`A ${outcome} during Save As preserves project-only shared pricing edits`,async h=>{
    h.app.state.draft.rates.local.price=123.456;const before=h.snapshot();h.app.setRequest(async(path,options)=>{if(path==='/api/configuration/preview')return{configuration:JSON.parse(options.body).configuration,fields:copy(h.app.state.fields)};if(outcome==='cancel')return{cancelled:true};throw new Error('Disk unavailable');});
    await h.app.saveProject();assert.deepEqual(h.snapshot().pricing,before.pricing);assert.deepEqual(h.snapshot().pricingDraft,before.pricingDraft);assert.deepEqual(h.snapshot().estimate,before.estimate);assert.equal(h.app.state.projectFile,null);
  });
  await check('Save includes portable project library drafts and preserves their captured receipt without global library calls',async h=>{
    const library={version:1,source_sha256:'calculator',records:[{id:'record',draft:{rows:[]},diagram:{filename:'source.png',content_base64:'YQ=='}}]};let marked;
    h.context.window.CeasefireLibraryEditor={projectFingerprint:()=> 'captured',completeProjectSnapshot:async()=>copy(library),hasProjectChanges:()=>true,markProjectSaved:(saved,captured)=>{marked={saved,captured};}};
    h.app.setRequest(async(path,options)=>{assert.equal(path,'/api/project/save-as');const body=JSON.parse(options.body);assert.deepEqual(body.library_drafts,library);return{file:{path:'C:/estimates/library.cf.json'},project:{...project(),estimate:body.estimate,calculators:body.calculators,library_drafts:body.library_drafts}};});
    await h.app.saveProject();assert.deepEqual(copy(marked),{saved:library,captured:library});assert.equal(h.byId('app-message').textContent,'');assert.equal(h.app.state.projectFile.path,'C:/estimates/library.cf.json');
  });
  await check('A library draft changed during physical preparation prevents saving mixed project revisions',async h=>{
    let stamp=1,writes=0;const pending=deferred();h.context.window.CeasefireLibraryEditor={hasProjectChanges:()=>true,projectFingerprint:()=>String(stamp),completeProjectSnapshot:async()=>({version:1,records:[]})};
    h.context.window.CeasefireTakeoffs={hasUnsavedChanges:()=>true,completeProjectSnapshot:()=>pending.promise,projectSnapshot:()=>undefined};h.app.setRequest(async()=>{writes++;});
    const saving=h.app.saveProject();await flush();stamp++;pending.resolve();await saving;assert.equal(writes,0);assert.match(h.byId('app-message').textContent,/library drafts changed/);
  });
  for (const saveAs of [true, false]) await check(`${saveAs ? 'Save As' : 'Save'} waits for physical edits and captures the complete current project`, async h => {
    const pending = deferred(); let takeoffs = { version: 2, project_id: 'physical-project', revision: 1, documents: [{ id: 'drawing' }], items: [], physical: { defects: [{ id: 'defect', fields: { description: 'Before edit' } }] } }, sent, savedTakeoffs;
    h.app.state.projectFile = saveAs ? null : { save_token: 'current-file', path: 'C:/estimates/current.cf.json' };
    h.context.window.CeasefireTakeoffs = {
      projectSnapshot: () => copy(takeoffs), projectFingerprint: () => JSON.stringify(takeoffs), hasUnsavedChanges: () => true, sessionId: () => 'physical-session',
      completeProjectSnapshot: async () => { await pending.promise; takeoffs = { ...takeoffs, revision: 2, physical: { defects: [{ id: 'defect', fields: { description: 'Finished physical edit' } }] } }; return copy(takeoffs); },
      markProjectSaved: (saved, captured) => { savedTakeoffs = { saved, captured }; },
    };
    h.app.setRequest(async (path, options) => { assert.equal(path, saveAs ? '/api/project/save-as' : '/api/project/save'); sent = JSON.parse(options.body); return { file: { path: 'C:/estimates/complete.cf.json', save_token: 'next' }, project: { ...project(), estimate: sent.estimate, calculators: sent.calculators, takeoffs: sent.takeoffs } }; });
    const saving = h.app.saveProject(saveAs); await flush();
    assert.equal(h.app.state.projectBusy, true); assert.equal(sent, undefined);
    pending.resolve(); await saving;
    assert.equal(sent.takeoffs.physical.defects[0].fields.description, 'Finished physical edit'); assert.equal(sent.takeoffs_session_id, 'physical-session');
    assert.deepEqual(Object.keys(sent.calculators).sort(), [...ids].sort()); assert.equal(sent.estimate.client, 'Local client');
    assert.equal(sent.save_token, saveAs ? undefined : 'current-file'); assert.deepEqual(copy(savedTakeoffs.captured), sent.takeoffs); assert.equal(h.app.state.projectBusy, false);
  });
  await check('Invalid calculator input stops Save before a physical-edit review is opened', async h => {
    let reviews = 0, writes = 0;
    h.context.window.CeasefireTakeoffs = { hasUnsavedChanges: () => true, completeProjectSnapshot: async () => { reviews++; throw new Error('Review should not open'); } };
    h.calc.current().invalid.set('A9', 'Invalid calculator input'); h.app.setRequest(async () => { writes++; });
    await h.app.saveProject(); assert.equal(reviews, 0); assert.equal(writes, 0); assert.equal(h.app.state.projectBusy, false); assert.match(h.byId('app-message').textContent, /not saved/);
  });
  await check('Project replacement during calculator preparation cannot open a physical review in the replacement project', async h => {
    const pending = deferred(); let reviews = 0, writes = 0;
    h.bridgeApi.completeProjectSnapshot = () => pending.promise;
    h.context.window.CeasefireTakeoffs = { hasUnsavedChanges: () => true, completeProjectSnapshot: async () => { reviews++; } };
    h.app.setRequest(async () => { writes++; }); const saving = h.app.saveProject(); await flush();
    h.app.state.quoteContext++; pending.resolve(h.bridgeApi.projectSnapshot()); await saving;
    assert.equal(reviews, 0); assert.equal(writes, 0); assert.match(h.byId('app-message').textContent, /project changed while preparing/);
  });
  for (const reason of ['Physical edit review was cancelled. Your field edits were kept.', 'Physical preview is unavailable.']) await check(`A stopped physical review prevents the complete project save: ${reason}`, async h => {
    const pending = deferred(); let writes = 0; const before = h.snapshot();
    h.context.window.CeasefireTakeoffs = { hasUnsavedChanges: () => true, completeProjectSnapshot: () => pending.promise };
    h.app.setRequest(async () => { writes++; }); const saving = h.app.saveProject(); await flush(); assert.equal(h.app.state.projectBusy, true);
    pending.reject(new Error(reason)); await saving;
    assert.equal(writes, 0); assert.deepEqual(h.snapshot().estimate, before.estimate); assert.deepEqual(h.snapshot().pricingDraft, before.pricingDraft); assert.equal(h.app.state.projectFile, null); assert.equal(h.app.state.projectBusy, false);
    assert.equal(h.byId('app-message').textContent, `Project was not saved. ${reason}`);
  });
  await check('Calculator changes during physical review prevent saving mixed revisions', async h => {
    const pending = deferred(), takeoffs = { version: 2, revision: 3, physical: { defects: [] } }; let writes = 0;
    h.context.window.CeasefireTakeoffs = { hasUnsavedChanges: () => true, completeProjectSnapshot: () => pending.promise, projectSnapshot: () => copy(takeoffs) };
    h.app.setRequest(async () => { writes++; }); const saving = h.app.saveProject(); await flush();
    h.calc.setInput(h.calc.current(), 'CALCULATOR', 'A9', 'Later calculator edit'); pending.resolve(copy(takeoffs)); await saving;
    assert.equal(writes, 0); assert.equal(h.calc.current().inputs.CALCULATOR.A9, 'Later calculator edit'); assert.equal(h.calc.dirty(h.calc.current()), true); assert.match(h.byId('app-message').textContent, /calculator drafts changed/);
  });
  await check('Cancelled project replacement closes only its prepared takeoff evidence session',async h=>{
    const closed=[],applied=[];h.context.window.CeasefireTakeoffs={projectFingerprint:()=> 'current',hasUnsavedChanges:()=>true,prepareProject:async(value,id)=>({session:{session_id:id},value}),applyProject:value=>applied.push(value),discardPreparedSession:async id=>closed.push(id)};
    h.app.setRequest(async()=>({...project(),takeoffs:{version:1},takeoffs_session_id:'prepared-session'}));h.chooseFile();const loading=h.app.loadProject();await flush();await h.byId('discard-dialog').close('cancel');await loading;
    assert.deepEqual(closed,['prepared-session']);assert.deepEqual(applied,[]);
  });
  await check('Takeoff edits made while a project is being read prevent replacing the current drafts',async h=>{
    let revision=0;const pending=deferred(),closed=[];h.context.window.CeasefireTakeoffs={projectFingerprint:()=>String(revision),hasUnsavedChanges:()=>true,prepareProject:()=>pending.promise,discardPreparedSession:async id=>closed.push(id)};
    h.app.setRequest(async()=>({...project(),takeoffs:{version:1},takeoffs_session_id:'prepared-session'}));h.chooseFile();const loading=h.app.loadProject();await flush();revision++;pending.resolve({session:{session_id:'prepared-session'}});await loading;
    assert.match(h.byId('app-message').textContent,/draft changed/);assert.deepEqual(closed,['prepared-session']);assert.equal(h.app.state.inputs.B15,123);
  });
  await check('Documents header opens Documentation then returns to Certification independently of Projects', async h => {
    h.app.state.projectFile={save_token:'native-receipt',path:'C:/Project.cf.json',project_no:'PN-01'};
    const before=h.snapshot();let opened=0;h.context.window.CeasefireCertification={open:async()=>{opened++;},hasPendingOperation:()=>false};
    await h.app.requestViewNavigation('projects');assert.equal(h.app.state.currentView,'quotes');
    await h.app.requestDocumentsNavigation();assert.equal(h.app.state.currentView,'documentation');
    await h.app.requestViewNavigation('certification');assert.equal(opened,1);
    await h.app.requestViewNavigation('home');await h.app.requestDocumentsNavigation();assert.equal(h.app.state.currentView,'certification');assert.equal(opened,2);
    await h.app.requestDocumentsNavigation();assert.equal(h.app.state.currentView,'certification');assert.equal(opened,3);
    await h.app.requestViewNavigation('projects');assert.equal(h.app.state.currentView,'quotes');assert.equal(h.app.state.lastProjectSection,'quotes');
    await h.app.requestViewNavigation('documents');assert.equal(h.app.state.currentView,'documentation');assert.equal(h.app.state.lastDocumentSection,'documentation');
    assert.deepEqual(h.snapshot(),before);
  });
  await check('Projects opens saved files first and restores the last visited project section', async h => {
    h.app.setRequest(async()=>({files:[]}));await h.app.showView('projects');await flush();
    assert.equal(h.app.state.currentView,'quotes');
    await h.app.requestViewNavigation('work-orders');await h.app.requestViewNavigation('projects');assert.equal(h.app.state.currentView,'work-orders');
    await h.app.requestViewNavigation('home');await h.app.requestViewNavigation('projects');assert.equal(h.app.state.currentView,'work-orders');
    await h.app.showView('home');await h.app.showView('projects');assert.equal(h.app.state.currentView,'work-orders');
  });
  await check('Pending certification operation blocks navigation without touching project inputs', async h => {
    const before=h.snapshot();h.app.state.currentView='certification';h.app.state.lastDocumentSection='certification';
    h.context.window.CeasefireCertification={hasPendingOperation:()=>true};await h.app.requestViewNavigation('home');
    assert.equal(h.app.state.currentView,'certification');assert.match(h.byId('app-message').textContent,/certification operation/);
    await h.app.requestViewNavigation('quotes');assert.equal(h.app.state.lastDocumentSection,'certification');
    assert.deepEqual(h.snapshot(),before);
  });
  await check('Background certificate workspace reads allow ordinary navigation but still block project replacement',async h=>{
    const before=h.snapshot();h.app.state.currentView='work-orders';
    h.context.window.CeasefireCertification={hasPendingOperation:()=>true,hasPendingNavigationOperation:()=>false};
    await h.app.requestViewNavigation('home');assert.equal(h.app.state.currentView,'home');
    assert.doesNotMatch(h.byId('app-message').textContent,/certification operation/);
    let reads=0;h.app.setRequest(async()=>{reads++;return project();});
    await h.app.openNativeProject();assert.equal(reads,0);assert.match(h.byId('app-message').textContent,/certification operation/);
    assert.deepEqual(h.snapshot(),before);
  });
  await check('Certificate writes use the navigation guard even when a broad compatibility predicate is absent',async h=>{
    const before=h.snapshot();h.app.state.currentView='certification';
    h.context.window.CeasefireCertification={hasPendingNavigationOperation:()=>true};
    await h.app.requestViewNavigation('home');assert.equal(h.app.state.currentView,'certification');
    assert.match(h.byId('app-message').textContent,/certification operation/);assert.deepEqual(h.snapshot(),before);
  });
  await check('Documentation navigation honours Cancel then discards global cover edits only after approval',async h=>{
    h.app.state.projectFile={save_token:'native-project',project_no:'PN-01',path:'C:/Project.cf.json'};
    let opens=0,dirty=false,accepted=false,reviews=0;const draft={name:'Entered cover.pdf',revision:7};
    h.context.window.CeasefireCoverSheets={open:async()=>{opens++;},hasPendingOperation:()=>false,hasUnsavedChanges:()=>dirty,fingerprint:()=>JSON.stringify(draft),leave:async()=>{reviews++;if(accepted)dirty=false;return accepted;}};
    const before=h.snapshot();await h.app.requestViewNavigation('settings');assert.equal(opens,0);await h.app.requestViewNavigation('documentation');assert.equal(opens,1);
    dirty=true;await h.app.requestViewNavigation('home');assert.equal(h.app.state.currentView,'documentation');assert.equal(dirty,true);
    accepted=true;
    await h.app.requestViewNavigation('home');assert.equal(h.app.state.currentView,'home');
    assert.equal(dirty,false);assert.equal(reviews,2);assert.deepEqual(h.snapshot(),before);
  });
  await check('Documentation navigation without a created Project notifies before changing page or initializing history',async h=>{
    let opens=0;h.app.state.currentView='home';
    h.context.window.CeasefireCoverSheets={open:async()=>{opens++;}};
    assert.equal(await h.app.requestViewNavigation('documentation'),false);
    assert.equal(h.app.state.currentView,'home');assert.equal(opens,0);
    assert.match(h.byId('app-message').textContent,/Create or load a project/);
  });
  await check('Pending global cover uploads or saves block navigation and every project replacement entry point',async h=>{
    const before=h.snapshot();let calls=0;h.app.state.currentView='settings';h.app.setRequest(async()=>{calls++;return project();});
    h.context.window.CeasefireCoverSheets={hasPendingOperation:()=>true,fingerprint:()=> 'pending-cover'};
    await h.app.requestViewNavigation('home');assert.equal(h.app.state.currentView,'settings');
    await h.app.newQuote();await h.app.openNativeProject();h.chooseFile();await h.app.loadProject();
    await h.app.openProjectFile({id:'opaque'},h.element('button'));await h.app.openQuote('old',h.element('button'));
    assert.equal(calls,0);assert.match(h.byId('app-message').textContent,/cover-sheet operation/);assert.deepEqual(h.snapshot(),before);
  });
  await check('A changed global cover draft during project loading stops replacement and keeps both drafts',async h=>{
    const pending=deferred();let coverRevision=1;const before=h.snapshot();
    h.context.window.CeasefireCoverSheets={hasPendingOperation:()=>false,hasUnsavedChanges:()=>true,fingerprint:()=>String(coverRevision)};
    h.app.setRequest(()=>pending.promise);h.chooseFile();const loading=h.app.loadProject();await flush();coverRevision++;
    pending.resolve(project());await loading;assert.match(h.byId('app-message').textContent,/draft changed while reading/);
    assert.deepEqual(h.snapshot(),before);assert.equal(coverRevision,2);
  });
  await check('Global cover drafts participate in unload and desktop close reviews without becoming saved project data',async h=>{
    h.app.state.initialized=true;h.app.state.dirty=false;h.app.state.configuration={inventory:{},rates:{}};h.app.state.draft=copy(h.app.state.configuration);
    h.app.state.quoteConfiguration=null;h.app.state.projectPricingDraft=null;h.context.window.CeasefireCalculators.hasUnsavedChanges=()=>false;
    assert.equal(h.context.window.CeasefireDesktop.status().dirty,false);
    let revision=1,pending=false;h.context.window.CeasefireCoverSheets={hasUnsavedChanges:()=>true,hasPendingOperation:()=>pending,fingerprint:()=>String(revision)};
    const stamp=h.app.projectStamp();assert.equal(h.context.window.CeasefireDesktop.status().dirty,true);
    let prevented=false;const event={preventDefault(){prevented=true;}};h.windowListeners.beforeunload[0](event);assert.equal(prevented,true);
    let closing=h.app.reviewDesktopClose();await flush();assert.equal(h.byId('discard-dialog').open,true);
    assert.match(h.byId('discard-dialog').querySelector('p').textContent,/cover-sheet edits/);revision++;
    await h.byId('discard-dialog').close('confirm');assert.equal(await closing,false);assert.equal(h.app.projectStamp(),stamp);
    pending=true;assert.equal(await h.app.reviewDesktopClose(),false);assert.equal(h.byId('discard-dialog').open,false);
  });
  await check('Personal details protect unload and native close without becoming project data',async h=>{
    h.app.state.initialized=true;h.app.state.dirty=false;h.app.state.configuration={inventory:{},rates:{}};h.app.state.draft=copy(h.app.state.configuration);
    h.app.state.quoteConfiguration=null;h.app.state.projectPricingDraft=null;h.context.window.CeasefireCalculators.hasUnsavedChanges=()=>false;
    let revision=1,pending=false;h.context.window.CeasefirePersonalDetails={hasUnsavedChanges:()=>true,hasPendingOperation:()=>pending,fingerprint:()=>String(revision)};
    const stamp=h.app.projectStamp();assert.equal(h.context.window.CeasefireDesktop.status().dirty,true);
    let prevented=false;h.windowListeners.beforeunload[0]({preventDefault(){prevented=true;}});assert.equal(prevented,true);
    const closing=h.app.reviewDesktopClose();await flush();assert.equal(h.byId('discard-dialog').open,true);
    assert.match(h.byId('discard-dialog').querySelector('p').textContent,/unsaved changes/);revision++;
    await h.byId('discard-dialog').close('confirm');assert.equal(await closing,false);assert.equal(h.app.projectStamp(),stamp);
    pending=true;assert.equal(h.context.window.CeasefireDesktop.status().busy,true);assert.equal(await h.app.reviewDesktopClose(),false);
  });
  await check('An unrecorded Project follow-up stays dirty independently of the estimate',async h=>{
    const project=h.context.window.CeasefireProject;
    h.app.state.initialized=true;h.app.state.dirty=false;h.app.state.estimatesDirty=false;
    h.app.state.configuration={inventory:{},rates:{}};h.app.state.draft=copy(h.app.state.configuration);
    h.app.state.quoteConfiguration=null;h.app.state.projectPricingDraft=null;h.context.window.CeasefireCalculators.hasUnsavedChanges=()=>false;
    const before=project.projectPaneSnapshot();
    assert.equal(h.context.window.CeasefireDesktop.status().dirty,false);
    project.applyProjectPaneDraft({...before.details,follow_up_actions:[{id:'00000000-0000-4000-8000-000000000002',next_action:'Call supplier',follow_up_date:'2030-01-31',status:''}]},before.context);
    h.app.state.dirty=false;
    assert.equal(h.context.window.CeasefireDesktop.status().dirty,true);
    assert.equal(Object.hasOwn(project.details(),'follow_up_date'),false);
    project.applyProjectPaneDraft(before.details,before.context);h.app.state.dirty=false;
    assert.equal(h.context.window.CeasefireDesktop.status().dirty,false);
  });
  await check('Metadata saves rebase a clean active project without marking unrelated work dirty',async h=>{
    h.app.state.initialized=true;h.app.state.dirty=false;h.app.state.estimatesDirty=false;
    h.app.state.configuration={inventory:{},rates:{}};h.app.state.draft=copy(h.app.state.configuration);
    h.app.state.quoteConfiguration=null;h.app.state.projectPricingDraft=null;h.context.window.CeasefireCalculators.hasUnsavedChanges=()=>false;
    h.app.state.projectFile={path:'C:/Project/A.cf.json',revision:'old',save_token:'old-token',project_status:'New'};
    h.app.state.projectEstimates=[{id:'estimate-1',workspace:{estimate:{...copy(h.context.window.CeasefireProject.details()),inputs:{B15:123}}}},{id:'legacy-estimate',workspace:{estimate:{project_no:'PN-LEGACY',inputs:{B15:456}}}}];
    const before=h.context.window.CeasefireProject.projectPaneSnapshot(),inputs=copy(h.app.state.inputs);
    const result={file:{...before.file,revision:'new',save_token:'new-token'},details:{...before.details,contact_name:'Robin Sample',contact_phone:'0400000000',billing_address:'Project accounts\nPO Box 42',abn_acn:'ABN 123'}};
    assert.equal(h.context.window.CeasefireProject.applyProjectPaneSaved(before,result,'old'),true);
    assert.equal(h.app.state.projectFile.save_token,'new-token');assert.equal(h.byId('project-contact-name').value,'Robin Sample');
    assert.deepEqual(copy(h.app.state.inputs),inputs);assert.equal(h.context.window.CeasefireDesktop.status().dirty,false);
    assert.equal(h.app.state.projectEstimates[0].workspace.estimate.contact_phone,'0400000000');
    assert.equal(h.byId('project-billing-address').value,'Project accounts\nPO Box 42');assert.equal(h.byId('project-abn-acn').value,'ABN 123');
    for(const entry of h.app.state.projectEstimates){assert.equal(entry.workspace.estimate.billing_address,'Project accounts\nPO Box 42');assert.equal(entry.workspace.estimate.abn_acn,'ABN 123');}
    assert.equal(h.app.state.projectEstimates[1].workspace.estimate.project_no,'PN-LEGACY');assert.equal(h.app.state.projectEstimates[1].workspace.estimate.inputs.B15,456);
  });
  await check('Metadata saves preserve dirty estimates and later identity edits and ignore another active file',async h=>{
    h.app.state.projectFile={path:'C:/Project/A.cf.json',revision:'old',save_token:'old-token',project_status:'New'};
    const before=h.context.window.CeasefireProject.projectPaneSnapshot(),inputs=copy(h.app.state.inputs);
    h.byId('client').value='Later client edit';
    const result={file:{...before.file,revision:'new',save_token:'new-token'},details:{...before.details,client:'Saved client',contact_name:'Robin Sample'}};
    assert.equal(h.context.window.CeasefireProject.applyProjectPaneSaved(before,result,'old'),true);
    assert.equal(h.byId('client').value,'Later client edit');assert.equal(h.app.state.dirty,true);assert.deepEqual(copy(h.app.state.inputs),inputs);
    const active=copy(h.app.state.projectFile);
    assert.equal(h.context.window.CeasefireProject.applyProjectPaneSaved(before,{...result,file:{...result.file,path:'C:/Other/B.cf.json'}},'old'),false);
    assert.deepEqual(copy(h.app.state.projectFile),active);
  });
  await check('Metadata cannot grant a refreshed file capability to a stale open workspace',async h=>{
    h.app.state.projectFile={path:'C:/Project/A.cf.json',revision:'open-revision',save_token:'open-token',project_status:'New'};
    const before=h.context.window.CeasefireProject.projectPaneSnapshot();
    const result={file:{...before.file,revision:'new-revision',save_token:'fresh-token'},details:{...before.details,contact_name:'Saved person'}};
    assert.equal(h.context.window.CeasefireProject.applyProjectPaneSaved(before,result,'different-disk-revision'),false);
    assert.equal(h.app.state.projectFile.save_token,'open-token');assert.equal(h.byId('project-contact-name').value,'');
  });
  await check('Current project identity accepts edits while Save is busy and still rejects replaced contexts',async h=>{
    const before=h.context.window.CeasefireProject.projectPaneSnapshot();h.app.state.projectBusy=true;
    const later={...before.details,client:'Later client',contact_name:'Later contact'};
    h.context.window.CeasefireProject.applyProjectPaneDraft(later,before.context);
    assert.equal(h.byId('client').value,'Later client');assert.equal(h.byId('project-contact-name').value,'Later contact');assert.equal(h.app.state.dirty,true);
    h.app.state.quoteContext++;
    assert.throws(()=>h.context.window.CeasefireProject.applyProjectPaneDraft({...later,client:'Stale client'},before.context),/current project changed/);
    assert.equal(h.byId('client').value,'Later client');
  });
  await check('Create Quote requires a saved project and edit access',async h=>{
    let mayEdit=false;
    h.context.window.ClassifireAccess={ready:Promise.resolve(),can:permission=>permission==='edit' && mayEdit};
    loadProjectPane(h);
    const pane=h.context.window.CeasefireProjectPane,create=h.byId('project-details-create-quote');
    await pane.openCurrent();
    assert.equal(create.disabled,true);
    await pane.leave();
    h.app.state.projectFile={save_token:'saved',project_no:'P-1',path:'C:/projects/one.cf.json'};
    await pane.openCurrent();
    assert.equal(create.disabled,true);
    await pane.leave();
    mayEdit=true;
    await pane.openCurrent();
    assert.equal(create.disabled,false);
  });
  await check('A held Save receipt keeps later pane edits and rejects unlinked clients without rejecting canonical Accounts',async h=>{
    h.byId('project-contact-name').value='Synthetic contact';h.byId('project-contact-email').value='contact@example.test';h.byId('project-contact-phone').value='0400000000';
    loadProjectPane(h);
    const pane=h.context.window.CeasefireProjectPane;await pane.openCurrent();
    const captured=copy(h.context.window.CeasefireProject.details());h.app.state.projectBusy=true;
    h.byId('project-pane-client').value='Later unlinked client';await h.byId('project-pane-client').emit('input');
    pane.projectSaved(captured);
    assert.equal(h.byId('client').value,'Later unlinked client');assert.equal(h.byId('project-pane-client').value,'Later unlinked client');
    await assert.rejects(()=>pane.beforeProjectSave(),/Choose an existing Company/);
    h.context.window.ClassifireContacts={createAccount:async()=>({id:'10000000-0000-0000-0000-000000000001',company:'Later canonical client'})};
    await h.byId('project-account-new').emit('click');
    pane.projectSaved(captured);
    assert.equal(h.byId('client').value,'Later canonical client');assert.equal(h.byId('project-pane-client').value,'Later canonical client');
    await pane.beforeProjectSave();assert.equal(h.app.state.dirty,true);
  });
  await check('Account pane drafts protect unload and close without becoming Project data',async h=>{
    h.app.state.initialized=true;h.app.state.dirty=false;h.app.state.configuration={inventory:{},rates:{}};h.app.state.draft=copy(h.app.state.configuration);
    h.app.state.quoteConfiguration=null;h.app.state.projectPricingDraft=null;h.context.window.CeasefireCalculators.hasUnsavedChanges=()=>false;
    let revision=1,pending=false;h.context.window.ClassifireContacts={hasUnsavedChanges:()=>true,hasPendingOperation:()=>pending,fingerprint:()=>String(revision)};
    const stamp=h.app.projectStamp();assert.equal(h.context.window.CeasefireDesktop.status().dirty,true);
    let prevented=false;h.windowListeners.beforeunload[0]({preventDefault(){prevented=true;}});assert.equal(prevented,true);
    const closing=h.app.reviewDesktopClose();await flush();assert.equal(h.byId('discard-dialog').open,true);
    assert.match(h.byId('discard-dialog').querySelector('p').textContent,/unsaved changes/);revision++;
    await h.byId('discard-dialog').close('confirm');assert.equal(await closing,false);assert.equal(h.app.projectStamp(),stamp);
    pending=true;assert.equal(h.context.window.CeasefireDesktop.status().busy,true);assert.equal(await h.app.reviewDesktopClose(),false);
    const calls=h.calls.length;await h.app.loadProject();assert.equal(h.calls.length,calls);assert.match(h.byId('app-message').textContent,/Company action/);
  });
  await check('All view changes review the Account pane while the current Contacts header preserves it',async h=>{
    h.app.state.currentView='contacts';let allow=false,leaves=0,activations=0;
    h.context.window.ClassifireContacts={leave:async()=>{leaves++;return allow;},activate:async()=>{activations++;}};
    await h.app.showView('home');assert.equal(h.app.state.currentView,'contacts');assert.equal(leaves,1);
    assert.equal(await h.app.requestViewNavigation('contacts'),true);assert.equal(activations,0);assert.equal(leaves,1);
    allow=true;await h.app.showView('home');assert.equal(h.app.state.currentView,'home');assert.equal(leaves,2);
  });
  await check('Project Contact selection links its Company, filters by that Company and clears dependent identity together',async h=>{
    h.byId('client').value='';
    const directory={accounts:[{id:'alpha',company:'Alpha Company'},{id:'beta',company:'Beta Company'}],contacts:[
      {id:'person-a',name:'Alex Same',account_id:'alpha',company:'Alpha Company',phone:'111',email:'alpha@example.test'},
      {id:'person-b',name:'Alex Same',account_id:'beta',company:'Stale Company label',phone:'222',email:'beta@example.test'},
      {id:'orphan',name:'Unlinked Person',account_id:null,company:'Alpha Company',phone:'333',email:''}]};
    const before=copy(directory);h.context.fetch=async path=>{assert.equal(path,'/api/contacts/directory');return{ok:true,json:async()=>copy(directory)};};
    loadProjectPane(h);
    const pane=h.context.window.CeasefireProjectPane,name=h.byId('project-pane-contact-name'),client=h.byId('project-pane-client'),options=h.byId('project-contact-options');
    const focus=async control=>{control.focus();await control.emit('focus');await flush();};
    const choices=()=>options.children.filter(item=>item.getAttribute('role')==='option');
    await pane.openCurrent();await focus(name);name.value='Alex';await name.emit('input');
    assert.deepEqual(choices().map(item=>item.textContent),['Alex Same','Alex Same']);
    await choices().find(item=>item.dataset.contactId==='person-b').emit('click');
    let details=h.context.window.CeasefireProject.details();assert.equal(details.account_id,'beta');assert.equal(details.client,'Beta Company');assert.equal(details.contact_id,'person-b');assert.equal(details.contact_phone,'222');
    h.byId('project-pane-contact-phone').value='Project override';await h.byId('project-pane-contact-phone').emit('input');
    await focus(name);assert.equal(choices().length,1);assert.equal(choices()[0].dataset.contactId,'person-b');assert.equal(h.byId('project-pane-contact-phone').value,'Project override');
    await pane.beforeProjectSave();
    await focus(client);client.value='Alpha Company';await client.emit('input');
    assert.equal(name.value,'');assert.equal(h.byId('project-pane-contact-phone').value,'');assert.equal(h.context.window.CeasefireProject.details().contact_id,'');
    await h.byId('project-account-options').children.find(item=>item.textContent==='Alpha Company').emit('click');
    await focus(name);name.value='Alex';await name.emit('input');await choices()[0].emit('click');
    await focus(client);client.value='';await client.emit('input');
    assert.equal(name.value,'');assert.equal(h.byId('project-pane-contact-phone').value,'');assert.equal(h.context.window.CeasefireProject.details().contact_id,'');
    client.value='Alpha';await client.emit('input');await h.byId('project-account-options').children.find(item=>item.textContent==='Alpha Company').emit('click');
    name.value='Manual person';await name.emit('input');h.byId('project-pane-contact-phone').value='Manual phone';await h.byId('project-pane-contact-phone').emit('input');
    await focus(client);client.value='Beta Company';await client.emit('input');await h.byId('project-account-options').children.find(item=>item.textContent==='Beta Company').emit('click');
    assert.equal(name.value,'Manual person');assert.equal(h.byId('project-pane-contact-phone').value,'Manual phone');
    name.value='';await name.emit('input');details=h.context.window.CeasefireProject.details();
    for(const key of ['client','account_id','contact_id','contact_name','contact_phone','contact_email'])assert.equal(details[key],'',key);
    await focus(name);name.value='Unlinked';await name.emit('input');await choices()[0].emit('click');details=h.context.window.CeasefireProject.details();
    assert.equal(details.client,'');assert.equal(details.account_id,'');assert.equal(details.contact_id,'orphan');assert.equal(details.contact_phone,'333');assert.deepEqual(directory,before);
  });
  await check('Legacy Client names filter Contact choices without silently rebasing the saved draft',async h=>{
    h.byId('client').value='  ALPHA   COMPANY  ';
    const directory={accounts:[{id:'alpha',company:'Alpha Company'},{id:'beta',company:'Beta Company'}],contacts:[
      {id:'legacy',name:'Legacy Contact',company:'Alpha Company',phone:'111'},
      {id:'other',name:'Other Contact',account_id:'beta',company:'Beta Company',phone:'222'}]};
    h.context.fetch=async()=>({ok:true,json:async()=>copy(directory)});
    loadProjectPane(h);await h.context.window.CeasefireProjectPane.openCurrent();
    const before=copy(h.context.window.CeasefireProject.details()),name=h.byId('project-pane-contact-name');name.focus();await name.emit('focus');await flush();
    const options=h.byId('project-contact-options').children.filter(item=>item.getAttribute('role')==='option');assert.equal(options.length,1);assert.equal(options[0].textContent,'Legacy Contact');
    assert.deepEqual(h.context.window.CeasefireProject.details(),before);await options[0].emit('click');
    const after=h.context.window.CeasefireProject.details();assert.equal(after.account_id,'alpha');assert.equal(after.client,'Alpha Company');assert.equal(after.contact_id,'legacy');
  });
  await check('Project Company defaults copy billing details once, preserve overrides and clear with Client',async h=>{
    const directory={accounts:[{id:'alpha',company:'Alpha Company',billing_address:'Alpha accounts\nPO Box 1',abn_acn:'ABN A'},
      {id:'beta',company:'Beta Company',billing_address:'Beta accounts',abn_acn:'ABN B'}],contacts:[]},before=copy(directory);
    h.context.fetch=async()=>({ok:true,json:async()=>copy(directory)});
    loadProjectPane(h);
    const pane=h.context.window.CeasefireProjectPane;await pane.openCurrent();
    const client=h.byId('project-pane-client'),billing=h.byId('project-pane-billing-address'),abn=h.byId('project-pane-abn-acn');
    const choose=async name=>{client.focus();await client.emit('focus');await flush();client.value=name;await client.emit('input');await h.byId('project-account-options').children.find(item=>item.textContent===name).emit('click');};
    await choose('Alpha Company');assert.equal(billing.value,'Alpha accounts\nPO Box 1');assert.equal(abn.value,'ABN A');
    billing.value='Project accounts\nPO Box 42';await billing.emit('input');
    await choose('Beta Company');assert.equal(billing.value,'Project accounts\nPO Box 42');assert.equal(abn.value,'ABN B');
    assert.equal(h.context.window.CeasefireProject.details().billing_address,'Project accounts\nPO Box 42');
    await pane.leave();await pane.openCurrent();assert.equal(billing.value,'Project accounts\nPO Box 42');assert.equal(abn.value,'ABN B');
    const contact=h.byId('project-pane-contact-name');contact.value='';await contact.emit('input');
    for(const key of ['client','billing_address','abn_acn'])assert.equal(h.context.window.CeasefireProject.details()[key],'');
    assert.deepEqual(directory,before);
  });
  await check('Commercial metadata rollback restores legacy custom titles and per-estimate identities exactly',async h=>{
    const api=h.context.window.CeasefireProject;
    for(const id of ['project-no','client','site-address','project-contact-name','project-contact-phone','project-contact-email','project-account-id','project-contact-id','project-billing-address','project-abn-acn'])h.byId(id).value='';
    h.app.state.legacyTitle='Legacy custom project';h.app.state.dirty=false;
    h.app.state.projectEstimates=[{id:'estimate-1',name:'Legacy',workspace:{estimate:{title:'Legacy custom project',project_no:'',client:'',site_address:'',inputs:{B15:123}}}},
      {id:'legacy-other',name:'Imported',workspace:{estimate:{title:'Imported custom title',project_no:'PN-HISTORICAL',client:'Historical Company',inputs:{B15:456}}}}];
    const before=copy(h.app.state.projectEstimates),baseline=api.captureCommercialDetailsEdit(),context=api.runtimeContext();
    api.applyCommercialDetails({client:'Temporary Company',account_id:'linked-company',site_address:'Temporary site'},context);
    assert.equal(h.app.state.dirty,true);
    api.applyCommercialDetails({client:'',account_id:'',site_address:''},context,baseline);
    assert.deepEqual(copy(h.app.state.projectEstimates),before);
    assert.equal(h.app.state.dirty,false);assert.equal(h.byId('quote-title').value,'Legacy custom project');
    assert.equal(api.details().project_no,'');
  });
  await check('Commercial metadata rollback keeps independent input edits and an existing dirty Project',async h=>{
    const api=h.context.window.CeasefireProject,context=api.runtimeContext(),before=copy(api.details());h.app.state.dirty=false;
    const baseline=api.captureCommercialDetailsEdit();api.applyCommercialDetails({site_address:'Temporary site'},context);
    h.app.state.inputs.B15=999;
    api.applyCommercialDetails({site_address:before.site_address},context,baseline);
    assert.equal(api.details().site_address,before.site_address);assert.equal(h.app.state.inputs.B15,999);assert.equal(h.app.state.dirty,true);
    const dirtyBaseline=api.captureCommercialDetailsEdit();api.applyCommercialDetails({site_address:'Another temporary site'},context);
    api.applyCommercialDetails({site_address:before.site_address},context,dirtyBaseline);assert.equal(h.app.state.dirty,true);
  });
  console.log(`${passed} project UI regression checks passed.`);
})().catch(error => { console.error(error); process.exitCode = 1; });
