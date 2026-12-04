# Validation Security Model (`VALIDATION_SECURITY_MODEL.md`)

- Untrusted project scripts never run on the host with host credentials (`scriptEnv()` strips tokens/HOME).
- `buildHardenedDockerArgs()` refuses `docker.sock` mounts, omits `--privileged`, drops all Linux capabilities (`--cap-drop=ALL`), forces UID/GID `65534:65534`, sets `--network=none` by default, and enforces CPU/RAM/PID limits.
- `copyToIsolatedWorkspace()` skips symlinks (`lstatSync().isSymbolicLink()`) and `.git` / `node_modules`.
- `redactSecrets()` sanitizes all captured stdout/stderr logs.
