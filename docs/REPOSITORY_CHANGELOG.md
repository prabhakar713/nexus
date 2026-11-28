# Repository Changelog

## [0.1.0-enterprise-pilot] — 2026-11-29

### Added
- **Compatibility Intelligence Engine (`src/compat/`):** Zod-validated Knowledge Base facade, `severity × confidence` risk matrix, and `nexus compat scan|explain|plan|report`.
- **Recipe Library & Conflict Detector:** `RecipeCatalog` (`src/recipes/catalog.ts`), `detectRecipeConflicts` (`src/core/recipe-conflicts.ts`), `nexus recipes list|search|explain|conflicts`, and new recipes: `nexus.express-5`, `nexus.fastify-5`, `nexus.jest-upgrade`, `nexus.nestjs-upgrade`, `nexus.koa-next-upgrade`, `nexus.process-assert`, `nexus.url-parse`.
- **Dependency & Framework Engine (`src/deps/`):** `buildDependencyGraph`, `classifyNativeModules`, `evaluateBankingProfile`, `detectFrameworksAndTooling`, `planDependencyUpgrade` (including paired `@fastify/*` plugin alignment), gated `applyDependencyPlan`, and CLI commands `nexus deps-graph`, `nexus deps-plan`, `nexus frameworks detect`.
- **Enterprise Hardening (`src/enterprise/`):** Persistent SHA-256 selective rollback (`nexus rollback`), migration risk & quality gates (`nexus quality-gate`), deployment readiness (`nexus deploy-check`), and real cold/warm benchmarks (`nexus benchmark`).
- **Type-Aware Runner & Dual-Mode IDE:** `TypeChecker` `typeOfExpr` in `nexus run --type-aware`, `nexus run --from --to`, `nexus mcp`, and VS Code Extension v2 Claude CLI dual mode.

### Fixed
- Mapped remaining prose error literals in `src/core/error-catalogue.ts` (`NX-E810`–`NX-E817`, `NX-E900`).
- Isolated `test/pilot-acceptance.test.ts` temp copies to `main` and fixed `tsc -p tsconfig.test.json` mock types in `test/html-gates.test.ts` and `test/html-report.test.ts`.
