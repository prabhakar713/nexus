'use strict';
// SYNTHETIC FIXTURE. Not real code.
const fs = require('fs');

function canWrite(p) {
  try { fs.accessSync(p, fs.W_OK); return true; } catch (e) { return false; }
}

function clean(dir, cb) {
  fs.rmdir(dir, { recursive: true }, cb);
}

function internals() {
  return process.binding('fs');
}

function scratch(n) {
  return new Buffer(n);
}

module.exports = { canWrite, clean, internals, scratch };
