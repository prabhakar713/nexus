# Confidence Calibration

**Module:** `src/intelligence/migration-intelligence.ts` (`calibrateConfidence`)

## Metrics Computed

- `precision`, `recall`, `falsePositiveRate`, `falseNegativeRate`
- `acceptanceRate` vs `validationSuccessRate` (kept strictly separate)
- Per-tier diagnosis (`SAFE`, `REVIEW`, `UNPROVEN`): `'well-calibrated'`, `'overstates-reliability'` (e.g., `SAFE` accuracy < 85%), `'understates-reliability'` (e.g., `UNPROVEN` accuracy > 85%), or `'insufficient-data'`.
- Versioned by `INTELLIGENCE_VERSIONS.calibrationModelVersion`.
