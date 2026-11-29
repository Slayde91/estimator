const { cycleTheme, themeIds } = require('./theme_navigation.cjs');
// Real document actions use a disposable server and a synthetic saved project.
const { chromium, expect } = require('@playwright/test');
const { chooseCalculator } = require('./calculator_actions.cjs');
const { clickProjectControl,prepareProjectForSave} = require('./project_actions.cjs');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const root = path.resolve(__dirname, '../..'), output = path.join(root, '.runtime/browser-qa', `document-menus-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'fixtures.py'), '--directory', output], { cwd: root, windowsHide: true });
let logs = '', browser, page;
server.stderr.on('data', value => { logs += value; });
const ready = new Promise((resolve, reject) => {
  let data = ''; const timer = setTimeout(() => reject(new Error(`Fixture timeout: ${logs}`)), 120000);
  server.stdout.on('data', value => { data += value; if (data.includes('\n')) { clearTimeout(timer); resolve(JSON.parse(data.split('\n')[0])); } });
  server.once('error', reject); server.once('exit', code => { clearTimeout(timer); reject(new Error(`Fixture exited ${code}`)); });
});
const errors = [], calculatorRequests = [], evidence = { calculators: [], viewports: [1440, 825, 390] };
const expectedDocuments = [];
const actionIds = ['calculator-import', 'calculator-excel', 'calculator-pdf', 'calculator-summary-pdf', 'calculator-template'];
const actionNames = ['Import Schedule', 'Steel Schedule', 'Steel Schedule', 'Product Summary', 'Export Template'];
function contrast(foreground, background) {
  const luminance = value => {
    const channels = value.match(/^rgb\((\d+), (\d+), (\d+)\)$/);
    assert.ok(channels, `Contrast requires an opaque rendered colour: ${value}`);
    const linear = channels.slice(1).map(Number).map(channel => channel / 255).map(channel => channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4);
    return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
  };
  const a = luminance(foreground), b = luminance(background);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}
async function idle() { await page.waitForFunction(() => { const status = window.CeasefireDesktop?.status(); return status?.ready && !status.busy; }); }
async function snapshot() { await idle(); return page.evaluate(() => ({ calculators: window.CeasefireCalculators.projectSnapshot(), penetration: window.CeasefirePenetrations.projectSnapshot(), pricing: window.CeasefireProject.configuration(), details: window.CeasefireProject.details() })); }
async function responseTo(action, suffix) {
  const response = page.waitForResponse(value => value.request().method() === 'POST' && new URL(value.url()).pathname.endsWith(suffix));
  await action(); const reply = await response; assert.equal(reply.status(), 200); return reply.json();
}
(async () => {
  const info = await ready; assert.notEqual(info.port, 8765);
  browser = await chromium.launch({ headless: true }); page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/calculators/')) calculatorRequests.push(request.url()); });
  await page.addInitScript(() => { window.qaCsp = []; document.addEventListener('securitypolicyviolation', event => window.qaCsp.push({ directive: event.effectiveDirective, blocked: event.blockedURI })); });
  await page.goto(`http://127.0.0.1:${info.port}/`); await idle();
  await page.evaluate(() => window.CeasefireCalculators.completeProjectSnapshot()); await idle();
  await prepareProjectForSave(page);
  await responseTo(() => clickProjectControl(page, 'Save'), '/api/project/save-as');
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  // Open a values-only saved project with a precise per-row waste override.
  const importedProject=JSON.parse(fs.readFileSync(info.project,'utf8'));importedProject.calculators.steel_board.inputs.CALCULATOR.L9=0.123456789012345;
  const activeEstimate=importedProject.estimates?.find(entry=>entry.id===importedProject.active_estimate_id);
  if(activeEstimate)activeEstimate.workspace.calculators.steel_board.inputs.CALCULATOR.L9=0.123456789012345;
  fs.writeFileSync(info.project,JSON.stringify(importedProject));await clickProjectControl(page,'Load');
  const review=page.getByRole('dialog');await expect(review.getByRole('heading')).toHaveText('Load this project?');await review.getByRole('button',{name:'Load Project',exact:true}).click();await expect(review).toBeHidden();await idle();
  const before = await snapshot(), savedProject = fs.readFileSync(info.project);assert.equal(before.calculators.steel_board.inputs.CALCULATOR.L9,0.123456789012345);
  fs.writeFileSync(path.join(output, 'before-downloads.cf.json'), savedProject);
  evidence.importedWasteRetained=0.123456789012345;
  await chooseCalculator(page,'Steel (spray)');await idle();
  await page.locator('#calculator-document-toggle').click();
  await expect(page.locator('#calculator-document-menu')).toBeVisible();
  await chooseCalculator(page,'Factor Calcs');await idle();
  await expect(page.locator('#calculator-title')).toHaveText('Factor Calcs');
  await expect(page.locator('#calculator-document-toggle')).toBeHidden();
  await expect(page.locator('#calculator-document-menu')).toBeHidden();
  await expect(page.locator('#calculator-document-toggle')).toHaveAttribute('aria-expanded','false');
  await expect(page.locator('#calculator-reset')).toBeVisible();
  await expect(page.locator('#calculator-recalculate')).toBeVisible();
  assert.deepEqual(await snapshot(),before,'Factor Calcs hides Document without changing calculator drafts or prices');
  evidence.factorCalcsDocumentHidden=true;
  for (const [id, title] of [['steel_vermiculite', 'Steel (spray)'], ['steel_board', 'Steel (board)'], ['ductwork', 'Duct']]) {
    await chooseCalculator(page, title); await idle();
    await expect(page.locator('#calculator-title')).toHaveText(title); await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy', 'false');
    if(id==='steel_board'){await page.locator('#calculator-pages').getByRole('button',{name:'SCHEDULE',exact:true}).click();await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy','false');await expect(page.locator('[data-calculator-cell="L9"]')).toBeVisible();assert.ok((await page.locator('.calculator-schedule-table').getByRole('columnheader').allTextContents()).includes('Waste (%)'));}
    const requestsBeforeMenu = calculatorRequests.length;
    const toggle = page.locator('#calculator-document-toggle'), menu = page.locator('#calculator-document-menu');
    await expect(page.locator('#calculator-toolbar-actions .calculator-tools')).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    await expect(toggle).toHaveText('Document'); await expect(toggle.locator('svg')).toBeVisible(); await expect(menu).toBeHidden();
    const icon=toggle.locator('.calculator-document-icon');await expect(icon).toBeVisible();assert.deepEqual(await icon.evaluate(image=>[image.getAttribute('src'),image.naturalWidth,image.naturalHeight]),['/icons/document.png',512,512]);
    assert.equal(await menu.locator('#calculator-template .download-format-icon').innerHTML(),await menu.locator('#calculator-excel .download-format-icon').innerHTML(),'Template shares the XLSX Schedule icon');
    await expect(page.locator('#calculator-reset')).toBeVisible(); await expect(page.locator('#calculator-recalculate')).toBeVisible();
    await toggle.focus(); await toggle.press('ArrowDown'); await expect(menu.locator('button').first()).toBeFocused();
    await page.keyboard.press('End'); await expect(menu.locator('button').last()).toBeFocused();
    await page.keyboard.press('ArrowDown'); await expect(menu.locator('button').first()).toBeFocused();
    await page.keyboard.press('ArrowUp'); await expect(menu.locator('button').last()).toBeFocused();
    await page.keyboard.press('Home'); await expect(menu.locator('button').first()).toBeFocused();
    await page.keyboard.press('Escape'); await expect(toggle).toBeFocused(); await expect(menu).toBeHidden();
    for (const width of evidence.viewports) {
      await page.setViewportSize({ width, height: 1000 }); await toggle.click();
      await expect(menu.getByRole('button')).toHaveCount(5);
      for (const [index, actionId] of actionIds.entries()) {
        const action = menu.locator(`#${actionId}`); await expect(action).toBeVisible(); await expect(action).toHaveAccessibleName(actionNames[index].replace("Steel Schedule", id === "ductwork" ? "Duct Schedule" : "Steel Schedule"));
        await expect(action.locator('span').last()).toHaveText(actionNames[index].replace("Steel Schedule", id === "ductwork" ? "Duct Schedule" : "Steel Schedule"));
        const metrics = await action.evaluate(button => { const icon = button.querySelector('.download-format-icon').getBoundingClientRect(), text = button.lastElementChild.getBoundingClientRect(), box = button.getBoundingClientRect(); return { iconRight: icon.right, textLeft: text.left, iconY: icon.y + icon.height / 2, textY: text.y + text.height / 2, left: box.left, right: box.right }; });
        assert.ok(metrics.iconRight < metrics.textLeft, `${title}/${width}: icon precedes the visible action name`);
        assert.ok(Math.abs(metrics.iconY - metrics.textY) < 1, `${title}/${width}: icon and text share their vertical centre`);
      }
      const bounds = await menu.boundingBox(); assert.ok(bounds.x >= -1 && bounds.x + bounds.width <= width + 1, `${title}/${width}: Document list stays within viewport`);
      await page.screenshot({ path: path.join(output, `${id}-${width}.png`) });
      await page.locator('#calculator-title').click(); await expect(menu).toBeHidden(); await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    }
    assert.equal(calculatorRequests.length, requestsBeforeMenu, `${title}: opening, navigating and dismissing Document never requests a calculation`);
    await page.setViewportSize({ width: 1440, height: 1000 });
    const downloads = [];
    for (const [actionId, suffix, magic] of [['calculator-excel', 'register.xlsx', 'PK'], ['calculator-pdf', 'report.pdf', '%PDF-'], ['calculator-summary-pdf', 'summary.pdf', '%PDF-'], ['calculator-template', 'template', 'PK']]) {
      await toggle.click();
      const projectSave = page.waitForResponse(reply => new URL(reply.url()).pathname === '/api/project/save' && reply.request().method() === 'POST');
      projectSave.catch(() => {});
      const file = await responseTo(() => page.locator(`#${actionId}`).click(), `/api/calculators/${id}/${suffix}`);
      assert.equal(file.saved, true); assert.equal(file.destination, 'project');
      const relative = path.relative(output, file.path); assert.ok(relative && !relative.startsWith('..') && !path.isAbsolute(relative), 'Generated file stays within the disposable fixture');
      const bytes = fs.readFileSync(file.path);
      assert.equal(bytes.subarray(0, magic.length).toString(), magic);
      if (suffix === 'report.pdf') {
        const heading = id === 'ductwork' ? 'DUCT SCHEDULE' : 'STEEL SCHEDULE';
        const check = spawnSync(process.env.CEASEFIRE_PYTHON || 'python', ['-c', String.raw`
import re
import sys
from pypdf import PdfReader

pages = PdfReader(sys.argv[1]).pages
first = ' '.join(pages[0].extract_text().split())
assert first.count(sys.argv[2]) == 1, first
assert re.search(r'Site Address.*? Date \d{2}/\d{2}/\d{4}', first), first
assert all(sys.argv[2] not in page.extract_text() for page in pages[1:])
`, file.path, heading], {cwd:root, windowsHide:true, encoding:'utf8'});
        assert.equal(check.status, 0, check.stderr);
      }
      const kind = { 'register.xlsx': 'register.xlsx', 'report.pdf': 'schedule.pdf', 'summary.pdf': 'product_summary.pdf', template: 'template.xlsx' }[suffix];
      expectedDocuments.push({ filename: path.basename(file.path), kind: `calculator.${id}.${kind}`, revision: 1, sequence: expectedDocuments.length + 1,
        sha256: hash(bytes), size: bytes.length, media_type: magic === 'PK' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf' });
      assert.equal((await projectSave).status(), 200);
      await expect.poll(() => page.evaluate(() => Boolean(window.CeasefireDownloads.hasPendingOperation() || window.CeasefireDocumentation.hasPendingOperation() || window.CeasefireProject.hasPendingOperation())), { timeout: 60000 }).toBe(false);
      await expect(page.locator('#project-save-state')).toHaveText('Saved project');
      await expect(menu).toBeHidden(); await idle(); downloads.push({ action: suffix, file: path.basename(file.path) });
      if (actionId === 'calculator-template') {
        await toggle.click();
        const chooser = page.waitForEvent('filechooser'); await page.locator('#calculator-import').click(); const selected = await chooser;
        const imported = page.waitForResponse(reply => new URL(reply.url()).pathname === `/api/calculators/${id}/import`, { timeout: 60000 });
        await selected.setFiles(file.path); assert.equal((await imported).status(), 200);
        const dialog = page.locator('#calculator-confirm-dialog'); await expect(dialog).toBeVisible(); await expect(dialog.locator('h2')).toHaveText('Replace the schedule draft?');
        await dialog.getByRole('button', { name: 'Keep editing', exact: true }).click(); await idle(); await expect(menu).toBeHidden();
      }
    }
    // Verify the rendered schedule palette and contrast in each appearance.
    await page.locator('#calculator-pages').getByRole('button',{name:'SCHEDULE',exact:true}).click();await idle();
    const themeChecks=[];
    for(const theme of themeIds) {
      await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
      for(const width of [1146,390]) {
        await page.setViewportSize({width,height:1000});
        const line=page.locator('.calculator-schedule-table td.calculator-line-number').first();await expect(line).toBeVisible();
        const styles=await line.evaluate(cell=>{const css=getComputedStyle(cell),box=cell.getBoundingClientRect(),adjacentCell=cell.nextElementSibling,adjacent=getComputedStyle(adjacentCell),visibleValue=getComputedStyle(adjacentCell.querySelector('input,select,textarea')||adjacentCell),textNode=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT).nextNode(),range=document.createRange();range.selectNodeContents(textNode);const ink=range.getBoundingClientRect();return{text:cell.textContent.trim(),foreground:css.color,background:css.backgroundColor,adjacentForeground:visibleValue.color,adjacentBackground:adjacent.backgroundColor,width:box.width,height:box.height,alignment:css.textAlign,inkWidth:ink.width,centreError:Math.abs(ink.x+ink.width/2-box.x-box.width/2)};});
        assert.match(styles.text,/^\d+$/);assert.equal(styles.foreground,styles.adjacentForeground);assert.equal(styles.background,styles.adjacentBackground);assert.ok(contrast(styles.foreground,styles.background)>=4.5);assert.ok(styles.width>0&&styles.height>0);
        assert.equal(styles.alignment,'center');assert.ok(styles.inkWidth>0&&styles.centreError<1,`${id}/${theme}/${width}: actual Line text is horizontally centred`);
        const lineHeading=await page.locator('.calculator-schedule-table thead th').filter({hasText:/^Line$/}).evaluate(cell=>({foreground:getComputedStyle(cell).color,background:getComputedStyle(cell).backgroundColor}));
        const adjacentHeading = await page.locator('.calculator-schedule-table thead th').filter({hasText:/^Line$/}).evaluate(cell => {
          const style = getComputedStyle(cell.nextElementSibling);
          return {foreground: style.color, background: style.backgroundColor};
        });
        assert.deepEqual(lineHeading, adjacentHeading);
        assert.ok(contrast(lineHeading.foreground, lineHeading.background) >= 4.5);
        const rowLabel = await page.locator('.calculator-schedule-table tbody .calculator-row-action').first().evaluate(cell => ({ foreground: getComputedStyle(cell).color, background: getComputedStyle(cell).backgroundColor }));
        assert.ok(contrast(rowLabel.foreground, rowLabel.background) >= 4.5, `${theme}/${width}: schedule row label remains readable`);
        const attachment=page.locator('#project-attachment-zone');await expect(attachment).toBeVisible();
        const colors=await attachment.evaluate(button=>{const css=getComputedStyle(button);return{foreground:css.color,background:css.backgroundColor,icon:getComputedStyle(button.querySelector('svg')).color};});
        assert.equal(colors.icon, colors.foreground);
        assert.ok(contrast(colors.foreground, colors.background) >= 4.5, `${theme}/${width}: project file action is legible`);
        await toggle.click();const action=menu.locator('#calculator-pdf');await expect(action).toBeVisible();
        const actionColours = await action.evaluate(button=>({foreground:getComputedStyle(button).color,background:getComputedStyle(button).backgroundColor}));
        assert.ok(contrast(actionColours.foreground, actionColours.background) >= 4.5, `${theme}/${width}: Document action remains readable in the selected palette`);
        await page.keyboard.press('Escape');themeChecks.push({theme,width,line:styles,projectFiles:colors});
        await page.screenshot({path:path.join(output,`${id}-${theme}-${width}-contrast.png`)});
      }
      await cycleTheme(page);
    }
    evidence.calculatorThemeChecks ||= [];evidence.calculatorThemeChecks.push({id,checks:themeChecks});
    assert.deepEqual(await snapshot(), before, `${title}: document access, generated files and cancelled import preserve all calculator drafts and prices`);
    evidence.calculators.push({ id, title, keyboard: true, outsideDismissal: true, menuRequestedCalculation: false, downloads, importTemplateCancelled: true });
  }
  const stored = JSON.parse(fs.readFileSync(info.project, 'utf8')), initial = JSON.parse(savedProject);
  assert.equal(initial.documentation.revision_count, 0);
  assert.equal(expectedDocuments.length, 12);
  const folder = path.join(output, initial.documentation.companion_folder);
  const manifestBytes = fs.readFileSync(path.join(folder, `${stored.documentation.manifest_sha256}.json`));
  const manifest = JSON.parse(manifestBytes);
  assert.deepEqual(Object.keys(manifest).sort(), ['project_id', 'revisions', 'version', 'workspace_revision']);
  assert.equal(manifest.project_id, initial.documentation.project_id); assert.equal(manifest.version, 1); assert.equal(manifest.workspace_revision, 12);
  assert.deepEqual(manifest.revisions.map(row => Object.fromEntries(Object.keys(expectedDocuments[0]).map(key => [key, row[key]]))), expectedDocuments,
    'Every frozen revision records the exact downloaded bytes, filename, kind and sequence');
  const unique = new Map(expectedDocuments.map(row => [row.sha256, row.size]));
  for (const [sha256, size] of unique) {
    const extension = expectedDocuments.find(row => row.sha256 === sha256).media_type === 'application/pdf' ? '.pdf' : '.xlsx';
    const blob = fs.readFileSync(path.join(folder, 'blobs', sha256 + extension));
    assert.equal(blob.length, size); assert.equal(hash(blob), sha256, 'Frozen document blobs retain the native download bytes');
  }
  const expectedProject = { ...initial, documentation: { ...initial.documentation, manifest_sha256: hash(manifestBytes), manifest_size: manifestBytes.length,
    revision_count: expectedDocuments.length, unique_bytes: [...unique.values()].reduce((sum, size) => sum + size, 0) } };
  assert.deepEqual(stored, expectedProject, 'Automatic Save changes only independently verified document-history metadata; all other saved project fields remain exact');
  assert.deepEqual(errors, []); assert.deepEqual(await page.evaluate(() => window.qaCsp), []);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ completed: true, ...evidence, errors, csp: [], draftsUnchanged: true, savedProjectMatchesAutomaticSave: true, verifiedFrozenRevisions: expectedDocuments.length }, null, 2));
  console.log(`PASS Document menus in all three workbook calculators: keyboard, dismissal, responsive rows, 12 real files and three cancelled template imports preserve drafts and prices; automatic Save persists exact frozen document history. Evidence: ${output}`);
})().catch(async error => { console.error(error); console.error(logs.slice(-5000)); if (page) await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {}); process.exitCode = 1;
}).finally(async () => { fs.writeFileSync(path.join(output, 'server.log'), logs); if (browser) await browser.close(); server.kill(); });
