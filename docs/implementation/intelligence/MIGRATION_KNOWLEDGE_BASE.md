# Migration Knowledge Base

**Modules:** `src/kb/index.ts`, `src/intelligence/migration-intelligence.ts`
**Data Sources:** `data/knowledge-base.json`, `data/knowledge-base-details.json`

## Schema & Querying

`queryVersionedKnowledgeBase({ fromMajor, toMajor, category })` wraps verified KB entries with:
- `knowledgeVersion` (`INTELLIGENCE_VERSIONS.knowledgeBaseVersion`)
- `relatedRecipes` (`detectRuleIds`)
- `validationStrategy` (`'unit-tests + target-runtime-execution'` for `must-fix`, `'unit-tests'` otherwise)
- Official `source` references, `evidence` (`'verified' | 'second-hand'`), and `classification`.
