// Reopen the private project created by tests/stress_takeoffs.py and exercise the populated registers.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {spawn, spawnSync} = require('node:child_process');
const {performance} = require('node:perf_hooks');
const {chromium, expect} = require('@playwright/test');
const {chooseTakeoff} = require('./section_navigation.cjs');
const {clickProjectControl} = require('./project_actions.cjs');
const root = path.resolve(__dirname, '../..');
const folder = path.resolve(process.argv[2]);
assert.equal(path.dirname(folder), path.join(root, '.runtime', 'browser-qa'));
assert.match(path.basename(folder), /^takeoff-load-/);
const workload = JSON.parse(fs.readFileSync(path.join(folder,'takeoff-stress.json')));
assert.equal(workload.passed, true);
// A native export saves the active project. Keep the original workload repeatable.
const runFolder=fs.mkdtempSync(path.join(folder,'browser-run-'));
fs.copyFileSync(path.join(folder,'browser-project.cf.json'),path.join(runFolder,'browser-project.cf.json'));
fs.cpSync(path.join(folder,'.ceasefire-evidence'),path.join(runFolder,'.ceasefire-evidence'),{recursive:true});
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname,'fixtures.py'),'--directory',runFolder],
  {cwd:root,windowsHide:true});
const results = {timings:{},physicalRequests:[],errors:[]};
let browser, page, finished=false;
server.on('exit',(code,signal)=>{
  if(!finished && page){
    results.fixtureExit={code,signal};
    console.error('Fixture exited during browser workload',code,signal);
    void page.close().catch(()=>{});
  }
});
async function timed(label, callback) {
  const start = performance.now();
  await callback();
  results.timings[label] = Math.round(performance.now()-start);
  console.log(label, results.timings[label]);
}
(async()=>{
  const info = await new Promise((resolve,reject)=>{
    let data='',logs='';
    server.stderr.on('data',d=>logs+=d);
    server.once('exit',code=>reject(Error('Fixture exited '+code+' '+logs)));
    server.once('error',reject);
    server.stdout.on('data',d=>{data+=d;if(data.includes('\n'))resolve(JSON.parse(data.split('\n')[0]));});
  });
  assert.notEqual(info.port,8765);
  browser=await chromium.launch({headless:true});
  page=await browser.newPage({viewport:{width:1800,height:960}});
  page.setDefaultTimeout(45000);
  const requests=new Map();
  page.on('request',request=>{
    if (/\/physical\/(preview|apply)$/.test(new URL(request.url()).pathname)) {
      const sample={action:request.url().split('/').pop(),ms:null};
      results.physicalRequests.push(sample);
      requests.set(request,{started:performance.now(),sample});
    }
  });
  page.on('pageerror',err=>results.errors.push(err.message));
  page.on('response',async reply=>{
    const request=reply.request();
    if(requests.has(request)) {
      const {started,sample}=requests.get(request);
      sample.ms=Math.round(performance.now()-started);
      requests.delete(request);
    }
    if(reply.status() >= 400 && new URL(reply.url()).pathname.startsWith('/api/takeoffs/')) {
      console.error(reply.status(),new URL(reply.url()).pathname,await reply.text().catch(()=>''));
    }
  });
  await page.goto('http://127.0.0.1:'+info.port+'/');
  await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  await timed('reopen_ms',async()=>{
    await clickProjectControl(page,'Load');
    await page.getByRole('dialog').getByRole('button',{name:'Load Project',exact:true}).click();
    await expect(page.locator('#project-save-state')).toHaveText('Saved project',{timeout:60000});
  });
  for (const [name,total] of [['Steel',128],['Duct',128],['Walls/Floors',128],['Defect Reports',400],['Service Plans',300]]) {
    const physical=total>128;
    const row=page.locator(physical?'tr[data-physical-id]':'tr[data-item-id]');
    const next=page.getByRole('button',{name:physical?'Next 100 records':'Next 100',exact:true});
    await timed(name+' first page_ms',async()=>{
      await chooseTakeoff(page,name);
      await expect(page.locator('.takeoff-workspace-title')).toHaveText(name,{timeout:60000});
      await expect(next).toBeVisible({timeout:60000});
      await expect(row).toHaveCount(100,{timeout:60000});
      await expect(page.getByText(physical?new RegExp('1–100 of '+total+' visible hierarchy records'):'1–100 of '+total+' matching items',{exact:!physical})).toBeVisible();
    });
    const firstId=await row.first().getAttribute(physical?'data-physical-id':'data-item-id');
    await timed(name+' next page_ms',async()=>{
      await next.click();
      await expect(page.getByText(physical?new RegExp('101–200 of '+total+' visible hierarchy records'):'101–128 of '+total+' matching items',{exact:!physical})).toBeVisible();
      assert.notEqual(await row.first().getAttribute(physical?'data-physical-id':'data-item-id'),firstId);
    });
    async function editRegister(tag) {
      const field=physical?row.locator('input[aria-label^="Location for "]').first():row.first().locator('input[name=mark]');
      await expect(field).toBeVisible({timeout:12000});
      const pending=page.waitForResponse(reply=>reply.request().method()==='POST'
        && new URL(reply.url()).pathname.endsWith(physical?'/physical/apply':'/commands'),{timeout:physical?180000:45000});
      pending.catch(()=>{});
      const value=tag+' '+name+' '+path.basename(runFolder);
      assert.notEqual(await field.inputValue(),value);
      await field.click();
      await field.fill(value);
      await field.press('Tab');
      const reply=await pending, body=await reply.json();
      assert.equal(reply.status(),200,JSON.stringify(body.error));
      const register=physical?(name==='Defect Reports'?body.snapshot.physical.defects:body.snapshot.service_plans.barriers):body.snapshot.items;
      assert.ok(register.some(item=>item.fields[physical?'location':'mark']===value), name);
    }
    await timed(name+' edit_ms',()=>editRegister('Site review'));
    if(physical) results[name+' register options']=await row.locator('select option').count();
    if(physical) await timed(name+' matrix download_ms',async()=>{
      await page.waitForFunction(()=>!window.CeasefireTakeoffs.hasPendingOperation());
      const pending=page.waitForResponse(reply=>new URL(reply.url()).pathname.endsWith('/physical/export/pdf'));
      pending.catch(()=>{});
      await page.evaluate(()=>window.CeasefireTakeoffs.exportPhysical('pdf'));
      const reply=await pending, receipt=await reply.json();
      assert.equal(reply.status(),200,JSON.stringify(receipt));
      assert.ok(receipt.saved && receipt.destination==='project');
      assert.ok(path.resolve(receipt.path).startsWith(runFolder+path.sep));
      const check=spawnSync(process.env.CEASEFIRE_PYTHON||'python',['-c',
        "import sys; from pypdf import PdfReader; pages=PdfReader(sys.argv[1]).pages; text=' '.join(p.extract_text() for p in pages); assert all(f'S-{n:04d}' in text for n in range(1,201)); print(len(pages))",receipt.path],{encoding:'utf8',windowsHide:true});
      assert.equal(check.status,0,check.stderr);
      results[name+' matrix']={pages:Number(check.stdout),bytes:fs.statSync(receipt.path).size};
    });
    if(physical) await timed(name+' warm edit_ms',()=>editRegister('Follow-up review'));
  }
  assert.deepEqual(results.errors,[]);
  results.passed=true;
})().catch(async err=>{
  results.failure=err.stack;
  if(page && !page.isClosed()) console.error(await page.evaluate(()=>({view:document.querySelector('.view:not([hidden])')?.id,heading:document.querySelector('.takeoff-workspace-title')?.innerText,
    banner:document.querySelector('#takeoff-message')?.innerText,dialogs:[...document.querySelectorAll('dialog[open]')].map(el=>el.innerText.slice(0,250))})));
  console.error(err);process.exitCode=1;
}).finally(async()=>{
  finished=true;
  fs.writeFileSync(path.join(folder,'takeoff-browser.json'),JSON.stringify(results,null,2));
  if(browser)await browser.close();
  server.kill();
});
