/** Read-only, local Git PR scope collection. Only tree metadata is consumed. */
import { git } from '../core/git.js';
import { planReview, type ReviewPlan } from './planner.js';

interface ChangeCounts {
  total: number;
  added: number;
  modified: number;
  deleted: number;
  typeChanged: number;
  excludedModes: number;
  ambiguousPaths: number;
}
export interface GitReviewPlan extends ReviewPlan {
  scope: {
    kind: 'local-commits';
    base: string;
    head: string;
    mergeBase: string;
    counts: ChangeCounts;
    includesUncommitted: false;
  };
}

const HASH = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,255}$/;
const REGULAR_MODES = new Set(['000000', '100644', '100755']);

/** Local ref names or IDs, never rev expressions, options, object paths or reflogs. */
function validRef(ref: string): boolean {
  return REF.test(ref) && !/[^A-Za-z0-9._/-]/.test(ref) && !ref.includes('..') && ref.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock'));
}

function run(dir: string, args: string[]): string {
  // Fail closed on Git versions without the offline/no-lazy-fetch switch.
  try {
    return git(dir, ['--no-lazy-fetch', '--no-replace-objects', '--no-optional-locks', ...args]);
  } catch {
    // Git errors can contain arbitrary filenames or ref values. Do not return them.
    throw new Error('Local Git review scope unavailable. Check supported Git, local refs and complete history.');
  }
}

function commit(dir: string, ref: string): string {
  const hash = run(dir, ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}']).trim();
  if (!HASH.test(hash)) throw new Error('Local Git commit identity unavailable.');
  return hash;
}

/** Decode raw NUL-delimited tree metadata; no patches, blob reads, or rename similarity checks. */
export function parseGitReviewScope(raw: string): { paths: string[]; counts: ChangeCounts } {
  const counts: ChangeCounts = { total: 0, added: 0, modified: 0, deleted: 0, typeChanged: 0, excludedModes: 0, ambiguousPaths: 0 };
  const paths: string[] = [];
  if (raw === '') return { paths, counts };
  if (!raw.endsWith('\0')) throw new Error('Incomplete Git review metadata.');
  const tokens = raw.slice(0, -1).split('\0');
  if (tokens.length % 2 !== 0) throw new Error('Malformed Git review metadata.');
  const seen = new Set<string>();
  for (let i = 0; i < tokens.length; i += 2) {
    const header = /^:([0-7]{6}) ([0-7]{6}) ([a-f0-9]{40}|[a-f0-9]{64}) ([a-f0-9]{40}|[a-f0-9]{64}) ([AMDT])$/.exec(tokens[i]!);
    const file = tokens[i + 1]!;
    if (!header || !file || seen.has(file)) throw new Error('Malformed Git review metadata.');
    seen.add(file);
    counts.total++;
    const status = header[5];
    if (status === 'A') counts.added++;
    if (status === 'M') counts.modified++;
    if (status === 'D') counts.deleted++;
    if (status === 'T') counts.typeChanged++;
    if (!REGULAR_MODES.has(header[1]!) || !REGULAR_MODES.has(header[2]!) || status === 'T') {
      counts.excludedModes++;
      continue;
    }
    // A literal Git backslash is not a path separator. Reject lossy UTF-8 and control characters.
    if (/[\\\u0000-\u001f\u007f\ufffd]/u.test(file)) {
      counts.ambiguousPaths++;
      continue;
    }
    paths.push(file);
  }
  return { paths, counts };
}

/** Compare a unique common ancestor with the pinned head commit, not the workspace or base-only changes. */
export function planGitReview(dir: string, baseRef: string, headRef: string): GitReviewPlan {
  if (!validRef(baseRef) || !validRef(headRef)) throw new Error('Invalid local Git review ref.');
  if (run(dir, ['rev-parse', '--is-inside-work-tree']).trim() !== 'true' ||
      run(dir, ['rev-parse', '--show-prefix']).trim() !== '') {
    throw new Error('Git review requires the repository root.');
  }
  if (run(dir, ['rev-parse', '--is-shallow-repository']).trim() !== 'false') {
    throw new Error('Git review requires complete local history.');
  }
  const base = commit(dir, baseRef);
  const head = commit(dir, headRef);
  const ancestors = run(dir, ['merge-base', '--all', base, head]).trim().split(/\r?\n/);
  const mergeBase = ancestors[0]!;
  if (ancestors.length !== 1 || !HASH.test(mergeBase)) throw new Error('Git review requires a unique common ancestor.');
  const raw = run(dir, ['diff', '--raw', '-z', '--no-abbrev', '--no-renames', '--no-ext-diff', '--no-textconv',
    '--no-relative', '--ignore-submodules=none', '--no-color', '--no-exit-code', mergeBase, head, '--']);
  const { paths, counts } = parseGitReviewScope(raw);
  const plan = planReview(paths);
  const skippedCount = plan.skippedCount + counts.excludedModes + counts.ambiguousPaths;
  return { ...plan, skippedCount, status: skippedCount > 0 ? 'incomplete' : plan.status,
    scope: { kind: 'local-commits', base, head, mergeBase, counts, includesUncommitted: false } };
}
