# NEXUS Known Issues

- **`PLT-01` (`nexus scan --json`):** `nexus scan` outputs JSON by default and rejects `--json` with exit code `2`. Workaround: run `nexus scan <dir>` without `--json`.
- **`PLT-02` (`util.isError` on Node 24):** `util.isError()` is removed in Node 24 and intentionally not auto-rewritten as `SAFE`; replace manually with `err instanceof Error` or `util.types.isNativeError(err)` after reviewing cross-realm behavior.
- **`PLT-04` (Browser Extension Remote Hosts):** `browser-extension/manifest.json` only whitelists `127.0.0.1` / `localhost` by default.
- **`DEF-02` (Windows VDI / Docker):** Windows VDI PowerShell execution and `nexus validate --provider docker` await target-host verification.
