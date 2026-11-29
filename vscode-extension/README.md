# NEXUS VS Code Sidebar Extension

Provides a **NEXUS Migration** Activity Bar icon, interactive 10-step Migration Workflow TreeView grouped by **Application Code**, **Config & Infra**, and **Tests**, inline editor **Problems** squiggles, Hover KB cards, `Cmd+.` Quick Fixes, and AI Agent handoff (`Cmd+Alt+A`).

## Commands & Workflow

- `NEXUS: Scan & Detect` (`Cmd+Alt+N`) — Runs `nexus detect` and updates Sidebar + Problems.
- `NEXUS: Switch Target Service` — Switches between services/packages in a monorepo.
- `NEXUS: Diagnose Compatibility & Risk` — Runs `nexus diagnose` for `nexus.targetMajor` (`20 | 22 | 24`).
- `NEXUS: Build Upgrade Plan` — Runs `nexus plan --project`.
- `NEXUS: Preview Dry-Run Changes` — Runs non-mutating `nexus run --type-aware` preview.
- `NEXUS: Generate Characterization Tests` — Runs `nexus test-gen`.
- `NEXUS: Apply SAFE Fixes` — Applies deterministic `SAFE` AST rewrites (`--write`).
- `NEXUS: Run Tests on Node 24` — Opens a terminal with the resolved target Node binary and runs `npm test`.
- `NEXUS: Verify Runtime on Node 24` — Runs `nexus runtime-verify` on the service entrypoint.
- `NEXUS: Open HTML Report` — Generates and opens `full-report.html`.
- `NEXUS: Rollback from Manifest` — Restores files from a SHA-256 rollback manifest.
- `NEXUS: Ask AI Agent to Fix` (`Cmd+Alt+A`) — Sends finding context to VS Code Chat and/or Claude CLI.

## Settings

- `nexus.cliPath` — Optional path to `dist/cli/index.js` (auto-detects workspace CLI first, then `bundled/dist/cli/index.js`).
- `nexus.nodePath` — Optional path to Node.js `>= 22.12` (auto-probes host-arch runnable binaries).
- `nexus.targetMajor` — Target Node.js major (`"20" | "22" | "24"`, default `"24"`).
- `nexus.aiTarget` — `"both" | "claude-cli" | "chat"`.

## Launch in VS Code
```bash
code --extensionDevelopmentPath=/Users/BOSS/Downloads/NBD-X/nexus/vscode-extension /Users/BOSS/Downloads/NBD-X/pilot/payments-service-node14
```
Or open `vscode-extension/` in VS Code and press `F5`.
