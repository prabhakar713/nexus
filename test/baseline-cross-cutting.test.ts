import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { registerBaseline } from '../src/cli/register-baseline.js';
import { initBaseline } from '../src/baseline/init.js';
import { describeCrossCutting } from './phase3-cross-cutting.js';
import { baselineCli, jsonOf, newEvidenceDir, readyEvidence } from './baseline-support.js';
import { tempDir } from './phase3-helpers.js';
import { writeJson } from './baseline-support.js';

// T42: the generic cross-cutting tests C-01..C-10 (SPEC 0.9) for every F2 command.

const NOW = '2026-11-28T10:00:00.000Z';
const SOURCES = ['src/baseline', 'src/commands/baseline.ts', 'src/commands/compare.ts', 'src/cli/register-baseline.ts'];

/** One READY evidence folder (express-service) shared by the read-only `check` runs. */
let shared: string | undefined;
const ready = (): string => (shared ??= readyEvidence());

/** A fresh, initialised evidence folder for the service in `dir` (its own package name), so `record` always records the first file. */
function initialised(dir: string): string {
  const ev = newEvidenceDir();
  initBaseline({ dir, evidence: ev, from: 18, actor: 'synthetic.engineer1', now: new Date(NOW) });
  return ev;
}

describeCrossCutting({
  name: 'nexus baseline check',
  command: ['baseline', 'check'],
  register: registerBaseline,
  args: (dir) => [dir, '--evidence', ready()],
  sourceFiles: SOURCES,
  okExits: [0, 1],
});

describeCrossCutting({
  name: 'nexus baseline init',
  command: ['baseline', 'init'],
  register: registerBaseline,
  // every call gets its own new evidence folder; the output names only relative paths, so two runs print the same
  args: (dir) => [dir, '--evidence', newEvidenceDir(), '--from', '18', '--ticket', 'CHG-SYN-0012', '--actor', 'synthetic.engineer1', '--now', NOW],
  sourceFiles: SOURCES,
  okExits: [0],
  skip: { 'C-04': 'init has no --out: its evidence folder inside the service is tested separately (F2-A20)' },
});

describeCrossCutting({
  name: 'nexus baseline record',
  command: ['baseline', 'record'],
  register: registerBaseline,
  args: (dir) => [dir, '--evidence', initialised(dir), '--type', 'test-run', '--phase', 'baseline-old', '--node-version', '18.19.1', '--exit-code', '0', '--passed', '12', '--failed', '0', '--skipped', '1', '--duration-ms', '4200', '--command-label', 'npm run test:unit', '--actor', 'synthetic.engineer1', '--now', NOW],
  sourceFiles: SOURCES,
  okExits: [0],
});

/** compare takes two evidence paths, not a service directory: the directory argument of the harness is only a place that must stay untouched. */
const COMPARE_RES = (label: 'old' | 'new'): unknown => ({
  schema: 1, kind: 'nexus-scenario-results', service: 'svc',
  runtime: label === 'old' ? { label, nodeVersion: '18.19.1', nodeMajor: 18 } : { label, nodeVersion: '24.1.0', nodeMajor: 24 },
  recordedAt: NOW, harness: 'h',
  results: [{ id: 'SC-001', status: 200, headers: ['content-type'], bodySha256: 'a'.repeat(64), durationMs: 10 }],
});
let pairFiles: string[] | undefined;
const pair = (): string[] => {
  if (pairFiles) return pairFiles;
  const d = tempDir('nx-cmp-');
  writeJson(path.join(d, 'old.json'), COMPARE_RES('old'));
  writeJson(path.join(d, 'new.json'), COMPARE_RES('new'));
  return (pairFiles = [path.join(d, 'old.json'), path.join(d, 'new.json')]);
};

describeCrossCutting({
  name: 'nexus compare',
  command: ['compare'],
  register: registerBaseline,
  args: (dir) => [...pair(), '--project', dir],
  takesDir: false,
  out: { flag: '--out', kind: 'file' },
  sourceFiles: SOURCES,
  okExits: [0],
});

describe('compare: the two evidence arguments are required (the C-03 equivalent)', () => {
  it('no arguments, one argument: exit 2, empty stdout, "nexus: " on stderr', async () => {
    for (const args of [['compare'], ['compare', pair()[0]!]]) {
      const r = await baselineCli(args);
      expect(r.exitCode).toBe(2);
      expect(r.stdout).toBe('');
      expect(r.stderr.startsWith('nexus: ')).toBe(true);
    }
  });
});

describe('the other F2 words behave like commands of the tool', () => {
  it('"baseline" without a subcommand prints help (exit 0) and every subcommand has --help', async () => {
    for (const sub of ['init', 'record', 'check']) {
      const r = await baselineCli(['baseline', sub, '--help']);
      expect(r.exitCode).toBe(0);
      expect(r.stdout).toContain('--evidence');
    }
  });

  it('check on the sample evidence prints JSON naming no path of the temp folders', async () => {
    const r = await baselineCli(['baseline', 'check', path.join(tempDir('nx-none-'), 'nothing'), '--evidence', ready()]);
    expect(r.exitCode).toBe(2);
    expect(r.stdout).toBe('');
    const ok = await baselineCli(['baseline', 'check', (await import('./phase3-helpers.js')).makeServiceCopy('express-service'), '--evidence', ready()]);
    expect(ok.exitCode).toBe(1);
    expect(jsonOf(ok).verdict).toBe('NOT_READY');
    expect(ok.stdout).not.toContain(path.dirname(ready()));
  });
});
