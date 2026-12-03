import { readFileSync } from 'node:fs';
import path from 'node:path';
import { assertSafeToWrite, headSha } from './git.js';
import { NEXUS_VERSION } from './version.js';
import { differingFiles, parsePlan, planDigest, recipeSetHash, sha256, type Plan } from './plan.js';
import { analyseTree, changedOf, contextFor, filePlans, validateContext, writeChanged, type FileChange, type RunReport } from './runner.js';
import { recoverJournal } from './write-journal.js';
import { resolveRecipes } from '../recipes/all.js';
import { countByConfidence } from './confidence.js';
import { isInside } from './inside.js';

/** Thrown for every reason `nexus apply` refuses. The CLI exits 2. Nothing is written when this is thrown. */
export class ApplyRefused extends Error {}

const refuse = (message: string): never => { throw new ApplyRefused(`Refusing to apply: ${message}`); };

/**
 * Apply a plan made by `nexus run --plan-out`. Every guard runs before the first byte is written:
 * the plan was not edited, this NEXUS and recipe set made it, git HEAD and the clean tree match, every file still
 * has the hash it had when planned, and a fresh analysis produces exactly the planned edit set.
 */
export async function applyPlan(dir: string, planFile: string): Promise<RunReport> {
  const root = path.resolve(dir);
  const prior = recoverJournal(root);
  if (prior && prior.left.length > 0) refuse('an interrupted write left temporary files that were not removed.');
  const planPath = path.resolve(planFile);
  let text: string;
  try { text = readFileSync(planPath, 'utf8'); } catch { return refuse('the plan file cannot be read.'); }
  let plan: Plan;
  try { plan = parsePlan(text); } catch (e) { return refuse(e instanceof Error ? e.message : String(e)); }

  const { planDigest: claimed, ...body } = plan;
  if (planDigest(body) !== claimed) refuse('the plan file was modified after it was written (digest mismatch).');
  if (plan.nexusVersion !== NEXUS_VERSION) refuse(`the plan was made by NEXUS ${plan.nexusVersion}, this is ${NEXUS_VERSION}. Make a new plan.`);
  if (plan.recipeSetHash !== recipeSetHash(plan.recipes)) refuse('the recipe set hash does not match the recipe ids in the plan.');
  if (isInside(root, planPath)) refuse('the plan file is inside the project, which would make the git tree dirty. Keep it outside the source tree.');

  let recipes;
  try { recipes = resolveRecipes(plan.recipes); } catch (e) { return refuse(e instanceof Error ? e.message : String(e)); }
  try { validateContext(plan.context); } catch (e) { return refuse(e instanceof Error ? e.message : String(e)); }

  try { assertSafeToWrite(root, false); } catch (e) { return refuse(e instanceof Error ? e.message : String(e)); }
  let head: string;
  try { head = headSha(root); } catch { return refuse('the repository has no commit.'); }
  if (head !== plan.git.head) refuse(`git HEAD is ${head.slice(0, 12)} but the plan was made at ${plan.git.head.slice(0, 12)}.`);

  for (const f of plan.files) {
    const abs = path.resolve(root, f.file);
    if (!isInside(root, abs) || abs === root) refuse(`the plan names a path outside the project: ${f.file}`);
    let bytes: Buffer;
    try { bytes = readFileSync(abs); } catch { return refuse(`a planned file is missing: ${f.file}`); }
    if (sha256(bytes) !== f.beforeSha256) refuse(`a planned file changed since the plan was made: ${f.file}`);
  }

  const { files, results } = await analyseTree(root, recipes.code, true, await contextFor(root, plan.context), recipes.config);
  const errors = results.filter((r) => r.status === 'error');
  if (errors.length > 0) refuse(`analysis failed for ${errors.length} file(s), for example ${errors[0]!.rel}.`);
  const differing = differingFiles(plan.files, filePlans(results));
  if (differing.length > 0) refuse(`the edits NEXUS computes now differ from the plan (${differing.length} file(s), for example ${differing[0]}).`);

  const changed = changedOf(results);
  let rolledBack = false;
  let rollbackManifest: string | undefined;
  const errs: RunReport['errors'] = [];
  let done = changed;
  if (changed.length > 0) {
    const outcome = writeChanged(changed, {}, root);
    if (outcome && 'file' in outcome) {
      rolledBack = true;
      done = [];
      errs.push({ file: outcome.file, message: outcome.message + (outcome.restoreFailed.length ? `; COULD NOT RESTORE: ${outcome.restoreFailed.length} file(s)` : '; every file written in this run was restored') });
    } else if (outcome) {
      rollbackManifest = outcome.manifestPath;
    }
  }
  const sites = results.flatMap((r) => r.sites);
  const changedReport: FileChange[] = done.map((r) => ({ file: r.rel, edits: r.rewrites }));
  return {
    dir: root, recipes: plan.recipes, mode: 'write', filesScanned: files.length,
    changed: changedReport, errors: errs, skipped: results.filter((r) => r.status === 'skipped').map((r) => ({ file: r.rel, reason: r.reason ?? '' })),
    totalEdits: changedReport.reduce((n, c) => n + c.edits, 0),
    sites, confidenceCounts: countByConfidence(sites),
    files: results.map((r) => ({ file: r.rel, status: errs.some((e) => e.file === r.rel) ? 'error' as const : r.status, ...(r.reason ? { reason: r.reason } : {}) })),
    ...(rolledBack ? { rolledBack: true } : {}),
    ...(rollbackManifest ? { rollbackManifest } : {}),
    ...(prior && prior.restored.length > 0 ? { recovered: prior.restored } : {}),
  };
}
