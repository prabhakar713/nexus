# Recommendation Ranking

**Module:** `src/intelligence/migration-intelligence.ts` (`rankRecommendationsWithRationale`)

## Deterministic Scoring Formula

Each candidate recommendation is scored deterministically from:
- `severity` (`critical`: 40, `high`: 30, `medium`: 20, `low`: 10)
- `confidence` (`SAFE`: 25, `REVIEW`: 12, `UNPROVEN`: 5)
- `recipeId` availability (+10)
- Historical `technicalSuccessRate` from validated runs (up to +20)
- Evidence count (up to +10)
- Penalties for `complexity` and `sideEffectRisk` (`low`: 0, `medium`: -5, `high`: -12)

Every returned `RankedRecommendation` includes `whySelected` and `whyAlternativesNotPreferred`.
