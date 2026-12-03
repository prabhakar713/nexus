# Architecture and Data Flow Diagrams

## Complete Nexus Pipeline

```mermaid
flowchart LR
  S["src/scanner/index.ts + src/security/repo-guard.ts"] --> A["src/ast/intelligence.ts"]
  S --> D["src/deps/ecosystem-intel.ts"]
  A --> C["src/compat/engine-v2.ts"]
  D --> C
  C --> R["src/reporting/intelligence-report.ts"]
  C --> X["src/core/runner.ts (RECIPES)"]
  X --> V["src/runtime/validation-orchestrator.ts"]
  V --> E["src/e2e/regression-comparator.ts"]
  E --> R
```

## Error Handling & Recovery Flow

```mermaid
flowchart TD
  Op["Operation (Scan / Deps / Transform / Validate)"] --> Err{"Error?"}
  Err -- "Transient Infra + Idempotent" --> Retry["runWithRetry() Backoff + Jitter"]
  Err -- "Non-Idempotent / App Failure" --> Fail["classifyFailure() -> Fail Fast"]
  Err -- "AbortSignal" --> Cancel["Cleanup Isolated Workspace"]
```
