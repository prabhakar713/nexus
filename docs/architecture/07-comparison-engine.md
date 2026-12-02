# 07 — Comparison Engine

**Diagrams:** [11-comparison-engine.mmd](diagrams/11-comparison-engine.mmd) · [12-baseline-management.mmd](diagrams/12-baseline-management.mmd) · [13-finding-matching-algorithm.mmd](diagrams/13-finding-matching-algorithm.mmd)

NEXUS implements **two** distinct comparison engines for different stages of a migration:

---

## 1. Before/After Migration Report Comparison (`nexus compare-report` — `IMPLEMENTED`)

**Modules:** `src/core/html-report.ts` (`renderCompareHtml()`), `src/commands/report.ts` (`writeCompareReport()`, `buildReport()`), `src/detect/index.ts` (`fingerprintSourceFindings()`).

### Matching Algorithm (`renderCompareHtml(before, after)`)

1. **Primary Exact Key Pass:**
   - Keys every `RegisterItem` by `keyOf(r) = ${r.ruleId}::${r.location}` (where `location` is `file:line`).
   - Items present in both `before.register` and `after.register` with identical `ruleId::location` are emitted as `status: 'unchanged'`.
   - Non-matching items are placed into `unmatchedBefore` and `unmatchedAfter`.
2. **Secondary AST Fingerprint Pass (Moved-Line Detection):**
   - `buildReport()` populates `RegisterItem.fingerprint` using `fingerprintSourceFindings(sf, file, findings)`, which hashes `file::ruleId::enclosingScopeName::perScopeSequence` via FNV-1a (`fp-<hex>`).
   - `renderCompareHtml()` indexes `unmatchedAfter` by `a.fingerprint` (`afterByFp`, first occurrence wins).
   - For each `b` in `unmatchedBefore`, if `b.fingerprint` matches an entry in `afterByFp`, the pair is consumed and emitted as `status: 'moved'` with `location: "${b.location} → ${fpMatch.item.location}"`.
3. **Residual Classification:**
   - Remaining `unmatchedBefore` entries → `status: 'resolved'`.
   - Remaining `unmatchedAfter` entries → `status: 'net-new'`.

### Known Edge Cases
- Moving a finding across **different files** or renaming its **enclosing function/class** changes `file` or `enclosingScopeName`, so it is still classified as `resolved` + `net-new` rather than `moved`.
- Duplicate findings of the same `ruleId` inside the same scope are disambiguated by 1-based sequence index (`seq`).

---

## 2. Behavioral Baseline Comparison (`nexus compare` — `IMPLEMENTED`)

**Modules:** `src/baseline/compare.ts` (`compareEvidence()`), `src/baseline/record.ts` (`recordBaseline()`), `src/baseline/schema.ts`, `src/commands/compare.ts` (`runCompare()`).

### Baseline Lifecycle (Create, Store, Load, Update)
- **Init & Record (`recordBaseline()`):** Writes immutable numbered evidence files (`TR-NNN.json`, `CT-NNN.json`), `coverage.json`, `scenarios-signoff.json` (enforcing `approver !== actor` separation of duties + canonical SHA-256 of `scenarios.json`), and `runs/<old|new>/scenario-results.json` using `{ flag: 'wx' }` (never overwrites) and `egressCheck()`.
- **Validation (`src/baseline/schema.ts`):** All JSON schemas are strict Zod `.strict()` objects enforcing `FORBIDDEN_KEYS` (`env`, `headerValues`, `body`, `bodyText`, `token`, `password`, `secret`, `authorization`, `cookie`, `url`) and `MAX_EVIDENCE_FILE_BYTES = 5 MiB`.

### Behavioral Comparison Algorithm (`compareEvidence(oldPath, newPath, opts)`)
1. Validates `expectNew` (default `24`), `timingRatio` (`DEFAULT_TIMING_RATIO = 2`), `timingMinMs` (`DEFAULT_TIMING_MIN_MS = 50`), and `ignoreHeaders` (`DEFAULT_IGNORED_HEADERS`: `x-request-id`, `date`, `content-length`, `etag`, `last-modified`, `set-cookie`).
2. Verifies `oldRes.service === newRes.service` (`SERVICE_MISMATCH`) and `oldRes.runtime.nodeMajor !== newRes.runtime.nodeMajor && newRes.runtime.nodeMajor === expectNew` (`RUNTIME_MISMATCH`).
3. Iterates sorted union of scenario IDs and classifies each as `'same' | 'different' | 'missing-new' | 'missing-old' | 'missing-both' | 'unknown-scenario'`.
4. Diffs `bodySha256`, filtered header names (`headersAdded`, `headersRemoved`), HTTP `status`, and timing warnings (`newMs - oldMs >= minMs && (ratio === null || ratio > ratioLimit)` — timing warnings never alter `result` or `verdict`).
5. Computes verdict via `decideVerdict({ resolvedFindings: summary.different, unproven: missingOld + missingNew + missingBoth + unknown, skipped: 0, errored: 0 })`.
