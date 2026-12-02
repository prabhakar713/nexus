# 14 — Performance & Concurrency Architecture

**Diagram:** [23-performance-concurrency.mmd](diagrams/23-performance-concurrency.mmd)

---

## 1. Current Concurrency & Memory Model (`IMPLEMENTED`)

- **Single-Run AST Memory Bounding (`src/detect/index.ts`, `src/core/runner.ts`, `src/core/project.ts`):**
  - `newAnalysisProject()` sets `skipLoadingLibFiles: true`, avoiding loading TypeScript's ~30+ MB of default `.d.ts` lib files per run.
  - `detectInDir()` and `analyseFile()` mount one `SourceFile` at a time and call `project.removeSourceFile(sf)` immediately after analysis so heap stays bounded regardless of repository file count.
  - `readSourceFile()` enforces `MAX_FILE_BYTES = 2 MiB`, and `scanProject()` enforces `MAX_SCAN_LINE = 4096` to bound regex and parser latency.
- **Incremental Content-Hash Cache (`src/core/scan-cache.ts`):**
  - `FileSystemDetectCache` avoids re-parsing unchanged files across runs by keying `SourceAnalysis` on `(fileKey, sha256(bytes), NEXUS_VERSION, RULES.length)`.
- **Campaign & Distributed Worker Concurrency (`src/control-plane/`):**
  - **Multi-Repo Waves (`scheduler.ts`):** `runCampaignWaves()` executes topological dependency waves with concurrency bounded by `policy.maxConcurrency`.
  - **Distributed Remote Workers (`worker-pool.ts`, `job-queue.ts`, `worker-client.ts`):** `nexus worker --server <url>` leases jobs from `DurableJobQueue` via `WorkerPool.assignNext()` (respecting `maxConcurrency` per worker and `leaseDurationMs = 30_000`) and executes `detectInDir()` or `createMigrationEngine().migrate()` out-of-process.
- **Control-Plane HTTP Protections (`src/api/server.ts`):**
  - Per-IP 60s rate limit (`rateLimitPerMin = 120` → `429`), `1 MiB` JSON body cap, and `503` readiness during `draining`.

---

## 2. Measured Bottlenecks & Remaining Gaps

1. **Sequential Per-File Parsing in `detectInDir()` (`NOT IMPLEMENTED` parallelism):** Cold-cache scans iterate `for (const rel of files)` on a single thread; large monorepos do not yet fan out across `worker_threads`.
2. **Duplicate `ts-morph` Pass in `buildReport()`:** `detectInDir()` parses every file once, and `buildReport()` creates a second `ts-morph` `Project` for files with findings to compute `fingerprintSourceFindings()`. Computing fingerprints during `analyseSourceFile()` (or caching them alongside `SourceAnalysis`) would eliminate the second parse.
3. **Synchronous `lstatSync` / `readFileSync` in `readSourceFile()`:** Keeps error semantics simple, but limits I/O pipelining on high-latency network filesystems.
