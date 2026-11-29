'use strict';
const path = require('node:path');
const assert = require('node:assert/strict');
const {chromium, expect} = require('@playwright/test');

// Use the public register entry point and actual table/board renderers with a
// deterministic multi-project register, without altering any saved projects.
(async () => {
  const browser = await chromium.launch({headless:true});
  try {
    const page = await browser.newPage();
    const kinds = ['quote', 'work_order', 'purchase_order'];
    const statuses = Object.fromEntries(kinds.map(kind => [kind, ['Draft', 'Review']]));
    let records = kinds.flatMap(kind => Array.from({length:56}, (_, i) => ({
      id: kind + '-' + i, kind, reference: 'Ref ' + (i + 1), status:i < 42 ? 'Draft' : 'Review',
      updated_at:new Date(Date.UTC(2026, 9, i + 1)).toISOString(),
      source_path:'fixture.cf.json', fields:{title:'Fixture ' + i, details:{client:'Client'},
        order:{supplier:'Supplier'}}, grand_total:'100'
    })));
    const origin = 'http://127.0.0.1:19876';
    let registerGate, registerError = false, supplierRequests = 0;
    await page.route(origin + '/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/') return route.fulfill({contentType:'text/html', body:
        kinds.map(kind => '<div id="commercial-' + kind.replace('_','-') + '-root"></div>').join('')});
      if (pathname === '/api/commercial/register' && registerGate) await registerGate;
      if (pathname === '/api/commercial/register' && registerError) return route.fulfill({status:503,json:{error:'Register offline'}});
      if (pathname === '/api/commercial/supplier-products') supplierRequests++;
      const data = {
        '/api/commercial/state':{workspace_id:'workspace', snapshot:{}, documents:[], statuses},
        '/api/commercial/register':{documents:records, statuses},
        '/api/commercial/supplier-products':{products:[]}
      };
      assert.ok(data[pathname], 'Unexpected request ' + pathname);
      return route.fulfill({json:data[pathname]});
    });
    await page.goto(origin);
    await page.evaluate(() => { window.CeasefireCertification = {sessionId: () => 'workspace'}; });
    for (const file of ['dates.js', 'currency.js', 'list-pagination.js', 'document-workflow-board.js', 'commercial-documents.js']) {
      await page.addScriptTag({path:path.resolve(__dirname, '../../static', file)});
    }
    async function activate(kind) {
      const host = page.locator('#commercial-' + kind.replace('_','-') + '-root');
      assert.ok(await page.evaluate(kind => window.CeasefireCommercial.activate(kind), kind), await host.innerText());
      return host;
    }
    for (const kind of kinds) {
      const host = await activate(kind);
      const current = host.getByRole('combobox', {name:'Page', exact:true});
      const size = host.getByRole('combobox', {name:'Items per page', exact:true});
      await expect(size).toHaveValue('50');
      await expect(host.locator('.commercial-card')).toHaveCount(50);
      await current.selectOption('2');
      await expect(host.locator('.commercial-card')).toHaveCount(6);
      await expect(host.locator('.commercial-card').first()).toHaveAttribute('data-document-id', kind + '-5');
      await host.locator('.record-view-menu summary').click();
      await host.getByRole('button', {name:'Table', exact:true}).click();
      await expect(host.locator('tr.commercial-card')).toHaveCount(6);
      await expect(current).toHaveValue('2');
      await size.selectOption('10');
      await expect(current).toHaveValue('1');
      await expect(host.locator('tr.commercial-card')).toHaveCount(10);
      await current.selectOption('6');
      await expect(host.locator('tr.commercial-card')).toHaveCount(6);
    }
    const host = await activate('quote');
    const current = host.getByRole('combobox', {name:'Page', exact:true});
    await expect(current).toHaveValue('6');
    await host.getByLabel('Items per page').selectOption('25');
    await expect(current).toHaveValue('1');
    await expect(host.locator('tr.commercial-card')).toHaveCount(25);
    await host.getByLabel('Sort by').selectOption('Document name A–Z');
    await expect(host.locator('tr.commercial-card').first()).toHaveAttribute('data-document-id', 'quote-0');
    await current.selectOption('2');
    await host.locator('.commercial-columns-menu summary').click();
    await host.getByLabel('Draft', {exact:true}).uncheck();
    await expect(current).toHaveValue('1');
    await expect(host.locator('tr.commercial-card')).toHaveCount(14);
    await host.getByLabel('Search documents').fill('Fixture 55');
    await expect(host.locator('tr.commercial-card')).toHaveCount(1);
    await expect(host.locator('tr.commercial-card')).toHaveAttribute('data-document-id', 'quote-55');
    await host.getByLabel('Search documents').fill('No matching fixture');
    await expect(current).toBeDisabled();
    await expect(host.locator('.list-pagination')).toContainText('0 total items');
    await host.getByLabel('Search documents').fill('');
    await host.getByLabel('Draft', {exact:true}).check();
    await current.selectOption('2');
    records = records.filter(doc => doc.kind !== 'quote' || doc.id === 'quote-0');
    await activate('quote');
    await expect(current).toHaveValue('1');
    await expect(host.locator('tr.commercial-card')).toHaveCount(1);
    // The same workspace shows its last register while the current scan is pending.
    let release;
    registerGate = new Promise(resolve => { release = resolve; });
    await page.evaluate(() => { window.testRefresh = window.CeasefireCommercial.activate('quote'); });
    await expect(host.locator('tr.commercial-card')).toHaveCount(1);
    await expect(host.locator('.commercial-message')).toContainText('Refreshing');
    await expect(host.locator('.commercial-message')).toHaveAttribute('data-notification-silent', '');
    await host.getByLabel('Search documents').focus();
    release();
    assert.ok(await page.evaluate(() => window.testRefresh));
    await expect(host.getByLabel('Search documents')).toBeFocused();
    registerError = true;
    assert.equal(await page.evaluate(() => window.CeasefireCommercial.activate('quote')), false);
    await expect(host.locator('tr.commercial-card')).toHaveCount(1);
    await expect(host.locator('.commercial-message')).toContainText('Showing the last available records. Register offline');
    await expect(host.locator('.commercial-message')).not.toHaveAttribute('data-notification-silent', '');
    registerError = false;
    // A different linked folder must never display the previous folder's cache.
    registerGate = new Promise(resolve => { release = resolve; });
    await page.evaluate(() => {
      window.CeasefireProject = {linkedFolder: () => 'Second fixture folder'};
      window.testRefresh = window.CeasefireCommercial.activate('quote');
    });
    await expect(host.locator('tr.commercial-card')).toHaveCount(0);
    await expect(host.locator('.commercial-message')).toContainText('Loading');
    await expect(host.locator('.commercial-message')).toHaveAttribute('data-notification-silent', '');
    release();
    assert.ok(await page.evaluate(() => window.testRefresh));
    assert.equal(supplierRequests, 0, 'Register views have no dependency on supplier pricing');
    console.log('PASS Quotes, Work Orders and Purchase Orders pagination in Kanban and Table.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
