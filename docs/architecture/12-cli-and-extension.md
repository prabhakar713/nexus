# 12 — CLI, Extensions and Plugins

**Diagrams:** [20-cli-vscode-integration.mmd](diagrams/20-cli-vscode-integration.mmd) · [21-plugin-architecture.mmd](diagrams/21-plugin-architecture.mmd)

- **CLI (`src/cli/index.ts` + `register-*.ts`):** `32` CLI registration files driving `39` command handlers in `src/commands/`.
- **VS Code Extension (`vscode-extension/extension.js`):** Resolves local/workspace `nexus` CLI (`resolveCli()`), runs `scan`, `detect`, `diagnose`, `test-gen`, `run --write`, `runtime-verify`, `report`, and `rollback`, populates `DiagnosticCollection`, provides `Cmd+.` Quick Fixes, and renders dry-run diffs in a CSP-locked Webview (`default-src 'none'`).
- **MV3 Browser Extension (`browser-extension/`):** `NexusExtensionApiClient` (`api-client.js`) communicates with `nexus serve` (`http://127.0.0.1:4310`), enforcing `X-Nexus-Api-Version` major `1` and `x-nexus-org` tenant headers.
- **Plugin System (`src/plugins/`):** `PluginManager` + `PluginExtensionHost` + `runPluginModuleIsolated()` (`sandbox-runner.ts`), executing untrusted plugin modules in a child Node process with stripped env, `--max-old-space-size`, timeout, and Zod output validation (`SandboxOutputSchema`).
