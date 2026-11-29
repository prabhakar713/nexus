# Troubleshooting Guide

- **`Write refused: uncommitted changes in git working tree` (`NX-E204`):**  
  Commit or stash changes before running `--write`, or pass `--force` only when using a backup/disposable branch.
- **`NX-E102: package.json not found`:**  
  Point `--project` / `<projectDir>` at the service directory containing `package.json`.
- **`NX-E402: The lockfile cannot be read`:**  
  Ensure `package-lock.json` is valid JSON (lockfileVersion 1, 2, or 3) and not a symlink.
- **`ENAMETOOLONG` or `EPERM` on Windows:**  
  Enable Git `core.longpaths true` and ensure `core.autocrlf false` for LF-pinned data files.
- **VS Code extension says `NEXUS CLI not found`:**  
  Run `npm install -g enbd-nexus`, or set `nexus.cliPath` in VS Code User Settings.
