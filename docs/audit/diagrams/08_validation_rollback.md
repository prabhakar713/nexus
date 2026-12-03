# 8. Validation and Rollback Lifecycle

```mermaid
flowchart TD
  APPLY["Apply Edits (runner / apply / fix / fix-workflow / transaction)"] --> J["write-journal.ts (in-flight .git/nexus-recovery)"]
  APPLY --> MAN["createRollbackManifest() (rollback-<id>.json + snapshots/*.bak)"]
  APPLY --> VAL["runValidationPipeline() (8 stages: syntax, typecheck, deps, framework, lint, tests, build, runtime)"]
  VAL -->|"overallPassed: true"| OK["VALIDATION_PASSED / Commit"]
  VAL -->|"overallPassed: false"| RB["executeRollback() (SHA-256 check, skips dev-modified files unless force)"]
  RB --> DONE["ROLLED_BACK"]
```
