# Nexus Next-Generation Architecture Roadmap

> **Note:** Phase 1 foundational quick wins (`findWhyPaths` multi-PM + pnpm v9 `snapshots`, `package-lock.json` sync, parameterized `project-plan.ts`, and `v22-to-v24` opt-in recipes) were completed prior to Task 2. This roadmap covers the remaining architectural evolution from Task 2's design.

---

## Phase 1: Config Hygiene & Script Intelligence (Low Risk)
1. **Adopt `jsonc-parser`:** Upgrade `src/recipes/config/` to preserve comments and formatting in `tsconfig.json` and `package.json`.
2. **Adopt `unbash`:** Upgrade `findUnusedDirectDeps()` (`src/core/dep-graph.ts`) and `NX-R052` tooling detection to accurately parse `package.json#scripts` binaries.
3. **Extended IaC Scanners:** Add read-only Terraform (`*.tf`) and Serverless (`serverless.yml`) Node.js runtime extractors to `src/scanner/index.ts`.

## Phase 2: 2-Pass AST & Cross-File Symbol Intelligence
1. **Pass-1 `ProjectFacts` & `ModuleSymbolGraph`:** Wire `oxc-resolver` (or `enhanced-resolve` pure-JS fallback) into `src/intelligence/` to trace wrappers, re-exports, and `tsconfig#paths` across files.
2. **Fast Syntax Pre-Filter:** Evaluate `oxc-parser` before `ts-morph` in `detectInDirCached()` (`src/core/detect-cached.ts`) to skip clean files on large enterprise monorepos.
3. **Unified `CompatibilityRuleV2` Registry:** Normalize `ALL_RULES`, `config-rules`, and `data/knowledge-base.json` with explicit `confidenceScore`, `evidenceLevel`, and `validationRequirements`.

## Phase 3: Dependency & Empirical Verification Expansion
1. **CI Packument Indexer (`scripts/refresh-compat-db.mjs`):** Use `@streamparser/json` in CI to resolve the `102/200` `unknown` Node 24 records in `data/dependency-compat.json` and re-sign `data/dependency-compat.sha256` (keeping CLI 100% offline).
2. **Multi-Node Docker Smoke Matrix (`14..24`):** Run automated `smoke-load` and `verifyRuntimeExecution` across `node:14` through `node:24` containers to grow `verified-empirical` coverage.

## Phase 4: Isolated Validation, Bisection & Reporting
1. **Recipe/Dep `--bisect`:** Add `ncu --doctor`-style binary-search bisection to `runValidationPipeline()` when post-apply unit tests fail.
2. **Mermaid Architecture & Cycle Reporting:** Render dependency/cycle Mermaid diagrams and unused-dependency summaries inside `src/core/html-report.ts` and `src/commands/report.ts`.
3. **Additional `v22-to-v24` Recipes:** Port `nexus.tls-create-secure-pair` (DEP0064) and `nexus.fs-truncate-fd` (DEP0081, `--type-aware` `SAFE`) into `OPT_IN_RECIPES`.
