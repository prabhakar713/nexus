# Changelog

All notable changes to `enbd-nexus` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.2.0] - 2026-11-29

### Added
- **Continuous Ecosystem Intelligence (`src/intelligence/`, `src/api/`)**: Added Knowledge Freshness & Staleness Engine (`freshness.ts`), Compatibility Watchlists with SHA-256 alert deduplication (`watchlist.ts`), 12-category secret-redacted Migration Failure Intelligence (`failure-intelligence.ts`), Recipe Health Monitor (`recipe-health.ts`), `/api/intelligence/{freshness,watchlist,failures,recipe-health}` endpoints, and Web Dashboard controls.
- **Release Engineering & Quality Gates (`scripts/release-gate.mjs`, `.github/workflows/`)**: Added `npm run release:gate` (build, typecheck, `verify:docs`, `npm pack` hygiene, SHA-256 checksums, clean consumer CLI & ESM smoke tests), hardened `ci.yml`, and added tag/dispatch-gated `release.yml`.
- **Pilot Fixtures & Governance Docs (`fixtures/pilot/`, `docs/pilot/`, `docs/release/`, `docs/evolution/`)**: Added 6 sanitized pilot fixtures (`Profiles A–F`), onboarding guides, and full pilot/release/evolution documentation.

### Fixed
- **`PLT-01` CLI Consistency (`src/cli/index.ts`)**: Added `--json` flag support to `nexus scan <projectDir>`.

## [1.1.1] - 2026-11-29

### Documentation
- **Developer-First Quick Start (`README.md`, `docs/index.md`)**: Updated `README.md` with direct `nexus` CLI quickstart (including `nexus serve` Web Dashboard and day-1 developer tasks), corrected `199 / 199` test counts (`4,100` passing), updated MV3 Browser Extension status, and removed duplicated VS Code workflow bullets.

## [1.1.0] - 2026-11-29

### Added
- **Persistent Control-Plane & Knowledge Stores (`--state-dir`)**: Atomic disk persistence (`writeOutputAtomic`) for `ReleaseIntelligenceCollector`, `CompatibilityKnowledgeGraph`, `RecipeGovernanceRegistry` (`FileSystemRecipeGovernanceStore`), `WorkerPool`, `DurableJobQueue`, `PortfolioCatalog`, and `PortfolioProgressTracker`.
- **6-Tab Control-Plane Web Dashboard (`src/api/dashboard.ts`)**: CSP-locked, zero-dependency, XSS-safe operations console with Overview, Service Analysis, AI Copilot, Portfolio & Campaigns, Workers/Coverage/Plugins, and Raw JSON tabs, dark/light theme, and `sessionStorage` context.
- **Distributed Worker, Job & Campaign HTTP APIs (`src/api/server.ts`)**: Added `POST /api/jobs/enqueue`, `POST /api/workers/{register,heartbeat,lease,complete,fail}`, `GET|POST /api/campaigns`, `POST /api/campaigns/:id/{pause,resume,cancel,approve}`, `GET|POST /api/portfolio/progress`, `GET /api/metrics/summary`, and `GET /api/events` (SSE), plus real `planDependencyUpgrade()` risk wiring and `AiProvider` wiring on `/api/copilot`.
- **CLI `nexus serve` Options (`src/cli/index.ts`)**: Added `--state-dir`, `--campaign-root`, and `--rate-limit`.
- **MV3 Browser Extension (`browser-extension/`)**: Chrome/Edge MV3 extension for Control-Plane health, coverage, tenant-isolated portfolio, and AI Copilot access.

## [1.0.0] - 2026-11-29

### Added
- **Built-in AI HTTP Transports** (`src/ai/provider.ts`): Native `fetch()` adapters with `AbortController` timeouts for `'openai'`, `'azure-openai'`, `'anthropic'`, `'local'`, and `'enterprise-hosted'` (retaining `'none'` as the default zero-egress mode).
- **Top-Level CLI Subcommands** (`src/cli/index.ts`, `src/core/error-catalogue.ts`): Added `nexus preview <dir>`, `nexus audit-security <dir>`, `nexus cicd <provider>`, and `nexus ai-diagnose <dir>`.
- **Tooling & Config Codemod Recipes** (`src/recipes/config/tsconfig-nodenext.ts`, `src/recipes/config/eslint-flat-config.ts`, `src/recipes/all.ts`): Added opt-in `nexus.cfg.tsconfig-nodenext` and `nexus.cfg.eslint-flat-config` (+ `generateEslintFlatConfigStarter()`).
- **VS Code Webview Diff Panel** (`vscode-extension/extension.js`): `nexus.previewDryRun` now renders before/after code diffs inside a CSP-locked (`default-src 'none'`) HTML-escaped VS Code Webview panel.

## [0.2.7] - 2026-11-29

### Fixed
- **Windows CI Stage 6 Rollback Test** (`test/upgrade-stages.test.ts`): Mocked validation in stage 6 rollback test for deterministic Windows CI execution.

## [0.2.6] - 2026-11-29

### Fixed
- **npm README rendering** (`scripts/npm-readme.mjs`, `package.json`): Added `prepack`/`postpack` hooks so npmjs.com renders clean ASCII flow diagrams instead of raw Mermaid code while keeping native Mermaid diagrams in GitHub `README.md`.
- **CI cross-platform & timeout fixes** (`test/mcp.test.ts`, `vitest.config.ts`): Used `os.tmpdir()` in `mcp.test.ts` for Windows compatibility and raised `testTimeout` to `60000ms`.

## [0.2.5] - 2026-11-29

### Added
- **AI-Powered Migration Intelligence (`src/ai/`)**: Prompt-injection sanitization (`safety.ts`), provider-independent `createAiProvider()` (`none` default + OpenAI/Azure/Anthropic/local/enterprise), `understandProject()`, `MigrationKnowledgeEngine`, scoped `retrieveMigrationContext()`, deterministic-first `generateIntelligentFix()`, 8-agent `MultiAgentCoordinator`, `runSelfCorrectionLoop()`, and `runIntelligenceBenchmark()`.
- **Enterprise Autonomous & Safety Suite (`src/enterprise/`)**: `MigrationTransaction` (exclusive lock, optimistic concurrency, checkpoints, history), `AutonomousMigrationOrchestrator`, `migrateMultiService()` wave coordinator, `auditBankingSecurity()`, `classifyEnterpriseChangeRisk()`, `MigrationAuditLogger`, and CI/CD template/PR generators (`cicd.ts`).
- **Advanced Migration Engine**: Standardized `Recipe` contract (`dependsOn`, `conflictsWith`, `priority`, `preconditions`, `postconditions`, `fixTier`), `ast-transforms.ts`, opt-in `nexus.node-protocol` recipe, `analyzeSemanticCompatibility()`, `analyzeDependencyIntelligence()`, `buildMigrationExecutionPlan()`, `orchestrateMigration()`, `generateMigrationPreview()`, and 8-stage `runValidationPipeline()`.
- **Universal Ecosystem Coverage (`src/ecosystem/`, `src/plugins/extension-host.ts`)**: `discoverUniversalProject()`, `FrameworkAdapterRegistry`, `analyzeBuildTooling()`, `PACKAGE_COMPAT_CATALOG`, `PluginExtensionHost`, and `buildCompatibilityMatrix()`.
- **VS Code Extension (`0.2.1`)**: Added `nexus.previewDryRun`, `nexus.plan`, `nexus.rollback`, `nexus.targetMajor`, workspace-first CLI resolution, and host-architecture-probed `resolveNodeBin()` fixing macOS `errno -86`.

## [0.2.4] - 2026-11-29

### Added
- **Architecture Mermaid diagrams** in root `README.md`: the 6-step pipeline flowchart and the Node 14→24 hop-path flowchart now render on GitHub and display as readable code on npm.

### Fixed (Phase 4 Production Hardening — SEC-01/02, REL-01/02, API-01/02, DEPS-01/02, RUN-01, PKG-01, FW-01, SCAN-01, VSC-01/02, CP-01, DOC-01)
- **SEC-01** (`mcp.ts`): `--root` flag + `isInsideReal()` guard prevents path-traversal via MCP `outDir`; `allowedRoot` stored on `McpServerOptions`.
- **REL-01** (`rollback.ts`): `isInsideReal()` double-check on snapshot paths; `writeOutputAtomic` for deleted-file restoration.
- **REL-02** (`inside.ts`): New `isInsideReal()` using `realpathSync` resolves symlinks before boundary check.
- **SEC-02** (`vscode-extension/extension.js`): POSIX single-quote escaping for all shell arguments; `TerminalOptions.env` replaces inline `export`.
- **API-01/02** (`api/index.ts`, `cli/index.ts`): `loadProjectConfigAsync()` async loader; `includeConfig`/`force`/`configPath` options; `--include-config` CLI flag.
- **DEPS-01/02** (`deps/planner.ts`, `deps/apply.ts`, `commands/validate.ts`): yarn/pnpm lockfile gates removed; compat findings surface as `proposedDependencies`; `detectPm()` auto-detection; correct install arguments per package manager.
- **RUN-01** (`runtime/verifier.ts`): `resolveTargetNodeVersion()` with multi-sample `samples` support.
- **PKG-01** (`package.json`): Added `"default"` condition to all `exports` entries.
- **FW-01** (`deps/frameworks.ts`): Linked `nexus.koa-next-upgrade` recipe for `koa` and `next`.
- **SCAN-01** (`scanner/index.ts`): `npm-shrinkwrap.json` detection; `packageManager` field parsing; Koa/Next/Hapi/Jest detection.
- **VSC-01** (`vscode-extension/extension.js`): `detectSourceMajor(root)` in `openReport`; cross-platform `.tools` Node binary lookup.
- **CP-01** (`cli/register-control-plane.ts`, `control-plane/git-pr.ts`): `campaign list` sub-command; `MockGitProvider` documented for air-gapped deployments.
- **DOC-01** (`README.md`): Updated `64` → `65` detect-rule references.

### Tests
- Phase 5 integration suite (`test/phase5-integration.test.ts`): 5 tests covering ESM+CJS, multi-hop Node migrations (18→20/22/24, 20→24, 22→24 idempotency), `.mjs` config + Yarn + Koa, and runtime multi-sample.
- `test/mcp.test.ts`, `test/enterprise-hardening.test.ts`, `test/vscode-extension.test.ts`, `test/runtime-verification.test.ts`, `test/npm-package-acceptance.test.ts`: 20 new tests all passing.

## [0.2.3] - 2026-11-29

### Fixed
- Read `NEXUS_VERSION` dynamically from `package.json` in `src/core/version.ts` so `nexus --version` and `test/exit-codes.test.ts` never drift out of sync with `package.json` on release bumps.

## [0.2.2] - 2026-11-29

### Fixed
- Fixed section numbering (`4. Programmatic API & Configuration`, `5. Multi-Repo Fleet Control Plane`) in `README.md`.

## [0.2.1] - 2026-11-29

### Fixed
- Replaced raw Mermaid blocks in `README.md` with clean Markdown steps so `npmjs.com` and GitHub render identically without unrendered diagram code.
- Included `docs/images` in `package.json` `files` so architecture and pipeline images render on `npmjs.com`.

## [0.2.0] - 2026-11-29

### Added
- `MigrationEngine` class export in `enbd-nexus` (`src/api/index.ts`) alongside `createMigrationEngine()`.
- Multi-format configuration loading (`nexus.config.{json,mjs,cjs,js}`, `node-migration.config.{json,mjs,cjs,js}`, `.nexusrc.json`) with Zod validation.
- Top-level CLI aliases `analyze` and `migrate` (`--from`, `--to`, `--dry-run`, `--write`, `--type-aware`, `--config`, `--json`).
- Full documentation suite (`docs/GETTING_STARTED.md`, `docs/CLI_REFERENCE.md`, `docs/API_REFERENCE.md`, `docs/CONFIGURATION_REFERENCE.md`, `docs/RECIPE_REFERENCE.md`, `docs/FRAMEWORK_COMPATIBILITY_MATRIX.md`, `docs/FAQ.md`, `docs/TROUBLESHOOTING.md`, `docs/UPGRADE_GUIDE.md`).
- OIDC release workflow (`.github/workflows/release.yml`) and packed-tarball E2E acceptance test (`test/npm-package-acceptance.test.ts`).

## [0.1.0] - 2026-11-29

### Added
- Initial public npm release (`enbd-nexus@0.1.0`) with `nexus` and `enbd-nexus` CLI binaries.
- 64 static AST/config detection rules (`NX-R001`..`NX-R064`), 121-entry Knowledge Base, 25 code recipes, 8 config recipes, and 4 composite recipes.
- Dependency graph, N-API vs V8 ABI native analysis, offline LEAP catalog validation, CycloneDX 1.5 SBOMs, SHA-256 rollback, autonomous diagnostics, runtime verification (`runtime-verify`), MCP server (`nexus mcp`), multi-repo control plane, and VS Code Migration Workbench extension.
