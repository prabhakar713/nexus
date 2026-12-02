# 03 — Complete Scan Lifecycle

**Diagram:** [03-scan-lifecycle.mmd](diagrams/03-scan-lifecycle.mmd)

This document traces **exactly** what happens internally when a developer runs a NEXUS scan/report command (`nexus report`, `nexus detect`, or `nexus doctor`) from CLI invocation to final output.

---

## 1. Actual Execution Flow (`nexus report --from 18 --to 24 --out ./out`)

```text
Developer executes `nexus report`
  │
  ▼  1. CLI Parse & Audit Pre-Hook (`src/cli/index.ts: main()`)
  │     ├─ program.parseAsync(argv)
  │     └─ hook('preAction') → assertAuditWritable(auditFile) if --audit-log
  │
  ▼  2. Report Orchestration (`src/commands/report.ts: writeReport()`)
  │     ├─ Guard: throws if `isInsideReal(root, outDir)` (refuses writing inside scanned repo)
  │     └─ Calls `buildReport(root, from, to)`
  │
  ▼  3. Knowledge Base Load (`src/kb/index.ts: loadKnowledgeBase()`)
  │     └─ Loads deterministic KB rules, migration hops, and metadata
  │
  ▼  4. Project Environment Scan (`src/scanner/index.ts: scanProject(root)`)
  │     ├─ `readConfigText(package.json)` → parses scripts, deps, `packageManager`
  │     ├─ Globs `.nvmrc`, `.node-version`, `.tool-versions`, `Dockerfile*`, `compose*.yml`, K8s manifests
  │     └─ Detects frameworks, CI workflows, process managers, native hints, generated dirs
  │
  ▼  5. AST & Config Detection (`src/detect/index.ts: detectInDir(root, opts)`)
  │     ├─ `listSourceFiles(root)` + `listUnreadGenerated(root)` + `listMatching(CONFIG_GLOB)`
  │     ├─ Creates single `ts-morph` `Project` (`newAnalysisProject()`, skipLoadingLibFiles: true)
  │     ├─ For each source file:
  │     │    ├─ `readSourceFile(abs)` (rejects symlinks, >2 MiB, non-UTF-8; strips BOM)
  │     │    ├─ `opts.cache?.get(rel, read.bytes)` → if hit, reuse cached `SourceAnalysis`
  │     │    └─ If miss: `project.createSourceFile()` → `analyseSourceFile(sf, rel)`
  │     │         → `opts.cache?.set(...)` → `project.removeSourceFile(sf)`
  │     ├─ For each config file: `analyseConfigText()` + `analyseT38Config()`
  │     └─ Sort findings `(file, line, ruleId)` → `buildCoverage()` → `decideVerdict()`
  │
  ▼  6. Migration Hop Planning (`src/kb/index.ts: planMigration(from, to, kb)`)
  │     └─ Computes applicable rules & recipe roadmap for `from → to`
  │
  ▼  7. AST-Scoped Fingerprinting & Register Construction (`src/commands/report.ts: buildReport()`)
  │     ├─ Creates `ts-morph` `Project` per unique finding file
  │     ├─ `fingerprintSourceFindings(sf, file, findings)` → FNV-1a(`file::ruleId::enclosingScope::seq`)
  │     └─ Maps findings to `MIG-001..MIG-N` `RegisterItem`s + appends `stagesNotRun`
  │
  ▼  8. Output Guard, Secret Redaction & Rendering (`src/commands/report.ts: writeReport()`)
  │     ├─ `assertDetectReadSomething(report.detect)` (guards against empty/unreadable tree)
  │     ├─ Formats `report.json`, `report.md`, `findings.jsonl`, `findings.csv`, `findings.sarif`, `findings.junit.xml`, `full-report.html` (`renderFullHtml()`)
  │     └─ Applies `redactSecrets()` to every output string before writing
  │
  ▼  9. CLI Finalize (`src/cli/index.ts: main() finally`)
        └─ `appendChainedAudit()` if `--audit-log` was configured
```

---

## 2. Step-by-Step Technical Breakdown

| Step | Function & Module | Input Data | Transformation / Action | Error Handling & Continuation | Storage / Cache |
|---|---|---|---|---|---|
| **1. CLI Entry** | `main()` (`src/cli/index.ts`) | `argv: string[]` | Parses flags, initializes `CliContext`, verifies `--audit-log` writability in `preAction` hook | `CommanderError` help/version sets `e.exitCode`; runtime errors print redacted stderr and set `exitCode = 2` | `auditFile` chained JSONL record on `finally` |
| **2. Output Path Guard** | `writeReport()` (`src/commands/report.ts`) | `projectDir`, `outDir` | Resolves realpaths; checks `isInsideReal(root, out)` | Throws `Error` immediately if `outDir` is inside `projectDir` (prevents self-polluting scans) | None |
| **3. Project Scan** | `scanProject()` (`src/scanner/index.ts`) | `rootDir` | Reads root `package.json`, discovers Node pins, frameworks, lockfiles, CI, native hints | Missing/symlink/oversized files recorded in `fileStatus` (`skipped`/`error`) and `warnings`; scan continues | In-memory `ScanReport` |
| **4. File Discovery** | `listSourceFiles()`, `listUnreadGenerated()`, `listMatching()` (`src/core/files.ts`) | `root` | Globs `**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}` ignoring `node_modules`, `dist`, `build`, `coverage`, `.git`, `*.d.ts` | `followSymbolicLinks: false`; deterministic `.sort()` | None |
| **5. Safe File Read** | `readSourceFile()` (`src/core/files.ts`) | `abs` path | Checks symlink (`lstatSync`), size `<= 2 MiB`, valid UTF-8 round-trip, strips UTF-8 BOM | Returns `{ status: 'skipped', reason }` instead of throwing; `detectInDir()` logs to `skipped` & continues | Returns raw `bytes: Buffer` + `text` |
| **6. Cache Lookup** | `opts.cache?.get()` (`src/core/scan-cache.ts`) | `(rel, read.bytes)` | Compares `sha256(bytes)` and `NEXUS_VERSION:RULES.length` | Corrupt cache JSON on startup is silently ignored (treated as cold cache) | In-memory `Map` backed by JSON file on `flush()` |
| **7. AST Analysis** | `analyseSourceFile()` (`src/detect/index.ts`) | `SourceFile`, `rel` | Walks AST descendants for member/call/import-assert rules, runs `extra.ts` + `t38-checks.ts` + `findUnproven()` | Per-file `try/catch` records thrown errors into `detect.errors` and `statuses`; `removeSourceFile(sf)` frees AST | Writes `SourceAnalysis` to `opts.cache?.set()` |
| **8. Config Analysis** | `analyseConfigText()`, `analyseT38Config()` (`src/detect/`) | `rel`, `read.text` | Evaluates regex/JSON/YAML rules on `package.json`, `.nvmrc`, `Dockerfile*`, workflows, `ecosystem.config.*` | Per-file `try/catch` appends to `detect.errors` and continues | None |
| **9. Fingerprinting** | `fingerprintSourceFindings()` (`src/detect/index.ts`) via `buildReport()` | `sf`, `file`, `findings` | Computes `fp-<fnv1aHex(file::ruleId::enclosingScope::seq)>` | Non-source/unreadable files caught silently (`fingerprint` left `undefined`) | Attached to `RegisterItem.fingerprint` |
| **10. Render & Write** | `writeReport()` (`src/commands/report.ts`), `renderFullHtml()` (`src/core/html-report.ts`) | `MigrationReport` | Renders requested formats, applies `redactSecrets()`, RFC 4180 CSV formula escaping, `safeJsonForHtml()` | `assertDetectReadSomething()` fails if 0 source & 0 config files were readable | Writes artifacts to `outDir` |
