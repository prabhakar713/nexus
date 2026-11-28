'use strict';
// SYNTHETIC FIXTURE. Not real code.
const fs = require('fs');

function canRead(p) {
  try { fs.accessSync(p, fs.F_OK); return true; } catch (e) { return false; }
}

function clean(dir, cb) {
  fs.rmdir(dir, { recursive: true }, cb);
}

function internals() {
  return process.binding('constants');
}

function check(v) {
  process.assert(v, 'value required');
}

module.exports = { canRead, clean, internals, check };
