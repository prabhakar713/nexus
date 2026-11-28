'use strict';
// SYNTHETIC FIXTURE. Fake passphrase only. Not real code.
// Destructured require: NX-R001 reports the binding line, not the later calls.
const { createCipher, createDecipher } = require('crypto');

const PASSPHRASE = 'synthetic-passphrase-not-real';

function encrypt(text) {
  const c = createCipher('aes-256-cbc', PASSPHRASE);
  return c.update(text, 'utf8', 'hex') + c.final('hex');
}

function decrypt(hex) {
  const d = createDecipher('aes-256-cbc', PASSPHRASE);
  return d.update(hex, 'hex', 'utf8') + d.final('utf8');
}

module.exports = { encrypt, decrypt };
