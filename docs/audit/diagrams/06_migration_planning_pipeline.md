# 6. Migration Planning Pipeline

```mermaid
flowchart TD
  PROJ["Project Root"] --> SCAN["scanProject()"]
  PROJ --> SEM["analyzeSemanticCompatibility()"]
  PROJ --> DEP["analyzeDependencyIntelligence()"]
  PROJ --> PATH["compareMigrationPaths() (direct vs sequential LTS hops)"]
  SCAN --> PLANNER["buildMigrationExecutionPlan() (src/intelligence/migration-planner.ts)"]
  SEM --> PLANNER
  DEP --> PLANNER
  PATH --> PLANNER
  PLANNER --> ORDER["selectRecipesForTransition() + orderRecipesByDependency()"]
  ORDER --> RISK["evaluateMigrationRisk()"]
  RISK --> OUT["MigrationExecutionPlan (steps, hops, recipes, complexity, risk)"]
```
