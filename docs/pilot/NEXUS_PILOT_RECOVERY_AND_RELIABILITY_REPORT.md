# NEXUS Pilot Recovery & Reliability Report

## Failure & Recovery Drills Verified
1. **Dirty Git Working Tree Protection:** Verified in `test/phase16-pilot-program.test.ts` — `engine.migrate({ dryRun: false })` throws `/clean|untracked|dirty|git/i` and preserves uncommitted `src/user-wip.js` byte-for-byte.
2. **Malformed `package.json` Handling:** Verified `scanProject()` records `status: 'error'` in `fileStatus` without crashing or mutating files.
3. **SHA-256 Rollback Manifest Verification:** Verified `createRollbackManifest()` + `executeRollback()` across Profiles A, C, D, and F restores every modified file byte-for-byte.
4. **Idempotent Re-Execution:** Verified re-running `engine.migrate({ dryRun: true })` after `--write` produces `0` additional `SAFE` edits across all 6 profiles.
5. **Existing Reliability Suites:** Atomic writes (`writeOutputAtomic`), hash-locked `nexus apply` (`test/plan-apply.test.ts`), and SHA-256 control-plane backup/restore (`test/persistent-stores.test.ts`) all pass in the full Vitest suite.
