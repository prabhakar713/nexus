# 01 — System Overview

**Diagram:** [01-system-architecture.mmd](diagrams/01-system-architecture.mmd)

## Implemented Component Map
| Component | Module | Input | Output | Status |
|---|---|---|---|---|
| **CLI Entry** | `src/cli/index.ts`, `register-*.ts` | CLI args & flags | JSON / HTML / exit `0\|1\|2` | **IMPLEMENTED** |
| **SDK / API** | `src/api/index.ts` (`MigrationEngine`) | `MigrationEngineOptions` | `EngineAnalyzeResult`, `RunReport` | **IMPLEMENTED** |
| **HTTP Control Plane & Web Dashboard** | `src/api/server.ts`, `dashboard.ts` | HTTP JSON + Bearer HMAC + `x-nexus-org` | JSON, SSE, 6-tab HTML | **IMPLEMENTED** |
| **Scanner** | `src/scanner/index.ts` (`scanProject`) | Project root dir | `ScanReport` | **IMPLEMENTED** |
| **Detection Engine** | `src/detect/index.ts` (`detectInDir`) | Project root dir | `DetectReport` (`findings[]`, `unproven[]`) | **IMPLEMENTED** |
| **Recipe Runner** | `src/core/runner.ts` (`runRecipes`) | Dir + recipe IDs + `RunOptions` | `RunReport` (dry-run or `--write`) | **IMPLEMENTED** |
| **Validation** | `src/healing/validator.ts`, `validation-pipeline.ts` | Before/after text or project dir | `ValidationCheckResult`, `MigrationValidationPipelineReport` | **IMPLEMENTED** |
| **Comparison** | `src/baseline/compare.ts`, `src/core/html-report.ts` | Two `ScenarioResult` or `MigrationReport` JSONs | `CompareReport`, `renderCompareHtml()` | **IMPLEMENTED** |
| **Suggestion Engine** | `src/commands/suggest.ts`, `src/ai/fix-generator.ts` | Project dir + `SUGGESTIONS` / `AiProvider` | `SuggestReport`, `IntelligentFixResult` | **IMPLEMENTED** |
| **IDE & Browser Extensions** | `vscode-extension/extension.js`, `browser-extension/` | Workspace / HTTP API | Diagnostics, Webview, Popup | **IMPLEMENTED** |
