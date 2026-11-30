const {fillProjectDetails}=require('./project_actions.cjs');
// Verify the requested chrome on disposable data and browser state only.
const {chromium,expect}=require('@playwright/test');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chooseCalculator}=require('./calculator_actions.cjs');
const {chooseTakeoff,chooseLibrary}=require('./section_navigation.cjs');
const {assertPreviewHeaderIcons}=require('./preview_header_helpers.cjs');
const root=path.resolve(__dirname,'../..'),output=path.join(root,'.runtime/browser-qa',`header-layout-followups-${Date.now()}`);
fs.mkdirSync(output,{recursive:true});
const server=spawn(process.env.CEASEFIRE_PYTHON||'python',[path.join(__dirname,'fixtures.py'),'--directory',output,'--sample-reference-library'],{cwd:root,windowsHide:true});
let logs='',browser,page;server.stderr.on('data',v=>logs+=v);
const ready=new Promise((resolve,reject)=>{let data='';const timer=setTimeout(()=>reject(Error(logs||'Fixture timeout')),120000);server.stdout.on('data',v=>{data+=v;if(data.includes('\n')){clearTimeout(timer);resolve(JSON.parse(data.split('\n')[0]));}});server.once('error',reject);server.once('exit',code=>{clearTimeout(timer);reject(Error(`Fixture exited ${code}`));});});
const errors=[],evidence={layouts:[],views:[],languages:[]};
async function idle(){await page.waitForFunction(()=>{const s=window.CeasefireDesktop?.status();return s?.ready&&!s.busy;});}
async function snapshot(){await idle();return page.evaluate(()=>({project:window.CeasefireProject.details(),inputs:[...document.querySelectorAll('#main-estimate-form input,#main-estimate-form select,#main-estimate-form textarea')].map(el=>[el.id,el.value,el.checked]),calculators:window.CeasefireCalculators.projectSnapshot(),penetration:window.CeasefirePenetrations.projectSnapshot(),configuration:window.CeasefireProject.configuration()}));}
async function navigationScale(){
 return page.locator('.header-navigation').evaluate(el=>{
  const buttons=[...el.querySelectorAll('.nav-icon')],box=n=>{const r=n.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};};
  const measure=()=>({nav:box(el.querySelector('nav')),wrapper:box(el),buttons:buttons.map(box),labels:buttons.map(b=>box(b.querySelector('.nav-page-label')))});
  const save=(node,names)=>({node,attribute:node.getAttribute('style'),css:node.style.cssText,properties:names.map(name=>[name,node.style.getPropertyValue(name),node.style.getPropertyPriority(name)])});
  // Flush lazy CSSOM attribute serialization before restoring an absent style.
  const restore=s=>{for(const[name,value,priority]of s.properties)if(value)s.node.style.setProperty(name,value,priority);else s.node.style.removeProperty(name);if(s.attribute===null&&s.node.style.length===0){s.node.getAttribute('style');s.node.removeAttribute('style');}};
  if(buttons.some(b=>getComputedStyle(b).boxSizing!=='border-box'))throw Error('Scale probe requires the original border-box button sizing');
  const nav=el.querySelector('nav'),wrapperStyle=save(el,['zoom','width','max-width']),navStyle=save(nav,['width','max-width','flex-wrap']),styles=[wrapperStyle,navStyle,...buttons.map(b=>save(b,['width','height']))],artwork=buttons.map(b=>b.querySelector('svg').outerHTML),actualBefore=measure();
  let naturalUnscaled,controlledUnscaled,controlledPrevious,controlledScaled;
  try{
   el.style.zoom='1';if(innerWidth<=720)el.style.width='100%';naturalUnscaled=measure();
   // A wrap breakpoint can move a whole row when the browser rounds scaled
   // widths. Measure flex controls on one line, retaining the mobile grid.
   // The untouched responsive navigation is checked before and after the probe.
   const flex=getComputedStyle(nav).display==='flex';
   if(flex)nav.style.flexWrap='nowrap';
   el.style.width=flex?'max-content':naturalUnscaled.wrapper.width+'px';el.style.maxWidth='none';
   nav.style.width=flex?'max-content':naturalUnscaled.nav.width+'px';nav.style.maxWidth='none';
   for(const[index,b]of buttons.entries()){b.style.width=naturalUnscaled.buttons[index].width+'px';b.style.height=naturalUnscaled.buttons[index].height+'px';}
   controlledUnscaled=measure();el.style.zoom=".65";controlledPrevious=measure();el.style.zoom=".78";controlledScaled=measure();
  }finally{for(const s of styles)restore(s);}
  return{naturalUnscaled,controlledUnscaled,controlledPrevious,controlledScaled,actualBefore,actualAfter:measure(),styleRestoration:styles.map(s=>({before:s.css,after:s.node.style.cssText,attributeBefore:s.attribute,attributeAfter:s.node.getAttribute('style')})),stylesRestored:styles.every(s=>s.node.style.cssText===s.css&&s.node.getAttribute('style')===s.attribute),artworkRestored:buttons.every((b,index)=>b.querySelector('svg').outerHTML===artwork[index])};
 });
}
async function dock(){
 const value=await page.locator('#header-project-actions').evaluate(el=>{const r=el.getBoundingClientRect();return{position:getComputedStyle(el).position,parent:el.parentElement.tagName,x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height,viewport:[innerWidth,innerHeight],hit:[...el.querySelectorAll('button:not([hidden])')].every(b=>{const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return b===hit||b.contains(hit);})};});
 assert.equal(value.position,'fixed');assert.equal(value.parent,'BODY');assert.ok(value.x>=0&&value.right<=value.viewport[0]);assert.ok(value.y>value.viewport[1]/2&&value.bottom<=value.viewport[1]);assert.ok(value.viewport[0]-value.right<=17&&value.viewport[1]-value.bottom<=17);assert.equal(value.hit,true,'Both existing controls are reachable');
 await expect(page.locator('#save-current-project')).toBeVisible();await expect(page.locator('#project-attachment-zone')).toBeVisible();return value;
}
(async()=>{
 const fixture=await ready;assert.notEqual(fixture.port,8765);browser=await chromium.launch({headless:true});page=await browser.newPage({viewport:{width:1384,height:764}});page.setDefaultTimeout(60000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${fixture.port}/`);await idle();await page.evaluate(()=>document.fonts.ready);
 await page.evaluate(async()=>{await window.CeasefireCalculators.completeProjectSnapshot();await window.CeasefirePenetrations.completeProjectSnapshot();});await chooseTakeoff(page,'Steel');await idle();
 await page.locator('nav [data-view="estimate"]').click();await idle();await expect(page.locator('#project-no')).toHaveAttribute('readonly','');await fillProjectDetails(page,{'client':'Original <literal> client'});await page.locator('#client').evaluate(el=>el.blur());await idle();const baseline=await snapshot();
 await assertPreviewHeaderIcons(page);
 for(const width of [1915,1600,1384,1146,906,720,390,320]){
  await page.setViewportSize({width,height:764});await page.locator('nav [data-view="home"]').click();await idle();
  const scale=await navigationScale(),unscaled=scale.naturalUnscaled;
  const layout=await page.evaluate(()=>{const box=s=>{const r=(typeof s==='string'?document.querySelector(s):s).getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};return{header:box('.app-header'),headerBackground:getComputedStyle(document.querySelector('.app-header')).backgroundColor,brand:box('.brand-stack'),logo:box('.brand-logo'),tagline:box('#header-tagline'),identity:box('.header-project-identity'),status:box('#project-save-state'),nav:box('.app-header nav'),wrapper:box('.header-navigation'),zoom:getComputedStyle(document.querySelector('.header-navigation')).zoom,transform:getComputedStyle(document.querySelector('.header-navigation')).transform,buttons:[...document.querySelectorAll('.app-header .nav-icon')].map(box),overflow:document.documentElement.scrollWidth-innerWidth,labels:[...document.querySelectorAll('.app-header .nav-icon')].map(el=>{const icon=el.querySelector('svg').getBoundingClientRect(),label=el.querySelector('.nav-page-label'),r=label.getBoundingClientRect();return{text:label.textContent,display:getComputedStyle(label).display,width:r.width,height:r.height,y:r.y,iconBottom:icon.bottom};})};});
  assert.ok(layout.overflow<=1,JSON.stringify({width,layout}));assert.equal(layout.labels.length,11);
  for(const label of layout.labels){assert.notEqual(label.display,'none');assert.ok(label.width>0&&label.height>0&&label.y>=label.iconBottom,JSON.stringify({width,label}));}
  const compact=width<=720,logoWidth=Math.min(compact?(width<=420?100:130):width<=980?180:250,layout.brand.width);
  assert.ok(Math.abs(layout.logo.width-logoWidth)<.1,'The requested250px logo fits the desktop column; phones retain compact artwork');
  assert.ok(Math.abs(layout.logo.height-logoWidth*(compact?1/3:83.8/250))<.1,'Logo box keeps the requested desktop proportions without stretching the artwork');
  assert.ok(layout.tagline.y>=Math.max(layout.logo.bottom,layout.nav.bottom)-1,'The sentence is on the lower row');
  assert.ok(compact ? layout.tagline.y>=layout.status.bottom-1 : layout.tagline.right<layout.status.x,'The sentence and status never overlap');
  assert.ok(layout.status.y>=layout.nav.bottom&&Math.abs(layout.status.right-layout.nav.right)<1,'Save status sits beneath the navigation at the right');assert.ok(layout.nav.right<=width&&layout.header.bottom>=layout.nav.bottom);
  assert.equal(layout.headerBackground,'rgb(255, 255, 255)');assert.equal(layout.zoom,'0.78');assert.equal(layout.transform,'none');
  assert.equal(scale.stylesRestored,true,`Scale probe restores every original inline style: ${JSON.stringify(scale.styleRestoration)}`);assert.equal(scale.artworkRestored,true,'Scale probe preserves original SVG artwork');assert.deepEqual(scale.actualAfter,scale.actualBefore,'Real automatic layout is restored exactly after the controlled probe');
  for(const axis of ['width','height']){assert.ok(Math.abs(scale.controlledScaled.nav[axis]-scale.controlledPrevious.nav[axis]*1.2)<1,'Navigation is20% larger than the previous65% layout using the same source boxes');assert.ok(Math.abs(scale.controlledScaled.nav[axis]-scale.controlledUnscaled.nav[axis]*.78)<1,`Navigation ${axis} scales to 78% with the same source boxes at ${width}: ${JSON.stringify({scale,layout})}`);assert.ok(Math.abs(layout.wrapper[axis]-layout.nav[axis])<.1,'Navigation frees its occupied layout space');}
  for(const [index,button]of scale.controlledScaled.buttons.entries())for(const axis of ['width','height']){assert.ok(Math.abs(button[axis]-scale.controlledPrevious.buttons[index][axis]*1.2)<1,'Every button is20% larger than its previous65% box');assert.ok(Math.abs(button[axis]-scale.controlledUnscaled.buttons[index][axis]*.78)<1,`Navigation button ${index} ${axis} scales to 78% at ${width}`);}
  for(const[index,button]of layout.buttons.entries()){assert.ok(button.width>=40&&button.height>=40,'Real navigation retains native pointer targets');assert.ok(button.x>=layout.nav.x&&button.right<=layout.nav.right+.1&&button.y>=layout.nav.y&&button.bottom<=layout.nav.bottom+.1,'Every wrapped button remains inside the navigation');const label=scale.actualAfter.labels[index];assert.ok(label.x>=button.x&&label.x+label.width<=button.right&&label.y>=button.y&&label.y+label.height<=button.bottom,`${layout.labels[index].text} fits its navigation button at ${width}px: ${JSON.stringify({button,label})}`);}
  if(width<=1150)assert.ok(width-layout.nav.right<=(width<=720?14:30)+1,'Responsive navigation keeps its right alignment');
  if(width>1150){const inset=await page.locator('.app-header').evaluate(el=>parseFloat(getComputedStyle(el).paddingRight));assert.ok(Math.abs(layout.header.right-layout.nav.right-inset)<1,'Navigation aligns with the right edge of the header content');assert.ok(layout.brand.right<=layout.nav.x);}
  evidence.layouts.push({width,unscaled,scale,...layout,dock:await dock()});await page.screenshot({path:path.join(output,`header-layout-${width}.png`)});
 }
 await page.setViewportSize({width:1384,height:764});
 const views=[...['home','estimate','quotes','help','settings'].map(id=>[id,async()=>{await page.locator('nav [data-view="'+(id==='quotes'?'projects':id)+'"]').click();}]),...['Steel (spray)','Steel (board)','Ductwork (spray/wrap)','Firestopping'].map(name=>[name,()=>chooseCalculator(page,name)]),...['Steel','Duct','Walls/Floors','Defect Reports','Service Plans'].map(name=>[name,()=>chooseTakeoff(page,name)]),...['pricing','penetration','technical'].map(kind=>['library-'+kind,()=>chooseLibrary(page,kind)])];
 for(const [name,open]of views){await open();await idle();const before=await dock();await page.evaluate(()=>scrollTo(0,document.documentElement.scrollHeight));const after=await dock();assert.equal(before.y,after.y);assert.equal(before.x,after.x);evidence.views.push({name,dock:after});}
 assert.deepEqual(await snapshot(),baseline,'Layout and navigation retain original drafts, inputs and calculator values');
 await page.locator('nav [data-view="settings"]').click();await idle();
 for(const locale of ['zh-Hans','hi','es','ar','th','ko','tl','vi','en']){await page.locator('#application-language').selectOption(locale);
  await expect(page.locator('html')).toHaveAttribute('data-language',locale);
  for(const width of [390,320]){await page.setViewportSize({width,height:764});const labels=await page.locator('.app-header .nav-page-label').allTextContents();for(const label of labels)assert.ok(label.trim());const visible=await page.locator('.app-header .nav-page-label').evaluateAll(nodes=>nodes.every(el=>{const r=el.getBoundingClientRect();const button=el.closest('button').getBoundingClientRect();return r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&r.top>=button.top&&r.bottom<=button.bottom;}));assert.equal(visible,true,locale+' labels remain visible on phones');
  const menus=[];for(const id of ['estimate','calculator','library','takeoff']){const toggle=page.locator(`#${id}-navigation-toggle`),menu=page.locator(`#${id}-navigation-menu`);await toggle.focus();await toggle.press('ArrowDown');await expect(menu).toBeVisible();await expect(menu.getByRole('button').first()).toBeFocused();await page.keyboard.press('End');const last=id==='takeoff'?page.locator('#penetration-navigation-toggle'):id==='calculator'?page.locator('#steel-calculator-navigation-toggle'):menu.getByRole('button').last();await expect(last).toBeFocused();await last.click({trial:true});const bounds=await menu.boundingBox();assert.ok(bounds.x>=-.1&&bounds.x+bounds.width<=width+.1,`${locale} ${id} menu fits at ${width}`);assert.equal(await last.evaluate(el=>{const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return hit===el||el.contains(hit);}),true,'Scaled menu has a native pointer target');menus.push({id,...bounds});if(id==='calculator'){await page.keyboard.press('Escape');await expect(page.locator('#steel-calculator-navigation-menu')).toBeHidden();}await page.keyboard.press('Escape');await expect(menu).toBeHidden();await expect(toggle).toBeFocused();await page.mouse.move(0,0);}
  evidence.languages.push({locale,width,labels,menus,dock:await dock()});}}
 assert.deepEqual(await snapshot(),baseline,'Translated labels preserve canonical values');
 // Native dialogs use the top layer. The dock is deliberately unavailable while
 // one is open, then resumes with its original controls when it closes.
 await page.evaluate(()=>{const d=document.createElement('dialog');d.id='header-modal-probe';d.textContent='Disposable modal test';document.body.append(d);d.showModal();});await expect(page.locator('#header-project-actions')).toBeHidden();await page.locator('#header-modal-probe').evaluate(el=>{el.close();el.remove();});await dock();
 await page.emulateMedia({media:'print'});await expect(page.locator('#header-project-actions')).toBeHidden();await page.emulateMedia({media:'screen'});await dock();assert.deepEqual(errors,[]);
 fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,port:fixture.port,evidence,errors},null,2));console.log(`PASS header layout follow-ups: ${output}`);
})().catch(async error=>{console.error(error);if(page)await page.screenshot({path:path.join(output,'failure.png'),fullPage:true}).catch(()=>{});fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:false,error:String(error),evidence,errors},null,2));process.exitCode=1;}).finally(async()=>{fs.writeFileSync(path.join(output,'server.log'),logs);if(browser)await browser.close();server.kill();});
