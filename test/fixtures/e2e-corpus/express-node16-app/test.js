const assert = require('node:assert');
const { createApp, normalizePayload } = require('./server.js');

const { routes } = createApp();
assert.strictEqual(routes.length, 1);
assert.strictEqual(routes[0].method, 'DELETE');

const res = normalizePayload(['a']);
assert.strictEqual(res.isArr, true);
assert.strictEqual(res.tag, 'ok');
console.log('express-node16-app unit test passed');
