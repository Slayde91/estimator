// Manufacturer metadata is tested through real UI, native files and disposable storage.
const {chromium,expect}=require('@playwright/test');
const {spawn,spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const {chooseLibrary}=require('./section_navigation.cjs');
const {clickProjectControl,prepareProjectForSave}=require('./project_actions.cjs');
const {referenceExport}=require('./reference_export.cjs');
const root=path.resolve(__dirname,'../..'),python=process.env.CEASEFIRE_PYTHON||'python';
const output=path.join(root,'.runtime/browser-qa',`pricing-manufacturers-${Date.now()}`);fs.mkdirSync(output,{recursive:true});
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const sources=['static/app.js','static/pricing-groups.js','static/pricing-groups.css','static/styles.css',
  'estimator/active_pricing.py','estimator/catalog.py','estimator/pricing_workbook.py','estimator/pricing_manufacturers.py','data/pricing_manufacturers.json'];
const sourceHashes=Object.fromEntries(sources.map(name=>[name,hash(fs.readFileSync(path.join(root,name)))]));
const server=spawn(python,[path.join(__dirname,'project_library_fixture.py'),'--directory',output],{cwd:root,windowsHide:true});
let logs='',browser,page,info,owner,base,projectBytes,frozen,canonicalBefore,canonicalImported;
server.stderr.on('data',value=>logs+=value);
const ready=new Promise((resolve,reject)=>{let data='';const timer=setTimeout(()=>reject(Error(logs||'Fixture timeout')),120000);
  server.stdout.on('data',value=>{data+=value;if(data.includes('\n')){clearTimeout(timer);resolve(JSON.parse(data.split('\n')[0]));}});
  server.once('error',reject);server.once('exit',code=>{clearTimeout(timer);reject(Error(`Fixture exited ${code}: ${logs}`));});});
const errors=[],consoleErrors=[],evidence={layouts:[],checkpoints:[]};
const standaloneId='browser-standalone-primer', legacyRatePrice=401.25;
async function idle(){await page.waitForFunction(()=>{const status=window.CeasefireDesktop?.status();return status?.ready&&!status.busy;},null,{timeout:120000});}
async function api(route){const reply=await page.request.get(base+route);assert.equal(reply.status(),200,await reply.text());return reply.json();}
async function projectState(){await idle();return page.evaluate(()=>({configuration:window.CeasefireProject.configuration(),details:window.CeasefireProject.details(),calculators:window.CeasefireCalculators.projectSnapshot(),penetration:window.CeasefirePenetrations.projectSnapshot(),inputs:[...document.querySelectorAll('#main-estimate-form input,#main-estimate-form select,#main-estimate-form textarea')].map(node=>[node.id,node.type,node.value,node.checked]),totals:[...document.querySelectorAll('[id^="sum-"]')].map(node=>[node.id,node.textContent])}));}
function analyze(configuration,label){
  const file=path.join(output,`${label}-configuration.json`);fs.writeFileSync(file,JSON.stringify(configuration));
  const reply=spawnSync(python,['-c',`import json,sys
from estimator.catalog import effective_catalog
c=effective_catalog(json.load(open(sys.argv[1],encoding='utf-8')))
def clean(value):
 if isinstance(value,list):return [clean(item) for item in value]
 if isinstance(value,dict):
  result={key:clean(item) for key,item in value.items() if key!='manufacturer'}
  if isinstance(result.get('source'),dict):result['source'].pop('manufacturer_assignment',None)
  return result
 return value
owner=next(item for item in c['inventory'] if item['id']==sys.argv[2])
linked=[dict(group=group,**rate) for group,rates in c['rate_groups'].items() for rate in rates if rate.get('inventory_id')==sys.argv[2]]
print(json.dumps(dict(canonical=clean(c),owner=owner,linked=linked)))`,file,owner.id],{cwd:root,windowsHide:true,encoding:'utf8'});
  assert.equal(reply.status,0,`${reply.stdout}\n${reply.stderr}`);return JSON.parse(reply.stdout);
}
async function checkpoint(label,manufacturer,configuration,expected=canonicalBefore){
  const current=analyze(configuration||await api('/api/configuration'),label);
  assert.deepEqual(current.canonical,expected,'Every identity, price, markup, rate, yield, property and unrelated source value remains exact');
  assert.equal(current.owner.manufacturer,manufacturer);assert.ok(current.linked.length>0);
  for(const rate of current.linked)assert.equal(rate.manufacturer,manufacturer,'Linked use follows its one inventory owner');
  assert.deepEqual(await projectState(),frozen,'Global metadata edits never alter the frozen current project or calculator drafts/totals');
  assert.deepEqual(fs.readFileSync(info.project),projectBytes,'Global metadata edits never rewrite the saved project file');
  evidence.checkpoints.push({label,manufacturer,linkedUses:current.linked.map(rate=>({id:rate.id,group:rate.group})),numericAndProjectStateUnchanged:true});return current;
}
const row=()=>page.locator(`#pricing-body tr[data-price-kind="inventory"][data-price-id="${owner.id}"]`);
const field=()=>row().locator('[data-price-field="Manufacturer"]');
const groupPopup=name=>page.locator(`.pricing-group-popup[data-pricing-group-field="${name}"]`);
function groupChoice(popup,key){
  return popup.locator(`input[type="checkbox"][value="${key}"]`);
}
async function assertPopupFits(popup,width){
  const bounds=await popup.boundingBox();
  const height=page.viewportSize().height;
  assert.ok(bounds&&bounds.x>=-1&&bounds.x+bounds.width<=width+1&&bounds.y>=-1&&bounds.y+bounds.height<=height+1,
    'Group dropdown is reachable at '+width);
}
async function findOwner(){await page.locator('#rate-group').selectOption('');await page.locator('#pricing-search').fill(owner.name);await expect(row()).toHaveCount(1);}
async function editManufacturer(value){await field().fill(value);await field().press('Tab');await expect(field()).toHaveValue(value);}
async function saveLibrary(){
  await page.locator('#save-pricing').click();const dialog=page.getByRole('dialog',{name:'Save Pricing Library?',exact:true});await expect(dialog).toBeVisible();
  const pending=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/configuration'&&reply.request().method()==='PUT');
  await dialog.getByRole('button',{name:'Save',exact:true}).click();const reply=await pending;assert.equal(reply.status(),200,await reply.text());
  await expect(page.locator('#save-pricing')).toBeEnabled();await expect(page.locator('#app-message')).toContainText('Pricing library saved.');await idle();return reply.request().postDataJSON();
}
async function reopenProject(){
  await page.reload();await idle();
  const pending=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/project/open');await clickProjectControl(page,'Load');const reply=await pending;assert.equal(reply.status(),200,await reply.text());
  await page.locator('#discard-dialog').getByRole('button',{name:'Load Project',exact:true}).click();await expect(page.locator('#project-save-state')).toHaveText('Saved project',{timeout:120000});await idle();
}
async function reloadFrozenProject(){
  await reopenProject();
  assert.deepEqual(await projectState(),frozen,'Reloading the original project restores its exact frozen prices and drafts');
  await chooseLibrary(page,'pricing');await page.locator('#pricing-scope').selectOption('library');await expect(page.locator('#pricing-scope')).toHaveValue('library');await findOwner();
}
async function importWorkbook(file,accept){
  await page.locator('[aria-controls="pricing-document-actions"]').click();const choosing=page.waitForEvent('filechooser');await page.locator('#import-pricing').click();const chooser=await choosing;
  const pending=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/pricing/import');await chooser.setFiles(file);const reply=await pending;assert.equal(reply.status(),200,await reply.text());
  const preview=await reply.json();await expect(page.getByRole('dialog',{name:'Review imported pricing',exact:true})).toBeVisible();
  const analyzed=analyze(preview.configuration,accept?'excel-accepted-preview':'excel-cancelled-preview');assert.deepEqual(analyzed.canonical,canonicalImported);assert.equal(analyzed.owner.manufacturer,'QA Excel manufacturer');
  for(const rate of analyzed.linked)assert.equal(rate.manufacturer,'QA Excel manufacturer');
  await page.getByRole('dialog',{name:'Review imported pricing',exact:true}).getByRole('button',{name:accept?'Apply to draft':'Keep editing',exact:true}).click();
  await expect(page.locator('#import-pricing')).toBeEnabled();await findOwner();return preview;
}
(async()=>{
  info=await ready;assert.notEqual(info.port,8765);base=`http://127.0.0.1:${info.port}`;
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:1146,height:900}});
  page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));page.on('console',message=>{if(message.type()==='error')consoleErrors.push(message.text());});
  await page.goto(base+'/');await idle();
  const existingConfiguration=await api('/api/configuration');
  const existingCatalog=(await api('/api/bootstrap')).catalog;
  const exception=existingCatalog.rate_groups.primers.find(rate=>rate.inventory_id==='204');
  assert.ok(exception,'Fixture has a primer rate for the two-group coating');
  exception.price_mode='override';exception.price=legacyRatePrice;
  existingCatalog.rate_groups.primers.push({id:standaloneId,name:'QA standalone primer rate',
    inventory_id:null,price_mode:'override',price:0,uses_yield:true,yield:null,source:{}});
  const seed=await page.request.put(base+'/api/configuration',{data:{...existingConfiguration,catalog:existingCatalog}});
  assert.equal(seed.status(),200,await seed.text());
  await page.reload();await idle();
  const bootstrap=await api('/api/bootstrap'),linkedIds=new Set(Object.values(bootstrap.catalog.rate_groups).flat().map(rate=>rate.inventory_id));
  owner=bootstrap.catalog.inventory.find(item=>item.manufacturer&&item.manufacturer!=='N/A'&&item.source?.manufacturer_assignment&&linkedIds.has(item.id));
  assert.ok(owner,'Disposable bootstrap includes a genuine source-reviewed branded inventory owner with linked uses');
  evidence.owner={id:owner.id,name:owner.name,manufacturer:owner.manufacturer,source:owner.source.manufacturer_assignment};
  evidence.disposableSeedCoverage={branded:bootstrap.catalog.inventory.filter(item=>item.manufacturer&&item.manufacturer!=='N/A').length,notApplicable:bootstrap.catalog.inventory.filter(item=>item.manufacturer==='N/A').length,unknown:bootstrap.catalog.inventory.filter(item=>!Object.hasOwn(item,'manufacturer')).length};
  canonicalBefore=analyze(bootstrap.configuration,'initial').canonical;
  const coating=canonicalBefore.inventory.find(item=>item.id==='204');
  assert.ok(coating);
  assert.notEqual(coating.sales_price,legacyRatePrice);
  const activePrimer=canonicalBefore.rate_groups.primers.find(rate=>rate.id===exception.id);
  assert.deepEqual([activePrimer.price_mode,activePrimer.price],['inventory',coating.sales_price]);
  const activeStandalone=canonicalBefore.rate_groups.primers.find(rate=>rate.id===standaloneId);
  assert.deepEqual([activeStandalone.inventory_id,activeStandalone.price],[null,0]);
  await prepareProjectForSave(page);
  const saving=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/project/save-as');await clickProjectControl(page,'Save');assert.equal((await saving).status(),200);await idle();
  // Reopen a historical snapshot with the original rate, independent of shared pricing.
  const savedProject=JSON.parse(fs.readFileSync(info.project,'utf8'));
  for(const estimate of [savedProject.estimate,...(savedProject.estimates||[]).map(entry=>entry.workspace.estimate)]){
    estimate.pricing_selection = {source:'project'};
    const configuration=estimate.configuration;
    const rate=configuration.catalog.rate_groups.primers.find(item=>item.id===exception.id);
    Object.assign(rate,{price_mode:'override',price:legacyRatePrice});
    configuration.rates[rate.id]={...configuration.rates[rate.id],price:legacyRatePrice};
  }
  fs.writeFileSync(info.project,JSON.stringify(savedProject));
  await reopenProject();
  await expect(page.locator('#use-current-pricing')).toHaveAttribute('aria-checked','false');
  projectBytes=fs.readFileSync(info.project);frozen=await projectState();assert.ok(frozen.configuration.catalog,'Current project owns a frozen catalogue');
  const frozenPrimer=analyze(frozen.configuration,'legacy-frozen').canonical.rate_groups.primers.find(rate=>rate.id===exception.id);
  assert.deepEqual([frozenPrimer.price_mode,frozenPrimer.price],['override',legacyRatePrice]);
  await chooseLibrary(page,'pricing');
  await page.locator('#pricing-scope').selectOption('project');
  await page.locator('#pricing-search').fill(coating.name);
  await expect(page.locator('#pricing-body tr[data-price-id="204"]')).toBeVisible();
  await expect(page.locator('#pricing-body [data-price-field="Rate overrides"], #pricing-body .pricing-existing-overrides')).toHaveCount(0);
  await page.locator('#pricing-scope').selectOption('library');
  await expect(page.locator('#pricing-scope')).toHaveValue('library');
  await expect(page.locator('#pricing-head th')).toHaveText(['Product/Service','Manufacturer','Supplier price ($)','Markup %','Sell price ($)',
    'Estimates Groups','Firestopping Calculator Groups','Yield','Width (mm)','Length (mm)','Area (m²)','Actions']);
  await expect(page.locator('#pricing-body .pricing-group-add')).toHaveCount(0);
  await expect(page.locator('#pricing-body [data-price-field="Rate overrides"], #pricing-body .pricing-existing-overrides')).toHaveCount(0);
  await expect(page.locator('#add-pricing-item')).toBeVisible();
  await page.locator('#pricing-search').fill(owner.manufacturer);await expect(row()).toBeVisible();await expect(field()).toHaveValue(owner.manufacturer);
  await findOwner();await expect(field()).toHaveAttribute('maxlength','200');await expect(field()).toHaveAccessibleName(owner.name+': Manufacturer');await field().scrollIntoViewIfNeeded();
  const sellPrice = row().locator('[data-price-field="sales_price"]');
  await expect(sellPrice).toBeEditable();
  await expect(sellPrice).toHaveAccessibleName(owner.name+': Sell price');
  await page.screenshot({path:path.join(output,'manufacturer-desktop.png')});evidence.layouts.push({width:1146,visible:true,editable:true});
  await editManufacturer('QA desktop manufacturer');await page.locator('#pricing-search').fill('QA desktop manufacturer');await expect(row()).toHaveCount(1);await expect(page.locator('#pricing-body tr')).toHaveCount(1);
  // Cancelling the native Save confirmation keeps the edited field and all shared data.
  await page.locator('#save-pricing').click();await page.getByRole('dialog',{name:'Save Pricing Library?',exact:true}).getByRole('button',{name:'Cancel',exact:true}).click();
  assert.deepEqual(await api('/api/configuration'),bootstrap.configuration);await expect(field()).toHaveValue('QA desktop manufacturer');
  const otherTab = await page.context().newPage();
  await otherTab.goto(base);
  await otherTab.waitForFunction(() => window.CeasefireDesktop?.status().ready);
  await chooseLibrary(otherTab, 'pricing');
  await otherTab.locator('#pricing-scope').selectOption('library');
  await otherTab.locator('#pricing-search').fill(owner.name);
  const otherManufacturer = otherTab.locator(`#pricing-body tr[data-price-kind="inventory"][data-price-id="${owner.id}"] [data-price-field="Manufacturer"]`);
  await otherManufacturer.fill('Other tab draft');
  await otherManufacturer.press('Tab');
  const edited=await saveLibrary();assert.equal(edited.inventory[owner.id].manufacturer,'QA desktop manufacturer');await checkpoint('desktop-saved','QA desktop manufacturer');
  await otherTab.locator('#save-pricing').click();
  const staleSave = otherTab.waitForResponse(response => response.url().endsWith('/api/configuration') && response.request().method() === 'PUT');
  await otherTab.getByRole('dialog',{name:'Save Pricing Library?',exact:true}).getByRole('button',{name:'Save',exact:true}).click();
  assert.equal((await staleSave).status(), 409);
  await expect(otherTab.locator('#app-message')).toContainText('Shared pricing changed in another session');
  await expect(otherManufacturer).toHaveValue('Other tab draft');
  assert.equal((await api('/api/configuration')).inventory[owner.id].manufacturer, 'QA desktop manufacturer');
  await otherTab.close();
  await reloadFrozenProject();await expect(field()).toHaveValue('QA desktop manufacturer');await checkpoint('desktop-reloaded','QA desktop manufacturer');
  await page.setViewportSize({width:390,height:900});await field().scrollIntoViewIfNeeded();await expect(field()).toBeVisible();await expect(field()).toBeEditable();
  await page.screenshot({path:path.join(output,'manufacturer-mobile.png')});evidence.layouts.push({width:390,visible:true,editable:true});
  await editManufacturer('');const cleared=await saveLibrary();assert.equal(cleared.inventory[owner.id].manufacturer,'');await checkpoint('explicit-blank-saved','');
  await reloadFrozenProject();await expect(field()).toHaveValue('');await checkpoint('explicit-blank-reloaded','');
  await page.setViewportSize({width:1146,height:900});
  const exported=path.join(output,'manufacturer-export.xlsx');
  await referenceExport(page,{extension:'xlsx',endpoint:'/api/pricing/export',target:exported,action:async()=>{
    await page.locator('[aria-controls="pricing-document-actions"]').click();await page.locator('#export-pricing').click();
  }});
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  assert.deepEqual(await projectState(),frozen);
  assert.deepEqual(fs.readFileSync(info.project),projectBytes,'Temporary pricing export never rewrites the saved project');
  evidence.exportTemporaryDownload={frozenProjectModulesUnchanged:true,savedProjectBytesUnchanged:true};
  const changed=path.join(output,'manufacturer-roundtrip.xlsx');
  const editedBook=spawnSync(python,['-c',`import hashlib,json,sys
from openpyxl import load_workbook
b=load_workbook(sys.argv[1]);s=b['Inventory & Rates'];h={c.value:c.column for c in s[1]}
assert tuple(h)==('Product/Service','Supplier price','Markup','Sell price','Group','Firestopping groups',
                  'Yield','Yield unit','Manufacturer','Width (mm)','Length (mm)','Area (m²)')
assert s.max_column==12 and 'M' not in s.column_dimensions
assert s.auto_filter.ref==f'A1:L{s.max_row}'
assert 'Manufacturer' in h and not s.column_dimensions[s.cell(1,h['Manufacturer']).column_letter].hidden
assert 'Yield' in h and not s.column_dimensions[s.cell(1,h['Yield']).column_letter].hidden
assert all(value is None or not isinstance(value,str) or (value.strip(' ;') and 'Empty text' not in value)
           for (value,) in s.iter_rows(min_row=2,min_col=h['Yield'],max_col=h['Yield'],values_only=True))
metadata=b['CLASSIFIRE Metadata']
assert metadata.sheet_state=='veryHidden'
assert tuple(cell.value for cell in metadata[1])==('Row key','Saved values')
row_prefix='CLASSIFIRE row reference\\n'
def snapshot_key(raw):
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()
metadata_rows={metadata.cell(n,1).value:n for n in range(2,metadata.max_row+1)}
saved={}
key_by_row={}
for n in range(2,s.max_row+1):
    note=s.cell(n,h['Product/Service']).comment
    assert note and note.text.startswith(row_prefix)
    key=note.text[len(row_prefix):]
    raw=metadata.cell(metadata_rows[key],2).value
    assert snapshot_key(raw)==key
    key_by_row[n]=key
    saved[n]=json.loads(raw)
assert len(set(key_by_row.values()))==len(saved)==len(metadata_rows)==metadata.max_row-1
coating_row=next(n for n,item in saved.items() if (item.get('product') or {}).get('id')=='204')
coating=saved[coating_row]
primer=next(u['rate'] for u in coating['uses'] if u['group']=='primers')
assert (primer['price_mode'],primer['price'])==('inventory',coating['product']['sales_price'])
primer.update(price_mode='override',price=float(sys.argv[4]))
updated=json.dumps(coating)
updated_key=snapshot_key(updated)
metadata_row=metadata_rows[key_by_row[coating_row]]
metadata.cell(metadata_row,1,updated_key)
metadata.cell(metadata_row,2,updated)
s.cell(coating_row,h['Product/Service']).comment.text=row_prefix+updated_key
rows=[n for n,item in saved.items() if str((item.get('product') or {}).get('id'))==sys.argv[3]]
assert len(rows)==1
n=rows[0];assert s.cell(n,h['Manufacturer']).value is None
linked=[use['rate']['id'] for use in saved[n]['uses']]
assert linked and all(value for value in linked)
s.cell(n,h['Manufacturer'],'QA Excel manufacturer');b.save(sys.argv[2]);b.close()
print(json.dumps(dict(manufacturer_column=h['Manufacturer'],owner_id=sys.argv[3],linked_rate_ids=linked,
                      exported_explicit_blank=True,legacy_override_in_import=True,
                      visible_columns=s.max_column,metadata_sheet=metadata.title)))`,exported,changed,owner.id,String(legacyRatePrice)],{cwd:root,windowsHide:true,encoding:'utf8'});
  assert.equal(editedBook.status,0,`${editedBook.stdout}\n${editedBook.stderr}`);evidence.workbook=JSON.parse(editedBook.stdout);
  // Import adds this exact audit record. Preserve and verify it explicitly;
  // no source fields or numeric values are omitted from the comparison.
  canonicalImported=JSON.parse(JSON.stringify(canonicalBefore));canonicalImported.sources.pricing_import={filename:path.basename(changed),sha256:hash(fs.readFileSync(changed))};
  evidence.workbook.importProvenance=canonicalImported.sources.pricing_import;
  const sharedBlank=await api('/api/configuration');await importWorkbook(changed,false);await expect(field()).toHaveValue('');assert.deepEqual(await api('/api/configuration'),sharedBlank);await checkpoint('excel-preview-cancelled','');
  const preview=await importWorkbook(changed,true);await expect(field()).toHaveValue('QA Excel manufacturer');assert.deepEqual(await api('/api/configuration'),sharedBlank,'Excel preview changes only its local draft before Save');
  assert.equal(preview.summary.inventory.added,0);assert.equal(preview.summary.inventory.removed,0);assert.equal(preview.summary.rates.added,0);assert.equal(preview.summary.rates.removed,0);
  await saveLibrary();await checkpoint('excel-roundtrip-saved','QA Excel manufacturer',undefined,canonicalImported);await reloadFrozenProject();await expect(field()).toHaveValue('QA Excel manufacturer');await checkpoint('excel-roundtrip-reloaded','QA Excel manufacturer',undefined,canonicalImported);

  await page.locator('#pricing-search').fill('N/A');
  const placeholderRow=page.locator('#pricing-body tr[data-price-kind="inventory"][data-price-id="0"]');
  await expect(placeholderRow.locator('[data-price-field="Yield"]')).not.toHaveValue(/Empty text/);
  await expect(placeholderRow.locator('[data-price-field="sales_price"]')).toBeEditable();
  await expect(placeholderRow.locator('.pricing-existing-overrides')).toHaveCount(0);
  await page.locator('#pricing-search').fill(coating.name);
  const coatingRow = page.locator('#pricing-body tr[data-price-kind="inventory"][data-price-id="204"]');
  const coatingField = name => coatingRow.locator(`[data-price-field="${name}"]`);
  await expect(coatingRow.locator('.pricing-existing-overrides')).toHaveCount(0);
  const editField = async (name,value) => {
    const input = coatingField(name);
    await expect(input).toBeEditable();
    await input.fill(value);
    await input.blur();
    await expect(input).not.toHaveAttribute('aria-invalid','true');
  };
  await editField('supplier_price','200');
  await editField('markup','25');
  await expect(coatingField('sales_price')).toHaveValue(/^250(?:\.00)?$/);
  await editField('sales_price','310');
  await expect(coatingField('supplier_price')).toHaveValue(/^200(?:\.00)?$/);
  await expect(coatingField('markup')).toHaveValue(/^55(?:\.00)?$/);
  await editField('supplier_price','240');
  await expect(coatingField('sales_price')).toHaveValue(/^372(?:\.00)?$/);
  await editField('supplier_price','200');
  await expect(coatingField('sales_price')).toHaveValue(/^310(?:\.00)?$/);
  await editField('Yield','primers = 71');
  await expect(coatingField('Yield')).toHaveValue('primers = 71; topcoats = 142');
  const mainField='Estimates Groups',fireField='Firestopping Calculator Groups';
  const main=groupPopup(mainField),fire=groupPopup(fireField);
  const mainTrigger=coatingField(mainField).locator('.pricing-group-trigger');
  await expect(mainTrigger).toHaveAccessibleName(coating.name+': '+mainField);
  await mainTrigger.press('ArrowDown');
  await expect(main).toBeVisible();
  await expect(groupChoice(main,'primers')).toBeChecked();
  await expect(groupChoice(main,'topcoats')).toBeChecked();
  await groupChoice(main,'mesh').check();
  await main.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(main).toBeHidden();
  await mainTrigger.click();
  await expect(groupChoice(main,'mesh')).not.toBeChecked();
  await groupChoice(main,'mesh').check();
  await main.getByRole('button',{name:'Apply',exact:true}).click();
  await expect(main).toBeHidden();

  const fireTrigger=coatingField(fireField).locator('.pricing-group-trigger');
  await fireTrigger.click();
  await groupChoice(fire,'boards').check();
  await groupChoice(fire,'materials').check();
  await fire.getByRole('button',{name:'Apply',exact:true}).click();
  await expect(fire).toBeHidden();
  evidence.equalYieldAndWidth=[];
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:900});
    await expect(coatingField('Yield')).toBeEditable();
    await expect(coatingField('Width (mm)')).toBeEditable();
    await expect(coatingRow.locator('.pricing-group-add')).toHaveCount(0);
    await expect(mainTrigger).toBeEnabled();
    await expect(fireTrigger).toBeEnabled();
    const yieldHeader=page.getByRole('columnheader',{name:'Yield',exact:true});
    const widthHeader=page.getByRole('columnheader',{name:'Width (mm)',exact:true});
    const [yieldColumn,widthColumn,yieldControl,widthControl]=await Promise.all([
      yieldHeader,widthHeader,coatingField('Yield'),coatingField('Width (mm)'),
    ].map(element=>element.evaluate(node=>node.getBoundingClientRect().width)));
    await expect(widthHeader).toBeVisible();
    assert.ok(Math.abs(yieldColumn-widthColumn)<0.5, 'Yield and Width headers have equal width at '+width);
    assert.ok(Math.abs(yieldControl-widthControl)<0.5, 'Yield and Width inputs have equal width at '+width);
    evidence.equalYieldAndWidth.push({viewportWidth:width,yieldColumn,widthColumn,yieldControl,widthControl});
    await fireTrigger.click();
    await expect(fire).toBeVisible();await assertPopupFits(fire,width);
    await expect(groupChoice(fire,'boards')).toBeChecked();
    await expect(groupChoice(fire,'materials')).toBeChecked();
    await page.screenshot({path:path.join(output,`pricing-group-dropdown-${width}.png`)});
    await page.keyboard.press('Escape');await expect(fire).toBeHidden();
  }
  await page.setViewportSize({width:1146,height:900});
  await editField('Width (mm)','300');
  await editField('Length (mm)','420');
  await editField('Area (m²)','0.126');

  await page.locator('#pricing-search').fill('QA standalone primer rate');
  const standalone=page.locator(`#pricing-body tr[data-price-kind="rates"][data-price-id="${standaloneId}"]`);
  const standaloneSell=standalone.locator('[data-price-field="sales_price"]');
  await expect(standaloneSell).toBeEditable();
  await standaloneSell.fill('25');await standaloneSell.blur();
  await expect(standalone.locator('[data-price-field="supplier_price"]')).toHaveValue(/^25(?:\.00)?$/);
  await expect(standalone.locator('[data-price-field="markup"]')).toHaveValue(/^0(?:\.00)?$/);
  await saveLibrary();
  const savedCatalog = analyze(await api('/api/configuration'),'editable-estimator-inputs').canonical;
  const savedCoating = savedCatalog.inventory.find(item => item.id === coating.id);
  assert.equal(savedCoating.sales_price,310);
  assert.equal(savedCoating.supplier_price,200);
  assert.ok(Math.abs(savedCoating.markup-0.55)<1e-10,'Editing sell price recomputes the markup percentage');
  assert.deepEqual(savedCoating.properties,{...coating.properties,width_mm:300,length_mm:420,sqm:0.126});
  assert.deepEqual(new Set(savedCoating.firestopping_groups),new Set(['boards','materials']));
  const primer = savedCatalog.rate_groups.primers.find(item => item.inventory_id === coating.id);
  const topcoat = savedCatalog.rate_groups.topcoats.find(item => item.inventory_id === coating.id);
  const mesh = savedCatalog.rate_groups.mesh.find(item => item.inventory_id === coating.id);
  const standaloneRate=savedCatalog.rate_groups.primers.find(item=>item.id===standaloneId);
  assert.deepEqual([primer.price_mode,primer.price,primer.yield],['inventory',310,71]);
  assert.deepEqual([topcoat.price_mode,topcoat.price,topcoat.yield],['inventory',310,142]);
  assert.deepEqual([mesh.price_mode,mesh.price],['inventory',310]);
  assert.deepEqual([standaloneRate.inventory_id,standaloneRate.supplier_price,standaloneRate.markup,standaloneRate.price],
    [null,25,0,25]);
  assert.deepEqual(await projectState(),frozen,'Shared estimator edits preserve the saved project snapshot');
  assert.deepEqual(fs.readFileSync(info.project),projectBytes,'Shared estimator edits preserve the saved project bytes');
  evidence.editableEstimatorInputs = true;
  evidence.linkedRatesUseProductPrice=true;
  evidence.frozenLegacyOverrideRetained=true;
  assert.deepEqual(errors,[]);assert.deepEqual(consoleErrors,[]);for(const[name,expected]of Object.entries(sourceHashes))assert.equal(hash(fs.readFileSync(path.join(root,name))),expected,'Production source remained fixed: '+name);
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,port:info.port,sourceHashes,...evidence,exportedWorkbook:exported,importedWorkbook:changed,frozenProjectAndSavedBytesUnchanged:true,errors,consoleErrors},null,2));
  console.log('PASS: Manufacturer desktop/mobile, Excel roundtrip, editable estimator prices, yields and dimensions, and frozen project preservation. '+output);
})().catch(async error=>{console.error(error);console.error(logs.slice(-5000));fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({message:error.message,stack:error.stack,...evidence,errors,consoleErrors},null,2));if(page){console.error(await page.locator('#app-message').textContent().catch(()=>''));await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}process.exitCode=1;})
  .finally(async()=>{fs.writeFileSync(path.join(output,'server.log'),logs);await browser?.close();server.kill();});
