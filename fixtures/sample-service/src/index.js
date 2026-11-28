// Synthetic example only. Contains no real data.
const util = require('util');
const crypto = require('crypto');
const url = require('url');

function isList(v) { return util.isArray(v); }
function legacyEncrypt(text) { const c = crypto.createCipher('aes-256-cbc', 'example-passphrase'); return c.update(text, 'utf8', 'hex'); }
function host(u) { return url.parse(u).hostname; }
module.exports = { isList, legacyEncrypt, host };
