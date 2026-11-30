const {themeIds}=require('./theme_navigation.cjs');
const {fillProjectDetails}=require('./project_actions.cjs');
// Real authored exports and portable current-project history on private storage.
const {chromium,expect}=require('@playwright/test');
const {openProjectSection,clickProjectControl,createNewProject}=require('./project_actions.cjs');
const {openCertificateEditor,generateCertificate}=require('./certification_generation.cjs');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..'),output=path.join(root,'.runtime/browser-qa',`project-documentation-${Date.now()}`);
fs.mkdirSync(output,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'project_documentation_fixture.py'),'--directory',output],{cwd:root,windowsHide:true});
let logs='',browser,page,info,base;server.stderr.on('data',value=>logs+=value);
const ready=new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error(logs||'Fixture startup timeout')),120000);
  server.stdout.on('data',value=>{text+=value;if(text.includes('\n')){clearTimeout(timer);try{resolve(JSON.parse(text.split('\n')[0]));}catch(error){reject(error);}}});
  server.once('error',reject);server.once('exit',code=>{clearTimeout(timer);reject(Error('Fixture exited '+code+': '+logs));});});
const errors=[],consoleErrors=[],checks=[],exportReceipts=[],sourceRequests=[],projectMutations=[];const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const sourceFiles=['static/documentation.js','static/documentation.css','static/app.js','static/downloads.js','static/calculators.js','static/penetration.js','static/takeoffs.js',
  'static/libraries.js','static/library-editor.js','static/certification.js','static/index.html','estimator/server.py','estimator/project_documentation.py',
  'estimator/documentation_catalog.py','estimator/certification_projects.py','estimator/project_library.py','estimator/project_file.py','scripts/build_windows.py'];
const sourceHashes=Object.fromEntries(sourceFiles.map(file=>[file,digest(fs.readFileSync(path.join(root,file)))]));
const choose=file=>fs.writeFileSync(path.join(output,'dialog-mode.json'),JSON.stringify({file}));
async function idle(){await page.waitForFunction(()=>{const state=window.CeasefireDesktop?.status();return state?.ready&&!state.busy;},null,{timeout:180000});}
async function api(route){const response=await page.request.get(base+route);assert.equal(response.status(),200,await response.text());return response.json();}
async function documentation(){await openProjectSection(page,'documentation');await expect(page.locator('#documentation-pdf-rows button')).not.toHaveCount(0,{timeout:30000});await idle();}
async function reveal(kind){
  const row=page.locator('.documentation-table tr[data-document-kind="'+kind+'"]');
  if(await row.count() && !await row.isVisible()){
    await row.locator('xpath=preceding-sibling::tr[contains(@class,"documentation-group")][1]').getByRole('button').click();
  }
}
async function revisions(kind,count){await documentation();await reveal(kind);const button=page.locator(`button[data-revisions-kind="${kind}"]`);await expect(button).toHaveText(`View Revisions (${count})`);await button.click();
  await expect(button.locator('.documentation-revision-count')).toHaveCount(count>0?1:0);
  if(count>0)await expect(button.locator('.documentation-revision-count')).toHaveCSS('color','rgb(255, 255, 255)');
  await expect(button).toHaveAttribute('aria-expanded','true');await expect(page.locator('#documentation-revisions-pane')).toBeVisible();await expect(page.locator('#documentation-revisions-list a:not([download])')).toHaveCount(count);}
async function snapshots(){return page.evaluate(()=>({calculators:window.CeasefireCalculators.projectSnapshot(),penetration:window.CeasefirePenetrations.projectSnapshot(),
  configuration:window.CeasefireProject.configuration(),details:window.CeasefireProject.details()}));}
async function save(){const waiting=page.waitForResponse(response=>response.request().method()==='POST'&&/^\/api\/project\/save(?:-as)?$/.test(new URL(response.url()).pathname),{timeout:180000});
  waiting.catch(()=>{});await clickProjectControl(page,'Save');const response=await waiting;assert.equal(response.status(),200,await response.text());const result=await response.json();
  assert.equal(result.cancelled,false,JSON.stringify(result));assert.ok(result.file?.save_token);await expect(page.locator('#project-save-state')).toHaveText('Saved project',{timeout:180000});await idle();return {result,payload:response.request().postDataJSON()};}
async function oldFile(item,scope){const response=await page.request.get(base+'/api/documentation/'+item.id+'?workspace='+scope);assert.equal(response.status(),200,await response.text());
  const bytes=await response.body();assert.equal(digest(bytes),item.sha256);assert.equal(bytes.length,item.size);return bytes;}
async function holdFinalHistory(trigger){
  let release,entered,timer,heldRequest=Promise.resolve(),routeError=null;const gate=new Promise(resolve=>{release=resolve;}),arrival=new Promise(resolve=>{entered=resolve;}),matcher=/\/api\/documentation\?workspace=/;let held=false;
  await page.route(matcher,route=>{
    const first=!held;if(first)held=true;
    const handling=(async()=>{if(first){entered();await gate;}await route.continue();})().catch(error=>{routeError=error;});
    if(first)heldRequest=handling;return handling;
  });
  try{await trigger();await Promise.race([arrival,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('The source export did not refresh its captured history.')),60000);})]);
    const busy=page.locator('.documentation-download-button[aria-busy="true"]');await expect(busy).toHaveCount(1);
    assert.equal(await busy.evaluate(button=>getComputedStyle(button,'::after').content),'none');
    checks.push('The busy download button retains its download icon without a circular spinner');
    assert.equal(await page.evaluate(()=>window.CeasefireDocumentation.hasPendingOperation()),true);const mutations=projectMutations.length,scope=await page.evaluate(()=>window.CeasefireCertification.sessionId());
    await page.locator('#save-current-project').click();await expect(page.locator('#app-message')).toHaveText('Finish the current file operation before saving the project.');
    await openProjectSection(page,'quotes');await page.locator('#new-quote').click();await expect(page.locator('#app-message')).toHaveText('Finish the download and its project save before replacing a project.');
    assert.equal(await page.evaluate(()=>window.CeasefireCertification.sessionId()),scope);assert.equal(projectMutations.length,mutations);await expect(page.locator('#client')).toHaveValue('SYNTHETIC DOCUMENTATION QA');
    checks.push('Save and New are blocked while the final captured history response is still pending, without replacing the project');
  }finally{clearTimeout(timer);release();await heldRequest;await page.unroute(matcher);}
  if(routeError)throw routeError;
}
async function download(kind,endpoint,{reviewPending=false,expectedTheme}={}){await documentation();
  const tableColumns=await page.locator('.documentation-table').evaluateAll(tables=>tables.map(table=>[...table.querySelectorAll('thead th')].map(cell=>{const box=cell.getBoundingClientRect();return {left:box.left,width:box.width};})));
  assert.ok(Math.abs(tableColumns[0][2].left-tableColumns[1][2].left)<1,'PDF and XLSX downloads align');
  assert.ok(tableColumns[0].slice(1).every(column=>Math.abs(column.width-tableColumns[0][1].width)<1),'PDF action columns have equal widths');const before=await snapshots(),savedBefore=fs.readFileSync(info.project);
  const waiting=page.waitForResponse(response=>response.request().method()==='POST'&&new URL(response.url()).pathname===endpoint,{timeout:180000});waiting.catch(()=>{});
  await reveal(kind);const trigger=()=>page.locator(`button[data-document-kind="${kind}"]`).click();if(reviewPending)await holdFinalHistory(trigger);else await trigger();const response=await waiting;assert.equal(response.status(),200,await response.text());const saved=await response.json();
  if(expectedTheme){
    const headers=response.request().headers();
    assert.equal(headers['x-estimator-document-theme'],expectedTheme);
    assert.equal(headers['x-estimator-pdf-palette'],kind.endsWith('.pdf')?'selected':undefined);
  }
  assert.equal(saved.saved,true);assert.ok(saved.documentation?.item,JSON.stringify(saved));assert.equal(saved.documentation.item.kind,kind);
  const relative=path.relative(output,saved.path);assert.ok(relative&&!relative.startsWith('..')&&!path.isAbsolute(relative),'Generated export stays inside private fixture');
  const bytes=fs.readFileSync(saved.path),item=saved.documentation.item;assert.equal(digest(bytes),item.sha256);
  assert.equal(bytes.subarray(0,kind.endsWith('.xlsx')?2:5).toString(),kind.endsWith('.xlsx')?'PK':'%PDF-');
  await expect(page.locator(`button[data-revisions-kind="${kind}"]`)).toHaveText(`View Revisions (${item.revision})`,{timeout:30000});await revisions(kind,item.revision);await idle();
  assert.deepEqual(await snapshots(),before,'An export retains all calculator inputs, price snapshots, schedule data and project details');
  assert.equal(saved.destination,'project');assert.equal(path.dirname(saved.path),path.dirname(info.project));
  assert.notEqual(digest(fs.readFileSync(info.project)),digest(savedBefore),'A successful download saves its updated project history afterwards');
  const persisted=JSON.parse(fs.readFileSync(info.project));assert.equal(persisted.documentation.revision_count,(await api('/api/documentation?workspace='+saved.documentation.workspace_id)).workspace_revision);
  assert.deepEqual(await oldFile(item,saved.documentation.workspace_id),bytes);exportReceipts.push({kind,revision:item.revision,path:saved.path,sha256:item.sha256});return item;}
async function confirmIfNeeded(){const dialog=page.locator('#discard-dialog');if(await dialog.isVisible())await dialog.locator('[value="confirm"]').click();}
async function load(file){choose(file);await openProjectSection(page,'quotes');const waiting=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/project/open',{timeout:180000});waiting.catch(()=>{});
  await page.locator('#load-project').click();const response=await waiting;assert.equal(response.status(),200,await response.text());
  await expect(page.locator('#discard-dialog')).toBeVisible({timeout:180000});await confirmIfNeeded();await expect(page.locator('#project-save-state')).toHaveText('Saved project',{timeout:180000});await idle();}
function publicHistory(model){return model.items.map(({url,...item})=>item).sort((a,b)=>a.id.localeCompare(b.id));}
function checkCompanions(project,folder){
  const manifest=project.documentation;assert.ok(manifest);const documentRoot=path.join(folder,manifest.companion_folder),manifestPath=path.join(documentRoot,manifest.manifest_sha256+'.json');
  const bytes=fs.readFileSync(manifestPath);assert.equal(digest(bytes),manifest.manifest_sha256);assert.equal(bytes.length,manifest.manifest_size);
  const metadata=JSON.parse(bytes);assert.equal(metadata.workspace_revision,3);for(const item of metadata.revisions){const file=path.join(documentRoot,'blobs',item.sha256+(item.media_type==='application/pdf'?'.pdf':'.xlsx'));
    assert.equal(digest(fs.readFileSync(file)),item.sha256);}
  const certificates=project.certifications;assert.equal(certificates.document_count,1);assert.equal(certificates.revision_count,1);
  const archive=path.join(folder,certificates.companion_folder,certificates.archive_sha256+'.zip');assert.equal(digest(fs.readFileSync(archive)),certificates.archive_sha256);
}
(async()=>{
  info=await ready;assert.notEqual(info.port,8765);base='http://127.0.0.1:'+info.port;
  browser=await chromium.launch({headless:true,...(process.env.CEASEFIRE_BROWSER_EXECUTABLE?{executablePath:process.env.CEASEFIRE_BROWSER_EXECUTABLE}:{})});
  page=await browser.newPage({viewport:{width:1280,height:1000}});page.setDefaultTimeout(60000);
  page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
  page.on('request',request=>{if(request.method()==='POST'&&/\/(?:report\.pdf|quote-report|template|item\.(?:pdf|xlsx)|register\.xlsx|revisions)$/.test(new URL(request.url()).pathname))sourceRequests.push({path:new URL(request.url()).pathname,body:request.postDataJSON()});});
  page.on('request',request=>{if(request.method()==='POST'&&/^\/api\/(?:project\/(?:save|save-as|open)|certifications\/workspaces)$/.test(new URL(request.url()).pathname))projectMutations.push(new URL(request.url()).pathname);});
  await page.goto(base+'/');await idle();await page.locator('#estimate-navigation-toggle').click();
  await fillProjectDetails(page,{'client':'SYNTHETIC DOCUMENTATION QA'});await expect(page.locator('#project-no')).toHaveAttribute('readonly','');await fillProjectDetails(page,{'site-address':'Synthetic test address - no installation claim'});
  choose('project-a.cf.json');await save();console.log('Project A saved on disposable storage.');const baseline=await snapshots();
  await documentation();const catalog=(await api('/api/documentation/catalog')).documents;
  await expect(page.locator('#view-documentation .documentation-table thead tr').first().locator('th')).toHaveText(['Document','Previous revisions','Download','PDF cover sheet','Actions']);
  const breakdown=page.locator('tr[data-document-kind="estimate.summary.pdf"]');await expect(breakdown.locator('td').first()).toHaveText('Breakdown');
  await expect(breakdown).toBeHidden();await reveal('estimate.summary.pdf');
  await expect(breakdown.locator('.documentation-download-button')).toHaveAccessibleName('Download Breakdown');
  await expect(page.locator('#documentation-pdf-rows tr[data-document-kind="estimate.summary.pdf"] + tr')).toHaveAttribute('data-document-kind','takeoff.markups.pdf');
  const sheets=page.locator('#documentation-xlsx-rows'),schedules=sheets.getByRole('button',{name:'Schedules',exact:true});
  await expect(schedules).toHaveAttribute('aria-expanded','false');
  await expect(sheets.locator('tr[data-document-kind="firestopping.schedule.xlsx"]')).toBeHidden();
  await schedules.click();
  await expect(sheets.locator('tr[data-document-kind="firestopping.schedule.xlsx"]')).toBeVisible();
  await expect(page.locator('#documentation-pdf-rows').getByRole('button',{name:'Schedules',exact:true})).toHaveAttribute('aria-expanded','false');
  for(const format of ['pdf','xlsx']){
    const buttons=page.locator(`#documentation-${format}-rows .documentation-download-button`);
    const reference=page.locator(format==='pdf'?'#estimate-open-quote .download-format-icon':'#calculator-excel .download-format-icon');
    const expected=await reference.innerHTML();
    const icons=buttons.locator('.download-format-icon[aria-hidden="true"]');
    assert.equal(await icons.count(),await buttons.count());
    for(const icon of await icons.all())assert.equal(await icon.innerHTML(),expected);
    if(format==='xlsx'){
      assert.ok(await buttons.filter({visible:true}).evaluateAll(controls=>controls.every(control=>{
        const box=control.getBoundingClientRect(),label=control.querySelector('.download-format').getBoundingClientRect();
        return label.right<=box.right-3;
      })), 'The XLSX label fits inside its compact download control');
      const sample=buttons.filter({visible:true}).first();
      for(const theme of themeIds){
        await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
        await page.mouse.move(0,0);
        for (const rows of ['#documentation-pdf-rows', '#documentation-xlsx-rows']) {
          const group = page.locator(rows).getByRole('button',{name:'Schedules',exact:true});
          const surface = group.locator('xpath=ancestor::th');
          const background = await surface.evaluate(cell => getComputedStyle(cell).backgroundColor);
          await expect(group).toHaveCSS('color','rgb(255, 255, 255)');
          await group.hover();
          await expect(group).toHaveCSS('color','rgb(255, 216, 0)');
          await expect(group).toHaveCSS('text-decoration-line','underline');
          await expect(group).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
          await expect(surface).toHaveCSS('background-color',background);
        }
        await expect.poll(()=>buttons.evaluateAll(controls=>[...new Set(controls.map(button=>getComputedStyle(button).backgroundColor))]))
          .toEqual(['rgb(22, 116, 71)']);
        await sample.hover();
        await expect(sample).toHaveCSS('background-color','rgb(13, 94, 56)');
        await page.locator('#theme-toggle').evaluate(toggle=>toggle.click());
      }
    }
  }
  const omittedPdfRows=new Set(['firestopping.current_item.pdf','library.technical.item.pdf','takeoff.pdf_tools.pdf','takeoff.defect_reports.matrix.pdf','takeoff.service_plans.matrix.pdf','statements.pdf']);
  const omittedXlsxRows=new Set(['firestopping.current_item.xlsx','library.technical.item.xlsx','pricing.library.xlsx',
    ...['steel_vermiculite','steel_intumescent','steel_board','ductwork'].map(id=>`calculator.${id}.template.xlsx`),
    ...['steel','duct','walls_floors','defect_reports','service_plans'].map(id=>`takeoff.${id}.register.xlsx`)]);
  await expect(page.locator('#documentation-pdf-rows tr[data-document-kind]')).toHaveCount(catalog.filter(row=>row.format==='pdf'&&!omittedPdfRows.has(row.id)).length);
  const pdfRows=page.locator('#documentation-pdf-rows');
  await expect(pdfRows.locator('.documentation-group-heading')).toHaveText(['Schedules','Inspections','Registers','Product summaries','Other documents']);
  const inspections=pdfRows.getByRole('button',{name:'Inspections',exact:true});
  const registers=pdfRows.getByRole('button',{name:'Registers',exact:true});
  await expect(inspections).toHaveAttribute('aria-expanded','false');
  await expect(registers).toHaveAttribute('aria-expanded','false');
  await pdfRows.getByRole('button',{name:'Other documents',exact:true}).click();
  const visibleRows=pdfRows.locator('tr[data-document-kind]:visible');
  await expect(visibleRows).toHaveCount(0);
  await inspections.press('Enter');
  await expect(visibleRows.locator('.documentation-name')).toHaveText(['Passive Fire Inspections','Duct Inspections','Structural Steel Inspections']);
  await registers.click();
  await expect(inspections).toHaveAttribute('aria-expanded','true');
  await inspections.click();
  await expect(visibleRows.locator('.documentation-name')).toHaveText(['Passive Fire Register','Duct Register','Structural Steel Register']);
  await registers.click();
  await expect(visibleRows).toHaveCount(0);
  for(const kind of omittedPdfRows)await expect(page.locator(`tr[data-document-kind="${kind}"]`)).toHaveCount(0);
  await expect(page.locator('#documentation-xlsx-rows tr[data-document-kind]')).toHaveCount(catalog.filter(row=>row.format==='xlsx'&&!omittedXlsxRows.has(row.id)).length);
  for(const kind of omittedXlsxRows){assert.ok(catalog.some(row=>row.id===kind),'Source export identity remains in the catalog');await expect(page.locator(`tr[data-document-kind="${kind}"]`)).toHaveCount(0);}
  assert.ok(catalog.some(row=>row.id==='firestopping.current_item.pdf'));assert.ok(!catalog.some(row=>row.id==='library.firestopping.item.pdf'));
  await expect(page.locator('#documentation-pdf-rows a,#documentation-xlsx-rows a')).toHaveCount(0);checks.push('Requested PDF/XLSX rows are omitted while their server export identities and history remain available');
  await revisions('estimate.summary.pdf',0);await expect(page.locator('#documentation-revisions-list')).toContainText('No revisions generated in this project.');
  await page.locator('#documentation-revisions-heading').press('Escape');await expect(page.locator('#documentation-revisions-pane')).toBeHidden();
  await expect(page.locator('button[data-revisions-kind="estimate.summary.pdf"]')).toBeFocused();
  const a=await page.evaluate(()=>window.CeasefireCertification.sessionId());
  const estimateOne=await download('estimate.summary.pdf','/api/quote-report',{reviewPending:true});const firstBytes=await oldFile(estimateOne,a);
  await page.locator('#settings-navigation-toggle').click();
  const palette=page.locator('#document-theme-toggle');
  for(let i=0;i<7&&await palette.getAttribute('data-palette')!=='monochrome';i++)await palette.click();
  await expect(palette).toHaveAttribute('data-palette','monochrome');
  await expect(palette).toHaveAccessibleName(/Document theme: Monochrome\./);
  const estimateTwo=await download('estimate.summary.pdf','/api/quote-report',{expectedTheme:'monochrome'});assert.equal(estimateOne.revision,1);assert.equal(estimateTwo.revision,2);assert.notEqual(estimateOne.id,estimateTwo.id);
  const register=await download('calculator.steel_board.register.xlsx','/api/calculators/steel_board/register.xlsx',{expectedTheme:'ceasefire'});assert.equal(register.revision,1);assert.equal(register.filename,'STEEL_SCHEDULE_BOARD-R1.xlsx');
  assert.deepEqual(await snapshots(),baseline);checks.push('Two real PDF revisions and one real XLSX use original validated exporters with all calculation data unchanged');

  // Certification is an existing validated preparation workflow, not a second
  // renderer or an unreviewed auto-filled compliance statement.
  await reveal('certification');await page.locator('button[data-document-kind="certification"]').click();await expect(page.locator('#view-certification')).toBeVisible();await idle();
  await expect(page.locator('#certification-board')).toHaveCount(0);await expect(page.locator('#certification-editor')).toBeVisible();
  await openCertificateEditor(page);
  const required=['client','project','address','location_area','statement_of_compliance','australian_standards','ncc_clauses','approved_design','additional_standards','other_references','exclusions','materials_manufacturers','fire_resistance_level','name','position','qualification','accreditation'];
  for(const field of required)await page.locator('#certification-'+field).fill(field==='client'?'SYNTHETIC DOCUMENTATION QA':'N/A - synthetic browser fixture');
  await generateCertificate(page,1);await idle();
  const certificateId=await page.locator('#certification-document').inputValue();assert.ok(certificateId);
  await documentation();await revisions('certification',1);const historyA=await api('/api/documentation?workspace='+a);
  assert.equal(historyA.workspace_revision,3);assert.equal(historyA.items.length,4);assert.equal(historyA.items.filter(item=>item.kind==='certification').length,1);
  const readBefore=publicHistory(historyA);for(const item of historyA.items)await oldFile(item,a);
  await revisions('estimate.summary.pdf',2);
  const revisionLink=page.locator(`#documentation-revisions-list a[href="${estimateOne.url}"]`);
  await expect(revisionLink).toHaveAttribute('target','_blank');await expect(revisionLink).toHaveAttribute('rel','noopener noreferrer');
  const mutationsBeforePreview=projectMutations.length;
  const popupPromise=page.waitForEvent('popup');
  const previewRequest=page.context().waitForEvent('request',request=>request.url()===base+estimateOne.url);
  await revisionLink.click();const preview=await popupPromise;
  // Headless Chromium may hand the PDF to a download and leave its new tab at
  // about:blank. Verify the real navigation response rather than its PDF UI.
  const navigation=await previewRequest;assert.equal(navigation.isNavigationRequest(),true);
  const previewResponse=await navigation.response();assert.ok(previewResponse);
  assert.equal(previewResponse.status(),200);
  assert.match(previewResponse.headers()['content-type'],/^application\/pdf/);
  assert.match(previewResponse.headers()['content-disposition'],/^inline;/);
  await preview.close();
  assert.equal(projectMutations.length,mutationsBeforePreview);
  checks.push('Clicking a frozen PDF revision opens its exact scoped URL in a new tab without writing the project or appending history');
  assert.deepEqual(publicHistory(await api('/api/documentation?workspace='+a)),readBefore);assert.deepEqual(await oldFile(estimateOne,a),firstBytes);
  checks.push('Current-project certificate appears without copying it into a second store; opening old PDFs/XLSX adds no revision');

  const savedA=await save(),projectA=JSON.parse(fs.readFileSync(info.project));checkCompanions(projectA,output);assert.equal(projectA.documentation.revision_count,3);
  const originalHash=digest(fs.readFileSync(info.project));
  // Save As is a native API operation; the application intentionally has a
  // single Save button. Reuse its exact reviewed capture, with a second private
  // dialog destination, rather than inventing another snapshot implementation.
  const {save_token:_destination,...saveAsCapture}=savedA.payload;
  choose('portable/project-copy.cf.json');const copyReply=await page.request.post(base+'/api/project/save-as',{data:saveAsCapture});assert.equal(copyReply.status(),200,await copyReply.text());
  const copyReceipt=await copyReply.json();assert.equal(copyReceipt.cancelled,false);const copyPath=path.join(output,'portable','project-copy.cf.json');assert.ok(fs.existsSync(copyPath));
  const copied=JSON.parse(fs.readFileSync(copyPath));assert.deepEqual(copied.documentation,projectA.documentation);assert.deepEqual(copied.certifications,projectA.certifications);checkCompanions(copied,path.dirname(copyPath));
  const copiedHash=digest(fs.readFileSync(copyPath));const moved=path.join(output,'moved');fs.renameSync(path.join(output,'portable'),moved);checkCompanions(copied,moved);assert.equal(digest(fs.readFileSync(info.project)),originalHash);
  checks.push('Native Save and Save As publish exact hash-verified document/certificate companions, portable together to another folder');

  choose('project-b.cf.json');await createNewProject(page,{client:'Documentation Project B'});
  await expect(page.locator('#client')).toHaveValue('Documentation Project B');await idle();await documentation();
  const b=await page.evaluate(()=>window.CeasefireCertification.sessionId());assert.notEqual(b,a);await expect(page.locator('#documentation-pdf-rows a,#documentation-xlsx-rows a')).toHaveCount(0);
  await expect(page.locator('#documentation-revisions-pane')).toBeHidden();await expect(page.locator('#documentation-revisions-list a')).toHaveCount(0);
  assert.deepEqual((await api('/api/documentation?workspace='+b)).items,[]);
  for(const item of historyA.items){const foreign=await page.request.get(base+'/api/documentation/'+item.id+'?workspace='+b);assert.equal(foreign.status(),404);}
  await openProjectSection(page,'certification');await openCertificateEditor(page);await expect(page.locator(`#certification-document option[value="${certificateId}"]`)).toHaveCount(0);
  await page.locator('#certification-client').fill('Unsaved synthetic Project B certificate draft');
  checks.push('New Project B starts empty and cannot read any Project A document or certificate through its own scope');
  await load('moved/project-copy.cf.json');await expect(page.locator('#client')).toHaveValue('SYNTHETIC DOCUMENTATION QA');await documentation();
  const restored=await page.evaluate(()=>window.CeasefireCertification.sessionId());assert.notEqual(restored,a);assert.notEqual(restored,b);
  const after=await api('/api/documentation?workspace='+restored);assert.equal(after.project_id,historyA.project_id);assert.deepEqual(publicHistory(after),readBefore);
  await revisions('estimate.summary.pdf',2);await revisions('calculator.steel_board.register.xlsx',1);
  for(const item of after.items)await oldFile(item,restored);assert.deepEqual(await oldFile(estimateOne,restored),firstBytes);
  await openProjectSection(page,'certification');await openCertificateEditor(page);await expect(page.locator('#certification-document')).toHaveValue(certificateId);await expect(page.locator('#certification-revisions a')).toHaveCount(1);
  await documentation();assert.equal((await api('/api/documentation?workspace='+restored)).workspace_revision,3);assert.equal(digest(fs.readFileSync(path.join(moved,'project-copy.cf.json'))),copiedHash);
  checks.push('Loading the moved project restores all immutable links, revision numbers, exact file hashes and only its own certificate');
  for(const width of [1280,671,390]){await page.setViewportSize({width,height:1000});await expect(page.locator('#documentation-heading')).toBeVisible();
    const layout=await page.evaluate(()=>({pane:document.querySelector('#documentation-revisions-pane').getBoundingClientRect().toJSON(),tables:document.querySelector('.documentation-tables').getBoundingClientRect().toJSON(),width:document.documentElement.scrollWidth,viewport:innerWidth}));
    assert.ok(layout.width<=layout.viewport,JSON.stringify(layout));if(width>900)assert.ok(layout.pane.right<=layout.tables.left);else assert.ok(layout.pane.bottom<=layout.tables.top);
    await page.screenshot({path:path.join(output,'documentation-'+width+'.png'),fullPage:true});}
  // Cold calculator loads are allowed; each authored document invokes exactly
  // its existing source export once, and old-history reads invoke none.
  assert.equal(sourceRequests.filter(request=>request.path==='/api/quote-report').length,2);
  assert.equal(sourceRequests.filter(request=>request.path==='/api/calculators/steel_board/register.xlsx').length,1);
  assert.equal(sourceRequests.filter(request=>/^\/api\/certifications\/.+\/revisions$/.test(request.path)).length,1);
  assert.deepEqual(Object.fromEntries(sourceFiles.map(file=>[file,digest(fs.readFileSync(path.join(root,file)))])),sourceHashes,'Production sources stayed fixed for this browser receipt');
  assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,checks,exports:exportReceipts,sourceRequests,sourceHashes,project:info.project,movedProject:path.join(moved,'project-copy.cf.json'),errors,consoleErrors},null,2));
  console.log('PASS: Project Documentation real PDF/XLSX revisions, current-project isolation and native portable Save/Load. '+output);
})().catch(async error=>{console.error(error);console.error(logs);if(page){console.error(await page.locator('#app-message').textContent().catch(()=>''));console.error(await page.locator('#documentation-status').textContent().catch(()=>''));await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});}
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:false,error:String(error),checks,exports:exportReceipts,sourceRequests,sourceHashes,errors,consoleErrors},null,2));process.exitCode=1;})
  .finally(async()=>{fs.writeFileSync(path.join(output,'server.log'),logs);await browser?.close();server.kill();});
