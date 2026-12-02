# NEXUS Deep Architecture Blueprint

**Target Audience:** Staff Engineers, Principal Engineers, System Architects  
**Verification Basis:** Direct source-code audit of `src/`, `vscode-extension/`, and `browser-extension/` in `/Users/BOSS/Downloads/NBD-X/nexus`  
**Status Taxonomy:** Every capability in this blueprint is explicitly tagged as **`IMPLEMENTED`**, **`PARTIALLY IMPLEMENTED`**, **`NOT IMPLEMENTED`**, or **`PROPOSED`**.

---

## Key Architectural Truths (Code-Verified)

1. **Standard scans (`nexus doctor`, `nexus detect`, `nexus report`) are 100% deterministic and offline.** They use `fast-glob`, `ts-morph` AST parsing (`newAnalysisProject()`), binding/shadowing resolution (`resolveExpression()`), regex/YAML/JSON config analyzers, and Knowledge Base (`loadKnowledgeBase()`) tables. They **never** invoke any AI/LLM provider.
2. **Comparison has two independent engines:**
   - **Behavioral Baseline Comparison (`src/baseline/compare.ts`):** Matches HTTP/scenario replay evidence by `scenario.id`, comparing status, filtered header names, `bodySha256`, and timing ratios.
   - **Migration Report Comparison (`src/core/html-report.ts`):** `renderCompareHtml()` matches `RegisterItem` entries first by `${ruleId}::${location}` (`unchanged`), then by AST-scoped `fingerprint` (`moved` across line shifts, `before → after`), and classifies remaining entries as `resolved` or `net-new`.
3. **Incremental AST Detection Cache is implemented (`src/core/scan-cache.ts`):** `FileSystemDetectCache` keys per-file `SourceAnalysis` by `(fileKey, sha256(bytes), NEXUS_VERSION, RULES.length)` and persists atomically via `writeOutputAtomic()`.
4. **Validation is primarily inline + pre-write verification, with optional runtime/type-aware passes:** Binding/shadowing checks run inline during `analyseSourceFile()`; `applyTypeAwarePass()` (`src/detect/type-aware.ts`) is an optional `tsconfig.json` pass; `runRecipes()` (`src/core/runner.ts`) enforces `verifyOutsideRanges()` + `verifyReparse()` before atomic disk writes; `verifyRuntimeExecution()` (`src/runtime/verifier.ts`) validates live Node process execution. A standalone cross-file post-detect suppression engine is **`NOT IMPLEMENTED`**.
5. **Distributed Worker Execution (`src/control-plane/worker-client.ts`) is implemented:** `nexus worker --server <url>` executes `runRemoteWorkerOnce()` against `/api/workers/{register,lease,heartbeat,complete,fail}` backed by `DurableJobQueue` and `WorkerPool`.

---

## Documentation Index

| # | Document | Focus | Linked Diagrams |
|---|---|---|---|
| 01 | [System Overview](01-system-overview.md) | Complete component inventory, responsibilities, callers/dependents | [01-system-architecture.mmd](diagrams/01-system-architecture.mmd) |
| 02 | [Module Architecture](02-module-architecture.md) | Internal module graph across `cli/`, `scanner/`, `detect/`, `recipes/`, `baseline/`, `ai/`, `control-plane/`, `plugins/` | [02-module-dependencies.mmd](diagrams/02-module-dependencies.mmd) |
| 03 | [Scan Lifecycle](03-scan-lifecycle.md) | Step-by-step execution flow from CLI invocation to report output | [03-scan-lifecycle.mmd](diagrams/03-scan-lifecycle.mmd) |
| 04 | [Scanner Engine](04-scanner-engine.md) | Directory discovery, glob/ignore rules, 2 MiB & UTF-8 guards, `ts-morph` lifecycle | [04-scanner-architecture.mmd](diagrams/04-scanner-architecture.mmd), [05-file-discovery-filtering.mmd](diagrams/05-file-discovery-filtering.mmd), [06-source-parsing.mmd](diagrams/06-source-parsing.mmd) |
| 05 | [Detection Engine](05-detection-engine.md) | AST member/call rules, `extra.ts`, `t38-checks.ts`, config rules, `fingerprintSourceFindings()`, real finding trace | [07-detection-engine.mmd](diagrams/07-detection-engine.mmd), [08-detection-rule-execution.mmd](diagrams/08-detection-rule-execution.mmd) |
| 06 | [Validation Engine](06-validation-engine.md) | Inline binding checks, `applyTypeAwarePass()`, `verifyOutsideRanges`/`verifyReparse`, runtime verifier, AI safety | [09-validation-engine.mmd](diagrams/09-validation-engine.mmd), [10-false-positive-filtering.mmd](diagrams/10-false-positive-filtering.mmd) |
| 07 | [Comparison Engine](07-comparison-engine.md) | `compareEvidence()` (behavioral) & `renderCompareHtml()` (fingerprint + moved-line report diff) | [11-comparison-engine.mmd](diagrams/11-comparison-engine.mmd), [12-baseline-management.mmd](diagrams/12-baseline-management.mmd), [13-finding-matching-algorithm.mmd](diagrams/13-finding-matching-algorithm.mmd) |
| 08 | [Suggestion Engine](08-suggestion-engine.md) | Rule/KB templates, deterministic AST recipes, optional `createAiProvider()` + `generateIntelligentFix()` | [14-suggestion-engine.mmd](diagrams/14-suggestion-engine.mmd), [15-rule-vs-ai-suggestion.mmd](diagrams/15-rule-vs-ai-suggestion.mmd) |
| 09 | [Finding Data Model](09-finding-data-model.md) | `Finding` → `RegisterItem` → `CompareEntry` lifecycle, serialization, immutability | [17-finding-lifecycle.mmd](diagrams/17-finding-lifecycle.mmd) |
| 10 | [End-to-End Sequence](10-end-to-end-sequence.md) | Full sequence across CLI, Scanner, Cache, Detection, Validation, Baseline/Compare, Suggestions, Report | [16-end-to-end-sequence.mmd](diagrams/16-end-to-end-sequence.mmd) |
| 11 | [Storage and Caching](11-storage-and-caching.md) | `writeOutputAtomic()`, `FileSystemDetectCache`, control-plane `--state-dir` stores | [19-storage-and-caching.mmd](diagrams/19-storage-and-caching.mmd) |
| 12 | [CLI and Extensions](12-cli-and-extension.md) | Commander CLI + `CliContext`, VS Code Extension, MV3 Browser Extension, Plugin Host/SDK | [20-cli-vscode-integration.mmd](diagrams/20-cli-vscode-integration.mmd), [21-plugin-architecture.mmd](diagrams/21-plugin-architecture.mmd) |
| 13 | [Security and Trust](13-security-and-trust.md) | Secret redaction, prompt-injection neutralization, plugin sandbox/HMAC, RBAC/JWT, CSP & XSS guards | [22-security-trust-boundaries.mmd](diagrams/22-security-trust-boundaries.mmd) |
| 14 | [Performance](14-performance.md) | AST memory bounding, `FileSystemDetectCache`, remote worker scaling, CPU bottlenecks | [23-performance-concurrency.mmd](diagrams/23-performance-concurrency.mmd) |
| 15 | [Architecture Gaps](15-architecture-gaps.md) | Updated production-readiness gap table (resolved P1–P3 upgrades vs. remaining gaps) | [18-error-handling-recovery.mmd](diagrams/18-error-handling-recovery.mmd) |
| 16 | [Future-State Architecture](16-future-state-architecture.md) | Phased enterprise evolution (parallel `worker_threads`, cross-file suppression, OTel) | [24-future-state-architecture.mmd](diagrams/24-future-state-architecture.mmd) |

---

## Editable Diagram Directory (`docs/architecture/diagrams/`)

All 24 diagrams are stored as standalone `.mmd` Mermaid sources in [diagrams/](diagrams/) so they can be edited, diffed, and rendered independently.
