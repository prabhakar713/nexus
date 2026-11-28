import type * as NodeFs from 'node:fs';

/**
 * Shared types and the fixed vocabulary of `nexus selftest` (T46, SPEC phase 3 section 6).
 * Everything that can reach the output document is a member of one of the closed lists below: no path, no user name,
 * no host name, no environment name or value and no OS error text can be put in it by construction (SPEC 6.4).
 */

/** The 24 checks: ids and names are stable and their ORDER is part of the contract (fixtures/phase3/selftest/EXPECTED.md). */
export const CHECK_DEFS = [
  { id: 'ST-01', name: 'node-version', required: true, needsTemp: false },
  { id: 'ST-02', name: 'platform', required: false, needsTemp: false },
  { id: 'ST-03', name: 'bundle-integrity', required: true, needsTemp: false },
  { id: 'ST-04', name: 'knowledge-base', required: true, needsTemp: false },
  { id: 'ST-05', name: 'parser', required: true, needsTemp: false },
  { id: 'ST-06', name: 'embedded-fixture', required: true, needsTemp: false },
  { id: 'ST-07', name: 'scan', required: true, needsTemp: true },
  { id: 'ST-08', name: 'detect', required: true, needsTemp: true },
  { id: 'ST-09', name: 'plan', required: true, needsTemp: true },
  { id: 'ST-10', name: 'run-dry-run', required: true, needsTemp: true },
  { id: 'ST-11', name: 'report', required: true, needsTemp: true },
  { id: 'ST-12', name: 'inventory', required: true, needsTemp: true },
  { id: 'ST-13', name: 'deps-lockfile-v1', required: true, needsTemp: true },
  { id: 'ST-14', name: 'git', required: false, needsTemp: false },
  { id: 'ST-15', name: 'git-identity', required: false, needsTemp: false },
  { id: 'ST-16', name: 'temp-writable', required: true, needsTemp: false },
  { id: 'ST-17', name: 'path-with-spaces', required: true, needsTemp: true },
  { id: 'ST-18', name: 'path-non-ascii', required: false, needsTemp: true },
  { id: 'ST-19', name: 'crlf-preserved', required: true, needsTemp: true },
  { id: 'ST-20', name: 'bom-preserved', required: true, needsTemp: true },
  { id: 'ST-21', name: 'long-path', required: false, needsTemp: true },
  { id: 'ST-22', name: 'utf8-roundtrip', required: true, needsTemp: true },
  { id: 'ST-23', name: 'clock-sane', required: false, needsTemp: false },
  { id: 'ST-24', name: 'audit-log-writable', required: false, needsTemp: true },
] as const;

export type CheckId = (typeof CHECK_DEFS)[number]['id'];
export type CheckDef = { id: CheckId; name: string; required: boolean; needsTemp: boolean };

export const CHECK_IDS: readonly CheckId[] = CHECK_DEFS.map((d) => d.id);

/** ok; warn (an optional check did not pass); fail (a required check did not pass, or any check hung); notRun (not applicable or its prerequisite failed). */
export type CheckStatus = 'ok' | 'warn' | 'fail' | 'notRun';
export const CHECK_STATUSES: readonly CheckStatus[] = ['ok', 'warn', 'fail', 'notRun'];

/** The fixed list of codes (SPEC 6.4 rule 2). OS error text is mapped to one of these or to UNEXPECTED_RESULT. */
export const SELFTEST_CODES = [
  'NODE_TOO_OLD', 'HASH_MISMATCH', 'GIT_MISSING', 'NOT_CONFIGURED', 'ENAMETOOLONG', 'TIMEOUT', 'CLOCK_IMPLAUSIBLE',
  'NON_ASCII_PATH_FAILED', 'FIXTURE_MISSING', 'UNEXPECTED_RESULT', 'NOT_WRITABLE',
] as const;
export type SelftestCode = (typeof SELFTEST_CODES)[number];

export const VERDICTS = ['PASS', 'PASS_WITH_WARNINGS', 'FAIL', 'INCOMPLETE'] as const;
export type SelftestVerdict = (typeof VERDICTS)[number];

/** What a check function returns. The runner turns it into a status using the check's `required` flag (or the override). */
export type CheckOutcome =
  | { kind: 'pass'; /** Overrides the default `required` of the check (ST-03 is required only inside a bundle). */ required?: boolean }
  | { kind: 'fail'; code: SelftestCode }
  | { kind: 'notRun'; required?: boolean };

export const pass = (required?: boolean): CheckOutcome => (required === undefined ? { kind: 'pass' } : { kind: 'pass', required });
export const failWith = (code: SelftestCode): CheckOutcome => ({ kind: 'fail', code });
export const notRun = (required?: boolean): CheckOutcome => (required === undefined ? { kind: 'notRun' } : { kind: 'notRun', required });

/** One entry of `checks` in the document: exactly these six keys, in this order (F6-A02). */
export interface CheckRecord {
  id: CheckId;
  name: string;
  required: boolean;
  status: CheckStatus;
  yes: boolean;
  code: SelftestCode | null;
}

export type ShellName = 'bash' | 'zsh' | 'sh' | 'fish' | 'dash' | 'ksh' | 'powershell' | 'pwsh' | 'cmd' | 'unknown';

export interface SelftestFacts {
  nodeMajor: number;
  platform: string;
  arch: string;
  shell: ShellName;
  bundle: boolean;
}

export interface SelftestSummary { ok: number; warn: number; fail: number; notRun: number }

export interface SelftestDocument {
  schema: 1;
  kind: 'nexus-selftest';
  task: 'T14';
  nexusVersion: string;
  runAt: string;
  facts: SelftestFacts;
  checks: CheckRecord[];
  summary: SelftestSummary;
  verdict: SelftestVerdict;
}

/** The subset of node:fs the checks use, so a test can make one call fail (for example ENAMETOOLONG). */
export type FsOps = Pick<
  typeof NodeFs,
  'mkdirSync' | 'writeFileSync' | 'readFileSync' | 'rmSync' | 'mkdtempSync' | 'readdirSync' | 'statSync' | 'existsSync' | 'appendFileSync' | 'cpSync'
>;

/** Result of one `git` run. Never carries output: only whether it started and how it ended. */
export interface GitResult {
  /** False when the program could not be started (not on PATH). */
  started: boolean;
  /** Exit status, or null when it did not end normally. */
  status: number | null;
  timedOut?: boolean;
}
/** Runs `git <args>` with shell false. Implemented only in src/commands/selftest.ts (the one file of the feature allowed to start a program: the C-07 allow-list). */
export type GitRunner = (args: readonly string[]) => Promise<GitResult>;

/** Everything the selftest takes from the machine, injectable so tests can force each result. */
export interface SelftestDeps {
  /** process.versions.node */
  nodeVersion: string;
  platform: string;
  arch: string;
  shell: ShellName;
  /** The system clock (ST-23 and, without --now, runAt). */
  now: () => Date;
  /** os.tmpdir() */
  tmpdir: () => string;
  fs: FsOps;
  git: GitRunner;
  /** Folder that holds MANIFEST.sha256 when running from a bundle (the package root: the parent of dist/). */
  bundleRoot: string;
  /** data/selftest of this installation. */
  fixtureDir: string;
  /** Per-check timeout (default 10 000 ms). */
  timeoutMs: number;
  /** Replace single checks (tests). */
  checks?: Partial<Record<CheckId, CheckFn>>;
  /** Values that must never appear in the document: absolute paths (substring match) and names (whole-value match). */
  forbidden: () => { paths: string[]; names: string[] };
}

export interface CheckContext {
  deps: SelftestDeps;
  /** The temp folder `<tmpdir>/nexus selftest <random>`, or null when it could not be created. */
  root: string | null;
  /** Copy fixture files to `<root>/<label>`; `files` maps destination (relative to the new folder) to source (relative to the fixture folder). Returns the absolute folder. Throws when `root` is null. */
  copyFixture(label: string, files: Readonly<Record<string, string>>): string;
}

export type CheckFn = (ctx: CheckContext) => CheckOutcome | Promise<CheckOutcome>;
export type CheckTable = Record<CheckId, CheckFn>;
