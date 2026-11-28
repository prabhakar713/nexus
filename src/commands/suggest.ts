import { lstatSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import semver from 'semver';
import { parseYamlBounded } from '../core/yaml-parse.js';
import type { CommandResult } from '../core/cmd.js';
import { applyEdits, verifyOutsideRanges, verifyReparse, type Proposal, type Site } from '../core/edit.js';
import { unifiedDiff, unifiedDiffNewFile } from '../core/diff.js';
import { listMatching, listSourceFiles, readSourceFile } from '../core/files.js';
import { assertSafeToWrite } from '../core/git.js';
import { isInside } from '../core/inside.js';
import { sha256 } from '../core/plan.js';
import { newAnalysisProject } from '../core/project.js';
import { buildRecipeContext } from '../core/recipe-context.js';
import { restoreAll, writeAtomic } from '../core/safe-write.js';
import { SUGGESTIONS } from '../recipes/suggest/index.js';
import type { CodeSuggestion, ConfigSuggestion, Suggestion, SuggestContext } from '../recipes/suggest/types.js';

/**
 * `nexus suggest` (T37, framework extension E4). The 12 REVIEW-suggest catalogue items as exact proposals a human decides on.
 *
 *  - `nexus suggest --project <dir>` ANALYSES and PRINTS. It never writes. The JSON has file, line range, recipe, a fixed note and a stable id per proposal
 *    and NO source text. The unified diff of each proposal (which does contain source lines, like `nexus run --diff`) is added only with `--diff`.
 *  - `nexus suggest --project <dir> --accept <site-id>` applies exactly ONE proposal through the same gates as `nexus run --write`: a clean git tree, the file hash recomputed
 *    (and compared with --expect-sha256 when given), every byte outside the edited ranges verified, the result re-parsed, an atomic write with rollback, the usual --audit-log line.
 *    Exit 0 done, 2 refusal (nothing written). It never commits and never pushes. A proposal that adds a file is applied only when the target does not exist (never overwritten).
 *    Advice-only proposals (a command to run, a decision) are never applied.
 *  - The site id is `<recipe>:<project-relative file>:<start line>`, with `#2`, `#3` ... for further proposals of one recipe starting on the same line.
 */

export interface SuggestArgs {
  project: string;
  accept?: string;
  /** Add the unified diff of each proposal to the JSON (operator terminal). */
  diff?: boolean;
  /** Opt in to nexus.suggest.node-protocol-prefix (also set by nexus.config.yaml style.nodeProtocol: true). */
  nodeProtocol?: boolean;
  /** Accept only when the file still has this SHA-256 (the proposal listing shows it as fileSha256). */
  expectSha256?: string;
  /** Test seam: use these suggestions instead of the registry. Never set by the CLI. */
  suggestions?: Suggestion[];
}

export interface ProposalReport {
  id: string;
  file: string;
  startLine: number;
  endLine: number;
  recipe: string;
  /** A fixed explanatory sentence from the recipe. Never source text. */
  note: string;
  confidence: 'REVIEW';
  /** True when `--accept` can apply it (it has edits or adds). False for advice only. */
  applicable: boolean;
  /** SHA-256 of the file bytes the proposal was computed for. */
  fileSha256: string;
  /** Files the proposal would create (paths only). */
  adds?: string[];
  /** Unified diff. Present only with --diff; it contains source lines. */
  diff?: string;
}

export interface NotProposedReport { file: string; recipe: string; startLine: number; endLine: number; confidence: 'REVIEW' | 'UNPROVEN'; reason: string }

export interface SuggestReport {
  dir: string;
  mode: 'suggest';
  filesScanned: number;
  recipes: Array<{ id: string; proposals: number; notProposed: number; status: 'checked' | 'no-op' }>;
  proposals: ProposalReport[];
  /** Places an analyser looked at and could not or would not propose for (file and line only). */
  notProposed: NotProposedReport[];
  errors: Array<{ file: string; message: string }>;
  skipped: Array<{ file: string; reason: string }>;
  notes: string[];
}

export type RefusalCode =
  | 'not-a-directory' | 'not-a-git-repo' | 'dirty-git-tree' | 'analysis-error' | 'unknown-site-id' | 'advice-only' | 'file-hash-changed'
  | 'file-changed-during-analysis' | 'target-exists' | 'unsafe-target' | 'write-failed' | 'bad-options';

const NOTES = [
  'Nothing was changed. Every proposal needs a human decision.',
  'Review a proposal with --diff; apply exactly one with --accept <id> (clean git tree required; nexus never commits).',
  'Dependency specs and lockfiles are never edited by any proposal.',
];

const CONFIG_IGNORE = ['**/node_modules/**', '**/.git/**', '**/dist/**', '**/build/**', '**/coverage/**'];
const isDotEnv = (rel: string): boolean => /(^|\/)\.env[^/]*$/i.test(rel);

interface Read { rel: string; abs: string; text: string; bom: boolean; bytes: Buffer }
interface Found {
  id: string;
  rel: string;
  recipe: string;
  startLine: number;
  endLine: number;
  proposal: Proposal;
  read: Read;
}

const posix = (p: string): string => p.replace(/\\/g, '/');

function refusal(code: RefusalCode, message: string, extra: Record<string, unknown> = {}): CommandResult {
  return { exitCode: 2, stdout: { accepted: false, refusal: { code, message }, ...extra }, stderr: [message] };
}

function readOne(root: string, rel: string, skipped: SuggestReport['skipped']): Read | null {
  const abs = path.join(root, rel);
  try {
    const r = readSourceFile(abs);
    if (r.status === 'skipped') { skipped.push({ file: rel, reason: r.reason }); return null; }
    return { rel, abs, text: r.text, bom: r.bom, bytes: r.bytes };
  } catch {
    skipped.push({ file: rel, reason: 'could not be read' });
    return null;
  }
}

function packageFacts(texts: Array<{ text: string }>): string[] {
  const out = new Set<string>();
  for (const { text } of texts) {
    let j: unknown;
    try { j = JSON.parse(text); } catch { continue; }
    if (!j || typeof j !== 'object') continue;
    const deps: Record<string, unknown> = {};
    for (const k of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) Object.assign(deps, (j as Record<string, unknown>)[k]);
    const min = (spec: unknown): number | null => { try { return typeof spec === 'string' && semver.validRange(spec) ? semver.minVersion(spec)?.major ?? null : null; } catch { return null; } };
    const jest = min(deps['jest']); if (jest !== null && jest < 27) out.add('jest<27');
    const webpack = min(deps['webpack']); if (webpack !== null && webpack < 5) out.add('webpack<5');
    for (const t of ['proxyquire', 'mock-require', 'rewire', 'mock-fs']) if (t in deps) out.add(t);
  }
  return [...out].sort();
}

function styleFromConfig(root: string): boolean {
  try {
    const doc: unknown = parseYamlBounded(readFileSync(path.join(root, 'nexus.config.yaml'), 'utf8'));
    const style = doc && typeof doc === 'object' ? (doc as Record<string, unknown>)['style'] : undefined;
    return !!style && typeof style === 'object' && (style as Record<string, unknown>)['nodeProtocol'] === true;
  } catch { return false; }
}

interface Analysis {
  filesScanned: number;
  found: Found[];
  notProposed: NotProposedReport[];
  errors: SuggestReport['errors'];
  skipped: SuggestReport['skipped'];
  /** Proposals per recipe id (counts), including recipes with none. */
  counts: Map<string, { proposals: number; notProposed: number }>;
}

/** Checks one site of an analyser and its proposal. Returns an error message, or null when the proposal is sound. */
function checkProposal(rel: string, read: Read, site: Site, root: string): string | null {
  const p = site.proposal;
  if (!p) return null;
  if (site.edits.length > 0) return 'a suggestion site carries edits (only SAFE recipe sites may)';
  if (site.confidence !== 'REVIEW') return 'a proposal on a site that is not REVIEW';
  if (p.edits.length > 0) {
    let after: string;
    try { after = applyEdits(read.text, p.edits); } catch (e) { return `proposal edits are invalid: ${e instanceof Error ? e.message : 'error'}`; }
    const bad = verifyOutsideRanges(read.text, after, p.edits) ?? (/\.(?:[cm]?[jt]sx?)$/.test(rel) ? verifyReparse(rel, read.text, after) : null);
    if (bad) return `proposal failed verification: ${bad}`;
  }
  for (const a of p.adds ?? []) {
    const abs = path.resolve(root, a.file);
    if (a.file === '' || path.isAbsolute(a.file) || !isInside(root, abs) || abs === root) return 'a proposal names a file outside the project';
  }
  return null;
}

async function analyse(root: string, suggestions: Suggestion[], nodeProtocol: boolean): Promise<Analysis> {
  const skipped: SuggestReport['skipped'] = [];
  const errors: SuggestReport['errors'] = [];
  const cache = new Map<string, Read | null>();
  const get = (rel: string): Read | null => {
    if (!cache.has(rel)) cache.set(rel, readOne(root, rel, skipped));
    return cache.get(rel)!;
  };

  const codeSuggestions = suggestions.filter((s): s is CodeSuggestion => s.kind === 'code');
  const configSuggestions = suggestions.filter((s): s is ConfigSuggestion => s.kind === 'config');
  const codeFiles = codeSuggestions.length > 0 ? await listSourceFiles(root) : [];
  const configByFile = new Map<string, ConfigSuggestion[]>();
  for (const s of configSuggestions) {
    for (const rel of await listMatching(root, s.files, CONFIG_IGNORE)) {
      if (isDotEnv(rel)) continue; // .env files are never read
      const list = configByFile.get(rel) ?? [];
      list.push(s);
      configByFile.set(rel, list);
    }
  }
  const allFiles = [...new Set([...codeFiles, ...configByFile.keys()])].sort();

  // Project-wide facts, computed once from plain text: whether the DNS result order is already set, and which mocking tools package.json shows.
  let dnsOrderConfigured = false;
  for (const rel of allFiles) {
    const r = get(rel);
    if (r && /dns-result-order|setDefaultResultOrder/.test(r.text)) { dnsOrderConfigured = true; break; }
  }
  const pkgTexts: Array<{ text: string }> = [];
  for (const rel of await listMatching(root, ['**/package.json'], CONFIG_IGNORE)) { const r = get(rel); if (r) pkgTexts.push({ text: r.text }); }
  const base = await buildRecipeContext(root);
  const ctx: SuggestContext = { ...base, dnsOrderConfigured, mockingTools: packageFacts(pkgTexts), styleNodeProtocol: nodeProtocol || styleFromConfig(root) };

  const counts = new Map(suggestions.map((s) => [s.id, { proposals: 0, notProposed: 0 }]));
  const raw: Array<Omit<Found, 'id'>> = [];
  const notProposed: NotProposedReport[] = [];
  const handle = (rel: string, read: Read, recipe: string, site: Site): void => {
    const c = counts.get(recipe)!;
    const problem = checkProposal(rel, read, site, root);
    if (problem) { errors.push({ file: rel, message: `${recipe}: ${problem}` }); return; }
    if (site.proposal && site.confidence === 'REVIEW') {
      c.proposals++;
      raw.push({ rel, recipe, startLine: site.startLine, endLine: site.endLine, proposal: site.proposal, read });
    } else if (site.confidence !== 'SAFE') {
      c.notProposed++;
      notProposed.push({ file: rel, recipe, startLine: site.startLine, endLine: site.endLine, confidence: site.confidence, reason: site.reason });
    } else {
      errors.push({ file: rel, message: `${recipe}: a suggestion reported a SAFE site (only REVIEW and UNPROVEN are allowed)` });
    }
  };

  const project = newAnalysisProject();
  for (const rel of allFiles) {
    const read = get(rel);
    if (!read) continue;
    if (codeFiles.includes(rel)) {
      const sf = project.createSourceFile('/' + rel, read.text, { overwrite: true });
      try {
        for (const s of codeSuggestions) {
          try { for (const site of s.analyse(sf, ctx)) handle(rel, read, s.id, site); }
          catch (e) { errors.push({ file: rel, message: `${s.id}: analysis failed (${e instanceof Error ? e.name : 'error'})` }); }
        }
      } finally { project.removeSourceFile(sf); }
    }
    for (const s of configByFile.get(rel) ?? []) {
      try { for (const site of s.analyse({ path: rel, text: read.text }, ctx)) handle(rel, read, s.id, site); }
      catch (e) { errors.push({ file: rel, message: `${s.id}: analysis failed (${e instanceof Error ? e.name : 'error'})` }); }
    }
  }

  raw.sort((a, b) => a.rel.localeCompare(b.rel) || a.startLine - b.startLine || a.recipe.localeCompare(b.recipe) || (a.proposal.note < b.proposal.note ? -1 : a.proposal.note > b.proposal.note ? 1 : 0));
  const seen = new Map<string, number>();
  const found: Found[] = raw.map((r) => {
    const base = `${r.recipe}:${r.rel}:${r.startLine}`;
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return { ...r, id: n === 1 ? base : `${base}#${n}` };
  });
  notProposed.sort((a, b) => a.file.localeCompare(b.file) || a.startLine - b.startLine || a.recipe.localeCompare(b.recipe) || a.reason.localeCompare(b.reason));
  return { filesScanned: allFiles.length, found, notProposed, errors, skipped, counts };
}

function diffOf(f: Found): string {
  const bom = f.read.bom ? '\uFEFF' : '';
  let out = '';
  if (f.proposal.edits.length > 0) out += unifiedDiff(posix(f.rel), bom + f.read.text, bom + applyEdits(f.read.text, f.proposal.edits));
  for (const a of f.proposal.adds ?? []) out += unifiedDiffNewFile(posix(a.file), a.text);
  return out;
}

function toReport(f: Found, withDiff: boolean): ProposalReport {
  const adds = (f.proposal.adds ?? []).map((a) => posix(a.file));
  return {
    id: f.id, file: posix(f.rel), startLine: f.startLine, endLine: f.endLine, recipe: f.recipe, note: f.proposal.note, confidence: 'REVIEW',
    applicable: f.proposal.edits.length > 0 || adds.length > 0,
    fileSha256: sha256(f.read.bytes),
    ...(adds.length > 0 ? { adds } : {}),
    ...(withDiff ? { diff: diffOf(f) } : {}),
  };
}

/** The handler. Pure of commander; never calls process.exit. Exit 0 listed or done, 2 error or refusal. */
export async function runSuggest(args: SuggestArgs): Promise<CommandResult> {
  const root = path.resolve(args.project);
  try {
    if (!statSync(root).isDirectory()) return refusal('not-a-directory', 'Refusing: --project is not a directory.');
  } catch { return refusal('not-a-directory', 'Refusing: --project is not a directory.'); }
  const suggestions = args.suggestions ?? SUGGESTIONS;
  if (args.expectSha256 !== undefined && args.accept === undefined) return refusal('bad-options', 'Refusing: --expect-sha256 only makes sense with --accept.');
  if (args.expectSha256 !== undefined && !/^[0-9a-f]{64}$/i.test(args.expectSha256)) return refusal('bad-options', 'Refusing: --expect-sha256 must be a 64-digit hexadecimal SHA-256.');

  if (args.accept === undefined) {
    const a = await analyse(root, suggestions, args.nodeProtocol === true);
    const report: SuggestReport = {
      dir: root, mode: 'suggest', filesScanned: a.filesScanned,
      recipes: suggestions.map((s) => ({ id: s.id, proposals: a.counts.get(s.id)!.proposals, notProposed: a.counts.get(s.id)!.notProposed, status: s.noop ? 'no-op' as const : 'checked' as const })),
      proposals: a.found.map((f) => toReport(f, args.diff === true)),
      notProposed: a.notProposed, errors: a.errors, skipped: a.skipped, notes: NOTES,
    };
    return {
      exitCode: a.errors.length > 0 ? 2 : 0,
      stdout: report,
      stderr: [`${report.proposals.length} proposal(s) for your decision; nothing was changed.`],
      summary: { filesScanned: a.filesScanned },
    };
  }

  // --accept: the same gates as `nexus run --write`.
  try { assertSafeToWrite(root, false); } catch (e) {
    const m = e instanceof Error ? e.message : 'Refusing to write.';
    return refusal(/not a git repository/.test(m) ? 'not-a-git-repo' : 'dirty-git-tree', m);
  }
  const a = await analyse(root, suggestions, args.nodeProtocol === true);
  if (a.errors.length > 0) return refusal('analysis-error', `Refusing to apply: the analysis failed for ${a.errors.length} item(s), for example in ${a.errors[0]!.file}. Nothing was written.`);
  const f = a.found.find((x) => x.id === args.accept);
  if (!f) return refusal('unknown-site-id', 'Refusing to apply: no proposal has that id. Ids change when the code changes; run "nexus suggest --project <dir>" again.');
  const editing = f.proposal.edits.length > 0;
  const adds = f.proposal.adds ?? [];
  if (!editing && adds.length === 0) return refusal('advice-only', 'Refusing to apply: this proposal is advice (a command to run or a decision), it has no edit to apply.');

  if (args.expectSha256 !== undefined && sha256(f.read.bytes) !== args.expectSha256.toLowerCase()) {
    return refusal('file-hash-changed', `Refusing to apply: ${posix(f.rel)} is not the file the proposal was listed for (SHA-256 differs).`);
  }
  let nowBytes: Buffer;
  try { nowBytes = readFileSync(f.read.abs); } catch { return refusal('file-changed-during-analysis', `Refusing to apply: ${posix(f.rel)} cannot be read again.`); }
  if (!nowBytes.equals(f.read.bytes)) return refusal('file-changed-during-analysis', `Refusing to apply: ${posix(f.rel)} changed while it was being analysed.`);

  // New files: only when the target does not exist (never overwritten), inside the project, in an existing real directory.
  const targets: Array<{ abs: string; rel: string; text: string }> = [];
  for (const add of adds) {
    const abs = path.resolve(root, add.file);
    let exists = true;
    try { lstatSync(abs); } catch { exists = false; }
    if (exists) return refusal('target-exists', `Refusing to apply: ${posix(add.file)} already exists; a proposal never overwrites a file.`);
    try {
      const parent = path.dirname(abs);
      if (lstatSync(parent).isSymbolicLink() || !statSync(parent).isDirectory()) throw new Error('not a directory');
    } catch { return refusal('unsafe-target', `Refusing to apply: the folder for ${posix(add.file)} does not exist or is a link.`); }
    if (targets.some((t) => t.abs === abs)) return refusal('unsafe-target', `Refusing to apply: the proposal names ${posix(add.file)} twice.`);
    targets.push({ abs, rel: add.file, text: add.text });
  }

  const created: string[] = [];
  const originals = new Map<string, Buffer>();
  try {
    for (const t of targets) {
      writeFileSync(t.abs, t.text, { encoding: 'utf8', flag: 'wx' }); // exclusive create: fails if the file appeared meanwhile
      created.push(t.abs);
      if (readFileSync(t.abs, 'utf8') !== t.text) throw new Error('post-write verification failed: the new file is not the planned text');
    }
    if (editing) {
      const after = applyEdits(f.read.text, f.proposal.edits);
      const planned = Buffer.from((f.read.bom ? '\uFEFF' : '') + after, 'utf8');
      originals.set(f.read.abs, f.read.bytes);
      writeAtomic(f.read.abs, planned);
      const disk = readFileSync(f.read.abs);
      if (!disk.equals(planned)) throw new Error('post-write verification failed: the bytes on disk are not the planned bytes');
      const text = disk.toString('utf8');
      const body = f.read.bom ? text.slice(1) : text;
      const bad = verifyOutsideRanges(f.read.text, body, f.proposal.edits) ?? (/\.(?:[cm]?[jt]sx?)$/.test(f.rel) ? verifyReparse(f.rel, f.read.text, body) : null);
      if (bad) throw new Error(`post-write verification failed: ${bad}`);
    }
  } catch (e) {
    const failed = restoreAll(originals);
    for (const c of created) rmSync(c, { force: true });
    const detail = failed.length > 0 ? `COULD NOT RESTORE ${failed.length} file(s)` : 'everything written in this run was restored';
    return refusal('write-failed', `Refusing to keep the change: ${e instanceof Error ? e.message : 'write failed'}; ${detail}.`, { rolledBack: true });
  }
  const accepted = toReport(f, args.diff === true);
  return {
    exitCode: 0,
    stdout: { accepted: true, mode: 'write', proposal: accepted, changed: editing ? [posix(f.rel)] : [], added: targets.map((t) => posix(t.rel)) },
    stderr: [`applied proposal ${f.id}; review with git diff, then commit (nexus never commits)`],
    summary: { filesScanned: a.filesScanned, edits: 1 },
  };
}
