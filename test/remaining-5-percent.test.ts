import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { newAnalysisProject } from '../src/core/project.js';
import { runOnText as runKoaNext, analyseKoaNextUpgrade } from '../src/recipes/koa-next.js';
import { planDependencyUpgrade } from '../src/deps/planner.js';
import { applyDependencyPlan } from '../src/deps/apply.js';

describe('Remaining ~5%: Koa/Next codemods & Gated Dependency Apply', () => {
  it('nexus.koa-next-upgrade rewrites Koa ctx.throw(msg, status) -> ctx.throw(status, msg) and flags next/legacy/image', () => {
    const koaInput = `const Koa = require('koa');
const app = new Koa();
app.use((ctx) => {
  ctx.throw('not found', 404);
});
`;
    const r = runKoaNext('app.js', koaInput);
    expect(r.edits).toBe(1);
    expect(r.text).toContain("ctx.throw(404, 'not found')");
    expect(runKoaNext('app.js', r.text).edits).toBe(0);

    const nextInput = `import Image from 'next/legacy/image';\nexport const Img = Image;\n`;
    const p = newAnalysisProject();
    const sites = analyseKoaNextUpgrade(p.createSourceFile('img.tsx', nextInput));
    expect(sites.some((s) => s.confidence === 'REVIEW' && s.reason.includes('nextjs-legacy-image'))).toBe(true);
  });

  it('applyDependencyPlan refuses unapproved gates, writes atomically with rollback manifest when approved, and runs --package-lock-only', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'nx-apply-deps-'));
    const svc = path.join(root, 'svc');
    const rbOut = path.join(root, 'rb');
    mkdtempSync(path.join(tmpdir(), 'nx-unused-'));
    try {
      await import('node:fs').then((fs) => fs.mkdirSync(svc, { recursive: true }));
      writeFileSync(
        path.join(svc, 'package.json'),
        JSON.stringify({ name: 'apply-svc', version: '1.0.0', engines: { node: '>=18' }, dependencies: { express: '^4.18.2', jsonwebtoken: '^9.0.0' } }, null, 2),
        'utf8',
      );
      writeFileSync(
        path.join(svc, 'package-lock.json'),
        JSON.stringify({ name: 'apply-svc', version: '1.0.0', lockfileVersion: 3, packages: { '': { name: 'apply-svc', version: '1.0.0' }, 'node_modules/express': { version: '4.18.2' }, 'node_modules/jsonwebtoken': { version: '9.0.0' } } }),
        'utf8',
      );

      const plan = await planDependencyUpgrade(svc, { fromMajor: 18, toMajor: 24, strategy: 'recommended', bankingProfile: true });
      expect(plan.approvalGates.length).toBeGreaterThan(0);

      // Refused without --approve
      const refused = applyDependencyPlan(svc, plan, { write: true });
      expect(refused.refused).toBe(true);
      expect(refused.updatedManifest).toBe(false);

      // Approved write + mock npm lockfile regeneration + rollback manifest
      let capturedArgs: string[] = [];
      const applied = applyDependencyPlan(svc, plan, {
        write: true,
        approve: true,
        regenerateLockfile: true,
        rollbackOutDir: rbOut,
        execNpm: (args) => {
          capturedArgs = args;
          return { status: 0, stdout: '', stderr: '' };
        },
      });
      expect(applied.refused).toBe(false);
      expect(applied.updatedManifest).toBe(true);
      expect(applied.regeneratedLockfile).toBe(true);
      expect(capturedArgs).toEqual(['install', '--package-lock-only', '--ignore-scripts']);
      expect(existsSync(applied.rollbackManifestPath!)).toBe(true);
      const updatedPkg = JSON.parse(readFileSync(path.join(svc, 'package.json'), 'utf8')) as { engines: { node: string } };
      expect(updatedPkg.engines.node).toBe('>=24');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
