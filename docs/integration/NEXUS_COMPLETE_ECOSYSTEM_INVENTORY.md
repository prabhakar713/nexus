# NEXUS Complete Ecosystem Inventory

**Date:** 2026-11-29  
**Package:** `enbd-nexus@1.0.0` (`package.json`)

| # | Component | Actual Location | Public Interface / Entry |
|---:|---|---|---|
| 1 | Core Engine & Runner | `src/core/` | `runRecipes()`, `write-journal.ts`, `orchestrator.ts` |
| 2 | Project Discovery | `src/scanner/`, `src/ecosystem/` | `scanProject()`, `tooling-analyzer.ts` |
| 3 | Runtime Compatibility | `src/compat/`, `src/runtime/` | `analyzeCompatibility()`, `verifier.ts` |
| 4 | Dependency Intelligence | `src/deps/` | `buildDependencyGraph()`, `planDependencyUpgrade()` |
| 5 | AST & Recipe Engine | `src/recipes/` | `25` code + `8` config + `3` opt-in, `governance.ts` |
| 6 | Migration Planner | `src/intelligence/migration-planner.ts` | `buildMigrationExecutionPlan()` |
| 7 | Validation & Healing | `src/healing/` | `runValidationPipeline()` (7-state lifecycle) |
| 8 | CLI | `src/cli/`, `src/commands/` | `dist/cli/index.js` (`nexus`, `enbd-nexus`) |
| 9 | Backend & API | `src/api/server.ts` | `startNexusServer()` (`X-Nexus-Api-Version: 1.0`) |
| 10 | Programmatic SDK | `src/api/index.ts`, `src/sdk/index.ts` | `createMigrationEngine()`, `defineRecipe()` |
| 11 | Dashboard | `src/api/server.ts` (`renderDashboardHtml`) | `GET /` (CSP-locked HTML) |
| 12 | Browser Extension | `browser-extension/` | MV3 `manifest.json`, `api-client.js`, `popup.html` |
| 13 | VS Code Extension | `vscode-extension/` | `extension.js`, `.vsix` |
| 14 | Plugin Ecosystem | `src/plugins/` | `sdk.ts`, `sandbox-runner.ts`, `resolver.ts`, `trust.ts`, `registry.ts` |
| 15 | AI Intelligence | `src/ai/` | `provider.ts`, `correction-loop.ts`, `copilot.ts`, `eval-corpus.ts` |
| 16 | Portfolio Management | `src/portfolio/` | `tenant.ts`, `catalog.ts`, `prioritizer.ts`, `progress.ts` |
| 17 | Orchestration & Campaigns | `src/control-plane/` | `campaigns.ts`, `job-queue.ts`, `worker-pool.ts`, `rbac.ts` |
| 18 | Security & Supply Chain | `src/enterprise/` | `banking-security.ts`, `supply-chain.ts`, `attestation.ts`, `backup.ts` |
| 19 | CI/CD & Docs | `.github/workflows/`, `docs/`, `scripts/` | `verify.mjs`, `verify-docs.mjs`, `deploy/` |
