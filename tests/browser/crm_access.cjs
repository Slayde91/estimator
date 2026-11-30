'use strict';
// Test mandatory staff access and one-time provisioning on a disposable site.
const {chromium,expect}=require('@playwright/test'),{spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),out=path.join(root,'.runtime/browser-qa','crm-access-'+Date.now());fs.mkdirSync(out,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'fixtures.py'),'--directory',out,'--real-auth'],{cwd:root,windowsHide:true});
let logs='',text='',browser;server.stderr.on('data',x=>logs+=x);
const ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error(logs||'Fixture timeout')),120000);server.stdout.on('data',x=>{text+=x;if(text.includes('\n')){clearTimeout(timer);resolve(JSON.parse(text.split('\n')[0]));}});server.once('error',reject);server.once('exit',x=>{clearTimeout(timer);reject(Error('Fixture exited '+x));});});

async function checkSharedAccountSwitch(browser, base) {
  const context = await browser.newContext();
  const observer = await context.newPage();
  const actor = await context.newPage();
  const errors = [];
  for (const tab of [observer, actor]) tab.on('pageerror', error => errors.push(error.message));
  const team = observer.locator('#settings-team-members');
  const admin = {email:'manager@example.test', password:'Fixture-manager-password'};
  const worker = {email:'viewer@example.test', password:'Fixture-viewer-password'};
  let releaseAudit, releaseSession;
  const auditGate = new Promise(resolve => { releaseAudit = resolve; });
  const sessionGate = new Promise(resolve => { releaseSession = resolve; });
  const login = async credentials => {
    const form = actor.locator('#staff-login');
    await form.getByLabel('Email', {exact:true}).fill(credentials.email);
    await form.getByLabel('Password', {exact:true}).fill(credentials.password);
    await form.getByRole('button', {name:'Sign in', exact:true}).click();
  };
  const confirmSignOut = async () => {
    await actor.getByRole('dialog', {name:'Sign out'}).getByRole('button', {name:'Sign out', exact:true}).click();
    await expect(actor.locator('#staff-login')).toBeVisible();
  };
  try {
    const loginResponse = await context.request.post(base + '/api/access/login', {data:admin});
    assert.equal(loginResponse.status(), 200);
    let auditStarted = false;
    await observer.route('**/api/access/audit', async route => {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      auditStarted = true;
      await auditGate;
      await route.fulfill({response});
    }, {times:1});
    await observer.goto(base);
    await observer.locator('#settings-navigation-toggle').click();
    await expect(team.locator('.scheduler-team')).toBeVisible();
    await expect(team).toContainText(worker.email);
    await expect.poll(() => auditStarted).toBe(true);
    await actor.goto(base);
    await actor.locator('#settings-navigation-toggle').hover();
    await actor.locator('#settings-navigation-menu').getByRole('button', {name:'Sign out', exact:true}).click();
    let sessionChecked = false;
    await observer.route('**/api/access/session', async route => {
      sessionChecked = true;
      await sessionGate;
      await route.continue();
    });
    await confirmSignOut();
    await expect.poll(() => sessionChecked).toBe(true);
    await expect(team.locator('.scheduler-team')).toHaveCount(0);
    await expect(team).not.toContainText(worker.email);
    const oldAudit = observer.waitForResponse(response => new URL(response.url()).pathname === '/api/access/audit');
    releaseAudit();
    await (await oldAudit).finished();
    await observer.evaluate(() => new Promise(requestAnimationFrame));
    await expect(team.locator('details')).toHaveCount(0);
    await expect(team.getByRole('button', {name:'Save', exact:true})).toHaveCount(0);
    releaseSession();
    await expect(observer.locator('#staff-login')).toBeVisible();
    await login(worker);
    // Both tabs replace their entire document when the shared login changes.
    await expect(actor.locator('#staff-scheduler-page')).toBeVisible({timeout:45000});
    await expect(observer.locator('#staff-scheduler-page')).toBeVisible({timeout:45000});
    await expect(observer.locator('#settings-team-members')).toHaveCount(0);
    assert.equal((await context.request.get(base + '/api/access/members')).status(), 403);
    // Check both directions when a suspended tab misses the notification.
    const restored = await context.request.post(base + '/api/access/login', {data:admin});
    assert.equal(restored.status(), 200);
    await observer.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true})));
    await observer.locator('#settings-navigation-toggle').click();
    await expect(team.locator('.scheduler-team')).toBeVisible();
    await expect(team).toContainText(admin.email);
    const switched = await context.request.post(base + '/api/access/login', {data:worker});
    assert.equal(switched.status(), 200);
    await observer.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true})));
    await expect(observer.locator('#staff-scheduler-page')).toBeVisible({timeout:45000});
    await expect(observer.locator('#settings-team-members')).toHaveCount(0);
    assert.deepEqual(errors, []);
  } finally {
    releaseAudit();
    releaseSession();
    await context.close();
  }
}
(async()=>{
 const info=await ready;assert.notEqual(info.port,8765);const base='http://127.0.0.1:'+info.port;
 browser=await chromium.launch({headless:true});const admin=await browser.newContext(),page=await admin.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(45000);
 async function post(context,route,data){let headers={};if(['/api/access/settings','/api/access/roles'].includes(route) || route.startsWith('/api/forms/')){const session=await(await context.request.get(base+'/api/access/session')).json();if(session.user)headers={'X-CRM-Member':session.user.id};}const r=await context.request.post(base+route,{data,headers});assert.equal(r.status(),200,await r.text());return r.json();}
 await page.goto(base);await expect(page.getByRole('heading',{name:'Create administrator account'})).toBeVisible();
 for(const path of ['/api/bootstrap','/api/contacts/directory','/api/scheduler/organization','/api/projects']){
   assert.equal((await admin.request.get(base+path)).status(),401,path);
 }
 await page.getByLabel('Name',{exact:true}).fill('CRM Manager');
 await page.getByLabel('Email',{exact:true}).fill('manager@example.test');
 await page.getByLabel('Password',{exact:true}).fill('Fixture-manager-password');
 await page.getByRole('button',{name:'Create administrator account'}).click();
 await page.waitForFunction(()=>window.CeasefireDesktop?.status()?.ready);
 assert.equal((await admin.request.post(base+'/api/access/setup',{data:{name:'Second',email:'second@example.test',password:'Fixture-admin-password'}})).status(),409);
 const worker=await post(admin,'/api/scheduler/members/save',{name:'CRM Viewer',email:'viewer@example.test',password:'Fixture-viewer-password',role:'worker',active:true,base_rate:'0'});
 const second=await post(admin,'/api/scheduler/members/save',{name:'CRM Second',email:'second@example.test',password:'Fixture-second-password',role:'worker',active:true,base_rate:'0'});
 await post(admin,'/api/access/roles',{member_id:worker.id,role:'viewer',version:0});
 const identity=await(await admin.request.get(base+'/api/access/session')).json();
 assert.equal((await admin.request.post(base+'/api/access/settings',{headers:{'X-CRM-Member':identity.user.id},data:{enabled:false,version:identity.version}})).status(),403);
 await page.goto(base);await page.waitForFunction(()=>window.CeasefireDesktop?.status()?.ready);
 await page.locator('nav [data-view=settings]').click();const access=page.locator('#settings-team-members');
 await expect(access.getByRole('heading',{name:'Team members'})).toBeVisible();await expect(access).toContainText('CRM Manager');
 await expect(access.getByRole('button',{name:'Sign out',exact:true})).toHaveCount(0);
 await expect(access.locator(':scope > .section-heading + .scheduler-team')).toBeVisible();
 await expect(page.getByLabel('Company logo (PNG or JPEG)',{exact:true})).toHaveCount(1);
 await expect(page.getByLabel('Main PDF cover sheet',{exact:true})).toHaveCount(1);
 await expect(page.locator('#staff-access-settings')).toHaveCount(0);
 await expect(access.getByRole('checkbox')).toHaveCount(0);
 await expect(access.locator(':scope > button')).toHaveCount(0);
 const role=access.getByRole('combobox',{name:'CRM Viewer Account Type'}),save=access.getByRole('button',{name:'Save',exact:true});
 await expect(role).toHaveValue('');
 await expect(role.locator('option:not([hidden])')).toHaveText(['Administrator','Estimator','Coordinator','Technician','Technician+']);
 await expect(access.getByRole('combobox',{name:'CRM Manager Account Type'})).toHaveValue('admin');
 const desktopSize=page.viewportSize();
 for(const width of [1579,390]){
   await page.setViewportSize({width,height:893});
   const cards=access.locator('.scheduler-team > .card');
   await expect(cards).toHaveCount(3);
   assert.ok(await cards.evaluateAll(items=>items.every(card=>{
     const field=card.querySelector('.team-member-account-type');
     const bounds=card.getBoundingClientRect();
     const label=field.querySelector('span').getBoundingClientRect();
     const control=field.querySelector('select').getBoundingClientRect();
     return control.width>=125 && control.left>=bounds.left && control.right<=bounds.right
       && control.top>=label.bottom && control.bottom<=bounds.bottom;
   })), 'Team member account type fits inside each card at '+width+' px');
   const history=access.locator(':scope > details');
   const summary=history.locator('summary');
   await expect(summary).toHaveText('Access history');
   for(const open of [false,true]){
     if(open)await summary.click();
     const gaps=await access.evaluate(panel=>{
       const bounds=selector=>panel.querySelector(selector).getBoundingClientRect();
       const cards=bounds('.scheduler-team'), history=bounds('details');
       return {above:history.top-cards.bottom, below:bounds('.actions button').top-history.bottom,
         inside:bounds('details .table-scroll').top-bounds('summary').bottom};
     });
     assert.ok(gaps.above>=16 && gaps.below>=16, 'Space around Access history at '+width+' px');
     if(open)assert.ok(gaps.inside>=10, 'Space above the expanded audit table at '+width+' px');
   }
   await summary.click();
 }
 await page.setViewportSize(desktopSize);
 await expect(save).toBeDisabled();
 await expect(save).toHaveClass(/primary/);
 await access.getByRole('button',{name:'Add team member',exact:true}).click();
 const addMember=page.getByRole('dialog',{name:'Add team member'});
 await expect(addMember.getByLabel('Email / sign-in')).toBeVisible();
 assert.deepEqual(await addMember.getByLabel('Account type',{exact:true}).locator('option:not([disabled])').allTextContents(),
   ['Administrator','Estimator','Coordinator','Technician','Technician+']);
 await addMember.getByRole('button',{name:'Close',exact:true}).click();
 const viewerCard=access.locator('.scheduler-team > section').filter({has:page.getByRole('heading',{name:'CRM Viewer',exact:true})});
 await viewerCard.getByRole('button',{name:'Edit member',exact:true}).click();
 const editMember=page.getByRole('dialog',{name:'Edit team member'});
 await expect(editMember.getByLabel('Name',{exact:true})).toHaveValue('CRM Viewer');
 await expect(editMember.getByLabel('Account type',{exact:true})).toHaveValue('');
 await editMember.getByRole('button',{name:'Close',exact:true}).click();
 const third=await post(admin,'/api/scheduler/members/save',{name:'CRM Third',email:'third@example.test',password:'Fixture-third-password',role:'worker',active:true,base_rate:'0'});
 await page.reload();await page.waitForFunction(()=>window.CeasefireDesktop?.status()?.ready);
 await page.locator('nav [data-view=settings]').click();
 await page.evaluate(()=>{
   const original=HTMLMediaElement.prototype.play;
   window.CeasefireAudioSettings.setEnabled(true);
   window.roleErrorBleeps=0;
   HTMLMediaElement.prototype.play=function(){
     if(this.src.endsWith('/sounds/radiobleep.mp3')){window.roleErrorBleeps++;return Promise.resolve();}
     return original.call(this);
   };
 });
 await page.route('**/api/access/account-types',route=>route.fulfill({status:409,contentType:'application/json',
   body:JSON.stringify({error:'Synthetic role conflict'})}),{times:1});
 const secondRole=access.getByRole('combobox',{name:'CRM Second Account Type'});
 await secondRole.selectOption('technician');
 await access.getByRole('combobox',{name:'CRM Third Account Type'}).selectOption('estimator');
 await save.click();
 await expect(access.getByRole('alert')).toHaveText('Synthetic role conflict');
 await expect(access.getByRole('alert')).toBeInViewport();
 assert.equal(await page.evaluate(()=>window.roleErrorBleeps),1,'The staff access error announces once');
 await expect(secondRole).toHaveValue('technician');
 await save.click();
 await expect(access.getByText('Staff access saved.',{exact:true})).toBeVisible();
 const savedRoles=(await(await admin.request.get(base+'/api/access/members')).json()).members;
 assert.ok(savedRoles.some(member=>member.id===worker.id&&member.role==='viewer'&&!member.account_type));
 assert.ok(savedRoles.some(member=>member.id===second.id&&member.account_type==='technician'));
 assert.ok(savedRoles.some(member=>member.id===third.id&&member.account_type==='estimator'));
 assert.ok((await admin.cookies()).find(c=>c.name==='classifire_access').httpOnly);
 assert.ok(!await page.evaluate(()=>document.cookie.includes('classifire_access')));
 const saved=await page.evaluate(async()=>{const directory=await(await fetch('/api/contacts/directory')).json();const r=await fetch('/api/contacts/accounts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({version:directory.version,fields:{company:'Named Access QA',billing_address:'',abn_acn:''}})});return {status:r.status,body:await r.json()};});
 assert.equal(saved.status,200,JSON.stringify(saved.body));
 const directory=await(await admin.request.get(base+'/api/contacts/directory')).json();
 assert.ok(directory.accounts.some(item=>item.company==='Named Access QA'),'A real named write succeeds through the current-member guard');
 const reminder=await admin.request.post(base+'/api/contacts/leads',{headers:{'X-CRM-Member':identity.user.id},data:{
   version:directory.version,fields:{name:'View-only reminder',company:'Reminder QA',next_action:'Check site',follow_up_date:'2001-01-01'}}});
 assert.equal(reminder.status(),200,await reminder.text());
 await page.screenshot({path:path.join(out,'staff-settings.png'),fullPage:true});
 const viewers=await browser.newContext({viewport:{width:390,height:844}}),view=await viewers.newPage();view.setDefaultTimeout(45000);
 view.on('pageerror',e=>errors.push(e.message));const requests=[];
 view.on('response',r=>{if(r.status()>=400)requests.push({path:new URL(r.url()).pathname,status:r.status()});});
 await view.goto(base);await expect(view.getByRole('heading',{name:'Staff sign in'})).toBeVisible();
 await view.screenshot({path:path.join(out,'staff-signin-phone.png'),fullPage:true});
 assert.ok(await view.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await view.getByLabel('Email',{exact:true}).fill('viewer@example.test');await view.getByLabel('Password',{exact:true}).fill('Fixture-viewer-password');
 await view.getByRole('button',{name:'Sign in',exact:true}).click();
 await view.waitForFunction(()=>window.CeasefireDesktop?.status()?.ready,{timeout:45000});
 await expect(view.getByText('View-only access. An editor is required to save changes.',{exact:true})).toBeVisible();
 await view.locator('nav [data-view=contacts]').click();
 const due=view.getByRole('button',{name:'Follow-up due',exact:true});
 await due.click();
 const review=view.getByRole('dialog',{name:'Follow-up actions'});
 await expect(review.getByRole('textbox',{name:'Next action'})).toHaveValue('Check site');
 await expect(review.getByRole('textbox',{name:'Next action'})).not.toBeEditable();
 await expect(review.getByRole('combobox',{name:'Follow-up status'})).toBeDisabled();
 await expect(review.getByRole('button',{name:'Save',exact:true})).toHaveCount(0);
 await review.getByRole('button',{name:'Close',exact:true}).click();await expect(due).toBeFocused();
 const denied=await view.evaluate(async()=>{const r=await fetch('/api/contacts/leads',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});return {status:r.status,body:await r.json()};});
 assert.equal(denied.status,403);assert.match(denied.body.error,/view-only/);
 await post(admin,'/api/access/roles',{member_id:worker.id,role:'none',version:1});await view.reload();
 await expect(view.locator('#scheduler-root').getByRole('heading',{name:'Scheduler',exact:true})).toBeVisible();
 await view.locator('#staff-portal-sign-out').click();
 const signOut=view.getByRole('dialog',{name:'Sign out',exact:true});await expect(signOut).toContainText('CRM Viewer');
 await signOut.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal((await viewers.request.get(base+'/api/contacts/directory')).status(),403);
 const fieldUser=await browser.newContext();
 await post(fieldUser,'/api/access/login',{email:'second@example.test',password:'Fixture-second-password'});
 const fieldPage=await fieldUser.newPage();
 await fieldPage.addInitScript(() => localStorage.setItem('ceasefire.ui.theme.v1','modern-simple'));
 await fieldPage.goto(base);
 await expect(fieldPage.getByRole('button',{name:'Technical Library',exact:true})).toBeVisible();
 await fieldPage.getByRole('button',{name:'Technical Library',exact:true}).click();
 await expect(fieldPage.locator('[data-library-search="technical"]')).toBeVisible();
 await expect(fieldPage.getByRole('button',{name:'Add Technical Library item'})).toHaveCount(0);
 const template=await post(admin,'/api/forms/template/save',{id:require('node:crypto').randomUUID(),version:0,
   name:'Portal draft check',status:'published',roles:['admin','editor'],mode:'timeline',settings:{},
   fields:[{id:'notes',type:'text',label:'Visit notes',required:true}]});
 await post(admin,'/api/forms/entry/assign',{id:require('node:crypto').randomUUID(),template_id:template.id,
   template_version:template.version,member_id:second.id});
 await fieldPage.getByRole('button',{name:'Forms',exact:true}).click();
 await expect(fieldPage.locator('#forms-root .forms-register')).toBeVisible();
 await expect(fieldPage.getByRole('button',{name:'Templates',exact:true})).toHaveCount(0);
 await fieldPage.getByRole('button',{name:template.name,exact:true}).click();
 const palette=fieldPage.locator('#forms-root').getByLabel('PDF colour theme');
 await expect(palette).toHaveValue('ceasefire');
 await expect(palette.locator('option[value="ocean"]')).toHaveCount(1);
 assert.notEqual(await fieldPage.locator('html').getAttribute('data-theme-layout'),'sidebar');
 assert.equal(await fieldPage.evaluate(() => window.CeasefireTheme.downloadHeaders()['X-Estimator-Document-Theme']),'ceasefire');
 await palette.selectOption({label:'Monochrome'});
 const savedForm=fieldPage.waitForResponse(response=>new URL(response.url()).pathname==='/api/forms/entry/save');
 await fieldPage.getByRole('button',{name:'Save draft',exact:true}).click();
 assert.equal((await (await savedForm).json()).pdf_theme,'monochrome');
 await expect(palette).toHaveValue('monochrome');
 const exportedForm=fieldPage.waitForResponse(response=>new URL(response.url()).pathname==='/api/forms/entry/pdf');
 const formDownload=fieldPage.waitForEvent('download');
 await fieldPage.getByRole('button',{name:'Download PDF',exact:true}).click();
 const formPdf=await exportedForm;
 assert.equal(new URL(formPdf.url()).searchParams.get('theme'),'monochrome');
 assert.equal(formPdf.status(),200);
 const downloadedForm=await formDownload;
 assert.match(downloadedForm.suggestedFilename(),/\.pdf$/i);
 assert.equal(fs.readFileSync(await downloadedForm.path()).subarray(0,5).toString(),'%PDF-');
 const visitNotes=fieldPage.getByLabel('Visit notes');
 await visitNotes.fill('Awaiting approval');
 assert.equal(await fieldPage.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),false);
 await fieldPage.locator('#staff-portal-sign-out').click();
 const fieldSignOut=fieldPage.getByRole('dialog',{name:'Sign out',exact:true});
 await expect(fieldSignOut).toContainText('Signing out will discard unsaved changes.');
 await fieldSignOut.getByRole('button',{name:'Close',exact:true}).click();
 await expect(visitNotes).toHaveValue('Awaiting approval');
 assert.equal((await fieldUser.request.get(base+'/api/projects')).status(),403);
 await checkSharedAccountSwitch(browser, base);
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(out,'result.json'),JSON.stringify({passed:true,manager_id:identity.user.id,errors,viewer_responses:requests,checks:['first-run project data gate and one-time setup','mandatory sign-in without an opt-out control','real sign-in','HttpOnly root cookie','staff roles','viewer boot','server mutation denial','role revocation','phone layout','shared-tab account switches clear Team settings and pending administrator responses','restored tab follows current cookie into worker portal']},null,2));console.log('PASS CRM access '+out);
})().catch(e=>{console.error(e);console.error(logs);process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});

