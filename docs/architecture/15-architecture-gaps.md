# 15 — Architecture Gap Analysis

**Diagram:** [18-error-handling-recovery.mmd](diagrams/18-error-handling-recovery.mmd)

This table tracks both **recently resolved P1–P3 upgrades** (verified in the current codebase) and **remaining gaps** relative to enterprise-scale developer tooling.

| Area | Current Implementation | Status / Problem | Proposed Improvement | Priority |
|---|---|---|---|---|
| **Finding Fingerprinting & Moved-Line Diff** | `fingerprintSourceFindings()` (`src/detect/index.ts`) + `RegisterItem.fingerprint` + `'moved'` matching in `renderCompareHtml()` (`src/core/html-report.ts`) | **Resolved (`IMPLEMENTED`)** for intra-file/same-scope line shifts; cross-file moves still show as `resolved` + `net-new` | Optionally include normalized AST subtree hash for cross-file move detection | **P3** |
| **AST Scan Caching** | `FileSystemDetectCache` (`src/core/scan-cache.ts`) keyed by `(fileKey, sha256, NEXUS_VERSION, RULES.length)` wired into `detectInDir()` | **Resolved (`IMPLEMENTED`)**; `buildReport()` still runs a second `ts-morph` pass for `fingerprintSourceFindings()` | Persist fingerprints inside `SourceAnalysis` cache or compute in `detectInDir()` | **P2** |
| **Distributed Workers** | `nexus worker --server <url>` + `runRemoteWorkerOnce()` (`src/control-plane/worker-client.ts`) against `DurableJobQueue` & `WorkerPool` | **Resolved (`IMPLEMENTED`)** for single-shot lease/run; continuous polling loop & `dashboard.ts` (`activeJobs` vs `activeJobIds`) mismatch remain | Add `--loop` daemon mode to `nexus worker` and fix `dashboard.ts` `activeJobIds.length` rendering | **P2** |
| **MV3 Browser Extension** | `browser-extension/manifest.json` includes `icons/icon-{16,48,128}.png` & `optional_host_permissions` | **Resolved (`IMPLEMENTED`)** | Add runtime permission prompt UI in `options.js` when saving non-localhost `https://` URLs | **P3** |
| **Parallel In-Process AST Parsing** | Sequential `for (const rel of files)` loop in `detectInDir()` (`src/detect/index.ts`) | Single-core CPU utilization on cold-cache monorepo scans | Add optional `worker_threads` pool sharded by file in `detectInDir()` | **P1** |
| **Cross-File Validation & Suppressions** | Inline `binding.ts` + optional `applyTypeAwarePass()` (`src/detect/type-aware.ts`) | No cross-file barrel re-export resolution or standardized inline `// nexus-ignore` suppression ledger | Add deterministic post-detect cross-file & suppression validator stage | **P2** |
| **Observability & Diagnostics** | Prometheus `/metrics`, SSE `/api/events`, chained `--audit-log` | No OpenTelemetry trace spans across scan/detect/validate/compare stages | Emit structured OTel-compatible stage timings & per-rule hit/skip counters | **P3** |
| **Auth Guard Default in `serve`** | `startNexusServer()` bypasses auth when `authSecret` is omitted | Easy for operators to accidentally expose unauthenticated server if bound beyond `127.0.0.1` | Require explicit `--allow-unauthenticated` flag if binding non-loopback without `--auth-secret` | **P1** |
