const modernThemes = ['modern-simple','modern-simple-crimson','modern-colour','modern-plum'];
const themeIds = ['cyberpunk-classifire','ocean','ceasefire','midnight',...modernThemes,'cyberpunk'];

// Exercise the visible Settings control, then return through the main navigation.
// Keeps each existing browser test on its original workspace and draft.
async function cycleTheme(page) {
  const view = await page.locator('.view:not([hidden])').getAttribute('id');
  await page.locator('nav [data-view="settings"]').click();
  await page.locator('#theme-toggle').click();
  if (view !== 'view-settings') {
    const destination = page.locator(`nav [data-view="${view.replace('view-', '')}"]`);
    await destination.click();
    // Header destinations with submenus open their disclosure on first click.
    // Dismiss it by keyboard so it cannot cover workspace fields.
    if (await destination.getAttribute('aria-expanded') === 'true') await destination.press('Escape');
    await page.mouse.move(0, 0);
  }
}
async function selectTheme(page, id) {
  for (const _ of themeIds) {
    if (await page.locator('html').getAttribute('data-theme') === id) return;
    await cycleTheme(page);
  }
  throw new Error('Theme unavailable: ' + id);
}
async function themeColors(page, names) {
  return page.evaluate(names => {
    const probe = document.body.appendChild(document.createElement('span'));
    try {
      return Object.fromEntries(names.map(name => {
        if (!getComputedStyle(probe).getPropertyValue('--' + name).trim()) throw Error('Missing theme colour ' + name);
        probe.style.color = 'var(--' + name + ')';
        return [name, getComputedStyle(probe).color];
      }));
    } finally {
      probe.remove();
    }
  }, names);
}
// For appearance-only checks, preview the palette and layout without leaving the
// editor or changing its saved preference. Navigation tests use cycleTheme.
function previewTheme(theme) {
  const root = document.documentElement;
  if (theme === null) root.removeAttribute('data-theme');
  else root.dataset.theme = theme;
  const sidebar = theme?.startsWith('modern-') === true;
  if (sidebar) root.dataset.themeLayout = 'sidebar';
  else root.removeAttribute('data-theme-layout');
  document.querySelector('.app-header')?.classList.toggle('app-top-bar',!sidebar);
}
module.exports = { cycleTheme, selectTheme, themeColors, previewTheme, modernThemes, themeIds };
