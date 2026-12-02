# 15 — Architecture Gap Analysis

**Diagram:** [18-error-handling-recovery.mmd](diagrams/18-error-handling-recovery.mmd)

This table tracks **resolved upgrades** (verified in the current codebase) and **remaining gaps** relative to enterprise-scale developer tooling.

| Area | Current Implementation | Status / Problem | Proposed Improvement | Priority |
|---|---|---|---|---|
| **Finding Fingerprinting & Moved-Line Diff** | `fingerprintSourceFindings()` (`src/detect/index.ts`), single-pass `includeFingerprints`, `'moved'` matching in `renderCompareHtml()` | **Resolved (`IMPLEMENTED`)** for intra-file/same-scope line shifts | Optional normalized AST subtree hash for cross-file move detection | **P3** |
| **AST Scan Caching** | `FileSystemDetectCache` (`src/core/scan-cache.ts`) + single-pass fingerprinting in `buildReport()` | **Resolved (`IMPLEMENTED`)** | — | — |
| **Parallel In-Process AST Parsing** | `parallelAstRunner()` (`src/core/ast-pool.ts`, `src/core/ast-worker.ts`) via `detectInDir(..., { batchRunner })` | **Resolved (`IMPLEMENTED`)** (opt-in `worker_threads` pool) | Enable automatically above a file-count threshold in `buildReport()` | **P3** |
| **Distributed Workers & Dashboard** | `runRemoteWorkerOnce()` & `runRemoteWorkerLoop()` (`nexus worker --loop`), `dashboard.ts` `activeJobIds` / `maxConcurrency` | **Resolved (`IMPLEMENTED`)** | — | — |
| **Auth Guard Default in `serve`** | `startNexusServer()` auto-generates per-run Bearer token, enforces `Host`, `Content-Type`, `allowedRoots`, and blocks non-loopback without `authSecret` | **Resolved (`IMPLEMENTED`)** | — | — |
| **MV3 Browser Extension** | `browser-extension/manifest.json` includes `icons/icon-{16,48,128}.png` & `optional_host_permissions` | **Resolved (`IMPLEMENTED`)** | Add runtime permission prompt UI in `options.js` for non-localhost `https://` | **P3** |
| **Cross-File Validation & Suppressions** | Inline `binding.ts` + `applyTypeAwarePass()` + `verifyDifferentialEquivalence()` + `applyInlineSuppressions()` (`src/core/suppression.ts`) | **Resolved (`IMPLEMENTED`)** for audited `// nexus-ignore <ruleId> -- <reason>` suppressions; cross-file barrel re-export tracking remains optional | Add deterministic cross-file barrel re-export pass | **P3** |
| **Observability & Diagnostics** | Prometheus `/metrics` (`nexus_scans_total`, `nexus_last_scan_duration_ms`), `MigrationReport.telemetry`, SSE `/api/events`, chained `--audit-log`, `createEvidencePack()` | **Resolved (`IMPLEMENTED`)** for stage timings & scan metrics | Optional external OpenTelemetry span exporter | **P3** |
