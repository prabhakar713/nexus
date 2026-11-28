import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CommandResult } from '../core/cmd.js';
import { egressCheck, egressRefusal } from '../core/egress.js';
import { resolveOut, SafeOutError } from '../core/safe-out.js';
import { catalogTemplate, validateCatalogFile } from '../leap/catalog.js';
import { leapCheck, leapOptionsFromFlags, type LeapFlags } from '../leap/check.js';
import { LeapError, describeIssueList } from '../leap/errors.js';
import { renderLeapText } from '../leap/render.js';

/**
 * Handlers of `nexus leap check|validate-catalog|template` (T43). Pure of Commander. `leap check` is a read-only evaluator: exit 0 when nothing reaches the
 * `--fail-on` threshold, 1 when something does, 2 for unusable input or a refused `--out`. Messages never carry file content, a URL or a rejected value.
 */

export type FailOn = 'blocked' | 'review' | 'inconclusive';

export interface LeapCheckArgs extends LeapFlags {
  dir: string;
  failOn?: string;
  out?: string;
  format?: string;
}

function refusal(e: unknown): CommandResult {
  if (e instanceof LeapError) {
    const lines = [e.message];
    if (e.code === 'CATALOG_INVALID' || e.code === 'DEPDB_INVALID') for (const i of e.issues.slice(0, 20)) lines.push(`${i.path}: ${i.message}`);
    return { exitCode: 2, stderr: lines };
  }
  throw e;
}

function gate(value: unknown): CommandResult | null {
  const e = egressCheck(value, { mode: 'standard' });
  return e.ok ? null : { exitCode: 2, stderr: [egressRefusal(e)] };
}

export function runLeapCheck(args: LeapCheckArgs, env: Readonly<Record<string, string | undefined>> = process.env): CommandResult {
  try {
    const failOn = args.failOn ?? 'blocked';
    if (failOn !== 'blocked' && failOn !== 'review' && failOn !== 'inconclusive') throw new LeapError('USAGE', '--fail-on must be blocked, review or inconclusive');
    const format = args.format ?? 'json';
    if (format !== 'json' && format !== 'text') throw new LeapError('USAGE', '--format must be json or text');
    const dir = path.resolve(args.dir);
    let outFile: string | undefined;
    if (args.out !== undefined) {
      try { outFile = resolveOut(args.out, { projectDirs: [dir] }); } catch (e) {
        if (e instanceof SafeOutError) throw new LeapError('OUT_REFUSED', `--out refused: ${e.message}`);
        throw e;
      }
    }
    const opts = leapOptionsFromFlags(args, env);
    const report = leapCheck(dir, opts);
    const refused = gate(report);
    if (refused) return refused;
    const text = format === 'text' ? renderLeapText(report) : undefined;
    if (text !== undefined) { const t = gate(text); if (t) return t; }
    if (outFile !== undefined) {
      try { writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' }); } catch (e) {
        throw new LeapError('OUT_REFUSED', (e as NodeJS.ErrnoException).code === 'EEXIST' ? '--out refused: the file already exists; nothing was overwritten' : '--out refused: the file cannot be written');
      }
    }
    const v = report.summary.verdicts;
    const failed = failOn === 'blocked' ? v.blocked > 0 : failOn === 'review' ? v.blocked + v.review > 0 : report.verdict !== 'CLEAN';
    const exitCode = failed ? 1 : 0;
    return text !== undefined ? { exitCode, stdoutText: text } : { exitCode, stdout: report };
  } catch (e) { return refusal(e); }
}

export function runLeapValidateCatalog(file: string): CommandResult {
  try {
    const { issues, packages } = validateCatalogFile(file);
    const stdout = issues.length === 0 ? { valid: true, packages } : { valid: false, errors: issues };
    return gate(stdout) ?? { exitCode: issues.length === 0 ? 0 : 2, stdout, stderr: issues.length === 0 ? undefined : [`invalid catalog ${path.basename(file)}: ${describeIssueList(issues, 3)}`] };
  } catch (e) { return refusal(e); }
}

export function runLeapTemplate(): CommandResult {
  return { exitCode: 0, stdout: catalogTemplate() };
}
