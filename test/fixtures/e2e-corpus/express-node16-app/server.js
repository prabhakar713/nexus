const assert = require('node:assert');
const http = require('node:http');
const util = require('util');
const { SlowBuffer } = require('buffer');

// Preserve this header comment during migration
function createApp() {
  const routes = [];
  const app = {
    del(path, handler) {
      routes.push({ method: 'DELETE', path, handler });
    },
  };
  app.del('/items/:id', (_req, res) => {
    res.sendfile('item.json');
  });
  return { app, routes };
}

function normalizePayload(input) {
  process.assert(Boolean(input), 'input required');
  const isArr = util.isArray(input);
  const raw = new SlowBuffer(4);
  raw.write('ok');
  return { isArr, tag: raw.toString('utf8', 0, 2) };
}

if (require.main === module) {
  const server = http.createServer((req, res) => {
    if (req.url === '/health') {
      const payload = normalizePayload([1, 2]);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', node: process.versions.node, ...payload }));
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  const port = Number(process.env.PORT || 0);
  server.listen(port, '127.0.0.1', () => {
    const addr = server.address();
    console.log(JSON.stringify({ event: 'listening', port: addr.port, node: process.versions.node }));
    if (process.env.E2E_SELF_EXIT === '1') {
      server.close(() => process.exit(0));
    }
  });
}

module.exports = { createApp, normalizePayload };
