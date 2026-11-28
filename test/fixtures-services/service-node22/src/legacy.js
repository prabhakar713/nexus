'use strict';
// SYNTHETIC FIXTURE. Not real code.
const util = require('util');
const url = require('url');
const buffer = require('buffer');
const tls = require('tls');
const lib = require('./esm-lib.mjs');

function describe(req, res) {
  const parsed = url.parse(req.url, true);
  const merged = util._extend({ lib: lib.greeting }, { q: parsed.query });
  const multi = util.isArray(merged.q);
  util.log(String(multi));
  process.assert(merged.lib, 'lib required');
  res.end(String(Object.keys(res._headers || {}).length));
}

function pad(n) {
  return new buffer.SlowBuffer(n);
}

function pair(ctx) {
  return tls.createSecurePair(ctx, true, false, false);
}

module.exports = { describe, pad, pair };
