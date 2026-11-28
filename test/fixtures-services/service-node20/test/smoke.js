import assert from 'node:assert';
import { encrypt, describe } from '../src/index.js';

assert.strictEqual(typeof encrypt('hello'), 'string');
assert.strictEqual(describe('http://example.invalid/x').max, 100);
console.log('smoke ok');
