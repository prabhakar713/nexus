# Knowledge Versioning

**Module:** `src/intelligence/migration-intelligence.ts` (`INTELLIGENCE_VERSIONS`, `compareKnowledgeVersions`)

## Tracked Version Manifest (`IntelligenceVersionManifest`)

- `knowledgeBaseVersion`: `'2026.12.0'`
- `ruleVersion`: `'2.0.0'`
- `recipeVersion`: `'1.2.0'`
- `scoringModelVersion`: `'1.0.0'`
- `recommendationModelVersion`: `'1.0.0'`
- `calibrationModelVersion`: `'1.0.0'`

Every recorded `MigrationOutcomeRecord` and `AiAssistedExplanation` embeds `INTELLIGENCE_VERSIONS` for reproducibility, and `compareKnowledgeVersions(a, b)` diffs manifests across releases.
