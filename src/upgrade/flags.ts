/**
 * Flags of `nexus upgrade` (T51, UX design 01 section 3 and 08 section 2.1). `normaliseArgs` checks every value and every combination
 * BEFORE anything is read or written, so a bad command line never touches the project or the evidence folder.
 * There is no --force, no --allow-dirty and no --no-verify. The dangerous flags have no short alias (register-upgrade.ts).
 */
import { assertOverridesAllowed } from './overrides.js';
import { UpgradeRefusal } from './messages.js';
import type { ProviderKind } from './ports.js';

/** What the command line gives (commander) or a test passes. Strings are accepted where a number is meant. */
export interface UpgradeArgs {
  project?: string;
  from?: number | string;
  out?: string;
  apply?: boolean;
  execute?: boolean;
  yes?: boolean;
  noInput?: boolean;
  provider?: string;
  nodeBin?: string[];
  allowScripts?: boolean;
  path?: string;
  hops?: number | string;
  commit?: boolean;
  bumpRuntime?: boolean;
  pin?: string;
  ticket?: string;
  check?: boolean;
  strict?: boolean;
  until?: string;
  acceptDep?: string[];
  acceptBaselineFailure?: string;
  expectDigest?: string;
  restart?: boolean;
  format?: string;
  json?: boolean;
  verbose?: boolean;
  accessible?: boolean;
  ascii?: boolean;
  color?: string;
  /** `--no-probes`: never start another program to find a runtime provider (docker). */
  noProbes?: boolean;
}

export const STAGE_ORDER = ['understand', 'baseline', 'plan', 'detect', 'dry-run', 'apply', 'verify', 'evidence'] as const;
export type UntilStage = (typeof STAGE_ORDER)[number];

export interface Opts {
  project: string;
  from?: number;
  out?: string;
  apply: boolean;
  execute: boolean;
  yes: boolean;
  noInput: boolean;
  provider: 'auto' | ProviderKind;
  nodeBins: Record<number, string>;
  allowScripts: boolean;
  pathMode: 'stepwise' | 'jump';
  hops: number | 'all';
  commit: boolean;
  bumpRuntime: boolean;
  pin?: string;
  ticket?: string;
  check: boolean;
  strict: boolean;
  until: UntilStage;
  acceptDep: string[];
  acceptBaselineFailure?: string;
  expectDigest?: string;
  restart: boolean;
  format: 'text' | 'json' | 'vscode';
  verbose: boolean;
  accessible: boolean;
  ascii: boolean;
  color: 'auto' | 'never' | 'always';
  probes: boolean;
}

const bad = (message: string): never => { throw new UpgradeRefusal('NX-E110', message); };
const conflict = (message: string): never => { throw new UpgradeRefusal('NX-E111', message); };
const oneOf = <T extends string>(name: string, value: string | undefined, allowed: readonly T[], dflt: T): T => {
  if (value === undefined) return dflt;
  if (!(allowed as readonly string[]).includes(value)) bad(`${name} must be one of: ${allowed.join(', ')}.`);
  return value as T;
};
const intIn = (name: string, value: number | string, lo: number, hi: number): number => {
  const n = typeof value === 'number' ? value : /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (!Number.isInteger(n) || n < lo || n > hi) bad(`${name} must be a whole number from ${lo} to ${hi}.`);
  return n;
};

const NPM_NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/** Remove control and bidirectional characters, collapse white space, cap the length. */
export function cleanText(value: string, max = 200): string {
  const t = value.replace(CONTROL, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 3) + '...' : t;
}

export function normaliseArgs(a: UpgradeArgs, env: Record<string, string | undefined>): Opts {
  // The override guard comes first: a forbidden flag is refused before any other check can leak a hint about the project.
  assertOverridesAllowed({ yes: a.yes, acceptDep: a.acceptDep, acceptBaselineFailure: a.acceptBaselineFailure, restart: a.restart }, env);

  const apply = a.apply === true;
  const execute = a.execute === true;
  const commit = a.commit === true;
  const check = a.check === true;
  if (apply && check) conflict('--apply cannot be combined with --check: --check is a dry run.');
  if (commit && !apply) conflict('--commit needs --apply: nothing is committed unless something was written.');

  let hops: number | 'all' = 1;
  if (a.hops !== undefined) {
    if (a.hops === 'all') hops = 'all';
    else hops = intIn('--hops', a.hops, 1, 10);
  }
  if ((hops === 'all' || hops > 1) && !commit) bad('Several hops need --commit: the git tree must be clean again before the next hop.');

  const format = a.json === true ? 'json' : oneOf('--format', a.format, ['text', 'json', 'vscode'] as const, 'text');
  if (a.json === true && a.format !== undefined && a.format !== 'json') conflict('--json cannot be combined with another --format.');

  let from: number | undefined;
  if (a.from !== undefined) from = intIn('--from', a.from, 14, 23);

  if (a.pin !== undefined && !/^24\.\d+\.\d+$/.test(a.pin)) bad('--pin must be an exact 24.x.y version such as 24.0.0.');
  if (a.pin !== undefined && a.bumpRuntime !== true) conflict('--pin is used only with --bump-runtime.');
  if (a.bumpRuntime === true && !(apply && execute && commit)) conflict('--bump-runtime needs --apply, --execute and --commit: it runs only after the tests passed on Node 24 and its change gets its own commit.');

  if (a.ticket !== undefined && !/^[A-Za-z0-9._-]{1,32}$/.test(a.ticket)) bad('--ticket must be 1 to 32 characters from A-Z, a-z, 0-9, dot, dash and underscore.');
  if (a.expectDigest !== undefined && !/^[0-9a-fA-F]{12,64}$/.test(a.expectDigest)) bad('--expect-digest must be 12 or more hexadecimal characters.');
  if (a.expectDigest !== undefined && hops !== 1) conflict('--expect-digest approves the plan of one hop, so it needs --hops 1.');

  const acceptDep = [...new Set((a.acceptDep ?? []).map((n) => n.trim()))];
  for (const n of acceptDep) if (!NPM_NAME.test(n)) bad('--accept-dep needs a package name such as legacy-pdf or @scope/name.');
  let reason: string | undefined;
  if (a.acceptBaselineFailure !== undefined) {
    reason = cleanText(a.acceptBaselineFailure, 200);
    if (reason.length < 10) conflict('--accept-baseline-failure needs a reason of at least 10 characters.');
  }

  const nodeBins: Record<number, string> = {};
  for (const spec of a.nodeBin ?? []) {
    const m = /^(\d{1,2})=(.+)$/.exec(spec);
    if (!m) { bad('--node-bin must look like 18=C:\\w\\node\\v18\\node.exe.'); continue; }
    const major = intIn('--node-bin', m[1]!, 14, 24);
    if (nodeBins[major] !== undefined) bad(`--node-bin names Node ${major} twice.`);
    nodeBins[major] = m[2]!.trim();
  }

  return {
    project: a.project ?? '.',
    ...(from !== undefined ? { from } : {}),
    ...(a.out !== undefined ? { out: a.out } : {}),
    apply, execute, yes: a.yes === true, noInput: a.noInput === true,
    provider: oneOf('--provider', a.provider, ['auto', 'docker', 'path', 'none'] as const, 'auto'),
    nodeBins,
    allowScripts: a.allowScripts === true,
    pathMode: oneOf('--path', a.path, ['stepwise', 'jump'] as const, 'stepwise'),
    hops, commit,
    bumpRuntime: a.bumpRuntime === true,
    ...(a.pin !== undefined ? { pin: a.pin } : {}),
    ...(a.ticket !== undefined ? { ticket: a.ticket } : {}),
    check, strict: a.strict === true,
    until: oneOf('--until', a.until, STAGE_ORDER, 'evidence'),
    acceptDep,
    ...(reason !== undefined ? { acceptBaselineFailure: reason } : {}),
    ...(a.expectDigest !== undefined ? { expectDigest: a.expectDigest.toLowerCase() } : {}),
    restart: a.restart === true,
    format, verbose: a.verbose === true, accessible: a.accessible === true, ascii: a.ascii === true,
    color: oneOf('--color', a.color, ['auto', 'never', 'always'] as const, 'auto'),
    probes: a.noProbes !== true,
  };
}

/** True when the run reaches this stage (an `--until` earlier than it stops the run first). */
export const reaches = (o: Opts, stage: UntilStage): boolean => STAGE_ORDER.indexOf(stage) <= STAGE_ORDER.indexOf(o.until);
