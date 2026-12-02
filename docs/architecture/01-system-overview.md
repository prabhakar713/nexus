# 01 — Complete System Overview

**Diagram:** [01-system-architecture.mmd](diagrams/01-system-architecture.mmd)

NEXUS is a deterministic-first Node.js runtime & ecosystem migration platform composed of a Commander CLI, an in-memory `ts-morph` AST detection/codemod engine, a behavioral baseline harness, an HTTP control plane with durable job/worker orchestration, a sandboxed plugin system, optional AI copilot/repair modules, and IDE/browser clients.

---

## 1. End-to-End Architectural Layers

```text
Developer / CI / IDE / Browser
  │
  ├─► CLI (`src/cli/index.ts` + `src/cli/context.ts`)
  ├─► VS Code Extension (`vscode-extension/extension.js` → spawns CLI JSON)
  ├─► Browser Extension (`browser-extension/background.js` → HTTP API)
  └─► HTTP Control Plane (`src/api/server.ts` → `startNexusServer()`)
        │
        ▼
Command Handlers (`src/commands/{doctor,doctor-v2,report,compare,fix,explain,migrate}.ts`)
        │
        ├─► Project Scanner (`src/scanner/index.ts` → `scanProject()`)
        │     └─► File Discovery & Safe Read (`src/core/files.ts`, `src/core/config-read.ts`)
        │
        ├─► Detection Engine (`src/detect/index.ts` → `detectInDir()`, `analyseSourceFile()`)
        │     ├─► Incremental Cache (`src/core/scan-cache.ts` → `FileSystemDetectCache`) [`IMPLEMENTED`]
        │     ├─► AST Parser (`src/core/project.ts` → `newAnalysisProject()` via `ts-morph`)
        │     ├─► Binding & Shadowing (`src/core/binding.ts` → `resolveExpression()`, `findUnproven()`)
        │     └─► Rules & Confidence (`src/detect/{rules,t38-rules,checks,extra,t38-checks,config-rules}.ts`, `src/core/confidence.ts`)
        │
        ├─► Validation Layers
        │     ├─► Inline Binding & Confidence Gate (`src/core/binding.ts`, `src/core/confidence.ts`) [`IMPLEMENTED`]
        │     ├─► Optional Type-Aware Pass (`src/detect/type-aware.ts` → `applyTypeAwarePass()`) [`IMPLEMENTED`]
        │     ├─► Pre-Write Reparse & Range Verification (`src/core/runner.ts` → `verifyOutsideRanges()`, `verifyReparse()`) [`IMPLEMENTED`]
        │     ├─► Runtime Process Verifier (`src/runtime/verifier.ts` → `verifyRuntimeExecution()`) [`IMPLEMENTED`]
        │     └─► Cross-File Post-Detect Suppression Engine [`NOT IMPLEMENTED` / `PROPOSED`]
        │
        ├─► Comparison Engines
        │     ├─► Behavioral Baseline Compare (`src/baseline/compare.ts` → `compareEvidence()`) [`IMPLEMENTED`]
        │     └─► Before/After Report Compare (`src/core/html-report.ts` → `renderCompareHtml()`) [`IMPLEMENTED`]
        │
        ├─► Suggestion & Remediation Engines
        │     ├─► Deterministic KB & Hop Planner (`src/kb/index.ts`, `src/commands/explain.ts`) [`IMPLEMENTED`]
        │     ├─► Deterministic AST Codemod Recipes (`src/recipes/index.ts`, `src/core/runner.ts`, `src/core/apply.ts`) [`IMPLEMENTED`]
        │     └─► Optional AI Copilot & Fix Generator (`src/ai/{provider,copilot,fix-generator,safety,correction-loop}.ts`) [`IMPLEMENTED` opt-in]
        │
        └─► Aggregation, Storage & Output
              ├─► `buildReport()` & `writeReport()` (`src/commands/report.ts`)
              ├─► `renderFullHtml()` & `renderCompareHtml()` (`src/core/html-report.ts`)
              ├─► Atomic Writes (`src/core/safe-write.ts` → `writeAtomic()`, `writeOutputAtomic()`)
              └─► Control-Plane Persistence (`DurableJobQueue`, `WorkerPool`, `runRemoteWorkerOnce()`)
```

---

## 2. Component Inventory Matrix

| Component | Status | Implementing Module(s) | Primary Input | Primary Output | Callers | Dependencies |
|---|---|---|---|---|---|---|
| **CLI Entry & Dispatch** | `IMPLEMENTED` | `src/cli/index.ts`, `src/cli/context.ts`, `src/core/cmd.ts` | `process.argv` | Exit code (`0`/`1`/`2`), JSON/text stdout, chained audit log | Developer, CI, VS Code extension | `commander`, `src/commands/*`, `src/cli/register-*.ts` |
| **File Discovery & Safe Read** | `IMPLEMENTED` | `src/core/files.ts`, `src/core/config-read.ts` | `rootDir`, glob/ignore lists | Sorted relative file paths, `SourceRead` (`text`, `bom`, `bytes`) | `scanProject()`, `detectInDir()`, `runRecipes()`, `runFix()` | `fast-glob`, `node:fs` (`lstatSync`, `O_NOFOLLOW`) |
| **Project Scanner** | `IMPLEMENTED` | `src/scanner/index.ts` | `rootDir` | `ScanReport` (Node pins, frameworks, PM, CI, native hints, suggestions) | `buildReport()`, `planProject()`, `scan` CLI | `src/core/files.ts`, `src/core/config-read.ts` |
| **AST Project & Parser** | `IMPLEMENTED` | `src/core/project.ts` | Relative file path + UTF-8 source text | `ts-morph` `SourceFile` (lib files skipped) | `detectInDir()`, `analyseTree()`, `runFix()` | `ts-morph` |
| **Incremental Scan Cache** | `IMPLEMENTED` | `src/core/scan-cache.ts` | `(fileKey, contentBytes)` | Cached `SourceAnalysis` or `null` | `detectInDir(dir, { cache })` | `node:crypto` (`sha256`), `writeOutputAtomic()` |
| **Detection Engine** | `IMPLEMENTED` | `src/detect/index.ts`, `src/detect/*` | `rootDir`, optional `DetectCache` | `DetectReport` (`findings`, `unproven`, `coverage`, `verdict`) | `buildReport()`, `runRemoteWorkerOnce()`, `detect` CLI, `/api/detect` | `ts-morph`, `src/core/binding.ts`, `src/core/confidence.ts` |
| **Type-Aware Validator** | `IMPLEMENTED` | `src/detect/type-aware.ts` | `projectDir`, `DetectReport` | Filtered/promoted `DetectReport` | Explicit `--type-aware` flows | `ts-morph` + project `tsconfig.json` |
| **Codemod & Edit Verifier** | `IMPLEMENTED` | `src/core/runner.ts`, `src/core/apply.ts` | `rootDir`, `Recipe[]`, `Plan` | `RunResult`, unified patch, or atomic disk writes with journal rollback | `migrate`, `apply`, `run`, `generateIntelligentFix()` | `src/core/safe-write.ts`, `src/core/binding.ts` |
| **Runtime Verifier** | `IMPLEMENTED` | `src/runtime/verifier.ts`, `src/runtime/async-security.ts` | `entryFile`, `nodeBin`, `healthCheck` | `RuntimeVerificationResult` (startup, RSS, heap, p99 event loop delay) | `nexus runtime verify`, `runValidationPipeline()`, VS Code | `node:child_process`, `node:perf_hooks` |
| **Behavioral Baseline Compare** | `IMPLEMENTED` | `src/baseline/compare.ts`, `src/commands/compare.ts` | `oldPath`, `newPath`, `CompareOptions` | `CompareReport` (`same`, `different`, `missing-*`, timing warnings) | `nexus compare` | `src/baseline/schema.ts`, `src/core/confidence.ts` |
| **Report Compare & HTML** | `IMPLEMENTED` | `src/core/html-report.ts`, `src/commands/report.ts` | `before: MigrationReport`, `after: MigrationReport` | Self-contained HTML (`renderFullHtml`, `renderCompareHtml`) | `writeReport()`, `writeCompareReport()` | `fingerprintSourceFindings()`, `redactSecrets()` |
| **KB & Deterministic Suggestions** | `IMPLEMENTED` | `src/kb/index.ts`, `src/commands/explain.ts`, `src/recipes/*` | Rule/error ID, `fromMajor`, `toMajor` | `ExplainResult`, `MigrationPlan`, deterministic AST `TextEdit[]` | `buildReport()`, `explain`, `fix`, `migrate` | Static KB JSON/catalogs |
| **AI Copilot & Repair** | `IMPLEMENTED` (opt-in) | `src/ai/{provider,copilot,fix-generator,safety,correction-loop,knowledge-engine}.ts` | `dir`, question / issue, `AiProvider` | `CopilotResponse`, `IntelligentFixResult`, `SelfCorrectionLoopResult` | `nexus ai-diagnose`, `nexus copilot`, `/api/copilot` | `createAiProvider()` (`'none'` by default) |
| **Control Plane & Worker** | `IMPLEMENTED` | `src/api/server.ts`, `src/control-plane/{job-queue,worker-pool,worker-client,campaigns,scheduler,governance}.ts` | HTTP requests, `--state-dir`, `--server <url>` | Leased jobs, worker heartbeats, SSE events, PR batches | `nexus serve`, `nexus worker`, Browser Extension | `writeOutputAtomic()`, `detectInDir()`, `createMigrationEngine()` |
| **Plugin System** | `IMPLEMENTED` | `src/plugins/{manager,extension-host,sandbox-runner,trust,registry,sdk,resolver}.ts` | `PluginManifest`, `.nexus/plugins.json` | Validated extensions, isolated child-process execution | `nexus plugins`, `/api/plugins` | `zod`, `semver`, `node:child_process` |
| **VS Code & Browser Clients** | `IMPLEMENTED` | `vscode-extension/extension.js`, `browser-extension/*` | Workspace files / HTTP server URL | TreeView findings, inline quick-fixes, popup/context-menu copilot | Developer IDE / Chrome MV3 | `nexus` CLI JSON / `http://127.0.0.1:4310` |
