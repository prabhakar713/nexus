# Performance Optimization

**Modules:** `src/security/repo-guard.ts`, `src/core/detect-cached.ts`, `src/resilience/execution-guard.ts`

## Implemented Mechanisms

- **Bounded Discovery (`scanRepositoryBounded`):** Enforces `maxDepth`, `maxFiles`, and `maxFileBytes` so generated bundles or deep trees cannot stall scanning.
- **Content-Hashed Detection Cache (`detectInDirCached`):** Avoids redundant AST re-analysis on unchanged files while invalidating on content changes.
- **Bounded Concurrency (`BoundedExecutionPool`):** Limits parallel tasks (`maxConcurrency`) to bound CPU and RSS memory usage.
- **Live Benchmarks (`test/e2e-deps-security-perf.test.ts`):** Measures actual wall-clock latency across 10-file and 150-file repositories without fabricated numbers.
