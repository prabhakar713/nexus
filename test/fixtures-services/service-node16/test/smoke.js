'use strict';
const assert = require('assert');
const { encrypt, decrypt } = require('../src/crypto-util');

assert.strictEqual(decrypt(encrypt('hello')), 'hello');
console.log('smoke ok');
