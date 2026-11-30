const {cycleTheme,selectTheme,themeColors, modernThemes}=require('./theme_navigation.cjs');
const {assertPreviewHeaderIcons,views}=require('./preview_header_helpers.cjs');
const {createNewProject}=require('./project_actions.cjs');
const {chromium,expect}=require('@playwright/test');
const {spawn,spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..'),python=process.env.CEASEFIRE_PYTHON||'python';
const output=path.join(root,'.runtime/browser-qa',`navigation-icons-${Date.now()}`);fs.mkdirSync(output,{recursive:true});
const assets=[['help','navigation-help.jpg','cbeb2e143619ed7fde0ed7662977852d14e82465fe46d6b07d3d1c8131af2b5b',5000],['takeoffs','navigation-takeoffs.jpg','20ba5328f2968dd61c0df31e4a1678bc538a0d509e30dc42f0425aabd404b08b',1200]];
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const server=spawn(python,[path.join(__dirname,'fixtures.py'),'--directory',output],{cwd:root,windowsHide:true});
let logs='',browser,page;server.stderr.on('data',value=>logs+=value);
const ready=new Promise((resolve,reject)=>{let text='';const timer=setTimeout(()=>reject(Error(logs||'Fixture timeout')),120000);server.stdout.on('data',value=>{text+=value;if(text.includes('\n')){clearTimeout(timer);resolve(JSON.parse(text.split('\n')[0]));}});server.once('error',reject);});
const evidence=[],homeEvidence=[],errors=[],csp=[],saveRequests=[];
async function verifyHomeDashboard(theme){
  const home=page.locator('nav [data-view="home"]');
  await home.press('Enter');
  const dashboard=page.locator('#home-dashboards-root');
  await expect(dashboard).toBeVisible();
  await expect(page.locator('#home-pages, #view-home .home-card')).toHaveCount(0);
  for(const width of [1384,825,390]){
    await page.setViewportSize({width,height:764});
    await expect(home.locator('svg')).toBeVisible();
    await expect(dashboard.getByRole('group',{name:'Dashboard tabs'})).toBeVisible();
    homeEvidence.push({theme,width,dashboardVisible:true});
  }
  await page.setViewportSize({width:1384,height:764});
}
(async()=>{
  const info=await ready;assert.notEqual(info.port,8765);
  browser=await chromium.launch({headless:true});page=await browser.newPage({viewport:{width:1384,height:764},deviceScaleFactor:2});page.setDefaultTimeout(30000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.addInitScript(()=>document.addEventListener('securitypolicyviolation',event=>{window.qaIconCsp??=[];window.qaIconCsp.push({directive:event.effectiveDirective,blocked:event.blockedURI});}));
  await page.goto(`http://127.0.0.1:${info.port}/`);
  await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  // Documents opens Documentation directly and requires a real created Project.
  // The one disposable setup Save precedes the unchanged no-save navigation checks.
  const projectSetup=await createNewProject(page,{client:'Navigation icon fixture Company','site-address':'79 Synthetic Navigation Street'});assert.match(projectSetup.project.estimate.project_no,/^PN-/);await expect(page.locator('#project-no')).toHaveValue(projectSetup.project.estimate.project_no);
  page.on('request',request=>{const route=new URL(request.url()).pathname;if(request.method()!=='GET'&&/^\/api\/(?:calculators\/[^/]+\/state|pricing|project\/save(?:-as)?)$/.test(route))saveRequests.push({route,method:request.method()});});
  for(const [name,file,digest,size] of assets){
    assert.equal(hash(fs.readFileSync(path.join(root,'static/icons',file))),digest);
    const reply=await page.request.get(`http://127.0.0.1:${info.port}/icons/${file}`);assert.equal(reply.status(),200);assert.equal(reply.headers()['content-type'],'image/jpeg');assert.equal(hash(await reply.body()),digest);
    const dimensions=spawnSync(python,['-c',"from PIL import Image; import sys; im=Image.open(sys.argv[1]); assert im.width==int(sys.argv[2]), im.size",path.join(root,'static/icons',file),String(size)],{encoding:'utf8',windowsHide:true});assert.equal(dimensions.status,0,dimensions.stderr);
  }
  await selectTheme(page, 'ocean');
  for(const theme of ['ocean','ceasefire','midnight',...modernThemes]){
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
    if (modernThemes.includes(theme)) {
      await expect(page.locator('html')).toHaveAttribute('data-theme-layout','sidebar');
      const home = page.locator('nav [data-view="home"]');
      await expect(home).toHaveCSS('flex-direction','row');
      await expect(home.locator('svg')).toHaveCSS('stroke-width','1.75px');
      const help = page.locator('nav [data-view="help"]');
      const palette = await themeColors(page,['pane-hover','pane-hover-ink']);
      await help.hover();
      await expect(help).toHaveCSS('background-color',palette['pane-hover']);
      await expect(help.locator('svg')).toHaveCSS('color',palette['pane-hover-ink']);
      await home.click();
      await verifyHomeDashboard(theme);
      await cycleTheme(page);
      continue;
    }
    await assertPreviewHeaderIcons(page);
    for(const name of views){
      const control=page.locator(`nav [data-view="${name}"]`),image=control.locator('svg');
      await page.locator('nav [data-view="home"]').click();await page.mouse.move(0,0);
      for(const state of ['normal','hover','active','active-hover']){
        if(state==='hover'||state==='active-hover')await control.hover();
        if(state==='active'){await control.click();await control.press('Escape');await page.mouse.move(0,0);await expect(control).toHaveClass(/\bactive\b/);}
        await expect(image).toHaveCSS('stroke-width','2px');
        const appearance=await image.evaluate(el=>{const a=el.getBoundingClientRect(),button=el.closest('button'),b=button.getBoundingClientRect(),label=button.querySelector('.nav-page-label'),c=label.getBoundingClientRect();return{filter:getComputedStyle(el).filter,blend:getComputedStyle(el).mixBlendMode,width:a.width,height:a.height,cssWidth:getComputedStyle(el).width,cssHeight:getComputedStyle(el).height,artSize:getComputedStyle(button).getPropertyValue('--nav-art-size').trim(),zoom:getComputedStyle(button.closest('.header-navigation')).zoom,centreX:a.x+a.width/2-b.x-b.width/2,centreY:a.y+a.height/2-b.y-b.height/2,label:label.textContent,labelVisible:c.width>0&&c.height>0&&getComputedStyle(label).visibility==='visible',labelBelow:c.top>=a.bottom+3.8,labelCentreX:c.x+c.width/2-b.x-b.width/2,contained:a.left>=b.left&&a.top>=b.top&&a.right<=b.right&&c.left>=b.left&&c.right<=b.right&&c.bottom<=b.bottom,stackCentreY:(Math.min(a.top,c.top)+Math.max(a.bottom,c.bottom))/2-b.y-b.height/2};});
        assert.ok(Math.abs(appearance.width-26*(.65*1.2))<.02&&Math.abs(appearance.height-26*(.65*1.2))<.02,'Original 26px artwork renders at the requested20% increase over the previous65% scale');
        assert.equal(appearance.artSize,'26px');assert.equal(appearance.zoom,'0.78');
        assert.ok(appearance.label.trim()&&appearance.labelVisible&&appearance.labelBelow&&appearance.contained,'Each original icon remains above a visible page name within its control');
        assert.ok(Math.abs(appearance.centreX)<.5&&Math.abs(appearance.labelCentreX)<.5&&Math.abs(appearance.stackCentreY)<.5,'The icon and page-name stack remains centred in its control');
        assert.equal(appearance.filter,'none');assert.equal(appearance.blend,'normal');
        const screenshot=path.join(output,`${theme}-${name}-${state}.png`);await image.screenshot({path:screenshot});
        const pixels=spawnSync(python,['-c',"from PIL import Image; import sys; p=list(Image.open(sys.argv[1]).convert('RGB').getdata()); r=max(sum(v)/3 for v in p)-min(sum(v)/3 for v in p); assert r>100, r",screenshot],{encoding:'utf8',windowsHide:true});assert.equal(pixels.status,0,pixels.stderr);
        evidence.push({theme,name,state,...appearance});
      }
    }
    await page.locator('nav [data-view="home"]').click();await page.mouse.move(0,0);
    await page.screenshot({path:path.join(output,`navigation-${theme}.png`)});await verifyHomeDashboard(theme);await cycleTheme(page);
  }
  csp.push(...await page.evaluate(()=>window.qaIconCsp||[]));
  assert.deepEqual(errors,[]);assert.deepEqual(csp,[]);assert.deepEqual(saveRequests,[]);
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,projectSetup:{project_no:projectSetup.project.estimate.project_no,created_before_navigation_save_observer:true},evidence,homeEvidence,errors,csp,saveRequests,assets},null,2));console.log(`PASS: header icons and direct Home dashboard navigation across the tested themes at three viewport sizes. ${output}`);
})().catch(async error=>{console.error(error);process.exitCode=1;await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});}).finally(async()=>{fs.writeFileSync(path.join(output,'server.log'),logs);await browser?.close();server.kill();});
