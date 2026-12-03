# Migration Intelligence Testing

**Test Suite:** `test/migration-intelligence.test.ts`

## Verified Test Coverage

1. Versioned KB querying and `compareKnowledgeVersions()` diffing.
2. Cross-project pattern promotion requiring `>= 2` distinct projects and `>= 1` validated success.
3. Outcome tracking separating `developer-accepted` from `validation-passed` technical success.
4. Privacy deletion (`deleteByProjectHash`) and retention pruning (`pruneExpired`).
5. Deterministic recommendation ranking with `whySelected` and `whyAlternativesNotPreferred`.
6. Confidence calibration (`overstates-reliability` detection), AI deterministic fallback, secret redaction, and dashboard aggregation.
