const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { chromium, expect } = require('@playwright/test');
const { chooseLibrary } = require('./section_navigation.cjs');

async function checkLayout(page) {
  const geometry = await page.evaluate(() => {
    const pane = document.querySelector('.app-header').getBoundingClientRect();
    const content = document.querySelector('#view-settings > .card').getBoundingClientRect();
    return {
      left: pane.left, right: pane.right, height: pane.height, content: content.left,
      overflow: document.documentElement.scrollWidth - innerWidth, viewport: innerHeight,
    };
  });
  assert.ok(Math.abs(geometry.left) <= 1 && geometry.right > 40, JSON.stringify(geometry));
  assert.ok(geometry.height >= geometry.viewport - 2, JSON.stringify(geometry));
  assert.ok(geometry.content >= geometry.right && geometry.overflow <= 1, JSON.stringify(geometry));
  return geometry;
}

async function checkStandardLogo(image) {
  await expect(image).toBeVisible();
  await expect(image).toHaveAttribute('src', '/classifire-logo.png');
  await expect(image).toHaveCSS('opacity', '1');
  await expect(image).toHaveCSS('filter', 'none');
  const overlay = await image.evaluate(el => getComputedStyle(el.parentElement, '::after').maskImage);
  assert.equal(overlay, 'none', 'Use the supplied logo directly');

  const screenshot = await image.screenshot();
  const samples = await image.evaluate(async (logo, encoded) => {
    await logo.decode();
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
    const rendered = await createImageBitmap(new Blob([bytes], {type: 'image/png'}));
    // Centres of the dark and red tiles in the supplied 2172 × 724 wordmark.
    const sample = (bitmap, width, height) => {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap, 0, 0, width, height);
      return [205, 340].map(x => Array.from(ctx.getImageData(
        Math.round(x * width / 2172), Math.round(225 * height / 724), 1, 1).data));
    };
    const result = {original: sample(logo, logo.naturalWidth, logo.naturalHeight),
      rendered: sample(rendered, rendered.width, rendered.height)};
    rendered.close();
    return result;
  }, screenshot.toString('base64'));
  for (let i = 0; i < samples.original.length; i++) {
    assert.ok(samples.rendered[i].every((n, channel) => Math.abs(n - samples.original[i][channel]) <= 3),
      'Painted logo tile must match the original PNG: ' + JSON.stringify(samples));
  }
}

async function checkReload(page, id) {
  let releaseBootstrap;
  const gate = new Promise(resolve => { releaseBootstrap = resolve; });
  await page.route('**/api/bootstrap', async route => {
    await gate;
    await route.continue();
  }, {times: 1});
  await page.reload({waitUntil: 'domcontentloaded'});
  try {
    await expect(page.locator('html')).toHaveAttribute('data-theme', id);
    await expect(page.locator('html')).toHaveAttribute('data-theme-layout', 'sidebar');
    await checkStandardLogo(page.locator('#classifire-boot img'));
  } finally {
    releaseBootstrap();
  }
  await page.waitForFunction(() => window.ClassifireBoot?.state === 'ready');
  await expect(page.locator('.dash-kpi').first()).toBeVisible();
}

async function run() {
  const root = path.resolve(__dirname, '../..');
  const output = path.join(root, '.runtime/browser-qa', 'modern-simple-' + Date.now());
  fs.mkdirSync(output, { recursive: true });
  const server = spawn(process.env.CEASEFIRE_PYTHON || 'python',
    [path.join(__dirname, 'fixtures.py'), '--directory', output], { cwd: root, windowsHide: true });
  const lines = readline.createInterface({ input: server.stdout });
  let browser;
  try {
    const [message] = await once(lines, 'line', { signal: AbortSignal.timeout(120000) });
    const {port} = JSON.parse(message);
    assert.notEqual(port, 8765);
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + port);
    await page.waitForFunction(() => window.CeasefireDesktop?.status().ready);
    const navigation = page.getByRole('navigation', { name: 'Main navigation' });
    const settings = navigation.getByRole('button', { name: 'Settings', exact: true });
    await settings.click();
    const html = page.locator('html');
    const theme = page.locator('#theme-toggle');
    const initialTheme = await html.getAttribute('data-theme');
    do {
      await theme.click();
    } while (![initialTheme, 'modern-simple'].includes(await html.getAttribute('data-theme')));
    const paneToggle = page.locator('#modern-pane-toggle');
    for (const [id, label, primary, pane, secondary, card = 'rgb(255, 255, 255)'] of [
      ['modern-simple', 'Modern Simple', 'rgb(34, 34, 34)', 'rgb(255, 255, 255)'],
      ['modern-simple-crimson', 'Modern Simple Crimson', 'rgb(205, 0, 25)', 'rgb(255, 255, 255)', null, 'rgb(21, 24, 30)'],
      ['modern-colour', 'Indigo', 'rgb(65, 69, 152)', 'rgb(240, 243, 255)', 'rgb(226, 241, 240)'],
      ['modern-plum', 'Deep Purple', 'rgb(121, 60, 114)', 'rgb(242, 231, 243)', 'rgb(246, 229, 233)'],
    ]) {
      await expect(html).toHaveAttribute('data-theme', id);
      await expect(theme).toHaveAccessibleName(new RegExp('^Theme: ' + label + '\\.'));
      await expect(paneToggle).toHaveAccessibleName('Collapse navigation');
      await expect(paneToggle).toHaveAttribute('aria-expanded', 'true');
      const expanded = await checkLayout(page);
      await expect(settings.locator('.nav-page-label')).toBeVisible();
      await paneToggle.focus();
      await paneToggle.press('Enter');
      await expect(paneToggle).toBeFocused();
      await expect(paneToggle).toHaveAccessibleName('Expand navigation');
      await expect(paneToggle).toHaveAttribute('aria-expanded', 'false');
      const compact = await checkLayout(page);
      assert.ok(expanded.right - compact.right >= 80, 'Collapsing the sidebar makes it an icon rail');
      assert.ok(expanded.content - compact.content >= 80, 'The workspace gains the sidebar space');
      await expect(navigation.locator('.nav-page-label:visible')).toHaveCount(0);
      await expect(settings.locator('svg')).toBeVisible();
      for (const name of ['Save', 'Project files']) {
        await expect(page.locator('#header-project-actions').getByRole('button', {name, exact: true})).toBeVisible();
      }
      await chooseLibrary(page, 'pricing');
      await expect(page.locator('#pricing-scope')).toBeVisible();
      await expect(paneToggle).toHaveAttribute('aria-expanded', 'false');
      await checkReload(page, id);
      await expect(paneToggle).toHaveAttribute('aria-expanded', 'false');
      await expect(navigation.locator('.nav-page-label:visible')).toHaveCount(0);
      await page.screenshot({path: path.join(output, id + '-compact.png')});
      await paneToggle.press('Space');
      await expect(paneToggle).toHaveAttribute('aria-expanded', 'true');
      await page.screenshot({path: path.join(output, id + '-home.png')});
      await settings.click();
      await page.mouse.move(0, 0);
      await expect(page.locator('#view-settings > .card').first()).toHaveCSS('background-color', card);
      await expect(page.locator('#company-name')).toHaveCSS('border-radius', '6px');
      await expect(page.getByText('These details apply to new PDF exports across the application.', {exact: true})).toHaveCount(0);
      await expect(theme).toHaveCSS('background-color', primary);
      await expect(page.locator('.app-header')).toHaveCSS('background-color', pane);
      if (id === 'modern-simple-crimson') {
        await expect(settings).toHaveCSS('background-color', primary);
        await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(9, 11, 14)');
        await expect(page.locator('#company-name')).toHaveCSS('background-color', 'rgb(32, 37, 45)');
      }
      if (secondary) {
        await expect(page.locator('#application-language-toggle')).toHaveCSS('background-color', secondary);
      }
      await checkStandardLogo(page.locator('.app-header .brand-logo'));
      for (const width of [1440, 1100, 390, 320]) {
        await page.setViewportSize({width, height: 900});
        await checkLayout(page);
        if (width === 1440 || width === 390) {
          await page.screenshot({path: path.join(output, id + '-settings-' + width + '.png')});
        }
      }
      await paneToggle.focus();
      await paneToggle.press('Enter');
      await expect(paneToggle).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('.app-header .brand-logo')).toBeVisible();
      await navigation.getByRole('button', {name: 'Home', exact: true}).click();
      await expect(page.locator('#view-home')).toBeVisible();
      await expect(paneToggle).toHaveAttribute('aria-expanded', 'false');
      await page.setViewportSize({width: 1440, height: 900});
      await expect(paneToggle).toHaveAttribute('aria-expanded', 'true');
      await chooseLibrary(page, 'pricing');
      await expect(page.locator('#pricing-scope')).toBeVisible();
      await page.mouse.move(0, 0);
      await page.screenshot({path: path.join(output, id + '-pricing.png')});
      await settings.click();
      if (id === 'modern-plum') await paneToggle.click();
      await theme.press('Enter');
    }
    await expect(html).not.toHaveAttribute('data-theme-layout', 'sidebar');
    for (const id of ['cyberpunk', 'cyberpunk-classifire', 'ceasefire', 'midnight', 'ocean']) {
      await expect(html).toHaveAttribute('data-theme', id);
      await expect(paneToggle).toHaveAccessibleName('Collapse navigation');
      for (const width of [1868, 720, 390, 320]) {
        await page.setViewportSize({width,height:900});
        await page.mouse.move(10, 750);
        const header = page.locator('.app-header');
        const expanded = await header.boundingBox();
        const toggle = await paneToggle.boundingBox();
        assert.ok(toggle.y - expanded.y <= 12 && expanded.x + expanded.width - toggle.x - toggle.width <= 12);
        assert.ok(toggle.width <= 30 && toggle.height <= 30);
        await paneToggle.press('Enter');
        await expect(navigation).toBeVisible();
        await expect(navigation.locator('.nav-page-label:visible')).toHaveCount(0);
        await expect(navigation.locator('.nav-icon:visible svg')).toHaveCount(11);
        await expect(header.locator('.brand, .header-project-identity, .workspace-save-status').filter({visible:true})).toHaveCount(0);
        const tagline = header.locator('.header-status-row > #header-tagline');
        await expect(tagline).toBeVisible();
        const compact = await header.boundingBox(), icons = await navigation.boundingBox(), line = await tagline.boundingBox();
        assert.ok(compact.height < expanded.height - 20);
        assert.ok(line.y >= icons.y + icons.height - 1 && line.y + line.height <= compact.y + compact.height + 1,
          id + ' tagline should sit below the icons and inside the header at ' + width);
        assert.ok(await tagline.evaluate(node => node.scrollWidth <= node.clientWidth && node.getBoundingClientRect().right <= innerWidth));
        const covered = await navigation.locator('.nav-icon:visible').evaluateAll(buttons => buttons.flatMap(button => {
          const {x, y, width, height} = button.getBoundingClientRect();
          const hit = document.elementFromPoint(x + width / 2, y + height / 2);
          return button.contains(hit) ? [] : [{view:button.dataset.view, x, y, covering:hit?.outerHTML.slice(0,120)}];
        }));
        assert.deepEqual(covered, [], id + ' collapsed icons at ' + width);
        await page.locator('#settings-navigation-toggle').press('ArrowDown');
        await expect(page.locator('#settings-navigation-menu')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(paneToggle).toHaveAccessibleName('Expand navigation');
        await paneToggle.press('Space');
        await expect(navigation).toBeVisible();
      }
      await page.setViewportSize({width:1440,height:900});
      if (id !== 'ocean') await theme.click();
    }
    for (const retired of ['modern-sage', 'modern-terracotta']) {
      await page.evaluate(id => localStorage.setItem('ceasefire.ui.theme.v1', id), retired);
      await checkReload(page, 'modern-simple');
      await expect(paneToggle).toHaveAttribute('aria-expanded', 'false');
      await settings.click();
      await expect(theme).toHaveAccessibleName('Theme: Modern Simple. Next theme: Modern Simple Crimson.');
      assert.equal(await page.evaluate(() => localStorage.getItem('ceasefire.ui.theme.v1')), 'modern-simple');
    }
    assert.deepEqual(errors, []);
    console.log('PASS sidebar palettes, layout, navigation, controls, logo, persistence and retired preference migration. ' + output);
  } finally {
    await browser?.close();
    lines.close();
    server.kill();
  }
}
run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
