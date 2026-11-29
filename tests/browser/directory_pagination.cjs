const {expect} = require('@playwright/test');

async function checkDirectoryPagination(browser, base) {
  const page = await browser.newPage();
  try {
    const people = Array.from({length: 51}, (_, i) => {
      const number = String(i + 1).padStart(2, '0');
      return {id: 'directory-' + number, name: 'Person ' + number, company: 'Company ' + number};
    });
    const source = await (await page.request.get(base + '/api/contacts/directory?board=1')).json();
    const directory = {...source, contacts: people, accounts: people,
      leads: people.slice(0, 50).map(person => ({...person, status: 'New'})),
      converted_leads: [{lead_id: people[50].id, project_no: 'Converted 51', snapshot: people[50]}]};
    await page.route('**/api/contacts/directory*', route => route.fulfill({json: directory}));
    await page.goto(base);
    await page.waitForFunction(() => window.CeasefireDesktop?.status()?.ready);
    await page.locator('button[data-view="contacts"]').click();
    const root = page.locator('#contacts-root');
    const footer = root.locator('.list-pagination');
    const pages = footer.getByRole('combobox', {name: 'Page', exact: true});
    const size = footer.getByRole('combobox', {name: 'Items per page', exact: true});
    await expect(size).toHaveValue('50');
    await expect(root.locator('.contacts-board article')).toHaveCount(50);
    await expect(root.locator('[data-status="New"] .badge')).toHaveText('50');
    await expect(root.locator('[data-status="Converted"]')).toContainText('No leads on this page');
    await size.selectOption('10');
    await expect(root.locator('.contacts-board article')).toHaveCount(10);
    await pages.selectOption('2');
    await root.getByRole('button', {name: 'Person 11', exact: true}).click();
    const details = root.locator('.contacts-account-pane');
    await expect(details.locator('input[name="name"]')).toHaveValue('Person 11');
    await details.getByRole('button', {name: 'Back to Leads', exact: true}).first().click();
    await expect(pages).toHaveValue('2');
    await pages.selectOption('6');
    await expect(root.locator('.contacts-board article')).toHaveCount(1);
    await expect(root.locator('[data-status="Converted"] article')).toContainText('Converted 51');
    await root.locator('.record-view-menu summary').click();
    await root.getByRole('button', {name: 'Table', exact: true}).click();
    await expect(root.locator('.record-list-table tbody tr')).toHaveCount(1);
    await expect(root.locator('.record-list-table tbody tr')).toContainText('Converted 51');
    await root.locator('.lead-sort-field select').selectOption('reverse');
    await expect(pages).toHaveValue('1');
    await expect(root.locator('.record-list-table tbody tr').first()).toContainText('Person 51');
    await pages.selectOption('2');
    await root.locator('.lead-columns-menu summary').click();
    await root.getByRole('checkbox', {name: 'New', exact: true}).uncheck();
    await expect(pages).toHaveValue('1');
    await expect(pages).toBeDisabled();
    await expect(root.locator('.record-list-table tbody tr')).toHaveCount(1);
    await expect(root.locator('.record-list-table tbody tr')).toContainText('Converted 51');
    for (const [tab, search, last] of [['Contacts', 'Search contacts', 'Person 51'],
                                       ['Companies', 'Search companies', 'Company 51']]) {
      await root.getByRole('button', {name: tab, exact: true}).click();
      await expect(size).toHaveValue('50');
      await expect(root.locator('.contacts-table tbody tr')).toHaveCount(50);
      await size.selectOption('25');
      await expect(root.locator('.contacts-table tbody tr')).toHaveCount(25);
      await pages.selectOption('3');
      await expect(root.locator('.contacts-table tbody tr')).toHaveCount(1);
      await expect(root.locator('.contacts-table tbody tr')).toContainText(last);
      await root.getByRole('searchbox', {name: search}).fill('01');
      await expect(pages).toHaveValue('1');
      await expect(root.locator('.contacts-table tbody tr')).toHaveCount(1);
      await expect(root.locator('.contacts-table tbody tr')).toContainText('01');
      await root.getByRole('searchbox', {name: search}).fill('unknown fixture');
      await expect(root.locator('.contacts-table tbody tr')).toHaveCount(0);
      await expect(pages).toBeDisabled();
    }
  } finally {
    await page.close();
  }
}

module.exports = {checkDirectoryPagination};
