# 16 — Proposed Enterprise Future-State Architecture

**Diagram:** [24-future-state-architecture.mmd](diagrams/24-future-state-architecture.mmd)

With Phases 1–7 complete (`SEC-1` auth-by-default, `FileSystemDetectCache`, single-pass fingerprinting, `parallelAstRunner()`, `runRemoteWorkerLoop()`, `Nexus Visuals` Mermaid/DOT/SVG, `createEvidencePack()`, and `verifyDifferentialEquivalence()`), the remaining enterprise roadmap focuses on two targeted enhancements:

---

## Remaining High-ROI Increments

1. **Post-Detect Cross-File & Suppression Validator (`PROPOSED`):** Add a deterministic stage after `detectInDir()` that resolves barrel re-exports and honors audited `// nexus-ignore <ruleId> -- <reason>` comments with expiration/audit metadata.
2. **Structured Stage Telemetry (`PROPOSED`):** Record per-stage durations (`scan`, `cacheHitRate`, `astParse`, `detect`, `validate`, `fingerprint`, `render`) in `MigrationReport` and Prometheus `/metrics`.
3. **Interactive Dashboard Graph Viewer (`PROPOSED` — Option B):** Upgrade `src/api/dashboard.ts` to render interactive pan/zoom/filter views over `DiagramModel` (`src/visuals/schema.ts`) offline.
