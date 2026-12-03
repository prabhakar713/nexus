# Migration Engine Improvement Plan

> **Objective:** Translate verified learnings from the 10 researched repositories into a prioritized, phased engineering roadmap that strengthens Nexus into an enterprise-grade Node.js `14 -> 16 -> 18 -> 20 -> 22 -> 24` (and `26`) migration platform.

---

## Guiding Principles
1. **Preserve Nexus's unique strengths:** Few OSS tools match Nexus's safety guarantees (`applyPlan` SHA-256 verification, external `.bak` rollback manifests, token-stripped `scriptEnv()`, `bankingSensitive` gates, SARIF 2.1.0, and `verifyRuntimeExecution`). Never weaken these gates.
2. **Adopt proven patterns, not bloat:** Borrow `ast-grep`'s single-DFS rule dispatch, `openrewrite`'s 2-pass `ScanningRecipe`, `knip`'s cross-file `ModuleGraph` + `unbash` script analysis, `ncu`'s streamed packument + `--doctor` bisection, and `userland-migrations`'s `v22-to-v24` recipe coverage.
3. **Respect license boundaries:** Zero `AGPL-3.0-only` (`renovate` / `@renovatebot/osv-offline`) or `MSAL` (`openrewrite/rewrite-javascript`) code or packages.

---

## Phased Roadmap

### Phase 1: High-Impact Quick Wins (Low Risk, Immediate Capability Gain)
1. **Parameterize `TARGET_MAJOR` (`src/core/target.ts`, `src/kb/index.ts`, `src/upgrade/hops.ts`)**
   - Allow `--to <20|22|24|26>` instead of hardcoding `24`.
2. **Adopt `jsonc-parser` for `package.json` & `tsconfig.json` Edits**
   - Preserve comments, formatting, and trailing commas in config recipes (`src/recipes/config/`).
3. **Sync `package-lock.json` Version & Expand `findWhyPaths()` to Yarn & pnpm**
   - Fix `package-lock.json` `0.2.4` -> `1.2.0` drift; extend `src/core/dep-graph.ts` to traverse `yarn.lock` and `pnpm-lock.yaml` edges cleanly.
4. **Port High-Value `v22-to-v24` Recipes Inspired by `nodejs/userland-migrations`**
   - Convert detect-only rules (`NX-R002` `tls.createSecurePair`, `NX-R008` `util.log`, `NX-R014` `fs.rmdir`, `NX-R015` `fs.truncate(fd)`) into `SAFE`/`REVIEW`-gated Nexus recipes.

### Phase 2: Cross-File & 2-Pass Semantic Analysis
1. **2-Pass `ScanningRecipe` Architecture (`openrewrite` pattern)**
   - Add a `collectProjectFacts(files)` pass before `analyseSourceFile()` / `runRecipes()` so rules know project-wide exports, global polyfills, and wrapper functions.
2. **Cross-File Symbol & Module Graph (`knip` + `oxc-resolver` pattern)**
   - Resolve internal imports, re-exports, and `tsconfig.json#paths` across files so wrappers around deprecated Node APIs (e.g. `crypto.createCipher` or `url.parse`) are caught and traced to call sites.
3. **Script & Tooling Intelligence (`unbash` + `dependency-compat.json` cross-link)**
   - Replace hardcoded 6-package EOL/tooling lists (`src/detect/package-json-hygiene.ts`, `NX-R052`) with `unbash`-parsed `package.json#scripts` + `data/dependency-compat.json`.

### Phase 3: Dependency Intelligence & Empirical Verification
1. **Offline/CI Packument Indexer (`ncu` `@streamparser/json` pattern)**
   - Build a `scripts/refresh-compat-db.mjs` generator (offline-safe at runtime, run in CI/maintainers) to resolve the **102/200** `unknown` Node 24 records in `data/dependency-compat.json` using `engines.node`, `deprecated`, and native-addon metadata.
2. **Multi-Version Empirical Smoke Harness**
   - Expand `data/dependency-compat.json` `empiricalTests` beyond 3 entries by running containerized/NVM smoke-load tests across Node 16, 18, 20, 22, and 24 for top enterprise packages.

### Phase 4: Performance, Bisection Validation & Architecture Reporting
1. **Fast Syntax Pre-Filter (`oxc-parser` or `ast-grep` `CombinedScan` pattern)**
   - Skip `ts-morph` AST construction on files that contain zero candidate Node API tokens/imports, cutting large-repo scan times dramatically while keeping `ts-morph` `TypeChecker` for `--type-aware` precision.
2. **`ncu --doctor`-Style Bisection Mode in `nexus upgrade`**
   - When `runValidationPipeline()` fails `tests` after applying multiple recipes in a hop, automatically bisect which recipe or dependency bump caused the test failure.
3. **Mermaid Architecture & Cycle Diagrams (`dependency-cruiser` pattern)**
   - Emit Mermaid dependency/cycle graphs and unused-dependency summaries inside `html-report.ts` and `report.ts`.
