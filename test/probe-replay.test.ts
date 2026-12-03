import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { diffProbes, runRuntimeProbe, type RuntimeProbeReport } from '../src/core/runtime-probe.js';
import { runDifferentialReplay, type ReplayPort } from '../src/core/replay.js';
import { ResultsFileSchema } from '../src/baseline/schema.js';
import { main } from '../src/cli/index.js';
import { capture, makeDir } from './helpers.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const NODE16_BIN = path.join(REPO_ROOT, '.tools', 'node-v16.20.2-darwin-arm64', 'bin', 'node');

describe('nexus probe (M046: runtime behaviour probe and diff)', () => {
  it('runs a real probe on the current Node 24 binary and reports OpenSSL 3, HTTP, stream, Intl, crypto and globals', () => {
    const p = runRuntimeProbe({ nodeBin: process.execPath });
    expect(p.schema).toBe(1);
    expect(p.kind).toBe('nexus-runtime-probe');
    expect(p.nodeMajor).toBeGreaterThanOrEqual(22);
    expect(p.cryptoSupport.md4).toBe(false);
    expect(p.cryptoSupport.bfCbc).toBe(false);
    expect(p.cryptoSupport.createCipher).toBe(false);
    expect(p.cryptoSupport.pbkdf2NoDigestThrows).toBe(true);
    expect(p.httpDefaults.globalAgentKeepAlive).toBe(true);
    expect([16384, 65536]).toContain(p.streams.readableHighWaterMark);
    expect(p.globals.hasFetch).toBe(true);
    expect(p.tls.createSecurePair).toBe(p.nodeMajor < 24);
  });

  it('diffProbes returns CLEAN when comparing identical probes and DIFFERENT with KB ids when old vs new differ', () => {
    const newer = runRuntimeProbe({ nodeBin: process.execPath });
    expect(diffProbes(newer, newer)).toMatchObject({ verdict: 'CLEAN', diffs: [] });

    const fakeOld: RuntimeProbeReport = {
      ...newer,
      nodeVersion: 'v16.20.2',
      nodeMajor: 16,
      cryptoSupport: { ...newer.cryptoSupport, md4: true, bfCbc: true, createCipher: true },
      httpDefaults: { ...newer.httpDefaults, globalAgentKeepAlive: false, serverRequestTimeout: 0 },
      streams: {
        readableHighWaterMark: newer.streams.readableHighWaterMark === 16384 ? 8192 : 16384,
        writableHighWaterMark: newer.streams.writableHighWaterMark === 16384 ? 8192 : 16384,
      },
      globals: { ...newer.globals, hasFetch: false },
      tls: { createSecurePair: true },
    };
    const d = diffProbes(fakeOld, newer);
    expect(d.verdict).toBe('DIFFERENT');
    const keys = d.diffs.map((x) => x.key);
    expect(keys).toEqual(expect.arrayContaining([
      'cryptoSupport.md4',
      'cryptoSupport.bfCbc',
      'cryptoSupport.createCipher',
      'httpDefaults.globalAgentKeepAlive',
      'httpDefaults.serverRequestTimeout',
      'streams.readableHighWaterMark',
      'globals.hasFetch',
      ...(newer.nodeMajor >= 24 ? ['tls.createSecurePair'] : []),
    ]));
    expect(d.diffs.every((x) => x.kbIds.length > 0)).toBe(true);
  });

  it.skipIf(!existsSync(NODE16_BIN))('diffs REAL Node 16 vs Node 24 probes in .tools/', () => {
    const p16 = runRuntimeProbe({ nodeBin: NODE16_BIN });
    const p24 = runRuntimeProbe({ nodeBin: process.execPath });
    expect(p16.nodeMajor).toBe(16);
    expect(p16.cryptoSupport.md4).toBe(true);
    expect(p16.cryptoSupport.createCipher).toBe(true);
    expect(p16.httpDefaults.globalAgentKeepAlive).toBe(false);
    expect(p16.streams.readableHighWaterMark).toBe(16384);
    const d = diffProbes(p16, p24);
    expect(d.verdict).toBe('DIFFERENT');
    expect(d.diffs.length).toBeGreaterThanOrEqual(6);
  });

  it('CLI `nexus probe` and `nexus probe diff` work and refuse missing binary with exit 2', async () => {
    const out = makeDir({});
    const f1 = path.join(out, 'p24.json');
    const r = await capture(() => main(['node', 'nexus', 'probe', '--out', f1]));
    expect(r.code, r.err).toBe(0);
    expect(existsSync(f1)).toBe(true);
    const d = await capture(() => main(['node', 'nexus', 'probe', 'diff', f1, f1]));
    expect(d.code, d.err).toBe(0);
    expect(JSON.parse(d.out).verdict).toBe('CLEAN');
    const bad = await capture(() => main(['node', 'nexus', 'probe', '--node-bin', path.join(out, 'nope-node')]));
    expect(bad.code).toBe(2);
  });
});

describe('nexus replay (M046: differential execution, synthetic guard, process survival)', () => {
  const sampleRequests = {
    schema: 1,
    synthetic: true,
    requests: [
      { id: 'SC-001', method: 'GET', path: '/health' },
      { id: 'SC-020', method: 'POST', path: '/webhooks', body: { amount: 100 } },
    ],
  };

  function makeFakeReplayPort(opts: { newStatus20?: number; newBody20?: string; newDied?: boolean } = {}): ReplayPort {
    return {
      async runTarget(spec) {
        const isNew = spec.label === 'new';
        return {
          nodeVersion: isNew ? '24.22.3' : '14.21.3',
          nodeMajor: isNew ? 24 : 14,
          startupMs: isNew ? 45 : 60,
          peakRssBytes: isNew ? 48_000_000 : 42_000_000,
          processDied: isNew ? opts.newDied === true : false,
          exitCode: isNew && opts.newDied ? 1 : null,
          responses: spec.requests.map((req) => {
            if (req.id === 'SC-020' && isNew && (opts.newStatus20 !== undefined || opts.newBody20 !== undefined)) {
              return { id: req.id, status: opts.newStatus20 ?? 200, headers: ['content-type'], body: opts.newBody20 ?? '{"ok":true}', durationMs: 5 };
            }
            return { id: req.id, status: 200, headers: ['content-type', 'x-request-id'], body: JSON.stringify({ ok: true, id: req.id, ts: '2026-11-28T00:00:00Z' }), durationMs: 4 };
          }),
        };
      },
    };
  }

  it('refuses unflagged PAN-like or email values in requests (GAP-030 synthetic data policy) without printing the value', async () => {
    const proj = makeDir({ 'package.json': JSON.stringify({ name: 'payments-svc' }) });
    const ev = makeDir({});
    const reqFile = path.join(ev, 'requests.json');
    writeFileSync(reqFile, JSON.stringify({
      schema: 1,
      requests: [{ id: 'SC-001', method: 'POST', path: '/pay', body: { card: '4111111111111111' } }],
    }));
    await expect(runDifferentialReplay({
      project: proj, requests: reqFile, out: path.join(ev, 'out'),
      oldNode: '/bin/node14', newNode: '/bin/node24', startCommand: 'src/server.js',
    }, makeFakeReplayPort())).rejects.toThrow(/synthetic/i);
    try {
      await runDifferentialReplay({
        project: proj, requests: reqFile, out: path.join(ev, 'out'),
        oldNode: '/bin/node14', newNode: '/bin/node24', startCommand: 'src/server.js',
      }, makeFakeReplayPort());
    } catch (e) {
      expect(String(e)).not.toContain('4111111111111111');
    }
  });

  it('refuses --out inside the project directory', async () => {
    const proj = makeDir({ 'package.json': JSON.stringify({ name: 'payments-svc' }) });
    const reqFile = path.join(makeDir({}), 'req.json');
    writeFileSync(reqFile, JSON.stringify(sampleRequests));
    await expect(runDifferentialReplay({
      project: proj, requests: reqFile, out: path.join(proj, 'evidence'),
      oldNode: '/bin/node14', newNode: '/bin/node24', startCommand: 'src/server.js',
    }, makeFakeReplayPort())).rejects.toThrow(/inside the project/i);
  });

  it('produces CLEAN verdict and valid snippet-free results when old and new match and both survive', async () => {
    const proj = makeDir({ 'package.json': JSON.stringify({ name: 'payments-svc' }) });
    const ev = makeDir({});
    const reqFile = path.join(ev, 'req.json');
    writeFileSync(reqFile, JSON.stringify(sampleRequests));
    const outDir = path.join(ev, 'replay-out');
    const res = await runDifferentialReplay({
      project: proj, requests: reqFile, out: outDir,
      oldNode: '/bin/node14', newNode: '/bin/node24', startCommand: 'src/server.js',
    }, makeFakeReplayPort());
    expect(res.verdict).toBe('CLEAN');
    expect(res.processDiedOld).toBe(false);
    expect(res.processDiedNew).toBe(false);
    expect(res.compare.summary.same).toBe(2);
    expect(ResultsFileSchema.safeParse(JSON.parse(readFileSync(path.join(outDir, 'old-results.json'), 'utf8'))).success).toBe(true);
    expect(ResultsFileSchema.safeParse(JSON.parse(readFileSync(path.join(outDir, 'new-results.json'), 'utf8'))).success).toBe(true);
    expect(readFileSync(path.join(outDir, 'compare.json'), 'utf8')).not.toContain('2026-11-28T00:00:00Z');
  });

  it('produces FINDINGS when status/body differs OR when the service dies after requests (SC-099)', async () => {
    const proj = makeDir({ 'package.json': JSON.stringify({ name: 'payments-svc' }) });
    const ev = makeDir({});
    const reqFile = path.join(ev, 'req.json');
    writeFileSync(reqFile, JSON.stringify(sampleRequests));

    const diffRes = await runDifferentialReplay({
      project: proj, requests: reqFile, out: path.join(ev, 'out-diff'),
      oldNode: '/bin/node14', newNode: '/bin/node24', startCommand: 'src/server.js',
    }, makeFakeReplayPort({ newStatus20: 500, newBody20: '{"error":"unsupported"}' }));
    expect(diffRes.verdict).toBe('FINDINGS');
    expect(diffRes.compare.summary.different).toBe(1);

    const crashRes = await runDifferentialReplay({
      project: proj, requests: reqFile, out: path.join(ev, 'out-crash'),
      oldNode: '/bin/node14', newNode: '/bin/node24', startCommand: 'src/server.js',
    }, makeFakeReplayPort({ newDied: true }));
    expect(crashRes.verdict).toBe('FINDINGS');
    expect(crashRes.processDiedNew).toBe(true);
  });
});
