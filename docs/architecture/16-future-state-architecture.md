# 16 — Proposed Enterprise Future-State Architecture

**Diagram:** [24-future-state-architecture.mmd](diagrams/24-future-state-architecture.mmd)

All core and Phase 1–9 enterprise roadmap increments are now **`IMPLEMENTED`**:
- `SEC-1` auth-by-default (`Host`, `Content-Type`, `allowedRoots`, non-loopback guard)
- `FileSystemDetectCache` + single-pass fingerprinting + `parallelAstRunner()` (`worker_threads`)
- `runRemoteWorkerLoop()` (`nexus worker --loop`) & `dashboard.ts` `activeJobIds` alignment
- `Nexus Visuals` (`src/visuals/`, `nexus visualize`, `POST /api/visualize`, Dashboard **Visuals** tab)
- `createEvidencePack()`, `verifyDifferentialEquivalence()`, `applyInlineSuppressions()`, and `MigrationReport.telemetry` + `/metrics`

---

## Optional Future Enhancements (On Demand Only)

1. **Cross-File Barrel Re-Export Pass (`PROPOSED`):** Track multi-hop `export * from '...'` re-exports in `src/core/binding.ts` if customer monorepos rely heavily on barrel wrappers around deprecated Node APIs.
2. **External OpenTelemetry Exporter (`PROPOSED`):** Forward `MigrationReport.telemetry` and HTTP trace IDs (`X-Correlation-Id`) to an OTLP collector when enterprise APM integration is requested.
