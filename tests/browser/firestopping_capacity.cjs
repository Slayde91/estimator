// Reopen a full portable project, page through every Firestopping record, and
// change a quantity from the last page. The fixture owns its native dialog target.
const {chromium, expect: baseExpect} = require('@playwright/test');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {chooseCalculator} = require('./calculator_actions.cjs');
const {clickProjectControl} = require('./project_actions.cjs');

const root = path.resolve(__dirname, '../..');
const existingId = process.argv[2]; // Optional catalogue ID to reopen two previously linked rows.
const output = path.join(root, '.runtime/browser-qa', 'firestopping-capacity-' + Date.now());
const expect = baseExpect.configure({timeout: 60000});
fs.mkdirSync(output, {recursive: true});

async function run() {
  const fixture = spawn(process.env.CEASEFIRE_PYTHON || 'python',
    [path.join(__dirname, 'fixtures.py'), '--directory', output],
    {cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit']});
  const lines = createInterface({input: fixture.stdout});
  let browser;
  try {
    const [line] = await Promise.race([once(lines, 'line', {signal: AbortSignal.timeout(90000)}),
      once(fixture, 'exit').then(([code]) => { throw new Error(`Fixture exited with code ${code}`); })]);
    const info = JSON.parse(line);
    assert.notEqual(info.port, 8765);
    assert.equal(path.resolve(info.project), path.join(output, 'browser-project.cf.json'));
    browser = await chromium.launch({headless: true});
    const page = await browser.newPage({viewport: {width: 1400, height: 900}});
    page.setDefaultTimeout(60000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.stack));
    let referenceRequests = 0;
    page.on('request', request => {
      if (request.url().endsWith('/api/penetration/references')) referenceRequests++;
    });
    const base = 'http://127.0.0.1:' + info.port;
    const rows = Array.from({length: 1000}, (_, index) => ({
      id: 'riser-' + (index + 1), inputs: {T: 'Level ' + (index + 1), M: 'Vertical', N: '-/120/120', O: 2, AI: 12.5, AJ: 25, AH: .25},
    }));
    if (existingId) {
      assert.match(existingId, /^[a-z0-9][a-z0-9_-]{0,119}$/);
      rows[0].technical_reference_ids = [existingId];
      rows.at(-1).technical_reference_ids = [existingId];
    }
    const exported = await page.request.post(base + '/api/project/export', {
      data: {estimate: {title: 'High-rise schedule'}, penetration: {draft: {globals: {}, rows}}},
    });
    assert.equal(exported.status(), 200);
    fs.writeFileSync(info.project, await exported.body());
    await page.goto(base, {waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
    const started = performance.now();
    await clickProjectControl(page, 'Load');
    await page.getByRole('dialog').getByRole('button', {name: 'Load Project', exact: true}).click();
    await expect(page.locator('#project-save-state')).toHaveText('Saved project');
    await chooseCalculator(page, 'Firestopping');
    const body = page.locator('#penetration-estimator-schedule-body');
    const details = body.locator('xpath=ancestor::details[1]');
    if (await details.getAttribute('open') === null) await details.locator(':scope > summary').click();
    const count = page.locator('#penetration-estimator-row-count');
    await expect(count).toContainText('1000 items');
    const openedMs = Math.round(performance.now() - started);
    const paging = performance.now();
    for (let start = 1; start <= 1000; start += 50) {
      const records = body.locator('tr');
      await expect(records).toHaveCount(50);
      assert.equal(await records.first().getAttribute('data-penetration-id'), 'riser-' + start);
      assert.equal(await records.last().getAttribute('data-penetration-id'), 'riser-' + (start + 49));
      if (start < 951) await count.getByRole('button', {name: 'Next rows'}).click();
    }
    const pagingMs = Math.round(performance.now() - paging);
    const last = body.locator('[data-penetration-schedule-quantity="riser-1000"]');
    const firstEdit = performance.now();
    await last.click();
    await last.press('ControlOrMeta+a');
    const [reply] = await Promise.all([page.waitForResponse(response => {
      if (!response.url().endsWith('/api/penetration/calculate')) return false;
      const draft = response.request().postDataJSON().draft;
      return draft.rows.length === 1000 && draft.rows.at(-1).inputs.O === 9;
    }, {timeout: 240000}), (async () => {
      await last.press('9');
      await last.press('Tab');
      const actual = await page.evaluate(() => window.CeasefirePenetrations.projectSnapshot().draft.rows.at(-1).inputs.O);
      assert.equal(actual, 9);
      await expect(last).toHaveValue(/^9(?:\.0+)?$/);
    })()]);
    assert.equal(reply.status(), 200);
    const result = await reply.json();
    assert.equal(result.rows.at(-1).inputs.O, 9);
    assert.equal(result.rows[0].inputs.O, 2);
    await expect(last).toHaveValue(/^9(?:\.0+)?$/);
    const editRecalculationMs = Math.round(performance.now() - firstEdit);
    const reports = body.locator('tr').last().locator('.penetration-schedule-reports');
    await expect(reports).not.toContainText('Loading', {timeout: 240000});
    await expect(reports).not.toContainText('References unavailable');
    const editThroughReferencesMs = Math.round(performance.now() - firstEdit);
    const pageReferenceRequests = referenceRequests;
    if (existingId) await expect(body.locator('tr').last().locator('[data-technical-reference]')).toHaveAttribute('data-technical-reference', existingId);
    else assert.equal(pageReferenceRequests, 0);
    const pickerStarted = performance.now();
    await reports.getByRole('button').click();
    const picker = page.locator('dialog.penetration-reference-picker');
    const candidate = existingId ? picker.locator(`[data-penetration-reference-choice="${existingId}"]`) : picker.locator('[data-penetration-reference-choice]').first();
    await expect(candidate).toBeVisible({timeout: 240000});
    const chosenId = await candidate.getAttribute('data-penetration-reference-choice');
    const chooserReadyMs = Math.round(performance.now() - pickerStarted);
    await candidate.check();
    await picker.getByRole('button', {name: 'Use selected references', exact: true}).click();
    await expect(body.locator('tr').last().locator('[data-technical-reference]')).toHaveCount(1, {timeout: 60000});
    const savedRow = await page.evaluate(() => window.CeasefirePenetrations.projectSnapshot().draft.rows.at(-1));
    assert.deepEqual(savedRow.technical_reference_ids, [chosenId]);
    assert.equal(savedRow.inputs.O, 9);
    assert.deepEqual(errors, []);
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({
      rows: rows.length, pagesChecked: 20, lastQuantity: 9, openedMs, pagingMs,
      editRecalculationMs, editThroughReferencesMs, pageReferenceRequests, existingId, chooserReadyMs,
      chosenId, referenceRequests, errors,
    }, null, 2));
    console.log('PASS Firestopping capacity', output);
  } finally {
    lines.close();
    await browser?.close();
    fixture.kill();
  }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
