'use strict';
// SYNTHETIC FIXTURE. Fake passphrase only. Not real code.
const crypto = require('crypto');

const PASSPHRASE = 'synthetic-passphrase-not-real';

function encrypt(text) {
  const cipher = crypto.createCipher('aes-256-cbc', PASSPHRASE);
  return cipher.update(text, 'utf8', 'hex') + cipher.final('hex');
}

function decrypt(hex) {
  const decipher = crypto.createDecipher('aes-256-cbc', PASSPHRASE);
  return decipher.update(hex, 'hex', 'utf8') + decipher.final('utf8');
}

module.exports = { encrypt, decrypt };
