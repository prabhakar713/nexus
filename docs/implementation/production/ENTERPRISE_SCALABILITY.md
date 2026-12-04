# Enterprise Scalability

**Modules:** `src/resilience/execution-guard.ts`, `src/control-plane/worker-pool.ts`, `src/e2e/orchestrator.ts`

## Bounded Concurrency & Isolation

- `BoundedExecutionPool(maxConcurrency)` limits concurrent migration/analysis tasks so one large repository cannot exhaust host CPU or memory.
- Every E2E and validation run uses an isolated workspace copy (`copyToIsolatedWorkspace`) cleaned up in `finally`.
- `scanRepositoryBounded` caps directory depth (`maxDepth`), file count (`maxFiles`), and file size (`maxFileBytes`).
