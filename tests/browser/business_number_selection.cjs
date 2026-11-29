const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium, expect} = require('@playwright/test');

// Drive a real form with explicitly controlled register latency and native validation.
async function run(browser) {
  const page = await browser.newPage();
  const markup = '<form><input id="number" value="88 000 014 675"><input id="company" required>' +
    '<textarea id="physical"></textarea><textarea id="postal"></textarea><input id="phone">' +
    '<button>Save</button></form>';
  await page.route('http://fixture.test/', route => route.fulfill({contentType:'text/html',body:markup}));
  const records = {
    Saved:{number:'88000014675',name:'Saved company',country:'AU',account_id:'saved'},
    Current:{number:'9429041910016',name:'Current company',country:'NZ'},
    Withdrawn:{number:'51824753556',name:'Withdrawn company',country:'AU'}
  };
  const details = [];
  await page.route('**/api/contacts/business-numbers', async route => {
    const {source,query} = route.request().postDataJSON();
    if (source === 'detail') {
      details.push({query,release:body=>route.fulfill({json:body}).catch(()=>{})});
      return;
    }
    const record = records[query];
    const match = record && (source === 'saved') === (record === records.Saved);
    await route.fulfill({json:{items:match ? [record] : []}});
  });
  await page.goto('http://fixture.test/');
  await page.addScriptTag({path:path.resolve(__dirname,'../../static/business-number-search.js')});
  await page.evaluate(() => {
    window.captures = [];
    const find = id => document.getElementById(id);
    window.ClassifireBusinessNumbers.attach(find('number'),{
      companyInput:find('company'),
      onSelect(record) {
        find('company').value = record.name;
        window.ClassifireBusinessNumbers.applyAddress(find('physical'),record,record.business_address);
        window.ClassifireBusinessNumbers.applyAddress(find('postal'),record,record.postal_address);
      }
    });
    document.querySelector('form').addEventListener('submit',event=>{
      event.preventDefault();
      window.captures.push(['number','company','physical','postal','phone'].map(id=>find(id).value));
    });
  });
  const number = page.locator('#number'), save = page.getByRole('button',{name:'Save'});
  const captures = () => page.evaluate(()=>window.captures);
  async function choose(query) {
    const next = details.length + 1;
    await number.fill(query);
    await expect(page.getByRole('option',{name:new RegExp(records[query].name)})).toBeVisible();
    await number.press('ArrowDown');
    await number.press('Enter');
    await expect.poll(()=>details.length).toBe(next);
    assert.equal(details.at(-1).query,records[query].number);
    return details.at(-1).release;
  }

  // A canceled name is a search, whereas a manually typed identifier is an editable value.
  await number.fill('Does not match'); await number.press('Escape');
  await expect(number).toHaveValue('88 000 014 675');
  await number.fill('Current');
  await expect(page.getByRole('option',{name:/Current company/})).toBeVisible();
  await number.press('Tab');
  await expect(number).toHaveValue('88 000 014 675');
  await number.fill('Organisation legacy reference');
  await expect(page.getByRole('status')).toHaveText(/No matching companies/);
  await number.press('Tab');
  await expect(number).toHaveValue('Organisation legacy reference');
  await number.fill('ACN 123 456 789'); await number.press('Tab');
  await expect(number).toHaveValue('ACN 123 456 789');

  // A fast saved match still resolves public detail. Typing in the phone field and
  // clicking Save twice must preserve the physical address and submit exactly once.
  const saved = await choose('Saved');
  await page.locator('#phone').fill('04 1234 5678');
  await save.click(); await save.click();
  assert.deepEqual(await captures(),[]);
  await saved({items:[{...records.Saved,name:'Different public spelling',business_address:'8 Test Street',postal_address:'PO Box 10'}]});
  await expect.poll(captures).toEqual([['88000014675','Saved company','8 Test Street','PO Box 10','04 1234 5678']]);

  // A manual address edit during lookup wins only for the address the user edited.
  const current = await choose('Current');
  await page.locator('#postal').fill('Manual postal address');
  await current({items:[{...records.Current,business_address:'10 Test Quay',postal_address:'PO Box 12'}]});
  await expect(page.locator('#physical')).toHaveValue('10 Test Quay');
  await expect(page.locator('#postal')).toHaveValue('Manual postal address');

  // Withdrawn public suggestions must not replace a company or trigger a pending save.
  const withdrawn = await choose('Withdrawn');
  await save.click();
  await withdrawn({items:[]});
  await expect(number).toHaveValue(records.Current.number);
  await expect(page.locator('#company')).toHaveValue('Current company');
  assert.equal((await captures()).length,1);

  // A manual identity change while resolving wins even when the old response arrives later.
  const discarded = await choose('Current');
  await page.locator('#company').fill('Manual company');
  await discarded({items:[{...records.Current,business_address:'Stale location'}]});
  await expect(page.locator('#company')).toHaveValue('Manual company');
  await expect(page.locator('#physical')).toHaveValue('10 Test Quay');
  await page.evaluate(() => {
    const api = window.ClassifireBusinessNumbers;
    const element = id => document.getElementById(id);
    api.attachName(element('company'), {
      registrationInput:element('number'),
      savedAccounts:() => [
        {id:'legacy',company:'Local Shop',abn_acn:'Reference 1',billing_address:'Local street'},
        {id:'blank',company:'Local Supplier',abn_acn:''}, {id:'excluded',company:'Local Hidden'}
      ],
      acceptResult:record => record.account_id !== 'excluded',
      onSelect(record) {
        element('number').value = api.numberFor(record,{abn_acn:'Prior company reference'});
        api.applyAddress(element('physical'),record,record.business_address || record.billing_address);
      }
    });
  });
  const company = page.locator('#company');
  await company.fill('Local');
  await expect(page.getByRole('option',{name:'Local Shop'})).toBeVisible();
  await expect(page.getByRole('option',{name:'Local Hidden'})).toHaveCount(0);
  await page.getByRole('option',{name:'Local Shop'}).click();
  await expect(number).toHaveValue('Reference 1');
  await expect(page.locator('#physical')).toHaveValue('Local street');
  await company.fill('Local');
  await page.getByRole('option',{name:'Local Supplier'}).click();
  await expect(number).toHaveValue('');
  await expect(page.locator('#physical')).toHaveValue('');

  await company.fill('Current');
  await expect(page.getByRole('option',{name:/Current company/})).toBeVisible();
  await company.press('Tab');
  await expect(company).toHaveValue('Current');
  await expect(number).toHaveValue('');
  await company.fill('Current');
  await page.getByRole('option',{name:/Current company/}).click();
  await expect.poll(() => details.length).toBe(5);
  await number.fill('1234');
  await details.at(-1).release({items:[{...records.Current,business_address:'Wrong address'}]});
  await expect(number).toHaveValue('1234');
  await expect(page.locator('#physical')).toHaveValue('');
  await page.close();
}
(async () => {
  const browser = await chromium.launch({headless:true});
  try { await run(browser); console.log('business number selection races passed'); }
  finally { await browser.close(); }
})().catch(error=>{ console.error(error); process.exitCode=1; });
