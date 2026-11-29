const { referenceExport } = require('./reference_export.cjs');
const { cycleTheme, themeIds } = require('./theme_navigation.cjs');
// Native Technical Library documents and contrast against disposable evidence only.
const {chromium, expect} = require('@playwright/test');
const {chooseLibrary} = require('./section_navigation.cjs');
const {chooseCalculator} = require('./calculator_actions.cjs');
const {clickProjectControl, prepareProjectForSave } = require('./project_actions.cjs');
const {spawn, spawnSync} = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..'), output = path.join(root, '.runtime/browser-qa', `technical-item-documents-${Date.now()}`);
fs.mkdirSync(output, {recursive:true});
const python = process.env.CEASEFIRE_PYTHON || 'python', fixture = path.join(__dirname, 'technical_item_fixture.py');
const server = spawn(python, ['-B', fixture, '--directory', output], {cwd:root, windowsHide:true});
let logs='', browser, page, releaseHeld;
server.stderr.on('data',value=>{logs+=value;});
const ready = new Promise((resolve,reject)=>{
  let data=''; const timer=setTimeout(()=>reject(new Error(`Fixture timeout: ${logs}`)),120000);
  server.stdout.on('data',value=>{data+=value;if(data.includes('\n')){clearTimeout(timer);resolve(JSON.parse(data.split('\n')[0]));}});
  server.once('error',reject);server.once('exit',code=>{clearTimeout(timer);reject(new Error(`Fixture exited ${code}: ${logs}`));});
});
const errors=[], csp=[], layouts=[], scheduleContrast=[], checks=[];
const themes = themeIds;
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function inventory(folder){const result={};for(const entry of fs.readdirSync(folder,{withFileTypes:true})){const file=path.join(folder,entry.name);if(entry.isDirectory())for(const [name,value] of Object.entries(inventory(file)))result[`${entry.name}/${name}`]=value;else result[entry.name]=hash(file);}return result;}
function database(file){const child=spawnSync(python,['-B',fixture,'--snapshot-database',file],{cwd:root,encoding:'utf8',windowsHide:true});assert.equal(child.status,0,child.stderr);return JSON.parse(child.stdout);}
async function idle(){await page.waitForFunction(()=>{const status=window.CeasefireDesktop?.status();return status?.ready&&!status.busy;});}
async function snapshot(){await idle();return page.evaluate(()=>({calculators:window.CeasefireCalculators.projectSnapshot(),penetration:window.CeasefirePenetrations.projectSnapshot(),pricing:window.CeasefireProject.configuration(),details:window.CeasefireProject.details()}));}
async function contrast(selector){return page.locator(selector).first().evaluate(element=>{
  const rgb=value=>(value.match(/[\d.]+/g)||[]).slice(0,3).map(Number);
  let surface=element;while(surface&&getComputedStyle(surface).backgroundColor==='rgba(0, 0, 0, 0)')surface=surface.parentElement;
  const style=getComputedStyle(element), background=getComputedStyle(surface||document.body).backgroundColor;
  const luminance=value=>rgb(value).map(c=>{c/=255;return c<=.04045?c/12.92:((c+.055)/1.055)**2.4;}).reduce((sum,c,i)=>sum+c*[.2126,.7152,.0722][i],0);
  const a=luminance(style.color),b=luminance(background);return {color:style.color,background,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
});}
async function exported(extension){
  const target=path.join(output,`technical-item.${extension}`);
  await page.locator('.library-document-menu').getByRole('button',{name:'Document',exact:true}).click();
  await referenceExport(page,{extension,endpoint:`/api/technical/item.${extension}`,target,
    action:()=>page.locator(`#technical-item-document-actions .${extension==='pdf'?'pdf':'excel'}-button`).click()});
  return target;
}
async function verifyPreview(page) {
  await chooseLibrary(page, 'technical');
  await page.locator('[data-library-record="boss-preview"]').click();
  const detail = page.locator('[data-library-detail="technical"]');
  const figure = detail.locator('figure.library-image').first();
  const preview = figure.locator('img');
  await expect(preview).toBeVisible();
  await expect.poll(() => preview.evaluate(image => image.complete && image.naturalWidth > 0)).toBe(true);
  const dimensions = await preview.evaluate(image => [image.naturalWidth, image.naturalHeight]);
  assert.ok(dimensions[0] < 1280 && dimensions[1] < 720, 'Only a reduced rendition of the original is shown');
  const manufacturer = figure.getByRole('link', {name: 'Contact the manufacturer for further information'});
  await expect(manufacturer).toHaveAttribute('href', 'https://bossfire.com/contact-us/');
  await expect(figure.getByRole('link')).toHaveCount(1);
  await expect(figure.locator('[download],button')).toHaveCount(0);
  const downloads = [], popups = [];
  const onDownload = download => downloads.push(download.suggestedFilename());
  const onPopup = popup => popups.push(popup.url());
  page.on('download', onDownload);
  page.on('popup', onPopup);
  try {
    await preview.click();
    await preview.click({button: 'middle'});
    assert.equal(await preview.evaluate(image => image.draggable), false);
    assert.equal(await preview.evaluate(image => image.dispatchEvent(
      new DragEvent('dragstart', {bubbles: true, cancelable: true})
    )), false);
    assert.equal(await preview.evaluate(image => image.dispatchEvent(
      new MouseEvent('contextmenu', {bubbles: true, cancelable: true, button: 2})
    )), false, 'Right-click on the preview suppresses the image actions');
    await expect(detail).toBeVisible();
    assert.deepEqual(downloads, []);
    assert.deepEqual(popups, []);
  } finally {
    page.off('download', onDownload);
    page.off('popup', onPopup);
  }
  await figure.screenshot({path: path.join(output, 'technical-preview.png')});
  const previewUrl = await preview.evaluate(image => image.currentSrc);
  const standalone = await page.context().newPage();
  const firestopping = await page.context().newPage();
  try {
    const direct = await standalone.goto(previewUrl);
    assert.equal(direct.status(), 403, 'A standalone tab cannot open the embedded preview');
    for (const route of ['images', 'replicas']) {
      const raw = await standalone.request.get(new URL(`/api/libraries/${route}/technical-diagram`, previewUrl).href);
      assert.ok([403, 404].includes(raw.status()), `Private original ${route} unexpected status ${raw.status()}`);
    }
    await firestopping.goto(new URL('/', previewUrl).href);
    await firestopping.waitForFunction(() => window.CeasefireDesktop?.status().ready);
    await chooseLibrary(firestopping, 'penetration');
    await firestopping.locator('[data-library-record="pkb-001"]').click();
    const sharedGallery = firestopping.locator('[data-library-detail="penetration"] figure.library-image').first();
    const shared = sharedGallery.locator('img');
    await expect.poll(() => shared.evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(sharedGallery.locator('a:has(img), [download]')).toHaveCount(0);
    const sharedPreview = await shared.evaluate(img => img.currentSrc);
    assert.equal(new URL(sharedPreview).pathname, '/api/libraries/images/diagram-a/preview');
    for (const path of ['images/diagram-a', 'replicas/diagram-a', 'images/diagram-a/thumbnail',
                        'images/diagram-a/preview', 'penetration/pkb-001/image', 'penetration/pkb-001/thumbnail']) {
      const response = await standalone.goto(new URL('/api/libraries/' + path, sharedPreview).href);
      assert.ok([403, 404].includes(response.status()), `Standalone shared illustration at ${path}`);
    }
  } finally {
    await firestopping.close();
    await standalone.close();
  }
  checks.push('embedded illustration, manufacturer link, no standalone viewing or image download');
}
(async()=>{
  const info=await ready;assert.notEqual(info.port,8765);
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext({viewport:{width:1146,height:900},reducedMotion:'reduce'});
  page=await context.newPage();
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>document.addEventListener('securitypolicyviolation',e=>{window.__technicalCsp??=[];window.__technicalCsp.push({directive:e.violatedDirective,blocked:e.blockedURI});}));
  await page.goto(`http://127.0.0.1:${info.port}/`); await prepareProjectForSave(page);await idle();
  await page.evaluate(()=>window.CeasefirePenetrations.completeProjectSnapshot());
  await chooseLibrary(page,'technical');
  await expect(page.locator('[data-library-record="report-a-v1"]')).toBeVisible();
  const previewPage = await context.newPage();
  try {
    await previewPage.goto(page.url());
    await verifyPreview(previewPage);
  } finally {
    await previewPage.close();
  }
  const saved=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/project/save-as');
  await clickProjectControl(page,'Save');assert.equal((await saved).status(),200);await idle();
  const projectHash=hash(info.project), libraryBefore=inventory(info.library), databaseAtSave=database(info.database), before=await snapshot();
  await page.locator('[data-library-record="report-a-v1"]').click();
  const detail=page.locator('[data-library-detail="technical"]');await expect(detail).toBeVisible();
  const databaseBefore=database(info.database);
  assert.deepEqual(databaseBefore,{...databaseAtSave,technical_library_public_ids:[]},'Opening this native-ID fixture initializes an empty registry and preserves all existing data');
  const toggle=detail.getByRole('button',{name:'Document',exact:true}), menu=detail.locator('#technical-item-document-actions');
  const toolbar=detail.getByRole('navigation',{name:'Library record navigation'});
  await expect(toolbar.getByRole('button',{name:'Document',exact:true})).toBeVisible();
  await expect(toolbar.getByRole('button',{name:'Edit',exact:true})).toHaveCount(0);
  await expect(toolbar.getByRole('button',{name:'Link Library Item',exact:true})).toBeVisible();
  assert.equal(await toggle.evaluate(button=>button.parentElement.previousElementSibling.hasAttribute('data-library-add')),true);
  assert.equal(await toggle.locator('img').getAttribute('src'),'/icons/document.png');
  const pdf=await exported('pdf'),xlsx=await exported('xlsx');
  const inspection=spawnSync(python,['-B',fixture,'--inspect',pdf,xlsx],{cwd:root,encoding:'utf8',windowsHide:true});assert.equal(inspection.status,0,inspection.stderr);const artifacts=JSON.parse(inspection.stdout);checks.push('actual PDF/XLSX contents, CLASSIFIRE PDF header and hyperlinks');
  if (process.argv.includes('--media-only')) {
    assert.deepEqual(errors, []);
    assert.deepEqual(await page.evaluate(() => window.__technicalCsp || []), []);
    fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({passed:true,checks,artifacts}, null, 2));
    console.log(`PASS Technical Library preview and branded document exports. Evidence: ${output}`);
    return;
  }
  await toggle.focus();await toggle.press('ArrowDown');await expect(menu.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('End');await expect(menu.getByRole('button').last()).toBeFocused();
  await page.keyboard.press('Home');await expect(menu.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Escape');await expect(toggle).toBeFocused();await expect(menu).toBeHidden();checks.push('keyboard menu');
  for(const theme of themes){
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    for(const width of [1146,390]){
      await page.setViewportSize({width,height:900});await toggle.click();await expect(menu.getByRole('button')).toHaveCount(2);
      assert.equal((await toggle.boundingBox()).height,42,'Document matches the 42px toolbar controls');
      const geometry=await menu.evaluate(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width,overflow:document.documentElement.scrollWidth-innerWidth};});
      assert.ok(geometry.left>=0&&geometry.right<=width+1,'Technical Document menu fits viewport');assert.ok(geometry.overflow<=1,'Technical details never overflow viewport');
      await page.screenshot({path:path.join(output,`technical-menu-${theme}-${width}.png`)});
      await detail.locator('.library-record-fields dt').last().click();await expect(menu).toBeHidden();
      await expect(detail.locator('.library-related-record .helper')).toHaveCount(0);
      await expect(detail.locator('.library-record-notice')).toHaveText('Synthetic evidence only; retain every source condition.');
      await expect(detail.locator('.library-source')).toHaveCount(0);
      const values={};for(const selector of ['.library-related-record .library-record-link','.library-record-notice','.library-image figcaption']){
        values[selector]=await contrast(selector);assert.ok(values[selector].ratio>=4.5,`${theme} ${selector} contrast ${values[selector].ratio}`);
      }
      assert.equal(await detail.locator('.library-image img').first().evaluate(e=>getComputedStyle(e).filter),'none','Retained diagram pixels are not theme tinted');
      await detail.locator('.library-related-record').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,`technical-source-${theme}-${width}.png`)});
      layouts.push({theme,width,geometry,contrast:values});
    }
    await cycleTheme(page);
  }
  await page.setViewportSize({width:1146,height:900});await toggle.scrollIntoViewIfNeeded();
  let started;const observed=new Promise(resolve=>{started=resolve;});
  await page.route('**/api/technical/item.pdf',async route=>{started(JSON.parse(route.request().postData()));await new Promise(resolve=>{releaseHeld=resolve;});await route.continue();});
  await toggle.click();await menu.getByRole('button').first().click();const captured=await observed;assert.equal(captured.id,'report-a-v1');await expect(toggle).toBeDisabled();
  await detail.getByRole('button',{name:'Back to results',exact:true}).click();await page.locator('[data-library-record="report-a-v2"]').click();
  const nextItem = await (await page.request.get(`http://127.0.0.1:${info.port}/api/libraries/technical/report-a-v2`)).json();
  assert.equal(nextItem.id,'report-a-v2');assert.equal(nextItem.source_code,nextItem.id);
  await expect(detail.locator('h3')).toHaveText(nextItem.source_code);
  const displayedField = label => detail.locator('.library-record-field').filter({has:page.getByText(label,{exact:true})}).locator('dd');
  await expect(displayedField('ID')).toHaveText(nextItem.source_code);
  await expect(displayedField('System Products')).toHaveText('Separate second item');await expect(toggle).toBeDisabled();
  const completed=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/technical/item.pdf');releaseHeld();releaseHeld=null;assert.equal((await completed).status(),200);
  await expect(toggle).toBeEnabled();await expect(page.locator('#technical-library-workspace>.message')).toBeHidden();await page.unroute('**/api/technical/item.pdf');checks.push('held export retains captured id and does not clobber newer item');
  await chooseLibrary(page,'penetration');await page.locator('[data-library-record="pkb-001"]').click();
  const fireDetail=page.locator('[data-library-detail="penetration"]');await expect(fireDetail).toBeVisible();
  for(const theme of themes){
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    const add=fireDetail.getByRole('button',{name:'Add to Schedule',exact:true});
    await add.scrollIntoViewIfNeeded();const box=await add.boundingBox();assert.equal(box.width,42);assert.equal(box.height,42);
    await page.mouse.move(0,0);
    const palette=await add.evaluate(element=>{
      const style=getComputedStyle(element);
      const token=document.createElement('span');
      token.style.cssText='background-color:var(--theme-button);color:var(--theme-on-button)';
      element.append(token);
      const expectedBackground=getComputedStyle(token).backgroundColor, expectedColor=getComputedStyle(token).color;
      token.remove();
      return {background:style.backgroundColor,border:style.borderTopColor,color:style.color,
        icon:getComputedStyle(element.querySelector('img')).filter,expectedBackground,expectedColor};
    });
    const expected = theme==='ceasefire' ? {background:'rgb(173, 0, 29)',border:'rgb(255, 255, 255)',color:'rgb(255, 255, 255)'} :
      {background:palette.expectedBackground,border:palette.expectedBackground,color:palette.expectedColor};
    assert.deepEqual({background:palette.background,border:palette.border,color:palette.color},expected,`${theme} Library transfer palette`);
    assert.equal(palette.icon,'brightness(0) invert(1)',`${theme} transfer artwork uses the white icon filter`);
    const colors=await contrast('[data-library-detail="penetration"] .library-add-transfer');assert.ok(colors.ratio>=4.5,`${theme} library schedule control contrast`);
    scheduleContrast.push({theme,control:'library',...colors});
    await page.screenshot({path:path.join(output,`firestopping-library-${theme}.png`)});await cycleTheme(page);
  }
  await chooseCalculator(page,'Firestopping');await expect(page.locator('#penetration-add-to-schedule')).toBeVisible();
  for(const theme of themes){
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    const add=page.locator('#penetration-add-to-schedule');await add.scrollIntoViewIfNeeded();const box=await add.boundingBox();assert.equal(box.width,42);assert.equal(box.height,42);
    const colors=await contrast('#penetration-add-to-schedule');assert.ok(colors.ratio>=4.5,`${theme} composer schedule control contrast`);
    const source=await contrast('#penetration-diagram-heading');assert.ok(source.ratio>=4.5,`${theme} Source diagram text contrast`);
    scheduleContrast.push({theme,control:'composer',...colors},{theme,control:'source diagram',...source});
    await page.locator('#penetration-diagram').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(output,`firestopping-diagram-${theme}.png`)});
    if(theme==='ceasefire'){
      const settings=page.locator('#penetration-settings');await settings.click();await expect(settings).toHaveAttribute('aria-selected','true');
      const gear=await contrast('#penetration-settings .gear-symbol');assert.ok(gear.ratio>=4.5,`${theme} active Settings gear contrast ${gear.ratio}`);
      scheduleContrast.push({theme,control:'active Settings gear',...gear});await page.screenshot({path:path.join(output,`firestopping-settings-${theme}.png`)});
      await page.locator('#penetration-input-groups [role="tab"]').first().click();await expect(settings).toHaveAttribute('aria-selected','false');
    }
    await cycleTheme(page);
  }
  checks.push('library and composer schedule/source contrast in all themes');
  assert.deepEqual(await snapshot(),before,'Exports and menu access preserve calculator/composer/pricing/project drafts');
  assert.equal(hash(info.project),projectHash,'Exports do not rewrite saved project');assert.deepEqual(inventory(info.library),libraryBefore,'Canonical library bytes preserved');assert.deepEqual(database(info.database),databaseBefore,'Read-only documents preserve logical database including preferences');
  csp.push(...await page.evaluate(()=>window.__technicalCsp||[]));assert.deepEqual(errors,[]);assert.deepEqual(csp,[]);checks.push('drafts saved project library and database preserved');
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,checks,layouts,scheduleContrast,artifacts,projectHash,libraryBefore,databasePreserved:true,errors,csp},null,2));
  console.log(`PASS Technical Item Details PDF/XLSX, report links/source pixels, guarded native menu and responsive layouts, library/composer contrast across all themes and protected fixture state. Evidence: ${output}`);
})().catch(async error=>{console.error(error);console.error(logs.slice(-4000));if(page)await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({checks,layouts,errors,csp,error:String(error)},null,2));process.exitCode=1;})
.finally(async()=>{releaseHeld?.();fs.writeFileSync(path.join(output,'server.log'),logs);if(browser)await browser.close();server.kill();});
