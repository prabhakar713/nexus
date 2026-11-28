# Distributed Wave Execution & Failure Isolation

Implemented in `src/control-plane/scheduler.ts`.

## Guarantees
- Parallelizes only independent repositories within the same wave up to `policy.maxConcurrency`.
- Enforces `assertWorkspacePath()` so one job cannot access another repository's workspace.
- Isolates single-repository failures, retries up to `maxRetries`, and marks downstream dependents `blocked-upstream` when an upstream shared library fails.
