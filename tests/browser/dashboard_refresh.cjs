'use strict';

const {expect} = require('@playwright/test');

// Exercise retry and permission transitions that a healthy local register
// cannot reliably reproduce on demand. All drill requests use the real API.
async function checkDashboardRefresh(page) {
  const dash = page.locator('#home-dashboards-root');
  const chart = dash.locator('[data-widget-id="work-orders-by-status"]');
  const disclosure = chart.locator('details.dash-values');
  const statusLink = disclosure.getByRole('button',{name:'Draft',exact:true});
  const draftCount = disclosure.getByRole('row').filter({has:page.getByRole('button',{name:'Draft',exact:true})}).getByRole('cell').last();
  const queryPath = '**/api/dashboards/query';
  const refreshButton = dash.getByRole('button',{name:'Refresh',exact:true});
  const backButton = dash.getByRole('button',{name:'Back to dashboards',exact:true});
  await expect(refreshButton).toHaveText('↻');
  await expect(refreshButton).toHaveCSS('width','44px');
  await expect(refreshButton).toHaveCSS('height','42px');
  await expect(backButton).toHaveText('←');
  await expect(backButton).toHaveCSS('width','42px');
  await expect(backButton).toHaveCSS('height','42px');
  const refresh = () => refreshButton.dispatchEvent('click');
  // Keep the other cards' real data. A superseded refresh can cancel its route
  // while an extra round trip via route.fetch() is still in progress.
  const baseline = page.waitForResponse(reply=>reply.url().endsWith('/api/dashboards/query') &&
    reply.request().postDataJSON()?.widgets?.some(widget=>widget.id==='work-orders-by-status') && reply.ok());
  await refresh();
  const original = await (await baseline).json();
  let mode = 'ready', count = 3;
  const intercept = async route => {
    const widgets = route.request().postDataJSON().widgets;
    if (!widgets.some(widget=>widget.id==='work-orders-by-status')) return route.fallback();
    if (mode==='offline') return route.fulfill({status:503,json:{error:'Temporary interruption'}});
    const result = mode==='ready'
      ? {state:'ready',source_revision:'fixture-'+count,count,value:count,unit:'count',groups:[{key:'Draft',label:'Draft',value:count}]}
      : {state:mode};
    return route.fulfill({json:{...original,results:{...original.results,'work-orders-by-status':result}}});
  };
  // A periodic refresh leaves focus on the currently selected chart control.
  // Dispatching the same refresh action avoids a minute-long timer in this test.
  await page.route(queryPath,intercept);
  try {
    await refresh();
    if (!await disclosure.evaluate(details=>details.open)) await disclosure.locator('summary').click();
    await expect(draftCount).toHaveText('3');
    await statusLink.focus();
    mode='updating';
    await refresh();
    await expect(chart.locator('.dash-refresh-note')).toContainText('Updating');
    await expect(statusLink).toBeFocused();
    await expect(draftCount).toHaveText('3');
    mode='offline';
    await refresh();
    await expect(chart.locator('.dash-refresh-note')).toContainText('Refresh failed');
    await expect(statusLink).toBeFocused();
    mode='ready';count=4;
    await refresh();
    await expect(draftCount).toHaveText('4');
    await expect(statusLink).toBeFocused();
    await expect(chart.locator('.dash-refresh-note')).toHaveCount(0);
    for (const state of ['unavailable','restricted']) {
      if (state==='restricted') {
        await chart.getByRole('button',{name:'View 4 records',exact:true}).click();
        await expect(dash.getByRole('dialog').locator('tbody tr').first()).toBeVisible();
      }
      mode=state;await refresh();
      await expect(chart.locator('.dash-chart')).toHaveCount(0);
      await expect(chart.locator('.dash-refresh-note')).toHaveCount(0);
      await expect(dash.getByRole('dialog')).toHaveCount(0);
      mode='updating';await refresh();
      await expect(chart.getByText('Updating source…',{exact:true})).toBeVisible();
      await expect(chart.locator('.dash-chart')).toHaveCount(0);
      mode='ready';await refresh();
      await expect(chart.locator('.dash-chart')).toBeVisible();
    }
    await dash.getByRole('button',{name:'Edit',exact:true}).click();
    await dash.getByRole('button',{name:'Edit Work Orders by status',exact:true}).click();
    mode='updating';
    await dash.getByRole('button',{name:'Add filter',exact:true}).click();
    await expect(chart.getByText('Updating source…',{exact:true})).toBeVisible();
    await expect(chart.locator('.dash-chart')).toHaveCount(0);
    await expect(chart.locator('.dash-refresh-note')).toHaveCount(0);
    mode='ready';await dash.getByRole('button',{name:'Cancel',exact:true}).click();
  } finally {
    await page.unroute(queryPath,intercept);
    await refresh();
  }
}

module.exports = {checkDashboardRefresh};
