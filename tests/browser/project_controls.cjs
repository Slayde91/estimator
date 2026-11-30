const {fillProjectDetails}=require('./project_actions.cjs');
const {themeColors, modernThemes}=require('./theme_navigation.cjs');
// Project navigation, native file picking and real attachment writes use only
// a disposable production server and its synthetic project folder.
const { chromium, expect } = require('@playwright/test');
const { spawn } = require('node:child_process');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', `project-controls-${Date.now()}`);
fs.mkdirSync(output, { recursive: true });
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const deferred = () => { let resolve; const promise = new Promise(yes => { resolve = yes; }); return { promise, resolve }; };
const assets = ['static/app.js','static/index.html','static/styles.css','static/theme.js','static/theme.css','static/laser.css','static/header-layout.css'];
const assetHashes = Object.fromEntries(assets.map(name => [name,sha256(fs.readFileSync(path.join(root,name)))]));
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname,'fixtures.py'),'--directory',output], { cwd:root, windowsHide:true });
let logs = '', browser, page, info;
server.stderr.on('data', chunk => { logs += chunk; });
const ready = new Promise((resolve,reject) => {
  let stdout = ''; const timer = setTimeout(() => reject(new Error(`Fixture startup timeout: ${logs}`)),120000);
  server.stdout.on('data', chunk => { stdout += chunk; if (stdout.includes('\n')) { clearTimeout(timer); try { resolve(JSON.parse(stdout.split('\n')[0])); } catch (error) { reject(error); } } });
  server.once('error',error => { clearTimeout(timer); reject(error); });
  server.once('exit',code => { clearTimeout(timer); reject(new Error(`Fixture exited ${code}: ${logs}`)); });
});
const errors = [], requests = [], evidence = {};
async function idle() {
  try {
    await page.waitForFunction(() => { const state = window.CeasefireDesktop?.status(); return state?.ready && !state.busy; });
  } catch (error) {
    const diagnostic = await page.evaluate(() => ({
      view:document.querySelector('.view:not([hidden])')?.id,
      desktop:window.CeasefireDesktop?.status(),
      busyElements:[...document.querySelectorAll('[aria-busy=true],dialog[open]')].map(el=>el.id||el.className),
      pending:Object.keys(window).filter(name => {
        if (!/^(?:Ceasefire|Classifire)/.test(name)) return false;
        const api = window[name];
        return api?.hasPendingOperation?.() || api?.isBusy?.() || (typeof api?.busy === 'function' && api.busy());
      })
    }));
    throw new Error('Estimator did not become idle: '+JSON.stringify(diagnostic),{cause:error});
  }
}
async function enter(name) {
  await page.locator('nav[aria-label="Main navigation"]').getByRole('button',{name,exact:true}).click();
  await expect(page.locator(`.nav-button[data-view="${name === 'Projects' ? 'projects' : {Home:'home',Estimates:'estimate',Calculators:'calculators',Takeoffs:'takeoffs',Libraries:'pricing',Help:'help'}[name]}"]`)).toHaveAttribute('aria-current','page');
}
async function snapshot() {
  return page.evaluate(() => ({
    details:window.CeasefireProject.details(), pricing:window.CeasefireProject.configuration(),
    calculators:window.CeasefireCalculators.projectSnapshot(), penetration:window.CeasefirePenetrations.projectSnapshot(),
    takeoffs:window.CeasefireTakeoffs.projectSnapshot(), dirty:window.CeasefireDesktop.status().dirty,
    saved:document.getElementById('project-save-state').textContent,
  }));
}
async function upload(action) {
  const pending = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project/attachment'); pending.catch(() => {});
  await action(); const response = await pending, result = await response.json();
  assert.equal(response.status(),200,JSON.stringify(result)); await idle(); return result;
}
async function drop(name,content,eventName = 'drop') {
  const transfer = await page.evaluateHandle(({name,content}) => {
    const data = new DataTransfer(); data.items.add(new File([content],name,{type:'text/plain'})); return data;
  },{name,content});
  try { await page.locator('#project-attachment-zone').dispatchEvent(eventName,{dataTransfer:transfer}); }
  finally { await transfer.dispose(); }
}
async function appearance(control) {
  return control.evaluate(element => {
    const style = getComputedStyle(element), box = element.getBoundingClientRect();
    return {color:style.color,background:style.backgroundColor,border:style.borderColor,outline:style.outlineStyle,outlineWidth:style.outlineWidth,outlineColor:style.outlineColor,focusColor:getComputedStyle(document.documentElement).getPropertyValue('--theme-focus').trim(),width:box.width,height:box.height,opacity:style.opacity,svgVisibility:getComputedStyle(element.querySelector('svg')).visibility};
  });
}
function contrast(a,b) {
  const luminance = rgb => {
    const values = rgb.match(/[\d.]+/g).slice(0,3).map(Number).map(value => value/255).map(value => value <= .04045 ? value/12.92 : ((value+.055)/1.055)**2.4);
    return .2126*values[0]+.7152*values[1]+.0722*values[2];
  };
  const x=luminance(a),y=luminance(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}

(async () => {
  info = await ready; assert.notEqual(info.port,8765);
  browser = await chromium.launch({headless:true});
  page = await browser.newPage({viewport:{width:1600,height:1000},deviceScaleFactor:1}); page.setDefaultTimeout(45000);
  page.on('pageerror',error => errors.push(error.message));
  page.on('request',request => { if (new URL(request.url()).pathname === '/api/project/attachment') requests.push(request.postDataJSON()); });
  await page.addInitScript(() => { window.qaCsp = []; document.addEventListener('securitypolicyviolation',event => window.qaCsp.push({directive:event.effectiveDirective,blocked:event.blockedURI})); });
  const response = await page.goto(`http://127.0.0.1:${info.port}/`);
  assert.ok(!response.headers()['content-security-policy'].includes('unsafe-inline')); await idle();
  for (const asset of assets) {
    const served = await page.request.get(`http://127.0.0.1:${info.port}/${asset === 'static/index.html' ? '' : path.basename(asset)}`);
    assert.equal(served.status(),200); assert.equal(sha256(await served.body()),assetHashes[asset]);
  }
  const tools = page.locator('#project-tools'), button = page.getByRole('button',{name:'Project files',exact:true});
  const description = page.locator('#project-attachment-status');
  await expect(tools).toBeHidden(); await expect(button).toBeVisible();
  const beforeThemes = await snapshot(), save = page.locator('#save-current-project');
  await page.getByRole('button',{name:'Settings',exact:true}).click(); await idle();
  evidence.appearance = [];
  await page.locator('#theme-toggle').click();
  for (const theme of ['ocean','ceasefire','midnight']) {
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    const palette = theme === 'ceasefire' ? {
      'theme-raised':'rgb(255, 255, 255)', accent:'rgb(17, 24, 39)', 'theme-button':'rgb(208, 0, 27)',
      'theme-button-hover':'rgb(243, 244, 246)', dragBorder:'rgb(107, 114, 128)'
    } : await themeColors(page, ['theme-raised','accent','theme-button','theme-button-hover']);
    for (const width of [1600,764,390,320]) {
      await page.setViewportSize({width,height:1000}); await page.mouse.move(1,1);
      await expect(button).toHaveCSS('background-color',palette['theme-raised']);
      await expect(button).toHaveCSS('color',palette.accent);
      await expect(save).toHaveCSS('background-color',palette['theme-button']);
      await expect(save).toHaveCSS('color','rgb(255, 255, 255)');
      const normal = await appearance(button), saveStyle = await appearance(save);
      assert.ok(contrast(normal.color,normal.background)>=4.5,'Project files keeps readable icon contrast');
      assert.equal(normal.width,width<=720?44:48); assert.equal(normal.height,normal.width);
      await button.hover(); await expect(button).toHaveCSS('background-color',palette['theme-button-hover']);
      const hover = await appearance(button); assert.ok(contrast(hover.color,hover.background)>=4.5);
      await page.mouse.move(1,1); await drop('appearance.txt','Not uploaded','dragenter');
      await expect(button).toHaveClass(/is-dragover/); await expect(button).toHaveCSS('background-color',palette['theme-button-hover']);
      await expect(button).toHaveCSS('border-color',palette.dragBorder || palette['theme-button-hover']); const drag = await appearance(button);
      await drop('appearance.txt','Not uploaded','dragleave'); await expect(button).not.toHaveClass(/is-dragover/);
      await save.focus(); await page.keyboard.press('Tab'); await expect(button).toBeFocused();
      const focus = await appearance(button); assert.equal(focus.outline,'solid'); assert.equal(focus.outlineWidth,'3px');
      assert.equal(await button.evaluate(element => element.matches(':focus-visible')),true);
      assert.match(focus.focusColor,/^#[a-f\d]{6}$/i);
      const themeFocus = 'rgb('+focus.focusColor.slice(1).match(/../g).map(value=>parseInt(value,16)).join(', ')+')';
      assert.equal(focus.outlineColor,themeFocus,'The button retains the active theme focus colour');
      const screenshot = path.join(output,`project-actions-${theme}-${width}.png`);
      await page.locator('#header-project-actions').screenshot({path:screenshot});
      evidence.appearance.push({theme,width,normal,hover,drag,focus,save:saveStyle,screenshot});
    }
    await page.locator('#theme-toggle').click();
  }
  for (const theme of modernThemes) {
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    const modern = await themeColors(page,['theme-button']);
    await expect(save).toHaveCSS('background-color',modern['theme-button']);
    await expect(button).toHaveCSS('height','42px');
    await page.locator('#theme-toggle').click();
  }
  for (const current of ['cyberpunk','cyberpunk-classifire','ocean']) {
    await expect(page.locator('html')).toHaveAttribute('data-theme',current);
    await page.locator('#theme-toggle').click();
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme','ceasefire');
  assert.deepEqual(await snapshot(),beforeThemes,'Theme and responsive checks retain all project drafts');
  assert.equal(requests.length,0,'Appearance and drag-enter checks never upload a file');
  evidence.navigation = [];
  for (const width of [1600,764,390]) {
    await page.setViewportSize({width,height:1000});
    for (const name of ['Projects','Home','Estimates','Calculators','Takeoffs','Libraries','Help']) {
      await enter(name); await idle();
      if (name === 'Projects') {
        await expect(tools).toBeHidden(); await expect(button).toBeVisible();
        await expect(button).toHaveAccessibleName('Project files'); await expect(button).toHaveAccessibleDescription('Files save beside the current project.');
        const geometry = await button.evaluate(element => {
          const button = element.getBoundingClientRect(), svg = element.querySelector('svg').getBoundingClientRect(), status = document.getElementById('project-attachment-status');
          return {width:button.width,height:button.height,text:element.textContent.trim(),svgWidth:svg.width,svgHeight:svg.height,slotWidth:element.parentElement.getBoundingClientRect().width,statusClip:getComputedStyle(status).clip,statusWidth:status.getBoundingClientRect().width,buttonRight:button.right,viewport:innerWidth,pageWidth:document.documentElement.scrollWidth};
        });
        const actionSize = width <= 720 ? 44 : 48;
        assert.equal(geometry.width,actionSize); assert.equal(geometry.height,actionSize); assert.equal(geometry.text,'');
        assert.equal(geometry.svgWidth,24); assert.equal(geometry.svgHeight,24); assert.equal(geometry.statusWidth,1);
        assert.equal(geometry.statusClip,'rect(0px, 0px, 0px, 0px)');
        assert.ok(geometry.buttonRight <= width); assert.ok(geometry.pageWidth <= width);
        if (width > 760) assert.equal(geometry.slotWidth,48,'The icon has no leftover dropzone column width');
        await page.screenshot({path:path.join(output,`projects-${width}.png`),fullPage:true});
        evidence.navigation.push({width,name,visible:true,geometry});
      } else {
        await expect(tools).toBeHidden(); await expect(button).toBeVisible();
        for (const name of ['New','Load','Save','Save As']) await expect(tools.getByRole('button',{name,exact:true})).toHaveCount(0);
        evidence.navigation.push({width,name,visible:false});
      }
    }
  }
  await page.setViewportSize({width:1440,height:1000}); await enter('Projects'); await idle();
  let choosers = 0; page.on('filechooser',() => { choosers++; });
  const beforeUnsaved = await snapshot();
  await button.click(); await expect(page.getByRole('alert')).toContainText('There is no saved project.');
  assert.equal(choosers,0); assert.equal(requests.length,0);
  await drop('unsaved.txt','Must not be written');
  await expect(description).toContainText('Please click "Save"'); assert.equal(requests.length,0);
  assert.deepEqual(await snapshot(),beforeUnsaved); assert.equal(fs.existsSync(path.join(output,'unsaved.txt')),false);
  evidence.unsaved = {pickerBlocked:true,dropBlocked:true,noRequests:true,draftsPreserved:true};

  await enter('Estimates'); await fillProjectDetails(page,{client:'Disposable project controls client','site-address':'1 Synthetic Controls Street'});
   await enter('Projects'); await idle();
  const saving = page.waitForResponse(response => new URL(response.url()).pathname === '/api/project/save-as'); saving.catch(() => {});
  await page.locator('#header-project-actions').getByRole('button',{name:'Save',exact:true}).click();
  const savedReply = await saving; assert.equal(savedReply.status(),200,await savedReply.text()); await idle();
  await expect(page.locator('#project-save-state')).toHaveText('Saved project');
  const projectBytes = fs.readFileSync(info.project), beforeFiles = await snapshot(); assert.equal(beforeFiles.dirty,false);
  const chosenContent = 'SYNTHETIC NATIVE PICKER FILE\n';
  const picked = await upload(async () => {
    const chooser = page.waitForEvent('filechooser'); await button.click();
    await (await chooser).setFiles({name:'picked.txt',mimeType:'text/plain',buffer:Buffer.from(chosenContent)});
  });
  assert.equal(choosers,1); assert.equal(picked.filename,'picked.txt');
  assert.equal(fs.readFileSync(path.join(output,'picked.txt'),'utf8'),chosenContent);
  await expect(button).toHaveAccessibleDescription(/1 file saved.*picked\.txt/);
  const droppedContent = 'SYNTHETIC DATA TRANSFER FILE\n';
  await drop('picked.txt',droppedContent,'dragenter'); await expect(button).toHaveClass(/is-dragover/);
  const dropped = await upload(() => drop('picked.txt',droppedContent));
  assert.equal(dropped.filename,'picked (1).txt'); await expect(button).not.toHaveClass(/is-dragover/);
  assert.equal(fs.readFileSync(path.join(output,'picked.txt'),'utf8'),chosenContent);
  assert.equal(fs.readFileSync(path.join(output,'picked (1).txt'),'utf8'),droppedContent);
  assert.deepEqual(await snapshot(),beforeFiles); assert.deepEqual(fs.readFileSync(info.project),projectBytes);
  evidence.uploads = {nativePicker:true,nativeInputMultiple:await page.locator('#project-attachment-input').evaluate(element => element.multiple),drop:true,collisionPreserved:true,files:[picked.filename,dropped.filename],projectUnchanged:true,draftsAndPricingPreserved:true,dirty:false};

  const entered = deferred(), release = deferred();
  await page.route('**/api/project/attachment',async route => { entered.resolve(); await release.promise; const response = await route.fetch(); await route.fulfill({response}); });
  await page.mouse.move(1,1);
  const heldUpload = upload(() => drop('held.txt','SYNTHETIC HELD FILE\n')); heldUpload.catch(() => {}); await entered.promise;
  await expect(button).toBeDisabled(); await expect(button).toHaveAttribute('aria-busy','true');
  await expect(button).toHaveCSS('background-color','rgb(255, 255, 255)');
  await expect(button).toHaveCSS('opacity','0.65'); await expect(button.locator('svg')).toHaveCSS('visibility','hidden');
  await expect(page.locator('#project-attachment-input')).toBeDisabled();
  await expect(description).toHaveText('Saving 1 of 1: held.txt');
  const heldCount = requests.length; await drop('ignored.txt','Must not be written','dragover'); await expect(button).not.toHaveClass(/is-dragover/);
  await drop('ignored.txt','Must not be written'); assert.equal(requests.length,heldCount);
  await enter('Home'); await expect(tools).toBeHidden(); release.resolve(); const held = await heldUpload;
  await page.unroute('**/api/project/attachment');
  assert.equal(held.filename,'held.txt'); assert.equal(fs.existsSync(path.join(output,'ignored.txt')),false);
  await expect(page.locator('#app-message')).toBeVisible(); await expect(page.locator('#app-message')).toContainText('1 file saved');
  assert.deepEqual(await snapshot(),beforeFiles); assert.deepEqual(fs.readFileSync(info.project),projectBytes);
  evidence.busy = {progressAnnounced:true,disabledPickerAndInput:true,secondDropIgnored:true,completionVisibleOutsideProjects:true,draftsPreserved:true};

  await enter('Projects'); await idle();
  const rejected = deferred(), rejectNow = deferred();
  await page.route('**/api/project/attachment',async route => { rejected.resolve(); await rejectNow.promise; await route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Synthetic fixture folder is read only.'})}); });
  await drop('rejected.txt','Must not be written'); await rejected.promise;
  await enter('Home'); rejectNow.resolve(); await expect(page.getByRole('alert')).toContainText('Project files were not saved. Synthetic fixture folder is read only.');
  await idle(); await page.unroute('**/api/project/attachment'); await expect(tools).toBeHidden();
  await enter('Projects'); await idle(); await expect(button).toBeEnabled();
  await expect(button).toHaveAccessibleDescription('Project files were not saved. Synthetic fixture folder is read only.');
  assert.equal(fs.existsSync(path.join(output,'rejected.txt')),false); assert.deepEqual(await snapshot(),beforeFiles);
  assert.deepEqual(fs.readFileSync(info.project),projectBytes);
  evidence.error = {visibleAlertOutsideProjects:true,statusDescriptionRetained:true,retryEnabled:true,noFileWritten:true,draftsPreserved:true};
  await page.screenshot({path:path.join(output,'upload-error-projects.png'),fullPage:true});
  assert.ok(requests.every(request => Object.keys(request).sort().join(',') === 'content_base64,filename,project_token' && typeof request.project_token === 'string' && request.project_token.length > 0));
  assert.deepEqual(errors,[]); assert.deepEqual(await page.evaluate(() => window.qaCsp),[]);
  for (const asset of assets) assert.equal(sha256(fs.readFileSync(path.join(root,asset))),assetHashes[asset],'Source assets stayed fixed for the complete browser journey');
  const result = {passed:true,port:info.port,disposable:true,assetHashes,checks:evidence,consoleErrors:errors,cspViolations:[],limits:['Synthetic fixture folder only; no live application or existing project touched.','Failure response is controlled to verify error accessibility; successful uploads use the real production endpoint.']};
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify(result,null,2)); console.log(JSON.stringify({passed:true,output,port:info.port}));
})().catch(async error => {
  console.error(error); fs.writeFileSync(path.join(output,'failure.txt'),`${error.stack}\n${logs}`);
  if (page) await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(() => {}); process.exitCode = 1;
}).finally(async () => { if (browser) await browser.close(); server.kill(); });
