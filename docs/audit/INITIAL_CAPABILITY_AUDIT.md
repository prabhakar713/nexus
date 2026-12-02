# Initial Capability Audit (`enbd-nexus@1.2.0`)

## 1. Repository Architecture Overview
NEXUS is a TypeScript ESM CLI, HTTP control-plane API, and VS Code extension package (`enbd-nexus@1.2.0`) targeting Node.js migrations (`14..23 -> 24`).

| Capability Area | Actual Source Modules | Status | Verified Limitations |
|---|---|---|---|
| Node Version Detection | `src/scanner/index.ts`, `src/core/node-version.ts` | Supported | Excludes Terraform, CloudFormation, Azure DevOps, Helm `{{` templates |
| Project & Monorepo Discovery | `src/core/workspaces.ts`, `src/enterprise/multi-service.ts` | Supported | `buildDependencyGraph` now aggregates `package.json` + `pnpm-workspace.yaml` members |
| Lockfile & Dependency Graph | `src/core/lockfile.ts`, `src/deps/graph.ts` | Upgraded | Raised lockfile cap to 64 MiB; populated `pnpm`/`yarn` transitive edges & iterative DFS |
| Breaking-Change Detection | `src/detect/` (65 rules `NX-R001`..`NX-R065`), `type-aware.ts` | Upgraded | Fixed `type-aware.ts` rule ID mismatch (`NX-R012` / `NX-R003`); intra-file AST only |
| AST Transformations | `src/recipes/` (`ts-morph` + `SiteBuilder`) | Partial | Covers core/Express/Fastify/Koa/NestJS/Jest; no CJS->ESM or callback->Promise codemods |
| Kafka & Messaging | `src/inventory/patterns/messaging-*.ts`, `src/intelligence/kafka-analyzer.ts` | Upgraded | Static AST analysis for topics, groups, DLQ, Schema Registry, SIGTERM (no broker connect) |
| DB, Cloud SDK & Infra | `src/inventory/patterns/clients.ts`, `src/intelligence/infra-db-analyzer.ts` | Upgraded | Added Elasticsearch/OpenSearch + AWS SDK v2/v3 + Mongo/Redis/SQL checks |
| Execution & Rollback | `src/upgrade/engine.ts`, `src/enterprise/rollback.ts` | Supported | Multi-hop checkpoints & SHA-256 rollback manifests; `verifyHop` npm-focused |
| Post-Migration Validation | `src/healing/validation-pipeline.ts`, `src/runtime/verifier.ts` | Upgraded | 8-stage validation + Kafka/API route regression & critical-finding gate |
| Reporting | `src/commands/report.ts`, `src/core/html-report.ts`, `src/core/sarif.ts` | Supported | JSON, JSONL, CSV, SARIF 2.1.0, JUnit, interactive 5-tab `full-report.html` |
