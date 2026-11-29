const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const glossary = require('../static/help-glossary.js');
const registry = require('../static/takeoff-shortcuts.js');

test('the legend focuses on Takeoffs and is absent from the standard edition', () => {
  const rows = glossary.catalogue(registry);
  assert.deepEqual([...new Set(rows.map(row => row.group))], ['Drawing view', 'Drawing tools', 'Register and selection']);
  assert.deepEqual(glossary.catalogue(registry, false), []);
  for (const name of ['Select', 'Viewport', 'Measure', 'Call-out', 'Legend', 'Preview transfer / Transfer']) {
    assert.ok(rows.some(row => row.name === name), name);
  }
});

test('legend artwork represents an actual Takeoffs control', () => {
  const directory = path.resolve(__dirname, '../static');
  const viewer = fs.readFileSync(path.join(directory, 'takeoffs.js'), 'utf8');
  const legend = fs.readFileSync(path.join(directory, 'help-glossary.js'), 'utf8');
  for (const row of glossary.catalogue(registry)) {
    if (row.icon.asset) {
      assert.ok(fs.existsSync(path.join(directory, 'icons', row.icon.asset)), row.name);
      assert.ok(viewer.includes(row.icon.asset), row.name);
    } else {
      const definition = legend.match(new RegExp('^    ' + row.icon.path + ': "([^"]+)"', 'm'));
      assert.ok(definition && viewer.includes(definition[1]), row.name);
    }
  }
});

test('documented tool shortcuts match the keyboard dispatch registry', () => {
  for (const row of glossary.catalogue(registry)) {
    if (registry.actions[row.action]) assert.deepEqual(row.keys, [registry.shortcut(registry.actions[row.action])], row.name);
  }
  const rows = glossary.catalogue(registry);
  assert.deepEqual(rows.find(row => row.name === 'Measure').keys, ['M']);
  assert.deepEqual(rows.find(row => row.name === 'Visibility').keys, ['Ctrl+Shift+V']);
  assert.deepEqual(rows.find(row => row.name === 'Legend').keys, []);
});

test('search matches descriptions and shortcuts within the selected group', () => {
  const rows = glossary.catalogue(registry);
  const find = (query, category = '') => rows.filter(row => glossary.matches(row, query, category));
  assert.deepEqual(find('  NET   area ', 'Drawing tools').map(row => row.name), ['Trace surface']);
  assert.deepEqual(find('shift+a').map(row => row.name), ['Trace surface']);
  assert.deepEqual(find('shift+a', 'Drawing view'), []);
  assert.deepEqual(find('<script>'), []);
});
