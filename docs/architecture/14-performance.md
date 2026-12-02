# 14 — Performance and Concurrency

**Diagram:** [23-performance-concurrency.mmd](diagrams/23-performance-concurrency.mmd)

- **Scanner & Detector Concurrency:** `scanProject()` and `detectInDir()` process files **sequentially** (`for (const rel of files)`), freeing each `ts-morph` `SourceFile` via `project.removeSourceFile(sf)` immediately after analysis to keep memory bounded (**IMPLEMENTED**).
- **Large File Guard:** `MAX_FILE_BYTES = 2 * 1024 * 1024` prevents parser stalls on generated bundles (**IMPLEMENTED**).
- **Control-Plane & Portfolio Scale:**
  - `DurableJobQueue` + `WorkerPool`: benchmarked across `10–1,000` repos in `test/phase6-distributed-ops.test.ts`.
  - `PortfolioCatalog`: indexed `O(1)` org lookups benchmarked across `10–10,000` repos in `test/phase12-portfolio.test.ts`.
  - `runCampaignWaves` (`src/control-plane/scheduler.ts`): executes waves with bounded concurrency (`policy.maxConcurrency`).
- **Bottleneck & Optimization:** Sequential single-thread AST parsing in `detectInDir()` is the primary bottleneck on very large monorepos; worker-thread sharding + content-hash caching is **PROPOSED**.
