# Migration Scoring Model

**Module:** `src/reporting/intelligence-report.ts`
**Model Version:** `DEFAULT_SCORING_WEIGHTS.version` (`1.0.0`)

## Design Principles

1. **Deterministic & Transparent:** Every point is accounted for in `ReadinessScoreReport.breakdown` (`ScoreFactorBreakdown[]`).
2. **Never 100/100 Without Validation:** When `validationStatus` is `'not-run'` (or anything other than `'passed'`), `readinessScore` is capped at `<= 90`. An empty repository with zero static findings cannot receive 100/100 without passing runtime validation.
3. **Unknowns Never Count as Passed:** Unverified or unknown compatibility items do not receive full credit.
4. **Actionable What-If Simulation:** `scoring.whatIfResolving(findingId)` recomputes the score with that finding removed and returns `{ findingId, projectedScore, delta }`.

## Scoring Weights (`DEFAULT_SCORING_WEIGHTS`)

Total maximum score: **100 points** across 8 factors:

| Factor | Weight | Description |
| --- | ---: | --- |
| `runtimeCompatibility` | 20 | Runtime API & breaking-change findings from `analyzeCompatibilityV2` |
| `dependencyCompatibility` | 20 | Package compatibility across Node.js 14..24 from `analyzeEcosystemDependencies` |
| `nativeModules` | 10 | Native C++ addons / ABI rebuild risks (`node-gyp`, `prebuild`, N-API) |
| `configuration` | 10 | Runtime config alignment (`package.json` engines, `.nvmrc`, Docker, CI) |
| `migrationCoverage` | 10 | Proportion of findings covered by automated recipes |
| `manualRemediation` | 10 | Burden of findings requiring developer intervention |
| `validation` | 10 | Isolated runtime validation outcome (`passed` vs `not-run` / `failed`) |
| `evidenceQuality` | 10 | Analysis completeness and evidence confidence |

## Output Contract (`ReadinessScoreReport`)

- `modelVersion`: `'1.0.0'`
- `readinessScore`: `0..100` (capped at `90` when validation is not `'passed'`)
- `analysisCompletenessPct`: `0..100`
- `evidenceConfidence`: `'High' | 'Medium' | 'Low'`
- `validationStatus`: `ValidationOutcome | 'not-run'`
- `breakdown`: Array of `{ factor, maxPoints, earnedPoints, summary }`
- `whatIfResolving(findingId)`: Function returning `{ findingId, projectedScore, delta }`
