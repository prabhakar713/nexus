# Remaining gaps closed after rollback parity

These are the control-plane gaps that were still open after the rollback manifest work.

- The default server allow-list is the campaign root only. A caller that wants a temp workspace passes `allowedRoots`.
- `GET /metrics` and `GET /openapi.json` use the same bearer check as the other read routes when a secret is configured. `/health` stays open.
- `POST /api/auth/revoke` records a token `jti`. `verifyAuthToken` refuses that id. When the server has a state directory the list is `revoked-jti.json` and is loaded on the next start. With no state directory it lasts for the process only.
- `nexus rollback` requires `--project`. The manifest's `projectDir` must be that directory.
- The correction loop writes only when the project is a clean git repository. It no longer passes `force: true`.
- A custom AI transport does not skip the HTTPS and metadata checks when an endpoint is set.
- An untrusted VS Code workspace does not supply `nexus.cliPath`, `nexus.nodePath`, or a workspace `.tools` Node binary. The extension looks for the workspace `dist/cli` before the bundled copy, and passes `--project` on rollback.
- The live selftest that expects a PASS result runs only on Node 24 or newer. Node 22 still fails ST-01, which is what that check is for.

Not done here: a plugin process sandbox, exclusive file locks, planner consolidation, and SPEC count refresh. A later pass stores the revocation list when the server has a state directory. G0–G6 stay open.
