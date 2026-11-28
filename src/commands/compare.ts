import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CommandResult } from '../core/cmd.js';
import { egressCheck, egressRefusal } from '../core/egress.js';
import { resolveOut, SafeOutError } from '../core/safe-out.js';
import { compareEvidence } from '../baseline/compare.js';
import { BaselineError } from '../baseline/schema.js';
import { refusal } from './baseline.js';

/**
 * Handler of `nexus compare <oldEvidence> <newEvidence>` (T42, SPEC 2.6). Exit 0 only for a CLEAN compare, 1 for FINDINGS or INCONCLUSIVE, 2 for invalid input
 * or a refused `--out`. `--out` is written with `wx` outside every project: the folders named with `--project` and any folder up the path that holds a package.json
 * (a compare has no service directory of its own, so the project is found from the output path).
 */

export interface CompareArgs {
  old: string;
  new: string;
  scenarios?: string;
  expectNew?: string;
  timingRatio?: string;
  timingMinMs?: string;
  ignoreHeader?: string[];
  out?: string;
  project?: string[];
}

function num(v: string | undefined, flag: string, integer: boolean): number | undefined {
  if (v === undefined) return undefined;
  const n = /^\d{1,10}(?:\.\d{1,6})?$/.test(v.trim()) ? Number(v.trim()) : NaN;
  if (!Number.isFinite(n) || (integer && !Number.isInteger(n))) throw new BaselineError('USAGE', `${flag} must be a ${integer ? 'whole ' : ''}number (the value is not shown)`);
  return n;
}

/** Folders at or above `start` that contain a package.json: the service the output would end up in. */
function enclosingProjects(start: string): string[] {
  const found: string[] = [];
  let dir = path.dirname(path.resolve(start));
  for (;;) {
    if (existsSync(path.join(dir, 'package.json'))) found.push(dir);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return found;
}

export function runCompare(args: CompareArgs): CommandResult {
  try {
    let outFile: string | undefined;
    if (args.out !== undefined) {
      try { outFile = resolveOut(args.out, { projectDirs: [...(args.project ?? []).map((p) => path.resolve(p)), ...enclosingProjects(args.out)] }); } catch (e) {
        if (e instanceof SafeOutError) throw new BaselineError('OUT_REFUSED', e.message);
        throw e;
      }
    }
    const report = compareEvidence(args.old, args.new, {
      scenarios: args.scenarios,
      expectNew: num(args.expectNew, '--expect-new', true),
      timingRatio: num(args.timingRatio, '--timing-ratio', false),
      timingMinMs: num(args.timingMinMs, '--timing-min-ms', true),
      ignoreHeaders: args.ignoreHeader,
    });
    const egress = egressCheck(report, { mode: 'standard' });
    if (!egress.ok) return { exitCode: 2, stderr: [egressRefusal(egress)] };
    if (outFile !== undefined) {
      try { writeFileSync(outFile, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' }); } catch (e) {
        throw new BaselineError('OUT_REFUSED', (e as NodeJS.ErrnoException).code === 'EEXIST' ? 'the --out file already exists; nothing was overwritten' : 'the --out file cannot be written');
      }
    }
    return { exitCode: report.verdict === 'CLEAN' ? 0 : 1, stdout: report };
  } catch (e) { return refusal(e); }
}
