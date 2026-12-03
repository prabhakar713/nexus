# Dependency Upgrade Planner (`DEPENDENCY_UPGRADE_PLANNER.md`)

- Wraps `planDependencyUpgrade()` (`src/deps/planner.ts`) with the 7-way `RecommendationCategory` (`safe-patch`, `minor-upgrade`, `major-upgrade`, `runtime-compat-required`, `manual-review-required`, `no-upgrade-required`, `unknown-compatibility`).
- Generates deterministic `upgradeOrder` sorted by risk/priority, isolates `manualReviewRequired`, and preserves `dryRunManifestPatch` (`enginesNode`, `proposedDependencies`) + `linkedRecipes`.
