# Baseline Comparison Engine (`BASELINE_COMPARISON_ENGINE.md`)

`baselineComparison` in `ValidationPipelineV2Report` compares `sourceRuntime` vs `targetRuntime` across `install`, `build`, `unit-tests`, `integration-tests`, `startup`, and `health-check`, classifying each delta as `same-pass`, `pre-existing-failure`, `migration-regression`, `newly-passing`, or `not-comparable`. Pre-existing failures are never mislabeled as migration regressions.
