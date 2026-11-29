'use strict';

const {expect} = require('@playwright/test');
const assert = require('node:assert/strict');

async function checkTabPeriod(page, admin, dashboardId, dates, names) {
  const dash = page.locator('#home-dashboards-root');
  const toolbar = dash.locator('.dash-tab-period');
  const selector = toolbar.getByLabel('Tab reporting period',{exact:true});
  const followups = dash.locator('[data-widget-id=follow-ups]');
  const leadCount = followups.locator('.dash-kpi'), orderCount = dash.locator('[data-widget-id=orders] .dash-kpi');
  const list = dash.getByRole('dialog');
  const rows = list.locator('tbody button');
  const detail = async () => (await admin.request.get('/api/dashboards/detail?id='+dashboardId)).json();
  await expect(dash.getByRole('button',{name:'Edit',exact:true})).toBeVisible();
  const original = await detail();
  await expect(selector).toHaveValue('widget');
  await expect(leadCount).toHaveText('1');
  await expect(orderCount).toHaveText('1');
  // One personal selection replaces the range on a Follow-up date widget and
  // adds a Created range to an otherwise unfiltered Work Orders widget.
  const saved = page.waitForResponse(response=>response.url().endsWith('/api/dashboards/tab-period') &&
    response.request().postDataJSON().period?.preset==='last_month');
  await selector.selectOption({label:'Last month'});
  const response = await saved;
  assert.equal(response.status(),200,await response.text());
  await expect(leadCount).toHaveText('2');
  await expect(orderCount).toHaveText('0');
  await expect(followups.locator('.dash-widget-footer')).toContainText(/Last month.*Follow-up date/);
  await expect(dash.locator('[data-widget-id=orders] .dash-widget-footer')).toContainText(/Last month.*Created/);
  await dash.getByRole('button',{name:'Edit',exact:true}).click();
  await dash.getByRole('button',{name:'Edit Monthly follow-ups',exact:true}).click();
  await expect(dash.getByLabel('Reporting period',{exact:true})).toHaveValue('custom');
  await dash.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(selector).toHaveValue('last_month');
  await followups.getByRole('button',{name:'View 2 records',exact:true}).click();
  await expect(rows).toHaveCount(2);
  assert.deepEqual((await rows.allTextContents()).sort(),[names.first,names.last]);
  await list.getByRole('button',{name:'Save list',exact:true}).click();
  await list.getByLabel('List name').fill('Follow-up checks');
  await list.getByRole('button',{name:'Save',exact:true}).click();
  await expect(list.getByText('List saved.',{exact:true})).toBeVisible();
  await list.getByRole('button',{name:'Close',exact:true}).click();

  await selector.selectOption({label:'Custom range'});
  await toolbar.getByLabel('Start date',{exact:true}).fill(dates.last);
  await toolbar.getByLabel('End date',{exact:true}).fill(dates.last);
  await toolbar.getByRole('button',{name:'Apply',exact:true}).click();
  await expect(leadCount).toHaveText('1');
  await page.reload();
  await expect(selector).toHaveValue('custom');
  await expect(orderCount).toHaveText('0');
  await dash.getByText('Saved lists',{exact:true}).click();
  await dash.getByRole('button',{name:'Follow-up checks',exact:true}).click();
  await expect(rows).toHaveText(names.last);
  await list.getByRole('button',{name:'Close',exact:true}).click();

  await selector.selectOption({label:'All time'});
  await expect(leadCount).toHaveText('4');
  await expect(orderCount).toHaveText('1');
  await selector.selectOption({label:'Widget settings'});
  await expect(leadCount).toHaveText('1');
  await followups.getByRole('button',{name:'View 1 record',exact:true}).click();
  await expect(rows).toHaveText(names.first);
  await list.getByRole('button',{name:'Close',exact:true}).click();
  const current = await detail();
  assert.equal(current.version,original.version);
  assert.deepEqual(current.tabs,original.tabs);
}

async function checkDashboardPeriods(page, admin, post) {
  const dates = await page.evaluate(() => {
    // Match the viewer's calendar, including January's rollover to the prior year.
    const now = new Date(), year = now.getFullYear(), month = now.getMonth();
    const date = (offset,day) => new Date(Date.UTC(year,month+offset,day)).toISOString().slice(0,10);
    return {before:date(-1,0),first:date(-1,1),last:date(0,0),after:date(0,1)};
  });
  const names = {before:'Period QA before',first:'Period QA first',last:'Period QA last',after:'Period QA after'};
  for (const [key,date] of Object.entries(dates)) {
    const {version} = await (await admin.request.get('/api/contacts/directory')).json();
    await post('/api/contacts/leads',{version,fields:{name:names[key],company:names[key]+' Ltd',
      next_action:'Confirm site access',follow_up_date:date}});
  }
  const dashboardId = 'reporting-periods';
  const layout = {id:dashboardId,title:'Reporting periods QA',version:0,tabs:[
    {id:'reports',title:'Reports',widgets:[
      {id:'follow-ups',title:'Monthly follow-ups',type:'aggregate',width:1,config:{source:'leads',measure:'count',
        filters:[{field:'name',op:'contains',value:'Period QA'}]}},
      {id:'orders',title:'Period work orders',type:'aggregate',width:1,config:{source:'work_orders',measure:'count'}}
    ]}
  ]};
  await post('/api/dashboards/save',layout);
  await page.reload();
  const dash = page.locator('#home-dashboards-root');
  const click = name => dash.getByRole('button',{name,exact:true}).click();
  await click('Back to dashboards');
  await click(layout.title);
  const value = dash.locator('[data-widget-id=follow-ups] .dash-kpi');
  const orderCount = dash.locator('[data-widget-id=orders] .dash-kpi');
  const period = dash.getByLabel('Reporting period',{exact:true}), field = dash.getByLabel('Date field',{exact:true});
  await expect(value).toHaveText('4');
  await expect(orderCount).toHaveText('1');
  await click('Edit');
  await click('Edit Period work orders');
  await period.selectOption({label:'Last month'});
  await field.selectOption('created_at');
  await expect(field.locator('option')).toHaveText(['Created','Updated']);
  await expect(orderCount).toHaveText('0');
  await click('Edit Monthly follow-ups');
  await expect(period.locator('option:checked')).toHaveText('All time');
  await period.selectOption({label:'Last month'});
  await field.selectOption('follow_up_date');
  await expect(value).toHaveText('2');
  const displayed = iso => iso.split('-').reverse().join('/');
  const boundaries = displayed(dates.first)+' – '+displayed(dates.last);
  await expect(dash.locator('.dash-period-preview')).toHaveText(boundaries);
  await click('Save');
  const widgetConfig = async () => {
    const detail = await (await admin.request.get('/api/dashboards/detail?id='+dashboardId)).json();
    return detail.tabs[0].widgets.find(w=>w.id==='follow-ups').config;
  };
  const previousMonth = {field:'follow_up_date',preset:'last_month'};
  await expect.poll(async()=>(await widgetConfig()).date_period).toEqual(previousMonth);
  await page.reload();
  await expect(value).toHaveText('2');
  await expect(orderCount).toHaveText('0');
  await expect(dash.locator('[data-widget-id=follow-ups] .dash-widget-footer')).toContainText(boundaries);
  const drillRequest = page.waitForRequest(request=>request.url().endsWith('/api/dashboards/query') &&
    request.postDataJSON().widgets.some(w=>w.id==='drill'));
  await dash.locator('[data-widget-id=follow-ups]').getByRole('button',{name:'View 2 records'}).click();
  assert.deepEqual((await drillRequest).postDataJSON().widgets[0].config.date_period,previousMonth);
  const list = dash.getByRole('dialog'), rows = list.locator('tbody button');
  await expect(rows).toHaveCount(2);
  assert.deepEqual((await rows.allTextContents()).sort(),[names.first,names.last]);
  await expect(list.getByText(/Last month.*Follow-up date/)).toContainText(boundaries);
  await list.getByRole('button',{name:'Close',exact:true}).click();

  await click('Edit');
  await click('Edit Monthly follow-ups');
  await expect(period).toHaveValue('last_month');
  await expect(field).toHaveValue('follow_up_date');
  await period.selectOption({label:'Custom range'});
  await dash.getByLabel('Start date',{exact:true}).fill(dates.after);
  await click('Save');
  await expect(dash.getByRole('alert')).toContainText('The end date must be on or after the start date.');
  assert.deepEqual((await widgetConfig()).date_period,previousMonth);
  await dash.getByLabel('Start date',{exact:true}).fill(dates.first);
  await dash.getByLabel('End date',{exact:true}).fill(dates.first);
  await dash.getByLabel('End date',{exact:true}).press('Tab');
  await expect(value).toHaveText('1');
  await click('Save');
  await expect.poll(async()=>(await widgetConfig()).date_period).toEqual({
    field:'follow_up_date',preset:'custom',start:dates.first,end:dates.first
  });
  await dash.locator('[data-widget-id=follow-ups]').getByRole('button',{name:'View 1 record'}).click();
  await expect(rows).toHaveText(names.first);
  await list.getByRole('button',{name:'Close',exact:true}).click();
  await click('Edit');
  await click('Edit Period work orders');
  await period.selectOption({label:'All time'});
  await click('Save');
  await checkTabPeriod(page,admin,dashboardId,dates,names);
  await click('Edit');
  await click('Edit Monthly follow-ups');
  await period.selectOption({label:'All time'});
  await expect(value).toHaveText('4');
  await click('Save');
  await expect.poll(async()=>Object.hasOwn(await widgetConfig(),'date_period')).toBe(false);
  // The tab has no persisted ID on the server until its parent layout is saved.
  await click('Edit');
  await click('Add tab');
  await dash.getByLabel('Tab name',{exact:true}).fill('New period tab');
  const tabPeriod = dash.getByRole('combobox',{name:'Tab reporting period',exact:true});
  await tabPeriod.selectOption({label:'Last month'});
  await click('Save');
  await expect(dash.getByRole('button',{name:'Edit',exact:true})).toBeVisible();
  await page.reload();
  await expect(dash.getByRole('button',{name:'New period tab',exact:true})).toHaveAttribute('aria-pressed','true');
  await expect(tabPeriod).toHaveValue('last_month');
}

module.exports = {checkDashboardPeriods};
