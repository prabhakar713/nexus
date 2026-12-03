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
import { loadProjectConfig, loadProjectConfigAsync } from '../enterprise/project-config.js';
import { generateMigrationPreview, type MigrationPreviewReport } from '../core/preview.js';
import { buildMigrationExecutionPlan, type MigrationExecutionPlan } from '../intelligence/migration-planner.js';
import { orchestrateMigration, type OrchestrationReport } from '../core/orchestrator.js';
import { runValidationPipeline, type MigrationValidationPipelineReport } from '../healing/validation-pipeline.js';

export interface MigrationEngineOptions {
  projectPath: string;
  sourceNodeVersion?: number;
  targetNodeVersion?: number;
  strategy?: UpgradeStrategy;
  bankingProfile?: boolean;
  configPath?: string;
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
  includeConfig?: boolean;
  includeDeprecated?: boolean;
  force?: boolean;
}

export type EngineEventName = 'stage:start' | 'stage:end';

export interface NexusMigrationEngine {
  readonly projectPath: string;
  readonly sourceMajor: number;
  readonly targetMajor: number;
  on(event: EngineEventName, listener: (payload: { stage: string; timestamp: string }) => void): void;
  analyze(): Promise<EngineAnalyzeResult>;
  plan(): Promise<EnginePlanResult>;
  buildExecutionPlan(): Promise<MigrationExecutionPlan>;
  preview(opts?: { includeConfig?: boolean; recipeIds?: string[] }): Promise<MigrationPreviewReport>;
  orchestrate(opts?: EngineMigrateOptions & { verifyIdempotency?: boolean; recipeIds?: string[] }): Promise<OrchestrationReport>;
  validateMigration(opts?: { executeScripts?: boolean; runtimeEntry?: string }): Promise<MigrationValidationPipelineReport>;
  migrate(opts?: EngineMigrateOptions): Promise<RunReport>;
  diagnose(): Promise<DiagnosticsReport>;
  rollback(manifestPath: string, opts?: { files?: string[]; dryRun?: boolean; force?: boolean }): RollbackResult;
}

export function createMigrationEngine(options: MigrationEngineOptions): NexusMigrationEngine {
  const absPath = path.resolve(options.projectPath);
  const loadedSync = loadProjectConfig(absPath);
  const resolveConfig = () => loadProjectConfigAsync(absPath, options.configPath);
  const sourceMajor = options.sourceNodeVersion ?? loadedSync.config.sourceMajor ?? 18;
  const targetMajor = options.targetNodeVersion ?? loadedSync.config.targetMajor ?? 24;
  const strategy = options.strategy ?? loadedSync.config.strategy;
  const bankingProfile = options.bankingProfile ?? loadedSync.config.bankingProfile;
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
        const loaded = await resolveConfig();
        const from = options.sourceNodeVersion ?? loaded.config.sourceMajor ?? sourceMajor;
        const to = options.targetNodeVersion ?? loaded.config.targetMajor ?? targetMajor;
        const compat = await analyzeCompatibility(absPath, from, to);
        const graph = buildDependencyGraph(absPath);
        const frameworks = await detectFrameworksAndTooling(absPath, from, to, graph);
        return { compat, graph, frameworks };
      });
    },
    plan() {
      return emitStage('plan', async () => {
        const loaded = await resolveConfig();
        const from = options.sourceNodeVersion ?? loaded.config.sourceMajor ?? sourceMajor;
        const to = options.targetNodeVersion ?? loaded.config.targetMajor ?? targetMajor;
        const dependencyPlan = await planDependencyUpgrade(absPath, {
          fromMajor: from,
          toMajor: to,
          strategy: options.strategy ?? loaded.config.strategy,
          bankingProfile: options.bankingProfile ?? loaded.config.bankingProfile,
        });
        const selectedRecipes = selectRecipesForTransition(from, to, { includeConfig: false });
        const conflicts = await detectRecipeConflicts(selectedRecipes.map((r) => r.id), absPath);
        return { dependencyPlan, selectedRecipes, conflicts };
      });
    },
    buildExecutionPlan() {
      return emitStage('execution-plan', async () => {
        const loaded = await resolveConfig();
        const from = options.sourceNodeVersion ?? loaded.config.sourceMajor ?? sourceMajor;
        const to = options.targetNodeVersion ?? loaded.config.targetMajor ?? targetMajor;
        return buildMigrationExecutionPlan(absPath, {
          fromMajor: from,
          toMajor: to,
          strategy: options.strategy ?? loaded.config.strategy,
          bankingProfile: options.bankingProfile ?? loaded.config.bankingProfile,
        });
      });
    },
    preview(opts = {}) {
      return emitStage('preview', async () => {
        const loaded = await resolveConfig();
        const from = options.sourceNodeVersion ?? loaded.config.sourceMajor ?? sourceMajor;
        const to = options.targetNodeVersion ?? loaded.config.targetMajor ?? targetMajor;
        return generateMigrationPreview(absPath, {
          fromMajor: from,
          toMajor: to,
          strategy: options.strategy ?? loaded.config.strategy,
          includeConfig: opts.includeConfig,
          recipeIds: opts.recipeIds,
        });
      });
    },
    orchestrate(opts = {}) {
      return emitStage('orchestrate', async () => {
        const loaded = await resolveConfig();
        const from = options.sourceNodeVersion ?? loaded.config.sourceMajor ?? sourceMajor;
        const to = options.targetNodeVersion ?? loaded.config.targetMajor ?? targetMajor;
        const ids = opts.recipeIds ??
          selectRecipesForTransition(from, to, { includeConfig: Boolean(opts.includeConfig) }).map((r) => r.id);
        return orchestrateMigration(absPath, ids, {
          write: opts.dryRun === false,
          force: Boolean(opts.force),
          typeAware: opts.typeAware ?? loaded.config.typeAware,
          include: loaded.config.include,
          exclude: loaded.config.exclude,
          verifyIdempotency: opts.verifyIdempotency,
        });
      });
    },
    validateMigration(opts = {}) {
      return emitStage('validate', async () => {
        const loaded = await resolveConfig();
        const from = options.sourceNodeVersion ?? loaded.config.sourceMajor ?? sourceMajor;
        const to = options.targetNodeVersion ?? loaded.config.targetMajor ?? targetMajor;
        return runValidationPipeline(absPath, {
          fromMajor: from,
          targetMajor: to,
          executeScripts: opts.executeScripts,
          runtimeEntry: opts.runtimeEntry,
        });
      });
    },
    migrate(opts: EngineMigrateOptions = {}) {
      return emitStage('migrate', async () => {
        const loaded = await resolveConfig();
        const from = options.sourceNodeVersion ?? loaded.config.sourceMajor ?? sourceMajor;
        const to = options.targetNodeVersion ?? loaded.config.targetMajor ?? targetMajor;
        const selected = selectRecipesForTransition(from, to, {
          includeConfig: Boolean(opts.includeConfig),
          includeDeprecated: Boolean(opts.includeDeprecated),
        }).map((r) => r.id);
        return runRecipes(absPath, selected, {
          write: opts.dryRun === false,
          force: Boolean(opts.force),
          typeAware: opts.typeAware ?? loaded.config.typeAware,
          include: loaded.config.include,
          exclude: loaded.config.exclude,
        });
      });
    },
    diagnose() {
      return emitStage('diagnose', async () => {
        const loaded = await resolveConfig();
        const from = options.sourceNodeVersion ?? loaded.config.sourceMajor ?? sourceMajor;
        const to = options.targetNodeVersion ?? loaded.config.targetMajor ?? targetMajor;
        return runAutonomousDiagnostics(absPath, from, to, {
          bankingProfile: options.bankingProfile ?? loaded.config.bankingProfile,
        });
      });
    },
    rollback(manifestPath, opts) {
      return executeRollback(manifestPath, { ...opts, projectDir: absPath });
    },
  };
}

/**
 * Options for instantiating the object-oriented {@link MigrationEngine} API.
 */
export interface MigrationEngineConfig {
  /** Source Node.js major version (e.g. `'18'` or `18`). */
  from?: number | string;
  /** Target Node.js major version (e.g. `'24'` or `24`). Defaults to `24`. */
  to?: number | string;
  /** Dependency upgrade strategy (`'minimal' | 'recommended' | 'comprehensive' | 'security'`). */
  strategy?: UpgradeStrategy;
  /** Enable banking-profile compliance gates. */
  bankingProfile?: boolean;
  /** Explicit path to a nexus config file (absolute or relative to the project). */
  configPath?: string;
}

/**
 * Class-based programmatic API for `enbd-nexus`.
 *
 * @example
 * ```ts
 * import { MigrationEngine } from 'enbd-nexus';
 *
 * const engine = new MigrationEngine({ from: '18', to: '24' });
 * const result = await engine.migrate('./my-project', { dryRun: true });
 * ```
 */
export class MigrationEngine {
  readonly from: number;
  readonly to: number;
  readonly strategy?: UpgradeStrategy;
  readonly bankingProfile?: boolean;
  readonly configPath?: string;

  constructor(config: MigrationEngineConfig = {}) {
    this.from = Number(config.from ?? 18);
    this.to = Number(config.to ?? 24);
    this.strategy = config.strategy;
    this.bankingProfile = config.bankingProfile;
    this.configPath = config.configPath;
  }

  private engineFor(projectPath: string): NexusMigrationEngine {
    return createMigrationEngine({
      projectPath,
      sourceNodeVersion: this.from,
      targetNodeVersion: this.to,
      strategy: this.strategy,
      bankingProfile: this.bankingProfile,
      configPath: this.configPath,
    });
  }

  /** Analyze compatibility, dependency graph, and detected frameworks. */
  async analyze(projectPath: string, opts: { signal?: AbortSignal; onProgress?: (stage: string, detail?: string) => void } = {}): Promise<EngineAnalyzeResult> {
    if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');
    opts.onProgress?.('analyze:start', projectPath);
    const res = await this.engineFor(projectPath).analyze();
    if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');
    opts.onProgress?.('analyze:done', projectPath);
    return res;
  }

  /** Build dependency upgrade plan, selected recipes, and conflict report. */
  plan(projectPath: string): Promise<EnginePlanResult> {
    return this.engineFor(projectPath).plan();
  }

  /** Build a unified end-to-end MigrationExecutionPlan (Phase 5). */
  buildExecutionPlan(projectPath: string): Promise<MigrationExecutionPlan> {
    return this.engineFor(projectPath).buildExecutionPlan();
  }

  /** Generate a non-mutating before/after preview with dependency changes & risk (Phase 7). */
  preview(projectPath: string, opts?: { includeConfig?: boolean; recipeIds?: string[] }): Promise<MigrationPreviewReport> {
    return this.engineFor(projectPath).preview(opts);
  }

  /** Execute dependency-ordered, checkpointed recipe orchestration (Phase 6). */
  orchestrate(projectPath: string, opts?: EngineMigrateOptions & { verifyIdempotency?: boolean; recipeIds?: string[] }): Promise<OrchestrationReport> {
    return this.engineFor(projectPath).orchestrate(opts);
  }

  /** Run the 8-stage validation & quality-gate pipeline (Phase 8). */
  validateMigration(projectPath: string, opts?: { executeScripts?: boolean; runtimeEntry?: string }): Promise<MigrationValidationPipelineReport> {
    return this.engineFor(projectPath).validateMigration(opts);
  }

  /** Run code migration recipes (dry-run by default unless `dryRun: false`). */
  async migrate(
    projectPath: string,
    opts: EngineMigrateOptions & { signal?: AbortSignal; onProgress?: (stage: string, detail?: string) => void } = {},
  ): Promise<RunReport> {
    if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');
    opts.onProgress?.('migrate:start', projectPath);
    const res = await this.engineFor(projectPath).migrate({
      dryRun: opts.dryRun ?? true,
      typeAware: opts.typeAware,
      includeConfig: opts.includeConfig,
      force: opts.force,
    });
    if (opts.signal?.aborted) throw new Error('Operation cancelled via AbortSignal.');
    opts.onProgress?.('migrate:done', `${res.totalEdits} edits`);
    return res;
  }

  /** Run autonomous diagnostics & risk evaluation. */
  diagnose(projectPath: string): Promise<DiagnosticsReport> {
    return this.engineFor(projectPath).diagnose();
  }

  /** Roll back files using a persisted SHA-256 rollback manifest. */
  rollback(manifestPath: string, projectDir: string, opts?: { files?: string[]; dryRun?: boolean; force?: boolean }): RollbackResult {
    return executeRollback(manifestPath, { ...opts, projectDir });
  }
}

export { startNexusServer, type NexusServerOptions, type NexusServerHandle } from './server.js';
export {
  resolveVersionTransition,
  NODE_RELEASE_CATALOG,
  type VersionTransitionAssessment,
  type NodeReleaseMetadata,
} from '../intelligence/version-model.js';
export {
  exploreMigrationCoverage,
  type CoverageExplorerFilters,
  type MigrationCoverageReport,
} from '../intelligence/coverage-explorer.js';
export {
  runCompatibilityMonitor,
  type CompatibilityMonitorReport,
} from '../intelligence/compat-monitor.js';
export {
  CompatibilityKnowledgeGraph,
  createDefaultCompatibilityGraph,
  type CompatibilityRelation,
  type ImpactTrace,
} from '../intelligence/compat-graph.js';
export {
  ReleaseIntelligenceCollector,
  fetchNodeReleaseCatalogSnapshot,
  type UpstreamReleaseRecord,
  type StagedKnowledgeRecord,
} from '../intelligence/release-collector.js';
export {
  createAndValidateRecipeProposal,
  runUniversalRecipeTestFactory,
  type RecipeProposalSpec,
  type RecipeTestFactoryReport,
} from '../intelligence/recipe-factory.js';
export {
  assertTenantAccess,
  assertPortfolioRole,
  TenantIsolationError,
  type OrganizationTenant,
  type PortfolioRole,
} from '../portfolio/tenant.js';
export {
  PortfolioCatalog,
  type PortfolioRepository,
  type ApplicationRecord,
  type ServiceRecord,
  type PortfolioRelationship,
} from '../portfolio/catalog.js';
export {
  prioritizePortfolio,
  estimateApplicationEffort,
  DEFAULT_PRIORITIZATION_WEIGHTS,
  type PrioritizedApplication,
  type PortfolioEffortBreakdown,
} from '../portfolio/prioritizer.js';
export {
  PortfolioProgressTracker,
  exportPortfolioReport,
  type ProgressLifecycleStage,
  type AppProgressState,
} from '../portfolio/progress.js';
export { FileSystemRecipeGovernanceStore } from '../control-plane/recipe-governance-store.js';
