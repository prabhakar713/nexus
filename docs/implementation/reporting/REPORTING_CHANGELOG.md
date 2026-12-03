# Reporting Changelog

## Task 8 — Intelligent Migration Scoring, Explainability & Enterprise Reporting Engine

### Added
- `src/reporting/intelligence-report.ts`:
  - `UnifiedFinding` schema with evidence provenance and deduplication.
  - 7-part `FindingExplanation` builder.
  - Multi-dimensional `RiskClassification` separating severity, likelihood, confidence, blast radius, and effort.
  - 8-factor `scoreMigrationReadiness` (`DEFAULT_SCORING_WEIGHTS` v`1.0.0`) with `<= 90` cap without validation and `whatIfResolving`.
  - `evaluateCiPolicyGates` returning deterministic `0 | 1` exit codes.
  - `buildEnterpriseMigrationReport` and `renderEnterpriseReport` (`json`, `md`, `html`, `csv`, `sarif`).
- `test/intelligence-reporting.test.ts`: Unit and CLI integration tests for Task 8.
- `docs/implementation/reporting/*.md`: 9 architectural and operational reference documents.

### Changed
- `src/cli/register-intelligence.ts`: Registered `nexus intelligence-report` command.
- `src/sdk/index.ts`: Exported Task 8 reporting functions and types.
- `README.md`: Updated test file count to `252 / 252`.
