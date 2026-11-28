# Repository Upgrade Tracker

**Last Updated:** 2026-11-29  
**Repository Root:** `/Users/BOSS/Downloads/NBD-X/nexus`  
**Node.js Runtime Tested:** `v24.22.3` (`darwin/arm64`)

## 1. Repository Scale & Discovery
- **Total directories inspected (`nexus/`):** `142` (excluding `node_modules`, `.git`, `dist`)
- **Total files inspected (`nexus/`):** `938` (excluding `node_modules`, `.git`, `dist`)
- **Source files (`src/`):** `311+` TypeScript files
- **Test files (`test/`):** `168+` test files
- **Recipes:** `25` code recipes, `8` config recipes, `4` composite recipes
- **Knowledge Base:** `121` entries in `data/knowledge-base.json` (`117` verified, `4` second-hand)

## 2. Files Added & Upgraded (Prompts 2–6 + Master Audit)
- **Compatibility Intelligence (`src/compat/`):** `src/compat/types.ts`, `src/compat/knowledge-base.ts`, `src/compat/risk.ts`, `src/compat/analyzer.ts`, `src/cli/register-compat.ts`
- **Recipe Library & Conflict Detection:** `src/recipes/catalog.ts`, `src/core/recipe-conflicts.ts`, `src/recipes/express-5.ts`, `src/recipes/fastify-5.ts`, `src/recipes/jest-30.ts`, `src/recipes/nestjs-11.ts`, `src/recipes/koa-next.ts`, `src/recipes/process-assert.ts`, `src/recipes/url-parse.ts`, `src/cli/register-recipes.ts`
- **Dependency & Framework Engine (`src/deps/`):** `src/deps/graph.ts`, `src/deps/native.ts`, `src/deps/banking-profile.ts`, `src/deps/frameworks.ts`, `src/deps/planner.ts`, `src/deps/apply.ts`, `src/cli/register-deps-engine.ts`
- **Enterprise Hardening (`src/enterprise/`):** `src/enterprise/rollback.ts`, `src/enterprise/risk-gates.ts`, `src/enterprise/deployment.ts`, `src/enterprise/benchmark.ts`, `src/cli/register-enterprise.ts`
- **Type-Aware Runner & Error Catalogue:** `src/core/runner.ts`, `src/core/recipe.ts`, `src/core/error-catalogue.ts`, `src/cli/index.ts`
- **Test Fixes & Suites:** `test/html-gates.test.ts`, `test/html-report.test.ts`, `test/t36-config-recipes.test.ts`, `test/pilot-acceptance.test.ts`, `test/compat-kb.test.ts`, `test/compat-analyzer.test.ts`, `test/compat-cli.test.ts`, `test/recipes-library.test.ts`, `test/scenarios-prompt4.test.ts`, `test/deps-framework-engine.test.ts`, `test/deps-scenarios-prompt5.test.ts`, `test/enterprise-hardening.test.ts`, `test/benchmark-regression.test.ts`, `test/remaining-5-percent.test.ts`

## 3. Issue Status Summary
- **Resolved:** `DEF-03` (`TypeChecker` in `nexus run --type-aware`), `DEF-05` (Express 5 + Fastify 5 + NestJS + Koa/Next + Jest recipes), `DEF-06` (0 unmatched prose error literals), `DEF-07`, `DEF-08`, `DEF-09`, `DEF-10`, plus `test/html-gates.test.ts` & `test/html-report.test.ts` `tsc` typecheck fixes.
- **Blocked (Environment / Offline):**
  - `DEF-01`: `typescript@7.0.2` in offline `node_modules` snapshot vs pinned `6.0.2` (`test/typescript-entry.test.ts`).
  - `DEF-02`: Windows 10/11 VDI (`T14`/`T82`) and Docker validation (`nexus validate --provider docker`).
  - `DEF-04`: `4` `second-hand` KB entries (`KB-052`, `KB-108`, `KB-109`, `KB-114`) awaiting `nodejs.org` confirmation in a networked review.

## 4. Next Recommended Actions
1. Restore pinned `typescript@6.0.2` in `node_modules` when connected to the package registry (`DEF-01`).
2. Execute `npm run verify` on the target Windows VDI and Docker `node:24` container (`DEF-02`).
3. Pilot on 1–2 real bank microservices with an approved offline LEAP catalog export.
