# NEXUS Node.js Migration (VS Code Extension)

**Version:** `1.2.0` (aligned with `enbd-nexus@1.2.0`) · **VS Code Engine:** `^1.85.0`

Sidebar TreeView, inline Problems diagnostics, `Cmd+.` Quick Fixes, Hover KB cards, Diff Preview, Fix Review Webview, and a guided **11-step** Node.js 14/16/18/20/22 → 24 migration workflow.

## 11-Step Migration Workbench

1. **Scan & Detect** (`nexus.detect`, `Cmd+Alt+N`) — AST & config scan (`NX-R*`).
2. **Diagnose & Risk** (`nexus.diagnose`) — compatibility, dependency conflicts, and risk score.
3. **Build Upgrade Plan** (`nexus.plan`) — multi-hop LTS upgrade plan.
4. **Preview Dry-Run** (`nexus.previewDryRun`) — non-mutating before/after diff Webview.
5. **Generate Characterization Tests** (`nexus.testGen`) — route & export contract tests.
6. **Apply SAFE Rewrites** (`nexus.applySafe`) — applies deterministic `SAFE` recipes and saves a `.nexus-enterprise/rollback-*.json` manifest.
7. **Run Tests on Node 24** (`nexus.runTestsNode24` / `nexus.validate`) — runs project test suite / `nexus validate`.
8. **Verify Runtime** (`nexus.runtimeVerify`) — isolated Node 24 startup, RSS, and `SIGTERM` shutdown probe.
9. **Open HTML Report** (`nexus.openReport`) — generates and opens `full-report.html`.
10. **Rollback Manifest** (`nexus.rollback`) — QuickPick or manifest path restore with developer-edit protection.
11. **Review Fixes & Evidence** (`nexus.reviewFixes`) — metadata-only review Webview, local read-only rescan, manual acknowledgement and metadata recheck. Finding resolution is not runtime verification.

## Additional Core Commands

- `nexus.recommend` — Evidence-backed Node 24 recommendations (deps, frameworks, Kafka, APIs, TypeScript).
- `nexus.validate` — Runs `nexus validate` against target Node runtime.
- `nexus.enterpriseAnalyze` — Combined recommendations + enterprise service/API/Kafka inventory.
- `nexus.coverage` — Inspects migration rule & recipe coverage.
- `nexus.selectService` — Switch active service in a monorepo.
- `nexus.askAgent` (`Cmd+Alt+A`) — Copies rule/location metadata to the clipboard; never automatically launches an AI agent, terminal or chat.

## Configuration

| Setting | Default | Description |
|---|---|---|
| `nexus.cliPath` | `""` | Custom path to NEXUS CLI binary or `dist/cli/index.js`. |
| `nexus.nodePath` | `""` | Node.js 24 executable path for tests and runtime verification. |
| `nexus.aiTarget` | `"clipboard"` | Deprecated; legacy dispatch choices are ignored. |
| `nexus.targetMajor` | `"24"` | Target Node.js major (`20`, `22`, `24`, `26`). |

## Installation & Troubleshooting

1. Build & bundle core CLI + data: `npm run package:vscode`
2. Package `.vsix` (if `vsce` is installed): `cd vscode-extension && npx @vscode/vsce package`
3. Install in VS Code: `code --install-extension nexus-migration-vscode-1.2.0.vsix`
4. **Troubleshooting:** Open the `NEXUS Migration` OutputChannel if `nexus.detect` fails; set `nexus.nodePath` to a Node `>= 22.12.0` binary if system `node` is older.
