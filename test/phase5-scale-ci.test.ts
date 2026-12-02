import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startNexusServer } from '../src/api/server.js';
import { runRemoteWorkerLoop } from '../src/control-plane/worker-client.js';
import { detectInDir } from '../src/detect/index.js';
import { parallelAstRunner } from '../src/core/ast-pool.js';
import { renderDashboardHtml } from '../src/api/dashboard.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 5 CI, Scale, Parallel AST & Worker Daemon', () => {
  it('CI-1 & dashboard: workflows include Node 22/24/26 + lint:hygiene, and dashboard reads activeJobIds', () => {
    const ci = readFileSync(path.resolve('.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ci).toContain("'22', '24', '26'");
    expect(ci).toContain('lint:hygiene');
    expect(ci).toContain('npm audit');

    const html = renderDashboardHtml();
    expect(html).toContain('activeJobIds');
    expect(html).toContain('maxConcurrency');
  });

  it('runRemoteWorkerLoop processes multiple queued jobs and stops on maxIterations', async () => {
    const stateDir = mkdtempSync(path.join(tmpdir(), 'nexus-p5-loop-state-'));
    const repo1 = mkdtempSync(path.join(tmpdir(), 'nexus-p5-repo1-'));
    const repo2 = mkdtempSync(path.join(tmpdir(), 'nexus-p5-repo2-'));
    temps.push(stateDir, repo1, repo2);
    writeFileSync(path.join(repo1, 'a.js'), 'const b = new Buffer("x");\n');
    writeFileSync(path.join(repo2, 'b.js'), 'const u = require("util"); u.isArray([]);\n');

    const handle = await startNexusServer({ port: 0, stateDir, allowedRoots: [repo1, repo2] });
    try {
      for (const [id, repoPath] of [['job-1', repo1], ['job-2', repo2]] as const) {
        const enq = await fetch(`${handle.url}/api/jobs/enqueue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${handle.authToken}` },
          body: JSON.stringify({ id, dedupeKey: id, campaignId: 'camp-5', serviceId: id, repoPath }),
        });
        expect(enq.status).toBe(201);
      }

      const runs = await runRemoteWorkerLoop({
        serverUrl: handle.url,
        workerId: 'loop-worker-1',
        token: handle.authToken,
        pollIntervalMs: 10,
        maxIterations: 3,
      });
      expect(runs.map((r) => r.status)).toEqual(['completed', 'completed', 'idle']);
    } finally {
      await handle.close();
    }
  });

  it('detectInDir parallel + includeFingerprints matches sequential output deterministically', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'nexus-p5-par-'));
    temps.push(dir);
    for (let i = 0; i < 6; i++) {
      writeFileSync(
        path.join(dir, `mod${i}.js`),
        `function fn${i}() { return new Buffer("item-${i}"); }\nmodule.exports = { fn${i} };\n`,
      );
    }

    const seq = await detectInDir(dir, { includeFingerprints: true });
    const par = await detectInDir(dir, { includeFingerprints: true, batchRunner: parallelAstRunner(2) });

    expect(par.findings).toEqual(seq.findings);
    expect(par.unproven).toEqual(seq.unproven);
    expect(par.fingerprints).toEqual(seq.fingerprints);
    expect(Object.keys(par.fingerprints ?? {}).length).toBe(6);
  });
});
