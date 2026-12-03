# Migration Outcome Tracking

**Module:** `src/intelligence/migration-intelligence.ts` (`MigrationOutcomeStore`, `anonymizeProjectId`)

## Privacy & Retention Controls

- **No Source Code or Secrets:** Only `projectHash` (SHA-256 prefix via `anonymizeProjectId`), runtime versions, finding counts, recipe IDs, validation outcomes, and `INTELLIGENCE_VERSIONS` are recorded.
- **Deletion:** `deleteByProjectHash(projectHash)` removes all records for a repository.
- **Retention:** `pruneExpired(maxAgeDays)` removes expired records.
