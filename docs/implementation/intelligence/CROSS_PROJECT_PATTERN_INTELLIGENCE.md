# Cross-Project Pattern Intelligence

**Module:** `src/intelligence/migration-intelligence.ts` (`CrossProjectPatternStore`)

## Multi-Project Generalization Rule

```mermaid
flowchart LR
  O["observe(patternId, projectHash, validatedSuccess)"] --> C{"observedProjects >= 2 AND validatedSuccesses >= 1?"}
  C -- "No" --> S["candidate-single-project"]
  C -- "Yes" --> V["verified-cross-project"]
```

A pattern observed in only a single repository stays `'candidate-single-project'` and is never generalized into cross-project recommendations until verified across at least two distinct anonymized repositories.
