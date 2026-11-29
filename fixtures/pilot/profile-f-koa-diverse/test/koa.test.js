const test = require('node:test');
const assert = require('node:assert/strict');
const { koaHealth } = require('../src/index.js');

test('koaHealth returns 200', () => {
  assert.deepEqual(koaHealth({ tags: ['v1'] }), { status: 200, tags: ['v1'] });
});
