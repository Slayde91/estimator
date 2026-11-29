const { chooseTakeoff } = require('./section_navigation.cjs');
const { clickProjectControl, prepareProjectForSave } = require('./project_actions.cjs');
const { chooseNewDefect, chooseNewPhysicalItem } = require('./physical_dialogs.cjs');
// Count tool availability and placed Defects on a disposable source/server.
const { chromium, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { renderDrawing } = require('./viewer_helpers.cjs');
const root = path.resolve(__dirname, '../..'), output = path.join(root, '.runtime/browser-qa', `count-tools-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output, '--sample-reference-library'], { cwd: root, windowsHide: true });
let browser, page, logs = '';
server.stderr.on('data', value => { logs += value; });
const ready = new Promise((resolve, reject) => {
  let text = ''; const timer = setTimeout(() => reject(new Error(`Fixture startup timeout: ${logs}`)), 120000);
  server.stdout.on('data', value => { text += value; if (text.includes('\n')) { clearTimeout(timer); try { resolve(JSON.parse(text.split('\n')[0])); } catch (error) { reject(error); } } });
  server.once('error', error => { clearTimeout(timer); reject(error); });
  server.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture exited ${code}: ${logs}`)); });
});
const errors = [], physicalRequests = [], countRequests = [], evidence = {};
const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const runtimeHashes = () => Object.fromEntries(['static/takeoffs.js', 'static/takeoff-physical.js', 'static/takeoffs.css'].map(file => [file, hash(path.join(root, file))]));
const idle = () => expect(page.locator('#takeoffs-workspace')).not.toHaveAttribute('aria-busy', 'true');
async function snapshot() { await idle(); let current; await expect.poll(async () => { try { current = await page.evaluate(() => window.CeasefireTakeoffs.projectSnapshot()); return true; } catch { return false; } }).toBe(true); return current; }
async function response(action, suffix) {
  const pending = page.waitForResponse(reply => new URL(reply.url()).pathname.endsWith(suffix)); pending.catch(() => {});
  await action(); const reply = await pending, value = await reply.json(); assert.equal(reply.status(), 200, JSON.stringify(value)); await idle(); return value;
}
async function dialog(title, fields, action) {
  const modal = page.getByRole('dialog'); await expect(modal.getByRole('heading', { name: title, exact: true })).toBeVisible();
  for (const [label, value] of Object.entries(fields)) { const control = modal.getByLabel(label, { exact: true }); if (await control.evaluate(el => el.tagName) === 'SELECT') { await expect.poll(() => control.locator('option').evaluateAll(options => options.map(option => option.value))).toContain(String(value)); await control.selectOption(String(value)); } else await control.fill(String(value)); }
  await expect(modal.getByRole('button', { name: action, exact: true })).toBeEnabled();
  await modal.getByRole('button', { name: action, exact: true }).click();
}
// Original PDF page 3: CropBox [20,30,800,570], rotation 90, UserUnit 2.
async function screen([x, y]) {
  const overlay = page.locator('.takeoff-overlay'); await overlay.scrollIntoViewIfNeeded();
  await overlay.evaluate(el => { const header = document.querySelector('header').getBoundingClientRect(); window.scrollBy(0, el.getBoundingClientRect().top - Math.max(0, header.bottom) - 12); });
  const box = await overlay.boundingBox(), point = [box.x + (y - 30) / 540 * box.width, box.y + (x - 20) / 780 * box.height];
  assert.equal(await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.takeoff-overlay'), point), true, 'Drawing pointer reaches the original PDF'); return point;
}
async function pendingPoint() {
  return page.locator('.takeoff-defect-pending').evaluate(marker => {
    const [, , width, height] = marker.ownerSVGElement.getAttribute('viewBox').split(/\s+/).map(Number);
    return [20 + Number(marker.getAttribute('cy')) / height * 780, 30 + Number(marker.getAttribute('cx')) / width * 540];
  });
}
async function countCursor() {
  await expect(page.locator('.takeoff-viewport')).toHaveCSS('cursor', /^crosshair$/);
  await expect(page.locator('.takeoff-overlay')).toHaveCSS('cursor', /^crosshair$/);
  for (const element of await page.locator('.takeoff-overlay [role="button"]').all()) await expect(element).toHaveCSS('cursor', /^crosshair$/);
}
(async () => {
  const info = await ready; assert.notEqual(info.port, 8765, 'Never use the live app'); const sourceHash = hash(info.fixture), runtimeBefore = runtimeHashes();
  browser = await chromium.launch({ headless: true }); page = await browser.newPage({ viewport: { width: 1146, height: 900 } }); page.setDefaultTimeout(30000);
  page.on('pageerror', error => errors.push(error.message)); page.on('request', request => { if (/\/physical\/(preview|apply)$/.test(request.url())) physicalRequests.push({ endpoint: new URL(request.url()).pathname, body: request.postDataJSON() }); if (request.url().endsWith('/commands') && request.postDataJSON()?.op === 'add_count_items') countRequests.push(request.postDataJSON()); });
  await page.goto(`http://127.0.0.1:${info.port}/`); await prepareProjectForSave(page); await page.waitForFunction(() => { const value = window.CeasefireDesktop?.status(); return value?.ready && !value.busy; });
  await page.getByRole('button', { name: 'Takeoffs', exact: true }).click();
  await renderDrawing(page, () => page.locator('#takeoff-upload').setInputFiles(info.fixture), 1);
  await renderDrawing(page, async () => { await page.getByLabel('Page number', { exact: true }).fill('3'); await page.getByLabel('Page number', { exact: true }).press('Tab'); }, 3);
  await renderDrawing(page, () => page.getByRole('button', { name: 'Fit page', exact: true }).click(), 3);
  for (const [mode, destination] of [['Walls/Floors', null], ['Defect Reports', 'Firestopping'], ['Service Plans', 'Firestopping'], ['Duct', 'Duct'], ['Steel', 'Steel']]) {
    await chooseTakeoff(page, mode);
    const railIcon = page.locator('.takeoff-tool-rail img[src="/icons/takeoff-callout.png"]:visible');
    await expect(railIcon).toHaveCount(1);
    await expect(railIcon).toHaveCSS('width','24px'); await expect(railIcon).toHaveCSS('height','24px');
    await expect(railIcon).toHaveCSS('filter', 'brightness(0) invert(1)');
    await expect(railIcon).toHaveJSProperty('complete', true);
    assert.ok(await railIcon.evaluate(image => image.naturalWidth > 0), mode + ' loads the original bubble artwork');
    await railIcon.screenshot({path:path.join(output, 'bubble-' + mode.replace(/[^a-z]/gi, '-') + '.png')});
    if (destination) await expect(page.locator('.takeoff-preview-transfer:visible')).toHaveAttribute('title', `Add to ${destination} Schedule`);
  }
  const before = await snapshot(), calculators = await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot());
  await expect(page.getByRole('button', { name: 'Count', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Count steel lengths', exact: true }).click(); await countCursor();
  await page.getByRole('button', { name: 'Count steel lengths', exact: true }).click();
  await expect(page.locator('.takeoff-viewport')).toHaveAttribute('data-tool', 'select');
  assert.deepEqual(await snapshot(), before, 'Clicking the active count tool cancels without changing recorded items');
  await page.getByRole('button', { name: 'Count steel lengths', exact: true }).click(); await countCursor();
  await page.mouse.click(...await screen([500, 400]), { button: 'right' });
  assert.deepEqual((await snapshot()).items, before.items); evidence.steelStandaloneRemovedDedicatedLengthCountRetained = true;
  await chooseTakeoff(page, 'DUCT'); await page.getByRole('button', { name: 'Count', exact: true }).click(); await countCursor();
  const ductBefore = (JSON.parse(await page.evaluate(() => window.CeasefireTakeoffs.projectFingerprint()))).snapshot;
  await page.mouse.click(...await screen([150, 200]));
  await page.getByRole('button', { name: 'Count', exact: true }).click();
  await expect(page.locator('.takeoff-viewport')).toHaveAttribute('data-tool', 'select');
  assert.deepEqual(await snapshot(), ductBefore, 'Cancelling Count discards its unfinished markers only');
  await page.getByRole('button', { name: 'Count', exact: true }).click(); await countCursor();
  await page.mouse.click(...await screen([150, 200])); await page.locator('.takeoff-viewport').press('Enter');
  const countModal = page.getByRole('dialog'); await expect(countModal.getByRole('heading', { name: 'Add count', exact: true })).toBeVisible();
  for (const label of ['Item', 'Level', 'WxH (mm)', 'FRL', 'Orientation', 'Product', 'Exposure', 'Wall penetrations', 'Floor penetrations', 'Manual Length (mm)']) await expect(countModal.getByLabel(label, { exact: true })).toBeVisible();
  const manualLength = countModal.getByLabel('Manual Length (mm)', { exact: true }), beforeInvalid = countRequests.length;
  await countModal.getByLabel('Item', { exact: true }).fill('DUCT-CROSSHAIR');
  await expect(countModal.getByRole('button', { name: 'Add count', exact: true })).toBeEnabled();
  assert.equal(await manualLength.evaluate(input => !input.required && input.checkValidity()), true, 'Manual length is optional');
  assert.equal(await countModal.getByLabel('Level', { exact: true }).evaluate(input => input.required && !input.checkValidity()), true, 'Level is required');
  await countModal.getByRole('button', { name: 'Add count', exact: true }).click();
  await expect(countModal).toBeVisible(); assert.equal(countRequests.length, beforeInvalid); assert.deepEqual(JSON.parse(await page.evaluate(() => window.CeasefireTakeoffs.projectFingerprint())).snapshot, ductBefore);
  await countModal.getByLabel('Level', { exact: true }).fill('L01');
  await manualLength.fill('0'); assert.equal(await manualLength.evaluate(input => input.checkValidity()), false, 'Zero manual length is invalid');
  await countModal.getByRole('button', { name: 'Add count', exact: true }).click();
  await expect(countModal).toBeVisible(); assert.equal(countRequests.length, beforeInvalid); assert.deepEqual(JSON.parse(await page.evaluate(() => window.CeasefireTakeoffs.projectFingerprint())).snapshot, ductBefore);
  const manualMm = '1123.4567890123';
  const ductReply = await response(() => dialog('Add count', { Item: 'DUCT-CROSSHAIR', Level: 'L01', 'WxH (mm)': '100x200', Product: 'FyreWrap', Exposure: 'Internal', FRL: '120/120/120', Orientation: 'Horizontal', 'Wall penetrations': '0', 'Floor penetrations': '0', 'Manual Length (mm)': manualMm }, 'Add count'), '/commands');
  const duct = ductReply.snapshot.items.find(value => value.fields.mark === 'DUCT-CROSSHAIR'); assert.equal(duct.purpose, undefined); assert.equal(duct.geometry.kind, 'count'); assert.equal(duct.quantity, 1); assert.deepEqual(duct.measurement, { method: 'manual', length_m: Number(manualMm) / 1000 });
  assert.deepEqual(countRequests.at(-1).markers.map(marker => marker.length_m), [Number(manualMm) / 1000]); assert.equal(countRequests.at(-1).mode, 'duct');
  for (const [field, value] of Object.entries({ mark: 'DUCT-CROSSHAIR', level: 'L01', width_mm: 100, height_mm: 200, shape: 'rectangular', product: 'FyreWrap', exposure: 'Internal', frl: '120/120/120', orientation: 'Horizontal', wall_penetrations: 0, floor_penetrations: 0 })) assert.equal(duct.fields[field], value, field);
  await expect(page.locator(`.takeoff-register-table tr[data-item-id="${duct.id}"]`)).toHaveCount(1);
  await expect(page.getByRole('heading', { name: 'Counts', exact: true })).toHaveCount(0); await expect(page.locator('.takeoff-standalone-register')).toHaveCount(0);
  evidence.ductManualCount = { id: duct.id, manualLengthMm: manualMm, storedLengthM: duct.measurement.length_m, fullLengthFields: true, missingLevelAndZeroLengthCreateNothing: true, mainRegisterRow: true, countsSectionRemoved: true };
  const ductSettings = page.locator('#takeoff-markup-settings');
  if (await ductSettings.isVisible()) await ductSettings.getByRole('button', { name: 'Close settings', exact: true }).click();
  const ductMarker = page.locator(`.takeoff-count-hit[data-count-member-id="${duct.member_ids[0]}"]`);
  await ductMarker.dblclick();
  await expect(ductSettings.getByRole('heading', { name: 'Count Settings', exact: true })).toBeVisible();
  await ductMarker.dblclick(); await expect(ductSettings).toBeHidden();
  await ductMarker.dblclick(); await expect(ductSettings).toBeVisible();
  await page.mouse.click(...await screen([250, 300])); await expect(ductSettings).toBeHidden();
  await page.getByRole('button', { name: 'Count', exact: true }).click(); await countCursor(); await page.mouse.click(...await screen([500, 400]), { button: 'right' }); evidence.ductCrosshairOverSavedMarker = true;
  await page.getByRole('button', { name: 'Count', exact: true }).click();
  await page.mouse.click(...await screen([200, 250])); await page.locator('.takeoff-viewport').press('Enter');
  const optionalReply = await response(() => dialog('Add count', { Item: 'COUNT-NO-LENGTH', Level: 'L02' }, 'Add count'), '/commands');
  const optional = optionalReply.snapshot.items.find(item => item.fields.mark === 'COUNT-NO-LENGTH');
  assert.equal(optional.purpose, 'count-only'); assert.equal(optional.measurement, null); assert.equal(optional.quantity, 1);
  await expect(page.locator(`.takeoff-register-table tr[data-item-id="${optional.id}"]`)).toHaveCount(1);
  evidence.optionalLength = { id: optional.id, count: 1, measurement: null };
  await chooseTakeoff(page, 'Defect Reports'); await idle();
  const initial = await snapshot(), requestCount = physicalRequests.length;
  await page.getByRole('button', { name: 'Call-out', exact: true }).click(); await countCursor(); await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(physicalRequests.length, requestCount); assert.deepEqual(await snapshot(), initial); evidence.countOnlyArms = true;
  await page.mouse.click(...await screen([250, 300])); await expect(page.getByRole('dialog').getByRole('heading', { name: 'Add Defect', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByLabel('Choose item', { exact: true })).toBeVisible();
  await expect(page.locator('.takeoff-defect-pending')).toHaveCount(1);
  await dialog('Add Defect', {}, 'Cancel'); await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.locator('.takeoff-defect-pending')).toHaveCount(0);
  assert.deepEqual(await snapshot(), initial); assert.equal(physicalRequests.length, requestCount); evidence.chooserCancelCreatesNothing = true;
  await page.mouse.click(...await screen([250, 300])); await chooseNewDefect(page);
  const cancelledPoint = await pendingPoint(); assert.ok(cancelledPoint.every(Number.isFinite)); await page.screenshot({ path: path.join(output, 'pending-defect-location.png') });
  await dialog('Add Defect', {}, 'Cancel'); await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.locator('.takeoff-defect-pending')).toHaveCount(0);
  assert.deepEqual(await snapshot(), initial); assert.equal(physicalRequests.length, requestCount); evidence.formCancelCreatesNothing = true;
  // Click near the crop edge: the marker's source annotation must remain inside
  // the original PDF, while its exact source point survives without rounding.
  await page.mouse.click(...await screen([23, 33])); await chooseNewDefect(page); await expect(page.getByRole('dialog').getByRole('heading', { name: 'Add Defect', exact: true })).toBeVisible(); const acceptedPoint = await pendingPoint();
  const preview = await response(() => dialog('Add Defect', { 'Defect Ref.': 'PLACED-DEFECT', FRL: '-/120/120' }, 'Preview new draft'), '/physical/preview');
  await expect(page.locator('.takeoff-defect-pending')).toHaveCount(1); await response(() => dialog('Create one draft defect?', {}, 'Apply draft change'), '/physical/apply');
  let current = await snapshot(), defect = current.physical.defects.find(value => value.id === preview.changed_ids[0]), reference = defect.evidence[0];
  assert.equal(current.physical.defects.length, 1); assert.equal(current.physical.barriers.length, 0); assert.equal(current.physical.services.length, 0); assert.equal(defect.quantity, undefined); assert.equal(defect.marker, undefined);
  assert.equal(reference.document_sha256, sourceHash); assert.equal(reference.document_id, before.documents[0].id); assert.equal(reference.page, 3); assert.equal(reference.region.length, 4);
  const retainedPoint = JSON.parse(reference.note.match(/PDF point (\[[^\]]+\])/)[1]); retainedPoint.forEach((coordinate, axis) => assert.ok(Math.abs(coordinate - acceptedPoint[axis]) < 1e-9, 'Pending point and retained source coordinates agree'));
  assert.ok(reference.region.every(([x, y]) => x >= 20 && x <= 800 && y >= 30 && y <= 570)); assert.equal(reference.region[0][0], 20); assert.equal(reference.region[0][1], 30); assert.match(reference.note, /does not represent physical size or quantity/);
  const sourceMarker = page.locator('.takeoff-overlay .takeoff-physical-marker-hit'), callout = page.locator('.takeoff-overlay .takeoff-physical-callout');
  await expect(sourceMarker).toHaveCount(1); await expect(callout).toHaveCount(1);
  for (const element of [sourceMarker, callout]) await expect(element).toHaveAttribute('data-physical-id', defect.id);
  const summary = `${defect.display_id} · PLACED-DEFECT · FRL -/120/120\n0 substrates · 0 services`;
  await expect(sourceMarker).toHaveAttribute('aria-label', `Source annotation ${defect.display_id} · ${summary}`);
  await expect(callout).toHaveAttribute('aria-label', `Callout ${defect.display_id} · ${summary}`);
  await expect(callout.locator('.takeoff-physical-callout-frame')).toHaveCount(1);
  for (const text of [defect.display_id, 'PLACED-DEFECT', 'FRL -/120/120', '0 substrates · 0 services']) await expect(callout).toContainText(text);
  const { callout: savedCallout, ...retainedAnnotation } = defect.annotation;
  assert.deepEqual(retainedAnnotation, { document_id: reference.document_id, document_sha256: sourceHash, page: 3, point: retainedPoint, appearance: { marker_size: 10 } });
  assert.deepEqual(Object.keys(savedCallout), ['appearance'], 'New shared style keeps automatic layout until an explicit move or resize');
  assert.deepEqual(savedCallout.appearance, { stroke_enabled: true, stroke_color: '#FF3300', fill_color: '#FFDD33', font_color: '#000000', stroke_width: 4, fill_enabled: true, opacity: .75 });
  const renderedSourcePoint = await sourceMarker.evaluate(marker => {
    const [, , width, height] = marker.ownerSVGElement.getAttribute('viewBox').split(/\s+/).map(Number);
    return [20 + Number(marker.getAttribute('cy')) / height * 780, 30 + Number(marker.getAttribute('cx')) / width * 540];
  });
  renderedSourcePoint.forEach((coordinate, axis) => assert.ok(Math.abs(coordinate - retainedPoint[axis]) < 1e-9, 'Rendered source annotation keeps the exact retained PDF point'));
  await expect(page.getByRole('complementary', { name: 'Item Details', exact: true }).getByLabel('Defect Ref.', { exact: true })).toHaveValue('PLACED-DEFECT');
  await expect(page.locator('.takeoff-defect-pending')).toHaveCount(0); evidence.placedDefect = { id: defect.id, source: reference, annotation: defect.annotation, renderedSourcePoint, summary, pendingPoint: acceptedPoint, noBarrierOrServiceCreated: true };
  await page.getByRole('button', { name: 'Call-out', exact: true }).click(); await countCursor();
  await page.mouse.click(...await screen([400, 400])); await chooseNewDefect(page); await response(() => dialog('Add Defect', { 'Defect Ref.': 'CANCELLED-REVIEW' }, 'Preview new draft'), '/physical/preview');
  const beforeReviewCancel = structuredClone(current.physical); await dialog('Create one draft defect?', {}, 'Cancel'); await expect(page.locator('.takeoff-defect-pending')).toHaveCount(0); assert.deepEqual((await snapshot()).physical, beforeReviewCancel); evidence.reviewCancelCreatesNothing = true;
  await page.getByRole('button', { name: 'Select', exact: true }).click(); await chooseTakeoff(page, 'Service Plans'); await page.getByRole('button', { name: 'Call-out', exact: true }).click(); await countCursor();
  await page.mouse.click(...await screen([300, 300])); await chooseNewPhysicalItem(page,'barrier'); await expect(page.getByRole('dialog').getByRole('heading', { name: 'Create draft barrier', exact: true })).toBeVisible(); await dialog('Create draft barrier', {}, 'Cancel'); evidence.servicePlanBarrierPlacementPreserved = true;
  await page.getByRole('button', { name: 'Select', exact: true }).click(); await chooseTakeoff(page, 'Defect Reports');
  current = await snapshot(); const physicalBeforeSave = structuredClone(current.physical);
  await response(() => clickProjectControl(page, 'Save'), '/api/project/save-as'); const saved = JSON.parse(fs.readFileSync(info.project, 'utf8')); assert.deepEqual(saved.takeoffs.physical, physicalBeforeSave);
  await response(() => clickProjectControl(page, 'Load'), '/api/project/open'); await page.getByRole('dialog').getByRole('button', { name: 'Load Project', exact: true }).click(); await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  await page.getByRole('button', { name: 'Takeoffs', exact: true }).click(); await chooseTakeoff(page, 'PENETRATIONS'); current = await snapshot(); assert.deepEqual(current.physical, physicalBeforeSave); assert.deepEqual(await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()), calculators);
  // Reopen starts a PDF render outside the mutation-busy indicator. Let it
  // finish before requesting another page, so its page-one result cannot race
  // this action or satisfy renderDrawing's replacement-canvas check.
  await expect.poll(() => page.evaluate(() => window.CeasefireActivity.active)).toBe(false);
  await expect(page.locator('.takeoff-progress')).toContainText('Original source');
  await renderDrawing(page, async () => { await page.getByLabel('Page number', { exact: true }).fill('3'); await page.getByLabel('Page number', { exact: true }).press('Tab'); }, 3);
  await expect(page.locator('.takeoff-progress')).toContainText('Page 3 · Original source');
  await renderDrawing(page, () => page.getByRole('button', { name: 'Fit page', exact: true }).click(), 3); await page.setViewportSize({ width: 764, height: 764 }); await page.locator('.takeoff-viewer').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, 'retained-defect-source-location-764.png') }); evidence.savedReopened = true;
  assert.equal(hash(info.fixture), sourceHash); assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ completed: true, disposablePort: info.port, evidence, physicalRequests, countRequests, errors, runtimeBefore, runtimeAfter: runtimeHashes() }, null, 2)); console.log(`Count tools and placed Defect acceptance passed: ${output}`);
})().catch(async error => { console.error(error); console.error(logs.slice(-3000)); if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); fs.writeFileSync(path.join(output, 'failure.txt'), await page.locator('body').innerText().catch(() => '')); } fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ completed: false, evidence, physicalRequests, countRequests, errors, error: String(error) }, null, 2)); process.exitCode = 1; }).finally(async () => { fs.writeFileSync(path.join(output, 'server.log'), logs); await browser?.close(); server.kill(); });
