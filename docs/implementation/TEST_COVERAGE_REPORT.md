# Test Coverage Report (`TEST_COVERAGE_REPORT.md`)

## 1. New Test Suite: [test/next-gen-scanner-compat.test.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/test/next-gen-scanner-compat.test.ts)
- **Runtime & Config Surfaces:** Verifies `package.json` workspaces, `.nvmrc`, `.node-version`, `.npmrc` (lstat-only without secret read), `Dockerfile`, `docker-compose.yml`, `serverless.yml`, GitHub Actions, K8s manifests, line numbers, `versionConflicts`, `nativeHints`, and `sourceStats`.
- **Exclusions & Cancellation:** Verifies `excludeGlobs` and `AbortSignal` cancellation on both `scanProject` and `analyzeCompatibilityV2`.
- **Node 14 -> 24 Intermediate Hops & AST/Deps:** Verifies `14->16->18->20->22->24` hops, `NX-R008` (`nexus.util-log-to-console-log`), `NX-R014` (`nexus.fs-rmdir-recursive`), strict `engines.node` (`>=18 <=20` flagged on Node 24), `deprecated`, `bcrypt` native ABI risk, shadowed local `util.log` false-positive suppression, and unique `findingId` deduplication.
- **Malformed & Missing Inputs:** Verifies missing `package.json` and invalid YAML `serverless.yml` error reporting.
- **Extensibility & CLI:** Verifies custom rule registration in `CompatRuleRegistry` and `nexus compat scan --v2 --json`.

## 2. Existing Suite & Lockfile Coverage
- [test/phase3-deps-accuracy.test.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/test/phase3-deps-accuracy.test.ts): Added `findWhyPaths` tests for `yarn.lock` and `pnpm-lock.yaml` v9 `snapshots`.
- [test/v24-optin-recipes.test.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/test/v24-optin-recipes.test.ts): Added 5 tests for `nexus.util-log-to-console-log` and `nexus.fs-rmdir-recursive`.
