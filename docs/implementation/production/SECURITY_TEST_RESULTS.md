# Security Test Results

**Test Suites:** `test/production-readiness.test.ts`, `test/isolated-runtime-validation.test.ts`, `test/e2e-deps-security-perf.test.ts`

## Verified Controls

- Path traversal (`../outside.js`), null-byte injection (`\0`), Zip-Slip/Tar-Slip (`../../etc/passwd`), and absolute archive paths are rejected.
- Symlinks are skipped by `scanRepositoryBounded()` and `copyToIsolatedWorkspace()`.
- Sensitive files (`.env`) and oversized files (`> maxFileBytes`) are excluded.
- `buildHardenedDockerArgs()` enforces `--cap-drop=ALL`, `--network none`, non-root `65534:65534`, and rejects `docker.sock` / `--privileged`.
- `NexusLogger` redacts tokens/secrets from log messages.
- `npm audit --omit=dev` reports **0** production vulnerabilities.
