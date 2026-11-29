'use strict';

const {chromium, expect} = require('@playwright/test');
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {mkdtemp} = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {createInterface} = require('node:readline');

const manager = {name:'Dashboard manager',email:'manager@example.test',password:'Manager-fixture-password'};
const technician = {name:'Site technician',email:'technician@example.test',password:'Technician-fixture-password'};
const layout = {id:'monthly-review',title:'Monthly review',version:0,tabs:[
  {id:'overview',title:'Overview',widgets:[{id:'forms',title:'Form records',width:1,type:'aggregate',config:{source:'forms',measure:'count'}}]},
  {id:'work-won',title:'Work won',widgets:[{id:'projects',title:'Project outcomes',width:2,type:'bar',config:{
    source:'projects',measure:'count',dimension:'status',filters:[{field:'status',op:'eq',value:'Won'}]
  }}]}
]};

async function startWorkspace(folder, seed) {
  const command = [path.join(__dirname,'fixtures.py'),'--real-auth','--directory',folder];
  if (seed) command.push('--dashboard-projects');
  const child = spawn(process.env.CEASEFIRE_PYTHON || 'python',command,{cwd:path.resolve(__dirname,'../..'),windowsHide:true});
  let errors = '';
  child.stderr.on('data',chunk=>{errors=(errors+chunk).slice(-5000);});
  const stdout = createInterface({input:child.stdout});
  const [line] = await Promise.race([once(stdout,'line'),once(child,'exit').then(()=>{throw Error(errors);})]);
  const {port} = JSON.parse(line);
  assert.notEqual(port,8765);
  return {base:'http://127.0.0.1:'+port,close:async()=>{
    const closed=once(child,'close');
    child.kill();
    await closed;
  }};
}

async function post(context,route,data,member) {
  const reply = await context.request.post(route,{data,headers:member?{'X-CRM-Member':member}:{}});
  assert.equal(reply.status(),200,route+' '+await reply.text());
  return reply.json();
}

function drill(page) {return page.getByRole('dialog',{name:'Project outcomes · Won'});}

async function expectProjectList(page,titles,pageNumber) {
  const dash = page.locator('#home-dashboards-root');
  const dialog = drill(page);
  await expect(dialog.getByLabel('Search records')).toHaveValue('Customer');
  await expect(dialog.getByLabel('Items per page')).toHaveValue('10');
  await expect(dialog.getByRole('combobox',{name:'Page',exact:true})).toHaveValue(String(pageNumber));
  await expect(dialog.locator('tbody button')).toHaveText(titles);
  await expect(dialog.getByRole('listitem').filter({hasText:'Status Is Won'})).toHaveCount(2);
  await expect(dialog.getByText(/This month.*Updated/)).toBeVisible();
  await expect(dash.getByRole('heading',{name:layout.title,includeHidden:true,exact:true})).toBeAttached();
  await expect(dash.getByRole('button',{name:'Work won',includeHidden:true,exact:true})).toHaveAttribute('aria-pressed','true');
}

async function main() {
  const folder = await mkdtemp(path.join(os.tmpdir(),'dashboard-reopen-'));
  const profile = path.join(folder,'profile');
  const jsErrors=[];
  let server, context, page;
  async function launch() {
    context=await chromium.launchPersistentContext(profile,{headless:true,baseURL:server.base,viewport:{width:1440,height:900}});
    page=context.pages()[0];
    page.on('pageerror',error=>jsErrors.push(error.message));
  }
  try {
    server=await startWorkspace(folder,true);
    await launch();
    await post(context,'/api/access/setup',manager);
    const me=(await (await context.request.get('/api/access/session')).json()).user;
    const worker=await post(context,'/api/scheduler/members/save',{...technician,role:'worker',active:true,base_rate:'0'},me.id);
    await post(context,'/api/access/account-types',{changes:[{member_id:worker.id,version:worker.version,account_type:'technician'}]},me.id);
    await post(context,'/api/projects/link-folder',{},me.id);
    await post(context,'/api/dashboards/save',layout,me.id);
    await page.goto('/');
    await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
    await page.getByRole('button',{name:'Back to dashboards',exact:true}).click();
    await page.getByRole('button',{name:layout.title,exact:true}).click();
    const periods = () => page.getByRole('combobox',{name:'Tab reporting period',exact:true});
    await periods().selectOption({label:'Last month'});
    await page.getByRole('button',{name:'Work won',exact:true}).click();
    await expect(periods()).toHaveValue('widget');
    await periods().selectOption({label:'This month'});
    await page.getByRole('group',{name:'Project outcomes'}).getByRole('button',{name:'Won',exact:true}).click();
    const dialog=drill(page);
    await expect(dialog.locator('tbody tr')).toHaveCount(12);
    await dialog.getByLabel('Search records').fill('Customer');
    await dialog.getByLabel('Items per page').selectOption('10');
    await expect(dialog.locator('tbody tr')).toHaveCount(10);
    const first=await dialog.locator('tbody button').allTextContents();
    await dialog.getByRole('combobox',{name:'Page',exact:true}).selectOption('2');
    await expect(dialog.locator('tbody tr')).toHaveCount(2);
    const second=await dialog.locator('tbody button').allTextContents();
    await dialog.getByRole('button',{name:'Save list',exact:true}).click();
    await dialog.getByLabel('List name').fill('Customer projects to review');
    await dialog.getByRole('button',{name:'Save',exact:true}).click();
    await expect(dialog.getByText('List saved.',{exact:true})).toBeVisible();
    await page.reload();
    await expectProjectList(page,second,2);
    await expect.poll(()=>page.evaluate(()=>window.CeasefireDesktop?.status().busy)).toBe(false);

    // A desktop restart reopens the same database on a fresh localhost port.
    await context.close();context=null;
    const firstPort=server.base;
    await server.close();server=null;
    server=await startWorkspace(folder,false);
    assert.notEqual(server.base,firstPort);
    await launch();
    await page.goto('/');
    await expectProjectList(page,second,2);
    await drill(page).getByRole('button',{name:'Close',exact:true}).click();
    await expect(periods()).toHaveValue('this_month');
    await page.getByText('Saved lists',{exact:true}).click();
    await page.getByRole('button',{name:'Customer projects to review',exact:true}).click();
    await expectProjectList(page,second,2);
    await drill(page).getByRole('button',{name:second[0],exact:true}).click();
    await expect(page.getByRole('button',{name:'Back to dashboard',exact:true}).first()).toBeVisible();
    await page.reload();
    await expectProjectList(page,second,2);

    // The browser profile is shared, but each signed-in account has its own resume point.
    await post(context,'/api/access/login',{email:technician.email,password:technician.password});
    await page.reload();
    const techDashboard=page.locator('[data-technician-view=dashboards]');
    const scheduler=page.locator('[data-technician-view=scheduler]');
    await expect(scheduler).toHaveAttribute('aria-pressed','true');
    await techDashboard.click();
    await expect(page.getByRole('heading',{name:'My requested forms'})).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Work won',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Back to dashboards',exact:true}).click();
    await page.getByRole('button',{name:layout.title,exact:true}).click();
    await expect(periods()).toHaveValue('widget');
    await periods().selectOption({label:'Last 7 days'});
    await page.reload();
    await expect(techDashboard).toHaveAttribute('aria-pressed','true');
    await expect(periods()).toHaveValue('last_7_days');
    await scheduler.click();
    await page.reload();
    await expect(scheduler).toHaveAttribute('aria-pressed','true');
    await post(context,'/api/access/login',{email:manager.email,password:manager.password});
    await page.reload();
    await expectProjectList(page,second,2);

    // Query the current register on reopen. Both entries on the final page have moved.
    const register=await (await context.request.get('/api/projects')).json();
    for(const project of register.files.filter(file=>second.includes(file.title))){
      await post(context,'/api/projects/status',{id:project.id,revision:project.revision,project_status:'Lost'},me.id);
    }
    await page.reload();
    await expectProjectList(page,first,1);
    await drill(page).getByRole('button',{name:'Close',exact:true}).click();
    await page.reload();
    await expect(page.getByRole('button',{name:'Work won',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(periods()).toHaveValue('this_month');
    await page.locator('#home-dashboards-root').getByRole('button',{name:'Overview',exact:true}).click();
    await expect(periods()).toHaveValue('last_month');
    await page.getByRole('button',{name:'Work won',exact:true}).click();
    await page.locator('.app-header [data-view=help]').click();
    await expect(page.locator('#view-help')).toBeVisible();
    await page.reload();
    await expect(page.locator('.app-header [data-view=home]')).toHaveAttribute('aria-current','page');
    await expect(page.locator('[data-home-section]')).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Work won',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    assert.deepEqual(jsErrors,[]);
    console.log('Dashboard refresh, desktop restart on a new port, current matches, deliberate close and account isolation passed.');
  } catch(error) {
    if(jsErrors.length)console.error('Page errors:',jsErrors);
    if(page&&!page.isClosed())console.error('Dashboard:',await page.locator('#home-dashboards-root').allTextContents());
    throw error;
  } finally {
    if(context)await context.close();
    if(server)await server.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
