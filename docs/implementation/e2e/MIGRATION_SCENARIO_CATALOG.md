# Migration Scenario Catalog

**Test Suites:** `test/e2e-orchestrator-matrix.test.ts`, `test/e2e-lifecycle-recipes.test.ts`, `test/e2e-deps-security-perf.test.ts`

## Verified Scenarios

1. **Real Node 16 -> 24 Unfixed Regression Detection:** `express-node16-app` passes unit tests and HTTP `/health` on Node `v16.20.2`, fails on Node `v24.22.3` (`process.assert is not a function`), and is classified as `migration-regression`.
2. **Real Node 16 -> 24 End-to-End Migration:** Applying Nexus recipes rewrites `process.assert` -> `assert.ok` and `util.isArray` -> `Array.isArray`; target unit tests and live HTTP `/health` pass on Node `v24.22.3`.
3. **CJS/ESM Interop Migration:** `cjs-esm-interop-app` executes dynamic `import()` from CommonJS across Node 16 -> 24.
4. **Full 16-Stage Lifecycle & Corrupted Inputs:** Verifies scan, AST, deps, report, dry-run immutability, approved apply, idempotency, and graceful handling of invalid `package.json`.
5. **Unavailable Runtime Honesty:** Targeting Node 18 when absent returns `environment-failure` instead of a mocked pass.
