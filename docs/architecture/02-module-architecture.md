# 02 — Module Architecture & Dependencies

**Diagram:** [02-module-dependencies.mmd](diagrams/02-module-dependencies.mmd)

NEXUS is organized into strict domain directories under `nexus/src/`. Lower-level `core/` utilities have zero upward dependencies on `commands/`, `cli/`, or `api/`, enabling deterministic reuse across CLI, HTTP server, remote workers, and tests.

---

## 1. Layering & Ownership

| Layer | Directory | Responsibility | Depends On |
|---|---|---|---|
| **Entrypoints** | `src/cli/` | Commander wiring (`index.ts`), `CliContext` seam (`context.ts`), 30 modular `register-*.ts` command binders | `commands/`, `control-plane/`, `api/`, `core/cmd.ts` |
| **Command Orchestrators** | `src/commands/` | High-level workflows: `doctor.ts`, `doctor-v2.ts`, `report.ts`, `compare.ts`, `explain.ts`, `fix.ts`, `migrate.ts`, `deps.ts` | `scanner/`, `detect/`, `kb/`, `baseline/`, `core/` |
| **Control Plane & HTTP** | `src/api/`, `src/control-plane/`, `src/portfolio/`, `src/intelligence/` | HTTP server (`server.ts`), dashboard (`dashboard.ts`), `DurableJobQueue`, `WorkerPool`, `runRemoteWorkerOnce()`, RBAC/HMAC auth (`governance.ts`), wave `scheduler.ts`, PR batching (`git-pr.ts`) | `core/safe-write.ts`, `detect/`, `plugins/`, `ai/` |
| **Analysis & Codemod Engines** | `src/scanner/`, `src/detect/`, `src/recipes/`, `src/baseline/`, `src/runtime/` | `scanProject()`, `detectInDir()`, `analyseSourceFile()`, `fingerprintSourceFindings()`, `RECIPES`, `compareEvidence()`, `verifyRuntimeExecution()` | `core/`, `kb/`, `ts-morph`, `fast-glob`, `zod` |
| **AI & Knowledge (Opt-In)** | `src/ai/`, `src/kb/` | `createAiProvider()` (defaults to `'none'`), `sanitizeUntrustedInput()`, `generateIntelligentFix()`, `askMigrationCopilot()`, `runSelfCorrectionLoop()`, `MigrationKnowledgeEngine` | `kb/`, `recipes/`, `core/runner.ts`, `core/safe-write.ts` |
| **Extensibility** | `src/plugins/` | `PluginManager`, `PluginExtensionHost`, `runPluginModuleIsolated()`, `LocalPluginRegistry`, `trust.ts`, `sdk.ts` | `zod`, `semver`, `node:child_process` |
| **Foundational Core** | `src/core/` | `files.ts`, `config-read.ts`, `project.ts`, `binding.ts`, `confidence.ts`, `scan-cache.ts`, `html-report.ts`, `safe-write.ts`, `runner.ts`, `apply.ts`, `cmd.ts` | Node built-ins (`fs`, `crypto`, `path`), `ts-morph`, `fast-glob` |

---

## 2. Critical Cross-Module Contracts

- **`CliContext` (`src/core/cmd.ts` & `src/cli/context.ts`):** Decouples CLI command handlers from `process.exit()`. Handlers return `CommandResult` (`{ exitCode: 0 | 1 | 2, stdout?, stdoutText?, stderr?, summary? }`), and `makeCliContext()` handles secret redaction, `--quiet` suppression of `note()`, error routing, and audit-summary propagation.
- **`DetectCache` (`src/detect/index.ts` ↔ `src/core/scan-cache.ts`):** `detectInDir()` accepts an abstract `DetectCache` interface (`get(fileKey, contentBytes)`, `set(fileKey, contentBytes, value)`), keeping `src/detect/` decoupled from disk storage while `FileSystemDetectCache` provides SHA-256 + `NEXUS_VERSION:RULES.length` persistence.
- **Finding Identity Seam (`src/detect/index.ts` ↔ `src/commands/report.ts` ↔ `src/core/html-report.ts`):** `Finding` preserves its minimal 6-field contract (`file`, `line`, `ruleId`, `severity`, `message`, `confidence`), while `buildReport()` enriches `RegisterItem` with an optional `fingerprint` computed by `fingerprintSourceFindings()`. `renderCompareHtml()` consumes `fingerprint` when available and gracefully falls back to `ruleId::location` when absent.
- **Fail-Closed AI Boundary (`src/ai/provider.ts`):** Every AI entry point defaults to `createAiProvider({ kind: 'none' })` (`available: false`), ensuring offline deterministic behavior unless an explicit provider + credentials env var are supplied.
