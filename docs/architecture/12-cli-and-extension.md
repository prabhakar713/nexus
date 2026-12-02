# 12 — CLI, Extensions & Plugin Architecture

**Diagrams:** [20-cli-vscode-integration.mmd](diagrams/20-cli-vscode-integration.mmd) · [21-plugin-architecture.mmd](diagrams/21-plugin-architecture.mmd)

---

## 1. CLI Architecture (`src/cli/index.ts`, `src/cli/context.ts`, `src/core/cmd.ts`)

- **Commander Entrypoint (`main(argv)`):** Configures `--audit-log <path>` and `-q, --quiet`, attaches `preAction` hook (`assertAuditWritable`), and registers both direct commands (`info`, `scan`, `detect`, `report`, `compare-report`, `fix`, `serve`, `worker`, `ai-diagnose`, etc.) and 30 modular `register*` binders via `makeCliContext()`.
- **Remote Worker Command (`nexus worker --server <url>`):** Registered in `src/cli/index.ts`, invokes `runRemoteWorkerOnce()` (`src/control-plane/worker-client.ts`) to register, lease a job, send a heartbeat, run `detectInDir()` or `createMigrationEngine().migrate()`, and report completion or failure over HTTP.

---

## 2. VS Code Extension (`vscode-extension/extension.js` — `IMPLEMENTED`)

- **Discovery & Runtime Resolution:** `resolveCliPath(rootDir)` checks `nexus.cliPath` → `NEXUS_CLI_PATH` → bundled/workspace `dist/cli/index.js` → `PATH` (`nexus`/`enbd-nexus`). `resolveNodeBin(rootDir)` probes candidates to select a Node binary with `major >= 20`.
- **Execution Model:** `runNexus(rootDir, args, log)` spawns the CLI and parses JSON stdout (accepting exit codes `0`, `1`, `2`). Re-runs automatically with a 400 ms debounce on `onDidSaveTextDocument`.
- **UI & Actions:**
  - `NexusTreeProvider` populates `nexus.findingsView` (Service selector, verdict summary, 10-step `Migration Workflow`, and findings grouped into `Application Code`, `Config & Infra`, `Tests`).
  - `HoverProvider` renders KB cards per finding line.
  - `CodeActionsProvider` offers deterministic regex quick-fixes (`NX-R012`, `NX-R014`, `NX-R016`, `NX-R019`, `NX-R060`, `NX-R062`), `nexus.applySafe`, and `nexus.askAgent` (clipboard + `workbench.action.chat.open` / `claude` CLI terminal).
  - `renderPreviewDiffHtml()` displays dry-run diffs under CSP `default-src 'none'; style-src 'unsafe-inline';`.

---

## 3. MV3 Browser Extension (`browser-extension/` — `IMPLEMENTED`)

- **Manifest (`manifest.json`):** MV3 service worker (`background.js`), `storage` + `notifications` + `contextMenus` permissions, `host_permissions` for `http://127.0.0.1/*` and `http://localhost/*`, `optional_host_permissions` for `https://*/*` and `http://*/*`, and icon assets (`icons/icon-{16,48,128}.png`).
- **API Client (`api-client.js`):** `NexusExtensionApiClient` enforces `validateServerUrl()` (`https:` or `http:` on localhost), 8s `AbortController` timeouts, 15s response caching + in-flight request deduplication, `X-Nexus-Client-Version`, optional `Authorization: Bearer` (stored in `chrome.storage.session`, never `local`), and `x-nexus-org`.
- **Surfaces:** `popup.js` (health check, coverage, copilot Q&A), `options.js` (server/org/token config), and `background.js` (selection context menu `nexus-ask-selection` + notifications).

---

## 4. Plugin & SDK Architecture (`src/plugins/` — `IMPLEMENTED`)

- **Registration (`PluginManager`):** Validates `PluginManifestSchema` (Zod) + `semver.satisfies(engineVersion, supportedEngineRange)` + `allowlist`, storing state in `<dir>/.nexus/plugins.json` with `enabled: false` by default.
- **Extension Host (`PluginExtensionHost`):** Enforces `assertEnabledWithPermission()` before registering:
  - `registerRecipe` (`'ast-transform'`)
  - `registerFrameworkAdapter` / `registerDependencyRule` (`'read-fs'`)
  - `registerValidationHook` / `registerOrgPolicy` (`'report'`)
- **Sandboxed Execution (`runPluginModuleIsolated()`):** Spawns an isolated `node --max-old-space-size=<mb> --input-type=module` child process with `shell: false`, stripped environment (`NEXUS_PLUGIN_SANDBOX: '1'`), and `SIGKILL` timeout enforcement.
- **Registry & Trust (`LocalPluginRegistry`, `trust.ts`, `resolver.ts`):** SHA-256 integrity checks on install, HMAC-SHA256 signatures, 0–5 certification levels (`certifyPlugin()`), and topological dependency resolution (`resolvePluginDependencies()`).
