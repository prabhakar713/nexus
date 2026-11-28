import { describe, it, expect } from 'vitest';
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { main } from '../src/cli/index.js';
import { runRuntimeProbe, diffProbes } from '../src/core/runtime-probe.js';
import { capture } from './helpers.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const PAYMENTS_DIR = path.join(REPO_ROOT, 'pilot', 'payments-service-node14');
const LEDGER_DIR = path.join(REPO_ROOT, 'pilot', 'ledger-batch-node16');
const NODE14_BIN = path.join(REPO_ROOT, '.tools', 'node14-arm64-src', 'bin', 'node');
const NODE16_BIN = path.join(REPO_ROOT, '.tools', 'node-v16.20.2-darwin-arm64', 'bin', 'node');

describe('M040 / M041: pilot services verification (payments-service-node14 & ledger-batch-node16)', () => {
  it.skipIf(!existsSync(PAYMENTS_DIR))('payments-service-node14: dry-run upgrade without --execute is honest RED/AMBER (never GREEN) and leaks no secrets', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'nx-pilot-pay-'));
    try {
      const svc = path.join(tmp, 'svc');
      const ev = path.join(tmp, 'ev');
      cpSync(PAYMENTS_DIR, svc, { recursive: true, filter: (s) => path.basename(s) !== 'node_modules' });
      const r = await capture(() => main([
        'node', 'nexus', 'upgrade', '--project', svc, '--from', '14', '--out', ev,
        '--accept-dep', 'continuation-local-storage', '--no-probes', '--no-input', '--json',
      ]));
      expect([0, 1]).toContain(r.code);
      const env = JSON.parse(r.out);
      expect(env.verdict).not.toBe('GREEN');
      expect(env.stages.find((s: { name: string }) => s.name === 'baseline')?.status).toBe('not-run');
      expect(env.stages.find((s: { name: string }) => s.name === 'detect')?.summary).toMatch(/must-fix/);
      expect(r.out).not.toMatch(/DUMMY-jwt-secret|DUMMY-webhook-hmac-secret|DUMMY-legacy-vault/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(!existsSync(LEDGER_DIR))('ledger-batch-node16: dry-run upgrade evaluates 4 hops, finds must-fix issues, and never claims GREEN', async () => {
    const tmp = mkdtempSync(path.join(tmpdir(), 'nx-pilot-led-'));
    try {
      const svc = path.join(tmp, 'svc');
      const ev = path.join(tmp, 'ev');
      cpSync(LEDGER_DIR, svc, { recursive: true, filter: (s) => path.basename(s) !== 'node_modules' });
      if (existsSync(path.join(svc, '.git'))) {
        execFileSync('git', ['checkout', '-f', 'main'], { cwd: svc, stdio: 'ignore' });
      }
      const r = await capture(() => main([
        'node', 'nexus', 'upgrade', '--project', svc, '--out', ev,
        '--no-probes', '--no-input', '--json',
      ]));
      expect([0, 1]).toContain(r.code);
      const env = JSON.parse(r.out);
      expect(env.node.from).toBe(16);
      expect(env.path.hops).toHaveLength(4);
      expect(env.verdict).not.toBe('GREEN');
      expect(env.stages.find((s: { name: string }) => s.name === 'detect')?.summary).toMatch(/must-fix/);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it.skipIf(!existsSync(NODE14_BIN) || !existsSync(NODE16_BIN))('probe diff between real Node 14, Node 16 and Node 24 reports crypto/http/stream/tls differences', () => {
    const p14 = runRuntimeProbe({ nodeBin: NODE14_BIN });
    const p16 = runRuntimeProbe({ nodeBin: NODE16_BIN });
    const p24 = runRuntimeProbe({ nodeBin: process.execPath });
    expect(p14.nodeMajor).toBe(14);
    expect(p16.nodeMajor).toBe(16);
    expect(p24.nodeMajor).toBe(24);
    const d14 = diffProbes(p14, p24);
    expect(d14.verdict).toBe('DIFFERENT');
    expect(d14.diffs.map((d) => d.key)).toEqual(expect.arrayContaining([
      'cryptoSupport.md4', 'cryptoSupport.bfCbc', 'cryptoSupport.createCipher',
      'httpDefaults.globalAgentKeepAlive', 'streams.readableHighWaterMark', 'tls.createSecurePair',
    ]));
    // Sanity check write file round-trip is clean
    const tmp = mkdtempSync(path.join(tmpdir(), 'nx-probe-'));
    try {
      writeFileSync(path.join(tmp, 'diff.json'), JSON.stringify(d14));
      expect(existsSync(path.join(tmp, 'diff.json'))).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
