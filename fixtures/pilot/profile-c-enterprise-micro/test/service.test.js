const test = require('node:test');
const assert = require('node:assert/strict');
const { formatLedgerError } = require('../src/index.js');

test('formatLedgerError formats Error objects', () => {
  assert.equal(formatLedgerError(new Error('timeout')), 'timeout');
});
