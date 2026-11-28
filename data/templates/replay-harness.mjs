#!/usr/bin/env node
// TEMPLATE, not part of NEXUS: copy this file into your own evidence folder and adapt it (decision P3-D2: NEXUS never starts a service or sends traffic).
//
// It sends the synthetic requests of a requests file to an ALREADY RUNNING local service and writes `scenario-results.json` in the format
// `nexus compare` reads. Run it once on the old Node (--label old) and once on Node 24 (--label new), each time with the matching Node binary:
//
//   node replay-harness.mjs --base-url http://127.0.0.1:3000 --requests scenario-requests.json --service my-service --label old --out runs/old/scenario-results.json
//
// What it records per request: the status, the lower-case response header NAMES (never values), the sha256 of the normalised body, the duration in ms.
// It never writes a body, a header value, a URL or a request. It reads no environment variables and talks to loopback addresses only.
// Normalise volatile content (timestamps, generated ids) before hashing: see `ignoreKeys` and `replacements` in the requests file.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';

const arg = (name) => { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : undefined; };
const fail = (msg) => { process.stderr.write('replay-harness: ' + msg + '\n'); process.exit(2); };

const baseUrl = arg('base-url'), requestsFile = arg('requests'), service = arg('service'), label = arg('label'), out = arg('out');
if (!baseUrl || !requestsFile || !service || !out || (label !== 'old' && label !== 'new')) {
  fail('usage: --base-url <http://127.0.0.1:port> --requests <file> --service <package name> --label old|new --out <scenario-results.json> [--harness <label>]');
}
const base = new URL(baseUrl);
if (base.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) fail('only http on 127.0.0.1, localhost or [::1] is allowed');

const spec = JSON.parse(fs.readFileSync(requestsFile, 'utf8').replace(/^\uFEFF/, ''));
const ignoreKeys = new Set(spec.ignoreKeys || []);
const replacements = [
  [/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, '<timestamp>'],
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>'],
  ...(spec.replacements || []).map((r) => [new RegExp(r.pattern, 'g'), String(r.with)]),
];

const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).filter((k) => !ignoreKeys.has(k)).sort().map((k) => [k, sortKeys(v[k])])) : v;

function normalise(text) {
  let body = text;
  try { body = JSON.stringify(sortKeys(JSON.parse(text))); } catch { /* not JSON: hash the text as it is */ }
  for (const [re, to] of replacements) body = body.replace(re, to);
  return body;
}

function send(req) {
  return new Promise((resolve) => {
    const started = process.hrtime.bigint();
    const payload = req.body === undefined ? undefined : typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
    const headers = { ...(req.headers || {}) };
    if (payload !== undefined) { headers['content-length'] = Buffer.byteLength(payload); if (typeof req.body !== 'string' && !headers['content-type']) headers['content-type'] = 'application/json'; }
    const r = http.request({ protocol: base.protocol, hostname: base.hostname.replace(/^\[|\]$/g, ''), port: base.port, method: req.method || 'GET', path: req.path, headers, timeout: 30000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: Object.keys(res.headers).sort(), text: Buffer.concat(chunks).toString('utf8'), started }));
    });
    const none = () => resolve({ status: 0, headers: [], text: '', started });
    r.on('timeout', () => { r.destroy(); none(); });
    r.on('error', none);
    r.end(payload);
  });
}

const results = [];
for (const req of spec.requests || []) {
  const r = await send(req);
  results.push({
    id: req.id, status: r.status, headers: r.headers,
    bodySha256: crypto.createHash('sha256').update(normalise(r.text)).digest('hex'),
    durationMs: Math.round(Number(process.hrtime.bigint() - r.started) / 1e6),
  });
}

const doc = {
  schema: 1, kind: 'nexus-scenario-results', service,
  runtime: { label, nodeVersion: process.versions.node, nodeMajor: Number(process.versions.node.split('.')[0]) },
  recordedAt: new Date().toISOString(), harness: arg('harness') || 'replay-harness template',
  results,
};
fs.writeFileSync(out, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' });
process.stdout.write('replay-harness: wrote ' + results.length + ' results\n');
