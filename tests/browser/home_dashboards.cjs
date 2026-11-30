'use strict';
const { expectPdfNotice } = require('./pdf_notice.cjs');

const {chromium, expect} = require('@playwright/test');
const {spawn} = require('node:child_process');
const {randomUUID} = require('node:crypto');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const assert = require('node:assert/strict');
const path = require('node:path');
const {createNewProject, openProjectSection} = require('./project_actions.cjs');

async function checkDashboardActionIcons(page, dash) {
  const action = name => dash.getByRole('button',{name,exact:true});
  async function checkIcon(name, selector) {
    const control = action(name), art = control.locator(selector);
    await expect(control).toHaveAttribute('title',name);
    await expect(control).toHaveText('');
    await expect(art).toBeVisible();
    const [buttonBox,iconBox] = await Promise.all([control.boundingBox(),art.boundingBox()]);
    assert.equal(buttonBox.width,38);
    assert.equal(buttonBox.height,38);
    assert.equal(iconBox.width,20);
    assert.equal(iconBox.height,20);
    for (const [axis,size] of [['x','width'],['y','height']]) {
      assert.ok(Math.abs(buttonBox[axis]+buttonBox[size]/2-iconBox[axis]-iconBox[size]/2)<=1);
    }
  }
  const options = dash.locator('summary').filter({hasText:'Options'});
  await expect(options).toHaveCount(0);
  await expect(action('Edit').locator('+ button')).toHaveAttribute('aria-label','Duplicate dashboard');
  await expect(action('Duplicate dashboard').locator('+ button')).toHaveAttribute('aria-label','Delete dashboard');
  await checkIcon('Duplicate dashboard','svg');
  await checkIcon('Delete dashboard','.trash-artwork');
  await action('Duplicate dashboard').press('Enter');
  await expect(dash.getByRole('heading',{name:'Operations (copy)',exact:true})).toBeVisible();
  await action('Edit').click();
  await action('Edit Total leads').click();
  await checkIcon('Duplicate widget','svg');
  await checkIcon('Remove widget','.trash-artwork');
  await action('Duplicate widget').press('Enter');
  await expect(dash.getByLabel('Widget name',{exact:true})).toHaveValue('Total leads (copy)');
  await action('Remove widget').press('Enter');
  await expect(dash.getByRole('heading',{name:'Total leads (copy)',exact:true})).toHaveCount(0);
  await action('Cancel').click();
  await action('Delete dashboard').press('Enter');
  await page.locator('#discard-dialog').getByRole('button',{name:'Delete',exact:true}).click();
  await expect(action('Operations (copy)')).toHaveCount(0);
  await action('Operations').click();
}

async function checkHomeDirectoryLayout(page) {
  const home = page.locator('#view-home');
  await expect(home.getByRole('heading',{name:'Dashboards',exact:true,level:1})).toBeVisible();
  await expect(home.getByRole('heading',{level:1})).toHaveCount(1);
  await expect(home.getByRole('heading',{name:'Operations',exact:true,level:2})).toBeVisible();
  await expect(home.getByRole('heading',{name:'Total leads',exact:true,level:3})).toBeVisible();
  await expect(home.locator('#home-pages, #home-overview, [data-home-section]')).toHaveCount(0);
  const directory = home.locator('#home-dashboards-root');
  await directory.getByRole('button',{name:'Back to dashboards',exact:true}).click();
  await expect(home.getByRole('heading',{name:'Dashboards',exact:true})).toHaveCount(1);
  const search = directory.getByRole('searchbox',{name:'Search dashboards'});
  const create = directory.getByRole('button',{name:'New dashboard',exact:true});
  const [searchBox,createBox] = await Promise.all([search.boundingBox(),create.boundingBox()]);
  assert.ok(Math.abs(searchBox.y+searchBox.height-createBox.y-createBox.height)<=2,'The search input and create button align');
  const initialSize = page.viewportSize();
  await page.setViewportSize({width:390,height:844});
  const mobileSearch = await search.boundingBox(), mobileCreate = await create.boundingBox();
  for (const box of [mobileSearch,mobileCreate]) assert.ok(box.x>=0 && box.x+box.width<=390);
  assert.ok(mobileSearch.y+mobileSearch.height<=mobileCreate.y+1,'The directory actions wrap below the search on a phone');
  await search.fill('No dashboard with this name');
  await expect(directory.getByText('No matching dashboards.',{exact:true})).toBeVisible();
  await search.fill('');
  await page.setViewportSize(initialSize);
  await directory.getByRole('button',{name:'Operations',exact:true}).click();
}

async function checkClassifireRecordHover(link) {
  const page = link.page(), root = page.locator('html');
  const theme = await root.getAttribute('data-theme');
  await root.evaluate(node => { node.dataset.theme = 'cyberpunk-classifire'; });
  try {
    await page.mouse.move(0,0);
    await expect(link).toHaveCSS('color','rgb(255, 255, 255)');
    const background = await link.evaluate(node => getComputedStyle(node).background);
    await link.hover();
    await expect(link).toHaveCSS('color','rgb(255, 216, 0)');
    await expect(link).toHaveCSS('background',background);
    await page.mouse.move(0,0);
    await expect(link).toHaveCSS('color','rgb(255, 255, 255)');
  } finally {
    await root.evaluate((node,previous) => node.setAttribute('data-theme',previous),theme);
  }
}

async function checkPagedProjects(page, admin, chart) {
  await chart.getByRole('button',{name:'View 13 records',exact:true}).click();
  const allProjects = page.getByRole('dialog');
  await expect(allProjects.locator('tbody tr')).toHaveCount(13);
  await checkClassifireRecordHover(allProjects.locator('tbody .dash-record-link').first());
  await allProjects.getByLabel('Search records',{exact:true}).fill('Dashboard customer');
  await expect(allProjects.locator('tbody tr')).toHaveCount(1);
  await expect(allProjects.getByRole('cell',{name:'Dashboard customer',exact:true})).toBeVisible();
  await allProjects.getByRole('button',{name:'Close',exact:true}).click();

  await chart.locator('svg').getByRole('button',{name:'Won',exact:true}).click();
  const dialog = page.getByRole('dialog',{name:'Projects by status · Won'});
  const rows = dialog.locator('tbody tr'), links = rows.getByRole('button');
  const size = dialog.getByRole('combobox',{name:'Items per page'}), pages = dialog.getByRole('combobox',{name:'Page',exact:true});
  await expect(size).toHaveValue('50');
  await expect(rows).toHaveCount(12);
  await size.selectOption('10');
  await expect(rows).toHaveCount(10);
  const first = await links.allTextContents();
  await pages.selectOption('2');
  await expect(pages).toHaveValue('2');
  await expect(rows).toHaveCount(2);
  const second = await links.allTextContents();
  const register = await (await admin.request.get('/api/projects')).json();
  const won = register.files.filter(file=>file.project_status==='Won');
  assert.deepEqual([...first,...second].sort(),won.map(file=>file.title).sort());
  const selected = won.find(file=>file.title===second[1]);
  await pages.selectOption('1');
  await expect(rows).toHaveCount(10);
  const search = dialog.getByLabel('Search records',{exact:true});
  await search.fill(selected.client);
  await expect(rows).toHaveCount(1);
  await expect(links).toHaveText(selected.title);
  await expect(pages).toHaveValue('1');
  await search.fill('Dashboard customer');
  await expect(dialog.getByText(/No matching records|No records match/i)).toBeVisible();
  await expect(rows).toHaveCount(0);
  // This term spans both pages and remains in place throughout both return journeys.
  await search.fill('Customer');
  await expect(rows).toHaveCount(10);
  await expect(size).toHaveValue('10');
  await pages.selectOption('2');
  await expect(rows).toHaveCount(2);
  await dialog.getByRole('button',{name:'Save list',exact:true}).click();
  await dialog.getByLabel('List name',{exact:true}).fill('Won customer projects');
  await dialog.getByRole('button',{name:'Save',exact:true}).click();
  await expect(dialog.getByText('List saved.',{exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  const dash = page.locator('#home-dashboards-root');
  await dash.getByRole('button',{name:'Pipeline',exact:true}).click();
  await dash.getByText('Saved lists',{exact:true}).click();
  await dash.getByRole('button',{name:'Won customer projects',exact:true}).click();
  await expect(pages).toHaveValue('2');
  await expect(size).toHaveValue('10');
  await expect(search).toHaveValue('Customer');
  await expect(links).toHaveText(second);
  await dialog.getByLabel('Status',{exact:true}).selectOption({label:'Lost'});
  const lost = page.getByRole('dialog',{name:'Projects by status · Lost'});
  await expect(lost.getByText('No matching records.',{exact:true})).toBeVisible();
  await expect(lost.getByLabel('Search records')).toHaveValue('Customer');
  await lost.getByLabel('Status',{exact:true}).selectOption({label:'Won'});
  await expect(pages).toHaveValue('1');
  await expect(search).toHaveValue('Customer');
  await pages.selectOption('2');
  await expect(links).toHaveText(second);
  const open = page.waitForResponse(response=>response.request().method()==='POST' && response.url().endsWith('/api/projects/details'));
  await dialog.getByRole('button',{name:selected.title,exact:true}).click();
  const reply = await open;
  assert.equal(reply.status(),200,await reply.text());
  assert.equal((await reply.json()).file.id,selected.id);
  await expect(page.locator('#project-pane-client')).toHaveValue(selected.client);
  const back = page.getByRole('button',{name:'Back to dashboard',exact:true}).first();
  await expect(back).toBeVisible();
  await page.locator('#project-pane-address').fill('Unsaved draft address');
  await back.click();
  const discard = page.getByRole('dialog').filter({hasText:'Discard unsaved project details?'});
  await discard.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(page.locator('#project-pane-address')).toHaveValue('Unsaved draft address');
  await back.click();
  await discard.getByRole('button',{name:'Yes',exact:true}).click();
  await expect(dialog).toBeVisible();
  await expect(search).toHaveValue('Customer');
  await expect(pages).toHaveValue('2');
  await expect(size).toHaveValue('10');
  await expect(links).toHaveText(second);
  await expect(page.getByRole('button',{name:'Projects and Orders',exact:true,includeHidden:true})).toHaveAttribute('aria-pressed','true');

  // The two records that made up the last page leave Won while the detail is open.
  // Home should query the same list and take us to its new last page.
  await dialog.getByRole('button',{name:selected.title,exact:true}).click();
  await expect(page.locator('#project-pane-client')).toHaveValue(selected.client);
  const member = (await (await admin.request.get('/api/access/session')).json()).user.id;
  for (const moved of won.filter(file=>second.includes(file.title))) {
    const result = await admin.request.post('/api/projects/status',{headers:{'X-CRM-Member':member},
      data:{id:moved.id,revision:moved.revision,project_status:'Lost'}});
    assert.equal(result.status(),200,await result.text());
  }
  await page.locator('[data-view=home]').click();
  await expect(dialog).toBeVisible();
  await expect(search).toHaveValue('Customer');
  await expect(size).toHaveValue('10');
  await expect(pages).toHaveValue('1');
  await expect(rows).toHaveCount(10);
  assert.deepEqual((await links.allTextContents()).sort(),[...first].sort());
  await dialog.getByRole('button',{name:'Close',exact:true}).click();
  await dash.getByText('Saved lists',{exact:true}).click();
  await dash.getByRole('button',{name:'Remove Won customer projects',exact:true}).click();
  await expect(dash.getByText('No saved lists.',{exact:true})).toBeVisible();
  await dash.getByText('Saved lists',{exact:true}).click();
}

async function checkProjectAndOrderSources(page, admin) {
  // Populate the actual registers in a separate window. The dashboard's window
  // has no active project, so links must resolve the owner of the selected row.
  const window = await admin.newPage();
  let project, orders;
  try {
    await window.goto('/');
    await window.waitForFunction(()=>globalThis.CeasefireDesktop?.status().ready);
    await createNewProject(window,{client:'Dashboard customer','site-address':'38 Test Street'});
    for (const [section, kind] of [['quote','Quote'],['work-orders','Work Order'],['purchase-orders','Purchase Order']]) {
      await openProjectSection(window,section);
      const pane = window.locator('#view-'+section);
      await pane.getByRole('button',{name:'New '+kind,exact:true}).click();
      if (kind === 'Work Order') {
        const select = pane.getByLabel('Linked Quote',{exact:true});
        await select.selectOption(await select.locator('option:not([value=""])').first().getAttribute('value'));
      }
      if (kind === 'Purchase Order') await pane.getByLabel('Supplier company',{exact:true}).fill('Dashboard supplier');
      const action = kind === 'Quote' ? 'Download PDF' : 'Save';
      await pane.locator('.commercial-editor-actions').getByRole('button',{name:action,exact:true}).click();
      if (kind === 'Quote') {
        await expectPdfNotice(pane.locator('.commercial-message'));
        // The PDF receipt precedes the background save of its linked project file.
        await window.waitForFunction(()=>!globalThis.CeasefireDownloads.hasPendingOperation()
          && !globalThis.CeasefireProject.hasPendingOperation());
      } else {
        await expect(pane.locator('.commercial-message')).toContainText('Document saved.',{timeout:30000});
      }
      await pane.locator('.commercial-editor-actions').getByRole('button',{name:'Back to '+kind+'s',exact:true}).click();
    }
    await expect.poll(async()=>{
      const register = await (await admin.request.get('/api/projects')).json();
      project = register.files.find(row=>row.client==='Dashboard customer');
      return !register.scan_pending && !!project;
    }).toBe(true);
    await expect.poll(async()=>{
      const register = await (await admin.request.get('/api/commercial/register')).json();
      orders = Object.fromEntries(register.documents.map(doc=>[doc.kind,doc]));
      return !register.scan_pending && !!orders.work_order && !!orders.purchase_order;
    }).toBe(true);
  } finally {await window.close();}

  await page.bringToFront();
  const dash = page.locator('#home-dashboards-root');
  const click = name => dash.getByRole('button',{name,exact:true}).click();
  const tabName = 'Projects and Orders';
  const cases = [
    {source:'projects',title:'Projects by status',status:project.project_status},
    {source:'work_orders',title:'Work Orders by status',status:orders.work_order.status,order:orders.work_order},
    {source:'purchase_orders',title:'Purchase Orders by status',status:orders.purchase_order.status,order:orders.purchase_order}
  ];
  await click(tabName);
  await expect(dash.locator('article')).toHaveCount(cases.length);
  const projectChart = dash.locator('article').filter({has:page.getByRole('heading',{name:cases[0].title,exact:true})});
  await projectChart.locator('svg').getByRole('button',{name:'Lost',exact:true}).press('Enter');
  const emptyGroup = dash.getByRole('dialog',{name:'Projects by status · Lost'});
  await expect(emptyGroup.getByText('No matching records.',{exact:true})).toBeVisible();
  await emptyGroup.getByRole('button',{name:'Close',exact:true}).click();
  await checkPagedProjects(page,admin,projectChart);
  const queryPath = '**/api/dashboards/query';
  const scanning = 'The commercial register is scanning project files.';
  let workOrderReads = 0;
  const simulateFirstScan = route => {
    const widget = route.request().postDataJSON()?.widgets?.[0];
    if (widget?.id==='drill' && widget.config.source==='work_orders') {
      workOrderReads++;
      if (workOrderReads===1) return route.fulfill({json:{results:{drill:{state:'updating',message:scanning}}}});
    }
    return route.continue();
  };
  for (const item of cases) {
    const chart = dash.locator('article').filter({has:page.getByRole('heading',{name:item.title,exact:true})});
    const drillRequest = page.waitForRequest(request=>request.url().endsWith('/api/dashboards/query') &&
      request.postDataJSON()?.widgets?.[0]?.id === 'drill');
    if (item.source === 'projects') {
      await chart.locator('svg').getByRole('button',{name:item.status,exact:true}).click();
    } else if (item.source === 'work_orders') {
      await page.route(queryPath,simulateFirstScan);
      await chart.locator('svg rect.dash-chart-link').filter({hasText:item.status+' · 1'}).click();
    } else {
      await chart.locator('summary').filter({hasText:'Chart data'}).click();
      const group = chart.getByRole('row').filter({has:page.getByRole('button',{name:item.status,exact:true})});
      await expect(group.getByRole('cell').last()).toHaveText('1');
      await group.getByRole('button',{name:item.status,exact:true}).click();
    }
    const query = (await drillRequest).postDataJSON().widgets[0];
    assert.equal(query.config.source,item.source);
    assert.deepEqual(query.drill,[{field:'status',op:'eq',value:item.status}]);
    const drill = dash.getByRole('dialog');
    await expect(drill.getByRole('heading')).toHaveText(item.title+' · '+item.status);
    const rows = drill.locator('tbody tr');
    if (item.source==='work_orders') await expect(drill.getByText(scanning,{exact:true})).toBeVisible();
    await expect(rows).toHaveCount(1,{timeout:15000});
    if (item.source==='work_orders') {
      assert.ok(workOrderReads>=2,'The status dialog retried its register query');
      await page.unroute(queryPath,simulateFirstScan);
    }
    const open = page.waitForResponse(response=>response.request().method()==='POST' &&
      new URL(response.url()).pathname === (item.order?'/api/commercial/saved-open':'/api/projects/details'));
    await rows.getByRole('button').click();
    const reply = await open;
    assert.equal(reply.status(),200,await reply.text());
    const record = await reply.json();
    if (item.order) {
      assert.equal(record.document.id,item.order.id);
      assert.equal(record.document.kind,item.order.kind);
      await expect(page.locator('#commercial-'+item.order.kind.replace('_','-')+'-root .commercial-editor')).toBeVisible();
    } else {
      assert.equal(record.file.id,project.id);
      await expect(page.locator('#project-pane-client')).toHaveValue('Dashboard customer');
    }
    await page.getByRole('button',{name:'Back to dashboard',exact:true}).first().click();
    await expect(drill.getByRole('heading')).toHaveText(item.title+' · '+item.status);
    await expect(rows).toHaveCount(1);
    await drill.getByRole('button',{name:'Close',exact:true}).click();
    await expect(dash.getByRole('button',{name:tabName,exact:true})).toHaveAttribute('aria-pressed','true');
  }

  await require('./dashboard_refresh.cjs').checkDashboardRefresh(page);
  await click('Edit');
  for (const item of cases) {
    await click('Edit '+item.title);
    await expect(dash.getByLabel('Source',{exact:true})).toHaveValue(item.source);
    await expect(dash.getByLabel('X axis',{exact:true})).toHaveValue('status');
    await dash.getByLabel('Widget name',{exact:true}).fill(item.title+' ('+item.status+')');
    await click('Add filter');
    await dash.getByLabel('Field',{exact:true}).selectOption('status');
    await dash.getByLabel('Value',{exact:true}).selectOption(item.status);
  }
  await click('Save');
  await expect(dash.getByRole('button',{name:'Edit',exact:true})).toBeVisible();
  await page.reload();
  await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  await click(tabName);
  const layout = await (await admin.request.get('/api/dashboards/detail?id=operations')).json();
  const widgets = layout.tabs.find(tab=>tab.title===tabName).widgets;
  for (const item of cases) {
    await expect(dash.getByRole('heading',{name:item.title+' ('+item.status+')',exact:true})).toBeVisible();
    assert.deepEqual(widgets.find(widget=>widget.config.source===item.source).config.filters,
      [{field:'status',op:'eq',value:item.status}]);
  }
}

async function checkCustomDashboardReturn(page, saveLayout, member) {
  const widget = {id:'requests',title:'Form assignments',width:2,type:'bar',config:{
    source:'forms',dimension:'status',group:'assignee',measure:'count',filters:[{field:'status',op:'eq',value:'requested'}]
  }};
  const layout = {id:'handover',title:'Site handover',version:0,tabs:[
    {id:'summary',title:'Summary',widgets:[]},{id:'inspections',title:'Inspections',widgets:[widget]}
  ]};
  const saved = await saveLayout(layout);
  await page.reload();
  const dash = page.locator('#home-dashboards-root');
  await dash.getByRole('button',{name:'Back to dashboards',exact:true}).click();
  await dash.getByRole('button',{name:layout.title,exact:true}).click();
  await dash.getByRole('button',{name:'Inspections',exact:true}).click();
  await dash.getByText('Chart data',{exact:true}).click();
  await dash.getByRole('button',{name:'Requested · '+member.name+' · 1',exact:true}).click();
  const dialog = dash.getByRole('dialog',{name:'Form assignments · Requested · '+member.name});
  await dialog.getByLabel('Search records',{exact:true}).fill('Site inspection');
  const row = dialog.getByRole('button',{name:'Site inspection',exact:true});
  await row.click();
  const restoredQuery = page.waitForRequest(request=>request.url().endsWith('/api/dashboards/query') &&
    request.postDataJSON()?.widgets?.[0]?.id==='drill');
  await page.getByRole('button',{name:'Back to dashboard',exact:true}).click();
  const query = (await restoredQuery).postDataJSON().widgets[0];
  assert.deepEqual(query.config.filters,widget.config.filters);
  assert.deepEqual(query.drill,[{field:'status',op:'eq',value:'requested'},{field:'assignee',op:'eq',value:member.id}]);
  await expect(dialog.getByLabel('Search records',{exact:true})).toHaveValue('Site inspection');
  await expect(dialog.locator('tbody tr')).toHaveCount(1);
  await expect(dash.getByRole('heading',{name:layout.title,exact:true,includeHidden:true})).toBeAttached();
  await expect(dash.getByRole('button',{name:'Inspections',exact:true,includeHidden:true})).toHaveAttribute('aria-pressed','true');
  await row.click();
  await expect(page.locator('#view-forms')).toBeVisible();
  // The team changes this widget while the detail is open. Its previous filters
  // no longer describe the new chart, so returning must not resurrect its list.
  widget.config.filters[0].value='draft';
  await saveLayout({...layout,version:saved.version});
  await page.locator('[data-view=home]').click();
  await expect(dash.getByRole('button',{name:'Inspections',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(dash.getByRole('button',{name:'View 0 records',exact:true})).toBeVisible();
  await expect(dash.getByRole('dialog')).toHaveCount(0);
}

async function checkInvoiceAndTimeSources(admin,tech,me,worker,post,directory) {
  await require('node:fs/promises').writeFile(path.join(directory,'save-dialog-target.json'),
    JSON.stringify({file:'dashboard-invoice.cf.json'}));
  const seed=await admin.newPage();
  await seed.goto('/');
  await seed.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  await createNewProject(seed,{client:'Dashboard accounts','site-address':'12 Sample Road'});
  await seed.locator('#project-pages [data-project-section=invoices]').click();
  const invoices=seed.locator('#commercial-invoice-root');
  await invoices.getByRole('button',{name:'New Invoice',exact:true}).click();
  await invoices.getByRole('button',{name:'Add line item',exact:true}).click();
  const item=invoices.locator('.commercial-invoice-lines tbody tr');
  await item.getByLabel('Product / Service 1').fill('Sample service');
  await item.getByLabel('Quantity 1',{exact:true}).fill('2');
  await item.getByLabel('Unit price 1',{exact:true}).fill('100');
  await invoices.locator('.commercial-editor-actions').first().getByRole('button',{name:'Save',exact:true}).click();
  await expect(invoices.locator('.commercial-message')).toContainText('Document saved.');
  await seed.close();
  const recorded=await post(admin,'/api/scheduler/entries/save',{member_id:worker.id,
    start:'2020-01-06T08:00',end:'2020-01-06T09:30'},me.id);
  await post(admin,'/api/dashboards/save',{id:'paid-hours',title:'Recorded hours',version:0,
    tabs:[{id:'entries',title:'Time records',widgets:[
      {id:'staff-hours',title:'Staff hours',type:'table',width:3,config:{source:'time_entries',columns:['member','start','amount']}},
      {id:'billing',title:'Billing',type:'table',width:3,config:{source:'invoices',columns:['reference','client','amount']}}]}]},me.id);
  for(const [context,nav] of [[admin,'[data-view=home]'],[tech,'[data-technician-view=dashboards]']]){
    const current=await context.newPage();
    await current.goto('/');
    await current.locator(nav).click();
    const dashboard=current.locator('#home-dashboards-root');
    await dashboard.getByRole('button',{name:'Back to dashboards',exact:true}).click();
    await dashboard.getByRole('button',{name:'Recorded hours',exact:true}).click();
    const row=dashboard.locator('tbody tr').filter({hasText:'QA inspector'});
    await expect(row).toContainText('1.5');
    await row.getByRole('button',{name:'QA inspector'}).click();
    await expect(current.locator(`#scheduler-root tr[data-entry-id="${recorded.id}"]`).first()).toBeFocused();
    await current.locator(nav).click();
    await expect(dashboard.getByRole('heading',{name:'Staff hours'})).toBeVisible();
    const billing=dashboard.locator('[data-widget-id=billing]');
    if(context===admin){
      const invoice=billing.locator('tbody tr').filter({hasText:'Dashboard accounts'});
      await expect(invoice).toContainText('$220.00');
      await invoice.getByRole('button').click();
      await expect(current.locator('#commercial-invoice-root .commercial-invoice-lines tbody tr')).toHaveCount(1);
      await expect(current.getByLabel('Product / Service 1')).toHaveValue('Sample service');
    } else {
      await expect(billing).toHaveCount(0);
    }
    await current.close();
  }
}

async function main() {
  const root = path.resolve(__dirname, '../..');
  const server = spawn(process.env.CEASEFIRE_PYTHON || 'python',
    [path.join(__dirname,'fixtures.py'), '--real-auth', '--dashboard-projects'], {cwd:root, windowsHide:true});
  let browser, logs = '';
  server.stderr.on('data', chunk => {logs = (logs + chunk).slice(-5000);});
  try {
    const lines = createInterface({input:server.stdout});
    const [line] = await Promise.race([
      once(lines,'line'),
      once(server,'exit').then(() => {throw Error('Fixture stopped. ' + logs);})
    ]);
    const {port,directory} = JSON.parse(line);
    assert.notEqual(port,8765);
    const base = 'http://127.0.0.1:' + port;
    browser = await chromium.launch();
    const admin = await browser.newContext({baseURL:base,viewport:{width:1440,height:900}});
    const tech = await browser.newContext({baseURL:base,viewport:{width:390,height:844}});
    async function post(ctx, route, data, member) {
      const reply = await ctx.request.post(route,{data,headers:member?{'X-CRM-Member':member}:{}});
      assert.equal(reply.status(),200,route+' '+await reply.text());
      return reply.json();
    }
    const access = '/api/access/';
    assert.equal((await admin.request.get('/api/dashboards')).status(),401);
    await post(admin,access+'setup',{name:'QA supervisor',email:'supervisor@example.test',password:'Supervisor-fixture-password'});
    const me = (await (await admin.request.get(access+'session')).json()).user;
    const login = {email:'inspector@example.test',password:'Inspector-fixture-password'};
    const worker = await post(admin,'/api/scheduler/members/save',
      {name:'QA inspector',...login,role:'worker',active:true,base_rate:'0'},me.id);
    await post(admin,access+'account-types',{changes:[{member_id:worker.id,version:worker.version,account_type:'technician'}]},me.id);
    await post(tech,access+'login',login);
    if (process.argv.includes('--sources-only')) {
      await checkInvoiceAndTimeSources(admin,tech,me,worker,post,directory);
      console.log('Invoice and Scheduler Dashboard metrics, record links and technician scope passed.');
      return;
    }
    const template = await post(admin,'/api/forms/template/save',{id:randomUUID(),version:0,name:'Site inspection',
      status:'published',roles:['admin','editor'],mode:'timeline',settings:{},fields:[{id:'site',type:'text',label:'Site'}]},me.id);
    async function assign(member) {
      return post(admin,'/api/forms/entry/assign',{id:randomUUID(),template_id:template.id,
        template_version:template.version,member_id:member},me.id);
    }
    const mine = await assign(me.id), theirs = await assign(worker.id);
    async function lead(name) {
      const {version} = await (await admin.request.get('/api/contacts/directory')).json();
      await post(admin,'/api/contacts/leads',{version,fields:{name,company:name+' Pty Ltd'}},me.id);
    }
    await lead('North');
    const page = await admin.newPage(), errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    const dash = page.locator('#home-dashboards-root');
    const click = name => dash.getByRole('button',{name,exact:true}).click();
    async function openHome() {
      await page.goto('/');
      await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
      await expect(dash.getByRole('heading',{name:'Operations'})).toBeVisible();
    }
    await openHome();
    await checkHomeDirectoryLayout(page);
    await checkDashboardActionIcons(page,dash);
    const value = dash.locator('[data-widget-id=lead-count] .dash-kpi');
    await expect(value).toHaveText('1');
    const totalLeads = dash.locator('[data-widget-id=lead-count]');
    await expect(totalLeads.locator('.dash-widget-footer')).toContainText('Leads');
    await totalLeads.getByRole('button',{name:'View 1 record',exact:true}).click();
    const leadDialog = dash.getByRole('dialog');
    await leadDialog.getByLabel('Search records',{exact:true}).fill('North');
    const leadLink = leadDialog.getByRole('button',{name:'North',exact:true});
    await checkClassifireRecordHover(leadLink);
    await leadLink.click();
    await expect(page.getByRole('button',{name:'Back to dashboard',exact:true}).first()).toBeVisible();
    await page.goBack();
    await expect(leadDialog.getByRole('heading')).toHaveText('Total leads · Matching records');
    await expect(leadDialog.getByLabel('Search records',{exact:true})).toHaveValue('North');
    await expect(leadDialog.getByRole('button',{name:'North',exact:true})).toBeVisible();
    await leadDialog.getByRole('button',{name:'Close',exact:true}).click();
    await lead('South');
    await click('Refresh');
    await expect(value).toHaveText('2');
    await expect(totalLeads.getByRole('button',{name:'View 2 records',exact:true})).toBeVisible();
    await click('Edit');
    await click('Edit Total leads');
    await dash.getByLabel('Widget name',{exact:true}).fill('All enquiries');
    await click('Save');
    await expect(dash.getByRole('heading',{name:'All enquiries'})).toBeVisible();
    await openHome();
    await expect(dash.getByRole('heading',{name:'All enquiries'})).toBeVisible();
    await expect(value).toHaveText('2');
    await click('Edit');
    await click('Add widget');
    await click('Table');
    await dash.getByLabel('Widget name',{exact:true}).fill('Leads register');
    await click('Save');
    await expect(dash.getByRole('heading',{name:'Leads register'})).toBeVisible();
    await expect(dash.getByRole('cell',{name:'South',exact:true})).toBeVisible();
    await click('My work');
    await expect(dash.getByRole('row')).toHaveCount(2);
    await expect(dash.locator('.dash-widget-footer')).toContainText('Filters (2)');
    await click('View 1 record');
    const myForms = dash.getByRole('dialog');
    const formSearch = myForms.getByLabel('Search records',{exact:true});
    await formSearch.fill('No such form');
    await expect(myForms.getByText(/No matching records|No records match/i)).toBeVisible();
    await formSearch.fill('Site inspection');
    await expect(myForms.locator('tbody tr')).toHaveCount(1);
    const formOpen = page.waitForResponse(response=>new URL(response.url()).pathname==='/api/forms/entry');
    const inspectionLink = myForms.getByRole('button',{name:'Site inspection',exact:true});
    await checkClassifireRecordHover(inspectionLink);
    await inspectionLink.click();
    assert.equal(new URL((await formOpen).url()).searchParams.get('id'),mine.id);
    await expect(page.locator('#view-forms')).toBeVisible();
    await page.locator('[data-view=home]').click();
    await expect(myForms.getByRole('heading')).toHaveText('My requested forms · Matching records');
    await expect(formSearch).toHaveValue('Site inspection');
    await expect(myForms.locator('tbody tr')).toHaveCount(1);
    await expect(myForms.locator('.dash-filter-chips')).toContainText('Current member');
    await expect(myForms.locator('.dash-filter-chips')).toContainText('Requested');
    await myForms.getByRole('button',{name:'Close',exact:true}).click();
    await expect(dash.getByRole('button',{name:'My work'})).toHaveAttribute('aria-pressed','true');
    // Opening the same form from its register is an ordinary visit after the list is closed.
    await openProjectSection(page,'forms');
    const nativeForms = page.locator('#forms-root');
    await nativeForms.getByRole('button',{name:'Records',exact:true}).click();
    await nativeForms.locator('details.forms-requested').getByRole('button',{name:'Site inspection',exact:true}).click();
    await expect(nativeForms.getByRole('button',{name:'Back to forms',exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Back to dashboard',exact:true})).toHaveCount(0);
    await nativeForms.getByRole('button',{name:'Back to forms',exact:true}).click();
    await expect(nativeForms.getByRole('heading',{name:'Form records',exact:true})).toBeVisible();
    await page.locator('[data-view=home]').click();
    await expect(dash.getByRole('button',{name:'My work'})).toHaveAttribute('aria-pressed','true');
    await expect(dash.getByRole('dialog')).toHaveCount(0);
    const personal = await post(admin,'/api/dashboards/favourite',{id:'operations',favourite:true},me.id);
    assert.equal(personal.favourite,true);
    const workerList = await (await tech.request.get('/api/dashboards')).json();
    assert.equal(workerList.can_manage,false);assert.equal(workerList.dashboards[0].favourite,false);
    assert.equal((await tech.request.post('/api/dashboards/save',{data:{},headers:{'X-CRM-Member':worker.id}})).status(),403);
    assert.equal((await tech.request.post('/api/dashboards/query',{data:{widgets:[]},headers:{'X-CRM-Member':me.id}})).status(),409);
    const scoped = await (await tech.request.get('/api/dashboards/detail?id=operations')).json();
    assert.deepEqual(scoped.tabs.map(tab=>tab.id),['my-work']);
    const widget = scoped.tabs[0].widgets[0];
    const result = await post(tech,'/api/dashboards/query',{widgets:[{id:widget.id,type:widget.type,config:widget.config}]},worker.id);
    assert.deepEqual(result.results[widget.id].rows.map(row=>row.id),[theirs.id]);
    assert.notEqual(theirs.id,mine.id);
    await checkProjectAndOrderSources(page, admin);
    await require('./dashboard_periods.cjs').checkDashboardPeriods(page,admin,(route,body)=>post(admin,route,body,me.id));
    await checkCustomDashboardReturn(page, body=>post(admin,'/api/dashboards/save',body,me.id),me);
    const techSources = (await (await tech.request.get('/api/dashboards/sources')).json()).sources;
    assert.deepEqual(techSources.map(source=>source.id),['forms','time_entries']);
    const restricted = await post(tech,'/api/dashboards/query',{widgets:['projects','work_orders','purchase_orders','invoices'].map(source=>({
      id:source,type:'bar',config:{source,dimension:'status'}
    }))},worker.id);
    for (const value of Object.values(restricted.results)) {
      assert.equal(value.state,'restricted');
      assert.deepEqual(Object.keys(value).sort(),['message','state']);
    }
    const portal = await tech.newPage();
    portal.on('pageerror',e=>errors.push(e.message));
    await portal.goto('/');
    await portal.locator('[data-technician-view=dashboards]').click();
    const myWork = portal.locator('#home-dashboards-root');
    await expect(myWork.getByRole('heading',{name:'Operations',exact:true,level:1})).toBeVisible();
    await expect(myWork.getByRole('heading',{name:'My requested forms',exact:true,level:2})).toBeVisible();
    await expect(myWork.getByRole('button',{name:'Projects and Orders',exact:true})).toHaveCount(0);
    await expect(myWork.getByRole('button',{name:'Edit',exact:true})).toHaveCount(0);
    await myWork.getByRole('button',{name:'Site inspection',exact:true}).click();
    await expect(portal.locator('#view-forms')).toBeVisible();
    await expect(portal.locator('#forms-root').getByLabel('Site',{exact:true})).toBeVisible();
    await portal.getByRole('button',{name:'Back to dashboard',exact:true}).click();
    await expect(myWork.getByRole('button',{name:'My work',exact:true})).toHaveAttribute('aria-pressed','true');
    await expect(myWork.getByRole('button',{name:'Site inspection',exact:true})).toBeVisible();
    await expect(myWork.getByRole('dialog')).toHaveCount(0);
    await checkInvoiceAndTimeSources(admin,tech,me,worker,post,directory);
    assert.deepEqual(errors,[]);
    console.log('Live dashboard data, shared widgets, personal tab periods, record navigation, restored lists and member access passed.');
  } finally {
    await browser?.close();
    server.kill();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
