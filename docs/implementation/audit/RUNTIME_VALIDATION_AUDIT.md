# Runtime Validation Audit

**Modules:** `src/runtime/isolated-runner.ts`, `src/runtime/validation-orchestrator.ts`, `src/e2e/runtime-discovery.ts`

## Verified Controls

- **Exact Binary Identity:** `discoverNodeRuntimes()` executes `<bin> -v` and records exact version (`v16.20.2`, `v24.22.3`) and `binPath`, preventing Node 22 results from masquerading as Node 24.
- **Unavailable Runtime Honesty:** Missing runtimes (e.g., Node 14 x64, 18, 20, 22 on this arm64 host) return `'environment-failure'` rather than a mocked pass.
- **Container Hardening:** `buildHardenedDockerArgs()` enforces `--cap-drop=ALL`, `--user 65534:65534`, `--security-opt=no-new-privileges:true`, `--network none`, CPU/memory/PID limits, and rejects `--privileged` and `docker.sock`.
- **Host Isolation Limitation:** Because Docker is not installed on this local host, live container execution is unverified locally and relies on `.github/workflows/e2e-matrix.yml` / Linux runners.
