# Secure Repository Processing

**Module:** `src/security/repo-guard.ts`

## Implemented Controls

- **Path Containment (`validateSafeRepoPath`):** Rejects null bytes, `..` traversal, symbolic links (`lstatSync().isSymbolicLink()`), and `realpathSync` escapes outside `rootDir`.
- **Archive Entry Validation (`validateArchiveEntryPath`):** Blocks absolute paths, Windows drive letters, `..` segments, and null bytes before extraction (Zip-Slip / Tar-Slip protection).
- **Bounded Scanning (`scanRepositoryBounded`):**
  - `maxDepth` (default `20`)
  - `maxFiles` (default `10,000`)
  - `maxFileBytes` (default `2 MiB`)
  - `DEFAULT_SENSITIVE_EXCLUSIONS`: `**/.env`, `**/.env.*`, `**/*.pem`, `**/*.key`, `**/.npmrc`, `**/.ssh/**`
  - `AbortSignal` cancellation support.
