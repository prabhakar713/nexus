# Feature Claim Verification Matrix

| Product Claim | Evidence Observed | Result |
| --- | --- | --- |
| Detects Node.js version | `scanProject()` parses `engines.node`, `.nvmrc`, `.node-version`, Docker/CI; verified in `test/e2e-lifecycle-recipes.test.ts` | **Verified** |
| Scans repositories | `scanProject()` & `scanRepositoryBounded()` verified on 10-file and 150-file repos + symlink/traversal blocks | **Verified** |
| Detects compatibility issues | `intelligence-report` CLI detected `NX-R004`, `NX-R006`, `NX-R009`, `NX-R055` on `express-node16-app` and `NX-R010` on `fastify-esm-app` | **Verified** |
| Analyzes dependencies | `analyzeEcosystemDependencies()` verified on `monorepo-workspaces`, `nestjs-worker-app` (`bcrypt` native risk), and `yarn.lock` | **Verified** |
| Performs AST analysis | `ts-morph` binding-aware AST in `src/ast/intelligence.ts` & `src/recipes/*`; shadowed lookalikes produce 0 edits | **Verified** |
| Recommends migrations | `buildEnterpriseMigrationReport()` produces 7-part `FindingExplanation` & recipe IDs (`NX-R006`/`NX-R010` fixed) | **Verified** |
| Applies transformations | `runRecipes()` rewrote `process.assert` and `util.isArray` in `server.js` preserving header comments | **Verified** |
| Supports rollback | `writeAtomic`, `beginJournal`/`finishJournal`, `saveWriteRollback` in `src/core/runner.ts` & `src/enterprise/rollback.ts` | **Verified** |
| Validates target runtime | Real Node.js `v16.20.2 -> v24.22.3` HTTP `/health` + unit test execution in `test/e2e-orchestrator-matrix.test.ts`; Docker unverified locally | **Partial** |
| Generates reports | `renderEnterpriseReport` verified for `json`, `md`, `html`, `csv`, `sarif` (`2.1.0`) | **Verified** |
| Supports monorepos | `monorepo-workspaces` fixture verified workspace & lockfile analysis | **Verified** |
| Supports Node.js 14–24 | Static/AST/deps rules cover 14–24; live execution verified on `16.20.2` and `24.22.3` only on this host | **Partial** |
