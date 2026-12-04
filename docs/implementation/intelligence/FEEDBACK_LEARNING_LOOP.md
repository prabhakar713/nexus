# Feedback Learning Loop

**Module:** `src/intelligence/migration-intelligence.ts` (`MigrationOutcomeStore.getRecipeEffectiveness`)

## Feedback Classification & Technical Success Invariant

```mermaid
flowchart LR
  A["developer-accepted"] -->|"acceptance count only"| E["RecipeEffectivenessStats"]
  R["developer-rejected"] -->|"rejection count only"| E
  VP["validation-passed"] -->|"increments technicalSuccessRate"| E
  VF["validation-failed / rollback-performed"] -->|"decrements technicalSuccessRate"| E
```

Developer acceptance alone (`validationOutcome: 'not-run'`) NEVER increments `validatedPassCount` or `technicalSuccessRate`.
