# NEXUS CLI Guide

Run from source (`npm run dev -- <command>`) or built output (`node dist/cli/index.js <command>`).

## Core Migration Commands
- `doctor` — Check Node.js, Git, and local prerequisites.
- `scan <dir>` — Read-only scan of Node versions, package manager, and environment.
- `compat scan <dir> --from <n> --to <m> [--json]` — Node.js compatibility scan (exit `0` clean, `1` high/critical, `2` error).
- `plan --project <dir> --from <n> --to <m>` — Multi-hop LTS upgrade plan.
- `preview <dir>` — Non-mutating diff preview with risk classification.
- `run <dir> --recipe <id> [--write] [--include-config] [--type-aware]` — Execute recipes (dry-run by default).
- `rollback --manifest <path> --project <dir>` — Restore files from that manifest. `--project` must be the directory stored in the manifest.

## Phase 10–12 Intelligence & Platform Commands
- `coverage [--from 18] [--to 24] [--pm npm] [--json]` — Explore automated, manual, and unsupported migration scenarios.
- `monitor <snapshotJsonFile> [--json]` — Evaluate upstream release snapshot against the compatibility graph.
- `plugins list|register|enable|disable|remove|init|validate|search|install` — Manage validated/isolated plugins.
- `serve [--port 4310] [--host 127.0.0.1]` — Start HTTP Control-Plane API & Dashboard (`/openapi.json`, `/health*`, `/metrics`, `/api/*`).

See [Full CLI Reference](../CLI_REFERENCE.md).
