const {showEstimateNotes}=require('./estimate_notes.cjs');
// Project metadata editing runs against disposable project files and directory data.
const {chromium, expect} = require('@playwright/test');
const {spawn} = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {clickProjectControl,openProjectSection,fillProjectDetails,openCurrentProjectDetails} = require('./project_actions.cjs');
const root = path.resolve(__dirname,'../..'), output = path.join(root,'.runtime/browser-qa','project-pane-'+Date.now());
fs.mkdirSync(output,{recursive:true});
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python',[path.join(__dirname,'fixtures.py'),'--directory',output],{cwd:root,windowsHide:true});
let logs='',stdout='',browser;
server.stderr.on('data',chunk=>{logs+=chunk;});
const ready = new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error(logs || 'Fixture startup timed out')),120000);
  server.on('error',error=>{clearTimeout(timer);reject(error);});
  server.on('exit',code=>{clearTimeout(timer);reject(Error(`Fixture exited ${code}: ${logs}`));});
  server.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.includes('\n')){clearTimeout(timer);resolve(JSON.parse(stdout.split('\n')[0]));}});
});
(async()=>{
  const info=await ready;assert.notEqual(info.port,8765);
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1915,height:884}});page.setDefaultTimeout(30000);
  await page.addInitScript(()=>{
    localStorage.setItem('ceasefire.ui.theme.v1','ceasefire');
    localStorage.setItem('ceasefire.audio.enabled','true');
    window.navigationAudio=[];
    const play=HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play=function(){
      const src=new URL(this.src,location.href).pathname;
      if(['/sounds/mgs-confirm2.mp3','/sounds/page.mp3'].includes(src))window.navigationAudio.push(src);
      return play.call(this);
    };
  });
  const errors=[],calls=[];page.on('pageerror',error=>errors.push(error.message));
  page.on('request',request=>{if(request.url().endsWith('/api/projects/load'))calls.push(request.postDataJSON());});
  const idle=()=>page.waitForFunction(()=>window.CeasefireDesktop?.status().ready&&!window.CeasefireDesktop.status().busy);
  await page.goto(`http://127.0.0.1:${info.port}/`);await idle();
  await clickProjectControl(page,'New');
  const newProject=page.getByRole('dialog',{name:'New project',exact:true});
  await expect(newProject).toBeVisible();
  await expect(newProject.getByRole('group',{name:'Project Details',exact:true})).toBeVisible();
  await newProject.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(newProject).toBeHidden();
  await fillProjectDetails(page,{client:'Pane Alpha Account','site-address':'10 Synthetic Street'});
  await openProjectSection(page,'quotes');await openCurrentProjectDetails(page);
  const address=page.locator('#project-pane-address');await expect(address).toHaveJSProperty('tagName','TEXTAREA');
  await expect(address).toHaveAttribute('rows','1');await expect(address).toHaveAttribute('maxlength','400');
  const shortAddressHeight=(await address.boundingBox()).height;
  await address.fill('10 Synthetic Street\nLevel 2');
  assert.ok((await address.boundingBox()).height>shortAddressHeight,'Site address expands to fit a second line');
  await page.locator('#project-pane-contact-name').fill('Alpha Person');
  await page.locator('#project-pane-contact-phone').fill('0400000001');
  await page.locator('#project-pane-contact-email').fill('alpha@example.test');
  const billingAddress=page.locator('#project-pane-billing-address');
  await expect(billingAddress).toHaveCSS('height','42px');
  await billingAddress.fill('Project accounts\nPO Box 42');
  assert.ok((await billingAddress.boundingBox()).height>42,'Billing address expands to show both lines');
  const form=page.locator('#project-details-form');
  const footer=page.locator('#project-details-footer-actions');
  const footerAction=name=>footer.getByRole('button',{name,exact:true});
  const action=form.getByLabel('Next action',{exact:true}),dueDate=form.getByLabel('Follow-up due',{exact:true});
  await action.fill('Confirm\nsite access');await footerAction('Save').click();
  assert.equal(await form.locator('input[type=date]').evaluate(el=>el.validity.valueMissing),true);
  await expect(action).toHaveValue('Confirm\nsite access');await dueDate.fill('2001-01-01');
  await page.locator('#project-pane-abn-acn').fill('Project ABN');
  let response=page.waitForResponse(r=>r.url().endsWith('/api/project/save-as'));
  await footerAction('Save').click();const initialSave=await response;assert.equal(initialSave.status(),200,await initialSave.text());await idle();
  await footerAction('Back to Projects').click();
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  assert.equal(JSON.parse(fs.readFileSync(info.project,'utf8')).estimate.billing_address,'Project accounts\nPO Box 42');
  assert.equal(JSON.parse(fs.readFileSync(info.project,'utf8')).estimate.site_address,'10 Synthetic Street\nLevel 2');
  assert.equal(JSON.parse(fs.readFileSync(info.project,'utf8')).estimate.abn_acn,'Project ABN');
  const native=JSON.parse(fs.readFileSync(info.project,'utf8'));
  assert.equal(native.project_follow_up.actions.length,1);
  assert.deepEqual(native.project_follow_up.actions[0],{id:native.project_follow_up.actions[0].id,next_action:'Confirm\nsite access',follow_up_date:'2001-01-01',status:''});
  assert.equal(Object.hasOwn(native.estimate,'next_action'),false);
  await page.locator('#link-project-folder').click();await idle();
  fs.copyFileSync(info.project,path.join(output,'second-project.cf.json'));
  await page.locator('#refresh-quotes').click();await idle();
  const listing=await (await page.request.get(new URL('/api/projects',page.url()).href)).json();assert.equal(listing.files.length,2);
  const first=listing.files.find(file=>path.resolve(file.path)===path.resolve(info.project));
  const second=listing.files.find(file=>file.id!==first.id);
  const title=file=>page.locator(`.project-kanban-card[data-project-id="${file.id}"] .project-title-button`);
  const reminder=file=>title(file).locator('xpath=ancestor::article').getByRole('button',{name:'Follow-up due',exact:true});
  await expect(reminder(first)).toBeVisible();await expect(reminder(first)).toHaveText('!');
  await expect(reminder(first)).toHaveCSS('color','rgb(217, 54, 71)');
  const firstCard=title(first).locator('xpath=ancestor::article');
  await expect(firstCard.locator('dl')).toContainText('Confirm site access');
  await expect(firstCard.locator('dl')).toContainText('01/01/2001');
  assert.ok(await reminder(first).evaluate(marker=>marker.nextElementSibling.matches('.project-card-menu')));
  await reminder(second).click();
  const followDialog=page.getByRole('dialog',{name:'Follow-up actions'});
  const followAction=followDialog.getByLabel('Next action',{exact:true});
  await expect(followAction).toHaveValue('Confirm\nsite access');
  await followAction.fill('Selected file correction');await followDialog.getByRole('button',{name:'Save',exact:true}).click();
  await expect(followDialog).toHaveCount(0);await expect(reminder(second)).toBeFocused();
  await expect(title(second).locator('xpath=ancestor::article')).toContainText('Selected file correction');
  assert.equal(JSON.parse(fs.readFileSync(info.project,'utf8')).project_follow_up.actions[0].next_action,'Confirm\nsite access');
  const back=async()=>{await page.locator('#project-details-close').click();await expect(page.locator('#project-list-card')).toBeVisible();};
  const openDetails=async file=>{
    if(await page.locator('#project-details-pane').isVisible())await back();
    await title(file).click();await idle();
    await expect(page.locator('#project-details-pane')).toBeVisible();
    await expect(page.locator('#project-list-card')).toBeHidden();
  };
  const saved=()=>page.waitForResponse(r=>r.url().endsWith('/api/projects/details/save'));
  // Clean active-project metadata saves stay clean and rotate its writable target.
  await openDetails(first);
  const toolbar=page.locator('#project-details-actions');
  for (const row of [toolbar,footer]) {
    await expect(row.locator('button')).toHaveText(['←','Save','Load','Create Quote','↻']);
    await expect(row.getByRole('button',{name:'Create Quote',exact:true})).toHaveCSS('background-color','rgb(208, 0, 27)');
    const reload = row.getByRole('button',{name:'Refresh Records',exact:true});
    await expect(reload).toHaveAttribute('title','Refresh Records');
    await expect(reload).toHaveCSS('width','44px');
    await expect(reload).toHaveCSS('height','42px');
  }
  await expect(footer.locator('[id]')).toHaveCount(0);
  await expect(toolbar.getByRole('button',{name:'Load',exact:true})).toHaveCSS('background-color','rgb(208, 0, 27)');
  await expect(footerAction('Load')).toHaveCSS('background-color','rgb(208, 0, 27)');
  await expect(toolbar.getByRole('button',{name:'Refresh Records',exact:true})).toBeEnabled();
  const refreshed=page.waitForResponse(r=>r.url().endsWith('/api/contacts/directory'));
  await footerAction('Refresh Records').click();
  assert.equal((await refreshed).status(),200);
  await expect(footerAction('Refresh Records')).toBeEnabled();
  assert.equal(await page.locator('#project-details-pane #project-details-close').count(),0);
  const [barBox,detailsBox,backBox,saveBox,footerBox]=await Promise.all([toolbar.boundingBox(),page.locator('#project-details-pane').boundingBox(),toolbar.getByRole('button',{name:'Back to Projects',exact:true}).boundingBox(),page.locator('#project-details-toolbar-save').boundingBox(),footer.boundingBox()]);
  assert.ok(barBox.y+barBox.height<detailsBox.y&&Math.abs(backBox.y-saveBox.y)<1&&backBox.x+backBox.width<saveBox.x,'Back and Save share a separate toolbar above Project Details');
  assert.ok(footerBox.y>=detailsBox.y+detailsBox.height,'Repeated actions appear below Project Details');
  const plusStyles = await page.evaluate(() => ['project-estimate-new','project-account-new'].map(id => {
    const style=getComputedStyle(document.getElementById(id));
    return Object.fromEntries(['backgroundColor','color','fontFamily','fontSize','fontWeight','width','height','borderTopWidth','borderRadius'].map(key=>[key,style[key]]));
  }));
  assert.deepEqual(plusStyles[0],plusStyles[1]);
  assert.equal(plusStyles[0].backgroundColor,'rgba(0, 0, 0, 0)');
  await expect(page.locator('#project-tools')).toBeHidden();
  const symbols=await page.locator('#project-estimate-new .add-symbol,#project-account-new .add-symbol').evaluateAll(nodes=>nodes.map(node=>node.innerHTML.trim()));
  assert.equal(symbols.length,2);assert.equal(symbols[0],symbols[1]);
  await back();
  const firstRow=title(first).locator('xpath=ancestor::article');
  await firstRow.locator('summary').click();await firstRow.getByRole('button',{name:'Browse files',exact:true}).click();await idle();
  await expect(page.locator('#project-browser')).toBeVisible();await expect(page.locator('#project-details-pane')).toBeHidden();
  for(const width of [1915,1101,800,390]){
    await page.setViewportSize({width,height:884});
    const boxes=await page.evaluate(()=>({pane:document.querySelector('#project-details-pane').getBoundingClientRect().toJSON(),browser:document.querySelector('#project-browser').getBoundingClientRect().toJSON(),heading:document.querySelector('#project-browser>.section-heading').getBoundingClientRect().toJSON(),back:document.querySelector('#project-browser-close').getBoundingClientRect().toJSON(),inside:!!document.querySelector('#view-quotes>#project-browser'),width:document.documentElement.scrollWidth,viewport:innerWidth}));
    assert.ok(boxes.inside);assert.ok(boxes.width<=boxes.viewport,JSON.stringify(boxes));
    assert.equal(boxes.pane.width,0,'Project metadata remains on its separate detail page');
    assert.ok(boxes.back.top>=boxes.heading.bottom);assert.ok(boxes.back.left<boxes.browser.left+35);
    await page.screenshot({path:path.join(output,`browser-pane-${width}.png`),fullPage:true});
  }
  await expect(page.locator('#project-browser-close')).toHaveText('←');
  await expect(page.locator('#project-browser-close')).toHaveAttribute('aria-label','Back to Projects');
  await page.setViewportSize({width:1915,height:884});await page.locator('#project-browser-close').click();
  await expect(page.locator('#project-list-card')).toBeVisible();await expect(page.locator('#project-details-pane')).toBeHidden();assert.equal(calls.length,0);
  await page.locator('.nav-button[data-view="estimate"]').click();
  await expect(page.locator('#project-tools')).toBeHidden();await expect(page.locator('.estimate-heading-art-slot')).toHaveCount(0);
  const estimateControls=page.locator('.project-estimate-controls');
  await expect(estimateControls.locator(':scope > .calculator-document-menu')).toHaveCount(1);
  await expect(estimateControls.locator('#project-estimate-create,#project-estimate-quote,#project-estimate-swms')).toHaveCount(0);
  const plusBox=await page.locator('#project-estimate-new').evaluate(button=>{const b=button.getBoundingClientRect(),s=button.querySelector('.add-symbol').getBoundingClientRect();return {offset:Math.abs((b.top+b.bottom)/2-(s.top+s.bottom)/2),left:b.left,select:document.querySelector('#project-estimate-select').getBoundingClientRect().left};});
  assert.ok(plusBox.offset<=1.1,JSON.stringify(plusBox));assert.ok(plusBox.left<plusBox.select+5);
  await openProjectSection(page,'quotes');
  await openDetails(first);
  await page.locator('#project-pane-contact-name').fill('Updated Alpha Person');
  response=saved();await page.locator('#project-details-toolbar-save').click();assert.equal((await response).status(),200);await idle();
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  assert.equal((await page.evaluate(()=>window.CeasefireProject.details())).contact_name,'Updated Alpha Person');
  // A confirmed Account change in the active saved pane rebases the Current
  // opener's old validation baseline and remains valid for the next main Save.
  await page.locator('#project-pane-client').fill('Pane Gamma Account');await page.locator('#project-account-new').click();
  const activeAccount=page.getByRole('dialog',{name:'New Company',exact:true});
  await activeAccount.getByRole('button',{name:'Save',exact:true}).click();await expect(activeAccount).not.toBeVisible();
  response=saved();await page.locator('#project-details-toolbar-save').click();const activeMetadata=await response;assert.equal(activeMetadata.status(),200,await activeMetadata.text());await idle();
  assert.equal((await page.evaluate(()=>window.CeasefireProject.details())).client,'Pane Gamma Account');
  response=page.waitForResponse(r=>r.url().endsWith('/api/project/save'));
  await page.locator('#save-current-project').click();const afterMetadataSave=await response;assert.equal(afterMetadataSave.status(),200,await afterMetadataSave.text());await idle();
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  await back();await expect(page.locator('#project-details-pane')).toBeHidden();
  // Editing another file cannot replace the open estimate or its unsaved notes.
  await page.locator('.nav-button[data-view="estimate"]').click();await showEstimateNotes(page);await page.locator('#measurements').fill('Unsaved active estimate note');
  await openProjectSection(page,'quotes');await idle();
  const active=await page.evaluate(()=>window.CeasefireProject.projectPaneSnapshot());
  const original=fs.readFileSync(info.project);
  await openDetails(second);
  await expect(page.locator('#header-project-name')).toHaveText(active.file.title);
  const pane=page.locator('#project-details-pane');
  const geometry={pane:await pane.boundingBox()};
  await expect(page.locator('#project-list-card')).toBeHidden();
  const companyPanel=page.locator('#project-workspace-side details').filter({has:page.locator('#project-company-participants')});
  const contactPanel=page.locator('#project-workspace-side details').filter({has:page.locator('#project-contact-participants')});
  await expect(companyPanel.locator(':scope > summary')).toHaveText(/^Linked Companies \(\d+\)$/);
  await expect(contactPanel.locator(':scope > summary')).toHaveText(/^Linked Contacts \(\d+\)$/);
  const sections=page.locator('#project-workspace-layout details.commercial-side-panel:visible');
  await expect(sections).toHaveCount(10);
  await expect(sections.locator(':scope > summary').filter({hasText:/^Linked Invoices/})).toHaveCount(1);
  for(const width of [390,1101,1915]){
    await page.setViewportSize({width,height:884});
    const dimensions=await sections.evaluateAll(panels=>panels.map(panel=>({
      title:panel.querySelector('summary').textContent,
      open:panel.open,
      height:panel.getBoundingClientRect().height
    })));
    for(const {title,open,height} of dimensions){
      assert.equal(open,false,title+' starts collapsed');
      assert.equal(height,54,title+' at '+width+' px viewport');
    }
  }
  for(const [label,action] of [['Notes','New note'],['Files','Add files']]){
    const summary=page.locator('#project-record-resources summary').filter({has:page.getByText(label,{exact:true})});
    const panel=summary.locator('..');
    await expect(panel).toHaveCSS('height','54px');
    await summary.click();
    await expect(panel.getByRole('button',{name:action,exact:true})).toBeVisible();
    assert.ok((await panel.boundingBox()).height>54,label+' expands to fit its contents');
    await summary.click();
    await expect(panel).toHaveCSS('height','54px');
  }
  const groups=pane.locator('#project-details-form > fieldset');
  assert.deepEqual(await groups.locator(':scope > legend').allTextContents(),['Project Details','Company Details','Contact Details','Follow-up']);
  const metadataOrder=await groups.evaluateAll(groups=>
    groups.flatMap(group=>[...group.querySelectorAll('input[id^="project-pane-"],textarea[id^="project-pane-"]')].map(control=>control.id)));
  assert.deepEqual(metadataOrder,['project-pane-number','project-pane-address','project-pane-client','project-pane-billing-address',
    'project-pane-abn-acn','project-pane-contact-name','project-pane-contact-email','project-pane-contact-phone','project-pane-next-action','project-pane-follow-up-date']);
  for(const panel of [companyPanel,contactPanel]){
    await expect(panel.locator('details')).toHaveCount(0);
    await panel.locator(':scope > summary').click();
    for(const id of ['project-pane-client','project-pane-billing-address','project-pane-abn-acn',
      'project-pane-contact-name','project-pane-contact-email','project-pane-contact-phone'])await expect(pane.locator('#'+id)).toBeVisible();
    await panel.locator(':scope > summary').click();
  }
  await page.locator('#project-pane-address').fill('20 Other Project Road');
  await page.locator('#project-pane-contact-name').fill('Other Project Person');
  await expect(action).toHaveValue('Selected file correction');await expect(form.locator('#project-pane-follow-up-date')).toHaveValue('2001-01-01');
  await action.fill('Await delivery');await dueDate.fill('2099-12-31');
  const refreshPanel=page.waitForResponse(response=>response.url().includes('/api/commercial/register?refresh=1'));
  await footerAction('Refresh Records').click();await refreshPanel;
  await expect(action).toHaveValue('Await delivery');await expect(form.locator('#project-pane-follow-up-date')).toHaveValue('2099-12-31');
  await form.getByRole('button',{name:'Add follow-up'}).click();
  const rows=form.locator('.follow-up-action-row');
  await rows.nth(1).getByLabel('Next action',{exact:true}).fill('Phone the site supervisor');
  await rows.nth(1).getByLabel('Follow-up due',{exact:true}).fill('2001-02-03');
  response=saved();await page.locator('#project-details-toolbar-save').click();assert.equal((await response).status(),200);await idle();
  await back();await expect(reminder(second)).toBeVisible();
  const secondCard=title(second).locator('xpath=ancestor::article');
  await expect(secondCard.locator('dl')).toContainText('Phone the site supervisor');
  await openDetails(second);
  await rows.nth(1).getByLabel('Follow-up status').selectOption('Completed');
  await expect(rows).toHaveCount(2);await expect(rows.nth(1).getByRole('button',{name:'Remove',exact:true})).toBeVisible();
  for(const label of ['Next action','Follow-up due','Follow-up status']){
    const pending=await rows.first().getByLabel(label,{exact:true}).boundingBox();
    const completed=await rows.nth(1).getByLabel(label,{exact:true}).boundingBox();
    assert.ok(Math.abs(pending.x-completed.x)<1 && Math.abs(pending.width-completed.width)<1,
      label+' uses the same project-detail column for pending and completed actions');
  }
  response=saved();await page.locator('#project-details-toolbar-save').click();assert.equal((await response).status(),200);await idle();
  const history=page.locator('#project-workspace-links details').filter({has:page.locator('#project-activity-heading')});
  await history.locator('summary').click();await expect(history).toContainText('Follow-up completed');
  await expect(history).toContainText('Phone the site supervisor');
  await back();await expect(reminder(first)).toBeVisible();await expect(reminder(second)).toBeHidden();
  await expect(secondCard.locator('dl')).toContainText('Await delivery');
  await openDetails(second);await expect(rows.first().locator('textarea')).toHaveValue('Await delivery');
  await expect(rows).toHaveCount(2);
  assert.deepEqual(JSON.parse(fs.readFileSync(second.path,'utf8')).project_follow_up.actions.map(row=>row.status),['','Completed']);
  await expect(page.locator('#header-project-name')).toHaveText(active.file.title);
  assert.deepEqual(fs.readFileSync(info.project),original);
  assert.deepEqual(await page.evaluate(()=>window.CeasefireProject.projectPaneSnapshot().details),active.details);
  assert.equal(await page.locator('#measurements').inputValue(),'Unsaved active estimate note');
  await expect(page.locator('#project-save-state')).toHaveText('Unsaved changes');assert.equal(calls.length,0);
  // Account search is canonical; the inline plus opens a real Accounts popup.
  const client=page.locator('#project-pane-client');await client.fill('Alpha');await client.focus();
  await expect(page.locator('#project-account-options').getByRole('option',{name:'Pane Alpha Account',exact:true})).toBeVisible();
  await page.locator('#project-account-options').getByRole('option',{name:'Pane Alpha Account',exact:true}).click();
  await page.locator('#project-pane-billing-address').fill('');await page.locator('#project-pane-abn-acn').fill('');
  await client.fill('Pane Beta Account');await page.locator('#project-account-new').click();
  const account=page.getByRole('dialog',{name:'New Company',exact:true});await expect(account).toBeVisible();
  await expect(account.getByLabel('Company',{exact:true})).toHaveValue('Pane Beta Account');
  await account.getByLabel('ABN/ACN',{exact:true}).fill('12 345 678 901');
  await account.getByLabel('Billing address',{exact:true}).fill('Company accounts\nPO Box 7');
  await account.getByRole('button',{name:'Save',exact:true}).click();await expect(account).not.toBeVisible();
  await expect(page.locator('#project-pane-billing-address')).toHaveValue('Company accounts\nPO Box 7');
  await expect(page.locator('#project-pane-abn-acn')).toHaveValue('12 345 678 901');
  response=saved();await page.locator('#project-details-toolbar-save').click();assert.equal((await response).status(),200);await idle();
  const detail=(await (await page.request.post(new URL('/api/projects/details',page.url()).href,{data:{id:second.id}})).json()).details;
  assert.equal(detail.client,'Pane Beta Account');assert.match(detail.account_id,/^[0-9a-f-]{36}$/);
  assert.equal(detail.billing_address,'Company accounts\nPO Box 7');assert.equal(detail.abn_acn,'12 345 678 901');
  assert.deepEqual(fs.readFileSync(info.project),original);assert.deepEqual(await page.evaluate(()=>window.CeasefireProject.projectPaneSnapshot().details),active.details);
  await page.screenshot({path:path.join(output,'pane-desktop.png'),fullPage:true});
  // A failed conditional save keeps edits and review on navigation is cancellable.
  const secondBefore=fs.readFileSync(second.path);
  await page.route('**/api/projects/details/save',route=>route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'The project changed. Refresh and open its details again.'})}));
  await page.locator('#project-pane-contact-name').fill('Unsaved conflict person');
  response=saved();await page.locator('#project-details-toolbar-save').click();assert.equal((await response).status(),409);await idle();
  await expect(page.locator('#project-details-status')).toContainText('project changed');
  assert.deepEqual(fs.readFileSync(second.path),secondBefore);
  const count=()=>page.evaluate(()=>window.navigationAudio.length);
  const soundBefore=await count(), quoteTab=page.locator('#project-pages [data-project-section="quote"]');
  await quoteTab.click();
  const discard=page.getByRole('dialog',{name:'Discard unsaved project details?',exact:true});await expect(discard).toBeVisible();
  assert.equal(await count(),soundBefore);
  await discard.getByRole('button',{name:'Cancel',exact:true}).click();await expect(page.locator('#view-quotes')).toBeVisible();
  assert.equal(await count(),soundBefore);
  let release,entered;
  const held=new Promise(resolve=>{release=resolve;}),loading=new Promise(resolve=>{entered=resolve;});
  await page.route('**/api/commercial/register?**',async route=>{entered();await held;await route.continue();},{times:1});
  await quoteTab.click();await discard.getByRole('button',{name:'Yes',exact:true}).click();
  await loading;assert.equal(await count(),soundBefore,'Discard alone should not play a navigation sound');
  release();await expect.poll(count).toBe(soundBefore+1);
  assert.equal(await page.evaluate(()=>window.navigationAudio.at(-1)),'/sounds/page.mp3');
  await expect(page.locator('#view-quote')).toBeVisible();
  await page.locator('#project-pages [data-project-section="quotes"]').click();
  await expect(page.locator('#project-list-card')).toBeVisible();
  await page.unroute('**/api/projects/details/save');
  await openDetails(second);
  for(const width of [1400,1101,1051,1050,800,521,520,390]){
    await page.setViewportSize({width,height:884});
    const box=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:innerWidth,pane:document.querySelector('#project-details-pane').getBoundingClientRect().toJSON(),list:document.querySelector('#project-list-card').getBoundingClientRect().toJSON()}));
    assert.ok(box.width<=box.viewport,JSON.stringify(box));
    const panes=await page.evaluate(()=>Object.fromEntries(['project-workspace-side','project-details-pane','project-workspace-links'].map(id=>[id,document.getElementById(id).getBoundingClientRect().toJSON()])));
    if(width>1050){assert.ok(panes['project-workspace-side'].right<=panes['project-details-pane'].left && panes['project-details-pane'].right<=panes['project-workspace-links'].left,JSON.stringify(panes));}
    else assert.ok(panes['project-details-pane'].bottom<=panes['project-workspace-side'].top && panes['project-workspace-side'].bottom<=panes['project-workspace-links'].top,JSON.stringify(panes));
    const fields=await page.evaluate(()=>{
      const ids=['project-pane-number','project-pane-address','project-pane-client','project-pane-billing-address','project-pane-abn-acn',
        'project-pane-contact-name','project-pane-contact-email','project-pane-contact-phone'];
      return Object.fromEntries(ids.map(id=>[id,document.getElementById(id).getBoundingClientRect().toJSON()]));
    });
    const [number,addressBox,client,billing,abn,primary,email,phone]=Object.values(fields);
    const sameRow=(left,right)=>Math.abs(left.top-right.top)<=1 && left.right<=right.left+1;
    const fullWidth=(left,right)=>Math.abs(left.left-right.left)<=1 && Math.abs(left.right-right.right)<=1;
    if(width>520){
      assert.ok(sameRow(number,addressBox) && addressBox.width>number.width,JSON.stringify(fields));
      assert.ok(sameRow(email,phone),JSON.stringify(fields));
    }else{
      assert.ok(addressBox.top>=number.bottom && fullWidth(number,addressBox),JSON.stringify(fields));
      assert.ok(phone.top>=email.bottom && fullWidth(email,phone),JSON.stringify(fields));
    }
    assert.ok(client.top>=Math.max(number.bottom,addressBox.bottom) && billing.top>=client.bottom &&
      abn.top>=billing.bottom && primary.top>=abn.bottom && email.top>=primary.bottom,JSON.stringify(fields));
    assert.ok(fullWidth(client,billing) && fullWidth(billing,abn) && fullWidth(abn,primary),JSON.stringify(fields));
    for(const control of Object.values(fields))assert.ok(control.left>=box.pane.left && control.right<=box.pane.right,JSON.stringify(fields));
    assert.equal(box.list.width,0,'The register remains hidden on the detail page');
    const firstAction=rows.first();
    const next=firstAction.getByLabel('Next action',{exact:true});
    // The date field's label identifies the visible editor in both native and enhanced mode.
    const due=firstAction.getByLabel('Follow-up due',{exact:true});
    const original=await next.inputValue();await next.fill('');
    const empty=await next.boundingBox(),date=await due.boundingBox();
    const alignment=JSON.stringify({viewport:width,nextAction:empty,followUpDue:date});
    const contactGroup=await pane.getByRole('group',{name:'Contact Details',exact:true}).boundingBox();
    assert.ok(empty.y>=contactGroup.y+contactGroup.height);
    if(Math.abs(date.y-empty.y)<=1){
      assert.ok(date.x>=empty.x+empty.width-1 && date.width<=175,alignment);
    }else{
      assert.ok(date.y>=empty.y+empty.height && Math.abs(date.x-empty.x)<=1,alignment);
    }
    await next.fill('Call');assert.equal((await next.boundingBox()).height,empty.height);
    await next.fill('A longer follow-up action that needs more room.\n'.repeat(9));assert.ok((await next.boundingBox()).height>empty.height);
    await next.fill(original);
    await page.screenshot({path:path.join(output,`pane-${width}.png`),fullPage:true});
  }
  await expect(page.locator('#project-list-card')).toBeHidden();
  // Fresh metadata must not grant write access to a stale open workspace.
  await page.setViewportSize({width:1915,height:884});await page.locator('#project-details-close').click();
  const external=JSON.parse(fs.readFileSync(info.project,'utf8'));
  external.estimate.measurements='External saved estimate note';
  external.estimates.find(entry=>entry.id===external.active_estimate_id).workspace.estimate.measurements='External saved estimate note';
  fs.writeFileSync(info.project,JSON.stringify(external,null,2));
  const externalBytes=fs.readFileSync(info.project);
  await openDetails(first);
  await expect(page.locator('#project-details-status')).toContainText('changed outside this open estimate');
  await expect(page.locator('#project-details-save')).toBeHidden();
  await expect(page.locator('#project-details-toolbar-save')).toBeDisabled();
  await expect(page.locator('#project-details-close')).toBeEnabled();
  await expect(footerAction('Save')).toBeDisabled();
  await expect(footerAction('Create Quote')).toBeDisabled();
  await expect(footerAction('Back to Projects')).toBeEnabled();
  assert.equal((await page.evaluate(()=>window.CeasefireProject.projectPaneSnapshot())).file.save_token,active.file.save_token);
  await page.locator('#project-details-close').click();await openCurrentProjectDetails(page);
  await expect(page.locator('#project-pane-client')).toBeEnabled();await expect(page.locator('#project-pane-contact-name')).toBeEnabled();
  await page.locator('#project-details-close').click();
  response=page.waitForResponse(r=>r.url().endsWith('/api/project/save'));
  await page.locator('#save-current-project').click();assert.ok((await response).status()>=400);await idle();
  assert.deepEqual(fs.readFileSync(info.project),externalBytes);
  assert.equal((await page.evaluate(()=>window.CeasefireProject.projectPaneSnapshot())).file.save_token,active.file.save_token);
  assert.equal(calls.length,0);
  await openDetails(second);
  await toolbar.getByRole('button',{name:'Create Quote',exact:true}).click();
  await page.getByRole('dialog',{name:'Save changes before opening the linked project?'}).getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(calls.length,0);
  await expect(page.locator('#measurements')).toHaveValue('Unsaved active estimate note');
  const loaded=page.waitForResponse(r=>r.url().endsWith('/api/projects/load'));
  await footerAction('Load').click();
  const replacement=page.getByRole('dialog',{name:'Save changes before opening the linked project?'});
  if(await replacement.isVisible())await replacement.getByRole('button',{name:'Open without saving',exact:true}).click();
  assert.equal((await loaded).status(),200);await idle();
  await expect(page.locator('#view-estimate')).toBeVisible();
  assert.equal(calls.length,1);
  assert.equal(await page.evaluate(()=>window.CeasefireProject.projectPaneSnapshot().file.path),second.path);
  await openProjectSection(page,'quotes');await openDetails(first);
  await footerAction('Create Quote').click();
  const editor=page.locator('#commercial-quote-root');
  await expect(editor.getByLabel('Client',{exact:true})).toHaveValue(external.estimate.client);
  assert.equal(await page.evaluate(()=>window.CeasefireProject.projectPaneSnapshot().file.path),first.path);
  assert.equal(calls.length,2);
  await expect(editor.locator('.commercial-editor-actions').getByRole('button',{name:'Save',exact:true})).toBeEnabled();
  await editor.locator('.commercial-editor-actions').getByRole('button',{name:'Back to Quotes',exact:true}).click();
  await page.getByRole('dialog',{name:'Discard the current quote?'}).getByRole('button',{name:'Yes'}).click();
  await idle();
  await openProjectSection(page,'quotes');await openCurrentProjectDetails(page);
  await toolbar.getByRole('button',{name:'Create Quote',exact:true}).click();
  await expect(editor.getByLabel('Client',{exact:true})).toHaveValue(external.estimate.client);
  assert.equal(calls.length,2,'creating a quote for the active project keeps its open workspace');
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(output,'evidence.json'),JSON.stringify({checks:['clean active metadata save','active metadata Account change remains valid for main Save','dirty active draft preserved','other file only updated','canonical account search and popup','conditional failure retains edit','Cancel and Yes discard review','desktop and mobile geometry','stale active workspace cannot acquire capability or overwrite external edits','blocked pane recovers current inputs'],geometry,errors},null,2));
  console.log('Project details pane browser checks passed: '+output);
})().catch(error=>{console.error(error);console.error(logs);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
