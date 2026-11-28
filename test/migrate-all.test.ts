import { describe, it, expect } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { migrateAll, scheduleServices } from '../src/commands/migrate.js';
import { makeDir, makeRepo } from './helpers.js';

const SRC = "import util from 'util';\nexport const f = (v) => util.isArray(v);\n";

describe('migrate-all', () => {
  it('orders dependencies first', async () => {
    const seen: string[] = [];
    const result = await scheduleServices([
      { name: 'payments-api', dependsOn: ['shared-lib'] },
      { name: 'shared-lib' },
      { name: 'other' },
    ], 1, async (name) => { seen.push(name); });
    expect(seen).toEqual(['other', 'shared-lib', 'payments-api']);
    expect(result.map((s) => s.name)).toEqual(seen);
    expect(result.every((s) => s.status === 'ok')).toBe(true);
  });

  it('isolates a failure and skips dependents, including a dependent of a skipped service', async () => {
    const result = await scheduleServices([
      { name: 'lib' },
      { name: 'api', dependsOn: ['lib'] },
      { name: 'web', dependsOn: ['api'] },
      { name: 'other' },
    ], 2, async (name) => {
      if (name === 'lib') throw new Error('lib broke');
    });
    expect(result.find((s) => s.name === 'lib')).toMatchObject({ status: 'failed' });
    expect(result.find((s) => s.name === 'api')?.status).toBe('skipped');
    expect(result.find((s) => s.name === 'api')?.reason).toMatch(/lib/);
    expect(result.find((s) => s.name === 'web')?.status).toBe('skipped');
    expect(result.find((s) => s.name === 'other')?.status).toBe('ok');
  });

  it('keeps at most concurrency services in flight and overlaps', async () => {
    let current = 0;
    let max = 0;
    let started = 0;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const pending = scheduleServices(
      [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
      2,
      async () => {
        current++;
        started++;
        max = Math.max(max, current);
        await gate;
        current--;
      },
    );
    await new Promise<void>((resolve, reject) => {
      const timer = setInterval(() => {
        if (started >= 2) { clearInterval(timer); resolve(); }
      }, 5);
      setTimeout(() => { clearInterval(timer); reject(new Error('services did not overlap')); }, 2000);
    });
    expect(current).toBe(2);
    expect(max).toBeLessThanOrEqual(2);
    release();
    await pending;
    expect(max).toBe(2);
    expect(current).toBe(0);
  });

  it('writes per-service reports and a summary, using each service from and to', async () => {
    const base = mkdtempSync(path.join(tmpdir(), 'nx-mig-'));
    const shared = makeDir({ 'package.json': '{}\n', 'src/a.js': SRC });
    const api = makeDir({ 'package.json': '{}\n', 'src/b.js': SRC });
    const config = path.join(base, 'nexus.config.yaml');
    const rel = (dir: string) => path.relative(base, dir).split(path.sep).join('/');
    writeFileSync(config, `version: 1
defaults: { from: 18, to: 24, recipes: [nexus.util-is-array] }
services:
  - { name: payments-api, path: ${rel(api)}, dependsOn: [shared-lib], from: 22 }
  - { name: shared-lib, path: ${rel(shared)}, from: 14, to: 24 }
`);
    const out = path.join(base, 'evidence');
    const result = await migrateAll(config, { out, write: false, concurrency: 2 });
    expect(result.services.map((s) => s.name)).toEqual(['shared-lib', 'payments-api']);
    expect(result.ok).toBe(2);
    expect(existsSync(path.join(out, 'summary.json'))).toBe(true);
    expect(existsSync(path.join(out, 'summary.md'))).toBe(true);
    const sharedReport = JSON.parse(readFileSync(path.join(out, 'shared-lib', 'report.json'), 'utf8')) as { from: number; to: number };
    const apiReport = JSON.parse(readFileSync(path.join(out, 'payments-api', 'report.json'), 'utf8')) as { from: number };
    expect(sharedReport).toMatchObject({ from: 14, to: 24 });
    expect(apiReport.from).toBe(22);
    expect(readFileSync(path.join(shared, 'src/a.js'), 'utf8')).toBe(SRC);
  });

  it('does not stop after one failure, and skips a service whose dependency failed', async () => {
    const base = mkdtempSync(path.join(tmpdir(), 'nx-mig-'));
    const bad = makeDir({ 'package.json': '{}\n', 'src/a.js': SRC });
    const child = makeRepo({ 'package.json': '{}\n', 'src/a.js': SRC });
    const good = makeRepo({ 'package.json': '{}\n', 'src/a.js': SRC });
    const config = path.join(base, 'nexus.config.yaml');
    const rel = (dir: string) => path.relative(base, dir).split(path.sep).join('/');
    writeFileSync(config, `version: 1
defaults: { from: 18, to: 24, recipes: [nexus.util-is-array] }
services:
  - { name: bad, path: ${rel(bad)} }
  - { name: child, path: ${rel(child)}, dependsOn: [bad] }
  - { name: good, path: ${rel(good)} }
`);
    const out = path.join(base, 'evidence');
    const result = await migrateAll(config, { out, write: true, concurrency: 2 });
    expect(result.services.find((s) => s.name === 'bad')?.status).toBe('failed');
    expect(result.services.find((s) => s.name === 'child')?.status).toBe('skipped');
    expect(result.services.find((s) => s.name === 'good')?.status).toBe('ok');
    expect(existsSync(path.join(out, 'good', 'report.json'))).toBe(true);
    expect(existsSync(path.join(out, 'summary.json'))).toBe(true);
  });

  it('NEGATIVE: refuses an evidence directory inside a service', async () => {
    const base = mkdtempSync(path.join(tmpdir(), 'nx-mig-'));
    const shared = makeDir({ 'package.json': '{}\n', 'src/a.js': SRC });
    const config = path.join(base, 'nexus.config.yaml');
    writeFileSync(config, `version: 1
defaults: { from: 18, to: 24, recipes: [nexus.util-is-array] }
services:
  - { name: shared-lib, path: ${path.relative(base, shared).split(path.sep).join('/')} }
`);
    await expect(migrateAll(config, { out: path.join(shared, 'evidence'), write: false })).rejects.toThrow(/inside the project/);
  });
});
