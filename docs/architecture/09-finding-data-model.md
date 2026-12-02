# 09 — Finding Data Model & Lifecycle

**Diagram:** [17-finding-lifecycle.mmd](diagrams/17-finding-lifecycle.mmd)

NEXUS transforms a detected issue across **four distinct TypeScript data contracts** as it moves from AST detection to report serialization and before/after comparison.

---

## 1. Stage-by-Stage Data Structures

### Stage 1: Raw AST/Config Detection (`Finding` in `src/detect/index.ts`)
```ts
export interface Finding {
  file: string;
  line: number;
  ruleId: string;
  severity: Severity;     // 'must-fix' | 'requires-testing' | 'verify' | 'recommended'
  message: string;
  confidence: Confidence; // 'SAFE' | 'REVIEW' | 'UNPROVEN'
}
```
- **Created in:** `analyseSourceFile()` (`src/detect/index.ts`), `runExtraDetectors()`, `runT38Detectors()`, `analyseConfigText()`, `analyseT38Config()`.
- **Modified in:** Optional `applyTypeAwarePass()` (`src/detect/type-aware.ts`) may suppress or promote `confidence`; otherwise treated as immutable value objects and sorted by `(file, line, ruleId)`.
- **Cached in:** `SourceAnalysis = { findings: Finding[]; unproven: UnprovenSite[] }` inside `FileSystemDetectCache` (`src/core/scan-cache.ts`).

### Stage 2: Enriched Report Register (`RegisterItem` in `src/commands/report.ts`)
```ts
export interface RegisterItem {
  id: string;            // Sequential 'MIG-001', 'MIG-002', ...
  kbId: string | null;   // Mapped Knowledge Base entry ID
  ruleId: string;
  severity: Severity;
  confidence: Confidence;
  location: string;      // `${f.file}:${f.line}`
  fingerprint?: string;  // 'fp-' + fnv1aHex(`${file}::${ruleId}::${enclosingScope}::${seq}`)
  status: 'open';
  owner: null;
  evidence: string;      // Redacted rule message
}
```
- **Created in:** `buildReport()` (`src/commands/report.ts`), which attaches `fingerprint` via `fingerprintSourceFindings()` without breaking the 6-key `Finding` contract.
- **Serialized as:** `report.json`, `report.md`, `findings.jsonl` (`FINDINGS_COLUMNS`), `findings.csv` (with formula-injection apostrophe prefix), `findings.sarif`, `findings.junit.xml`, and `full-report.html` (`renderFullHtml()`).

### Stage 3: Before/After Report Diff (`CompareEntry` in `src/core/html-report.ts`)
```ts
export interface CompareEntry {
  status: 'resolved' | 'net-new' | 'unchanged' | 'moved';
  ruleId: string;
  kbId: string;
  severity: string;
  confidence: string;
  location: string;      // `${before.location} → ${after.location}` when status === 'moved'
}
```
- **Identity across scans:** Maintained first by `${ruleId}::${location}` (`unchanged`), then by `RegisterItem.fingerprint` (`moved`).

### Stage 4: Behavioral Baseline Diff (`CompareEntry` in `src/baseline/compare.ts`)
```ts
export interface CompareEntry {
  id: string;            // Scenario ID from scenarios.json
  result: 'same' | 'different' | 'missing-new' | 'missing-old' | 'missing-both' | 'unknown-scenario';
  differences?: Array<'body' | 'headers' | 'status'>;
  status?: { old: number; new: number };
  headersAdded?: string[];
  headersRemoved?: string[];
  timing?: { oldMs: number; newMs: number; ratio: number | null; warn: boolean };
}
```
