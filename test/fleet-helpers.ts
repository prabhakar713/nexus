import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';
import type { CliContext } from '../src/core/cmd.js';
import { registerFleet } from '../src/cli/register-fleet.js';
import type { FleetDeps } from '../src/fleet/context.js';
import type { BaselineCheckPort, BaselineCheckResult } from '../src/fleet/ports.js';
import { runCli, type CliRun } from './cli-harness.js';
import { copyFixture, fixturePath, ledgerPrefix, tempDir } from './phase3-helpers.js';

/** Test helpers for the fleet commands (T44). Fleet folders are temp copies of fixtures/phase3/fleet; fixtures are never written. */

export const ENG1 = 'synthetic.engineer1';
export const ENG2 = 'synthetic.engineer2';
export const DOMAIN = 'synthetic.domainowner';
export const SVC_OWNER = 'synthetic.serviceowner';
export const QA = 'synthetic.qa';
export const SECURITY = 'synthetic.security';
export const RELEASE = 'synthetic.releasemgr';
export const OPS = 'synthetic.ops';
export const NOW = '2026-11-28T09:00:00Z';

/** A fleet folder with fleet.json and the first `n` lines of the sample ledger (n = 0: no ledger file). `edit` may change fleet.json (parsed). */
export function makeFleet(n: number, opts: { dirName?: string; edit?: (json: Record<string, any>) => void } = {}): string {
  const dir = tempDir('nx-fleet-', opts.dirName ?? 'fleet');
  const json = JSON.parse(readFileSync(fixturePath('fleet', 'fleet.json'), 'utf8')) as Record<string, any>;
  if (opts.edit !== undefined) opts.edit(json);
  if (opts.edit === undefined) copyFileSync(fixturePath('fleet', 'fleet.json'), path.join(dir, 'fleet.json'));
  else writeFileSync(path.join(dir, 'fleet.json'), JSON.stringify(json, null, 2) + '\n');
  if (n > 0) writeFileSync(path.join(dir, 'ledger.jsonl'), ledgerPrefix(n));
  return dir;
}

export function ledgerText(dir: string): string {
  return existsSync(path.join(dir, 'ledger.jsonl')) ? readFileSync(path.join(dir, 'ledger.jsonl'), 'utf8') : '';
}
export function ledgerLines(dir: string): Array<Record<string, any>> {
  return ledgerText(dir).split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as Record<string, any>);
}

export function readyBaseline(): BaselineCheckPort {
  return async () => ({ available: true, verdict: 'READY', complete: true, unmet: [] });
}
export function notReadyBaseline(): BaselineCheckPort {
  return async () => ({ available: true, verdict: 'NOT_READY', complete: false, unmet: [{ id: 'BL-02', code: 'INTERVIEW_INCOMPLETE' }, { id: 'BL-04', code: 'SCENARIOS_NOT_SIGNED' }] });
}
export function fakeBaseline(result: BaselineCheckResult): BaselineCheckPort {
  return async () => result;
}

export function fixedDeps(over: Partial<FleetDeps> = {}): Partial<FleetDeps> {
  return { baseline: readyBaseline(), clock: () => new Date('2026-11-28T09:00:00Z'), ...over };
}

/** Runs `nexus fleet <args>` through the real CLI wiring with injected deps. */
export function fleetCli(args: string[], deps: Partial<FleetDeps> = fixedDeps()): Promise<CliRun> {
  return runCli((ctx: CliContext) => { registerFleet(ctx, deps); }, ['fleet', ...args]);
}

export interface Parsed { run: CliRun; json: any; code: number }
export async function fleet(args: string[], deps?: Partial<FleetDeps>): Promise<Parsed> {
  const run = await fleetCli(args, deps);
  let json: any = null;
  if (run.stdout.trim().startsWith('{')) { try { json = JSON.parse(run.stdout); } catch { json = null; } }
  return { run, json, code: run.exitCode };
}

/** An evidence folder copy (outside any service folder). `complete` = the READY sample, else the incomplete one. */
export function evidenceCopy(complete = true): string {
  return copyFixture(complete ? 'evidence-sample/express-service-evidence' : 'evidence-sample/incomplete-evidence', { dirName: 'evidence' });
}

export function writeCompare(dir: string, over: Record<string, unknown> = {}): string {
  const file = path.join(dir, 'compare.json');
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify({ schema: 1, kind: 'nexus-compare', verdict: 'CLEAN', complete: true, summary: {}, ...over }, null, 2));
  return file;
}

/** Common flags of a state-changing command. */
export const W = (dir: string, actor = ENG1): string[] => ['--fleet', dir, '--actor', actor, '--now', NOW];

/** Drives one fleet through the CLI. */
export class Driver {
  readonly ev = evidenceCopy(true);
  readonly cmpDir = tempDir('nx-cmp-');
  constructor(readonly dir: string, readonly svc: string, readonly deps = fixedDeps()) {}
  run(args: string[], actor = ENG1): Promise<Parsed> { return fleet([...args, ...(args[0] === 'status' ? [] : W(this.dir, actor))], this.deps); }
  ok(p: Parsed, label: string): Parsed { expect(p.code, `${label}: ${p.run.stdout.slice(0, 600)} ${p.run.stderr}`).toBe(0); return p; }
  start(ticket = 'CHG-1') { return this.run(['start', this.svc, '--ticket', ticket]); }
  approve(role: string, scope: string, approver: string, extra: string[] = []) {
    return this.run(['approve', this.svc, '--role', role, '--scope', scope, '--approver', approver, '--approval-ref', `APR-${scope}`, ...extra]);
  }
  advance(to: string, extra: string[] = []) { return this.run(['advance', this.svc, '--to', to, ...extra]); }
  async toBaselineReady() {
    this.ok(await this.start(), 'start');
    this.ok(await this.approve('domain-owner', 'scenarios', DOMAIN, ['--evidence', this.ev]), 'approve G1');
    this.ok(await this.advance('baseline-ready', ['--evidence', this.ev]), 'advance baseline-ready');
  }
  async toChanges() {
    await this.toBaselineReady();
    this.ok(await this.approve('service-owner', 'plan', SVC_OWNER), 'approve plan');
    this.ok(await this.advance('changes'), 'advance changes');
  }
  async toValidating() { await this.toChanges(); this.ok(await this.advance('validating'), 'advance validating'); }
  cmp(over: Record<string, unknown> = {}, name = 'cmp'): string {
    const d = path.join(this.cmpDir, name);
    mkdirSync(d, { recursive: true });
    return writeCompare(d, over);
  }
  async g6Approvals(cmpFile: string) {
    this.ok(await this.approve('domain-owner', 'compare', DOMAIN, ['--compare-file', cmpFile]), 'approve compare');
    this.ok(await this.approve('qa', 'test-green', QA), 'approve qa');
    this.ok(await this.approve('security', 'security-review', SECURITY), 'approve security');
  }
  async toApproved() {
    await this.toValidating();
    const c = this.cmp();
    await this.g6Approvals(c);
    this.ok(await this.advance('approved', ['--tests-green-old', '--tests-green-new', '--compare-file', c]), 'advance approved');
    return c;
  }
  async toRolledOut() {
    await this.toApproved();
    this.ok(await this.approve('release-manager', 'rollback', RELEASE), 'approve rollback');
    this.ok(await this.approve('operations', 'rollout', OPS), 'approve rollout');
    this.ok(await this.advance('rolled-out', ['--rollback-rehearsed']), 'advance rolled-out');
  }
  async readyToFinish() {
    await this.toRolledOut();
    this.ok(await this.approve('service-owner', 'certification', SVC_OWNER), 'approve certification');
  }
}

