# Lockfile Analysis (`LOCKFILE_ANALYSIS.md`)

- Supports `package-lock.json` (v1/v2/v3), `npm-shrinkwrap.json`, `yarn.lock`, and `pnpm-lock.yaml` (incl. v9 `snapshots`).
- `LockfileHealthReport` flags `missingFromLockfile`, `duplicates`, `peerConflicts`, `cycles`, `nonRegistrySpecifiers`, and `unusedDirectDeps`.
- Never rewrites lockfiles via unsafe string replacement; recommends `<pm> install --ignore-scripts` (`recommendedPmCommand`).
