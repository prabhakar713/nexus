# Autonomous Migration Diagnostics

Implemented in `src/healing/diagnostics.ts` and exposed via `nexus diagnose <projectDir>`.

## What It Evaluates
- **Environment & Runtime:** `scanProject()` (`src/scanner/index.ts`)
- **Compatibility Intelligence:** `analyzeCompatibility()` (`src/compat/analyzer.ts`)
- **Dependencies, Native ABI & Frameworks:** `planDependencyUpgrade()` (`src/deps/planner.ts`)
- **Recipe Conflicts:** `detectRecipeConflicts()` (`src/core/recipe-conflicts.ts`)
- **Overall Risk:** `evaluateMigrationRisk()` (`src/enterprise/risk-gates.ts`)

Outputs both structured JSON (`--json`) and human-readable Markdown (`--md-out <file>`).
