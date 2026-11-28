'use strict';
// SYNTHETIC FIXTURE. Not real code.
const http = require('http');
const https = require('https');
const url = require('url');
const util = require('util');
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();

function handler(req, res) {
  const id = url.parse(req.url).pathname;
  als.run({ correlationId: id }, () => {
    res.end(util.isArray([id]) ? 'many' : 'one');
  });
}

function partner(host, cb) {
  https.get({ host: host, path: '/status' }, (r) => cb(r.statusCode));
}

async function viaFetch(u) {
  const r = await fetch(u);
  return r.status;
}

const server = http.createServer(handler);

function shutdown() {
  server.close();
}

module.exports = { handler, partner, viaFetch, shutdown, server };
