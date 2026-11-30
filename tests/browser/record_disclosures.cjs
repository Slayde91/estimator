'use strict';
const {modernThemes}=require('./theme_navigation.cjs');
const {expect} = require('@playwright/test');

async function expandPanels(host, ...labels) {
  for (const label of labels) {
    const summary = host.locator('summary').filter({hasText:new RegExp('^' + label + '(?: \\(\\d+\\))?$')});
    const panel = summary.locator('..');
    await summary.waitFor({state:'visible'});
    if (await panel.getAttribute('open') === null) await summary.click();
    await expect(panel).toHaveJSProperty('open', true);
  }
}
async function checkLinkedRecordAppearance(link) {
  const assert = require('node:assert/strict');
  const page = link.page();
  await page.mouse.move(0, 0);
  const readAppearances = (button,modernThemes) => {
    // An async sidebar refresh can replace the link after the locator resolves.
    if (!button.isConnected) return null;
    const panel = button.closest('.commercial-side-panel');
    const root = document.documentElement, previous = root.getAttribute('data-theme');
    const previousLayout = root.getAttribute('data-theme-layout');
    const accent = document.createElement('span');
    accent.style.color = 'var(--button-accent-ink,var(--accent))';
    panel.append(accent);
    try {
      return ['ceasefire','midnight','ocean',...modernThemes].map(theme => {
        root.setAttribute('data-theme', theme);
        if (modernThemes.includes(theme)) root.dataset.themeLayout='sidebar';
        else root.removeAttribute('data-theme-layout');
        const css = getComputedStyle(button), panelStyle = getComputedStyle(panel);
        return {theme, ink:theme === 'ceasefire' ? panelStyle.color : getComputedStyle(accent).color, color:css.color, underline:css.textDecorationColor,
          line:css.textDecorationLine, align:css.textAlign, weight:css.fontWeight, panelWeight:panelStyle.fontWeight};
      });
    } finally {
      accent.remove();
      if (previousLayout === null) root.removeAttribute('data-theme-layout');
      else root.setAttribute('data-theme-layout',previousLayout);
      if (previous === null) root.removeAttribute('data-theme');
      else root.setAttribute('data-theme', previous);
    }
  };
  let appearances;
  await expect.poll(async () => {
    appearances = await link.evaluate(readAppearances, modernThemes);
    return appearances !== null;
  }, {message:'Measure a connected linked record'}).toBe(true);
  for (const style of appearances) {
    assert.equal(style.color, style.ink, style.theme);
    assert.equal(style.underline, 'rgb(200, 16, 46)', style.theme);
    assert.equal(style.line, 'none', style.theme);
    assert.ok(['start','left'].includes(style.align), style.theme);
    assert.equal(style.weight, style.panelWeight, style.theme);
  }
  await link.hover();
  await expect(link).toHaveCSS('text-decoration-line', 'underline');
  await page.mouse.move(0, 0);
  await expect(link).toHaveCSS('text-decoration-line', 'none');
}
module.exports = {expandPanels, checkLinkedRecordAppearance};
