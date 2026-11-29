# NEXUS Migration Failure Intelligence

Implemented in [failure-intelligence.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/intelligence/failure-intelligence.ts) (`FailureIntelligenceStore`):

- **12 Failure Categories:** `incorrect-project-detection`, `incorrect-dependency-analysis`, `missing-breaking-change-rule`, `incorrect-ast-transform`, `framework-incompatibility`, `typescript-compile-failure`, `native-addon-failure`, `package-install-failure`, `build-failure`, `runtime-regression`, `rollback-failure`, `config-mismatch`.
- **Privacy & Secret Redaction:** `recordFailure()` applies `redactSecrets()` and caps summaries at `500` chars; zero source code is stored.
- **Regression Linking:** Links each failure to `recipeId` / `kbId` and generates a `regressionFixtureHint` path (`test/regressions/<category>-<id>.test.ts`).
