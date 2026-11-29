# NEXUS Pilot Feedback Backlog

| ID | Severity | Issue Description | Root Cause / Evidence | Status |
|---|---|---|---|---|
| **PLT-01** | **P2** | `nexus scan <dir> --json` exits `2` (`unknown option '--json'`), inconsistent with `nexus detect --json`. | `scan` outputs JSON by default without declaring `--json` option in Commander. | Documented in [troubleshooting.md](file:///Users/BOSS/Downloads/NBD-X/nexus/docs/guides/troubleshooting.md); candidate CLI alias fix. |
| **PLT-02** | **P2** | Legacy `util.isError()` removed in Node 24 causes Profile E test failure after `SAFE`-only pass. | Cross-realm `Error` semantics make blind rewrite unsafe without `REVIEW` acceptance. | Expected manual gate; documented in [NEXUS_KNOWN_ISSUES.md](file:///Users/BOSS/Downloads/NBD-X/nexus/docs/pilot/NEXUS_KNOWN_ISSUES.md). |
| **PLT-03** | **P3** | `README.md` previously referenced `node dist/cli/index.js` and `7-step` VS Code list (with 8 items). | Stale pre-npm-publish docs. | **Fixed** in `README.md` (`v1.1.1` + commit `9994033`). |
| **PLT-04** | **P3** | `browser-extension/manifest.json` lacks `icons` assets and `optional_host_permissions` for remote HTTPS hosts. | MV3 manifest scoped to `127.0.0.1` / `localhost`. | Open (low impact for local `nexus serve` pilot). |
