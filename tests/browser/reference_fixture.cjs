const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function referenceFixtureArgs(...sampleOptions) {
  const snapshot = process.env.CEASEFIRE_QA_LIBRARY_SNAPSHOT;
  return snapshot ? ['--workstation-library-snapshot', snapshot] : ['--sample-reference-library', ...sampleOptions];
}

async function verifyWorkstationCatalogue(fixture) {
  if (!process.env.CEASEFIRE_QA_LIBRARY_SNAPSHOT) return;
  const started = Date.now();
  const response = await fetch(`http://127.0.0.1:${fixture.port}/api/libraries`, { signal: AbortSignal.timeout(300000) });
  assert.equal(response.status, 200);
  const { libraries } = await response.json();
  for (const kind of ['technical', 'penetration']) {
    const library = libraries.find(item => item.id === kind);
    assert.ok(library?.available && library.count > 0, kind + ' catalogue unavailable');
  }
  fs.writeFileSync(path.join(fixture.directory, 'workstation-library.json'), JSON.stringify({
    initializationMs: Date.now() - started, libraries
  }, null, 2));
}

module.exports = { referenceFixtureArgs, verifyWorkstationCatalogue };
