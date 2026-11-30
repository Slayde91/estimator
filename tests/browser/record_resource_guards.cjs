'use strict';
// Focus the shared helper's conflict/identity/timeout behavior; backend persistence
// and real HTTP permissions are exercised by tests.test_record_resources.
const {chromium,expect}=require('@playwright/test');
const assert=require('node:assert/strict'),path=require('node:path');
(async()=>{
 const browser=await chromium.launch({headless:true});
 try {
  const page=await browser.newPage();
  await page.route('http://127.0.0.1:19876/',route=>route.fulfill({contentType:'text/html',body:'<main id="resources"></main>'}));
  await page.goto('http://127.0.0.1:19876/');
  await page.evaluate(()=>{
   window.ClassifireAccess={user:{id:'actor-a'},can:()=>true};
   window.testState={version:0,notes:[],files:[]};window.testRequests=[];window.testConfirms=[];window.confirmAnswers=[];
   window.CeasefireDialogs={confirm:async(...args)=>{testConfirms.push(args);return confirmAnswers.shift()??false;}};
   const nativeTimeout=window.setTimeout;window.setTimeout=(fn,ms,...args)=>nativeTimeout(fn,ms===8000?50:ms,...args);
   window.fetch=async(url,options)=>{
    testRequests.push({url,body:options.body?JSON.parse(options.body):null});
    const respond=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
    if(!options.body){
     if(window.failRead)return respond({error:'The record resources are unavailable.'},400);
     if(window.holdRead)await new Promise((resolve,reject)=>{window.releaseRead=resolve;options.signal.addEventListener('abort',()=>{window.readAborted=true;reject(new DOMException('Aborted','AbortError'));},{once:true});});
     return respond(testState);
    }
    const data=JSON.parse(options.body);
    if(data.version!==testState.version)return respond({error:'Notes or Files changed. Refresh this section before trying again.'},409);
    testState={...testState,version:testState.version+1,notes:data.notes.map(row=>({...row,author:'Tester',updated_at:new Date().toISOString()}))};
    return respond(testState);
   };
  });
  for (const script of ['dates.js','form-controls.js','commercial-panels.js','commercial-documents.js','record-resources.js']) {
    await page.addScriptTag({path:path.resolve(__dirname,'../../static',script)});
  }
  const attach=()=>page.evaluate(()=>{window.helper?.close();window.helper=ClassifireRecordResources.attach(document.getElementById('resources'),{owner:{kind:'contacts',id:'a3318d52-adad-4176-9468-b4183ea00a6d'},canEdit:()=>true});});
  await attach();const host=page.locator('#resources'),create=host.getByRole('button',{name:'New note',exact:true});
  await expect(create).toBeEnabled();
  const notesHeading=host.locator('summary').filter({hasText:/^Notes \(/}),filesHeading=host.locator('summary').filter({hasText:/^Files \(/});
  const notesPanel=notesHeading.locator('..'),filesPanel=filesHeading.locator('..');
  await notesHeading.locator('span').hover();
  await page.mouse.down();
  await page.evaluate(()=>helper.refresh());
  await page.mouse.up();
  await expect(notesPanel).toHaveJSProperty('open',false);
  await notesHeading.press('Enter');
  await filesHeading.focus();
  await page.keyboard.down('Space');
  await page.evaluate(()=>helper.refresh());
  await expect(filesHeading).toBeFocused();
  await page.keyboard.up('Space');
  await expect(filesPanel).toHaveJSProperty('open',false);
  await filesHeading.press('Enter');
  for (const name of ['New note','Add files']) {
    const control=host.getByRole('button',{name,exact:true});
    await expect(control).toHaveAttribute('title',name);
    await expect(control.locator('.add-symbol[aria-hidden="true"]')).toHaveText('+');
  }
  await expect(create).toBeEnabled();await create.click();
  const note=page.getByRole('dialog',{name:'New note',exact:true});
  const body=note.getByRole('textbox',{name:'Compose text',exact:true}),done=note.getByRole('button',{name:'Done',exact:true});
  await note.getByLabel('Note title',{exact:true}).fill('Unsaved local note');await body.fill('Keep this text through a conflict.');
  await page.evaluate(()=>{testState={version:1,notes:[{id:crypto.randomUUID(),title:'Concurrent note',body:'Other user saved this.',author:'Other',updated_at:new Date().toISOString()}],files:[]};});
  await done.click();
  await expect(note.locator('[role="status"]')).toContainText('Notes or Files changed.');await expect(body).toHaveText('Keep this text through a conflict.');
  const writes=await page.evaluate(()=>testRequests.filter(row=>row.body).length);
  await done.click();assert.equal(await page.evaluate(()=>testRequests.filter(row=>row.body).length),writes,'Cancel review must not replay the write');await expect(note).toBeVisible();
  assert.equal(await page.evaluate(()=>testConfirms.at(-1)[0]),'Notes or Files changed. Save this note using the latest record?');
  await page.evaluate(()=>confirmAnswers.push(true));await done.click();await expect(note).toHaveCount(0);
  assert.deepEqual(await page.evaluate(()=>testState.notes.map(row=>row.title).sort()),['Concurrent note','Unsaved local note']);
  await expect(notesHeading).toHaveText('Notes (2)');
  await page.evaluate(()=>{window.failRead=true;});await attach();await expect(host.locator('[role="status"]')).toHaveText('The record resources are unavailable.');await expect(create).toBeDisabled();
  await page.evaluate(()=>{window.failRead=false;window.holdRead=true;window.readAborted=false;});await attach();await expect(host.locator('[role="status"]')).toHaveText('The request could not be completed.');await expect(create).toBeDisabled();assert.equal(await page.evaluate(()=>readAborted),true,'Timed out reads abort and retain disabled mutation controls');
  await page.evaluate(()=>{window.ClassifireAccess.user.id='actor-a';window.holdRead=true;window.releaseRead=null;});await attach();await page.waitForFunction(()=>typeof releaseRead==='function');
  await page.evaluate(()=>{ClassifireAccess.user.id='actor-b';releaseRead();});await page.waitForTimeout(70);
  await expect(create).toBeDisabled();await expect(host.locator('summary').first()).toHaveText('Notes (0)');assert.equal(await host.getByRole('button',{name:'Concurrent note',exact:true}).count(),0,'Old-account response must not repaint the new account');
  await page.evaluate(()=>helper.close());await expect(host.locator('details')).toHaveCount(0);
  console.log('PASS record resource helper: pointer and keyboard activation survive refresh, counts update, conflicts preserve edits, failed reads disable mutations and close cleans panels.');
 } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
