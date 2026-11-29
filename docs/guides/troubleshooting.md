# Troubleshooting Guide

## Common Issues & Recovery

- **`Refusing: --write requires a clean git working tree`**
  - **Cause:** Uncommitted or untracked files exist in the target repository.
  - **Fix:** Commit or stash your changes (`git status`), then re-run `nexus run ... --write`.
- **Error exit codes**
  - `0`: Clean / passed.
  - `1`: Compatibility findings or failed validation check.
  - `2`: Usage error, invalid option, or refused write (no files modified).
- **`unknown option '--json'` on `nexus scan`**
  - **Cause:** `nexus scan` prints JSON by default and does not take `--json`.
  - **Fix:** Omit `--json` when running `nexus scan <dir>`.
- **Browser Extension shows `401` / `403` on Portfolio endpoints**
  - **Fix:** Configure your HMAC Bearer token and `Org ID (x-nexus-org)` in the extension Options page (`options.html`) or Web Dashboard context bar.
- **Need to undo a `--write` migration**
  - **Fix:** Run `nexus rollback <dir>` or `git checkout -- .` (if committed prior to running).
