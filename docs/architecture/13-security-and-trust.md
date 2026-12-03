# 13 — Security & Trust Boundaries

**Diagram:** [22-security-trust-boundaries.mmd](diagrams/22-security-trust-boundaries.mmd)

---

## 1. Filesystem & Repository Trust Boundaries (`IMPLEMENTED`)

- **Symlink & Path-Escape Prevention:**
  - `readSourceFile()` (`src/core/files.ts`) and `readConfigText()` (`src/core/config-read.ts`) refuse symlinks (`lstatSync().isSymbolicLink()` and `O_NOFOLLOW`).
  - `writeAtomic()` / `writeOutputAtomic()` (`src/core/safe-write.ts`) refuse writing through symlinks or overwriting read-only files.
  - `writeReport()` (`src/commands/report.ts`) and `applyPlan()` (`src/core/apply.ts`) verify `!isInsideReal(root, out)` so report/plan artifacts cannot pollute or spoof scanned repository files.
  - `runCampaignWaves()` (`src/control-plane/scheduler.ts`) enforces `isInside(assignedWorkspace, path.resolve(targetPath))` inside `ctx.assertWorkspacePath()`.
- **Clean-Repo & Digest Guards:** `runRecipes()` and `applyPlan()` enforce clean git working trees (`assertSafeToWrite()`), plan SHA-256 integrity (`planDigest`), `HEAD` commit matching, and pre-write `beforeSha256` verification.

---

## 2. Secret Redaction, Egress & XSS Protections (`IMPLEMENTED`)

- **Output Redaction:** `redactSecrets()` is applied to CLI error output (`src/cli/index.ts`), `writeReport()`, `writeCompareReport()`, and `verifyRuntimeExecution()` stderr excerpts.
- **Baseline Egress Guard (`src/baseline/schema.ts`, `src/commands/compare.ts`):** `FORBIDDEN_KEYS` blocks raw `env`, `headerValues`, `body`, `bodyText`, `token`, `password`, `secret`, `authorization`, `cookie`, and `url` fields from baseline evidence files, and `egressCheck()` validates compare outputs before printing or writing.
- **CSV & HTML XSS Defense (`src/commands/report.ts`, `src/core/html-report.ts`):**
  - `renderCsv()` prefixes cells starting with `=`, `+`, `-`, `@`, `\t`, or `\r` with `'` to prevent spreadsheet formula injection.
  - `renderFullHtml()` and `renderCompareHtml()` enforce `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none';` and embed JSON via `safeJsonForHtml()` (escaping `<`, `>`, `&` as `\u003c`, `\u003e`, `\u0026`).

---

## 3. Control-Plane Auth, AI Safety & Plugin Sandboxing (`IMPLEMENTED`)

- **Control-Plane RBAC & HMAC Tokens (`src/control-plane/governance.ts`, `src/api/server.ts`):**
  - `issueAuthToken()` / `verifyAuthToken()` use HMAC-SHA256 (`timingSafeEqual`, secret `>= 16` chars) and `assertTokenAuthorized()` checks `ACTION_ROLES`.
  - When auth is configured, `/api/portfolio/*` and `/api/intelligence/watchlist` require an `orgId` claim on the HMAC token and reject a different `x-nexus-org` header with `403`. There is no `assertTenantAccess()` function. `jti` is checked against the server revocation list. A state directory stores it in `revoked-jti.json`. With no state directory the list lasts for the process only.
  - **Important Caveat:** If `authSecret` is unset on `startNexusServer()`, `authorizeIfConfigured()` bypasses auth (suitable only for local `127.0.0.1` use).
- **AI Prompt-Injection & Security-File Gates (`src/ai/safety.ts`, `src/ai/fix-generator.ts`):**
  - `sanitizeUntrustedInput()` redacts secrets and neutralizes 5 prompt-injection patterns (`[UNTRUSTED_DIRECTIVE_NEUTRALIZED]`).
  - `wrapUntrustedSnippet()` isolates source snippets in `<<<UNTRUSTED_SOURCE_DATA>>>` delimiters.
  - `isSecuritySensitiveFile()` flags auth/TLS/crypto files and forces `requiresApproval: true`.
  - `verifyRuntimeExecution()` (`src/runtime/verifier.ts`) strips parent tokens via `scriptEnv(nodeBin)` before spawning child Node processes.
- **Plugin Isolation (`src/plugins/sandbox-runner.ts`, `trust.ts`):**
  - `runPluginModuleIsolated()` runs plugins in a separate Node process with `--max-old-space-size`, `shell: false`, stripped environment (`NEXUS_PLUGIN_SANDBOX: '1'`), and `SIGKILL` timeout.
  - `evaluateEnterprisePluginPolicy()` enforces allowlists, publisher restrictions, revocation, and HMAC signatures in production mode.
