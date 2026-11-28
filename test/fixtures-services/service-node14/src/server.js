'use strict';
// SYNTHETIC FIXTURE. Not real code.
const http = require('http');
const tls = require('tls');
const util = require('util');
const url = require('url');
const { SlowBuffer } = require('buffer');

function handler(req, res) {
  const q = url.parse(req.url, true).query;
  const opts = util._extend({ ok: true }, { q: q });
  if (util.isArray(opts.q)) {
    util.log('array query');
  }
  res.writeHeader(200, { 'content-type': 'text/plain' });
  res.end(String(Object.keys(res._headers || {}).length));
}

function makePair(context) {
  return tls.createSecurePair(context, true, false, false);
}

function pad(size) {
  return new SlowBuffer(size);
}

function ping(host, cb) {
  http.get({ host: host, path: '/health' }, (r) => cb(r.statusCode));
}

module.exports = { handler, makePair, pad, ping };

if (require.main === module) {
  http.createServer(handler).listen(8080);
}
