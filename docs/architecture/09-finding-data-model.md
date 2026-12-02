# 09 — Finding Data Model

**Diagram:** [17-finding-lifecycle.mmd](diagrams/17-finding-lifecycle.mmd)

## Actual Finding & Register Structures
- **Detection Finding (`src/detect/index.ts`):**
  `interface Finding { file: string; line: number; ruleId: string; severity: Severity; message: string; confidence: Confidence }`
  Created in `analyseSourceFile()` via `push()`, sorted in `detectInDir()` by `(file, line, ruleId)`. Contains zero source-code snippets.
- **Unproven Site (`src/detect/index.ts`):**
  `interface UnprovenSite { file: string; line: number; reason: UnprovenReason }`
- **Report Register Item (`src/commands/report.ts`, `src/core/html-report.ts`):**
  `RegisterItem` assigns sequential IDs (`MIG-001`, `MIG-002`, ...) + `kbId`, `ruleId`, `severity`, `confidence`, `location` (`file:line`).
- **Comparison Identity Limitation:** Because `RegisterItem` uses sequential `MIG-NNN` IDs and `renderCompareHtml()` matches on `ruleId::location`, there is no persistent content/AST fingerprint across line shifts (**PARTIALLY IMPLEMENTED**).
