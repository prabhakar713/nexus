import type { CommandResult } from '../core/cmd.js';
import { egressCheck, egressRefusal } from '../core/egress.js';
import { checkBaseline, renderCheckText } from '../baseline/check.js';
import { initBaseline, type InitOptions } from '../baseline/init.js';
import { recordBaseline, type RecordOptions } from '../baseline/record.js';
import { BaselineError } from '../baseline/schema.js';

/**
 * Handlers of `nexus baseline init|record|check` (T42). Pure of Commander: each returns a CommandResult and never prints or exits.
 * State-changing commands (init, record) exit 2 when they refuse and write nothing (decision P3-D1); `check` is a read-only evaluator: exit 0 READY, 1 NOT_READY.
 * A refusal prints one stderr line `<CODE>: <message>`; messages never carry file content or a rejected value.
 */

export function refusal(e: unknown): CommandResult {
  if (e instanceof BaselineError) return { exitCode: 2, stderr: [`${e.code}: ${e.message}`] };
  throw e;
}

/** Standard egress check on a document that is about to be printed: a hit prints nothing and exits 2. */
export function egressGate(value: unknown): CommandResult | null {
  const e = egressCheck(value, { mode: 'standard' });
  return e.ok ? null : { exitCode: 2, stderr: [egressRefusal(e)] };
}

export function runBaselineInit(args: InitOptions): CommandResult {
  try {
    const r = initBaseline(args);
    const stdout = { schema: 1, kind: 'nexus-baseline-init', service: r.service, fromMajor: r.fromMajor, toMajor: 24, thresholds: r.thresholds, created: r.created };
    return egressGate(stdout) ?? { exitCode: 0, stdout, stderr: ['next: fill baseline/interview-notes.md with the service owner, define the scenarios, then record the old-Node test run'] };
  } catch (e) { return refusal(e); }
}

export function runBaselineRecord(args: RecordOptions): CommandResult {
  try {
    const r = recordBaseline(args);
    const stdout = { schema: 1, kind: 'nexus-baseline-record', type: r.type, id: r.id, file: r.file, ...r.info };
    return egressGate(stdout) ?? { exitCode: 0, stdout, stderr: r.warnings };
  } catch (e) { return refusal(e); }
}

export interface BaselineCheckArgs { dir: string; evidence: string; format?: string }

export function runBaselineCheck(args: BaselineCheckArgs): CommandResult {
  const format = args.format ?? 'json';
  if (format !== 'json' && format !== 'text') return { exitCode: 2, stderr: ['USAGE: --format must be json or text'] };
  try {
    const report = checkBaseline(args.dir, args.evidence);
    const exitCode = report.verdict === 'READY' ? 0 : 1;
    const refused = egressGate(report);
    if (refused) return refused;
    return format === 'json' ? { exitCode, stdout: report } : { exitCode, stdoutText: renderCheckText(report) };
  } catch (e) { return refusal(e); }
}
