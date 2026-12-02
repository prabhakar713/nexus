# 11 — Storage and Caching Architecture

**Diagram:** [19-storage-and-caching.mmd](diagrams/19-storage-and-caching.mmd)

NEXUS uses atomic filesystem writes, content-hash AST caching, write-ahead rollback journals for codemods, and durable JSON state stores for the enterprise control plane.

---

## 1. Atomic Disk Persistence (`src/core/safe-write.ts` — `IMPLEMENTED`)

- **`writeAtomic(abs, data)`:** Used for modifying existing repository files. Rejects symlinks (`lstatSync().isSymbolicLink()`), refuses read-only targets (`(mode & 0o200) === 0`), writes to a unique temp file `.${basename}.nexus-${pid}-${randomBytes(8).toString('hex')}.tmp` with `{ flag: 'wx' }` (retrying up to 8 `EEXIST` collisions), preserves `chmodSync(tmp, mode)`, and atomically `renameSync(tmp, abs)`.
- **`writeOutputAtomic(abs, data)`:** Used for reports, caches, and control-plane state files. Ensures parent directories exist (`mkdirSync(..., { recursive: true })`), rejects symlinks, defaults mode to `0o644` if new, and performs the same `wx` temp write + atomic rename.
- **`restoreAll(originals)`:** Iterates `Map<string, Buffer>` calling `writeAtomic()` to roll back partial runs.

---

## 2. Incremental Content-Hash AST Cache (`src/core/scan-cache.ts` — `IMPLEMENTED`)

- **Class:** `FileSystemDetectCache(cachePath: string)` implementing `DetectCache` (`src/detect/index.ts`).
- **Cache Key:** `(fileKey, sha256(contentBytes), ruleSetKey)` where `ruleSetKey = ${NEXUS_VERSION}:${RULES.length}`.
- **Lifecycle:**
  - Constructor loads JSON `{ schema: 1, entries }` from `path.resolve(cachePath)` (silently ignores corrupt or missing cache files).
  - `get(fileKey, contentBytes)` increments `hits` on exact `ruleSetKey` and `contentSha256` match, else `misses` and returns `null`.
  - `set(fileKey, contentBytes, analysis)` updates the in-memory `Map`.
  - `flush()` persists atomically via `writeOutputAtomic()`.

---

## 3. Codemod Write Journal & Baseline Immutability

- **Codemod Journal (`src/core/runner.ts`):** `beginJournal()` / `finishJournal()` / `recoverJournal()` guard `--write` runs so interrupted migrations are detected (`NX-E606`) before any new writes occur.
- **Baseline Evidence (`src/baseline/record.ts`):** All baseline artifacts (`TR-NNN.json`, `CT-NNN.json`, `coverage.json`, `scenarios-signoff.json`, `runs/*/scenario-results.json`) are written with `{ flag: 'wx' }` (append-only, never overwritten).

---

## 4. Control-Plane `--state-dir` Stores (`src/api/server.ts` — `IMPLEMENTED`)

When `startNexusServer({ stateDir })` is configured, 9 durable JSON stores are persisted atomically via `writeOutputAtomic()`:
- `job-queue.json` (`DurableJobQueue` / `FileSystemJobQueueStore`)
- `workers.json` (`WorkerPool`)
- `portfolio.json` (`PortfolioCatalog`)
- `portfolio-progress.json` (`PortfolioProgressTracker`)
- `release-collector.json` (`ReleaseIntelligenceCollector`)
- `compat-graph.json` (`CompatibilityKnowledgeGraph`)
- `watchlist.json` (`CompatibilityWatchlistStore`)
- `failure-intel.json` (`FailureIntelligenceStore`)
- `recipe-governance.json` (`FileSystemRecipeGovernanceStore`)

Campaign state is stored separately under `<root>/.nexus-control-plane/campaigns/<id>.json` (`src/control-plane/campaigns.ts`), and plugin registrations under `<dir>/.nexus/plugins.json` (`src/plugins/manager.ts`).
