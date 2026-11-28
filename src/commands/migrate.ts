import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, orderServices, resolveServicePath, type NexusConfig } from '../core/config.js';
import { isInside } from '../core/inside.js';
import { runRecipes } from '../core/runner.js';
import { writeReport } from './report.js';

export interface ServiceOutcome {
  name: string;
  status: 'ok' | 'failed' | 'skipped';
  reason?: string;
}

export async function scheduleServices(
  services: Array<{ name: string; dependsOn?: string[] }>,
  concurrency: number,
  run: (name: string) => Promise<void>,
): Promise<ServiceOutcome[]> {
  const order = orderServices({ services: services.map((s) => ({ name: s.name, dependsOn: s.dependsOn ?? [] })) });
  const deps = new Map(services.map((s) => [s.name, s.dependsOn ?? []]));
  const status = new Map<string, 'pending' | 'running' | 'ok' | 'failed' | 'skipped'>();
  const reasons = new Map<string, string>();
  for (const name of order) status.set(name, 'pending');
  const limit = Math.max(1, Math.floor(concurrency) || 1);

  await new Promise<void>((resolve, reject) => {
    let active = 0;
    let settled = false;
    const done = (): void => {
      if (settled) return;
      if (active > 0) return;
      if (order.every((name) => {
        const st = status.get(name);
        return st !== 'pending' && st !== 'running';
      })) {
        settled = true;
        resolve();
      }
    };
    const kick = (): void => {
      if (settled) return;
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const name of order) {
          if (status.get(name) !== 'pending') continue;
          const ds = deps.get(name) ?? [];
          if (ds.some((d) => status.get(d) === 'pending' || status.get(d) === 'running')) continue;
          const bad = ds.find((d) => status.get(d) !== 'ok');
          if (bad) {
            status.set(name, 'skipped');
            reasons.set(name, `dependency ${bad} ${status.get(bad)}`);
            progressed = true;
          }
        }
      }
      for (const name of order) {
        if (active >= limit) break;
        if (status.get(name) !== 'pending') continue;
        const ds = deps.get(name) ?? [];
        if (!ds.every((d) => status.get(d) === 'ok')) continue;
        status.set(name, 'running');
        active++;
        Promise.resolve().then(() => run(name)).then(() => {
          status.set(name, 'ok');
        }, (e: unknown) => {
          status.set(name, 'failed');
          reasons.set(name, e instanceof Error ? e.message : String(e));
        }).finally(() => {
          active--;
          kick();
          done();
        });
      }
      done();
    };
    try { kick(); } catch (e) { settled = true; reject(e instanceof Error ? e : new Error(String(e))); }
  });

  return order.map((name) => {
    const st = status.get(name);
    const outcome: ServiceOutcome = { name, status: st === 'ok' || st === 'failed' || st === 'skipped' ? st : 'failed' };
    const reason = reasons.get(name);
    if (reason) outcome.reason = reason;
    return outcome;
  });
}

export async function migrateAll(configFile: string, opts: { out: string; write?: boolean; concurrency?: number }): Promise<{ services: ServiceOutcome[]; ok: number; failed: number; skipped: number }> {
  const loaded = loadConfig(configFile);
  if (!loaded.ok) throw new Error(loaded.errors.map((e) => `${e.path}: ${e.message}`).join('; '));
  const config: NexusConfig = loaded.config;
  const out = path.resolve(opts.out);
  for (const service of config.services) {
    const dir = resolveServicePath(configFile, service.path);
    if (isInside(dir, out) || isInside(dir, path.join(out, service.name))) {
      throw new Error('Refusing to write evidence inside the project. Choose a directory outside the source tree.');
    }
  }
  mkdirSync(out, { recursive: true });
  const byName = new Map(config.services.map((s) => [s.name, s]));
  const services = await scheduleServices(config.services, opts.concurrency ?? 2, async (name) => {
    const service = byName.get(name);
    if (!service) throw new Error(`unknown service ${name}`);
    const dir = resolveServicePath(configFile, service.path);
    const run = await runRecipes(dir, config.defaults.recipes, { write: opts.write === true });
    if (run.errors.length > 0) throw new Error(`${run.errors.length} file(s) failed in the recipe run${run.rolledBack ? ' (rolled back)' : ''}`);
    const rep = await writeReport(dir, service.from, service.to, path.join(out, service.name));
    if (rep.detect.errors.length > 0) throw new Error(`${rep.detect.errors.length} file(s) failed in detect`);
  });
  const summary = {
    services,
    ok: services.filter((s) => s.status === 'ok').length,
    failed: services.filter((s) => s.status === 'failed').length,
    skipped: services.filter((s) => s.status === 'skipped').length,
  };
  writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', 'utf8');
  const md = ['# NEXUS migrate-all', '', '| service | status | reason |', '| --- | --- | --- |',
    ...services.map((s) => `| ${s.name} | ${s.status} | ${s.reason ?? ''} |`), ''].join('\n');
  writeFileSync(path.join(out, 'summary.md'), md, 'utf8');
  return summary;
}
