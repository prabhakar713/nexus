# 07 — Comparison Engine

**Diagrams:** [11-comparison-engine.mmd](diagrams/11-comparison-engine.mmd) · [12-baseline-management.mmd](diagrams/12-baseline-management.mmd) · [13-finding-matching-algorithm.mmd](diagrams/13-finding-matching-algorithm.mmd)

NEXUS has **two** distinct comparison engines:
1. **Behavioral Baseline Comparison (`nexus compare` — `IMPLEMENTED` in `src/baseline/compare.ts`):**
   - `compareEvidence(oldPath, newPath, opts)` matches HTTP/scenario replay results (`ScenarioResult`) by `scenario.id`.
   - Compares HTTP `status`, header names (excluding `DEFAULT_IGNORED_HEADERS`: `x-request-id`, `date`, `content-length`, `etag`, `last-modified`, `set-cookie`), `bodyHash`, and timing ratios (`DEFAULT_TIMING_RATIO = 2`, `DEFAULT_TIMING_MIN_MS = 50`).
   - Classifies each scenario as `'same' | 'different' | 'missing-new' | 'missing-old' | 'missing-both' | 'unknown-scenario'`.
2. **Before/After Migration Report Comparison (`nexus compare-report` — `IMPLEMENTED` in `src/core/html-report.ts`):**
   - `renderCompareHtml(before, after)` indexes `RegisterItem` entries by `keyOf = (r) => `${r.ruleId}::${r.location}`` (`ruleId::file:line`).
   - Classifies each entry as `'resolved' | 'net-new' | 'unchanged'`.
   - **Known Limitation:** Matching relies on `file:line`; if lines shift above a finding, it is reported as `resolved` + `net-new` rather than `moved` (AST structural fingerprinting is **NOT IMPLEMENTED** / **PROPOSED**).
