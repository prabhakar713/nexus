# Security & Reliability Audit

## 1. Filesystem Write Safety & Rollback
- **`src/core/safe-write.ts`:** Rejects leaf symlinks (`lstatSync`), refuses read-only files, uses `flag: 'wx'`, **but lacks `fsyncSync` on temp files/parent directories** and does not guard against parent-directory symlink swaps (TOCTOU).
- **`src/core/write-journal.ts:75`:** Writes `open.json` with plain `writeFileSync` instead of `writeOutputAtomic`; a crash mid-write leaves a truncated `open.json` that blocks future `nexus run --write` runs (`NX-E606`).
- **`src/enterprise/rollback.ts:53,79,91,101`:** Interpolates `migrationId` directly into paths without `^[a-zA-Z0-9._-]+$` validation or `isInsideReal`; `executeRollback` lacks a write-journal for partial rollback failures.
- **`src/commands/fix.ts:188-223`:** No `beginJournal`/`finishJournal` wrapper and no pre-write hash re-check after interactive prompts.
- **`src/ai/correction-loop.ts:60,111,122,132`:** Calls `orchestrateMigration(..., { force: true })` and writes `candidateFile` extracted from error text **without `isInsideReal(absDir, ...)`**.

## 2. Path Traversal, Command Execution & Workspace Trust
- **`src/core/inside.ts`:** Lexical `isInside` (without symlink resolution) is still used in `src/commands/validate.ts:122,137` and `src/core/runner.ts:385` instead of `isInsideReal`.
- **`src/api/server.ts`:** `POST /api/campaigns` (`L826-844`) and `POST /api/jobs/enqueue` (`L897-918`) do not call `assertDirWithinAllowedRoots`; `campaigns.ts:74` interpolates `campaign.id` into filenames; `os.tmpdir()` is in default `allowedRoots`.
- **`vscode-extension/lib/cli-runner.js:22-117`:** Reads workspace `nexus.cliPath`, `nexus.nodePath`, and `.tools/node-*` without checking `vscode.workspace.isTrusted`; Windows `.cmd`/`.bat` handling lacks `SAFE_ARG` + `windowsVerbatimArguments: true`.
- **`src/control-plane/git-pr.ts:85,134`:** `execFileSync('git', ...)` omits `gitLockArgs` and `gitChildEnv` and does not validate `branch` against `--` flag injection.
- **`src/commands/validate.ts:41-51, 170`:** `scriptEnv` preserves `HOME`/`USERPROFILE` (exposing `~/.npmrc`, `~/.aws`, `~/.ssh`); Docker validation runs without `--cap-drop=ALL --security-opt=no-new-privileges --pids-limit`.

## 3. Secrets, AI Egress, Plugins, Tenants & Concurrency
- **`src/core/egress.ts` & `src/ai/provider.ts`:** `egressCheck` misses `sk-`, `ghp_`, `npm_`, `xoxb-`, `AIza`, `AccountKey=`, `password="..."` patterns; `AiProvider.complete()` does not call `redactSecrets()` before outbound HTTP/CLI calls and lacks HTTPS/SSRF validation on `endpoint`.
- **`src/plugins/`:** `PluginExtensionHost` runs extensions in-process (bypassing `sandbox-runner.ts`), `PluginManager` never enforces `trust.ts` signatures, and `.nexus/plugins.json` uses non-atomic `writeFileSync`.
- **`src/control-plane/governance.ts` & `src/api/server.ts`:** `SignedRoleTokenPayload` lacks an `orgId` claim and `jti` revocation; `server.ts` trusts client-supplied `x-nexus-org` headers across `/api/portfolio/*` and `/api/intelligence/watchlist`, and leaves `/metrics` + `/openapi.json` unauthenticated.
- **Concurrency (`src/core/audit.ts`, `job-queue.ts`, `worker-pool.ts`, `campaigns.ts`):** No exclusive file locking (`wx` lockfile), risking `seq`/`prev` hash-chain corruption on concurrent `appendChainedAudit` runs and lost-update races on JSON stores.
