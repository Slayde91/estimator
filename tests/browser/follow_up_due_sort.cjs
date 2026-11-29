const {chromium, expect} = require('@playwright/test');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {createInterface} = require('node:readline');
const fs = require('node:fs');
const path = require('node:path');
const {openProjectSection} = require('./project_actions.cjs');

const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.runtime/browser-qa', 'follow-up-due-sort-' + Date.now());
fs.mkdirSync(output, {recursive:true});
const server = spawn(process.env.CEASEFIRE_PYTHON || 'python', [path.join(__dirname, 'project_status_fixture.py'), output],
  {cwd:root, windowsHide:true});
let browser, logs = '';
server.stderr.on('data', chunk => { logs += chunk; });
const dates = ['2020-01-01', '2020-04-01', '', '2099-09-09', '2020-03-01'];

async function check(pane, sort, expectedDates) {
  const columns = pane.locator('.commercial-columns-menu');
  await columns.locator('summary').click();
  const firstStatus = columns.getByRole('checkbox').first();
  await firstStatus.uncheck();
  await columns.locator('summary').click();
  const previousSort = await sort.inputValue();
  await sort.selectOption({label:'Follow up due'});
  await expect(columns).toBeHidden();
  const markers = pane.locator('.board-follow-up-due:visible');
  await expect(markers).toHaveCount(expectedDates.length);
  const dateValues = () => markers.evaluateAll(items => items.map(item => item.dataset.followUpDate));
  for (const column of await pane.locator('.project-kanban-column:visible').all()) {
    const dates = await column.locator('.board-follow-up-due:visible').evaluateAll(items => items.map(el => el.dataset.followUpDate));
    expect(dates).toEqual([...dates].sort().reverse());
    await expect(column.locator('article')).toHaveCount(dates.length);
  }
  const picker = pane.locator('.record-view-picker');
  await picker.locator('summary').click();
  await picker.getByRole('button', {name:'Table',exact:true}).click();
  await expect.poll(dateValues).toEqual(expectedDates);
  if (await pane.getAttribute('id') === 'project-list-card') {
    const offsets = await markers.evaluateAll(items => items.map(marker => {
      function textCenter(control) {
        const range = document.createRange();
        range.selectNodeContents(control);
        const box = range.getBoundingClientRect();
        return box.top + box.height / 2;
      }
      return Math.abs(textCenter(marker) - textCenter(marker.nextElementSibling.querySelector('summary')));
    }));
    expect(Math.max(...offsets)).toBeLessThanOrEqual(1);
  }
  await expect(pane.locator('tbody tr')).toHaveCount(expectedDates.length);
  await sort.selectOption(previousSort);
  await columns.locator('summary').click();
  await expect(firstStatus).not.toBeChecked();
  await firstStatus.check();
  await columns.locator('summary').click();
}

async function main() {
  const lines = createInterface({input:server.stdout});
  const [line] = await once(lines, 'line', {signal:AbortSignal.timeout(45000)});
  const base = 'http://127.0.0.1:' + JSON.parse(line).port;
  browser = await chromium.launch({headless:true, executablePath:process.env.CEASEFIRE_BROWSER_PATH});
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  await page.route('**/api/projects{,?*}', async route => {
    const response = await route.fetch(), data = await response.json();
    data.files.forEach((project, i) => { project.follow_up_date = dates[i] || ''; });
    await route.fulfill({response,json:data});
  });
  await page.route('**/api/contacts/directory?board=1', async route => {
    const response = await route.fetch(), data = await response.json();
    data.leads = dates.map((date, i) => ({id:'lead-'+i, name:'Lead '+i, company:'Test', status:data.statuses[i % 2], follow_up_date:date}));
    await route.fulfill({response,json:data});
  });
  await page.route('**/register{,?*}', async route => {
    const response = await route.fetch(), data = await response.json();
    logs += '\nRegister ' + response.status() + ' ' + Object.keys(data);
    if (Array.isArray(data.documents)) {
      const statuses = {quote:['Draft','Review'],work_order:['Draft','Review'],purchase_order:['Draft','Requested']};
      data.documents = Object.keys(statuses).flatMap(kind => dates.map((date, i) => ({
        id:kind+i, reference:kind+i, kind, status:statuses[kind][i % 2], pending_follow_up_date:date,
        latest_follow_up:{follow_up_date:'2099-11-11',next_action:'Newer future task'},
        fields:{details:{client:'Client',site_address:'Test'},order:{supplier:'Supplier'}}, grand_total:'123',
        updated_at:'2025-01-01', source_file:'fixture', source_path:'fixture'
      })));
    }
    await route.fulfill({response,json:data});
  });
  await page.goto(base);
  await page.waitForFunction(() => window.CeasefireDesktop?.status()?.ready);
  const expected = dates.filter(date => date && date < '2099').sort().reverse();
  await openProjectSection(page, 'quotes');
  const projects = page.locator('#project-list-card');
  await expect(projects.locator('.project-kanban-card')).toHaveCount(6);
  await check(projects, page.locator('#project-sort'), expected);
  console.log('Passed Projects');
  for (const [section, id] of [['quote','quote'],['work-orders','work-order'],['purchase-orders','purchase-order']]) {
    await openProjectSection(page,section);
    const pane = page.locator('#commercial-'+id+'-root');
    await expect(pane.locator('.commercial-card')).toHaveCount(5).catch(async error => {
      logs += '\n' + await pane.innerText() + '\n' + errors.join('\n');
      throw error;
    });
    const sort = pane.getByLabel('Sort by');
    await sort.selectOption('Most recently saved');
    await check(pane,sort,expected);
    console.log('Passed '+id);
  }
  await page.locator('button[data-view="contacts"]').click();
  const contacts = page.locator('#contacts-root');
  await contacts.locator('.contacts-tabs').getByRole('button',{name:'Leads',exact:true}).click();
  await expect(contacts.locator('.project-kanban-card')).toHaveCount(5);
  await check(contacts,contacts.getByLabel('Sort by'),expected);
  console.log('Passed Leads');
  expect(errors).toEqual([]);
}
main().catch(error => { console.error(logs.slice(-2000),error); process.exitCode=1; })
  .finally(async () => { await browser?.close(); server.kill(); });
