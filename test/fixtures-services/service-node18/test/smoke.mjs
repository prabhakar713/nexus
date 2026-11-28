import assert from 'node:assert';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { encrypt, decrypt } = require('../src/crypto-util.js');

assert.strictEqual(decrypt(encrypt('hello')), 'hello');
console.log('smoke ok');
