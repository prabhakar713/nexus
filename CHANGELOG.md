# Changelog

All notable changes to `enbd-nexus` are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
