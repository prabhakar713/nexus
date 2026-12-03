# Code Quality Audit

## 1. Duplicate Logic
- **`vscode-extension/extension.js` (1,444 lines) vs `src/core/fix-history.ts` (555 lines):** `readFixHistoryLocal`, `writeFixHistoryLocal`, `parseFixLocationLocal`, `sliceLinesWithNumbersLocal`, `captureSnippetLocal`, `runGitLocal`, `captureGitDiffLocal`, `readScanBaselineLocal`, `saveScanBaselineLocal`, and `detectExternalFixesLocal` re-implement `src/core/fix-history.ts` inside the VS Code extension.
- **Fragmented Planners & Orchestrators:** 9 overlapping planning/orchestration modules (`src/core/plan.ts`, `src/commands/project-plan.ts`, `src/deps/planner.ts`, `src/intelligence/path-planner.ts`, `src/intelligence/migration-planner.ts`, `src/upgrade/hops.ts`, `src/core/orchestrator.ts`, `src/enterprise/autonomous.ts`, `src/upgrade/engine.ts`).

## 2. Large & Complex Files (`61,529` total lines in `src/`)
- `vscode-extension/extension.js`: `1,444` lines
- `src/upgrade/engine.ts`: `1,424` lines
- `src/api/server.ts`: `1,040` lines in the working tree (`1,027` at `1f7317c` before the uncommitted server patch)
- `src/cli/index.ts`: `907` lines
- `src/api/dashboard.ts`: `754` lines
- `src/core/html-report.ts`: `658` lines
- `src/commands/doctor-v2.ts`: `605` lines
- `src/detect/t38-checks.ts`: `555` lines
- `src/core/fix-history.ts`: `555` lines

## 3. Typing & Error Handling
- `as any`: `0` in `src/`; explicit `: any`: `1` (`src/scanner/index.ts:140`).
- `as unknown as`: `17` occurrences (`src/inventory/readers/exports.ts` [5], `src/core/hashchain.ts:235`, `src/core/audit.ts:120`, etc.).
- `Record<string, unknown>`: `149` occurrences (`src/deps/graph.ts` [10], `src/memory/schema.ts` [8], `src/core/lockfile.ts` [8]).
- Empty/bare `catch {}` blocks: `10+` occurrences (`src/core/fix-history.ts`, `src/detect/t38-config-rules.ts`, `src/detect/config-rules.ts`, `src/detect/type-aware.ts:31`, `src/api/server.ts:1021`).
- Non-atomic `writeFileSync` in `src/plugins/manager.ts:74`, `src/core/runner.ts:459,467`, and `src/core/write-journal.ts:75`.
- Silent no-op in `src/detect/type-aware.ts:44-92`: `NX-R001` and `NX-R006` are filtered into `typeSuppressedSites` but never handled in the AST loop.
- Disconnected `src/plugins/sandbox-runner.ts` (never called by `PluginExtensionHost` in `src/plugins/extension-host.ts`) and legacy shim `src/upgrade/tmp-schemas.ts`.
