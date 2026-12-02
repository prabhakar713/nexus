# Enterprise Migration Architecture

NEXUS separates discovery, dependency/graph intelligence, AST analysis, domain analyzers (API, Kafka, DB/Cloud, Infra), planning, execution, validation, rollback, and reporting into composable TypeScript engines.

```mermaid
flowchart TB
  CLI["CLI / HTTP Control Plane / VS Code"] --> DISC["Project & Workspace Discovery"]
  DISC --> RT["Runtime Detection (scanner)"]
  DISC --> LOCK["Lockfile & Monorepo Graph (lockfile + deps/graph)"]
  DISC --> DET["AST Detection & Recipes (detect + recipes)"]
  DISC --> KAFKA["Kafka & Event Analyzer"]
  DISC --> INFRA["DB, AWS SDK, Elastic & API Analyzer"]
  RT & LOCK & DET & KAFKA & INFRA --> PLAN["Migration Planner & Risk Gates"]
  PLAN --> EXEC["Hop Execution & Snapshots (upgrade + rollback)"]
  EXEC --> VAL["8-Stage Validation + Route/Kafka Gates"]
  VAL -->|Fail| RB["SHA-256 Rollback & Recovery"]
  VAL & EXEC --> REP["HTML / SARIF / JSON / Audit Reports"]
```

## Engine Summary
- **Discovery & Runtime:** `src/scanner/index.ts`, `src/core/workspaces.ts`, `src/enterprise/multi-service.ts`
- **Dependency Graph:** `src/core/lockfile.ts`, `src/deps/graph.ts`, `src/deps/native.ts`
- **Source & AST:** `src/detect/index.ts`, `src/detect/type-aware.ts`, `src/recipes/*`, `src/intelligence/module-graph.ts`
- **Domain Analyzers:** `src/intelligence/kafka-analyzer.ts`, `src/intelligence/infra-db-analyzer.ts`, `src/inventory/patterns/*`
- **Validation & Recovery:** `src/healing/validation-pipeline.ts`, `src/runtime/verifier.ts`, `src/enterprise/rollback.ts`
- **Reporting:** `src/commands/report.ts`, `src/core/html-report.ts`, `src/core/fix-history.ts`, `src/core/sarif.ts`
