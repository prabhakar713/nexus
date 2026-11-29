const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTarget, normalizeItems, makeHeaderToken } = require('../src/index.js');

test('parseTarget extracts pathname', () => {
  const parsed = parseTarget('https://example.local/orders?id=1');
  assert.equal(parsed.pathname, '/orders');
});

test('normalizeItems wraps scalar', () => {
  assert.deepEqual(normalizeItems('a'), ['a']);
  assert.deepEqual(normalizeItems(['a', 'b']), ['a', 'b']);
});

test('makeHeaderToken encodes utf8', () => {
  assert.equal(makeHeaderToken('ok'), 'b2s=');
});
