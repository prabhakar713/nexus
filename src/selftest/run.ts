import path from 'node:path';
import { NEXUS_VERSION } from '../core/version.js';
import { DEFAULT_CHECKS } from './checks.js';
import { TimeoutError, codeOf } from './errors.js';
import { decideVerdict, summarise } from './verdict.js';
import {
  CHECK_DEFS, type CheckContext, type CheckDef, type CheckId, type CheckOutcome, type CheckRecord, type SelftestDeps, type SelftestDocument, type SelftestFacts,
} from './types.js';
import { MANIFEST_NAME } from './manifest.js';

export const DEFAULT_TIMEOUT_MS = 10_000;
const ROOT_PREFIX = 'nexus selftest ';

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new TimeoutError()), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e: unknown) => { clearTimeout(timer); reject(e); },
    );
  });
}

/** Turns a check outcome into a record. A hang (TIMEOUT) is always `fail`; any other non-pass is `fail` for a required check and `warn` for an optional one. */
export function recordOf(def: CheckDef, outcome: CheckOutcome): CheckRecord {
  const required = (outcome.kind === 'fail' ? undefined : outcome.required) ?? def.required;
  const base = { id: def.id, name: def.name, required };
  if (outcome.kind === 'pass') return { ...base, status: 'ok', yes: true, code: null };
  if (outcome.kind === 'notRun') return { ...base, status: 'notRun', yes: false, code: null };
  const status = outcome.code === 'TIMEOUT' || required ? 'fail' : 'warn';
  return { ...base, status, yes: false, code: outcome.code };
}

async function runOne(def: CheckDef, ctx: CheckContext, tempOk: boolean): Promise<CheckRecord> {
  if (def.needsTemp && !tempOk) return recordOf(def, { kind: 'notRun' });
  const fn = ctx.deps.checks?.[def.id] ?? DEFAULT_CHECKS[def.id];
  let outcome: CheckOutcome;
  try {
    outcome = await withTimeout(Promise.resolve().then(() => fn(ctx)), ctx.deps.timeoutMs);
  } catch (e) {
    outcome = { kind: 'fail', code: codeOf(e) }; // the error text is dropped
  }
  return recordOf(def, outcome);
}

const SHELL_OK = /^[a-z0-9_]{1,16}$/;
function closedName(v: string): string {
  return SHELL_OK.test(v) ? v : 'unknown';
}

export interface SelftestRun {
  document: SelftestDocument;
  /** The temp folder when `keep` was set (printed on stderr by the caller, never in the document). */
  keptPath: string | null;
  /** True when the temp folder could not be removed (a note without a path is printed). */
  cleanupFailed: boolean;
}

export interface SelftestOptions { /** ISO instant for runAt (already validated and normalised). */ runAt: string; keep: boolean }

/**
 * Runs the 24 checks in order and builds the document. Never throws for a failing check. The temp folder
 * `<tmpdir>/nexus selftest <random>` (a name with a space on purpose) is removed in `finally` unless `keep` is set.
 * ST-16 is evaluated first: when it fails, the checks that need the folder are `notRun` (SPEC 6.5), and its record stays at its place in the list.
 */
export async function runSelftest(deps: SelftestDeps, opts: SelftestOptions): Promise<SelftestRun> {
  let root: string | null = null;
  try { root = deps.fs.mkdtempSync(path.join(deps.tmpdir(), ROOT_PREFIX)); } catch { root = null; }
  const copies = new Map<string, string>();
  const ctx: CheckContext = {
    deps,
    root,
    copyFixture(label, files) {
      if (root === null) throw new Error('no temp folder');
      const have = copies.get(label);
      if (have !== undefined) return have;
      const dest = path.join(root, label);
      deps.fs.mkdirSync(dest, { recursive: true });
      for (const [to, from] of Object.entries(files)) {
        const target = path.join(dest, ...to.split('/'));
        deps.fs.mkdirSync(path.dirname(target), { recursive: true });
        deps.fs.cpSync(path.join(deps.fixtureDir, ...from.split('/')), target);
      }
      copies.set(label, dest);
      return dest;
    },
  };
  let result: SelftestRun | null = null;
  try {
    const checks: CheckRecord[] = [];
    const st16 = CHECK_DEFS.find((d) => d.id === 'ST-16')!;
    const probe = await runOne(st16, ctx, true);
    const tempOk = probe.status === 'ok';
    for (const def of CHECK_DEFS) checks.push(def.id === 'ST-16' ? probe : await runOne(def, ctx, tempOk));
    const facts: SelftestFacts = {
      nodeMajor: Number.isInteger(Number(deps.nodeVersion.split('.')[0])) ? Number(deps.nodeVersion.split('.')[0]) : 0,
      platform: closedName(deps.platform),
      arch: closedName(deps.arch),
      shell: deps.shell,
      bundle: safeBundle(deps),
    };
    const document: SelftestDocument = {
      schema: 1, kind: 'nexus-selftest', task: 'T14', nexusVersion: NEXUS_VERSION, runAt: opts.runAt,
      facts, checks, summary: summarise(checks), verdict: decideVerdict(checks),
    };
    result = { document, keptPath: opts.keep ? root : null, cleanupFailed: false };
    return result;
  } finally {
    if (root !== null && !opts.keep) {
      try {
        deps.fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        if (deps.fs.existsSync(root) && result) result.cleanupFailed = true;
      } catch { if (result) result.cleanupFailed = true; }
    }
  }
}

/** A bundle is a folder with MANIFEST.sha256 next to dist/ (existence only: ST-03 does the hashing). */
function safeBundle(deps: SelftestDeps): boolean {
  try { return deps.fs.existsSync(path.join(deps.bundleRoot, MANIFEST_NAME)); } catch { return false; }
}

export type { CheckId };
