# 16 — Proposed Enterprise Future-State Architecture

**Diagram:** [24-future-state-architecture.mmd](diagrams/24-future-state-architecture.mmd)

Building directly on NEXUS's implemented deterministic core (`detectInDir`, `FileSystemDetectCache`, `fingerprintSourceFindings`, `runRecipes`, `DurableJobQueue`, `runRemoteWorkerOnce`), the target enterprise architecture prioritizes **high-leverage, non-over-engineered** increments:

---

## Phased Evolution Roadmap (Ordered by Developer Impact)

### Phase A — Cold-Scan Throughput & Security Hardening (Highest ROI)
1. **In-Process `worker_threads` AST Pool (`PROPOSED`):** Partition `listSourceFiles()` chunks across `os.cpus().length - 1` workers on cold `FileSystemDetectCache` misses, merging sorted `SourceAnalysis` results deterministically.
2. **Single-Pass Fingerprinting (`PROPOSED`):** Compute `fingerprintSourceFindings()` inside `detectInDir()` (or store alongside `SourceAnalysis` in `FileSystemDetectCache`) to eliminate `buildReport()`'s second `ts-morph` pass.
3. **Non-Loopback Auth Enforcement (`PROPOSED`):** Refuse binding `startNexusServer()` to non-loopback interfaces without `authSecret` unless explicitly overridden.

### Phase B — Validation Depth & Worker Ergonomics
4. **Post-Detect Cross-File & Suppression Validator (`PROPOSED`):** Add a deterministic stage after `detectInDir()` that resolves barrel re-exports and honors audited `// nexus-ignore <ruleId> -- <reason>` comments with expiration/audit metadata.
5. **Continuous `nexus worker --loop` Daemon & Dashboard Fix (`PROPOSED`):** Wrap `runRemoteWorkerOnce()` in a graceful `SIGTERM`-aware polling loop with backoff, and align `dashboard.ts` with `WorkerRegistration.activeJobIds` / `maxConcurrency`.

### Phase C — Observability & Explainable Hybrid Suggestions
6. **Structured Stage Telemetry (`PROPOSED`):** Record per-stage durations (`scan`, `cacheHitRate`, `astParse`, `detect`, `validate`, `fingerprint`, `render`) in `MigrationReport` and Prometheus `/metrics`.
7. **Deterministic-First + Verified AI Escalation (`IMPLEMENTED` foundation, `PROPOSED` UI polish):** Surface `generateIntelligentFix()`'s `deterministic-auto` vs. `ai-proposed` provenance and `validateTransformation()` pass/fail badges directly in VS Code and `full-report.html`.
