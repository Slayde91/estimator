const { referenceFixtureArgs, verifyWorkstationCatalogue } = require('./reference_fixture.cjs');
const {fillProjectDetails}=require('./project_actions.cjs');
// Real rendered language switching uses only a disposable, isolated fixture.
const {chromium,expect}=require('@playwright/test');
const {openProjectSection}=require('./project_actions.cjs');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chooseTakeoff}=require('./section_navigation.cjs');
const {openCertificateEditor}=require('./certification_generation.cjs');
const root=path.resolve(__dirname,'../..'),output=path.join(root,'.runtime/browser-qa',`languages-${Date.now()}`);
fs.mkdirSync(output,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'fixtures.py'),'--directory',output,...referenceFixtureArgs()],{cwd:root,windowsHide:true});
let logs='',browser,page;server.stderr.on('data',v=>logs+=v);
const ready=new Promise((resolve,reject)=>{let data='';const timer=setTimeout(()=>reject(Error(logs||'Fixture timeout')),120000);server.stdout.on('data',v=>{data+=v;if(data.includes('\n')){clearTimeout(timer);resolve(JSON.parse(data.split('\n')[0]));}});server.once('error',reject);server.once('exit',code=>{clearTimeout(timer);reject(Error(`Fixture exited ${code}`));});});
const errors=[],evidence={languages:[],requests:[]};
async function idle(){await page.waitForFunction(()=>{const s=window.CeasefireDesktop?.status();return s?.ready&&!s.busy;});}
async function settings(){await page.locator('nav [data-view="settings"]').click();await expect(page.locator('#view-settings')).toBeVisible();}
async function chooseLanguage(locale){
 await page.locator('#application-language-toggle').click();await expect(page.locator('#application-language-menu')).toBeVisible();
 await page.locator(`#application-language-menu [data-language-code="${locale}"]`).click();
 await expect(page.locator('#application-language-menu')).toBeHidden();await expect(page.locator('#application-language')).toHaveValue(locale);
 await expect(page.locator(`#application-language-menu [data-language-code="${locale}"]`)).toHaveAttribute('aria-checked','true');
}
async function snapshot(){await idle();return page.evaluate(()=>({project:window.CeasefireProject.configuration(),calculators:window.CeasefireCalculators.projectSnapshot(),penetrations:window.CeasefirePenetrations.projectSnapshot(),takeoffs:window.CeasefireTakeoffs.projectSnapshot(),inputs:[...document.querySelectorAll('#main-estimate-form input,#main-estimate-form select,#main-estimate-form textarea')].map(el=>[el.id,el.type,el.value,el.checked]),totals:[...document.querySelectorAll('[id^="sum-"]')].map(el=>[el.id,el.textContent])}));}
(async()=>{
 const fixture=await ready;assert.notEqual(fixture.port,8765);await verifyWorkstationCatalogue(fixture);evidence.port=fixture.port;
 browser=await chromium.launch({headless:true});page=await browser.newPage({viewport:{width:1366,height:1000}});
 page.on('pageerror',e=>errors.push(String(e)));page.on('request',r=>{if(!['GET','HEAD'].includes(r.method()))evidence.requests.push({method:r.method(),url:r.url()});});
 await page.goto(`http://127.0.0.1:${fixture.port}/`);await idle();
 await expect(page.locator('#view-home').getByRole('heading',{name:'Dashboards',exact:true,level:1})).toBeVisible();
 await page.evaluate(async()=>{await window.CeasefireCalculators.completeProjectSnapshot();await window.CeasefirePenetrations.completeProjectSnapshot();});
 await chooseTakeoff(page,'Steel');await idle();
 await page.locator('nav [data-view="estimate"]').click();await idle();
 await expect(page.locator('#project-no')).toHaveAttribute('readonly','');await fillProjectDetails(page,{'client':'Home'});await fillProjectDetails(page,{'site-address':'原始ข้อมูล العربية हिन्दी <literal>'});await page.locator('#site-address').evaluate(el=>el.blur());await idle();
 // Use a real priced board and crew so the translated table contains both
 // material and labour, while the five unused tasks have no costs.
 await page.evaluate(async()=>{
  const fire=window.CeasefirePenetrations;
  const prepared=await fire.prepareProject(await fire.completeProjectSnapshot());
  const firstOption=column=>prepared.definition.row_fields.find(field=>field.column===column).options[0];
  prepared.draft.rows=[{id:'language-task',inputs:{O:2,W:firstOption('W'),X:firstOption('X'),AW:600,AX:450,AY:1,AH:0.25}}];
  fire.applyProject(prepared);
  if(!await fire.openSchedule())throw new Error('Could not calculate the language test schedule.');
 });
 const baseline=await snapshot();
 await openProjectSection(page,'certification');
 await expect(page.locator('#certification-board')).toHaveCount(0);await expect(page.locator('#certification-editor')).toBeVisible();
 assert.equal(await page.evaluate(()=>window.CeasefireProject.hasCreatedProject()),false);
 const certificateWrites=()=>evidence.requests.filter(item=>/^\/api\/certifications(?:$|\/[^/]+\/revisions$)/.test(new URL(item.url).pathname)).length;
 const beforeCompose=certificateWrites();
 await openCertificateEditor(page);
 assert.equal(certificateWrites(),beforeCompose,'Opening an unfiled composition creates no certificate or revision');
 assert.equal(await page.evaluate(()=>window.CeasefireProject.hasCreatedProject()),false);
 await expect(page.locator('#certification-client')).toBeEnabled();
 await page.locator('#certification-client').fill('Original client বাংলা اردو <literal>');
 await page.locator('#certification-fire_resistance_level').fill('-/120/120');
 await settings();
 const toggle=page.locator('#application-language-toggle'),menu=page.locator('#application-language-menu');
 await expect(toggle.locator('svg')).toHaveCount(1);await expect(toggle).toHaveAttribute('aria-haspopup','menu');
 assert.deepEqual(await menu.locator('[role="menuitemradio"]').allTextContents(),['English','普通话','हिन्दी','Español','العربية الفصحى','ไทย','한국어','Tagalog','Tiếng Việt','Français','বাংলা','اردو']);
 await toggle.focus();await toggle.press('ArrowDown');await expect(menu.locator('[data-language-code="en"]')).toBeFocused();
 await page.screenshot({path:path.join(output,'globe-language-menu.png')});
 await page.keyboard.press('End');await expect(menu.locator('[data-language-code="ur"]')).toBeFocused();
 await page.keyboard.press('Home');await expect(menu.locator('[data-language-code="en"]')).toBeFocused();
 await page.keyboard.press('ArrowUp');await expect(menu.locator('[data-language-code="ur"]')).toBeFocused();
 await page.keyboard.press('Escape');await expect(menu).toBeHidden();await expect(toggle).toBeFocused();
 await toggle.press('ArrowDown');await page.keyboard.press('End');await page.keyboard.press('Enter');
 await expect(page.locator('#application-language')).toHaveValue('ur');await expect(toggle).toBeFocused();await expect(page.locator('#application-language-code')).toHaveText('UR');
 await toggle.click();await page.locator('#language-heading').click();await expect(menu).toBeHidden();
 await page.locator('#application-language').selectOption('en');await expect(page.locator('#application-language-code')).toHaveText('EN');
 evidence.menu={keyboardWrap:true,homeEnd:true,escapeFocus:true,enterSelect:true,outsideDismissal:true,nativeSelectCompatibility:true,nativeLanguageNames:true};
 const languages=[['en','Language','Settings'],['zh-Hans','语言','设置'],['hi','भाषा','सेटिंग्स'],['es','Idioma','Configuración'],['ar','اللغة','الإعدادات'],['th','ภาษา','การตั้งค่า'],['ko','언어','설정'],['tl','Wika','Mga setting'],['vi','Ngôn ngữ','Cài đặt'],['fr','Langue','Paramètres'],['bn','ভাষা','সেটিংস'],['ur','زبان','ترتیبات']];
 for(const [locale,heading,settingsName] of languages){
  const before=evidence.requests.length;await chooseLanguage(locale);
  await expect(page.locator('#language-heading')).toHaveText(heading);await expect(page.locator('html')).toHaveAttribute('lang',locale==='en'?'en-AU':locale);await expect(page.locator('html')).toHaveAttribute('dir',['ar','ur'].includes(locale)?'rtl':'ltr');
  await expect(page.locator('nav [data-view="settings"]')).toHaveAttribute('aria-label',settingsName);
  await expect(page.locator('#certification-client')).toHaveValue('Original client বাংলা اردو <literal>');
  await expect(page.locator('#certification-fire_resistance_level')).toHaveValue('-/120/120');
  assert.equal(evidence.requests.length,before,'language preference sends no mutation requests');
  if(['ar','ur'].includes(locale))for(const id of ['company-phone','company-abn'])await expect(page.locator('#'+id)).toHaveCSS('direction','ltr');
  await page.locator('nav [data-view="estimate"]').click();await idle();assert.deepEqual(await snapshot(),baseline,'language changes preserve project inputs, canonical values and totals');
  if(locale==='en')await expect(page.locator('#estimate-heading')).toHaveText('Estimate');
  if(locale==='zh-Hans'){
   await expect(page.locator('#estimate-heading')).toHaveText('估算');
   await expect(page.locator('#view-estimate').getByRole('button', {name: '文件', exact: true})).toHaveText('文件');
   await expect(page.locator('#main-panel-materials > p.helper')).toHaveCount(0);
   const previousOutput=await page.locator('#main-output-tabs [aria-selected="true"]').getAttribute('id');
   await page.evaluate(()=>window.CeasefirePenetrationNavigation.showSchedule());
   await page.locator('#penetration-schedule-tab-breakdown').click();
   const breakdown=page.locator('#penetration-schedule-breakdown');
   const rowHeaders=breakdown.locator('tbody th[scope=row]');
   await expect(rowHeaders).toHaveText(['附加人工','登记工时预留','板材']);
   assert.deepEqual(await rowHeaders.evaluateAll(cells=>cells.map(cell=>window.CeasefireI18n.source(cell))),
    ['Additional Labour','Register allowance','Board']);
   for(const label of ['防火圈','密封胶','框架','防火包裹材料','其他'])await expect(breakdown.getByRole('rowheader',{name:label,exact:true})).toHaveCount(0);
   await expect(breakdown.locator('.penetration-breakdown-note')).toHaveCount(0);
   await page.screenshot({path:path.join(output,'zh-estimate-tables.png')});
   await page.locator('nav [data-view="estimate"]').click();await idle();
   if(previousOutput)await page.locator('#'+previousOutput).click();
   assert.deepEqual(await snapshot(),baseline,'Mandarin table labels preserve project values and totals');
   evidence.mandarinTables={taskRows:true,documentButton:true,notesRemoved:true,canonicalStateUnchanged:true};
   await page.locator('.nav-button[data-view="contacts"]').click();
   const contacts=page.locator('#contacts-root');
   await expect(contacts.locator('h1')).toHaveText(await page.evaluate(()=>CeasefireI18n.translate('Leads')));
   await expect(contacts.getByRole('searchbox')).toHaveAccessibleName('搜索销售线索');
   await expect(contacts.getByRole('button',{name:'新建销售线索'})).toBeVisible();
   await page.locator('.nav-button[data-view="pricing"]').click();
   await expect(page.locator('#rate-group option[value="access_hire"]')).toContainText('高空作业设备租赁');
   await expect(page.locator('#pricing-body .pricing-group-caption').filter({hasText:'高空作业设备租赁'}).first()).toBeVisible();
   await expect(page.locator('#pricing-body input[title="平方米/单位"]').first()).toBeVisible();
   await page.locator('.nav-button[data-view="estimate"]').click();await idle();
  }
  if(['ar','ur'].includes(locale))await expect(page.locator('#input-B28')).toHaveCSS('direction','ltr');
  await expect(page.locator('#client')).toHaveValue('Home');
  if(['ko','tl','vi','fr','bn','ur'].includes(locale)){
   await page.locator('nav [data-view="help"]').click();
   const prose=await page.locator('#view-help .help-grid li').evaluateAll(nodes=>nodes.map(el=>({source:window.CeasefireI18n.source(el),display:el.textContent})));
   assert.ok(prose.length>=5);for(const item of prose)assert.notEqual(item.display,item.source,`${locale} detailed Help is translated`);
   assert.deepEqual(await snapshot(),baseline,'detailed language display preserves complete project/pricing/calculator state');
   await page.screenshot({path:path.join(output,`${locale}-help.png`)});
   evidence[`${locale}DetailedHelp`]=prose.length;
  }
  await settings();const screenshot=path.join(output,`${locale}-settings.png`);await page.screenshot({path:screenshot});
  evidence.languages.push({locale,heading,dir:await page.locator('html').getAttribute('dir'),screenshot});
 }
 // Create UI after the language has changed; the canonical input values remain English.
 await page.evaluate(()=>{const probe=document.createElement('p');probe.id='language-source-collision-probe';document.body.append(probe);window.CeasefireI18n.text(probe,'Home');probe.textContent='Home';});
 await chooseLanguage('es');
 await expect(page.locator('#language-source-collision-probe')).toHaveText('Home');
 await page.locator('#language-source-collision-probe').evaluate(el=>el.remove());
 await page.locator('#takeoff-navigation-toggle').hover();await page.locator('#takeoff-navigation-menu [data-mode="steel"]').click();await idle();
 await expect(page.locator('.takeoff-viewport')).toHaveCSS('direction','ltr');
 const spanish=await page.locator('#view-takeoffs').innerText();assert.match(spanish,/Acero|acero/);assert.match(spanish,/Subir|Cargar/);
 await settings();await chooseLanguage('ar');
 await page.locator('#takeoff-navigation-toggle').hover();await page.locator('#takeoff-navigation-menu [data-mode="steel"]').click();await idle();
 await expect(page.locator('.takeoff-viewport')).toHaveCSS('direction','ltr');await page.screenshot({path:path.join(output,'ar-drawing-direction.png')});
 await settings();await chooseLanguage('ur');
 await page.locator('#takeoff-navigation-toggle').hover();await page.locator('#takeoff-navigation-menu [data-mode="steel"]').click();await idle();
 await expect(page.locator('.takeoff-viewport')).toHaveCSS('direction','ltr');await page.screenshot({path:path.join(output,'ur-drawing-direction.png')});
 await settings();await chooseLanguage('ur');await page.reload();await idle();await settings();await expect(page.locator('#application-language')).toHaveValue('ur');await expect(page.locator('#language-heading')).toHaveText('زبان');
 for(const locale of ['ur','en']) {
   if(locale==='en') await chooseLanguage('en');
   for(const width of [320,390]) {
     await page.setViewportSize({width,height:900});await toggle.click();
     const bounds=await menu.boundingBox();
     assert.ok(bounds.x>=0 && bounds.x+bounds.width<=width,`Globe menu fits ${locale} at ${width}px`);
     await page.keyboard.press('Escape');
   }
 }
 await page.setViewportSize({width:1366,height:1000});await expect(page.locator('#language-heading')).toHaveText('Language');
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({...evidence,errors,passed:true},null,2));console.log(`Languages passed: all twelve locales, globe keyboard menu, immediate updates, canonical state, dynamic Takeoffs, Arabic/Urdu drawing direction, reload persistence. ${output}`);
})().catch(async e=>{console.error(e);console.error(logs);if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});process.exitCode=1;}).finally(async()=>{await browser?.close();server.kill();});
