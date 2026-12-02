# 15 — Architecture Gap Analysis

**Diagram:** [18-error-handling-recovery.mmd](diagrams/18-error-handling-recovery.mmd)

| Area | Current Implementation | Problem | Proposed Improvement | Priority |
|---|---|---|---|---|
| **Finding Fingerprinting** | `renderCompareHtml()` matches on `ruleId::file:line` (`src/core/html-report.ts`) | Line shifts above a finding report it as `resolved` + `net-new` | Add AST-normalized content fingerprint per finding | **P1** |
| **AST Scan Caching** | Re-parses all files on every `detectInDir()` run | Slower repeated scans on large monorepos | Content-hash (`sha256`) per-file result cache in `.nexus-cache/` | **P2** |
| **Parallel AST Parsing** | Sequential `for (const rel of files)` loop in `detectInDir()` | Single-core CPU utilization during large scans | Optional `worker_threads` pool sharded by file | **P2** |
| **Post-Detect Validation** | Inline binding/type-aware confidence checks only | No separate post-detect cross-file suppression/validation pass | Add optional cross-file symbol/suppression validator | **P3** |
| **Distributed Workers** | HTTP register/lease/heartbeat endpoints exist, execution is external/in-process | No built-in remote worker daemon binary | Add `nexus worker --server <url>` daemon command | **P2** |
| **Browser Extension** | MV3 client works on `127.0.0.1`/`localhost` | Missing `icons` & `optional_host_permissions` for remote HTTPS | Add icon PNGs and optional HTTPS host permissions | **P3** |
