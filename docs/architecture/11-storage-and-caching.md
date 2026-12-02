# 11 — Storage and Caching

**Diagram:** [19-storage-and-caching.mmd](diagrams/19-storage-and-caching.mmd)

- **Atomic Disk Persistence (`IMPLEMENTED` in `src/core/safe-write.ts`):** `writeOutputAtomic()` writes to a temp file, flushes, and atomically renames.
- **Control-Plane `--state-dir` Stores (`IMPLEMENTED`):**
  - `job-queue.json` (`DurableJobQueue`)
  - `workers.json` (`WorkerPool`)
  - `portfolio.json` (`PortfolioCatalog`)
  - `portfolio-progress.json` (`PortfolioProgressTracker`)
  - `release-collector.json` (`ReleaseIntelligenceCollector`)
  - `watchlist.json` (`CompatibilityWatchlistStore`)
  - `failure-intel.json` (`FailureIntelligenceStore`)
  - `recipe-governance.json` (`FileSystemRecipeGovernanceStore`)
- **AST / Scan Caching (`NOT IMPLEMENTED`):** `detectInDir()` and `scanProject()` re-read and re-parse all source files on every invocation (`project.removeSourceFile(sf)` frees RAM per file, but there is no cross-run content-hash AST cache yet).
