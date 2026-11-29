# Changelog

All notable changes to `enbd-nexus` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
