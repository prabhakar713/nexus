# Complete Module Inventory (`src/` — 31 Directories)

| Directory | Entry Point(s) | Key Exports | Primary Consumers | Status |
|---|---|---|---|---|
| `ai` | `agents.ts`, `provider.ts`, `correction-loop.ts` | `MultiAgentCoordinator`, `createAiProvider`, `runSelfCorrectionLoop` | `cli/index.ts`, `api/server.ts` | Active |
| `api` | `index.ts`, `server.ts`, `dashboard.ts` | `createMigrationEngine`, `startNexusServer`, `renderDashboardHtml` | `cli/index.ts` (`serve`), SDK callers | Active |
| `baseline` | `check.ts`, `init.ts`, `record.ts` | `initBaseline`, `recordBaseline`, `checkBaseline` | `commands/baseline.ts`, `upgrade/ports.ts` | Active |
| `cli` | `index.ts`, `context.ts`, `register-*.ts` | `main`, `makeCliContext` | `bin.nexus`, `vscode-extension` | Active |
| `commands` | `report.ts`, `project-plan.ts`, `validate.ts`, `migrate.ts`, `fix.ts`, `mcp.ts` | `writeReport`, `planProject`, `validateProject`, `migrateAll`, `runFix`, `startMcpServer` | `cli/*`, `upgrade/ports.ts`, `api/index.ts` | Active |
| `compat` | `analyzer.ts`, `semantic.ts`, `knowledge-base.ts`, `knowledge-engine.ts` | `analyzeCompatibility`, `analyzeSemanticCompatibility`, `getCompatibilityKnowledgeEngine` | `api/index.ts`, `intelligence/migration-planner.ts`, `cli/register-compat.ts` | Active |
| `control-plane` | `campaigns.ts`, `worker-client.ts`, `job-queue.ts`, `governance.ts` | `createCampaign`, `runRemoteWorkerOnce`, `JobQueue`, `assertTokenAuthorized` | `api/server.ts`, `cli/index.ts` (`worker`) | Active |
| `core` | `runner.ts`, `apply.ts`, `orchestrator.ts`, `safe-write.ts`, `write-journal.ts`, `html-report.ts` | `runRecipes`, `applyPlan`, `orchestrateMigration`, `writeAtomic`, `beginJournal` | All subsystems | Active |
| `declarative` | `index.ts` | `compileDeclarativeRecipe`, `DeclarativeRecipeSchema` | `commands/recipe-sdk.ts` | Active |
| `deps` | `planner.ts`, `intelligence.ts`, `graph.ts`, `frameworks.ts`, `apply.ts` | `planDependencyUpgrade`, `analyzeDependencyIntelligence`, `buildDependencyGraph` | `api/index.ts`, `intelligence/migration-planner.ts`, `cli/register-deps-*.ts` | Active |
| `detect` | `index.ts`, `rules.ts`, `type-aware.ts` | `detectInDir`, `ALL_RULES`, `applyTypeAwarePass` | `cli/index.ts`, `commands/report.ts`, `compat/analyzer.ts` | Active |
| `ecosystem` | `universal-discovery.ts`, `compatibility-matrix.ts` | `discoverUniversalProject`, `evaluateEcosystemMatrix` | `cli/register-deps-intel.ts` | Active |
| `enterprise` | `multi-service.ts`, `autonomous.ts`, `risk-gates.ts`, `transaction.ts`, `rollback.ts` | `discoverEnterpriseInventory`, `AutonomousMigrationOrchestrator`, `evaluateMigrationRisk`, `createRollbackManifest`, `executeRollback` | `api/index.ts`, `api/server.ts`, `cli/register-enterprise.ts`, `commands/fix.ts` | Active |
| `fleet` | `next.ts`, `registry.ts`, `ledger.ts` | `planFleetNext`, `loadFleetRegistry`, `appendLedger` | `commands/fleet-*.ts`, `cli/register-fleet.ts` | Active |
| `healing` | `validation-pipeline.ts`, `diagnostics.ts`, `failure-classifier.ts`, `fix-workflow.ts`, `auto-repair.ts` | `runValidationPipeline`, `runAutonomousDiagnostics`, `classifyFailure`, `executeValidatedFixWorkflow` | `api/index.ts`, `enterprise/autonomous.ts`, `commands/fix.ts`, `ai/correction-loop.ts` | Active |
| `intelligence` | `migration-planner.ts`, `recommendation-engine.ts`, `kafka-analyzer.ts`, `infra-db-analyzer.ts`, `ts-module-analyzer.ts` | `buildMigrationExecutionPlan`, `buildEnterpriseRecommendations`, `analyzeKafkaArchitecture`, `analyzeDatabaseCloudAndApis`, `analyzeTypeScriptAndModules` | `api/index.ts`, `api/server.ts`, `cli/register-healing.ts` | Active |
| `inventory` | `build.ts`, `render.ts` | `buildInventory` | `commands/inventory.ts`, `commands/test-gen.ts` | Active |
| `kb` | `index.ts` | `loadKnowledgeBase`, `planMigration`, `upgradeSupport` | `cli/index.ts`, `commands/report.ts`, `compat/*` | Active |
| `leap` | `check.ts`, `catalog.ts`, `depdb.ts` | `leapForDeps`, `leapOptionsFromFlags` | `cli/index.ts`, `commands/leap.ts` | Active |
| `licences` | `index.ts` | `checkLicences`, `LicencePolicySchema` | `commands/deps-intel.ts` | Active |
| `memory` | `store.ts`, `learn.ts`, `advice.ts` | `loadMemory`, `learnFromOutcome`, `adviceFor` | `commands/memory.ts`, `cli/register-memory.ts` | Active |
| `org` | `scan.ts`, `catalog.ts`, `graph.ts`, `query.ts` | `scanOrg`, `queryOrg` | `commands/org.ts`, `cli/register-org.ts` | Active |
| `plugins` | `manager.ts`, `extension-host.ts`, `sandbox-runner.ts`, `trust.ts` | `PluginManager`, `PluginExtensionHost` | `cli/register-plugins.ts`, `core/runner.ts` | Partial |
| `portfolio` | `catalog.ts`, `prioritizer.ts`, `progress.ts`, `tenant.ts` | `PortfolioCatalog`, `prioritizePortfolio`, `exportPortfolioReport` | `api/server.ts`, `cli/register-intelligence.ts` | Active |
| `recipes` | `all.ts`, `index.ts`, `config/index.ts`, `suggest/index.ts` | `allRecipeMetas`, `selectRecipesForTransition`, `RECIPES`, `CONFIG_RECIPES`, `SUGGESTIONS` | `core/runner.ts`, `core/apply.ts`, `commands/suggest.ts` | Active |
| `runtime` | `verifier.ts`, `regression.ts` | `verifyRuntimeExecution`, `compareRuntimeBaselines` | `cli/register-runtime.ts`, `healing/validation-pipeline.ts` | Active |
| `scanner` | `index.ts` | `scanProject`, `k8sNodePins` | `cli/index.ts`, `commands/report.ts`, `intelligence/migration-planner.ts` | Active |
| `sdk` | `index.ts` | `runRecipeFixtureTests`, `lintRecipeSource`, `scaffoldRecipeFiles` | `commands/recipe-sdk.ts` | Active |
| `selftest` | `run.ts`, `checks.ts` | `runSelftest` | `commands/selftest.ts` | Active |
| `upgrade` | `engine.ts`, `ports.ts`, `hops.ts`, `state.ts` | `Upgrade`, `buildHops` | `commands/upgrade.ts`, `cli/register-upgrade.ts` | Active |
| `visuals` | `generators.ts`, `render.ts` | `moduleGraphToDiagram`, `dependencyGraphToDiagram`, `renderMermaid` | `cli/index.ts` (`visualize`) | Active |
