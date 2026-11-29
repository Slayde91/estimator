'use strict';
const {chromium, expect} = require('@playwright/test');
const path = require('node:path');

// Exercise actual browser traversal separately from the native editors' leave
// prompts. Only the two return adapters are substituted.
async function main() {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const base = 'http://127.0.0.1:38917';
    await page.route(base+'/**', route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/history.js') return route.fulfill({
        contentType:'application/javascript', path:path.resolve(__dirname,'../../static/dashboard-record-history.js')
      });
      return route.fulfill({contentType:'text/html', body:pathname === '/app'
        ? '<button>Open record</button><script src="/history.js"></script>'
        : '<p>Earlier page</p>'});
    });
    await page.goto(base+'/earlier');
    await page.goto(base+'/app');
    await page.evaluate(() => {
      history.replaceState({unrelated:'original entry'},'');
      window.inRecord = false;
      window.guards = 0;
      window.ClassifireHomeDashboards = {hasReturn:()=>window.inRecord};
      window.ClassifireDashboardNavigation = {returnToDashboard:async () => {
        window.guards++;
        const allowed = await new Promise(resolve=>{window.finishGuard=resolve;});
        if (allowed) {
          window.inRecord = false;
          window.ClassifireDashboardHistory.clear();
        }
        return allowed;
      }};
      document.querySelector('button').onclick = () => {
        window.inRecord = true;
        window.ClassifireDashboardHistory.recordOpened();
        window.ClassifireDashboardHistory.recordOpened();
      };
    });
    const guards = () => page.evaluate(()=>window.guards);
    const state = () => page.evaluate(()=>history.state);
    await page.getByRole('button',{name:'Open record'}).click();
    await page.goBack();
    await expect.poll(guards).toBe(1);
    await page.goBack(); // Another Back while the first leave prompt is still open.
    expect(await guards()).toBe(1);
    expect(page.url()).toBe(base+'/app');
    await page.evaluate(()=>window.finishGuard(false));
    await page.goBack();
    await expect.poll(guards).toBe(2);
    await page.evaluate(()=>window.finishGuard(true));
    await expect.poll(state).toEqual({unrelated:'original entry'});

    // Leaving by a native Back button also consumes the matching history step.
    await page.getByRole('button',{name:'Open record'}).click();
    await page.evaluate(()=>{
      window.inRecord=false;
      window.ClassifireDashboardHistory.clear();
    });
    await expect.poll(state).toEqual({unrelated:'original entry'});
    await page.goBack();
    await expect(page).toHaveURL(base+'/earlier');
    console.log('Dashboard browser Back preserves guarded visits and earlier history.');
  } finally { await browser.close(); }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
