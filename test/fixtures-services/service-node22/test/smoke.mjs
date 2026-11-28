import assert from 'node:assert';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { canRead } = require('../src/fsutil.js');

assert.strictEqual(canRead('.'), true);
console.log('smoke ok');
