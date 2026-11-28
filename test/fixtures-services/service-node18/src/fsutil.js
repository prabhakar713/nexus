'use strict';
// SYNTHETIC FIXTURE. Not real code.
const fs = require('fs');

function canRead(p) {
  try { fs.accessSync(p, fs.R_OK); return true; } catch (e) { return false; }
}

function internals() {
  return process.binding('natives');
}

function scratch(n) {
  return new Buffer(n);
}

// Lookalikes that must NOT be reported:
const local = { isArray: (x) => Array.isArray(x) };
function lookalike(x) {
  return local.isArray(x) && fs.constants.R_OK > 0;
}

module.exports = { canRead, internals, scratch, lookalike };
