/**
 * Recipe Orchestrator (Phase 6).
 *
 * Coordinates dependency-ordered execution, conflict detection,
 * wave-based checkpoints, and idempotency verification over `runRecipes`.
 */

import path from 'node:path';
import { orderRecipesByDependency, resolveRecipes } from '../recipes/all.js';
import { detectRecipeConflicts, type RecipeConflict } from './recipe-conflicts.js';
import { runRecipes, type RunOptions, type RunReport } from './runner.js';
import type { Recipe } from './recipe.js';

export interface OrchestratorCheckpoint {
  wave: number;
  recipes: string[];
  filesChanged: number;
  totalEdits: number;
  status: 'completed' | 'failed' | 'skipped';
}

export interface OrchestrationReport {
  schema: 1;
  dir: string;
  mode: 'dry-run' | 'write';
  orderedRecipes: string[];
  conflicts: RecipeConflict[];
  checkpoints: OrchestratorCheckpoint[];
  idempotent: boolean;
  finalReport: RunReport | null;
  /** Individual wave reports, including changes from earlier waves. */
  waveReports?: RunReport[];
}

/**
 * Partition ordered recipes into sequential waves so that any recipe with `dependsOn`
 * runs in a later wave than its dependencies, ensuring downstream recipes see updated ASTs.
 */
function buildExecutionWaves(ordered: Recipe[]): Recipe[][] {
  const waveOf = new Map<string, number>();
  const waves: Recipe[][] = [];
  for (const r of ordered) {
    let wave = 0;
    for (const dep of r.dependsOn ?? []) {
      const depWave = waveOf.get(dep);
      if (depWave !== undefined) wave = Math.max(wave, depWave + 1);
    }
    waveOf.set(r.id, wave);
    while (waves.length <= wave) waves.push([]);
    waves[wave]!.push(r);
  }
  return waves;
}

export async function orchestrateMigration(
  dir: string,
  recipeIds: string[],
  opts: RunOptions & { verifyIdempotency?: boolean } = { write: false },
): Promise<OrchestrationReport> {
  const absDir = path.resolve(dir);

  // 1. Pre-flight conflict detection (skipped when test recipeImpl is injected directly)
  const conflicts: RecipeConflict[] = [];
  if (!opts.recipeImpl && !opts.configRecipeImpl) {
    const conflictReport = await detectRecipeConflicts(recipeIds, absDir);
    conflicts.push(...conflictReport.conflicts);
    const blocking = conflicts.filter(
      (c) => c.kind === 'unknown-recipe' || c.kind === 'circular-dependency' || c.kind === 'mutual-exclusion',
    );
    if (blocking.length > 0) {
      return {
        schema: 1,
        dir: absDir,
        mode: opts.write ? 'write' : 'dry-run',
        orderedRecipes: [],
        conflicts,
        checkpoints: [],
        idempotent: true,
        finalReport: null,
      };
    }
  }

  // 2. Resolve and topologically order recipes
  const resolved = opts.recipeImpl || opts.configRecipeImpl
    ? { code: opts.recipeImpl ?? [], config: opts.configRecipeImpl ?? [] }
    : resolveRecipes(recipeIds);

  // Check mutual exclusion on injected recipes as well
  const codeSet = new Set(resolved.code.map((r) => r.id));
  for (const r of resolved.code) {
    for (const excl of r.conflictsWith ?? []) {
      if (codeSet.has(excl)) {
        conflicts.push({
          kind: 'mutual-exclusion',
          recipes: [r.id, excl],
          message: `Recipe "${r.id}" conflicts with "${excl}" (mutually exclusive).`,
        });
      }
    }
  }
  if (conflicts.some((c) => c.kind === 'mutual-exclusion')) {
    return {
      schema: 1,
      dir: absDir,
      mode: opts.write ? 'write' : 'dry-run',
      orderedRecipes: [],
      conflicts,
      checkpoints: [],
      idempotent: true,
      finalReport: null,
    };
  }

  const orderedCode = orderRecipesByDependency(resolved.code);
  const orderedRecipes = [...orderedCode.map((r) => r.id), ...resolved.config.map((c) => c.id)];
  const waves = buildExecutionWaves(orderedCode);

  const checkpoints: OrchestratorCheckpoint[] = [];
  let finalReport: RunReport | null = null;
  const waveReports: RunReport[] = [];

  // 3. Execute waves (or single combined dry-run when write=false and 1 wave)
  if (waves.length <= 1) {
    finalReport = await runRecipes(absDir, orderedRecipes, opts);
    waveReports.push(finalReport);
    checkpoints.push({
      wave: 1,
      recipes: orderedRecipes,
      filesChanged: finalReport.changed.length,
      totalEdits: finalReport.totalEdits,
      status: finalReport.errors.length === 0 ? 'completed' : 'failed',
    });
  } else {
    for (let i = 0; i < waves.length; i++) {
      const waveIds = waves[i]!.map((r) => r.id);
      const isLast = i === waves.length - 1;
      const waveIdsWithConfig = isLast ? [...waveIds, ...resolved.config.map((c) => c.id)] : waveIds;
      const rep = await runRecipes(absDir, waveIdsWithConfig, {
        ...opts,
        ...(opts.recipeImpl ? { recipeImpl: waves[i]! } : {}),
        ...(i > 0 && opts.write ? { force: true } : {}),
        ...(opts.configRecipeImpl ? { configRecipeImpl: isLast ? resolved.config : [] } : {}),
      });
      finalReport = rep;
      waveReports.push(rep);
      checkpoints.push({
        wave: i + 1,
        recipes: waveIdsWithConfig,
        filesChanged: rep.changed.length,
        totalEdits: rep.totalEdits,
        status: rep.errors.length === 0 ? 'completed' : 'failed',
      });
      if (rep.errors.length > 0) break;
    }
  }

  // 4. Optional idempotency verification pass (dry-run)
  let idempotent = true;
  if (opts.verifyIdempotency && opts.write && finalReport && finalReport.errors.length === 0) {
    const secondPass = await runRecipes(absDir, orderedRecipes, {
      ...opts,
      write: false,
      ...(opts.recipeImpl ? { recipeImpl: orderedCode } : {}),
    });
    idempotent = secondPass.totalEdits === 0 && secondPass.errors.length === 0;
  }

  return {
    schema: 1,
    dir: absDir,
    mode: opts.write ? 'write' : 'dry-run',
    orderedRecipes,
    conflicts,
    checkpoints,
    idempotent,
    finalReport,
    waveReports,
  };
}
