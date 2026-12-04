# Task 12 Changelog

## Evidence-Driven, Self-Improving Migration Intelligence Engine

### Added
- `src/intelligence/migration-intelligence.ts`: `INTELLIGENCE_VERSIONS`, `compareKnowledgeVersions`, `queryVersionedKnowledgeBase`, `MigrationOutcomeStore`, `CrossProjectPatternStore`, `rankRecommendationsWithRationale`, `calibrateConfidence`, `explainFindingSafely`, `buildIntelligenceDashboardSummary`.
- `test/migration-intelligence.test.ts`: Automated tests for KB versioning, cross-project pattern threshold, feedback loop separation, privacy/retention, deterministic ranking, calibration, and AI fallback.
- `docs/implementation/intelligence/*.md`: 10 Task 12 reference documents.

### Changed
- `src/sdk/index.ts`: Exported all Task 12 intelligence APIs.
- `README.md`: Updated verified test file count to `257 / 257`.
