'use strict';
const {previewTheme, themeIds}=require('./theme_navigation.cjs');
const {chromium,expect}=require('@playwright/test');
const {spawn,execFileSync}=require('node:child_process');
const {contrast}=require('./physical_tools_helpers.cjs');
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const root=path.resolve(__dirname,'../..'), output=path.join(root,'.runtime/browser-qa','forms-'+Date.now());
fs.mkdirSync(output,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON || 'python',[path.join(__dirname,'fixtures.py'),'--directory',output,'--real-auth'],{cwd:root,windowsHide:true});
let browser,stderr='';
server.stderr.on('data',chunk=>stderr+=chunk);
const ready=new Promise((resolve,reject)=>{
  let stdout='';const timer=setTimeout(()=>reject(Error('Forms fixture timeout '+stderr)),90000);
  server.stdout.on('data',s=>{stdout+=s;if(stdout.includes('\n')) {clearTimeout(timer);resolve(JSON.parse(stdout.split('\n')[0]));}});
  server.on('error',reject);server.once('exit',()=>{clearTimeout(timer);reject(Error(stderr || 'Fixture exited'));});
});
async function checkRegisterPagination(admin, open, member) {
  const page = await admin.newPage();
  try {
    const templates = Array.from({length: 51}, (_, i) => ({
      id: 'template-' + i, name: 'Checklist ' + (i + 1), status: 'published',
      mode: 'timeline', version: 1, updated_at:new Date(Date.UTC(2026,0,1,0,0,-i)).toISOString(), settings: {}, fields: []
    }));
    const entries = templates.map((t, i) => ({
      id: 'entry-' + i, name: 'Inspection ' + (i + 1), template_id: t.id,
      template_name: t.name, status: 'submitted', updated_at:t.updated_at, created_by_name: 'Inspector', template: t
    }));
    await page.route('**/api/forms/templates', route => route.fulfill({json: {templates}}));
    await page.route('**/api/forms/entries', route => route.fulfill({json: {entries}}));
    await page.route('**/api/forms/template?*', route => route.fulfill({json: templates[50]}));
    await page.route('**/api/forms/entry?*', route => route.fulfill({json: entries[50]}));
    await open(page);
    await page.evaluate(previewTheme,'cyberpunk-classifire');
    const forms = page.locator('#forms-root');
    const footer = forms.locator('.list-pagination');
    const pages = footer.getByRole('combobox', {name: 'Page', exact: true});
    const size = footer.getByRole('combobox', {name: 'Items per page', exact: true});
    const rows = forms.locator('tbody tr');
    const sort = forms.getByRole('combobox',{name:'Sort by',exact:true});
    for (const [panel, back] of [['Templates','Back to templates'], ['Records','Back to forms']]) {
      await forms.getByRole('button', {name: panel, exact: true}).click();
      await expect(size).toHaveValue('50');
      await expect(footer).toContainText('of 2 (51 total items)');
      await expect(rows).toHaveCount(50);
      const title = rows.first().locator('button.record-title-link');
      const resting = await title.evaluate(button => {
        const style = getComputedStyle(button);
        return {color:style.color, background:style.backgroundColor};
      });
      await title.hover();
      await expect(title).toHaveCSS('color','rgb(255, 216, 0)');
      await expect(title).toHaveCSS('background-color',resting.background);
      await page.mouse.move(0,0);
      await expect(title).toHaveCSS('color',resting.color);
      await pages.selectOption('2');
      await expect(rows).toHaveCount(1);
      await expect(sort).toHaveValue('recent');
      await sort.selectOption('name-desc');
      await expect(pages).toHaveValue('1');
      await expect(rows.first().locator('td').first()).toHaveText('Checklist 51');
      await pages.selectOption('2');
      await expect(rows.first().locator('td').first()).toHaveText('Checklist 1');
      await sort.selectOption('oldest');
      await expect(rows.first().locator('td').first()).toHaveText('Checklist 51');
      await sort.selectOption('name-asc');
      await pages.selectOption('2');
      await rows.getByRole('button', {name: 'Checklist 51'}).click();
      await forms.getByRole('button', {name: back, exact: true}).click();
      await expect(sort).toHaveValue('name-asc');
      await expect(pages).toHaveValue('2');
      const search = forms.getByRole('searchbox');
      await search.fill('51');
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText('Checklist 51');
      await expect(footer).toContainText('of 1 (1 total item)');
      await expect(pages).toHaveValue('1');
      await search.fill('no match');
      await expect(footer).toContainText('of 1 (0 total items)');
      await expect(pages).toBeDisabled();
      await search.fill('');
      await size.selectOption(panel === 'Templates' ? '10' : '25');
      await expect(rows).toHaveCount(panel === 'Templates' ? 10 : 25);
      await pages.selectOption('2');
    }
    await forms.getByRole('button', {name: 'Templates', exact: true}).click();
    await expect(size).toHaveValue('10');
    await expect(pages).toHaveValue('2');

    // The API's oldest requests can be beyond the initial page. Promote only the assignee's rows.
    Object.assign(entries[0], {status:'requested', created_by:member.id, assigned_to:'other-staff', assigned_to_name:'Other staff'});
    for (const row of entries.slice(-2)) Object.assign(row, {status:'requested', assigned_to:member.id, assigned_to_name:member.name});
    entries[50].created_by_name = 'LongProjectManagementAndComplianceTeamName';
    await open(page);
    await forms.getByRole('button', {name:'Records',exact:true}).click();
    const requested = forms.locator('details.forms-requested');
    await expect(requested.locator('summary')).toHaveText('Requested (2)');
    await expect(requested.locator('tbody tr')).toHaveCount(2);
    const grouped = forms.locator('.forms-record-tables');
    const originalViewport = page.viewportSize();
    for (const width of [originalViewport.width,390]) {
      await page.setViewportSize({width,height:850});
      const [searchBox,sortBox] = await Promise.all([forms.getByRole('searchbox').boundingBox(),sort.boundingBox()]);
      if (width === 390) assert.ok(sortBox.y >= searchBox.y+searchBox.height && sortBox.x+sortBox.width <= width);
      else assert.ok(sortBox.x >= searchBox.x+searchBox.width && Math.abs(sortBox.y-searchBox.y) <= 2);
      const geometry = await grouped.evaluate(area => {
        area.scrollLeft = area.scrollWidth;
        const columns = [...area.querySelectorAll('thead tr')].map(row =>
          [...row.cells].map(cell => [cell.getBoundingClientRect().left,cell.getBoundingClientRect().width]));
        return {columns,scrolled:area.scrollLeft,edge:area.getBoundingClientRect().right};
      });
      assert.equal(geometry.columns.length,2);
      assert.equal(geometry.columns[0].length,5);
      assert.deepEqual(geometry.columns[0],geometry.columns[1], 'Both record groups must align at '+width+'px');
      assert.ok(geometry.edge <= width, 'Horizontal overflow must stay within the record tables');
      if (width === 390) assert.ok(geometry.scrolled > 0, 'Both tables must scroll together on mobile');
    }
    await page.setViewportSize(originalViewport);
    await expect(forms.getByRole('img',{name:'Assigned to '+member.name+'.'})).toHaveCount(2);
    await expect(forms.locator('tbody tr').first()).toContainText('Checklist 50');
    await expect(forms.getByRole('button',{name:'Checklist 51',exact:true})).toHaveCount(1);
    const otherRequest = forms.getByRole('row').filter({has:page.getByRole('button',{name:'Checklist 1',exact:true})});
    await expect(otherRequest.getByRole('cell',{name:'Requested',exact:true})).toBeVisible();
    await expect(otherRequest.getByRole('img')).toHaveCount(0);
    await expect(footer).toContainText('of 3 (51 total items)');
    await expect(rows).toHaveCount(25);
    await requested.locator('summary').click();
    await expect(requested.locator('table')).toBeHidden();
    await forms.getByRole('searchbox').fill('Inspection 51');
    await expect(requested.locator('summary')).toHaveText('Requested (1)');
    await expect(requested.locator('table')).toBeHidden();
    await requested.locator('summary').click();
    await expect(footer).toContainText('of 1 (1 total item)');
    await forms.getByRole('searchbox').fill('');
    await pages.selectOption('3');
    await expect(requested).toHaveCount(0);
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveText(/Checklist 49/);
    await sort.selectOption('name-desc');
    await expect(pages).toHaveValue('1');
    await expect(requested.locator('tbody tr td:first-child')).toHaveText(['Checklist 51','Checklist 50']);
    await expect(grouped.locator(':scope > .table-scroll tbody tr td:first-child').first()).toHaveText('Checklist 49');
  } finally { await page.close(); }
}
(async()=>{
  const {port}=await ready;assert.notEqual(port,8765);
  const origin='http://127.0.0.1:'+port, issues=[];
  browser=await chromium.launch({headless:true});
  const admin=await browser.newContext({viewport:{width:1350,height:850}}), viewer=await browser.newContext();
  const page=await admin.newPage(), view=await viewer.newPage();
  const owner={name:'Forms manager',email:'forms-admin@example.test',password:'Fixture-manager-password'};
  const reader={name:'Forms reader',email:'forms-reader@example.test',password:'Fixture-reader-password'};
  async function post(ctx,url,body,actor) {
    const res=await ctx.request.post(origin+url,{data:body,headers:actor?{'X-CRM-Member':actor}:{}});
    assert.equal(res.status(),200,await res.text());return res.json();
  }
  for (const p of [page,view]) {p.on('pageerror',e=>issues.push(e.message));p.setDefaultTimeout(15000);}
  await post(admin,'/api/access/setup',owner);
  const me=(await(await admin.request.get(origin+'/api/access/session')).json()).user;
  const worker=await post(admin,'/api/scheduler/members/save',{...reader,role:'worker',active:true,base_rate:'0'},me.id);
  await post(admin,'/api/access/account-types',{changes:[{member_id:worker.id,account_type:'estimator',version:worker.version}]},me.id);
  await post(viewer,'/api/access/login',{email:reader.email,password:reader.password});
  async function open(p) {
    await p.goto(origin);await p.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
    await p.locator('#documents-navigation-toggle').hover();
    await p.locator('#documents-navigation-menu [data-document-section=forms]').click();
    await expect(p.locator('#forms-root').getByRole('heading',{name:'Form templates'})).toBeVisible();
  }
  await checkRegisterPagination(admin,open,me);
  await page.addInitScript(()=>{
    const play=HTMLMediaElement.prototype.play;
    localStorage.setItem('ceasefire.audio.enabled','true');
    const sounds=window.qaFormsCard={attempts:0,played:0};
    HTMLMediaElement.prototype.play=function(...args){
      const result=Reflect.apply(play,this,args);
      if (new URL(this.src,location.href).pathname==='/sounds/card.mp3') {
        sounds.attempts++;
        result.then(()=>sounds.played++,()=>{});
      }
      return result;
    };
  });
  await open(page);
  for (const icon of ['clear','sketch']) {
    const response = await admin.request.get(origin+'/icons/'+icon+'.svg');
    assert.equal(response.status(),200);assert.match(response.headers()['content-type'],/image\/svg\+xml/);
  }
  const forms=page.locator('#forms-root'), b=(name)=>forms.getByRole('button',{name,exact:true});
  const cardSound = () => page.evaluate(()=>window.qaFormsCard);
  assert.deepEqual(await cardSound(),{attempts:0,played:0});
  let switches=0;
  for (const tab of ['Records','Templates']) {
    const control=b(tab);
    await control.focus();
    assert.equal((await cardSound()).attempts,switches);
    if (tab==='Records') await control.click(); else await control.press('Enter');
    switches++;
    await expect.poll(cardSound).toEqual({attempts:switches,played:switches});
    await control.press('Space');
    await expect(control).toHaveAttribute('aria-pressed','true');
    assert.equal((await cardSound()).attempts,switches);
    await expect(b('Import template')).toHaveCount(0);
    await page.mouse.move(0,0);
    for (const name of ['Templates','Records']) {
      const control = b(name);
      await expect(control).toHaveAttribute('aria-pressed',String(name===tab));
      await expect(control).toHaveCSS('font-size','11px');
      await expect(control).toHaveCSS('height','42px');
      await expect(control).toHaveCSS('background-image','none');
      await expect(control).toHaveCSS('background-color',name===tab?'rgb(32, 37, 45)':'rgba(0, 0, 0, 0)');
      await expect(control).toHaveCSS('border-bottom',name===tab?'3px solid rgb(237, 0, 27)':'3px solid rgba(0, 0, 0, 0)');
    }
  }
  await page.evaluate(()=>window.CeasefireAudioSettings.setEnabled(false));
  await b('Records').click(); await b('Templates').click();
  assert.deepEqual(await cardSound(),{attempts:switches,played:switches});
  await page.evaluate(()=>window.CeasefireAudioSettings.setEnabled(true));
  await b('Create template').click();await page.getByRole('button',{name:/^Timeline/}).click();
  await forms.getByLabel('Template name',{exact:true}).fill('Site QA inspection');
  await page.locator('#settings-navigation-toggle').hover();
  await page.locator('#settings-navigation-menu').getByRole('button',{name:'Sign out',exact:true}).click();
  const signOut = page.getByRole('dialog',{name:'Sign out',exact:true});
  await expect(signOut).toContainText('Signing out will discard unsaved changes.');
  await signOut.getByRole('button',{name:'Close',exact:true}).click();
  await expect(forms.getByLabel('Template name',{exact:true})).toHaveValue('Site QA inspection');
  const icons=await forms.locator('.form-builder-palette-item').evaluateAll(items=>items.map(item=>item.querySelector('svg[aria-hidden=true] path')?.getAttribute('d')));
  assert.ok(icons.length>30 && icons.every(Boolean) && new Set(icons).size===icons.length);
  await forms.locator('[data-field-type=text]').dragTo(forms.locator('.form-builder-canvas'));
  await forms.getByLabel('Field label',{exact:true}).fill('Inspection site');
  await forms.locator('[data-field-type=date]').click();
  await forms.locator('[data-field-type=table]').click();
  for(let i=0;i<3;i++) await b('Add column').click();
  await b('Preview').click();const preview=page.getByRole('dialog',{name:'Template preview'});
  await expect(preview.getByLabel('Inspection site',{exact:true})).toBeVisible();
  await expect(preview.getByRole('button',{name:'Close',exact:true})).toHaveText('×');
  for(const width of [1350,688,360]) {
    await page.setViewportSize({width,height:880});
    const box=await preview.evaluate(d=>({left:d.getBoundingClientRect().left,width:d.getBoundingClientRect().width,
      inner:d.clientWidth,scroll:d.scrollWidth}));
    assert.ok(box.width>=width*.94 && Math.abs(box.left-(width-box.width)/2)<2,JSON.stringify(box));
    assert.ok(box.scroll<=box.inner+1,JSON.stringify(box));
    const scroll=await preview.locator('.form-repeat:has(.form-repeat-table)').evaluate(t=>t.scrollWidth-t.clientWidth);
    if(width===1350) assert.ok(scroll<=1,'Wide desktop should fit the table');
    if(width===360) assert.ok(scroll>1,'Wide table should scroll inside the preview');
  }
  await page.screenshot({path:path.join(output,'form-preview-mobile.png')});
  await page.setViewportSize({width:1350,height:850});
  await page.screenshot({path:path.join(output,'form-preview-desktop.png')});
  await preview.getByRole('button',{name:'Close',exact:true}).click();
  await b('Settings').click();await forms.getByRole('checkbox',{name:'Estimator',exact:true}).uncheck();
  await b('Publish').click();await expect(forms.getByRole('heading',{name:'Form templates',exact:true})).toBeVisible();await expect(b('Site QA inspection')).toBeVisible();
  await open(view);const viewRoot=view.locator('#forms-root');
  await expect(viewRoot).not.toContainText('Site QA inspection');await expect(viewRoot.getByRole('button',{name:'Create template'})).toHaveCount(0);
  await b('Edit').click();await b('Settings').click();await forms.getByRole('checkbox',{name:'Estimator',exact:true}).check();
  for (const width of [1350,360]) {
    await page.setViewportSize({width,height:850});
    for (const title of ['Header','Footer']) {
      const text=forms.getByRole('textbox',{name:title,exact:true});
      await expect(text).toHaveAttribute('rows','1');
      const single=(await text.boundingBox()).height;
      await text.fill('Line one\nLine two\nLine three');
      await expect.poll(async ()=>(await text.boundingBox()).height).toBeGreaterThan(single+25);
      await text.fill('');
      await expect.poll(async ()=>(await text.boundingBox()).height).toBe(single);
      const section=forms.getByRole('group',{name:title+' elements',exact:true});
      const plus=section.getByRole('button',{name:'Add element',exact:true});
      await expect(plus).toHaveClass(/primary add-icon-action/);
      await expect(plus).toHaveText('+');
      const [buttonBox,pickerBox]=await Promise.all([plus.boundingBox(),section.getByRole('combobox').boundingBox()]);
      assert.ok(buttonBox.x+buttonBox.width<=pickerBox.x && Math.abs(buttonBox.y-pickerBox.y)<5);
    }
  }
  await page.setViewportSize({width:1350,height:850});
  for (const title of ['Header elements','Footer elements']) {
    const layout=forms.getByRole('group',{name:title,exact:true}), rows=layout.locator('.forms-layout-row');
    const action=(row,name)=>row.getByRole('button',{name,exact:true});
    for (const kind of ['text','author']) {
      await layout.getByLabel(title+' to add').selectOption(kind);
      await layout.getByRole('button',{name:'Add element',exact:true}).click();
    }
    await expect(rows.locator('strong')).toHaveText(['Custom text','Created by']);
    await expect(action(rows.first(),'Move up')).toBeDisabled();
    await expect(action(rows.last(),'Move down')).toBeDisabled();
    for (const name of ['Move up','Move down','Remove']) {
      const control=action(rows.first(),name);
      await expect(control).toHaveAttribute('title',name);
      await expect(control.locator('[aria-hidden="true"]')).toBeVisible();
      assert.ok(!(await control.innerText()).includes(name));
    }
    await action(rows.last(),'Move up').click();
    await expect(rows.locator('strong')).toHaveText(['Created by','Custom text']);
    await action(rows.first(),'Move down').click();
    await expect(rows.locator('strong')).toHaveText(['Custom text','Created by']);
    await action(rows.first(),'Remove').click();
    await expect(rows.locator('strong')).toHaveText(['Created by']);
    await expect(action(rows.first(),'Move up')).toBeDisabled();
    await expect(action(rows.first(),'Move down')).toBeDisabled();
  }
  await forms.locator('.form-builder-print-layout').screenshot({path:path.join(output,'print-layout-icons.png')});
  await b('Save changes').click();await expect(forms.getByRole('heading',{name:'Form templates',exact:true})).toBeVisible();
  await b('Fill out').click();await forms.getByLabel('Inspection site',{exact:true}).fill('QA site, bay A');
  await b('Save draft').click();await expect(forms.getByRole('heading',{name:'Form record'})).toBeVisible();
  await forms.getByLabel('Inspection site',{exact:true}).fill('QA site, bay B');await b('Submit form').click();
  await expect(forms).toContainText('QA site, bay B');await expect(b('Submit form')).toHaveCount(0);
  await b('Back to forms').click();await b('Site QA inspection').click();
  const templateActions=forms.locator('.forms-register > .forms-heading .actions button');
  await expect(b('Version history')).toBeVisible();
  assert.deepEqual(await templateActions.evaluateAll(controls=>controls.map(control=>control.getAttribute('aria-label') || control.textContent)),
    ['Back to templates','Preview','Fill out','Edit template','Export template','Version history','Duplicate','Archive']);
  for (const name of ['Back to templates','Duplicate','Archive']) {
    await expect(b(name)).toHaveAttribute('title',name);
    await expect(b(name)).toHaveClass(/icon-only/);
  }
  const templateDownload=page.waitForEvent('download');
  await b('Export template').click();
  const exportedTemplateName=(await templateDownload).suggestedFilename();
  await expect(forms.locator('.forms-feedback')).toHaveText(exportedTemplateName);
  await expect(forms.locator('.forms-feedback a')).toHaveText(exportedTemplateName);
  await b('Version history').click();
  const versions=page.getByRole('dialog',{name:'Version history'});await expect(versions.locator('tbody tr')).toHaveCount(2);
  await expect(versions.getByRole('button',{name:'Close',exact:true})).toHaveClass(/icon-only/);
  await expect(versions.getByRole('button',{name:'Close',exact:true})).toHaveText('×');
  await versions.getByRole('button',{name:'Compare changes',exact:true}).click();
  const comparison=page.getByRole('dialog',{name:'Changes in version 2'});
  await expect(comparison.getByRole('cell',{name:/estimator/})).toBeVisible();
  await comparison.getByRole('button',{name:'Close',exact:true}).click();
  await versions.getByRole('button',{name:'Close'}).click();await b('Edit template').click();
  await b('Settings').click();
  for (const title of ['Header elements','Footer elements']) {
    await expect(forms.getByRole('group',{name:title,exact:true}).locator('.forms-layout-row strong')).toHaveText(['Created by']);
  }
  await forms.getByLabel('Template name',{exact:true}).fill('Site QA inspection revised');await b('Save changes').click();await expect(forms.getByRole('heading',{name:'Form templates',exact:true})).toBeVisible();await b('Records').click();await b('Site QA inspection').click();
  await expect(forms).toContainText('Template version 2');await expect(forms).toContainText('QA site, bay B');
  await open(view);await expect(viewRoot).toContainText('Site QA inspection revised');
  await expect(viewRoot.getByRole('row').filter({hasText:'Site QA inspection revised'})
    .getByRole('button',{name:'Delete template',exact:true})).toBeDisabled();
  await expect(viewRoot.getByRole('row').filter({hasText:'Site QA inspection revised'}).getByRole('button',{name:'Fill out'})).toBeVisible();
  await viewRoot.getByRole('button',{name:'Records',exact:true}).click();
  await viewRoot.getByRole('button',{name:'Site QA inspection',exact:true}).click();await expect(viewRoot).toContainText('QA site, bay B');
  await b('Back to forms').click();await b('Templates').click();await b('Create template').click();
  const createDialog=page.getByRole('dialog',{name:'Create template'});
  await expect(createDialog.locator('.forms-start-option')).toHaveCount(2);
  await expect(createDialog.getByRole('button',{name:/^Workflow/})).toBeVisible();
  await createDialog.getByRole('button',{name:/^Timeline/}).click();
  await forms.getByLabel('Template name',{exact:true}).fill('Daily handover');
  await b('Add from outline').click();
  const choice=page.getByRole('dialog',{name:'Add fields from an outline'});
  await choice.getByLabel('Field outline').fill('Site\nInspection date\nTable: Tasks | Activity, Hours\nSignature');
  await choice.getByRole('button',{name:'Add fields',exact:true}).click();
  await expect(forms.locator('[data-field-id]')).toHaveCount(4);
  await forms.locator('.form-builder-field-select').nth(2).click();
  const builderTabs = forms.locator('.form-builder-tabs');
  await builderTabs.scrollIntoViewIfNeeded();
  const originalTheme = await page.locator('html').getAttribute('data-theme');
  await page.mouse.move(0,0);
  const transparent = 'rgba(0, 0, 0, 0)';
  for (const theme of themeIds) {
    await page.evaluate(previewTheme,theme);
    for (const bar of [page.locator('#document-pages'),builderTabs]) {
      await expect(bar).toHaveCSS('background-color',transparent);
      await expect(bar).toHaveCSS('background-image','none');
      for (const tab of await bar.locator('button[aria-pressed=false]').all()) {
        await expect(tab).toHaveCSS('background-color',transparent);
        await expect(tab).toHaveCSS('background-image','none');
        const [text,background] = await tab.evaluate((button,clear) => {
          let surface = button.parentElement;
          while (surface.parentElement && getComputedStyle(surface).backgroundColor === clear) surface = surface.parentElement;
          return [getComputedStyle(button).color,getComputedStyle(surface).backgroundColor];
        },transparent);
        assert.ok(contrast(text,background) >= 4.5, `${theme}: read inactive tabs on ${background}`);
      }
      const active = bar.locator('button[aria-pressed=true]');
      await expect(active).toHaveCSS('box-shadow',/inset/);
    }
  }
  await page.evaluate(previewTheme,originalTheme);
  await page.screenshot({path:path.join(output,'forms-builder-desktop.png')});
  await page.setViewportSize({width:688,height:884});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await page.screenshot({path:path.join(output,'forms-builder.png')});
  await b('Publish').click();await expect(forms.getByRole('heading',{name:'Form templates',exact:true})).toBeVisible();
  // Exercise the same calculation and stage checks on the HTTP server as in the live application.
  const tid=crypto.randomUUID(), stages=[{id:'prepare',name:'Preparation',roles:['admin'],
    approval_conditions:[{field_id:'ready',value:'Ready'}]},{id:'review',name:'Inspection review',roles:['admin']}];
  const table={id:'cost',type:'table',label:'Cost',table_mode:'fixed',default:[{qty:3},{qty:4}],columns:[
    {id:'qty',type:'number',label:'Quantity'},{id:'subtotal',type:'formula',label:'Subtotal',formula:'=A1*2'}]};
  const totals={id:'totals',type:'table',label:'Cost summary',table_mode:'fixed',default:[{}],columns:[
    {id:'overall',type:'formula',label:'Grand total',formula:'=SUM(Table1!B$1:B$2)'}]};
  await post(admin,'/api/forms/template/save',{id:tid,version:0,name:'QA approval workflow',status:'published',mode:'workflow',roles:['admin'],
    settings:{stages,summary_cells:[{field_id:'totals',row:0,column_id:'overall'}],orientation:'landscape',header_layout:[{kind:'text',text:'QA header',align:'center'}],footer_layout:[{kind:'form_version',align:'right'}]},
    fields:[table,totals,{id:'ready',type:'choice',label:'Ready for review',options:['Hold','Ready'],default:'Hold'},
      {id:'comment',type:'text',label:'Reviewer notes',stage_id:'review',required:true}]},me.id);
  await open(page);await b('QA approval workflow').click();await expect(forms.getByRole('heading',{name:'QA approval workflow',exact:true})).toBeVisible();await b('Fill out').click();
  await forms.getByLabel('PDF colour theme').selectOption('forest');
  await expect(forms.locator('[data-field-id=subtotal]').first()).toContainText('6');
  await expect(forms.locator('[data-field-id=subtotal]').last()).toContainText('8');
  await expect(forms.locator('[data-field-id=overall]')).toContainText('14');
  await forms.getByLabel('Quantity',{exact:true}).first().fill('5');
  await expect(forms.locator('[data-field-id=subtotal]').first()).toContainText('10');
  await expect(forms.locator('[data-field-id=overall]')).toContainText('18');
  const rejected = page.waitForResponse(r=>r.url().endsWith('/api/forms/entry/approve'));
  await b('Approve stage').click();
  assert.equal((await rejected).ok(),false);
  await expect(forms.getByLabel('Ready for review')).toHaveValue('Hold');
  await expect(forms.getByLabel('PDF colour theme')).toHaveValue('forest');
  await forms.getByLabel('Ready for review').selectOption('Ready');
  await b('Approve stage').click();await expect(forms).toContainText('Inspection review');
  await forms.getByLabel('Reviewer notes').fill('Reviewed for fixture 检测');await b('Approve stage').click();
  await expect(forms).toContainText('submitted');
  async function downloadedPdf(name) {
    const started=page.waitForEvent('download');
    await b('Download PDF').click();
    const download=await started;
    assert.match(download.suggestedFilename(),/^QA approval workflow-.+\.pdf$/);
    const file=path.join(output,name);
    await download.saveAs(file);
    const pages=JSON.parse(execFileSync(process.env.CEASEFIRE_PYTHON || 'python',['-c',
      'import json,sys; from pypdf import PdfReader; print(json.dumps([[float(p.mediabox.width),float(p.mediabox.height),p.extract_text(),p.get_contents().get_data().decode("latin1")] for p in PdfReader(sys.argv[1]).pages]))',
      file],{encoding:'utf8',windowsHide:true}));
    assert.ok(pages.every(([w,h])=>Math.abs(w-842)<2 && Math.abs(h-595)<2),'Expected every PDF page in A4 landscape');
    assert.ok(pages.some(p=>p[3].includes('.086275 .396078 .203922 rg')),'Expected Forest PDF colours');
    return pages.map(p=>p[2]).join(' ');
  }
  const text=await downloadedPdf('form.pdf');
  for (const value of ['QA header','Reviewed for fixture','检测','18','Approved by','Form version']) assert.ok(text.includes(value),value);
  await b('Reopen previous stage').click();await page.getByRole('dialog').getByRole('button',{name:'Reopen stage',exact:true}).click();
  await expect(forms.getByLabel('Reviewer notes')).toHaveValue('Reviewed for fixture 检测');
  await expect(forms).toContainText('Reopened stage');
  assert.match(await downloadedPdf('reopened.pdf'),/Reopened stage/);
  await b('Back to forms').click();await b('Templates').click();await b('QA approval workflow').last().click();
  await expect(forms.getByRole('columnheader',{name:'Cost summary · Grand total (row 1)'})).toBeVisible();
  await expect(forms.getByRole('cell',{name:'18',exact:true})).toBeVisible();
  const assigneeLogin = {name:'Forms assignee',email:'forms-assignee@example.test',password:'Fixture-assignee-password'};
  const assignee = await post(admin,'/api/scheduler/members/save',{...assigneeLogin,role:'worker',active:true,base_rate:'0'},me.id);
  await post(admin,'/api/access/roles',{member_id:assignee.id,role:'editor',version:0},me.id);
  const templateName = 'Requested site inspection';
  await post(admin,'/api/forms/template/save',{id:require('node:crypto').randomUUID(),version:0,name:templateName,
    status:'published',roles:['admin','editor'],mode:'timeline',settings:{},
    fields:[{id:'site',type:'text',label:'Site',required:true},
      {id:'manual',type:'manual_signature',label:'Inspector signature'},
      {id:'visitor',type:'manual_signature',label:'Visitor signature'},
      {id:'zones',type:'multichoice',label:'Inspected zones',options:['North','South','West']},
      {id:'signers',type:'group',label:'Staff sign-on table',children:[
        {id:'person',type:'person',label:'Person'}, {id:'at',type:'datetime',label:'Date and time',timezone:true},
        {id:'ink',type:'manual_signature',label:'Manual signature'}]}]},me.id);
  await open(page);
  const templateRow = forms.getByRole('row').filter({hasText:templateName});
  await templateRow.getByRole('button',{name:'Assign',exact:true}).click();
  const assignDialog = page.getByRole('dialog',{name:'Assign',exact:true});
  await expect(assignDialog.getByRole('button',{name:'Assign',exact:true})).toBeDisabled();
  await expect(assignDialog.getByRole('option',{name:reader.name})).toHaveCount(1);
  await assignDialog.getByLabel('Team member').selectOption(assignee.id);
  await assignDialog.getByRole('button',{name:'Assign',exact:true}).click();
  await expect(forms.getByRole('status')).toHaveText('Assigned to '+assignee.name+'.');
  await b('Records').click();
  await expect(forms.locator('details.forms-requested')).toHaveCount(0);
  await expect(forms.getByRole('row').filter({has:page.getByRole('button',{name:templateName,exact:true})}).getByRole('cell',{name:'Requested',exact:true})).toBeVisible();
  await b('Templates').click();
  const recipient = await browser.newContext();
  try {
    await post(recipient,'/api/access/login',{email:assigneeLogin.email,password:assigneeLogin.password});
    const detailsPath = '/api/certifications/defaults';
    const personal = await (await recipient.request.get(origin+detailsPath)).json();
    await post(recipient,detailsPath,{expected_version:personal.version,fields:{...personal.fields,name:'Fixture full name'}},assignee.id);
    const company = await (await admin.request.get(origin+'/api/company-settings')).json();
    await post(admin,'/api/company-settings',{...company,name:'Fixture company'},me.id);
    const recipientPage = await recipient.newPage();
    await open(recipientPage);
    const records = recipientPage.locator('#forms-root');
    async function sign(field) {
      await field.getByRole('button',{name:'Draw signature',exact:true}).click();
      const pad=recipientPage.locator('dialog[open] canvas'),rect=await pad.boundingBox();
      await recipientPage.mouse.move(rect.x+20,rect.y+20);await recipientPage.mouse.down();
      await recipientPage.mouse.move(rect.x+80,rect.y+35,{steps:4});await recipientPage.mouse.up();
      await recipientPage.getByRole('button',{name:'Insert signature',exact:true}).click();
      await expect(field.locator('img')).toBeVisible();
    }
    await records.getByRole('button',{name:templateName,exact:true}).click();
    await records.getByRole('button',{name:'Preview',exact:true}).click();
    const templatePreview=recipientPage.getByRole('dialog',{name:'Template preview'});
    const previewSigner=templatePreview.locator('[data-field-id="manual"]');
    await expect(previewSigner.getByLabel('Full name')).toHaveValue('');
    await sign(previewSigner);
    await expect(previewSigner.getByLabel('Full name')).toHaveValue('Fixture full name');
    await expect(previewSigner.getByLabel('Company')).toHaveValue('Fixture company');
    await templatePreview.getByRole('button',{name:'Close',exact:true}).click();
    await records.getByRole('button',{name:'Back to templates',exact:true}).click();
    await records.getByRole('button',{name:'Records',exact:true}).click();
    const requested = records.locator('details.forms-requested');
    await expect(requested.locator('summary')).toHaveText('Requested (1)');
    const assignedRow = requested.getByRole('row').filter({hasText:templateName});
    await expect(assignedRow.getByRole('img',{name:'Assigned to '+assignee.name+'.'})).toHaveText('!');
    await assignedRow.getByRole('button',{name:templateName,exact:true}).click();
    await records.getByLabel('Site',{exact:false}).fill('West wing');
    const manual=records.locator('[data-field-id="manual"]'),visitor=records.locator('[data-field-id="visitor"]');
    await sign(manual);
    await expect(manual.getByLabel('Full name')).toHaveValue('Fixture full name');
    await expect(manual.getByLabel('Company')).toHaveValue('Fixture company');
    await visitor.getByLabel('Full name').fill('Visiting inspector');
    await sign(visitor);
    await expect(visitor.getByLabel('Full name')).toHaveValue('Visiting inspector');
    await expect(visitor.getByLabel('Company')).toHaveValue('');
    await visitor.getByLabel('Company').fill('Visitor company');
    const zones=records.locator('[data-field-id="zones"]'),toggle=zones.getByRole('button',{name:/^Inspected zones/});
    await toggle.focus();await toggle.press('ArrowDown');
    const north=zones.getByRole('checkbox',{name:'North'}),south=zones.getByRole('checkbox',{name:'South'});
    await expect(north).toBeFocused();await north.press('Space');
    await north.press('ArrowDown');await expect(south).toBeFocused();await south.press('Space');
    await expect(north).toBeChecked();await expect(south).toBeChecked();
    await south.press('Escape');await expect(toggle).toBeFocused();await expect(south).toBeHidden();
    await expect(toggle).toHaveText('North, South');
    const addPerson = records.getByRole('button',{name:'Add group',exact:true});
    await addPerson.click();await addPerson.click();
    const firstPerson = records.getByRole('group',{name:'Person 1',exact:true});
    const secondPerson = records.getByRole('group',{name:'Person 2',exact:true});
    await expect(secondPerson).toBeVisible();
    const buttons = firstPerson.locator('.form-drawing-actions button');
    assert.deepEqual(await buttons.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-label'))),['Draw signature','Clear','Remove']);
    const boxes = await buttons.evaluateAll(nodes=>nodes.map(n=>({top:n.offsetTop,left:n.offsetLeft})));
    assert.ok(boxes.every(b=>b.top===boxes[0].top) && boxes[0].left<boxes[1].left && boxes[1].left<boxes[2].left);
    await firstPerson.getByRole('button',{name:'Remove',exact:true}).click();
    await expect(secondPerson).toHaveCount(0);
    const draw = firstPerson.getByRole('button',{name:'Draw signature',exact:true});
    await draw.click();
    const pad = recipientPage.getByRole('dialog').locator('canvas');
    await recipientPage.getByRole('dialog').getByRole('button',{name:'Cancel',exact:true}).click();
    await expect(firstPerson.getByLabel('Full name')).toHaveValue('');
    await draw.click();
    const rect = await pad.boundingBox();
    await recipientPage.mouse.move(rect.x+20,rect.y+20);await recipientPage.mouse.down();
    await recipientPage.mouse.move(rect.x+80,rect.y+35,{steps:4});await recipientPage.mouse.up();
    await recipientPage.getByRole('dialog').getByRole('button',{name:'Insert signature',exact:true}).click();
    await expect(firstPerson.getByRole('combobox',{name:'Person',exact:true})).toHaveValue(assignee.id);
    await expect(firstPerson.getByLabel('Date and time',{exact:true})).not.toHaveValue('');
    await expect(firstPerson.getByLabel('Full name')).toHaveValue('Fixture full name');
    await expect(firstPerson.getByLabel('Company')).toHaveValue('Fixture company');
    await expect(firstPerson.getByLabel('Company')).toBeDisabled();
    await expect(firstPerson.locator('img')).toHaveCSS('background-color','rgb(255, 255, 255)');
    await records.getByRole('button',{name:'Save draft',exact:true}).click();
    await expect(records.locator('.forms-entry-toolbar .helper')).toContainText('draft');
    await expect(manual).toContainText('Fixture full name · Fixture company');
    await expect(visitor).toContainText('Visiting inspector · Visitor company');
    await toggle.click();await expect(north).toBeChecked();await expect(south).toBeChecked();
    await zones.getByRole('checkbox',{name:'West'}).check();await north.uncheck();await toggle.click();
    await records.getByRole('button',{name:'Submit form',exact:true}).click();
    await expect(records.locator('.forms-entry-toolbar .helper')).toContainText('submitted');
    await expect(firstPerson).toContainText('Fixture full name · Fixture company');
    await expect(firstPerson.locator('img')).toHaveCSS('background-color','rgb(255, 255, 255)');
    await expect(zones).toContainText('South, West');
    await records.getByRole('button',{name:'Back to forms',exact:true}).click();
    await expect(requested).toHaveCount(0);
    await expect(records.getByRole('row').filter({has:recipientPage.getByRole('button',{name:templateName,exact:true})})).toContainText('submitted');
  } finally { await recipient.close(); }
  await b('Records').click();
  const deleteRow = forms.getByRole('row').filter({has:page.getByRole('button',{name:templateName,exact:true})});
  const trash = deleteRow.getByRole('button',{name:'Delete form',exact:true});
  await trash.click();
  const confirmation = page.getByRole('dialog').filter({hasText:'Are you sure you want to delete this form?'});
  await confirmation.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(deleteRow).toBeVisible();
  await trash.click();
  await confirmation.getByRole('button',{name:'Yes',exact:true}).click();
  // The assignee submitted this form after the administrator loaded the register.
  await expect(forms.getByRole('alert')).toContainText('This form changed.');
  await expect(deleteRow).toContainText('submitted');
  await trash.click();
  await confirmation.getByRole('button',{name:'Yes',exact:true}).click();
  await expect(deleteRow).toHaveCount(0);
  await expect(forms.getByRole('button',{name:'Site QA inspection',exact:true}).first()).toBeVisible();
  await b('Templates').click();
  const templateToDelete = forms.getByRole('row').filter({hasText:'Site QA inspection revised'});
  const deleteTemplate = templateToDelete.getByRole('button',{name:'Delete template',exact:true});
  assert.equal(await templateToDelete.locator('button').last().getAttribute('aria-label'), 'Delete template');
  assert.ok(await deleteTemplate.evaluate(button => Math.abs(button.getBoundingClientRect().right -
    button.closest('.forms-row-actions').getBoundingClientRect().right) < 1), 'The trash button is at the far right of the row actions');
  await deleteTemplate.click();
  const deleteTemplateDialog = page.getByRole('dialog').filter({hasText:'Are you sure you want to delete this template?'});
  await deleteTemplateDialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(templateToDelete).toBeVisible();
  await deleteTemplate.click();
  await deleteTemplateDialog.getByRole('button',{name:'Yes',exact:true}).click();
  await expect(templateToDelete).toHaveCount(0);
  await b('Records').click();
  await b('Site QA inspection').click();
  await expect(forms).toContainText('Template version 2');
  await expect(forms).toContainText('QA site, bay B');
  const historicalDownload = page.waitForEvent('download');
  await b('Download PDF').click();
  const historicalPdf = await historicalDownload;
  assert.match(historicalPdf.suggestedFilename(), /^Site QA inspection.*\.pdf$/);
  await expect(forms.locator('.forms-feedback')).toHaveText(historicalPdf.suggestedFilename());
  await expect(forms.locator('.forms-feedback a')).toHaveText(historicalPdf.suggestedFilename());
  assert.equal(await historicalPdf.failure(), null);
  assert.deepEqual(issues,[]);console.log('Forms browser checks passed. '+output);
})().catch(error=>{console.error(error,stderr);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
