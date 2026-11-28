/**
 * Public Programmatic API for NEXUS (Prompt 10 Section 4).
 *
 * Exposes `createMigrationEngine()` with strongly typed inputs/outputs and
 * lifecycle event hooks over NEXUS's existing analysis, planning, execution,
 * diagnostics, and rollback subsystems.
 */

import path from 'node:path';
import { EventEmitter } from 'node:events';
import { analyzeCompatibility } from '../compat/analyzer.js';
import type { CompatAnalysisResult } from '../compat/types.js';
import { buildDependencyGraph, type DependencyGraphReport } from '../deps/graph.js';
import { detectFrameworksAndTooling, type FrameworksReport } from '../deps/frameworks.js';
import { planDependencyUpgrade, type DepsUpgradePlan, type UpgradeStrategy } from '../deps/planner.js';
import { selectRecipesForTransition, type SelectedRecipe } from '../recipes/all.js';
import { detectRecipeConflicts, type ConflictReport } from '../core/recipe-conflicts.js';
import { runRecipes, type RunReport } from '../core/runner.js';
import { runAutonomousDiagnostics, type DiagnosticsReport } from '../healing/diagnostics.js';
import { executeRollback, type RollbackResult } from '../enterprise/rollback.js';
import { loadProjectConfig } from '../enterprise/project-config.js';

export interface MigrationEngineOptions {
  projectPath: string;
  sourceNodeVersion?: number;
  targetNodeVersion?: number;
  strategy?: UpgradeStrategy;
  bankingProfile?: boolean;
}

export interface EngineAnalyzeResult {
  compat: CompatAnalysisResult;
  graph: DependencyGraphReport;
  frameworks: FrameworksReport;
}

export interface EnginePlanResult {
  dependencyPlan: DepsUpgradePlan;
  selectedRecipes: SelectedRecipe[];
  conflicts: ConflictReport;
}

export interface EngineMigrateOptions {
  dryRun?: boolean;
  typeAware?: boolean;
}

export type EngineEventName = 'stage:start' | 'stage:end';

export interface NexusMigrationEngine {
  readonly projectPath: string;
  readonly sourceMajor: number;
  readonly targetMajor: number;
  on(event: EngineEventName, listener: (payload: { stage: string; timestamp: string }) => void): void;
  analyze(): Promise<EngineAnalyzeResult>;
  plan(): Promise<EnginePlanResult>;
  migrate(opts?: EngineMigrateOptions): Promise<RunReport>;
  diagnose(): Promise<DiagnosticsReport>;
  rollback(manifestPath: string, opts?: { files?: string[]; dryRun?: boolean; force?: boolean }): RollbackResult;
}

export function createMigrationEngine(options: MigrationEngineOptions): NexusMigrationEngine {
  const absPath = path.resolve(options.projectPath);
  const loaded = loadProjectConfig(absPath);
  const sourceMajor = options.sourceNodeVersion ?? loaded.config.sourceMajor ?? 18;
  const targetMajor = options.targetNodeVersion ?? loaded.config.targetMajor ?? 24;
  const strategy = options.strategy ?? loaded.config.strategy;
  const bankingProfile = options.bankingProfile ?? loaded.config.bankingProfile;
  const emitter = new EventEmitter();

  const emitStage = async <T>(stage: string, fn: () => Promise<T> | T): Promise<T> => {
    emitter.emit('stage:start', { stage, timestamp: new Date().toISOString() });
    try {
      return await fn();
    } finally {
      emitter.emit('stage:end', { stage, timestamp: new Date().toISOString() });
    }
  };

  return {
    projectPath: absPath,
    sourceMajor,
    targetMajor,
    on(event, listener) {
      emitter.on(event, listener);
    },
    analyze() {
      return emitStage('analyze', async () => {
        const compat = await analyzeCompatibility(absPath, sourceMajor, targetMajor);
        const graph = buildDependencyGraph(absPath);
        const frameworks = await detectFrameworksAndTooling(absPath, sourceMajor, targetMajor, graph);
        return { compat, graph, frameworks };
      });
    },
    plan() {
      return emitStage('plan', async () => {
        const dependencyPlan = await planDependencyUpgrade(absPath, {
          fromMajor: sourceMajor,
          toMajor: targetMajor,
          strategy,
          bankingProfile,
        });
        const selectedRecipes = selectRecipesForTransition(sourceMajor, targetMajor, { includeConfig: false });
        const conflicts = await detectRecipeConflicts(selectedRecipes.map((r) => r.id), absPath);
        return { dependencyPlan, selectedRecipes, conflicts };
      });
    },
    migrate(opts: EngineMigrateOptions = {}) {
      return emitStage('migrate', async () => {
        const selected = selectRecipesForTransition(sourceMajor, targetMajor, { includeConfig: false }).map((r) => r.id);
        return runRecipes(absPath, selected, {
          write: opts.dryRun === false,
          typeAware: opts.typeAware ?? loaded.config.typeAware,
        });
      });
    },
    diagnose() {
      return emitStage('diagnose', () =>
        runAutonomousDiagnostics(absPath, sourceMajor, targetMajor, { bankingProfile }),
      );
    },
    rollback(manifestPath, opts) {
      return executeRollback(manifestPath, opts);
    },
  };
}
