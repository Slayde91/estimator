// Shared rendered interactions for the automatically applied item settings pane.
const { expect } = require('@playwright/test');
const assert = require('node:assert/strict');

async function settingsSettled(page, options) {
  await expect.poll(async () => page.evaluate(() => {
    try { window.CeasefireTakeoffs.projectSnapshot(); return true; } catch (error) { return error.message; }
  }), options).toBe(true);
  await expect(page.locator('#takeoffs-workspace')).not.toHaveAttribute('aria-busy', 'true');
}

async function openItemSettings(page, id) {
  if (id) {
    await page.locator(`tr[data-item-id="${id}"]`).getByRole('button', { name: 'Edit item', exact: true }).click();
  } else if (!await page.locator('#takeoff-markup-settings').isVisible()) {
    await page.locator('#view-takeoffs').getByRole('button', { name: 'Settings', exact: true }).click();
  }
  const panel = page.locator('#takeoff-markup-settings');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Item details', exact: true })).toBeVisible();
  return panel;
}

async function editSettings(page, values, id) {
  const panel = await openItemSettings(page, id);
  for (const [label, value] of Object.entries(values)) {
    const field = panel.getByLabel(label, { exact: true });
    await expect(field).toBeEnabled();
    const text = String(value);
    if (await field.evaluate(el => el.tagName) === 'SELECT') {
      // Destination changes load choices asynchronously while the previous
      // choices remain rendered. Await the exact requested value, using the
      // same bounded readiness window as the calculator navigation helpers.
      await expect.poll(() => field.locator('option').evaluateAll(options => options.map(option => option.value)), { timeout: 60000 }).toContain(text);
      await field.selectOption(text);
    } else {
      await field.fill(text);
      await field.press('Tab');
    }
    // Dependent workbook reads and the automatic save can finish in either
    // order. Allow the same window for the saved snapshot as for its choices.
    await settingsSettled(page, { timeout: 60000 });
  }
  const response = await page.request.get(await page.evaluate(() => `${location.origin}/api/takeoffs/sessions/${window.CeasefireTakeoffs.sessionId()}`));
  assert.equal(response.status(), 200, await response.text());
  return response.json();
}

module.exports = { openItemSettings, editSettings, settingsSettled };
