import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { NexusRefusal } from './error-catalogue.js';

/**
 * Runtime behaviour probe (M046 / GA:T83): measures real Node.js runtime behaviours
 * (OpenSSL 3 algorithms, HTTP keep-alive/timeouts, DNS order, streams highWaterMark,
 * Intl U+202F, V8 heap/JSON errors, globals, tls.createSecurePair) on a chosen Node binary
 * and diffs two probe snapshots with KB mappings.
 */

export const RuntimeProbeSchema = z.object({
  schema: z.literal(1),
  kind: z.literal('nexus-runtime-probe'),
  nodeVersion: z.string(),
  nodeMajor: z.number().int(),
  platform: z.string(),
  arch: z.string(),
  opensslVersion: z.string().nullable(),
  cryptoSupport: z.object({
    md4: z.boolean(),
    md5: z.boolean(),
    sha1: z.boolean(),
    sha256: z.boolean(),
    bfCbc: z.boolean(),
    aes256Cbc: z.boolean(),
    createCipher: z.boolean(),
    pbkdf2NoDigestThrows: z.boolean(),
  }).strict(),
  httpDefaults: z.object({
    globalAgentKeepAlive: z.boolean(),
    serverRequestTimeout: z.number().nullable(),
    serverHeadersTimeout: z.number().nullable(),
    serverKeepAliveTimeout: z.number().nullable(),
  }).strict(),
  dns: z.object({
    defaultResultOrder: z.string().nullable(),
    autoSelectFamily: z.boolean().nullable(),
  }).strict(),
  streams: z.object({
    readableHighWaterMark: z.number(),
    writableHighWaterMark: z.number(),
  }).strict(),
  intl: z.object({
    icuVersion: z.string().nullable(),
    enUsTimeHasNnbsp: z.boolean(),
  }).strict(),
  v8: z.object({
    heapSizeLimitBytes: z.number(),
    jsonParseErrorStyle: z.string(),
  }).strict(),
  globals: z.object({
    hasFetch: z.boolean(),
    hasAbortController: z.boolean(),
    hasStructuredClone: z.boolean(),
  }).strict(),
  tls: z.object({
    createSecurePair: z.boolean(),
  }).strict(),
}).strict();

export type RuntimeProbeReport = z.infer<typeof RuntimeProbeSchema>;

export interface ProbeDiffItem {
  key: string;
  oldValue: unknown;
  newValue: unknown;
  kbIds: string[];
  impact: 'breaking' | 'behaviour' | 'info';
  note: string;
}

export interface ProbeDiffReport {
  schema: 1;
  kind: 'nexus-probe-diff';
  oldNode: { version: string; major: number; platform: string };
  newNode: { version: string; major: number; platform: string };
  verdict: 'CLEAN' | 'DIFFERENT';
  diffs: ProbeDiffItem[];
}

// Node 14+ compatible CommonJS probe script (no optional chaining on old syntax if needed, only standard ES2019).
const PROBE_SCRIPT = `
const crypto = require('crypto');
const http = require('http');
const dns = require('dns');
const net = require('net');
const stream = require('stream');
const tls = require('tls');
const v8 = require('v8');
function tryBool(fn) { try { return Boolean(fn()); } catch (_) { return false; } }
function tryHash(alg) { return tryBool(function () { crypto.createHash(alg).update('a').digest(); return true; }); }
function tryCipher(alg, klen, ivlen) {
  return tryBool(function () {
    const c = crypto.createCipheriv(alg, Buffer.alloc(klen), ivlen ? Buffer.alloc(ivlen) : null);
    c.update('a'); c.final();
    return true;
  });
}
let pbkdf2Throws = false;
try { crypto.pbkdf2Sync('p', 's', 1, 16); } catch (_) { pbkdf2Throws = true; }
const srv = http.createServer();
const r = new stream.Readable({ read: function () {} });
const w = new stream.Writable({ write: function (_c, _e, cb) { cb(); } });
let jsonStyle = 'unknown';
try { JSON.parse('undefined'); } catch (e) { jsonStyle = String(e && e.message || '').indexOf('is not valid JSON') >= 0 ? 'v8-modern' : 'v8-legacy'; }
let timeSample = '';
try { timeSample = new Date('2024-01-15T13:05:00Z').toLocaleTimeString('en-US', { timeZone: 'UTC' }); } catch (_) {}
const out = {
  schema: 1,
  kind: 'nexus-runtime-probe',
  nodeVersion: process.version,
  nodeMajor: Number(process.versions.node.split('.')[0]),
  platform: process.platform,
  arch: process.arch,
  opensslVersion: process.versions.openssl || null,
  cryptoSupport: {
    md4: tryHash('md4'),
    md5: tryHash('md5'),
    sha1: tryHash('sha1'),
    sha256: tryHash('sha256'),
    bfCbc: tryCipher('bf-cbc', 16, 8),
    aes256Cbc: tryCipher('aes-256-cbc', 32, 16),
    createCipher: typeof crypto.createCipher === 'function',
    pbkdf2NoDigestThrows: pbkdf2Throws
  },
  httpDefaults: {
    globalAgentKeepAlive: Boolean(http.globalAgent && http.globalAgent.keepAlive),
    serverRequestTimeout: typeof srv.requestTimeout === 'number' ? srv.requestTimeout : null,
    serverHeadersTimeout: typeof srv.headersTimeout === 'number' ? srv.headersTimeout : null,
    serverKeepAliveTimeout: typeof srv.keepAliveTimeout === 'number' ? srv.keepAliveTimeout : null
  },
  dns: {
    defaultResultOrder: typeof dns.getDefaultResultOrder === 'function' ? dns.getDefaultResultOrder() : null,
    autoSelectFamily: typeof net.getDefaultAutoSelectFamily === 'function' ? net.getDefaultAutoSelectFamily() : null
  },
  streams: {
    readableHighWaterMark: r.readableHighWaterMark,
    writableHighWaterMark: w.writableHighWaterMark
  },
  intl: {
    icuVersion: process.versions.icu || null,
    enUsTimeHasNnbsp: timeSample.indexOf('\\u202f') >= 0
  },
  v8: {
    heapSizeLimitBytes: v8.getHeapStatistics().heap_size_limit,
    jsonParseErrorStyle: jsonStyle
  },
  globals: {
    hasFetch: typeof globalThis.fetch === 'function',
    hasAbortController: typeof globalThis.AbortController === 'function',
    hasStructuredClone: typeof globalThis.structuredClone === 'function'
  },
  tls: {
    createSecurePair: typeof tls.createSecurePair === 'function'
  }
};
process.stdout.write(JSON.stringify(out));
`;

export function runRuntimeProbe(opts: { nodeBin?: string } = {}): RuntimeProbeReport {
  const nodeBin = opts.nodeBin ?? process.execPath;
  if (nodeBin !== process.execPath && !existsSync(nodeBin)) {
    throw new NexusRefusal('NX-E101', `Node binary not found: ${nodeBin}`, 'Pass an existing Node binary via --node-bin <path>.');
  }
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH ?? '',
    LANG: process.env.LANG ?? 'C.UTF-8',
    TZ: process.env.TZ ?? 'UTC',
  };
  const r = spawnSync(nodeBin, ['-e', PROBE_SCRIPT], { encoding: 'utf8', shell: false, timeout: 15_000, env });
  if (r.error || r.status !== 0) {
    throw new NexusRefusal('NX-E110', `Probe execution failed on ${nodeBin} (exit ${String(r.status)}).`, 'Verify --node-bin points to a runnable Node executable.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(r.stdout);
  } catch {
    throw new NexusRefusal('NX-E110', 'Probe output was not valid JSON.');
  }
  const validated = RuntimeProbeSchema.safeParse(parsed);
  if (!validated.success) {
    throw new NexusRefusal('NX-E110', 'Probe output failed schema validation.');
  }
  return validated.data;
}

interface DiffRule {
  key: string;
  read: (r: RuntimeProbeReport) => unknown;
  kbIds: string[];
  impact: ProbeDiffItem['impact'];
  note: string;
}

const DIFF_RULES: DiffRule[] = [
  { key: 'cryptoSupport.md4', read: (r) => r.cryptoSupport.md4, kbIds: ['KB-024', 'KB-052'], impact: 'breaking', note: 'OpenSSL 3 moved MD4 to the legacy provider; crypto.createHash("md4") throws unsupported.' },
  { key: 'cryptoSupport.bfCbc', read: (r) => r.cryptoSupport.bfCbc, kbIds: ['KB-024', 'KB-052'], impact: 'breaking', note: 'OpenSSL 3 moved Blowfish (bf-cbc) to the legacy provider.' },
  { key: 'cryptoSupport.createCipher', read: (r) => r.cryptoSupport.createCipher, kbIds: ['KB-009', 'KB-036'], impact: 'breaking', note: 'crypto.createCipher / createDecipher removed in Node 22.' },
  { key: 'cryptoSupport.pbkdf2NoDigestThrows', read: (r) => r.cryptoSupport.pbkdf2NoDigestThrows, kbIds: ['KB-045'], impact: 'breaking', note: 'crypto.pbkdf2 without a digest throws ERR_INVALID_ARG_TYPE.' },
  { key: 'httpDefaults.globalAgentKeepAlive', read: (r) => r.httpDefaults.globalAgentKeepAlive, kbIds: ['KB-001', 'KB-067'], impact: 'behaviour', note: 'http.globalAgent defaults keepAlive to true from Node 19; idle upstream sockets may emit ECONNRESET.' },
  { key: 'httpDefaults.serverRequestTimeout', read: (r) => r.httpDefaults.serverRequestTimeout, kbIds: ['KB-055'], impact: 'behaviour', note: 'Default server requestTimeout changed (0 -> 300000ms in Node 18).' },
  { key: 'httpDefaults.serverHeadersTimeout', read: (r) => r.httpDefaults.serverHeadersTimeout, kbIds: ['KB-055'], impact: 'behaviour', note: 'Default server headersTimeout changed.' },
  { key: 'httpDefaults.serverKeepAliveTimeout', read: (r) => r.httpDefaults.serverKeepAliveTimeout, kbIds: ['KB-055'], impact: 'behaviour', note: 'Default server keepAliveTimeout changed.' },
  { key: 'dns.defaultResultOrder', read: (r) => r.dns.defaultResultOrder, kbIds: ['KB-024'], impact: 'behaviour', note: 'DNS lookup default order changed from ipv4first to verbatim (Node 17).' },
  { key: 'dns.autoSelectFamily', read: (r) => r.dns.autoSelectFamily, kbIds: ['KB-071'], impact: 'behaviour', note: 'Happy Eyeballs autoSelectFamily default changed in Node 20.' },
  { key: 'streams.readableHighWaterMark', read: (r) => r.streams.readableHighWaterMark, kbIds: ['KB-080'], impact: 'behaviour', note: 'Default byte stream highWaterMark rose from 16 KiB to 64 KiB in Node 22.' },
  { key: 'streams.writableHighWaterMark', read: (r) => r.streams.writableHighWaterMark, kbIds: ['KB-080'], impact: 'behaviour', note: 'Default writable stream highWaterMark rose from 16 KiB to 64 KiB in Node 22.' },
  { key: 'intl.enUsTimeHasNnbsp', read: (r) => r.intl.enUsTimeHasNnbsp, kbIds: ['KB-079'], impact: 'behaviour', note: 'ICU update changed en-US time separator to narrow no-break space (U+202F).' },
  { key: 'v8.jsonParseErrorStyle', read: (r) => r.v8.jsonParseErrorStyle, kbIds: ['KB-111'], impact: 'behaviour', note: 'V8 JSON.parse SyntaxError message wording changed across Node versions.' },
  { key: 'globals.hasFetch', read: (r) => r.globals.hasFetch, kbIds: ['KB-025', 'KB-014'], impact: 'info', note: 'Global fetch became available unflagged in Node 18 and uses Undici.' },
  { key: 'tls.createSecurePair', read: (r) => r.tls.createSecurePair, kbIds: ['KB-010', 'KB-093'], impact: 'breaking', note: 'tls.createSecurePair removed in Node 24.' },
];

export function diffProbes(oldProbe: RuntimeProbeReport, newProbe: RuntimeProbeReport): ProbeDiffReport {
  const diffs: ProbeDiffItem[] = [];
  for (const rule of DIFF_RULES) {
    const oldValue = rule.read(oldProbe);
    const newValue = rule.read(newProbe);
    if (oldValue !== newValue) {
      diffs.push({ key: rule.key, oldValue, newValue, kbIds: rule.kbIds, impact: rule.impact, note: rule.note });
    }
  }
  return {
    schema: 1,
    kind: 'nexus-probe-diff',
    oldNode: { version: oldProbe.nodeVersion, major: oldProbe.nodeMajor, platform: oldProbe.platform },
    newNode: { version: newProbe.nodeVersion, major: newProbe.nodeMajor, platform: newProbe.platform },
    verdict: diffs.length === 0 ? 'CLEAN' : 'DIFFERENT',
    diffs,
  };
}

export function readProbeFile(file: string): RuntimeProbeReport {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new NexusRefusal('NX-E805', `Probe file cannot be read as JSON: ${file}`);
  }
  const parsed = RuntimeProbeSchema.safeParse(raw);
  if (!parsed.success) throw new NexusRefusal('NX-E806', `Probe file does not match schema: ${file}`);
  return parsed.data;
}
