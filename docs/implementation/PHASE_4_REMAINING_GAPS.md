# Gaps closed after the control-plane pass

- Revoked token ids are written to `revoked-jti.json` when the server is given a state directory, and the next start loads that file. With no state directory the list still lasts only for the process.
- Audit appends, campaign saves, the job-queue file, and the worker-pool file take an exclusive `wx` lock. A lock left by a dead process is replaced after 15 seconds. A symbolic link is refused.
- Atomic writes fsync the temporary file before the rename.
- `PluginManager.enable(id, gate)` runs `evaluateEnterprisePluginPolicy` when the caller supplies a policy, trust state, and signature result. A production plugin with no valid signature is refused. Calling `enable(id)` with no gate is unchanged, so a first-party plugin can still register in-process. Untrusted entry files still go through `runPluginModuleIsolated`, which drops the host environment.
- `docs/SPEC.md` now cites 65 rules (NX-R001 to NX-R065), 121 knowledge-base entries, and 25 code recipes. The README cites the current test-file count. `test/catalogue-counts.test.ts` fails if those numbers drift.

Still open: planner consolidation, a plugin operating-system sandbox, exclusive locks around every read-modify-write of in-memory queues across processes, parent-directory containment on `safe-write`, and G0–G6. The last scored completeness remains 38%.
