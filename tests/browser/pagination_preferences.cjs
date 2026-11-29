'use strict';

const {chromium, expect} = require('@playwright/test');

// Exercise the actual list selectors in one disposable Chromium profile.
const lists = [
  ['contacts', 'Contacts', '10'],
  ['contacts', 'Companies', '25'],
  ['contacts', 'Leads', '100'],
  ['projects', 'Projects', '200'],
  ['projects', 'Quotes', '10'],
  ['projects', 'Work Orders', '25'],
  ['projects', 'Purchase Orders', '100'],
  ['library', 'Pricing Library', '25'],
  ['library', 'Firestopping Library', '100'],
  ['library', 'Technical Library', '10'],
  ['documents', 'Templates', '200'],
  ['documents', 'Records', '50'],
];

async function sizeSelector(page, section, list) {
  await page.locator(`#${section}-navigation-toggle`).hover();
  const menu = page.locator(`#${section}-navigation-menu`);
  await menu.getByRole('button', {name:section === 'documents' ? 'Forms' : list, exact:true}).click();
  if (section === 'documents') {
    await page.locator('#forms-root').getByRole('button', {name:list, exact:true}).click();
  }
  const selector = page.getByRole('combobox', {name:'Items per page', exact:true});
  await expect(selector, list).toBeVisible();
  return selector;
}

async function visit(profile, port, check) {
  const context = await chromium.launchPersistentContext(profile, {headless:true});
  try {
    const page = context.pages()[0] || await context.newPage();
    await page.goto('http://127.0.0.1:' + port);
    await page.waitForFunction(() => window.CeasefireDesktop?.status()?.ready);
    await check(page);
  } finally {
    await context.close();
  }
}

async function checkPreferences(profile, initialPort, reopenServer) {
  await visit(profile, initialPort, async page => {
    for (const [section, list, preference] of lists) {
      const size = await sizeSelector(page, section, list);
      await expect(size, list).toHaveValue('50');
      if (preference !== '50') await size.selectOption(preference);
    }
  });

  // Desktop can assign a different localhost port to the same workspace on launch.
  const nextPort = await reopenServer();
  await visit(profile, nextPort, async page => {
    for (const [section, list, preference] of lists) {
      const size = await sizeSelector(page, section, list);
      await expect(size, list).toHaveValue(preference);
      if (list === 'Contacts') await size.selectOption('50');
      if (list === 'Records') await size.selectOption('25');
    }
  });
  await visit(profile, nextPort, async page => {
    for (const [section, list, size] of [['contacts','Contacts','50'], ['contacts','Companies','25'],
                                        ['documents','Templates','200'], ['documents','Records','25']]) {
      await expect(await sizeSelector(page, section, list), list).toHaveValue(size);
    }
  });
}

module.exports = {checkPreferences};
