# Enterprise Migration Plan (`Node 14/16/18/20/22 -> 24`)

## Workflow Stages
1. **Runtime & Manifest Discovery:** Detect `engines.node`, `.nvmrc`, `.node-version`, `.tool-versions`, `Dockerfile`, CI workflows, and K8s/Helm pins (`src/scanner/index.ts`).
2. **Dependency & Monorepo Graph:** Parse `package-lock.json`, `pnpm-lock.yaml`, or `yarn.lock` (up to 64 MiB), aggregate workspace members, resolve `overrides`/`resolutions`, and detect peer conflicts and cycles (`src/deps/graph.ts`).
3. **Static Code, API, Kafka & Cloud Analysis:** Run 65 AST/config rules (`src/detect/`), `applyTypeAwarePass`, `analyzeKafkaArchitecture`, and `analyzeDatabaseCloudAndApis`.
4. **Risk Gates & Approval:** Classify SAFE vs REVIEW/banking-sensitive sites; require explicit `--apply` and domain approvals for database/messaging/security changes.
5. **Checkpointed Execution & Rollback:** Snapshot files (`createRollbackManifest`), apply deterministic AST/config edits, and run `runValidationPipeline`.
