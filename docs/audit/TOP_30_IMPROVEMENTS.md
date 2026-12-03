# Top 30 Prioritized Improvements

Findings below are against commit `1f7317c` unless a row says otherwise. The working tree has uncommitted edits on nine of the files named here. Those edits add an optional `orgId`, a `jti` that nothing checks, a portfolio header comparison that is skipped when the token has no `orgId`, path checks on some campaign and job bodies, secret redaction on the AI transport, an HTTPS check for the built-in HTTP provider, atomic `open.json`, and a `migrationId` character check. They do not replace the items. `os.tmpdir()` remains a default server root, and the same patch adds `/tmp` on non-Windows hosts.

| # | Improvement | Current Behavior & Limitation | Source Evidence | Complexity | Risk | Priority |
|---|---|---|---|---|---|---|
| 1 | Bind `orgId` & `jti` in HMAC tokens | `x-nexus-org` header spoofable across tenants | `src/control-plane/governance.ts:19-23`, `src/api/server.ts:412-417` | Medium | High | P0 |
| 2 | Enforce `assertDirWithinAllowedRoots` & `id` regex on campaigns/jobs | `/api/campaigns` & `/api/jobs/enqueue` skip root checks; `campaign.id` unvalidated | `src/api/server.ts:826-844,897-918`, `src/control-plane/campaigns.ts:74` | Low | High | P0 |
| 3 | Enforce `isInsideReal` in `correction-loop.ts` & block security-sensitive auto-apply | Regex-extracted `candidateFile` joined without containment check; `force: true` default | `src/ai/correction-loop.ts:60,111,122,132` | Low | High | P0 |
| 4 | Require `vscode.workspace.isTrusted` before probing workspace CLI/Node | Untrusted repo `.vscode/settings.json` / `.tools/node-*` executed | `vscode-extension/lib/cli-runner.js:22-117` | Low | High | P0 |
| 5 | Redact secrets & enforce HTTPS/SSRF checks in `AiProvider.complete()` | `egressCheck` misses key patterns; `complete()` sends unredacted prompts & allows `http://` | `src/core/egress.ts:42-50`, `src/ai/provider.ts:105-214` | Medium | High | P0 |
| 6 | Validate `migrationId` & `projectDir` in `rollback.ts` | `migrationId` interpolated unvalidated into `path.join` | `src/enterprise/rollback.ts:53,79,91` | Low | High | P0 |
| 7 | Use `writeOutputAtomic` for `write-journal.ts` `open.json` | Plain `writeFileSync` crash corrupts journal & blocks future `--write` | `src/core/write-journal.ts:75` | Low | Medium | P0 |
| 8 | Add `gitLockArgs` & `gitChildEnv` + branch validation in `git-pr.ts` | Plain `execFileSync('git', ...)` vulnerable to `.git/config` hooks | `src/control-plane/git-pr.ts:85,134` | Low | High | P0 |
| 9 | Add exclusive `wx` file locking to `audit.ts`, `job-queue.ts`, `worker-pool.ts`, `campaigns.ts` | Concurrent runs corrupt hash chain / lose updates | `src/core/audit.ts:92-123`, `src/control-plane/campaigns.ts:76` | Medium | Medium | P1 |
| 10 | Auto-create `RollbackManifest` in `runRecipes()`, `applyPlan()`, `Upgrade` | `nexus rollback` cannot undo `run`/`apply`/`upgrade` | `src/core/runner.ts:302`, `src/core/apply.ts:22`, `src/upgrade/engine.ts` | Medium | Medium | P1 |
| 11 | Wire `AutonomousMigrationOrchestrator` / `buildMigrationExecutionPlan` to CLI | Full unified pipeline only reachable programmatically | `src/enterprise/autonomous.ts:79`, `src/cli/index.ts` | Medium | Low | P1 |
| 12 | Isolate `HOME`/`USERPROFILE` in `scriptEnv` & harden Docker flags | Child scripts can read `~/.npmrc`/`~/.aws`; Docker runs privileged | `src/commands/validate.ts:41-51,170`, `src/runtime/verifier.ts:129` | Low | Medium | P1 |
| 13 | Add `fsyncSync` & parent-dir containment to `safe-write.ts` | Crash can leave zero-byte file; leaf-only `lstatSync` | `src/core/safe-write.ts:11-65` | Low | Medium | P1 |
| 14 | Add `beginJournal` + pre-write hash check to `runFix` | Multi-file interactive fix crash leaves partial writes | `src/commands/fix.ts:188-223` | Low | Medium | P1 |
| 15 | Enforce `trust.ts` signatures & isolate `PluginExtensionHost` via `sandbox-runner.ts` | Plugins run in-process with host env; signatures ignored | `src/plugins/extension-host.ts:36-92`, `src/plugins/manager.ts:74` | High | Medium | P1 |
| 16 | Replace lexical `isInside` with `isInsideReal` in `validate.ts` & `runner.ts` | Symlinked subdirectories can bypass lexical check | `src/commands/validate.ts:122,137`, `src/core/runner.ts:385` | Low | Medium | P1 |
| 17 | Gate `/metrics` & `/openapi.json` behind `authorizeIfConfigured` | Unauthenticated telemetry/schema exposure when auth enabled | `src/api/server.ts:317-382` | Low | Low | P1 |
| 18 | Remove `os.tmpdir()` from default `server.ts` `allowedRoots` | Shared host `/tmp` readable via API | `src/api/server.ts:240` | Low | Medium | P1 |
| 19 | Align Windows `.cmd` spawn in `cli-runner.js` with `resolveSpawn` (`SAFE_ARG`) | Missing `SAFE_ARG` + `windowsVerbatimArguments` | `vscode-extension/lib/cli-runner.js:127-129` | Low | Medium | P1 |
| 20 | Wire `fix-history.ts` CLI/API into `vscode-extension/extension.js` | ~250 lines of duplicated local fix-history & git-diff logic | `vscode-extension/extension.js:11-222` | Medium | Low | P2 |
| 21 | Consolidate 9 overlapping planners/orchestrators | Divergent `plan`, `migration-planner`, `upgrade`, `autonomous` paths | `src/intelligence/migration-planner.ts`, `src/upgrade/engine.ts` | High | Medium | P2 |
| 22 | Wire `project-config.ts` / `core/config.ts` into `scan`/`detect`/`run`/`report` | Only `migrate` & `migrate-all` load config files | `src/cli/index.ts`, `src/enterprise/project-config.ts` | Medium | Low | P2 |
| 23 | Wire `discoverEnterpriseInventory` into `migrate-all` & `scan` | `migrate-all` ignores workspace/monorepo auto-discovery | `src/commands/migrate.ts:90`, `src/enterprise/multi-service.ts` | Medium | Low | P2 |
| 24 | Implement `NX-R001` & `NX-R006` handlers in `type-aware.ts` (or remove dead filter) | Filtered into `typeSuppressedSites` but never inspected in AST loop | `src/detect/type-aware.ts:44-92` | Low | Low | P2 |
| 25 | Update `docs/SPEC.md`, `README.md`, `CLAUDE.md` stale counts | `SPEC.md` says 63 rules / 119 KB / 18 recipes; `README` says 199 tests | `docs/SPEC.md:17-25`, `README.md:12,35,454` | Low | Low | P2 |
| 26 | Split monolithic `upgrade/engine.ts` (1,424L), `server.ts` (1,040L working tree), `cli/index.ts` (907L) | High cognitive load and merge-conflict surface | `src/upgrade/engine.ts`, `src/api/server.ts`, `src/cli/index.ts` | Medium | Low | P2 |
| 27 | Feed `validate` & `quality-gate` results into `buildReport()` | `report.ts` hardcodes `stagesNotRun` for build/tests | `src/commands/report.ts` | Medium | Low | P2 |
| 28 | Quote `probeFile` in `NODE_OPTIONS` in `runtime/verifier.ts` | Breaks when `os.tmpdir()` path contains spaces | `src/runtime/verifier.ts:153` | Low | Low | P2 |
| 29 | Add `npm run verify` / CI checks for `docs/SPEC.md` count drift | Counts drift silently across phases | `scripts/verify-docs.mjs` | Low | Low | P3 |
| 30 | Add live Extension Host & MV3 browser smoke tests in CI | VS Code & browser extensions currently tested with mocks only | `test/vscode-extension.test.ts`, `test/browser-extension.test.ts` | Medium | Low | P3 |
