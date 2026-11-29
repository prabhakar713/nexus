const test = require('node:test');
const assert = require('node:assert/strict');
const { isLegacyError } = require('../src/index.js');

test('isLegacyError identifies Error', () => {
  assert.equal(isLegacyError(new Error('fail')), true);
});
