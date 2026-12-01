const {previewTheme, modernThemes, themeColors, themeIds}=require('./theme_navigation.cjs');
// Exercise the real heading/tab controls against a disposable fixture only.
const {chromium,expect}=require('@playwright/test');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chooseCalculator}=require('./calculator_actions.cjs');
const {workspaceTitleMeasurements,expectSingleLineTitle}=require('./workspace_title_geometry.cjs');
const {chooseLibrary,chooseTakeoff}=require('./section_navigation.cjs');
const {prepareProjectForSave,clickProjectControl,openProjectSection}=require('./project_actions.cjs');
const root=path.resolve(__dirname,'../..'),output=path.join(root,'.runtime/browser-qa',`workspace-headings-${Date.now()}`);
fs.mkdirSync(output,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'fixtures.py'),'--directory',output],{cwd:root,windowsHide:true});
let logs='',browser,page,info;server.stderr.on('data',v=>logs+=v);
const ready=new Promise((resolve,reject)=>{let data='';const timer=setTimeout(()=>reject(Error(logs||'Fixture timeout')),120000);server.stdout.on('data',v=>{data+=v;if(data.includes('\n')){clearTimeout(timer);resolve(JSON.parse(data.split('\n')[0]));}});server.once('error',reject);server.once('exit',c=>{clearTimeout(timer);reject(Error(`Fixture exited ${c}: ${logs}`));});});
const errors=[],evidence={calculatorLayouts:[],libraryLayouts:[],takeoffLayouts:[],recordTabs:[],noteHovers:[],mobileMenus:[]};
async function idle(){await page.waitForFunction(()=>{const s=window.CeasefireDesktop?.status();return s?.ready&&!s.busy;});}
async function bounds(selector){return page.locator(selector).evaluate(el=>{const b=el.getBoundingClientRect();return{x:b.x,y:b.y,right:b.right,bottom:b.bottom,width:b.width,height:b.height};});}
async function noOverflow(context){const g=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,document:document.documentElement.scrollWidth,inner:innerWidth,scrollX}));assert.ok(g.document<=g.viewport+1&&g.inner<=g.viewport+1,`${context}: ${JSON.stringify(g)}`);}
async function headingBefore(heading,tabs){await expect(page.locator(heading)).toBeVisible();const h=await bounds(heading),t=await bounds(tabs);assert.ok(h.bottom<=t.y+1,`${heading} must precede ${tabs}: ${JSON.stringify({h,t})}`);assert.ok(Math.abs(h.x-t.x)<2,`${heading} aligns with its main tabs`);return{h,t};}
async function underline(selector) {
 const geometry=await page.locator(selector).evaluate(el=>{
   const bar=el.getBoundingClientRect(),button=el.lastElementChild.getBoundingClientRect(),view=el.closest('.workspace-view').getBoundingClientRect();
   return {x:bar.x,right:bar.right,width:bar.width,viewRight:view.right,lastRight:button.right,
     contentWidth:el.scrollWidth,visibleWidth:el.clientWidth,shadow:getComputedStyle(el).boxShadow,
     separateDivider:el.nextElementSibling?.classList.contains('workspace-tabs-divider') || false};
 });
 const {red,line}=await themeColors(page,['red','line']);
 const sidebar=await page.locator('html').getAttribute('data-theme-layout')==='sidebar';
 const baseline=sidebar ? line+' 0px -1px 0px 0px inset' : red+' 0px 1px 0px 0px';
 assert.equal(geometry.shadow,baseline,`${selector} has a one-pixel theme baseline`);
 assert.equal(geometry.separateDivider,false);
 assert.ok(geometry.right<=geometry.viewRight+1,`${selector} stays inside the workspace`);
 if(geometry.contentWidth<=geometry.visibleWidth+1)
   assert.ok(Math.abs(geometry.lastRight-geometry.right)<=2,`${selector} underline ends at the last tab: ${JSON.stringify(geometry)}`);
 return geometry;
}
async function checkWorkspaceTabs(id,width,saveScreenshot) {
 const strip=page.locator('#'+id);
 const calculator=id==='calculator-kind-pages';
 let paint;
 if(calculator) {
   paint=await strip.evaluate(el=>{
     const rule=el.nextElementSibling,view=el.parentElement.getBoundingClientRect(),line=rule.getBoundingClientRect(),bar=el.getBoundingClientRect();
     const active=el.querySelector('[aria-pressed=true]');
     const fire=el.id==='calculator-kind-pages' && active.dataset.calculatorId==='penetration';
     const fill=getComputedStyle(rule,fire?'::before':null);
     const target=fire?document.getElementById('penetration-current-item-card').getBoundingClientRect():view;
     return {width:bar.width,height:bar.height,lineX:line.x,lineY:line.y,lineWidth:fire?parseFloat(fill.width):line.width,lineHeight:line.height,
       viewX:target.x,viewWidth:target.width,barBottom:bar.bottom,color:fill.backgroundColor,
       activeMarker:getComputedStyle(active).borderBottomColor,activeInk:getComputedStyle(active).color,buttons:[...el.children].map(b=>b.getBoundingClientRect().height)};
   });
   assert.ok(Math.abs(paint.lineX-paint.viewX)<1&&Math.abs(paint.lineWidth-paint.viewWidth)<1&&Math.abs(paint.lineY-paint.barBottom)<1,JSON.stringify(paint));
   assert.equal(paint.lineHeight,1);assert.equal(paint.color,(await themeColors(page,['red'])).red);assert.equal(paint.activeMarker,paint.activeInk);
   assert.equal(paint.height,42);assert.ok(paint.buttons.every(h=>h===42));
   if(width===1915)assert.ok(paint.lineWidth>paint.width+30,'Divider extends beyond the tab buttons');
 } else {
   paint=await underline('#'+id);
   if(width===1915)assert.ok(paint.right+30<paint.viewRight,'Takeoff underline ends with the tabs on desktop');
 }
 if(width===320) {
   const tabs=strip.getByRole('button');await tabs.first().focus();await tabs.first().press('End');await expect(tabs.last()).toBeFocused();
   await expect(tabs.last()).toBeInViewport({ratio:0.95});await tabs.last().press('Home');await expect(tabs.first()).toBeFocused();await expect(tabs.first()).toBeInViewport({ratio:0.95});
 }
 if(saveScreenshot){
   const bar=await strip.boundingBox();await page.screenshot({path:path.join(output,id+'-'+width+'.png'),clip:{x:bar.x,y:bar.y,width:paint.lineWidth || bar.width,height:bar.height+4}});
 }
 return paint;
}
async function titleAndTabPositions(title,tabs){
 // Commercial rendering can replace the heading and move the shared tab strip.
 // Measure both in one frame after they belong to the same visible workspace.
 const sample=await page.waitForFunction(({title,tabs})=>{
   const heading=document.querySelector(title),strip=document.querySelector(tabs);
   const workspace=heading?.closest('.workspace-view');
   if(!workspace || !workspace.contains(strip))return false;
   const h=heading.getBoundingClientRect(),t=strip.getBoundingClientRect(),view=workspace.getBoundingClientRect();
   if(!h.height || !t.height || !view.height)return false;
   const titleRow=heading.closest('.workspace-title-row');
   const actions=titleRow?.querySelector('.penetration-heading-actions')?.getBoundingClientRect();
   const wrappedActions=actions && actions.height>0 && actions.top>=h.bottom-1;
   return {left:h.x,top:h.y-view.y,tabTop:t.y-view.y,wrappedActionsBottom:wrappedActions?actions.bottom-view.y:null};
 },{title,tabs});
 try{return await sample.jsonValue();}finally{await sample.dispose();}
}
function assertAligned(actual,peer,context){
 for(const key of ['left','top','tabTop']){
   if(key==='tabTop' && peer.wrappedActionsBottom!==null){
     assert.ok(peer.tabTop>=peer.wrappedActionsBottom && peer.tabTop>=actual.tabTop,`${context}: tabs clear the wrapped actions`);
   }else assert.ok(Math.abs(actual[key]-peer[key])<=1,`${context} ${key}: ${actual[key]} vs ${peer[key]}`);
 }
}
async function stateSnapshot(){return page.evaluate(()=>({calculators:window.CeasefireCalculators.projectSnapshot(),penetration:window.CeasefirePenetrations.projectSnapshot(),configuration:window.CeasefireProject.configuration(),details:window.CeasefireProject.details()}));}
async function verifyTabCasing() {
 const originalTheme=await page.locator('html').getAttribute('data-theme'), viewport=page.viewportSize();
 const mainTabs=[
   ['#takeoff-pages',()=>chooseTakeoff(page,'steel')],
   ['#library-pages',()=>chooseLibrary(page,'pricing')],
   ['#scheduler-root .scheduler-tabs',()=>page.locator('nav [data-view="scheduler"]').click()],
   ['#contacts-root .contacts-tabs',()=>page.locator('#contacts-navigation-toggle').click()],
   ['#project-pages',()=>openProjectSection(page,'quotes')],
   ['#document-pages',()=>openProjectSection(page,'documentation')],
   ['#forms-root .forms-tabs',()=>openProjectSection(page,'forms')],
 ];
 for (const [selector,open] of mainTabs) {
   await open(); await idle();
   const tabs=page.locator(selector);
   await expect(tabs).toBeVisible();
   const buttons=tabs.locator(':scope > button');
   assert.ok(await buttons.count()>=2,selector);
   for (const button of await buttons.all()) {
     const label=(await button.getAttribute('aria-label')) || (await button.textContent()).trim();
     await expect(button).toHaveAccessibleName(label);
   }
   for (const appearance of themeIds) {
     await page.evaluate(previewTheme,appearance);
     for (const width of [1440,320]) {
       await page.setViewportSize({width,height:900});
       // Scheduler can replace its tab strip while a view refresh is completing.
       await expect.poll(()=>tabs.evaluate(nav => {
         const issues=[];
         for(const button of nav.querySelectorAll(':scope > button')) {
           button.focus();
           button.scrollIntoView({block:'nearest',inline:'nearest'});
           const box=button.getBoundingClientRect(), strip=nav.getBoundingClientRect();
           const label=button.textContent.trim();
           if(getComputedStyle(button).textTransform!=='uppercase' ||
              button.innerText.trim()!==label.toLocaleUpperCase(document.documentElement.lang||'en')) issues.push(label+' case');
           if(button.scrollWidth>button.clientWidth+1 || box.left<Math.max(strip.left,0)-1 ||
              box.right>Math.min(strip.right,innerWidth)+1 || box.bottom>strip.bottom+1) issues.push(label+' clipped');
         }
         return nav.isConnected ? issues : ['Tab strip refreshing'];
       }),{message:selector+' '+appearance+' '+width+'px'}).toEqual([]);
     }
   }
   await page.setViewportSize(viewport); await page.evaluate(previewTheme,originalTheme);
 }
 // The commercial workspaces move the same project navigation to each page.
 for (const section of ['quotes','quote','work-orders','purchase-orders','invoices','statements']) {
   await openProjectSection(page,section);
   await expect(page.locator(`#project-pages [data-project-section="${section}"]`)).toHaveCSS('text-transform','uppercase');
 }
 const chooseLanguage=async code=>{
   await page.locator('nav [data-view="settings"]').click();
   await page.locator('#application-language-toggle').click();
   await page.locator(`#application-language-menu [data-language-code="${code}"]`).click();
   await expect(page.locator('#application-language')).toHaveValue(code);
 };
 await chooseLanguage('es');
 await openProjectSection(page,'forms');
 for(const name of ['Templates','Records']) {
   const translated=await page.evaluate(term=>window.CeasefireI18n.translate(term),name);
   assert.notEqual(translated,name);
   const tab=page.locator('#forms-root .forms-tabs').getByRole('button',{name:translated,exact:true});
   assert.equal(await tab.innerText(),translated.toLocaleUpperCase('es'));
   await tab.click(); await expect(tab).toHaveAttribute('aria-pressed','true');
 }
 await chooseLanguage('en');
 evidence.uppercaseTabs={workspaces:mainTabs.length, appearances:themeIds.length, widths:[1440,320], commercialPages:6};
}
(async()=>{
 info=await ready;assert.notEqual(info.port,8765);browser=await chromium.launch({headless:true});
 page=await browser.newPage({viewport:{width:1915,height:1000},permissions:['geolocation'],geolocation:{latitude:-33,longitude:151,accuracy:10}});page.setDefaultTimeout(60000);page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{window.qaCsp=[];document.addEventListener('securitypolicyviolation',e=>window.qaCsp.push(e.effectiveDirective));});
 await page.goto(`http://127.0.0.1:${info.port}/`);await idle();
 await page.locator('#calculator-navigation-toggle').click();await expect(page.locator('#estimator-penetration')).toBeVisible();
 await expect(page.locator('#calculator-steel-hub')).toHaveCount(0);await expect(page.locator('#calculator-kind-pages button').first()).toHaveText('Firestopping');
 await headingBefore('.penetration-banner-heading','#calculator-kind-pages');
 await prepareProjectForSave(page);const saving=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/project/save-as');await clickProjectControl(page,'Save');assert.equal((await saving).status(),200);await idle();
 await verifyTabCasing();
 if(process.argv.includes('--tab-casing')) {
   assert.deepEqual(errors,[]);
   console.log('PASS workspace tabs', evidence.uppercaseTabs);
   return;
 }
 await page.locator('nav [data-view="help"]').click();
 for(const theme of themeIds) {
   await page.evaluate(previewTheme,theme);
   for(const width of [1915,390,320]) {
     await page.setViewportSize({width,height:884});
     await page.evaluate(()=>scrollTo(0,0));
     const title=await bounds('#help-heading'), action=await bounds('#quick-start-launch');
     assert.ok(title.width>0 && action.width>0 && action.height>0 && (title.bottom<=action.y+1 || title.right<=action.x+1),
       'Help heading and Quick Start occupy separate space in '+theme+' at '+width);
     assert.ok(action.x>=0 && action.right<=width+1,'Quick Start fits the viewport');
     await page.locator('#quick-start-launch').click({trial:true});
   }
 }
 // The fixed yellow, 18px title/22px line and white estimate subheadings below
 // are the Rouge et Noir style. Other appearances use their own title typography.
 await page.evaluate(previewTheme,'ceasefire');
 evidence.workspaceTitles=await workspaceTitleMeasurements(page,output);
 await page.setViewportSize({width:1915,height:1000});
 const quotePositions=new Map(),firePositions=new Map();
 for(const section of ['quote','quotes']){
  await openProjectSection(page,section);
  for(const width of [1915,1011,631,390,320]){
   await page.setViewportSize({width,height:1000});
   const layout=await titleAndTabPositions(section==='quote'?'#commercial-quote-root h1':'#quotes-heading','#project-pages');
   evidence.recordTabs.push({section,width,rule:await underline('#project-pages')});
   if(section==='quote')quotePositions.set(width,layout);
   else assertAligned(layout,quotePositions.get(width),'Projects vs Quotes at '+width);
  }
  await page.setViewportSize({width:1915,height:1000});
 }
 await page.locator('#documents-navigation-toggle').click();await expect(page.locator('#view-documentation')).toBeVisible();await expect(page.locator('#view-documents')).toHaveCount(0);
 await page.locator('#contacts-navigation-toggle').click();
 for(const name of ['Leads','Contacts','Companies']){
   const strip=page.locator('#contacts-root .contacts-tabs');
   await strip.getByRole('button',{name,exact:true}).click();
   for(const width of [1915,390,320]){
     await page.setViewportSize({width,height:1000});
     evidence.recordTabs.push({section:name,width,rule:await underline('#contacts-root .contacts-tabs')});
     await noOverflow(name+'/'+width);
   }
 }
 await page.setViewportSize({width:1915,height:1000});
 const calculators=['Firestopping','Duct','Steel (spray)','Steel (intumescent)','Steel (board)','Factor Calcs'];
 for(const title of calculators){await chooseCalculator(page,title);await idle();}
 const before=await stateSnapshot();
 for(const title of calculators){
  await chooseCalculator(page,title);await idle();
  const fire=title==='Firestopping',heading=fire?'.penetration-banner-heading':'.calculator-workspace-heading';
  for(const theme of ['ceasefire','midnight','ocean',...modernThemes])for(const width of [1915,1254,631,390,320]){
   await page.setViewportSize({width,height:1000});await page.evaluate(previewTheme,theme);await page.mouse.move(0,0);await page.evaluate(()=>scrollTo(0,0));
   const geometry=await headingBefore(heading,'#calculator-kind-pages');await noOverflow(`${title}/${theme}/${width}`);
   if(fire){geometry.tabs=await checkWorkspaceTabs('calculator-kind-pages',width,theme==='ceasefire'&&[320,1915].includes(width));await expectSingleLineTitle(page.locator('#penetration-heading'));}
   if(fire||title==='Duct'){
    const layout=await titleAndTabPositions(fire?'#penetration-heading':'#calculator-title','#calculator-kind-pages'),key=theme+'/'+width;
    if(fire)firePositions.set(key,layout);
    else assertAligned(layout,firePositions.get(key),'Duct vs Firestopping at '+key);
   }
   if(fire){const toggle=page.locator('.penetration-banner-heading [data-document-menu-toggle]');await toggle.click();const menu=page.locator('#firestopping-item-document-actions');await expect(menu).toBeVisible();const box=await menu.boundingBox();assert.ok(box.x>=0&&box.x+box.width<=width+1,'Firestopping Document menu fits its relocated heading');await menu.getByRole('button').first().click({trial:true});await page.keyboard.press('Escape');}
   if(!fire){const status=await bounds('#calculator-save-status');assert.ok(status.right<=geometry.h.right+1&&Math.abs(status.y-geometry.h.y)<2,'Live save status is at the heading top-right');}
   if(!fire&&title!=='Factor Calcs')geometry.workbookRule=await underline('#calculator-pages');
   if(!fire&&title!=='Factor Calcs'&&width>760){
    const actions=await bounds('#calculator-toolbar-actions'),tabs=await bounds('#calculator-pages');assert.ok(tabs.right<=actions.x+1&&actions.y<tabs.bottom&&tabs.y<actions.bottom,'Tools share the inner tab row, after the scroller');
    const columns=page.locator('#calculator-toolbar-actions .schedule-column-toggle');if(await columns.isVisible()){const c=await columns.boundingBox(),d=await bounds('#calculator-document-toggle');assert.ok(c.x+c.width<=d.x+1&&Math.abs(d.y-c.y)<8,'Columns remains left of Document');}
    for(const id of ['calculator-reset','calculator-recalculate']){const control=page.locator('#'+id),b=await control.boundingBox(),style=await control.evaluate(el=>{const s=getComputedStyle(el);return{border:s.borderTopStyle,width:parseFloat(s.borderTopWidth)};});assert.ok(b.x>=0&&b.x+b.width<=width+1&&b.y>=0&&b.y+b.height<=1000,'Existing calculator tool remains visible within the viewport: '+JSON.stringify({title,theme,width,id,box:b,style}));assert.equal(style.border,'solid');assert.ok(style.width>=1,'Calculator tool outline remains visible');}
   }
   evidence.calculatorLayouts.push({title,theme,width,geometry});
  }
  // Real notes (including blank report-note cells) keep their body surface on hover.
  await page.setViewportSize({width:1915,height:1000});
  const note=page.locator('#calculator-grid td.calculator-calculation-note').first();
  if(await note.count())for(const theme of ['ceasefire','midnight','ocean',...modernThemes]){
   await page.evaluate(previewTheme,theme);await page.mouse.move(0,0);
   const style=()=>note.evaluate(el=>({background:getComputedStyle(el).backgroundColor,color:getComputedStyle(el).color}));const old=await style();await note.hover();assert.deepEqual(await style(),old,`${title}/${theme} note hover preserves surface and text contrast`);evidence.noteHovers.push({title,theme,style:old});
  }
 }
 assert.ok(evidence.noteHovers.length>=10,'Multiple actual workbook calculators expose calculation-note hover checks');
 assert.deepEqual(await stateSnapshot(),before,'Changing headings, themes and tabs preserves calculator inputs and exact drafts');
 for(const kind of ['pricing','penetration','technical']){
  await chooseLibrary(page,kind);await idle();
  assert.ok(await page.locator('#library-pages').evaluate(nav=>getComputedStyle(nav).boxShadow!== 'none'));
  for(const width of [1915,631,390,320]){await page.setViewportSize({width,height:1000});await page.evaluate(()=>scrollTo(0,0));const geometry=await headingBefore(`#pricing-heading-slot [data-library-heading="${kind}"]`,'#library-pages');if(kind!=='pricing')await expectSingleLineTitle(page.locator(kind==='technical'?'#technical-library-heading':'#penetration-library-heading'));await noOverflow(`${kind}/${width}`);evidence.libraryLayouts.push({kind,width,geometry});}
 }
 await page.evaluate(previewTheme,'ceasefire');
 for(const mode of ['Steel','Duct','Walls/Floors','Defect Reports','Service Plans']){
  await chooseTakeoff(page,mode);await idle();
  await expect(page.locator('.takeoff-workspace-title')).toHaveText(mode);
  await expect(page.locator('.takeoff-workspace-title')).toHaveCSS('color','rgb(255, 216, 0)');
  for(const width of [1915,631,390,320]){await page.setViewportSize({width,height:1000});await page.evaluate(()=>scrollTo(0,0));const geometry=await headingBefore('.takeoff-workspace-heading','#takeoff-pages');await noOverflow(`${mode}/${width}`);geometry.tabs=await checkWorkspaceTabs('takeoff-pages',width,mode==='Steel'&&[320,1915].includes(width));const controls=page.locator('.takeoff-document-tools .calculator-document-toggle:visible');assert.ok(await controls.count()>=2);for(const control of await controls.all())assert.equal((await control.boundingBox()).height,42);evidence.takeoffLayouts.push({mode,width,geometry});}
 }
 // Reproduce the hosted navigation-stack overflow boundary with native touch hit testing.
 for(const width of [320,390,671]){
  const context=await browser.newContext({viewport:{width,height:844},hasTouch:true,isMobile:true});const mobile=await context.newPage();await mobile.goto(`http://127.0.0.1:${info.port}/`);await mobile.waitForFunction(()=>window.CeasefireDesktop?.status()?.ready);
  for(const [toggle,menu]of[['library','library'],['takeoff','takeoff']]){await mobile.locator(`#${toggle}-navigation-toggle`).tap();await expect(mobile.locator(`#${menu}-navigation-menu`)).toBeVisible();const g=await mobile.evaluate(()=>({viewport:document.documentElement.clientWidth,document:document.documentElement.scrollWidth,inner:innerWidth}));assert.ok(g.document<=width+1&&g.inner<=width+1,`Touch menu does not widen mobile layout: ${JSON.stringify({width,toggle,g})}`);evidence.mobileMenus.push({width,toggle,g});if(toggle==='library'){await mobile.locator('#library-navigation-menu [data-library-kind="technical"]').tap();await expect(mobile.locator('#library-technical')).toBeVisible();}}
  await context.close();
 }
 assert.deepEqual(errors,[]);assert.deepEqual(await page.evaluate(()=>window.qaCsp),[]);
 fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,evidence,errors},null,2));console.log(JSON.stringify({passed:true,output,calculatorLayouts:evidence.calculatorLayouts.length,libraryLayouts:evidence.libraryLayouts.length,takeoffLayouts:evidence.takeoffLayouts.length,noteHovers:evidence.noteHovers.length,mobileMenus:evidence.mobileMenus.length}));
})().catch(async e=>{console.error(e);if(page){await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});console.error(JSON.stringify(await page.evaluate(()=>[...document.querySelectorAll('body *')].filter(el=>{const r=el.getBoundingClientRect();return r.width&&r.right>document.documentElement.clientWidth+1;}).slice(0,20).map(el=>({tag:el.tagName,id:el.id,class:el.className,width:el.getBoundingClientRect().width,right:el.getBoundingClientRect().right}))).catch(()=>[])));}process.exitCode=1;}).finally(async()=>{if(browser)await browser.close();server.kill();fs.writeFileSync(path.join(output,'server.log'),logs);});
