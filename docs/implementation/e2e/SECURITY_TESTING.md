# Security & Isolation Testing

**Test Suite:** `test/e2e-deps-security-perf.test.ts`
**Runtime Guardrails:** `src/runtime/isolated-runner.ts`

## Verified Invariants

- **Symlink Escape Prevention:** `copyToIsolatedWorkspace` skips symlinks (e.g., `/etc/hosts`), preventing host file leakage.
- **Hardened Container Flags:** `buildHardenedDockerArgs` enforces `--network none`, `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`, non-root `65534:65534`, and rejects `--privileged` or `/var/run/docker.sock`.
- **Timeouts & Cleanup:** `runInIsolatedRuntime` surfaces `timedOut: true` on hanging processes, and `cleanupIsolatedWorkspace` removes temporary directories.
- **Secret Redaction:** `redactSecrets` sanitizes logs and error details before storing artifacts.
