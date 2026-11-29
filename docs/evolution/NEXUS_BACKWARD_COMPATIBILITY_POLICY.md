# NEXUS Backward-Compatibility Policy

- **Public Contracts Audited:** CLI flags & exit codes (`0/1/2`), `MigrationEngine` / `createMigrationEngine()` SDK, `X-Nexus-Api-Version: 1.0` HTTP endpoints, `browser-extension/api-client.js` (`SUPPORTED_API_MAJOR = '1'`), and `--state-dir` JSON stores.
- **Compatibility Guarantees:**
  - All `1.x` minor releases preserve existing CLI flags, SDK signatures, and `1.0` HTTP contracts.
  - Persisted JSON stores (`portfolio.json`, `job-queue.json`, `workers.json`, `watchlist.json`, `failure-intel.json`, `release-collector.json`) include `schema: 1` or backward-compatible additive fields.
  - Breaking changes require a `MAJOR` bump, deprecation warning, and migration guide.
