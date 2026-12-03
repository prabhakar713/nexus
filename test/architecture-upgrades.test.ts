import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { startNexusServer } from '../src/api/server.js';
import { buildReport } from '../src/commands/report.js';
import { issueAuthToken } from '../src/control-plane/governance.js';
import { runRemoteWorkerOnce } from '../src/control-plane/worker-client.js';
import { renderCompareHtml } from '../src/core/html-report.js';
import { FileSystemDetectCache } from '../src/core/scan-cache.js';
import { detectInDir } from '../src/detect/index.js';

describe('Architecture Upgrades (P1–P3): Fingerprints, Detect Cache, Remote Worker, MV3 Icons', () => {
  const temps: string[] = [];
  const makeTmp = (): string => {
    const d = mkdtempSync(path.join(os.tmpdir(), 'nexus-arch-upg-'));
    temps.push(d);
    return d;
  };

  afterEach(() => {
    for (const d of temps.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('tracks moved findings by stable AST fingerprint across line shifts in renderCompareHtml()', async () => {
    const dir = makeTmp();
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'fp-app', version: '1.0.0' }));
    writeFileSync(
      path.join(dir, 'index.js'),
      'const util = require("util");\nfunction check(x) {\n  return util.isArray(x);\n}\nmodule.exports = { check };\n',
    );
    const before = await buildReport(dir, 18, 24);
    expect(before.register[0]?.fingerprint).toMatch(/^fp-[0-9a-f]{8}$/);

    // Insert 4 comment lines above check(), shifting the finding line from 3 to 7
    writeFileSync(
      path.join(dir, 'index.js'),
      '// c1\n// c2\n// c3\n// c4\nconst util = require("util");\nfunction check(x) {\n  return util.isArray(x);\n}\nmodule.exports = { check };\n',
    );
    const after = await buildReport(dir, 18, 24);
    const html = renderCompareHtml(before, after);
    expect(html).toContain('moved');
    expect(html).toContain('index.js:3 → index.js:7');
  });

  it('caches and invalidates per-file AST analysis via FileSystemDetectCache', async () => {
    const dir = makeTmp();
    const cacheDir = makeTmp();
    const cachePath = path.join(cacheDir, 'detect-cache.json');
    writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'cache-app', version: '1.0.0' }));
    writeFileSync(path.join(dir, 'index.js'), 'const util = require("util"); util.isArray([]);\n');

    const cache1 = new FileSystemDetectCache(cachePath);
    const r1 = await detectInDir(dir, { cache: cache1 });
    cache1.flush();
    expect(cache1.misses).toBe(1);
    expect(cache1.hits).toBe(0);

    const cache2 = new FileSystemDetectCache(cachePath);
    const r2 = await detectInDir(dir, { cache: cache2 });
    expect(cache2.hits).toBe(1);
    expect(r2.findings.length).toBe(r1.findings.length);

    // Modify file -> cache invalidates automatically
    writeFileSync(path.join(dir, 'index.js'), 'const util = require("util"); util.isArray([1]); util.isArray([2]);\n');
    const cache3 = new FileSystemDetectCache(cachePath);
    const r3 = await detectInDir(dir, { cache: cache3 });
    expect(cache3.misses).toBe(1);
    expect(r3.findings.length).toBe(2);
  });

  it('executes remote worker register -> lease -> detect -> complete against live startNexusServer', async () => {
    const stateDir = makeTmp();
    const appDir = makeTmp();
    writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'worker-app', version: '1.0.0' }));
    writeFileSync(path.join(appDir, 'index.js'), 'const util = require("util"); util.isArray([]);\n');

    const secret = 'arch-upgrade-worker-secret-123';
    const handle = await startNexusServer({ port: 0, authSecret: secret, stateDir, allowedRoots: [appDir] });
    try {
      const token = issueAuthToken('worker@bank.local', 'platform-admin', secret, 120);
      const enqRes = await fetch(`${handle.url}/api/jobs/enqueue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: 'rw-j1', dedupeKey: 'rw-dk1', campaignId: 'c-rw', serviceId: 'svc-rw', repoPath: appDir }),
      });
      expect(enqRes.status).toBe(201);

      const res = await runRemoteWorkerOnce({ serverUrl: handle.url, workerId: 'remote-cli-w1', token });
      expect(res.registered).toBe(true);
      expect(res.leasedJobId).toBe('rw-j1');
      expect(res.status).toBe('completed');

      const wJson = (await (await fetch(`${handle.url}/api/workers`, { headers: { Authorization: `Bearer ${token}` } })).json()) as {
        queue: { completed: number };
      };
      expect(wJson.queue.completed).toBe(1);
    } finally {
      await handle.close();
    }
  });

  it('verifies MV3 browser-extension icons and optional_host_permissions in manifest.json', () => {
    const extDir = path.resolve(process.cwd(), 'browser-extension');
    const manifest = JSON.parse(readFileSync(path.join(extDir, 'manifest.json'), 'utf8')) as {
      icons?: Record<string, string>;
      optional_host_permissions?: string[];
    };
    expect(manifest.icons?.['16']).toBe('icons/icon-16.png');
    expect(manifest.icons?.['48']).toBe('icons/icon-48.png');
    expect(manifest.icons?.['128']).toBe('icons/icon-128.png');
    expect(manifest.optional_host_permissions).toContain('https://*/*');
    for (const rel of Object.values(manifest.icons ?? {})) {
      expect(existsSync(path.join(extDir, rel))).toBe(true);
    }
  });
});
