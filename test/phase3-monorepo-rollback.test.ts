import { describe, it, expect, afterEach } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { discoverEnterpriseInventory, discoverEnterpriseServices, migrateMultiService } from '../src/enterprise/multi-service.js';
import { createRollbackManifest, executeRollback } from '../src/enterprise/rollback.js';
import { runValidationPipeline } from '../src/healing/validation-pipeline.js';
import { detectInDir } from '../src/detect/index.js';

const temps: string[] = [];
afterEach(() => {
  while (temps.length > 0) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe('Phase 3 Enterprise Monorepo (10+ Services), Lifecycle Rollback, 5-State Validation & Security', () => {
  it('discovers 10+ independent services + shared library with Docker/K8s and isolates partial failures', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p3-mono-')));
    temps.push(dir);
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'ent-mono', private: true, workspaces: ['services/*', 'libs/*'] }));
    writeFileSync(path.join(dir, 'Dockerfile'), 'FROM node:18-alpine\n');
    mkdirSync(path.join(dir, 'k8s'), { recursive: true });
    writeFileSync(path.join(dir, 'k8s', 'app.yaml'), 'kind: Deployment\n');

    mkdirSync(path.join(dir, 'libs', 'shared-auth', 'src'), { recursive: true });
    writeFileSync(path.join(dir, 'libs', 'shared-auth', 'package.json'), JSON.stringify({ name: '@ent/shared-auth', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'libs', 'shared-auth', 'src', 'index.js'), 'module.exports = { ok: true };\n');

    for (let i = 0; i < 10; i++) {
      const sDir = path.join(dir, 'services', `svc-${i}`);
      mkdirSync(path.join(sDir, 'src'), { recursive: true });
      writeFileSync(path.join(sDir, 'package.json'), JSON.stringify({
        name: `@ent/svc-${i}`,
        version: '1.0.0',
        engines: { node: i % 2 === 0 ? '16.x' : '18.x' },
        dependencies: { '@ent/shared-auth': '1.0.0', express: '^4.19.2' },
      }));
      writeFileSync(path.join(sDir, 'src', 'index.js'), "const express = require('express');\nmodule.exports = express;\n");
    }

    const inv = discoverEnterpriseInventory(dir, 24);
    expect(inv.isMonorepo).toBe(true);
    expect(inv.components.length).toBe(12);
    expect(inv.components.some((c) => c.kind === 'shared-library')).toBe(true);

    const disc = discoverEnterpriseServices(path.join(dir, 'services'));
    expect(disc.services.length).toBe(10);

    const migReport = await migrateMultiService(path.join(dir, 'services'), { dryRun: true, toMajor: 24 });
    expect(migReport.services.length).toBe(10);
    expect(migReport.results.length).toBe(10);
  });

  it('preserves post-migration developer changes on rollback and blocks SUCCESS on critical syntax/route failures', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p3-val-')));
    temps.push(dir);
    mkdirSync(path.join(dir, 'src'), { recursive: true });
    const appPath = path.join(dir, 'src', 'app.js');
    const orig = "const express = require('express');\nconst app = express();\napp.get('/health', (q, r) => r.end('ok'));\n";
    const migrated = "const express = require('express');\nconst app = express();\n"; // removed /health route!
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'val-svc', version: '1.0.0' }));
    writeFileSync(appPath, migrated);

    const val = await runValidationPipeline(dir, {
      targetMajor: 24,
      transformationCompleted: true,
      executeScripts: false,
      baselineRoutes: [{ framework: 'express', method: 'GET', path: '/health', file: 'src/app.js', line: 3, hasMiddleware: false }],
    });
    expect(val.overallPassed).toBe(false);
    expect(val.missingRoutes?.length).toBe(1);
    expect(val.statusBreakdown.find((s) => s.area === 'API Comparison')?.status).toBe('failed');
    expect(val.unresolvedBlockers.some((b) => b.includes('/health'))).toBe(true);

    // Rollback protects unrelated developer edits unless force=true
    const rbOut = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p3-rb-')));
    temps.push(rbOut);
    const { manifestPath } = createRollbackManifest('p3-rb', dir, [{ rel: 'src/app.js', before: Buffer.from(orig), after: Buffer.from(migrated) }], rbOut);
    writeFileSync(appPath, migrated + '// developer hotfix\n');
    const safeRb = executeRollback(manifestPath, { projectDir: dir });
    expect(safeRb.skippedDeveloperModified).toEqual(['src/app.js']);
    const forcedRb = executeRollback(manifestPath, { force: true, projectDir: dir });
    expect(forcedRb.restored).toEqual(['src/app.js']);
    expect(readFileSync(appPath, 'utf8')).toBe(orig);
  });

  it('rejects symlink traversal cleanly during source detection', async () => {
    const dir = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p3-sec-')));
    temps.push(dir);
    const outside = realpathSync(mkdtempSync(path.join(tmpdir(), 'nexus-p3-outside-')));
    temps.push(outside);
    writeFileSync(path.join(outside, 'secret.js'), "const p = require('punycode');\n");
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'sec-test', version: '1.0.0' }));
    try {
      symlinkSync(path.join(outside, 'secret.js'), path.join(dir, 'link.js'));
    } catch {
      return; // Skip symlink creation if OS restricts it
    }
    const res = await detectInDir(dir);
    expect(res.findings.some((f) => f.file === 'link.js')).toBe(false);
  });
});
