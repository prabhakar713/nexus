# NEXUS Pilot Baseline

## Repository & Test Baseline
- **Package:** `enbd-nexus@1.1.1` (Node.js `v24.22.1`, macOS arm64).
- **Pre-Pilot Test Baseline:** `199 / 199` test files passed (`4,100` passed, `33` skipped, `0` failed); `tsc -p tsconfig.json` & `tsc -p tsconfig.test.json` exit `0`; `verify:docs` passes (`44` Markdown files, `0` broken links).

## Available Entry Points
- **CLI (`nexus` / `enbd-nexus`):** `doctor`, `scan`, `detect`, `diagnose`, `plan`, `deps-plan`, `preview`, `run`, `apply`, `suggest`, `validate`, `runtime-verify`, `report`, `rollback`, `serve`, `mcp`, `org`, `campaign`.
- **Programmatic SDK:** `MigrationEngine` & `createMigrationEngine()` (`src/api/index.ts`).
- **HTTP Control-Plane & Web Dashboard:** `startNexusServer()` (`src/api/server.ts`, `src/api/dashboard.ts`) serving `GET /`, `/health/*`, `/metrics`, `/openapi.json`, `/api/events`, and `/api/*`.
- **Browser Extension:** MV3 extension (`browser-extension/`).
- **Plugin & Recipe System:** `src/recipes/` (`37` files), `src/plugins/` (isolated child-process runner).

## Capability Classification
- **Verified & Working:** Read-only scan/detect, confidence-gated (`SAFE`/`REVIEW`/`UNPROVEN`) `ts-morph` rewrites, clean-git guard, SHA-256 rollback manifests, atomic state persistence (`--state-dir`), 6-tab Web Dashboard, SSE `/api/events`, and MV3 extension API client.
- **Experimental / Credential-Gated:** Live external LLM calls (`NEXUS_AI_PROVIDER`), remote GitHub PR creation (`GITHUB_TOKEN`).
- **Missing / Unsupported for Pilot:** Non-Node.js services, automatic rewriting of cross-realm/ambiguous APIs (`util.isError`, `fs.rmdirSync(..., { recursive: true })`), and Windows VDI live host execution (untested in this macOS session).

## Pilot Blockers
- None for sanitized local/CI Node.js pilot migrations with clean git trees and `SAFE` write gating.
