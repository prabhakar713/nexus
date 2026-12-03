# Phase 1 Implementation Plan: Foundational P0 Security & Reliability Hardening

Status: implemented. Results and remaining limits are in `PHASE_1_IMPLEMENTATION_REPORT.md`.

## 1. Selected Improvements & Priorities

| ID | Audit Ref | Priority | Title | Affected Files |
|---|---|---|---|---|
| P1-01 | Top 30 #1, #2 | **P0** | Control-Plane Tenant Binding & Campaign/Job Path Containment | `src/control-plane/governance.ts`, `src/control-plane/campaigns.ts`, `src/api/server.ts` |
| P1-02 | Top 30 #3, #6 | **P0** | Filesystem Containment in Correction Loop & Rollback Manifests | `src/ai/correction-loop.ts`, `src/enterprise/rollback.ts` |
| P1-03 | Top 30 #5 | **P0** | AI Egress Secret Redaction & Endpoint HTTPS/SSRF Validation | `src/core/egress.ts`, `src/ai/provider.ts` |
| P1-04 | Top 30 #7, #8 | **P0** | Atomic Journal `open.json` & Git PR Hook/Branch Hardening | `src/core/write-journal.ts`, `src/control-plane/git-pr.ts` |

---

## 2. Current vs. Expected Behavior & Proposed Design

### P1-01: Control-Plane Tenant Binding & Campaign/Job Path Containment
- **Current:** `issueAuthToken` / `SignedRoleTokenPayload` (`governance.ts`) lacks `orgId` and `jti`; `/api/portfolio/*` trusts any client-supplied `x-nexus-org` header; `POST /api/campaigns` and `POST /api/jobs/enqueue` skip `assertDirWithinAllowedRoots`; `saveCampaign`/`loadCampaign` interpolate `campaign.id` directly into `path.join`.
- **Expected:**
  - `issueAuthToken` accepts optional `orgId` (`{ orgId?: string }`) and embeds `jti` (`randomUUID()`). `jti` is not checked against a revocation list in this phase.
  - When the server has an auth secret, `/api/portfolio/*` and `/api/intelligence/watchlist` reject a token that has no `orgId` (`403`) and reject a header or watchlist body whose organisation differs from the token (`403`).
  - The default allow-list is the campaign root plus `os.tmpdir()`. A literal `/tmp` root is not added.
  - `validateSafeId(id)` enforces `^[a-zA-Z0-9._-]+$` in `campaigns.ts` (`saveCampaign`, `loadCampaign`).
  - `POST /api/campaigns` checks `assertDirWithinAllowedRoots(r.repoPath, allowedRoots)` for every repo; `POST /api/jobs/enqueue` checks `assertDirWithinAllowedRoots(body.repoPath, allowedRoots)`.

### P1-02: Filesystem Containment in Correction Loop & Rollback Manifests
- **Current:** `runSelfCorrectionLoop` (`correction-loop.ts`) passes `force: true` to `orchestrateMigration`, does not check `isInsideReal(absDir, target)` before `writeAtomic`, and does not block auto-apply when `fix.securitySensitive` is true. `rollback.ts` interpolates `migrationId` directly into `snapshots/${migrationId}` and `rollback-${migrationId}.json`.
- **Expected:**
  - `correction-loop.ts` enforces `isInsideReal(absDir, target)` before any write and skips auto-apply when `fix.securitySensitive` is true.
  - `rollback.ts` validates `migrationId` against `^[a-zA-Z0-9._-]+$` in both `createRollbackManifest` and `executeRollback`.

### P1-03: AI Egress Secret Redaction & Endpoint HTTPS/SSRF Validation
- **Current:** `egressCheck` (`egress.ts`) omits `sk-`, `ghp_`, `github_pat_`, `npm_`, `xoxb-`, `AIza`, `AccountKey=`, `password="..."` patterns; `AiProvider.complete()` (`provider.ts`) sends unredacted prompts, throws unredacted CLI errors, and permits plaintext `http://` or cloud metadata IPs (`169.254.169.254`) for remote endpoints.
- **Expected:**
  - Unify secret detection patterns in `egress.ts`.
  - Redact `systemPrompt` and `userPrompt` via `redactSecrets()` inside `AiProvider.complete()` and redact CLI error messages.
  - Reject non-HTTPS endpoints (except `http://127.0.0.1` / `http://localhost` for `kind === 'local'`) and private/link-local metadata IPs (`169.254.169.254`, `100.100.100.200`, `fd00::`) for non-local providers.

### P1-04: Atomic Journal `open.json` & Git PR Lock Hardening
- **Current:** `beginJournal` (`write-journal.ts:75`) uses plain `writeFileSync` for `open.json`; `git-pr.ts` calls `execFileSync('git', ['checkout', '-B', branch])` without `gitLockArgs`, `gitChildEnv`, or branch validation.
- **Expected:**
  - `beginJournal` writes `open.json` via `writeOutputAtomic`.
  - `git-pr.ts` rejects branch names starting with `-` or containing whitespace/`..` and passes `...gitLockArgs(repoPath)` + `env: gitChildEnv()`.

---

## 3. Dependency Sequence, Compatibility & Rollback
1. Implement P1-01, P1-02, P1-03, P1-04 in `src/` with backward-compatible optional parameters (`orgId` optional on `issueAuthToken` so existing tests without `orgId` continue to pass).
2. Add comprehensive unit + integration regression tests in `test/phase1-p0-hardening.test.ts`.
3. Run `build`, `typecheck`, `lint:hygiene`, `verify:docs`, and full `npm test`.
4. Update `docs/audit/FEATURE_IMPLEMENTATION_MATRIX.md` and `docs/implementation/PHASE_1_IMPLEMENTATION_REPORT.md`.
5. **Rollback approach:** Each change is isolated to its module and can be reverted via `git checkout -- <file>` without affecting unrelated modules.

## 4. Acceptance Criteria
- Cross-tenant `x-nexus-org` spoofing with an `orgId`-bound token returns `403`.
- Path traversal in `campaign.id`, `migrationId`, `/api/campaigns`, `/api/jobs/enqueue`, and `correction-loop.ts` throws/rejects with `403`/error before touching disk.
- Outbound AI prompts are redacted and `http://` / `169.254.169.254` remote endpoints are rejected.
- `open.json` is written atomically and `git-pr.ts` rejects `-` flag-injection branches.
- All existing + new tests pass (`0` failures).
