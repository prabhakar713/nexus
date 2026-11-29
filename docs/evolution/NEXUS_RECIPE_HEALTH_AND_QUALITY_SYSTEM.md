# NEXUS Recipe Health & Quality System

Implemented in [recipe-health.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/intelligence/recipe-health.ts) (`evaluateRecipeHealth`) over [governance.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/src/recipes/governance.ts):

- **Lifecycle Stages:** `proposed` -> `suggested` -> `experimental` -> `validating` -> `validated` -> `approved` -> `deprecated` -> `disabled`.
- **Health States:** `healthy`, `degraded` (linked failures, false positives > 0, or failed fixtures), `stale-knowledge` (linked freshness alerts), and `disabled`.
- **Safety Guarantee:** `evaluateRecipeHealth()` is read-only and never silently modifies approved recipes when upstream intelligence changes.
