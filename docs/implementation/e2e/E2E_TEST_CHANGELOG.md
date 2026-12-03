# E2E Test Framework Changelog

## Task 9 — Comprehensive End-to-End Testing & Real-World Migration Verification

### Added
- `src/e2e/runtime-discovery.ts`: Local Node.js & Docker discovery plus 15-transition matrix (`SUPPORTED_NODE_MAJORS = [14, 16, 18, 20, 22, 24]`).
- `src/e2e/regression-comparator.ts`: 6-class baseline vs target behavioral & performance comparison engine.
- `src/e2e/orchestrator.ts`: Isolated E2E scenario & parallel batch orchestrator (`runE2eScenario`, `runE2eOrchestration`).
- `test/fixtures/e2e-corpus/`: 6 real-world fixtures (`express-node16-app`, `fastify-esm-app`, `koa-ts-app`, `nestjs-worker-app`, `cjs-esm-interop-app`, `monorepo-workspaces`).
- `test/e2e-orchestrator-matrix.test.ts`, `test/e2e-lifecycle-recipes.test.ts`, `test/e2e-deps-security-perf.test.ts`: 10 E2E tests.
- `.github/workflows/e2e-matrix.yml`: PR & scheduled weekly E2E matrix workflow.
- `docs/implementation/e2e/*.md`: 12 Task 9 reference documents.

### Changed
- `src/sdk/index.ts`: Exported Task 9 E2E orchestrator, discovery, and regression APIs.
- `README.md`: Updated test file count to `255 / 255`.
