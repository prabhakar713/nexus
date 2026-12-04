# Runtime Sandbox Security

**Module:** `src/runtime/isolated-runner.ts`

## Hardened Container Controls (`buildHardenedDockerArgs`)

- **Non-Root Execution:** `--user 65534:65534`
- **Capability Drop:** `--cap-drop=ALL` and `--security-opt=no-new-privileges:true`
- **Network Isolation:** `--network none` by default
- **Resource Limits:** `--cpus`, `--memory`, `--pids-limit`, and execution timeouts
- **Blocked Dangerous Flags:** Explicitly throws if `--privileged` or `/var/run/docker.sock` is requested.
- **Secret Redaction:** `sanitizeRuntimeLog()` strips `NEXUS_*` / token / password / secret values from stdout/stderr.
- **Honest Fallback Guarantee:** When Docker is unavailable, host-isolated execution does not claim container-equivalent OS/network isolation.
