# CLI Reference (`enbd-nexus`)

Both `nexus` and `enbd-nexus` executables invoke the same CLI (`dist/cli/index.js`).

## Core Commands
- `doctor [--project <dir>]` — Checks local Node, git, npm, temp dir, and service readiness.
- `analyze <dir> [--from 18] [--to 24] [--type-aware] [--json]` — Read-only scan + AST/config detection.
- `migrate <dir> [--from <n>] [--to <m>] [--dry-run] [--write] [--force] [--type-aware] [--config <file>]` — Runs transition recipes (dry-run by default).
- `scan <dir>` / `detect <dir>` / `inventory <dir>` — Granular read-only discovery.
- `diagnose <dir> --from <n> --to <m>` — Autonomous diagnostics, dependency/framework analysis, conflicts, and risk score.
- `plan --project <dir>` (or `--from <n> --to <m>`) — Evaluates every intermediate Node major up to 24.
- `run <dir> [--recipe <ids...>] [--from <n>] [--to <m>] [--type-aware] [--write] [--plan-out <file>] [--check]` — Direct recipe runner.
- `apply <dir> --plan <file>` — Applies a hash-locked plan.
- `suggest [--project <dir>] [--accept <id>]` / `fix <dir>` — Guided proposals for `REVIEW` sites.
- `bump-runtime <dir>` — Opt-in Node 24 updates for `Dockerfile`, `.nvmrc`, `engines.node`, and GitHub Actions.
- `validate <dir>` — Runs `npm ci --ignore-scripts` and test suite.
- `runtime-verify <entryFile>` / `runtime-compare` — Isolated startup/shutdown verification.
- `report [dir] --from <n> --to <m> --out <dir> [--format full-html|json|md|jsonl|csv]` — Generates evidence outside the project.
- `rollback` / `quality-gate` / `deploy-check` / `benchmark` — Enterprise recovery and gating.
- `mcp` — Starts stdio JSON-RPC 2.0 MCP server.
- `serve [--port 4310] [--host 127.0.0.1] [--auth-env <var>] [--state-dir .nexus-control-plane] [--campaign-root <dir>] [--rate-limit 120]` — Starts the HTTP Control-Plane API & 6-tab Web Dashboard (`http://127.0.0.1:4310/`).
- `org` / `fleet` / `campaign` / `fleet-metrics` / `migrate-all` — Multi-repo fleet orchestration.
