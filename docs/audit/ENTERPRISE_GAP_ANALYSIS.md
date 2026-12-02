# Enterprise Technical Gap Analysis

## 1. Dependency & Lockfile Intelligence
- **Resolved:** `readLockfile()` in `src/core/lockfile.ts` previously failed at `MAX_FILE_BYTES = 2 MiB`; raised to 64 MiB (`readLockfileText`) with symlink rejection.
- **Resolved:** `buildDependencyGraph()` (`src/deps/graph.ts`) now extracts transitive `dependencies` and `peerDependencies` from `pnpm-lock.yaml` and `yarn.lock`, aggregates monorepo member manifests, reads `resolutions`/`pnpm.overrides`, and uses iterative DFS.
- **Remaining Gap:** `nodes` is keyed by package `name` rather than `name@version`, so multi-version peer conflicts check `installedVersions[0]`; `findWhyPaths()` (`src/core/dep-graph.ts`) still targets `package-lock.json` v2/v3.

## 2. AST, API & Framework Intelligence
- **Resolved:** `src/detect/type-aware.ts` now suppresses `NX-R012` (`Buffer`) and `NX-R003` (`url.parse`) accurately. Cross-file route discovery added in `src/intelligence/infra-db-analyzer.ts` (`analyzeDatabaseCloudAndApis`).
- **Remaining Gap:** Framework codemods (`express-5.ts`, `fastify-5.ts`, `koa-next.ts`) still operate intra-file; CJS-to-ESM and callback-to-Promise migrations are detect/advise only.

## 3. Kafka, Database & Cloud SDKs
- **Resolved:** Added `analyzeKafkaArchitecture()` (`src/intelligence/kafka-analyzer.ts`) for DLQ, Schema Registry, `LegacyPartitioner`, TLS `rejectUnauthorized`, and `SIGTERM`/`SIGINT` disconnect hooks, explicitly classifying `static-config`, `source-code`, and `requires-runtime-broker`. Added Elasticsearch/OpenSearch & AWS SDK v2/v3 detection in `src/inventory/patterns/clients.ts` and `src/intelligence/infra-db-analyzer.ts`.

## 4. Large-Repository Scalability
- **Resolved:** Eliminated per-file `newAnalysisProject()` creation in `src/intelligence/module-graph.ts` and removed pre-buffering of all files in single-threaded `detectInDir()` (`src/detect/index.ts`).
- **Remaining Gap:** Persistent `worker_threads` pooling (`parallelAstRunner`) and sharded `FileSystemDetectCache` are available as opt-in hooks and not yet enabled by default across every CLI subcommand.
