# Isolated Runtime Execution (`ISOLATED_RUNTIME_EXECUTION.md`)

`buildHardenedDockerArgs()` and `runInIsolatedRuntime()` ([src/runtime/isolated-runner.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/runtime/isolated-runner.ts)) execute untrusted project commands inside ephemeral containers with:
- `--user 65534:65534` (non-root), `--cap-drop=ALL`, `--security-opt=no-new-privileges:true`
- `--cpus`, `--memory`, `--pids-limit`, `--read-only`, `--tmpfs /tmp:rw,noexec,nosuid,size=256m`
- `--network=none` by default, hard timeout + `AbortSignal` kill, and `redactSecrets()` on all logs.
