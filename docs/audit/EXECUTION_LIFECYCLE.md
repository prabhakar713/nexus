# Execution Lifecycle Trace

Nexus currently has **three separate execution paths** rather than one unified pipeline. See [CLI Execution Lifecycle Diagram](diagrams/03_cli_execution_lifecycle.md).

## Path A: Standard CLI (`scan`, `detect`, `plan`, `run`, `apply`, `validate`, `report`, `migrate-all`)
1. `src/cli/index.ts` (`main`) parses flags and optionally writes hash-chained audit events (`appendChainedAudit`).
2. **Config bypass:** `run`, `detect`, `plan`, and `report` ignore `project-config.ts` and `core/config.ts` (only `migrate`, `migrate-all`, and `config validate` read them).
3. **Discovery disconnect:** `scanProject()` (`src/scanner/index.ts`) runs per repo; `discoverEnterpriseInventory()` and `discoverUniversalProject()` are not invoked by `scan`, `run`, or `migrate-all`.
4. **Detection & Compatibility:** `detectInDir()` (`src/detect/index.ts`) runs AST/config rules + optional `applyTypeAwarePass()`. `nexus run` and `nexus migrate` bypass `compat/analyzer.ts` and `kb/index.ts` and jump straight to `selectRecipesForTransition()`.
5. **Risk bypass:** `nexus run`, `nexus migrate`, `nexus migrate-all`, and `nexus apply` never call `evaluateMigrationRisk()` or `evaluateQualityGates()`.
6. **Execution & Rollback gap:** `runRecipes()` (`src/core/runner.ts`) and `applyPlan()` (`src/core/apply.ts`) use `write-journal.ts` (`.git/nexus-recovery`) for crash recovery, **but never call `createRollbackManifest()`** (`src/enterprise/rollback.ts`), so `nexus rollback` cannot undo `nexus run` or `nexus apply`.
7. **Validation & Report disconnect:** `nexus run`, `nexus apply`, and `nexus migrate-all` do not invoke post-write validation, and `buildReport()` (`src/commands/report.ts`) is a standalone re-scan that hardcodes `stagesNotRun: ['build', 'tests', 'security scan', 'performance']`.

## Path B: `nexus upgrade` (`src/upgrade/engine.ts`)
- Runs 8 stages (`understand` → `baseline` → `plan` → `detect` → `dry-run` → `apply` → `verify` → `evidence`) via `UpgradePorts`.
- Bypasses `enterprise/risk-gates.ts`, `intelligence/migration-planner.ts`, `core/orchestrator.ts`, `healing/validation-pipeline.ts`, and `enterprise/rollback.ts`.

## Path C: Programmatic & Enterprise Orchestrator (`src/api/index.ts`, `src/enterprise/autonomous.ts`)
- `createMigrationEngine()` and `AutonomousMigrationOrchestrator` wire the full stack (`loadProjectConfigAsync` → `buildMigrationExecutionPlan` → `beginTransaction` → `orchestrateMigration` → `runValidationPipeline` → `commitTransaction` / `abortAndRollbackTransaction`), **but `AutonomousMigrationOrchestrator` is not exposed as a top-level CLI command**.
