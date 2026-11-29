const test = require('node:test');
const assert = require('node:assert/strict');
const { validateScopes } = require('../src/index.js');

test('validateScopes checks non-empty array', () => {
  assert.equal(validateScopes(['read']), true);
  assert.equal(validateScopes('read'), false);
});
