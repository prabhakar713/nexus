import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CliContext } from '../src/core/cmd.js';
import { registerMemory } from '../src/cli/register-memory.js';
import { registerFleet } from '../src/cli/register-fleet.js';
import type { MemoryDeps } from '../src/memory/journal.js';
import type { FleetDeps } from '../src/fleet/context.js';
import { canonicalJson, sha256Hex } from '../src/core/canonical.js';
import { appendEntry, type ChainEntry, type ChainHead } from '../src/core/hashchain.js';
import { runCli, type CliRun } from './cli-harness.js';
import { copyFixture, fixturePath, tempDir } from './phase3-helpers.js';
import { Driver, fixedDeps, makeFleet, DOMAIN, ENG1, SVC_OWNER, W } from './fleet-helpers.js';

/** Test helpers of the memory commands (T45). Memory folders are temp copies of fixtures/phase3/memory-store; fixtures are never written. */

export const NOW = '2026-11-28T00:00:00Z';
export const STEWARD = 'synthetic.steward';
export const OWNER = 'synthetic.serviceowner';

export function memCopy(): string {
  return copyFixture('memory-store', { dirName: 'memory' });
}

export function memDeps(over: Partial<MemoryDeps> = {}): Partial<MemoryDeps> {
  return { clock: () => new Date('2026-11-28T00:00:00Z'), ...over };
}

export interface Parsed { run: CliRun; json: any; code: number }

async function parse(run: CliRun): Promise<Parsed> {
  let json: any = null;
  if (run.stdout.trim().startsWith('{')) { try { json = JSON.parse(run.stdout); } catch { json = null; } }
  return { run, json, code: run.exitCode };
}

/** Runs `nexus <args>` through the real memory wiring with injected deps. */
export async function mem(args: string[], deps: Partial<MemoryDeps> = memDeps()): Promise<Parsed> {
  return parse(await runCli((ctx: CliContext) => { registerMemory(ctx, deps); }, args));
}

/** Common flags of a write command: memory folder, actor, now. */
export const MW = (dir: string, actor = STEWARD, now = NOW): string[] => ['--memory', dir, '--actor', actor, '--now', now];

export const read = (dir: string, rel: string): string => readFileSync(path.join(dir, ...rel.split('/')), 'utf8');
export const jsonl = (dir: string, rel: string): any[] => read(dir, rel).split('\n').filter((l) => l !== '').map((l) => JSON.parse(l));
export const journal = (dir: string): any[] => jsonl(dir, 'journal.jsonl');

/** Rewrites journal.jsonl from the given entries (re-chaining them), for tests that alter history legitimately. */
export function rechain(dir: string, entries: Array<Omit<ChainEntry, 'v' | 'prev' | 'hash' | 'seq'>>): void {
  let head: ChainHead | null = null;
  let text = '';
  for (const e of entries) {
    const b = appendEntry(head, { ts: e.ts, actor: e.actor, event: e.event, service: e.service ?? null, data: e.data }, { checkContent: false });
    text += b.line;
    head = { seq: b.entry.seq, hash: b.entry.hash, ts: b.entry.ts };
  }
  writeFileSync(path.join(dir, 'journal.jsonl'), text);
}

/** An empty directory for a fresh memory (memory init target; it must not exist yet or be empty). */
export const freshMemoryDir = (): string => path.join(tempDir('nx-mem-'), 'memory');

/** A service directory copy of the express-service fixture. */
export function serviceCopy(name = 'express-service'): string {
  return copyFixture(name, { dirName: name });
}

/** Evidence copy with outcomes.json (the one of the sample, with `edit` applied). */
export function evidenceWithOutcomes(edit?: (o: Record<string, any>) => void): string {
  const ev = copyFixture('evidence-sample/express-service-evidence', { dirName: 'evidence' });
  if (edit !== undefined) {
    const file = path.join(ev, 'outcomes.json');
    const o = JSON.parse(readFileSync(file, 'utf8')) as Record<string, any>;
    edit(o);
    writeFileSync(file, JSON.stringify(o, null, 2) + '\n');
  }
  return ev;
}

export const OUTCOMES_SERVICE = 'synthetic-express-service';

/** A fleet folder (one service named like the evidence sample) driven through the real fleet commands to `certified`, or left at `rolled-out`. */
export async function certifiedFleet(opts: { finish?: boolean; serviceName?: string } = {}): Promise<{ fleetDir: string; service: string; evidence: string }> {
  const service = opts.serviceName ?? OUTCOMES_SERVICE;
  const fleetDir = makeFleet(0, {
    dirName: 'fleet',
    edit: (j) => { j.services = [{ name: service, path: '../projects/' + service, dependsOn: [], from: 18, risk: 3, frameworks: ['Express'], packageManager: 'npm', tags: [], keyDeps: [] }]; },
  });
  const deps = fixedDeps();
  const init = await runCli((ctx: CliContext) => { registerFleet(ctx, deps as Partial<FleetDeps>); }, ['fleet', 'init', ...W(fleetDir)]);
  if (init.exitCode !== 0) throw new Error('fleet init failed: ' + init.stdout + init.stderr);
  const d = new Driver(fleetDir, service, deps as never);
  if (opts.finish === false) { await d.toRolledOut(); return { fleetDir, service, evidence: d.ev }; }
  await d.readyToFinish();
  const done = await d.run(['finish', service, '--evidence', d.ev, '--na', 'DOD-09', '--na', 'DOD-10', '--reason-code', 'NOT_USED']);
  if (done.code !== 0) throw new Error('finish failed: ' + done.run.stdout + done.run.stderr);
  return { fleetDir, service, evidence: d.ev };
}

export { fixturePath, existsSync, mkdirSync, cpSync, canonicalJson, sha256Hex, DOMAIN, ENG1, SVC_OWNER };
