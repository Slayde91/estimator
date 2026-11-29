// Real files, services and browser. Counts and values are assertions, timings are observations.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {spawn, execFileSync} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const {chromium, expect: baseExpect} = require('@playwright/test');
const {openProjectSection} = require('./project_actions.cjs');

const expect = baseExpect.configure({timeout: 120000});
const root = path.resolve(__dirname, '../..');
const qa = path.join(root, '.runtime', 'browser-qa');
fs.mkdirSync(qa, {recursive:true});
const dir = process.argv[2] ? path.resolve(process.argv[2]) : fs.mkdtempSync(path.join(qa, 'commercial-volume-'));
assert.equal(path.dirname(dir), qa, 'Use a disposable browser QA directory');
const python = process.env.CEASEFIRE_PYTHON || 'python';
const elapsed = start => Math.round(performance.now() - start);
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const report = {};

async function main() {
  if (!fs.existsSync(path.join(dir, 'seed.json'))) {
    execFileSync(python, [path.join(__dirname, 'commercial_volume_fixture.py'), dir], {cwd:root, stdio:'inherit'});
  }
  report.fixture = JSON.parse(fs.readFileSync(path.join(dir, 'seed.json')));
  const server = spawn(python, [path.join(__dirname, 'fixtures.py'), '--directory', dir], {cwd:root, windowsHide:true});
  let browser, log = '';
  server.stderr.on('data', chunk => log += chunk);
  try {
    const lines = createInterface({input:server.stdout});
    const ready = await Promise.race([once(lines, 'line').then(([line]) => JSON.parse(line)),
      once(server, 'exit').then(([code]) => { throw Error('Fixture exited ' + code + ': ' + log); })]);
    const base = 'http://127.0.0.1:' + ready.port;
    assert.notEqual(ready.port, 8765);
    browser = await chromium.launch({headless:true});
    const page = await browser.newPage({viewport:{width:1600,height:1000}});
    const browserErrors = [];
    page.on('pageerror', e => browserErrors.push(String(e)));
    page.setDefaultTimeout(120000);
    const api = page.request;
    const get = async route => {
      const response = await api.get(base + route);
      assert.equal(response.status(), 200);
      const buffer = await response.body();
      return {bytes:buffer.length, data:JSON.parse(buffer)};
    };
    await page.goto(base);
    await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
    let listing;
    do { listing = await get('/api/projects'); } while (listing.data.scan_pending);
    const compact = await get('/api/projects?compact=1');
    assert.equal(compact.data.files.length, report.fixture.projects);
    assert.ok(compact.bytes < listing.bytes / 10);
    for (const [index, file] of compact.data.files.entries()) {
      assert.equal(file.id, listing.data.files[index].id);
      assert(!Object.hasOwn(file, 'commercial_cards'));
      assert.equal(file.estimates.length, 2);
    }
    report.projectListBytes = {full:listing.bytes, compact:compact.bytes};
    let start = performance.now();
    await openProjectSection(page, 'quotes');
    await expect(page.locator('#project-list .project-title-button')).toHaveCount(report.fixture.projects);
    report.projectsUiMs = elapsed(start);
    await page.locator('#project-search').fill('Volume site 01');
    await expect(page.locator('#project-list .project-title-button')).toHaveCount(1);
    let register;
    do { register = await get('/api/commercial/register'); } while (register.data.scan_pending);
    assert.equal(register.data.documents.length, 100 * report.fixture.projects);
    report.registerBytes = register.bytes;
    report.views = {};
    for (const [kind, view] of Object.entries({quote:'quote', work_order:'work-orders', purchase_order:'purchase-orders', invoice:'invoices'})) {
      start = performance.now();
      const count = report.fixture.documents[kind];
      await openProjectSection(page, view);
      const host = page.locator('#commercial-' + kind.replace('_','-') + '-root');
      await expect(host.locator('.commercial-match-count')).toContainText(count + ' found');
      await host.getByLabel('Search documents').fill('');
      await expect(host.locator('.commercial-card')).toHaveCount(Math.min(count, 50));
      const openMs = elapsed(start);
      const finalPage = Math.ceil(count / 50);
      if (finalPage > 1) {
        await host.getByRole('combobox', {name:'Page',exact:true}).selectOption(String(finalPage));
        await expect(host.locator('.commercial-card')).toHaveCount(count % 50 || 50);
      }
      const card = register.data.documents.find(c => c.kind === kind && c.fields.details.project_no === 'QA-01');
      start = performance.now();
      await host.getByLabel('Search documents').fill(card.reference);
      await expect(host.locator('.commercial-card[data-document-id="' + card.id + '"]')).toBeVisible();
      const searchMs = elapsed(start);
      report.views[kind] = {records:count, lastPage:finalPage, openMs, searchMs};
      console.log(kind, report.views[kind]);
    }
    // Open the maximum-line Quote through the board, then exercise an independent saved editor.
    const maxQuote = register.data.documents.find(c => c.kind === 'quote' && c.fields.details.project_no === 'QA-01' && c.last_number);
    await openProjectSection(page, 'quote');
    const quotes = page.locator('#commercial-quote-root');
    await quotes.getByLabel('Search documents').fill(maxQuote.reference);
    const large = quotes.locator('.commercial-card[data-document-id="' + maxQuote.id + '"]');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Performance.enable');
    const layoutMetrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(pair => [pair.name, pair.value]));
    const beforeOpen = await layoutMetrics();
    const openStart = await page.evaluate(() => performance.now());
    if (process.env.PROFILE_COMMERCIAL_EDITOR) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.start');
    }
    start = performance.now();
    await large.locator('.project-title-button').click();
    await expect(quotes.locator('.commercial-lines tbody tr')).toHaveCount(500);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    report.open500LineEditorMs = elapsed(start);
    const afterOpen = await layoutMetrics();
    report.editorLayouts = afterOpen.LayoutCount - beforeOpen.LayoutCount;
    report.editorLayoutMs = Math.round(1000 * (afterOpen.LayoutDuration - beforeOpen.LayoutDuration));
    report.editorScriptMs = Math.round(1000 * (afterOpen.ScriptDuration - beforeOpen.ScriptDuration));
    report.editorRequests = await page.evaluate(start => performance.getEntriesByType('resource')
      .filter(entry => entry.startTime >= start && new URL(entry.name).pathname.startsWith('/api/'))
      .map(entry => ({path:new URL(entry.name).pathname, startMs:Math.round(entry.startTime-start),
        durationMs:Math.round(entry.duration), bytes:entry.encodedBodySize})), openStart);
    if (process.env.PROFILE_COMMERCIAL_EDITOR) {
      const {profile} = await cdp.send('Profiler.stop');
      fs.writeFileSync(path.join(dir, 'quote-editor.cpuprofile'), JSON.stringify(profile));
    }
    await quotes.getByRole('button', {name:'Add custom row'}).click();
    await expect(quotes.locator('.commercial-message')).toContainText('500 summary items');
    await expect(quotes.locator('.commercial-lines tbody tr')).toHaveCount(500);
    const description = quotes.locator('textarea.commercial-line-description').last();
    const previousText = await description.inputValue();
    const initialHeight = await description.evaluate(field => field.clientHeight);
    await description.fill(['Confirm work area','Check quantity','Record installation','Complete inspection'].join('\n'));
    const grown = await description.evaluate(field => field.clientHeight);
    assert.ok(grown > initialHeight);
    await description.fill(previousText);
    assert.equal(await description.evaluate(field => field.clientHeight), initialHeight);
    const bill = register.data.documents.find(c => c.kind === 'purchase_order');
    const owner = bill.source_path;
    const peerFiles = compact.data.files.filter(f => f.path !== owner).map(f => [f.path, sha(f.path)]);
    const source = {file_id:bill.source_file, revision:bill.source_revision};
    const post = async (action,data) => api.post(base+'/api/commercial/saved-'+action,{data});
    const opened = await post('open',{source,id:bill.id});
    assert.equal(opened.status(),200,await opened.text().then(s=>s.slice(0,200)));
    const doc = (await opened.json()).document;
    const previousTitle = doc.fields.title;
    const newTitle = previousTitle === 'Revised volume procurement' ? 'Alternate volume procurement' : 'Revised volume procurement';
    doc.fields.title = newTitle;
    const edit = {source,id:doc.id,kind:doc.kind,status:doc.status,version:doc.version,fields:doc.fields};
    start = performance.now();
    const saved = await post('save',edit);
    assert.equal(saved.status(),200,await saved.text().then(s=>s.slice(0,250)));
    report.savedPurchaseOrderMs = elapsed(start);
    const {revision} = await saved.json();
    assert.notEqual(revision, source.revision);
    assert.equal((await post('save',edit)).status(),409);
    const updated = await post('open',{source:{...source,revision},id:doc.id});
    assert.equal(updated.status(),200);
    const reread = (await updated.json()).document;
    assert.equal(reread.fields.title,newTitle);
    assert.deepEqual(reread.fields.lines,doc.fields.lines);
    assert.equal(reread.version,doc.version + 1);
    for (const [file, hash] of peerFiles) assert.equal(sha(file), hash);
    assert.deepEqual(browserErrors,[]);
    console.log(JSON.stringify(report,null,2));
    fs.writeFileSync(path.join(dir,'browser.json'), JSON.stringify(report,null,2));
  } finally {
    if (browser) await browser.close();
    server.kill();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
