import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Project } from 'ts-morph';
import { listMatching, listSourceFiles, readSourceFile, type FileStatus, type SkippedFile, type SourceRead } from './files.js';
import { buildPatch } from './diff.js';
import { assertSafeToWrite, commitFiles, createBranch, gitIdentity, headSha, isClean, isGitRepo } from './git.js';
import { resolveRecipes } from '../recipes/all.js';
import type { ConfigRecipe } from '../recipes/config/types.js';
import type { Recipe, RecipeContext } from './recipe.js';
import { verifyConfigReparse } from './config-verify.js';
import { RUNTIME_IGNORE } from './runtime-bump.js';
import { buildRecipeContext } from './recipe-context.js';
import { applyEdits, editsOverlap, syntaxDiagnostics, verifyOutsideRanges, verifyReparse, type Site, type TextEdit } from './edit.js';
import { countByConfidence, type Confidence } from './confidence.js';
import { newAnalysisProject } from './project.js';
import { restoreAll, writeAtomic } from './safe-write.js';
import { beginJournal, finishJournal, recoverJournal } from './write-journal.js';
import { saveWriteRollback } from '../enterprise/rollback.js';
import { NexusRefusal } from './error-catalogue.js';
import { buildPlan, sha256, type FilePlan, type Plan, type PlanContext, type PlannedEdit } from './plan.js';
import { isInsideReal } from './inside.js';
import { redactSecrets } from './egress.js';
import type { PluginExtensionHost } from '../plugins/extension-host.js';

export interface FileChange { file: string; edits: number }
/** One place a recipe looked at. File and line only; never source text. */
export interface SiteReport {
  file: string;
  recipe: string;
  startLine: number;
  endLine: number;
  confidence: Confidence;
  /** Short machine reason such as "named-import" or "destructured-require". */
  reason: string;
  /** `edit`: SAFE, rewritten (or would be). `left-unchanged`: reported only. */
  action: 'edit' | 'left-unchanged';
}
export interface RunReport {
  dir: string;
  recipes: string[];
  mode: 'dry-run' | 'write';
  filesScanned: number;
  changed: FileChange[];
  errors: Array<{ file: string; message: string }>;
  skipped: SkippedFile[];
  totalEdits: number;
  /** Present only when diff or patchOut was requested. Not written to the audit log. */
  patch?: string;
  /** Every site found, with its confidence. REVIEW and UNPROVEN sites are never written. */
  sites: SiteReport[];
  confidenceCounts: Record<Confidence, number>;
  /** Per-file status: ok, skipped or error. */
  files: FileStatus[];
  /** Present with --check: whether the recipes would change any file. */
  check?: { wouldChange: boolean };
  /** Present with --plan-out. */
  plan?: { file: string; planDigest: string; recipeSetHash: string; head: string; files: number };
  /** True when a write failed verification or I/O and every file written in this run was restored. */
  rolledBack?: boolean;
  /** Relative paths put back because a previous write was killed after it had started. */
  recovered?: string[];
  /** Present when --type-aware is passed on `nexus run`. */
  typeAware?: { enabled: true; tsconfigFound: boolean };
  /** Present after a successful write. Pass this file to `nexus rollback --manifest`. */
  rollbackManifest?: string;
}

export interface RunOptions {
  write: boolean;
  force?: boolean;
  branch?: string;
  commit?: boolean;
  diff?: boolean;
  patchOut?: string;
  typeAware?: boolean;
  /** Dry run that reports failure (the CLI exits 1) when any edit would be made. */
  check?: boolean;
  /** Write a plan file (no source text) for `nexus apply`. */
  planOut?: string;
  /** Test seam: use these recipe objects instead of the registry. Never set by the CLI. */
  recipeImpl?: Recipe[];
  /** Test seam: use these config recipe objects instead of the registry. Never set by the CLI. */
  configRecipeImpl?: ConfigRecipe[];
  /** Optional isolated plugin extension host contributing policy-approved recipes. */
  extensionHost?: PluginExtensionHost;
  /** Glob patterns of source files to include (relative to project root). When absent, all source files are included. */
  include?: string[];
  /** Glob patterns of source files to exclude (relative to project root). These are applied after include. */
  exclude?: string[];
  /**
   * T36: facts the operator supplies and that win over what is read from the project: `pin` (the bank-approved exact 24.x.y), `stage` ('rung' or
   * 'final'), `effectiveNode` (the runtime the project is on, from --runtime) and `target`. Recorded in a plan so `nexus apply` reproduces the run.
   */
  context?: Partial<RecipeContext>;
  /**
   * Called once, before the first file is replaced (SEC-008). The CLI uses this to append an audit line
   * so a failed write still has a record. Tests use `afterFile` to throw after the first file.
   */
  beforeWrite?: () => void;
  /** Persist cross-wave recovery data before any file in this batch is mutated. */
  beforeBatchWrite?: (changes: ReadonlyArray<{ rel: string; before: Buffer; after: Buffer }>) => void;
  /** Called after each file is written and verified. A throw restores every file written in this run. */
  afterFile?: (index: number) => void;
}

export interface Analysed {
  rel: string;
  /** 'code' for a source file (ts-morph), 'config' for a non-code file (Dockerfile, package.json, .nvmrc, YAML). */
  kind: 'code' | 'config';
  abs: string;
  status: 'ok' | 'skipped' | 'error';
  reason?: string;
  bom: boolean;
  /** Original text without the byte-order mark. */
  before: string;
  /** Rewritten text without the byte-order mark. Equal to `before` when nothing changes. */
  after: string;
  beforeBytes: Buffer;
  afterBytes: Buffer;
  accepted: TextEdit[];
  planned: PlannedEdit[];
  rewrites: number;
  sites: SiteReport[];
}

/** The syntax check that fits the file: TypeScript diagnostics for code, the JSON / YAML / Dockerfile checks for config. */
function verifyKind(kind: Analysed['kind'], rel: string, before: string, after: string): string | null {
  return kind === 'config' ? verifyConfigReparse(rel, before, after) : verifyReparse(rel, before, after);
}

interface Tagged { site: Site; recipe: string; order: number }

function empty(rel: string, abs: string, status: Analysed['status'], reason?: string, kind: Analysed['kind'] = 'code'): Analysed {
  const none = Buffer.alloc(0);
  return { rel, abs, kind, status, ...(reason ? { reason } : {}), bom: false, before: '', after: '', beforeBytes: none, afterBytes: none, accepted: [], planned: [], rewrites: 0, sites: [] };
}

/**
 * Analyse one file with every recipe against the ORIGINAL text, merge the SAFE edits, and build the rewritten text.
 * Two edits that overlap are never both applied: the later site becomes REVIEW (reason overlaps-another-edit) and is left unchanged.
 */
function analyseFile(project: Project, root: string, rel: string, recipes: Recipe[], preVerify: boolean, ctx: RecipeContext): Analysed {
  const abs = path.join(root, rel);
  const read = readSourceFile(abs);
  if (read.status === 'skipped') return empty(rel, abs, 'skipped', read.reason);
  // DEEP-02: detect syntax errors before running recipes. ts-morph recovers from parse errors
  // without throwing, so without this check a broken file would be reported as status:'ok'.
  const diags = syntaxDiagnostics(rel, read.text);
  if (diags.length > 0) return empty(rel, abs, 'error', `syntax error in source file (TS${diags[0]})`);
  const sf = project.createSourceFile('/' + rel.replace(/\\/g, '/'), read.text, { overwrite: true });
  const tagged: Tagged[] = [];
  try {
    recipes.forEach((r, order) => { for (const site of r.analyse(sf, ctx)) tagged.push({ site, recipe: r.id, order }); });
  } finally {
    project.removeSourceFile(sf);
  }
  return build(rel, abs, 'code', read, tagged, preVerify);
}

/** The same for a non-code file: every config recipe routed to it analyses the ORIGINAL text (no BOM) and the SAFE edits are merged exactly as for code. */
function analyseConfigFile(root: string, rel: string, recipes: ConfigRecipe[], preVerify: boolean, ctx: RecipeContext): Analysed {
  const abs = path.join(root, rel);
  const read = readSourceFile(abs);
  if (read.status === 'skipped') return empty(rel, abs, 'skipped', read.reason, 'config');
  const tagged: Tagged[] = [];
  recipes.forEach((r, order) => { for (const site of r.analyse({ path: rel, text: read.text }, ctx)) tagged.push({ site, recipe: r.id, order }); });
  return build(rel, abs, 'config', read, tagged, preVerify);
}

/** Merge the sites of every recipe for one file and build the rewritten text. Shared by code and config files. */
function build(rel: string, abs: string, kind: Analysed['kind'], read: Extract<SourceRead, { status: 'ok' }>, tagged: Tagged[], preVerify: boolean): Analysed {
  const minStart = (t: Tagged) => (t.site.edits.length ? Math.min(...t.site.edits.map((e) => e.start)) : -1);
  tagged.sort((a, b) => a.order - b.order || minStart(a) - minStart(b));

  const accepted: TextEdit[] = [];
  const planned: PlannedEdit[] = [];
  const sites: SiteReport[] = [];
  let rewrites = 0;
  const downgraded = new Set<string>();
  const report = (t: Tagged, confidence: Confidence, reason: string, action: SiteReport['action']) =>
    sites.push({ file: rel, recipe: t.recipe, startLine: t.site.startLine, endLine: t.site.endLine, confidence, reason, action });
  const tryAccept = (t: Tagged): void => {
    if (t.site.edits.some((e) => accepted.some((a) => editsOverlap(a, e)))) {
      downgraded.add(t.recipe);
      report(t, 'REVIEW', 'overlaps-another-edit', 'left-unchanged');
      return;
    }
    accepted.push(...t.site.edits);
    planned.push({ recipe: t.recipe, startLine: t.site.startLine, endLine: t.site.endLine, confidence: 'SAFE' });
    if (!t.site.cleanup) rewrites++;
    report(t, 'SAFE', t.site.reason, 'edit');
  };
  for (const t of tagged) if (t.site.confidence !== 'SAFE') report(t, t.site.confidence, t.site.reason, 'left-unchanged');
  for (const t of tagged) if (t.site.confidence === 'SAFE' && !t.site.cleanup) tryAccept(t);
  for (const t of tagged) {
    if (t.site.confidence !== 'SAFE' || !t.site.cleanup) continue;
    // A cleanup (an import that became unused) is only safe when every rewrite of that recipe in this file was applied.
    if (downgraded.has(t.recipe)) report(t, 'REVIEW', 'cleanup-skipped', 'left-unchanged');
    else tryAccept(t);
  }
  sites.sort((a, b) => a.startLine - b.startLine || a.recipe.localeCompare(b.recipe) || a.reason.localeCompare(b.reason));
  planned.sort((a, b) => a.startLine - b.startLine || a.recipe.localeCompare(b.recipe));

  const after = accepted.length > 0 ? applyEdits(read.text, accepted) : read.text;
  const afterBytes = after === read.text ? read.bytes : Buffer.from((read.bom ? '\uFEFF' : '') + after, 'utf8');
  const out: Analysed = { rel, abs, kind, status: 'ok', bom: read.bom, before: read.text, after, beforeBytes: read.bytes, afterBytes, accepted, planned, rewrites, sites };
  if (preVerify && accepted.length > 0) {
    const bad = verifyOutsideRanges(read.text, after, accepted) ?? verifyKind(kind, rel, read.text, after);
    if (bad) return { ...out, status: 'error', reason: `post-edit verification failed: ${bad}`, accepted: [], planned: [], rewrites: 0, after: read.text, afterBytes: read.bytes, sites: sites.map((s) => (s.action === 'edit' ? { ...s, action: 'left-unchanged' as const } : s)) };
  }
  return out;
}

export interface TreeAnalysis { files: string[]; results: Analysed[] }

/**
 * The project facts recipes read: what the project declares (module system, TypeScript version, effective runtime) with the operator's
 * overrides (pin, stage, runtime, target) on top. The overrides are validated: a pin is an exact <target>.x.y or the run is refused.
 */
export async function contextFor(root: string, override?: Partial<RecipeContext>): Promise<RecipeContext> {
  validateContext(override);
  const given = Object.fromEntries(Object.entries(override ?? {}).filter(([, v]) => v !== undefined)) as Partial<RecipeContext>;
  const built = await buildRecipeContext(root, given.effectiveNode !== undefined && given.effectiveNode !== null ? { effectiveNode: given.effectiveNode } : {});
  const merged: RecipeContext = { ...built, ...given };
  if (typeof merged.effectiveNode === 'string' && /^\d+$/.test(merged.effectiveNode)) merged.effectiveNode = `${merged.effectiveNode}.0.0`;
  return merged;
}

export function validateContext(c: Partial<RecipeContext> | undefined): void {
  if (!c) return;
  const target = c.target ?? 24;
  if (c.pin !== undefined && c.pin !== null && !(/^\d+\.\d+\.\d+$/.test(c.pin) && Number(c.pin.split('.')[0]) === target)) throw new Error(`Refusing: the pin must be an exact ${target}.x.y version such as ${target}.0.0`);
  if (c.stage !== undefined && c.stage !== 'rung' && c.stage !== 'final') throw new Error("Refusing: the stage must be 'rung' or 'final'");
  if (typeof c.effectiveNode === 'string' && !/^\d+(\.\d+){0,2}$/.test(c.effectiveNode)) throw new Error('Refusing: the runtime must be a Node version such as 20 or 20.11.1');
}

/** The part of an operator context that a plan records (project facts are re-read when the plan is applied). */
export function planContextOf(c: Partial<RecipeContext> | undefined): PlanContext | undefined {
  if (!c) return undefined;
  const out: PlanContext = {
    ...(typeof c.pin === 'string' ? { pin: c.pin } : {}),
    ...(c.stage ? { stage: c.stage } : {}),
    ...(typeof c.effectiveNode === 'string' ? { effectiveNode: c.effectiveNode } : {}),
    ...(typeof c.target === 'number' ? { target: c.target } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Config files each recipe is routed to (fast-glob, dotfiles included, never node_modules/.git/dist/build/coverage, symbolic links not followed), by project-relative path. */
async function routeConfigFiles(root: string, config: ConfigRecipe[]): Promise<Map<string, ConfigRecipe[]>> {
  const routed = new Map<string, ConfigRecipe[]>();
  for (const r of config) {
    for (const rel of await listMatching(root, r.files, RUNTIME_IGNORE)) routed.set(rel, [...(routed.get(rel) ?? []), r]);
  }
  return new Map([...routed.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Analyse every source file and every routed config file under root. Reads only. `preVerify` runs the byte and syntax checks in memory (dry run).
 * `ctx` is the project data recipes may read (module system, TypeScript version, effective runtime, pin, stage); when absent it is built from the project.
 * Code recipes see source files; config recipes see the files their globs name. Source code files are not listed when only config recipes run.
 */
export async function analyseTree(root: string, recipes: Recipe[], preVerify: boolean, ctx?: RecipeContext, config: ConfigRecipe[] = [], include?: string[], exclude?: string[]): Promise<TreeAnalysis> {
  let codeFiles = recipes.length > 0 || config.length === 0 ? await listSourceFiles(root) : [];
  if (include && include.length > 0) {
    const allowed = new Set(await listMatching(root, include, []));
    codeFiles = codeFiles.filter((f) => allowed.has(f));
  }
  if (exclude && exclude.length > 0) {
    const blocked = new Set(await listMatching(root, exclude, []));
    codeFiles = codeFiles.filter((f) => !blocked.has(f));
  }
  const routed = await routeConfigFiles(root, config);
  const context = ctx ?? (await contextFor(root));
  const project = newAnalysisProject();
  const results: Analysed[] = [];
  for (const rel of codeFiles) {
    try {
      results.push(analyseFile(project, root, rel, recipes, preVerify, context));
    } catch (e) {
      results.push(empty(rel, path.join(root, rel), 'error', e instanceof Error ? e.message : String(e)));
    }
  }
  for (const [rel, rs] of routed) {
    try {
      results.push(analyseConfigFile(root, rel, rs, preVerify, context));
    } catch (e) {
      results.push(empty(rel, path.join(root, rel), 'error', e instanceof Error ? e.message : String(e), 'config'));
    }
  }
  return { files: [...codeFiles, ...routed.keys()], results };
}

export function changedOf(results: Analysed[]): Analysed[] {
  return results.filter((r) => r.status === 'ok' && r.accepted.length > 0 && r.after !== r.before);
}

export function filePlans(results: Analysed[]): FilePlan[] {
  return changedOf(results).map((r) => ({ file: r.rel.replace(/\\/g, '/'), beforeSha256: sha256(r.beforeBytes), afterSha256: sha256(r.afterBytes), edits: r.planned }));
}

export type WriteFailure = { file: string; message: string; restored: string[]; restoreFailed: string[] };

/**
 * Write the changed files, verifying each one on disk. Nothing is committed to disk without a way back:
 * on any failure every file written in this run is restored from the bytes read before the write.
 * A successful write returns the rollback manifest path. Null means nothing was written.
 */
export function writeChanged(changed: Analysed[], hooks: { beforeWrite?: () => void; beforeBatchWrite?: RunOptions['beforeBatchWrite']; afterFile?: (index: number) => void } = {}, root?: string): WriteFailure | { manifestPath: string } | null {
  const originals = new Map<string, Buffer>();
  let current = '';
  try {
    if (root && changed.length > 0) beginJournal(root, changed.map((c) => ({ abs: c.abs, rel: c.rel, before: c.beforeBytes })));
    if (changed.length > 0) {
      hooks.beforeWrite?.();
      hooks.beforeBatchWrite?.(changed.map(c => ({ rel: c.rel, before: Buffer.from(c.beforeBytes), after: Buffer.from(c.afterBytes) })));
    }
    for (let i = 0; i < changed.length; i++) {
      const c = changed[i]!;
      current = c.rel;
      // The file must still be exactly what was analysed.
      if (!readFileSync(c.abs).equals(c.beforeBytes)) throw new Error('the file changed after it was analysed');
      originals.set(c.abs, c.beforeBytes);
      writeAtomic(c.abs, c.afterBytes);
      const disk = readFileSync(c.abs);
      if (!disk.equals(c.afterBytes)) throw new Error('post-write verification failed: the bytes on disk are not the planned bytes');
      const text = disk.toString('utf8');
      const body = c.bom ? text.slice(1) : text;
      const bad = verifyOutsideRanges(c.before, body, c.accepted) ?? verifyKind(c.kind, c.rel, c.before, body);
      if (bad) throw new Error(`post-write verification failed: ${bad}`);
      hooks.afterFile?.(i);
    }
    let manifestPath: string | undefined;
    if (root && changed.length > 0) {
      manifestPath = saveWriteRollback(root, changed.map((c) => ({ rel: c.rel, before: c.beforeBytes, after: c.afterBytes })));
    }
    if (root) finishJournal(root);
    return manifestPath ? { manifestPath } : null;
  } catch (e) {
    const failed = restoreAll(originals);
    if (root && failed.length === 0) finishJournal(root);
    return {
      file: current,
      message: e instanceof Error ? e.message : String(e),
      restored: [...originals.keys()].filter((p) => !failed.includes(p)).map((p) => path.relative(path.dirname(changed[0]?.abs ?? p), p)),
      restoreFailed: failed,
    };
  }
}

function summarise(results: Analysed[]): Pick<RunReport, 'sites' | 'confidenceCounts' | 'files' | 'skipped' | 'errors'> {
  const sites = results.flatMap((r) => r.sites);
  return {
    sites,
    confidenceCounts: countByConfidence(sites),
    files: results.map((r) => ({ file: r.rel, status: r.status, ...(r.reason ? { reason: r.reason } : {}) })),
    skipped: results.filter((r) => r.status === 'skipped').map((r) => ({ file: r.rel, reason: r.reason ?? '' })),
    errors: results.filter((r) => r.status === 'error').map((r) => ({ file: r.rel, message: r.reason ?? '' })),
  };
}

/** The CODE recipes among `ids` (config recipe ids are resolved by resolveRecipes). Throws on an unknown id before anything runs. */
export function recipesFor(ids: string[], impl?: Recipe[]): Recipe[] {
  return impl ?? resolveRecipes(ids).code;
}

/**
 * Apply recipes to every source file under dir, and config recipes (nexus.cfg.*) to the config files they name; ids may mix both.
 * Default is a dry run: nothing is written.
 * With write=true the git working tree must be clean (unless force), so the change is one reviewable diff.
 * Only SAFE sites are written; REVIEW and UNPROVEN sites are reported and left unchanged.
 * Parsing is per file in memory, so imports are resolved by name only; recipes must not rely on cross-file types.
 */
export async function runRecipes(dir: string, recipeIds: string[], opts: RunOptions): Promise<RunReport> {
  const root = path.resolve(dir);
  const pluginRecipes = opts.extensionHost?.getExtensions().recipes ?? [];
  const pluginById = new Map(pluginRecipes.map((r) => [r.id, r]));
  const coreIds = recipeIds.filter((id) => !pluginById.has(id));
  const baseResolved = opts.recipeImpl || opts.configRecipeImpl
    ? { code: opts.recipeImpl ?? [], config: opts.configRecipeImpl ?? [] }
    : resolveRecipes(coreIds); // throws on an unknown id before anything runs
  const seenIds = new Set(baseResolved.code.map((r) => r.id));
  const recipes = [...baseResolved.code, ...pluginRecipes.filter((r) => !seenIds.has(r.id))];
  const configRecipes = baseResolved.config;
  validateContext(opts.context);
  if ((opts.branch || opts.commit) && !opts.write) throw new Error('Refusing: --branch and --commit require --write');
  if (opts.check && opts.write) throw new Error('Refusing: --check is a dry run and cannot be combined with --write');
  if (opts.planOut && opts.write) throw new Error('Refusing: --plan-out writes a plan from a dry run; review it, then use "nexus apply". It cannot be combined with --write');
  let recovered: string[] | undefined;
  if (opts.write) {
    const prior = recoverJournal(root);
    if (prior && prior.left.length > 0) throw new NexusRefusal('NX-E606');
    if (prior && prior.restored.length > 0) recovered = prior.restored;
    assertSafeToWrite(root, opts.force === true);
  }
  if (opts.commit && !gitIdentity(root)) throw new Error('git user.name and user.email are not configured');
  let head = '';
  if (opts.planOut) {
    if (isInsideReal(root, path.resolve(opts.planOut))) throw new Error('Refusing to write the plan inside the project: it would make the git tree dirty. Choose a path outside the source tree.');
    if (!isGitRepo(root)) throw new Error('Refusing to write a plan: not a git repository. A plan is tied to a git HEAD.');
    if (!isClean(root)) throw new Error('Refusing to write a plan: the git working tree has uncommitted changes. A plan describes a commit.');
    try { head = headSha(root); } catch { throw new Error('Refusing to write a plan: the repository has no commit yet.'); }
  }
  if (opts.branch) createBranch(root, opts.branch);

function buildTypeOfExpr(root: string): RecipeContext['typeOfExpr'] {
  const tsconfigPath = path.join(root, 'tsconfig.json');
  if (!existsSync(tsconfigPath)) return undefined;
  let typedProj: Project;
  try {
    typedProj = new Project({ tsConfigFilePath: tsconfigPath, skipAddingFilesFromTsConfig: false });
  } catch {
    return undefined;
  }
  return (file: string, start: number, end: number): 'string' | 'number' | 'unknown' => {
    const abs = file.startsWith(root) ? file : path.join(root, file.replace(/^\/+/, ''));
    const sf = typedProj.getSourceFile(abs) ?? typedProj.getSourceFiles().find((s) => path.resolve(s.getFilePath()) === path.resolve(abs));
    if (!sf) return 'unknown';
    const node = sf.getDescendantAtPos(start);
    if (!node) return 'unknown';
    // Walk up while the node's span is inside [start, end] to get the exact expression node
    let cur = node;
    while (cur.getParent() && cur.getParent()!.getStart() >= start && cur.getParent()!.getEnd() <= end) {
      cur = cur.getParent()!;
    }
    const t = cur.getType();
    if (t.isString() || t.isStringLiteral()) return 'string';
    if (t.isNumber() || t.isNumberLiteral()) return 'number';
    return 'unknown';
  };
}

  const wantPatch = opts.diff === true || opts.patchOut !== undefined;
  const ctx = await contextFor(root, opts.context);
  if (opts.typeAware) ctx.typeOfExpr = buildTypeOfExpr(root);
  const { files, results } = await analyseTree(root, recipes, !opts.write, ctx, configRecipes, opts.include, opts.exclude);
  const summary = summarise(results);
  let changedList = changedOf(results);
  let rolledBack = false;
  let rollbackManifest: string | undefined;
  const errors = [...summary.errors];

  if (opts.write) {
    if (errors.length === 0 && changedList.length > 0) {
      const outcome = writeChanged(changedList, { beforeWrite: opts.beforeWrite, beforeBatchWrite: opts.beforeBatchWrite, afterFile: opts.afterFile }, root);
      if (outcome && 'file' in outcome) {
        rolledBack = true;
        errors.push({ file: outcome.file, message: outcome.message + (outcome.restoreFailed.length ? `; COULD NOT RESTORE: ${outcome.restoreFailed.length} file(s)` : '; every file written in this run was restored') });
        summary.files = summary.files.map((f) => (f.file === outcome.file ? { file: f.file, status: 'error' as const, reason: outcome.message } : f));
        changedList = [];
      } else if (outcome) {
        rollbackManifest = outcome.manifestPath;
      }
    } else if (errors.length > 0) {
      changedList = []; // an error anywhere means nothing is written
    }
  }
  const changed: FileChange[] = changedList.map((r) => ({ file: r.rel, edits: r.rewrites }));
  if (opts.write && opts.commit && changed.length > 0 && errors.length === 0) {
    commitFiles(root, changed.map((c) => c.file), `nexus: ${recipeIds.join(' ')}`);
  }
  const report: RunReport = {
    dir: root, recipes: [...recipeIds, ...pluginRecipes.map((r) => r.id)], mode: opts.write ? 'write' : 'dry-run', filesScanned: files.length,
    changed, errors, skipped: summary.skipped, totalEdits: changed.reduce((n, c) => n + c.edits, 0),
    sites: summary.sites, confidenceCounts: summary.confidenceCounts, files: summary.files,
    ...(rolledBack ? { rolledBack: true } : {}),
    ...(rollbackManifest ? { rollbackManifest } : {}),
    ...(recovered ? { recovered } : {}),
    ...(opts.typeAware ? { typeAware: { enabled: true, tsconfigFound: existsSync(path.join(root, 'tsconfig.json')) } } : {}),
  };
  if (opts.check) report.check = { wouldChange: report.totalEdits > 0 };
  if (wantPatch) {
    report.patch = redactSecrets(buildPatch(changedOf(results).map((r) => ({ file: r.rel.replace(/\\/g, '/'), before: (r.bom ? '\uFEFF' : '') + r.before, after: (r.bom ? '\uFEFF' : '') + r.after }))));
    if (opts.patchOut) {
      const dest = path.resolve(opts.patchOut);
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, report.patch, 'utf8');
    }
  }
  if (opts.planOut && errors.length === 0) {
    const planCtx = planContextOf(opts.context);
    const plan: Plan = buildPlan({ head, recipes: recipeIds, files: filePlans(results), ...(planCtx ? { context: planCtx } : {}) });
    const dest = path.resolve(opts.planOut);
    mkdirSync(path.dirname(dest), { recursive: true });
    writeFileSync(dest, JSON.stringify(plan, null, 2) + '\n', 'utf8');
    report.plan = { file: dest, planDigest: plan.planDigest, recipeSetHash: plan.recipeSetHash, head, files: plan.files.length };
  }
  return report;
}
