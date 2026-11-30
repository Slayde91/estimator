const {modernThemes,selectTheme}=require('./theme_navigation.cjs');
// Exercise the new appearance through the Settings control on a private fixture.
const {chromium, expect} = require('@playwright/test');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createNewProject, openProjectSection} = require('./project_actions.cjs');
const {chooseCalculator} = require('./calculator_actions.cjs');
const {chooseLibrary, chooseTakeoff} = require('./section_navigation.cjs');

const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', 'cyberpunk-' + Date.now());
fs.mkdirSync(output, {recursive:true});
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname,'fixtures.py'),'--directory',output,'--sample-reference-library'], {cwd:root,windowsHide:true});
let browser, log = '';
server.stderr.on('data',chunk => log += chunk);

async function checkTabCorners(page, selector, {gap, selectedCount = 1, transparent = false, squareLeft = false} = {}) {
  const bar = page.locator(selector);
  await expect(bar.locator('button').first()).toBeVisible();
  if (transparent) await expect(bar).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  if (squareLeft) {
    for (const element of [bar, bar.locator('button').first()]) {
      await expect(element).toHaveCSS('border-top-left-radius','0px');
      await expect(element).toHaveCSS('border-bottom-left-radius','0px');
    }
  }
  const tabs = await bar.locator(':scope > button:visible').evaluateAll(buttons => buttons.map(button => {
    const corner = getComputedStyle(button,'::after'), rect = button.getBoundingClientRect();
    return {label:button.textContent || button.title, left:rect.left, right:rect.right,
      selected:button.matches('[aria-pressed=true],[aria-selected=true],[aria-expanded=true]'),
      painted:corner.content !== 'none' && corner.backgroundImage.startsWith('linear-gradient(135deg')};
  }));
  assert.ok(tabs.length >= 2, selector);
  assert.equal(tabs.filter(tab => tab.selected).length, selectedCount, selector);
  for (const [index,tab] of tabs.entries()) {
    assert.equal(tab.painted,tab.selected,selector+' '+tab.label);
    if (index && gap !== undefined) assert.equal(Math.round(tab.left-tabs[index-1].right),gap,selector);
  }
}

const white = 'rgb(255, 255, 255)';
const yellow = 'rgb(255, 216, 0)';
const hoverRed = 'rgb(205, 0, 25)';

async function checkMenuButton(page, button) {
  await page.mouse.move(0,0);
  await expect(button).toHaveCSS('color',white);
  const viewIcon = button.locator('[data-view-icon]');
  if (await viewIcon.count()) await expect(viewIcon).toHaveCSS('border-color',white);
  await button.hover();
  await expect(button).toHaveCSS('color',hoverRed);
  await expect(button).toHaveCSS('border-color',hoverRed);
  if (await viewIcon.count()) await expect(viewIcon).toHaveCSS('border-color',hoverRed);
}

async function checkBoardButtons(page, board) {
  await checkMenuButton(page,board.locator('.record-view-menu > summary'));
  await checkMenuButton(page,board.locator('.commercial-columns-menu > summary'));
}

async function checkTitleBackground(title) {
  const background = await title.evaluate(el => getComputedStyle(el).background);
  await title.hover();
  await expect(title).toHaveCSS('background',background);
}

async function checkRegisterTitle(title, colour) {
  await title.page().mouse.move(0,0);
  await expect(title).toHaveCSS('color',colour);
  await expect(title).toHaveCSS('text-decoration-line','none');
  await checkTitleBackground(title);
  await expect(title).toHaveCSS('text-decoration-line','underline');
  await expect(title).toHaveCSS('color',colour);
}

async function checkHoverBorder(button) {
  await button.hover();
  await expect(button).toHaveCSS('border-color',hoverRed);
  assert.ok(await button.evaluate(el => parseFloat(getComputedStyle(el).borderTopWidth) > 0));
}

async function checkHeaderGrid(headers) {
  const cells = await headers.evaluateAll(elements => elements.map(el => {
    const style = getComputedStyle(el);
    return {name:el.textContent.trim(), height:el.parentElement.getBoundingClientRect().height, color:style.color, edges:['Top','Right','Bottom','Left'].map(side => ({
      color:style['border'+side+'Color'], width:parseFloat(style['border'+side+'Width']), style:style['border'+side+'Style']
    }))};
  }));
  assert.ok(cells.length);
  for (const cell of cells) {
    assert.ok(cell.height >= 42,cell.name+' header height: '+cell.height);
    assert.equal(cell.color,white,cell.name);
    assert.ok(cell.edges.every(edge => edge.color===white && edge.width>0 && edge.style!=='none'),JSON.stringify(cell));
  }
}

async function tableFormat(table) {
  const rows = table.locator('tbody tr');
  const transparent = 'rgba(0, 0, 0, 0)';
  const headerBackground = await table.locator('thead th').first().evaluate(cell => getComputedStyle(cell).backgroundColor);
  const headers = table.locator('thead th:visible');
  await checkHeaderGrid(headers);
  await expect(table).toHaveCSS('border-collapse','separate');
  await expect(headers.first()).toHaveCSS('border-top-left-radius','7px');
  await expect(headers.last()).toHaveCSS('border-top-right-radius','7px');
  await expect(headers.nth(1)).toHaveCSS('border-radius','0px');
  await table.page().mouse.move(0,0);
  await expect(rows.first()).toHaveCSS('background-color',transparent);
  await expect(rows.first()).toHaveCSS('box-shadow','none');
  await rows.first().locator('td').nth(1).hover();
  await expect(rows.first()).toHaveCSS('box-shadow','none');
  await expect(rows.first()).toHaveCSS('background-color',headerBackground);
  await expect(rows.nth(1)).toHaveCSS('background-color',transparent);
  await rows.nth(1).locator('td').nth(1).hover();
  await expect(rows.first()).toHaveCSS('background-color',transparent);
  await expect(rows.nth(1)).toHaveCSS('background-color',headerBackground);
  await table.page().mouse.move(0,0);
  return rows.evaluateAll(rows => {
    const style = getComputedStyle(rows[0]), cell = getComputedStyle(rows[0].cells[0]);
    return {background:style.backgroundColor, border:style.borderColor, radius:style.borderRadius,
      trim:style.boxShadow, align:cell.verticalAlign, padding:cell.padding, divider:cell.borderBottom,
      lastDivider:getComputedStyle(rows.at(-1).cells[0]).borderBottom};
  });
}

async function checkRecordMenu(page, menu, statusColours) {
  const toggle = menu.locator('summary');
  await expect(toggle).toHaveText('▾');
  await toggle.click();
  const items = menu.locator('.text-button');
  await expect(items.first()).toBeVisible();
  for (const item of await items.all()) {
    await page.mouse.move(0,0);
    const normal = await item.evaluate(el => ({color:getComputedStyle(el).color,background:getComputedStyle(el).background}));
    await expect(item).toHaveCSS('text-decoration-line','none');
    const disabled = await item.isDisabled();
    if (!disabled) await expect(item).toHaveCSS('color',white);
    await item.hover();
    await expect(item).toHaveCSS('color',normal.color);
    await expect(item).toHaveCSS('background',normal.background);
    await expect(item).toHaveCSS('text-decoration-line',disabled ? 'none' : 'underline');
  }
  const select = menu.locator('select');
  const selected = await select.inputValue();
  await select.focus();
  await page.keyboard.press('Space');
  const destinations = select.getByRole('option');
  await expect(destinations.first()).toBeVisible();
  await page.mouse.move(0,0);
  for (const option of await destinations.all()) {
    const status = await option.getAttribute('value');
    assert.ok(statusColours.has(status),'Expected a column for '+status);
    await expect(option).toHaveCSS('background-color',statusColours.get(status));
    await option.hover();
    await expect(option).toHaveCSS('background-color','rgb(0, 0, 0)');
    await expect(option).toHaveCSS('color',white);
    await page.mouse.move(0,0);
    await expect(option).toHaveCSS('background-color',statusColours.get(status));
  }
  await page.keyboard.press('End');
  await expect(destinations.last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(destinations.first()).toBeHidden();
  await expect(select).toHaveValue(selected);
  if (await menu.evaluate(element => element.open)) await toggle.click();
}

async function checkBoardTitles(page) {
  const endpoint = route => new URL(route,page.url()).href;
  async function chooseTable() {
    const picker = page.locator('.record-view-picker:visible');
    await picker.locator('summary').click();
    await picker.getByRole('button',{name:'Table',exact:true}).click();
  }
  async function post(route,data) {
    const reply = await page.request.post(endpoint(route),{data});
    assert.ok(reply.ok(),await reply.text());
    return reply.json();
  }
  await post('/api/projects/link-folder',{});
  for (const status of ['New','Qualified']) {
    const directory = await (await page.request.get(endpoint('/api/contacts/directory?board=1'))).json();
    const fields = {name:'Board '+status,company:'Fixture '+status,status,site_address:'12 Fixture Street',phone:'0400000002',email:'board@example.test'};
    const lead = await post('/api/contacts/leads',{version:directory.version,fields});
    if (status === 'Qualified') await post('/api/contacts/leads/convert',{id:lead.id,version:lead.version});
  }
  await page.locator('nav [data-view=contacts]').click();
  const leadTitle = page.locator('.contacts-board .project-title-button').filter({hasText:'Board New'});
  const leadBoardStyle = await kanbanStyle(page.locator('.contacts-board'));
  await checkCardTrims(page.locator('.contacts-board'));
  await checkBoardButtons(page,page.locator('#contacts-root'));
  await checkRegisterTitle(leadTitle,yellow);
  await checkRegisterTitle(page.locator('.contacts-board').getByRole('button',{name:'Board Qualified',exact:true}),yellow);
  await chooseTable();
  const leads = page.locator('.leads-table tbody tr');
  await checkRegisterTitle(leads.getByRole('button',{name:'Board New',exact:true}),yellow);
  const converted = leads.filter({hasText:'Board Qualified'});
  await checkRegisterTitle(converted.getByRole('button',{name:'Board Qualified',exact:true}),yellow);
  await expect(converted.locator('td').nth(1)).not.toHaveCSS('color',yellow);
  const leadFormat = await tableFormat(page.locator('.leads-table'));
  for (const tab of ['Contacts','Companies']) {
    await page.locator('.contacts-tabs').getByRole('button',{name:tab,exact:true}).click();
    await checkMenuButton(page,page.locator('#contacts-root .contacts-document > summary'));
    const name = page.locator('.contacts-table [data-directory-record]').first();
    await checkRegisterTitle(name,yellow);
  }
  await checkTabCorners(page,'.contacts-tabs',{transparent:true});
  await createNewProject(page,{client:'Card title fixture','site-address':'10 Fixture Street'});
  await openProjectSection(page,'quotes');
  await checkRegisterTitle(page.locator('#project-list .project-kanban-card .project-title-button').first(),yellow);
  await expect(page.locator('#project-list .project-kanban-card label.project-card-estimate').first()).toContainText('Estimate');
  assert.deepEqual(leadBoardStyle,await kanbanStyle(page.locator('#project-list .project-kanban')),'Leads and Projects use the same Kanban presentation');
  const projectColours = await checkCardTrims(page.locator('#project-list'));
  await checkBoardButtons(page,page.locator('#project-list-card'));
  await chooseTable();
  const projectTitle = page.locator('#project-list .record-list-table .project-title-button').first();
  await checkRegisterTitle(projectTitle,yellow);
  const projects = page.locator('#project-list .record-list-table table');
  const projectFormat = await tableFormat(projects);
  const row = projects.locator('tbody tr').first();
  const estimate = row.getByRole('combobox',{name:'Estimate for '+await row.locator('.project-title-button').innerText(),exact:true});
  await expect(estimate).toHaveCSS('height','42px');
  await expect(row.locator('.project-card-estimate')).toHaveText(await estimate.textContent());
  await checkHoverBorder(row.locator('.project-load-button'));
  await checkRecordMenu(page,row.locator('.project-card-menu'),projectColours);
  await row.locator('.project-card-menu summary').click();
  await row.getByRole('button',{name:'Add follow-up',exact:true}).click();
  const followUp = page.getByRole('dialog',{name:'Follow-up actions'});
  const addFollowUp = followUp.getByRole('button',{name:'Add follow-up',exact:true});
  await expect(addFollowUp).toHaveCSS('width','42px');
  await expect(addFollowUp).toHaveCSS('height','42px');
  const notes = followUp.getByRole('textbox',{name:'Next action',exact:true});
  const previousCount = await notes.count();
  await addFollowUp.click();
  await expect(notes).toHaveCount(previousCount+1);
  await followUp.getByRole('button',{name:'Cancel',exact:true}).click();
  await openProjectSection(page,'work-orders');
  await checkBoardButtons(page,page.locator('#commercial-work-order-root'));
  await openProjectSection(page,'quote');
  await checkTabCorners(page,'#project-pages',{transparent:true});
  const quote = page.locator('#commercial-quote-root');
  // Two Quotes exercise both the divider between rows and the edge of the table.
  for (const introduction of ['Board colour check','Row divider check']) {
    await quote.getByRole('button',{name:'New Quote',exact:true}).click();
    await quote.getByLabel('Introduction',{exact:true}).fill(introduction);
    const actions = quote.locator('.commercial-editor-actions');
    await actions.getByRole('button',{name:'Save',exact:true}).click();
    await expect(quote.locator('.commercial-message')).toContainText('Document saved.',{timeout:30000});
    await actions.getByRole('button',{name:'Back to Quotes',exact:true}).click();
    // A cached board is interactive while the register refresh replaces its cards.
    await expect(quote.locator('.commercial-board')).toBeVisible();
    await expect(quote.locator('.commercial-message')).toHaveText('',{timeout:30000});
  }
  await checkRegisterTitle(quote.locator('.project-kanban-card .project-title-button').first(),yellow);
  assert.deepEqual(leadBoardStyle,await kanbanStyle(quote.locator('.commercial-board')),'Leads and Quotes use the same Kanban presentation');
  const quoteColours = await checkCardTrims(quote);
  await checkRecordMenu(page,quote.locator('.commercial-card-menu').first(),quoteColours);
  await chooseTable();
  await checkRegisterTitle(quote.locator('.record-list-table .project-title-button').first(),yellow);
  const quoteFormat = await tableFormat(quote.locator('.record-list-table table'));
  await checkRecordMenu(page,quote.locator('.commercial-card-menu').first(),quoteColours);
  assert.deepEqual(projectFormat,quoteFormat,'Project rows match Quote rows');
  assert.deepEqual(leadFormat,quoteFormat,'Lead rows match Quote rows');
  await page.locator('#estimate-navigation-toggle').hover();
  await page.locator('#estimate-navigation-menu [data-estimator-kind="estimate"]').click();
  await page.locator('#main-tab-materials').click();
  const coverage = page.locator('.materials-table').getByRole('columnheader',{name:'Coverage required',exact:true});
  await checkHeaderGrid(coverage);
  await expect(coverage).toHaveCSS('background-color','rgb(32, 37, 45)');
  await checkTabCorners(page,'#main-section-tabs',{transparent:true,squareLeft:true});
  await checkTabCorners(page,'#main-output-tabs',{transparent:true,squareLeft:true});
}

async function kanbanStyle(board) {
  await expect(board.locator('.project-kanban-card').first()).toBeVisible();
  return board.evaluate(element => {
    const column = element.querySelector('.project-kanban-column');
    const heading = column.querySelector('.project-column-heading');
    const count = heading.querySelector('span');
    const card = element.querySelector('.project-kanban-card');
    const css = (node, ...properties) => Object.fromEntries(properties.map(key => [key,getComputedStyle(node)[key]]));
    return {
      board:css(element,'gap','padding','overflowX'),
      column:css(column,'background','border','padding','borderRadius','boxShadow','flexBasis'),
      heading:css(heading,'padding','margin','fontFamily'),
      count:css(count,'background','border','font','padding','borderRadius'),
      card:css(card,'background','padding','margin','borderColor'),
      title:css(card.querySelector('.project-title-button'),'fontFamily','fontSize','fontWeight','color')
    };
  });
}

async function checkCardTrims(board) {
  const records = board.locator('.project-kanban-card');
  await expect(records.first()).toBeVisible();
  const columns = board.locator('.project-kanban-column');
  for (const column of await columns.all()) {
    await expect(column).toHaveCSS('border-top-color',white);
    const trim = await column.evaluate(el => getComputedStyle(el).backgroundImage);
    if (trim !== 'none') assert.ok(trim.includes('linear-gradient(90deg, '+white),trim);
  }
  const headings = board.locator('.project-kanban-column > .project-column-heading');
  for (const heading of await headings.all()) await expect(heading).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  const cards = await records.evaluateAll(cards => cards.map(card => {
    const column = card.closest('.project-kanban-column');
    const heading = column.querySelector('.project-column-heading');
    return {status:heading.innerText, stripe:getComputedStyle(heading).borderTopColor, trim:getComputedStyle(card).boxShadow};
  }));
  assert.ok(cards.length);
  for (const {status,stripe,trim} of cards) assert.ok(trim.includes(stripe+' 2px 0px 0px 0px inset'), status+' card trim: '+trim);
  return new Map(await headings.evaluateAll(nodes => nodes.map(heading => [
    heading.parentElement.dataset.status, getComputedStyle(heading).borderTopColor
  ])));
}

async function checkButtonHover(page) {
  const red = 'rgb(205, 0, 25)';
  const badge = page.locator('#project-save-state');
  await expect(badge).toHaveText('Not saved to a file');
  await expect(badge).toHaveCSS('color','rgb(237, 0, 27)');
  await expect(badge).toHaveCSS('border','1px solid rgb(237, 0, 27)');
  await expect(badge).toHaveCSS('background-color','rgb(0, 0, 0)');
  const projectTitle = page.locator('#header-project-name');
  await expect(projectTitle).toHaveCSS('color',white);
  await checkTitleBackground(projectTitle);
  await expect(projectTitle).toHaveCSS('color','rgb(255, 216, 0)');
  const navBackground = await page.locator('.app-header nav').evaluate(el => getComputedStyle(el).backgroundColor);
  const primary = page.locator('#theme-toggle');
  await primary.hover();
  await expect(primary).toHaveCSS('color',red);
  await expect(primary).toHaveCSS('background-color',navBackground);
  const libraries = page.locator('#library-navigation-toggle');
  const selected = page.locator('#settings-navigation-toggle');
  await expect(selected).toHaveClass(/\bactive\b/);
  for (const button of [selected,libraries]) {
    await button.hover();
    await expect(button).toHaveCSS('background-color',navBackground);
    await expect(button.locator('.nav-page-label')).toHaveCSS('color',red);
    assert.equal(await button.evaluate(el => getComputedStyle(el,'::before').backgroundColor),red);
    if (button === selected) {
      const foldedFace = await button.evaluate(el => getComputedStyle(el).backgroundImage);
      assert.ok(foldedFace.startsWith('linear-gradient(') && foldedFace.includes(navBackground),foldedFace);
    }
  }
  const menu = page.locator('#library-navigation-menu');
  for (const kind of ['pricing','penetration']) {
    const choice = menu.locator('[data-library-kind="'+kind+'"]');
    await choice.hover();
    await expect(choice).toHaveCSS('color','rgb(255, 255, 255)');
    await expect(choice).toHaveCSS('background-color','rgb(227, 0, 29)');
  }
  await menu.locator('[data-library-kind=penetration]').click();
  const actions = page.locator('#library-penetration .library-item-actions').first();
  await expect(actions.locator('[data-library-delete] svg')).toHaveCSS('stroke',white);
  for (const selector of ['[data-library-delete]','[data-library-link]','[data-library-add]']) {
    const action = actions.locator(selector);
    await action.hover();
    await expect(action).toHaveCSS('color',red);
    await expect(action).toHaveCSS('background-color',navBackground);
  }
  await expect(actions.locator('[data-library-delete] svg')).toBeVisible();
  await actions.locator('[data-library-delete]').hover();
  await expect(actions.locator('[data-library-delete] svg')).toHaveCSS('stroke',red);
  for (const kind of ['penetration','technical']) {
    if (kind === 'technical') await chooseLibrary(page,kind);
    const library = page.locator('#library-'+kind+' .library-browser');
    const title = library.locator('.library-result .library-record-link').first();
    await page.mouse.move(0,0);
    await expect(title).toHaveCSS('color',white);
    await checkTitleBackground(title);
    await expect(title).toHaveCSS('color',yellow);
    const groupLabels = library.locator('.library-filters label > span');
    await expect(groupLabels.first()).toBeVisible();
    for (const label of await groupLabels.all()) await expect(label).toHaveCSS('color',yellow);
    const group = library.locator('.library-filters optgroup').first();
    await expect(group).toHaveCSS('color',yellow);
    await expect(group.locator('option').first()).not.toHaveCSS('color',yellow);
  }
}

async function verify() {
  const lines = createInterface({input:server.stdout});
  const info = await Promise.race([
    once(lines,'line').then(([line]) => JSON.parse(line)),
    once(server,'exit').then(([code]) => { throw Error('Fixture exited ' + code + ' ' + log); })
  ]);
  assert.notEqual(info.port,8765);
  browser = await chromium.launch({headless:true});
  const page = await browser.newPage({viewport:{width:1440,height:930}, reducedMotion:'reduce'});
  const errors = [];
  page.on('pageerror',e => errors.push(e.message));
  await page.goto('http://127.0.0.1:' + info.port);
  await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  const settings = page.locator('nav [data-view=settings]'), toggle = page.locator('#theme-toggle');
  await settings.click();
  await expect(toggle).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme','cyberpunk-classifire');
  await selectTheme(page,'ceasefire');
  await expect(page.locator('html')).toHaveAttribute('data-theme','ceasefire');
  const defaultFont = await page.locator('body').evaluate(el=>getComputedStyle(el).fontFamily);
  const palette = () => page.evaluate(() => {
    const probe = document.createElement('span');
    document.body.append(probe);
    const colours = ['--canvas','--ink','--paper','--theme-edge','--theme-button'].map(token => {
      probe.style.color = 'var('+token+')';
      return getComputedStyle(probe).color;
    });
    probe.remove();
    return colours;
  });
  const brandColours = await palette();
  for (const theme of ['midnight',...modernThemes,'cyberpunk']) {
    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme',theme);
  }
  await expect(toggle).toHaveAttribute('aria-label','Theme: Cyberpunk. Next theme: CLASSIFIRE.');
  await page.reload();
  await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  await settings.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','cyberpunk');
  const sprite = await page.request.get(new URL('/icons/cyberpunk-controls.svg',page.url()).href);
  assert.equal(sprite.status(),200);
  assert.match(sprite.headers()['content-type'],/image\/svg\+xml/);
  const glyphs = () => page.locator('nav .nav-button.nav-icon').evaluateAll(buttons=>buttons.map(button=>{
    const icon = getComputedStyle(button,'::before');
    return {image:icon.maskImage,position:icon.maskPosition};
  }));
  const toolbar = await glyphs();
  assert.ok(toolbar.every(icon=>icon.image.includes('/icons/cyberpunk-controls.svg')));
  assert.equal(new Set(toolbar.map(icon=>icon.position)).size,toolbar.length);
  assert.notEqual(await page.locator('body').evaluate(el=>getComputedStyle(el).fontFamily),defaultFont);
  assert.equal(await page.evaluate(()=>window.CeasefireTheme.downloadHeaders()['X-Estimator-Document-Theme']),'ceasefire');
  const layout = () => page.evaluate(() => {
    const selectors = ['.app-header nav','.nav-button[data-view=settings]','#view-settings .settings-preferences-grid','#view-settings .card','#theme-toggle'];
    return selectors.map(selector => {
      const el = document.querySelector(selector), style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      return {width:box.width, height:box.height, display:style.display, columns:style.gridTemplateColumns, gap:style.gap,
        radius:style.borderRadius, padding:style.padding, font:style.fontFamily, fontSize:style.fontSize, weight:style.fontWeight};
    });
  });
  const originalLayouts = new Map();
  const cyberpunkColours = await palette();
  async function checkWidth(width, branded) {
    await page.setViewportSize({width,height:width === 390 ? 844 : 930});
    await page.mouse.move(0,0);
    await expect(toggle).toBeVisible();
    const trim = await page.locator('.app-header').evaluate(el => getComputedStyle(el,'::before').backgroundImage);
    const colours = trim.match(/rgb\([^)]+\)/g);
    assert.deepEqual([...new Set(colours)], [branded ? 'rgb(237, 0, 27)' : 'rgb(83, 217, 214)'], 'Header trim colours');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth), 'Settings fits at ' + width);
    const calculatorLabel = page.locator('nav [data-view=calculators] .nav-page-label');
    assert.ok(await calculatorLabel.evaluate(el=>{
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getClientRects().length === 1;
    }), 'Calculators fits on one line at ' + width);
    if (branded) assert.deepEqual(await layout(),originalLayouts.get(width), 'Cyberpunk layout and type match at ' + width);
    else originalLayouts.set(width,await layout());
    await page.screenshot({path:path.join(output,(branded ? 'classifire-' : '')+'settings-' + width + '.png')});
  }
  for (const width of [1440,390]) await checkWidth(width,false);
  await page.setViewportSize({width:1440,height:930});
  await page.locator('nav [data-view=home]').click();
  await expect(page.locator('#view-home')).toBeVisible();
  await expect(page.locator('#view-home .dash-kpi').first()).toBeVisible();
  await expect(page.locator('#view-home').getByText('Loading…',{exact:true})).toHaveCount(0);
  await page.mouse.move(0,0);
  await page.screenshot({path:path.join(output,'dashboard.png')});
  await settings.click();
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-label','Theme: CLASSIFIRE. Next theme: Ocean.');
  await page.reload();
  await page.waitForFunction(()=>window.CeasefireDesktop?.status().ready);
  await settings.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme','cyberpunk-classifire');
  assert.equal(await page.evaluate(()=>window.CeasefireTheme.downloadHeaders()['X-Estimator-Document-Theme']),'ceasefire');
  assert.deepEqual(await glyphs(),toolbar,'Both options use the identical Cyberpunk icon set');
  assert.deepEqual(await palette(),brandColours,'The variant uses the CLASSIFIRE palette');
  assert.notDeepEqual(await palette(),cyberpunkColours);
  for (const width of [1440,390]) await checkWidth(width,true);
  await page.setViewportSize({width:1440,height:930});
  await checkButtonHover(page);
  await page.locator('nav [data-view=home]').click();
  await expect(page.locator('#view-home .dash-kpi').first()).toBeVisible();
  await expect(page.locator('#view-home').getByText('Loading…',{exact:true})).toHaveCount(0);
  await page.mouse.move(0,0);
  await page.screenshot({path:path.join(output,'classifire-dashboard.png')});
  const viewRecords = page.locator('.dash-view-records:visible').first();
  const recordsLabel = viewRecords.locator('span').first();
  await expect(recordsLabel).toHaveCSS('color',white);
  await expect(recordsLabel).toHaveCSS('text-decoration-line','none');
  const recordsBackground = await viewRecords.evaluate(button => getComputedStyle(button).background);
  await viewRecords.hover();
  await expect(recordsLabel).toHaveCSS('color',white);
  await expect(recordsLabel).toHaveCSS('text-decoration-line','underline');
  await expect(viewRecords).toHaveCSS('background',recordsBackground);
  await checkHoverBorder(page.locator('.dash-saved-menu > summary'));
  await chooseCalculator(page,'Firestopping');
  await expect(page.locator('#penetration-row-heading')).toHaveText('Item details');
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:930});
    for (const selector of ['#calculator-kind-pages','#penetration-input-groups','#penetration-schedule-view-tabs']) {
      await page.locator(selector+' > button').nth(1).hover();
      await checkTabCorners(page,selector,{gap:5,transparent:true});
    }
  }
  await page.setViewportSize({width:1440,height:930});
  await page.mouse.move(0,0);
  await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
  await page.screenshot({path:path.join(output,'classifire-firestopping-tabs.png')});
  await page.locator('#penetration-settings').click();
  await checkTabCorners(page,'#penetration-input-groups');
  await page.locator('#penetration-schedule-tab-breakdown').click();
  await checkTabCorners(page,'#penetration-schedule-view-tabs');
  for (const name of ['Duct','Steel (spray)','Steel (intumescent)','Steel (board)','Factor Calcs']) {
    await chooseCalculator(page,name);
    await expect(page.locator('#calculator-kind-pages [aria-pressed=true]')).toHaveText(name,{timeout:60000});
    await expect(page.locator('#calculator-grid')).toHaveAttribute('aria-busy','false',{timeout:60000});
    const attribute = name === 'Factor Calcs' ? 'aria-expanded' : 'aria-pressed';
    const worksheet = page.locator('#calculator-pages > button['+attribute+']').nth(1);
    await worksheet.click();
    await expect(worksheet).toHaveAttribute(attribute,'true');
    await checkTabCorners(page,'#calculator-kind-pages');
    await checkTabCorners(page,'#calculator-pages');
    if (name === 'Factor Calcs') {
      await worksheet.click();
      await checkTabCorners(page,'#calculator-pages',{selectedCount:0});
    }
  }
  await chooseTakeoff(page,'Service Plans');
  await checkTabCorners(page,'#takeoff-pages',{transparent:true});
  await chooseLibrary(page,'pricing');
  await checkTabCorners(page,'#library-pages',{transparent:true});
  await page.locator('#documents-navigation-toggle').hover();
  await page.locator('#documents-navigation-menu [data-document-section=forms]').click();
  await checkTabCorners(page,'#document-pages',{transparent:true});
  await page.locator('#scheduler-navigation').click();
  await checkHoverBorder(page.locator('.scheduler-clock').getByRole('button',{name:'Clock in',exact:true}));
  await page.locator('.scheduler-tabs').getByRole('button',{name:'Settings',exact:true}).click();
  await checkHoverBorder(page.locator('.scheduler-settings').getByRole('button',{name:'Save settings',exact:true}));
  await checkTabCorners(page,'.scheduler-tabs',{transparent:true});
  await checkBoardTitles(page);
  await openProjectSection(page,'documentation');
  const sheets = page.locator('#documentation-xlsx-rows');
  await sheets.getByRole('button',{name:'Schedules',exact:true}).click();
  const download = sheets.locator('.excel-button:visible:enabled').first();
  await download.hover();
  await expect(download).toHaveCSS('background-color','rgb(13, 94, 56)');
  await expect(download.locator('.download-format-icon')).toHaveCSS('color','rgb(205, 0, 25)');
  await expect(download.locator('.download-format-icon')).not.toHaveCSS('background-color','rgb(255, 255, 255)');
  await settings.click();
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme','ocean');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme','ceasefire');
  assert.equal(await page.locator('body').evaluate(el=>getComputedStyle(el).fontFamily),defaultFont);
  assert.deepEqual(errors,[]);
  console.log('PASS Cyberpunk UI, keyboard, persistence, icons and responsive Settings: '+output);
}
verify().catch(error=>{console.error(error);process.exitCode=1;}).finally(async()=>{
  await browser?.close();server.kill();
});
