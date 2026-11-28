'use strict';
// SYNTHETIC FIXTURE. Not real code.
const fs = require('fs');
const crypto = require('crypto');

function canRead(p) {
  try { fs.accessSync(p, fs.F_OK); return true; } catch (e) { return false; }
}

function names(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).map((d) => d.path);
}

function wipe(fd, cb) {
  fs.truncate(fd, 0, cb);
}

function internals() {
  return process.binding('constants');
}

function scratch(n) {
  return new Buffer(n);
}

function stream(file) {
  return fs.createReadStream(file);
}

// Lookalikes that must NOT be reported:
function controls(key, iv) {
  const ok = fs.constants.F_OK;
  const c = crypto.createCipheriv('aes-256-cbc', key, iv);
  return { ok, c, isArr: Array.isArray([]) };
}

module.exports = { canRead, names, wipe, internals, scratch, stream, controls };
