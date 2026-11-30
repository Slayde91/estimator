const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'static/theme.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'static/theme.css'), 'utf8');
const key = 'ceasefire.ui.theme.v1';
const printKey = 'classifire.document.theme.v1';
function harness({ stored = null, printStored = null, getDenied = false, setDenied = false, absent = false, i18n } = {}) {
  const attrs = {}, buttonAttrs = {}, listeners = {}, writes = [], notices = [], status = { textContent: '' };
  const button = { dataset: {}, setAttribute(name, value) { buttonAttrs[name] = value; }, addEventListener(name, fn) { assert.equal(name, 'click'); assert.equal(listeners[name], undefined); listeners[name] = fn; } };
  const printButton = {dataset:{}, setAttribute(key, value) {this[key] = value;}, addEventListener(key, fn) {this[key] = fn;}};
  const printLabel = {}, printStatus = {};
  const elements = {'document-theme-toggle':printButton, 'document-theme-name':printLabel, 'document-theme-status':printStatus};
  const forbidden = () => { throw Error('Themes must not touch project, calculator, events or requests'); };
  const context = { document: { documentElement: { setAttribute(name, value) { assert.ok(['data-theme','data-theme-layout'].includes(name)); attrs[name] = value; }, removeAttribute(name) { delete attrs[name]; } }, getElementById(id) { return id === 'theme-toggle' ? absent ? null : button : id === 'theme-status' ? status : elements[id] || null; }, dispatchEvent: forbidden },
    window: { CeasefireNotifications: {show:element=>notices.push(element)}, localStorage: { getItem(name) { assert.ok([key, printKey].includes(name)); if (getDenied) throw Error('Denied'); return name === key ? stored : printStored; }, setItem(name, value) { if (setDenied) throw Error('Denied'); writes.push([name, value]); } }, fetch: forbidden, dispatchEvent: forbidden,
      CeasefireProject: new Proxy({}, { get: forbidden }), CeasefireCalculators: new Proxy({}, { get: forbidden }), CeasefireTakeoffs: new Proxy({}, { get: forbidden }), CeasefireDesktop: new Proxy({}, { get: forbidden }) }, fetch: forbidden };
  if (i18n) context.window.CeasefireI18n = i18n;
  vm.createContext(context);
  const run = () => vm.runInContext(source, context);
  run();
  return { attrs, buttonAttrs, printButton, printLabel, printStatus, writes, notices, status, run, theme: context.window.CeasefireTheme, click: () => listeners.click() };
}
test('theme choices cycle once per activation, wrap, announce and store only their own preference', () => {
  const h = harness();
  assert.equal(h.notices.length,0);
  assert.equal(h.attrs['data-theme'], 'cyberpunk-classifire'); assert.equal(h.status.textContent, ''); assert.equal(h.writes.length, 0);
  assert.equal(h.buttonAttrs['aria-label'], 'Theme: CLASSIFIRE. Next theme: Ocean.');
  const cycle = [
    ['ocean','Ocean','Rouge et Noir'], ['ceasefire','Rouge et Noir','Midnight'],
    ['midnight','Midnight','Minimalist'],
    ['modern-simple','Minimalist','Crimson'], ['modern-simple-crimson','Crimson','Indigo'],
    ['modern-colour','Indigo','Deep Purple'],
    ['modern-plum','Deep Purple','Cyberpunk'], ['cyberpunk','Cyberpunk','CLASSIFIRE'],
    ['cyberpunk-classifire','CLASSIFIRE','Ocean']
  ];
  for (const [id, name, next] of cycle) {
    h.click(); assert.equal(h.attrs['data-theme'], id);
    assert.equal(h.attrs['data-theme-layout'], id.startsWith('modern-') ? 'sidebar' : undefined);
    const documentThemes = {'cyberpunk-classifire':'ceasefire','modern-simple':'slate','modern-simple-crimson':'ceasefire','modern-colour':'ocean','modern-plum':'slate'};
    assert.equal(h.theme.downloadHeaders('xlsx')['X-Estimator-Document-Theme'], documentThemes[id] || id);
    assert.equal(h.theme.downloadHeaders()['X-Estimator-Document-Theme'], 'ceasefire');
    assert.equal(h.printLabel.textContent, 'CLASSIFIRE');
    assert.equal(h.buttonAttrs['aria-label'], `Theme: ${name}. Next theme: ${next}.`);
    assert.equal(h.buttonAttrs.title, h.buttonAttrs['aria-label']); assert.equal(h.status.textContent, `${name} theme selected.`);
    assert.deepEqual(h.writes.at(-1), [key, id]);
  }
  assert.equal(h.writes.length, cycle.length);
});

test('the Rouge et Noir display name restores the existing ceasefire preference without migration', () => {
  const h = harness({ stored: 'ceasefire' });
  assert.equal(h.attrs['data-theme'], 'ceasefire');
  assert.equal(h.buttonAttrs['aria-label'], 'Theme: Rouge et Noir. Next theme: Midnight.');
  assert.equal(h.writes.length, 0);
  assert.doesNotMatch(source, /id: 'classifire'|ceasefire\.ui\.theme\.v2/);
});

test('estimate input/output headings are labelled, translated and keep their existing tab controls', () => {
  const html = fs.readFileSync(path.join(root, 'static/index.html'), 'utf8');
  assert.match(html, /id="main-section-workspace"[^>]*role="region"[^>]*aria-labelledby="main-input-heading"/);
  assert.match(html, /<h2 id="main-input-heading" data-i18n="Estimate Inputs">Estimate Inputs<\/h2><\/div>\s*<div id="main-section-tabs"/);
  assert.match(html, /<h2 id="main-output-heading" data-i18n="Estimate Outputs">Estimate Outputs<\/h2>/);
  assert.doesNotMatch(html, /<p[^>]+data-i18n="Choose the application theme\. PDF exports use Ceasefire red, black and white\."/);
  const localized = require('./helpers/localized_i18n.cjs');
  for (const locale of ['zh-Hans', 'hi', 'es', 'ar', 'th']) {
    const ui = localized(locale);
    assert.notEqual(ui.translate('Estimate Inputs'), 'Estimate Inputs');
    assert.notEqual(ui.translate('Estimate Outputs'), 'Estimate Outputs');
    assert.equal(ui.translate('CLASSIFIRE'), 'CLASSIFIRE');
  }
});
test('document palette cycles independently, persists across reloads and applies only to PDFs', () => {
  const h = harness();
  assert.equal(h.theme.preferredDocumentTheme(), null);
  const palettes = [['ceasefire','CLASSIFIRE'],['midnight','Midnight'],['ocean','Ocean'],['forest','Forest'],['slate','Slate'],['cyberpunk','Cyberpunk'],['monochrome','Monochrome']];
  const appearances = ['cyberpunk-classifire','ocean','ceasefire','midnight','modern-simple','modern-simple-crimson','modern-colour','modern-plum','cyberpunk'];
  for (const appearance of appearances) {
    assert.equal(h.attrs['data-theme'], appearance);
    const xlsx = h.theme.downloadHeaders('xlsx')['X-Estimator-Document-Theme'];
    for (let index=0; index<palettes.length; index++) {
      const [id,name] = palettes[index], [nextId,nextName] = palettes[(index+1)%palettes.length];
      assert.equal(h.printButton.dataset.palette, id);
      assert.equal(h.printLabel.textContent, name);
      assert.equal(h.printButton.title, undefined);
      assert.equal(h.printButton['aria-label'], `Document theme: ${name}. Next theme: ${nextName}.`);
      h.printButton.click();
      assert.equal(h.attrs['data-theme'], appearance);
      assert.deepEqual(h.writes.at(-1), [printKey, nextId]);
      assert.equal(h.printStatus.textContent, `${nextName} theme selected.`);
      assert.equal(h.theme.downloadHeaders()['X-Estimator-Document-Theme'], nextId);
      assert.equal(h.theme.downloadHeaders()['X-Estimator-PDF-Palette'], 'selected');
      assert.equal(h.theme.downloadHeaders('xlsx')['X-Estimator-PDF-Palette'], undefined);
      assert.equal(h.theme.downloadHeaders('xlsx')['X-Estimator-Document-Theme'], xlsx);
    }
    h.click();
    assert.equal(h.theme.preferredDocumentTheme(), 'ceasefire');
  }
  const reopened = harness({stored:'modern-simple', printStored:'monochrome'});
  assert.equal(reopened.printLabel.textContent, 'Monochrome');
  assert.equal(reopened.printButton['aria-label'], 'Document theme: Monochrome. Next theme: CLASSIFIRE.');
  reopened.click();
  assert.equal(reopened.printButton.dataset.palette, 'monochrome');
  assert.equal(reopened.attrs['data-theme'], 'modern-simple-crimson');
  assert.equal(reopened.theme.downloadHeaders()['X-Estimator-Document-Theme'], 'monochrome');
  assert.equal(reopened.theme.downloadHeaders('xlsx')['X-Estimator-Document-Theme'], 'ceasefire');
  const denied = harness({getDenied:true,setDenied:true});
  denied.printButton.click();
  assert.equal(denied.printLabel.textContent,'Midnight');
  assert.equal(denied.printStatus.textContent,'Midnight theme selected.');
  assert.equal(harness({printStored:'unknown'}).theme.preferredDocumentTheme(), null);
});
test('the translated document palette name and current/next accessible label agree', () => {
  const i18n = require('./helpers/localized_i18n.cjs')('es');
  const h = harness({printStored:'midnight', i18n});
  const current = i18n.translate('Midnight'), next = i18n.translate('Ocean');
  const label = i18n.translate('Document theme: {0}. Next theme: {1}.', [current,next]);
  assert.notEqual(label, 'Document theme: Midnight. Next theme: Ocean.');
  assert.equal(h.printLabel.textContent, current);
  assert.equal(h.printButton['aria-label'], label);
  assert.equal(h.printButton.title, undefined);
});
test('a recognized stored appearance restores without emitting writes or announcements', () => {
  const modernCycle = ['modern-simple','modern-simple-crimson','modern-colour','modern-plum','cyberpunk'];
  for (const [index,stored] of modernCycle.slice(0,-1).entries()) {
    const h = harness({stored});
    assert.equal(h.attrs['data-theme'], stored);
    assert.equal(h.attrs['data-theme-layout'], 'sidebar');
    assert.equal(h.writes.length, 0);
    assert.equal(h.status.textContent, '');
    h.click();
    assert.equal(h.attrs['data-theme'], modernCycle[index+1]);
  }
});
test('retired appearance preferences migrate to Minimalist on startup', () => {
  for (const stored of ['forest', 'slate', 'modern-sage', 'modern-terracotta']) {
    const h = harness({stored});
    assert.equal(h.attrs['data-theme'], 'modern-simple');
    assert.deepEqual(h.writes, [[key, 'modern-simple']]);
    assert.equal(h.notices.length, 0);
    const denied = harness({stored, setDenied: true});
    assert.equal(denied.attrs['data-theme'], 'modern-simple');
  }
});
test('unknown and hostile preference strings cannot become DOM attributes or CSS', () => {
  for (const stored of ['', 'dark', 'MIDNIGHT', '__proto__', 'midnight" style="color:red']) assert.equal(harness({ stored }).attrs['data-theme'], 'cyberpunk-classifire');
});
test('denied reads and writes preserve session cycling', () => {
  const h = harness({ getDenied: true, setDenied: true }); for (let i=0;i<9;i++) h.click(); assert.equal(h.attrs['data-theme'], 'cyberpunk-classifire'); assert.equal(h.writes.length, 0);
});
test('a blocked localStorage property itself is handled', () => {
  const context = { document: { documentElement: { setAttribute() {}, removeAttribute() {} }, getElementById(id) { return id === 'theme-toggle' ? { dataset: {}, setAttribute() {}, addEventListener(name, fn) { context.click = fn; } } : null; } }, window: {} };
  Object.defineProperty(context.window, 'localStorage', { get() { throw Error('Denied'); } }); vm.createContext(context); vm.runInContext(source, context); assert.doesNotThrow(() => context.click());
});
test('initializing twice never registers a second activation or touches domain state', () => { const h = harness(); h.run(); h.click(); assert.equal(h.attrs['data-theme'], 'ocean'); assert.equal(h.writes.length, 1); });
test('pages without the theme control remain untouched', () => { assert.doesNotThrow(() => harness({ absent: true })); });
function luminance(hex) { if(hex.length===4) hex='#'+[...hex.slice(1)].map(v=>v+v).join(''); const components = hex.match(/[a-f\d]{2}/gi).map(v => parseInt(v,16)/255).map(v => v <= .04045 ? v/12.92 : ((v+.055)/1.055)**2.4); return .2126*components[0]+.7152*components[1]+.0722*components[2]; }
function contrast(a,b) { const x=luminance(a),y=luminance(b); return (Math.max(x,y)+.05)/(Math.min(x,y)+.05); }
test('theme button colors and standard text meet 4.5:1 contrast, with filters scoped to chrome artwork', () => {
  assert.ok(contrast('#b90a15','#ffffff') >= 4.5);
  for (const id of ['midnight','ocean','modern-simple','modern-simple-crimson','modern-colour','modern-plum']) {
    let block = css.match(new RegExp(`:root\\[data-theme="${id}"\\] \\{([^}]+)\\}`))[1];
    if (id === 'modern-simple-crimson') {
      const laser = fs.readFileSync(path.join(root, 'static/laser.css'), 'utf8');
      block += laser.match(/:root:is\([^{}]*\[data-theme="modern-simple-crimson"\][^{}]*\)\s*\{([^{}]*)\}/)[1];
    }
    const value = name => block.match(new RegExp(`--${name}:\\s*(#[a-f\\d]{3}(?:[a-f\\d]{3})?)\\b`, 'i'))[1];
    assert.ok(contrast(value('theme-button'),'#ffffff') >= 4.5, id+' button');
    assert.ok(contrast(value('ink'),value('paper')) >= 4.5, id+' text');
    assert.ok(contrast(value('muted'),value('paper')) >= 4.5, id+' helper text');
    assert.ok(contrast(value('accent'),value('paper')) >= 4.5, id+' links');
    assert.ok(contrast(value('theme-border'),value('theme-input')) >= 3, id+' input boundary');
  }
  for(const rule of css.matchAll(/([^{}]+)\{([^{}]+)\}/g)) {
    if(!/(?:filter|mix-blend-mode)\s*:/.test(rule[2]))continue;
    assert.match(rule[1], /\.brand-logo|\.header-tagline-character|\.takeoff-icon-button|\.takeoff-transfer-icon|\.takeoff-navigation-image|\.calculator-document-icon/, 'filters belong only to application artwork');
    assert.doesNotMatch(rule[1], /(?:\.takeoff-(?:viewer|overlay|page)|\bcanvas\b)/, 'drawing pixels are not filtered');
  }
});
test('control is native, outside navigation/project actions and independent of Takeoffs edition blocks', () => {
  const html = fs.readFileSync(path.join(root,'static/index.html'),'utf8');
  assert.match(html, /<button id="theme-toggle" type="button"/);
  const preferenceScript = html.indexOf('<script src="/theme.js"></script>');
  assert.ok(preferenceScript >= 0 && preferenceScript < html.indexOf('/brand-boot.css'), 'saved colors load before startup artwork');
  assert.match(source, /addEventListener\('DOMContentLoaded', bind/);
  assert.match(html, /<link rel="stylesheet" href="\/theme.css">/);
  const nav = html.slice(html.indexOf('<nav aria-label="Main navigation">'), html.indexOf('</nav>')); assert.doesNotMatch(nav, /theme-toggle/);
  for (const block of html.matchAll(/<!-- TAKEOFFS:START -->([\s\S]*?)<!-- TAKEOFFS:END -->/g)) assert.doesNotMatch(block[1], /theme-toggle|theme\.js|theme\.css/);
});

test('theme announcements are registered as dismissible notices only after user activation',()=>{
  const h=harness();assert.equal(h.notices.length,0);h.click();
  assert.equal(h.notices.length,1);assert.equal(h.notices[0],h.status);
});
