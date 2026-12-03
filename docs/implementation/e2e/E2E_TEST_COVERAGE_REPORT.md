# E2E Test Coverage Report

**E2E Test Suites:**
- `test/e2e-orchestrator-matrix.test.ts` (4 tests): Transition matrix (15 hops), real runtime discovery & honest unavailability, Node 16 -> 24 regression detection & live HTTP `/health` verification, pre-existing vs resolved issue classification.
- `test/e2e-lifecycle-recipes.test.ts` (3 tests): 16-stage lifecycle (scan, AST, deps, report, dry-run, apply, idempotency), corrupted `package.json` handling, recipe determinism/idempotency/negative lookalike checks.
- `test/e2e-deps-security-perf.test.ts` (3 tests): Monorepo workspaces + lockfiles + native modules, symlink/docker.sock/timeout isolation, 10-file vs 150-file scan & report scalability.

## Known Host Limitations

- On macOS arm64 without Docker/Rosetta, only Node.js `v16.20.2` and `v24.22.3` execute natively; transitions involving Node 14, 18, 20, and 22 are covered in `.github/workflows/e2e-matrix.yml` and marked `environment-failure` locally when absent.
