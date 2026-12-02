# 10 — End-to-End Sequence

**Diagram:** [16-end-to-end-sequence.mmd](diagrams/16-end-to-end-sequence.mmd)

This chapter ties together the full synchronous and asynchronous sequence for a developer running `nexus report` followed by `nexus compare-report` (and optionally `nexus fix` / `nexus worker`).

---

## 1. Synchronous & Asynchronous Call Chain

1. **CLI Entry (`src/cli/index.ts`):** `main(argv)` parses options (`--from`, `--to`, `--out`, `--format`, `--audit-log`, `--quiet`), runs `preAction` hook (`assertAuditWritable`), and dispatches to `writeReport(dir, from, to, outDir, format)`.
2. **Output Guard & KB (`src/commands/report.ts`):** Validates `!isInsideReal(root, out)` and calls `buildReport(root, from, to)` → `loadKnowledgeBase()`.
3. **Project Scan (`src/scanner/index.ts`):** `await scanProject(root)` reads `package.json` (`readConfigText`) and globs Node pins, lockfiles, CI configs, and native hints.
4. **File Discovery & Cache-Backed Detection (`src/detect/index.ts`, `src/core/files.ts`, `src/core/scan-cache.ts`):**
   - `await listSourceFiles(root)`, `await listUnreadGenerated(root)`, `await listMatching(root, CONFIG_GLOB)`.
   - `readSourceFile(abs)` enforces symlink, 2 MiB, and UTF-8 checks.
   - `opts.cache?.get(rel, read.bytes)` returns cached `SourceAnalysis` on SHA-256 + `NEXUS_VERSION:RULES.length` match; on miss, `newAnalysisProject()` creates `SourceFile`, runs `analyseSourceFile()`, updates `opts.cache?.set()`, and calls `project.removeSourceFile(sf)`.
   - Config files run `analyseConfigText()` and `analyseT38Config()`.
   - `buildCoverage()` and `decideVerdict()` finalize `DetectReport`.
5. **Planning, Fingerprinting & Output (`src/commands/report.ts`, `src/core/html-report.ts`):**
   - `planMigration(from, to, kb)` builds migration roadmap.
   - `fingerprintSourceFindings()` generates AST-scope `fp-*` hashes for `RegisterItem.fingerprint`.
   - `assertDetectReadSomething()` verifies non-empty readable input.
   - `redactSecrets()` sanitizes all rendered JSON/MD/CSV/SARIF/JUnit/HTML outputs before writing to `outDir`.
6. **Comparison (`nexus compare-report`):**
   - `writeCompareReport(beforeJson, afterJson, outDir)` loads two `MigrationReport` JSONs, runs `renderCompareHtml(before, after)` (matching `ruleId::location` then `fingerprint` for `'moved'`), redacts, and writes `compare-report.html`.
7. **Audit Finalization (`src/cli/index.ts`):** `finally` block appends chained record via `appendChainedAudit()` if `--audit-log` is enabled.
