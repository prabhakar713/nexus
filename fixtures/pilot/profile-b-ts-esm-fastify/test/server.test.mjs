import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('package.json is ESM', () => {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.type, 'module');
});
