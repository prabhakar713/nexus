# Enterprise Migration Workflows

## 1. End-to-End Migration & Validation Sequence

```mermaid
sequenceDiagram
  participant Dev as Developer / CI
  participant CLI as NEXUS CLI / API
  participant Graph as Lockfile & Graph Engine
  participant AST as Detect, Kafka & API Analyzers
  participant Exec as Upgrade & Snapshot Engine
  participant Val as 8-Stage Validation Pipeline

  Dev->>CLI: Analyze & Plan (dry-run)
  CLI->>Graph: Parse lockfile (npm/pnpm/yarn) & workspaces
  CLI->>AST: Scan JS/TS, Kafka, DB/AWS, REST APIs, Infra
  CLI-->>Dev: Migration Plan, Risk Gates & Baseline Routes
  Dev->>CLI: Approve & Apply (--apply)
  CLI->>Exec: Create SHA-256 Rollback Snapshot
  Exec->>Exec: Apply AST & Config Recipes + Checkpoints
  Exec->>Val: Run Syntax, Typecheck, Deps, Scripts, Runtime, Route Diff
  alt Critical Failure or Missing Routes
    Val-->>Exec: Block SUCCESS -> Trigger Rollback
    Exec-->>Dev: Restored Snapshot + Diagnostics
  else All Gates Passed
    Val-->>Dev: Signed Evidence Pack & HTML/SARIF Report
  end
```
