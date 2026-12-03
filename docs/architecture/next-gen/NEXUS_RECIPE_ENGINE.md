# Nexus Migration Recipe Engine (Part 5)

---

## 1. Learning from `codemod` and `nodejs/userland-migrations`
- **`userland-migrations`:** Modular per-DEP recipes (`src/workflow.ts` + `codemod.yaml` + `workflow.yaml`) composed into a meta-recipe (`v22-to-v24`), with shared AST binding helpers (`@nodejs/codemod-utils`).
- **`codemod`:** Workflow DAGs (`crates/workflow/src/engine.rs`), curated filesystem sandboxing, and schema-validated recipe contracts.
- **Nexus Advantage to Preserve:** Confidence-gating (`SAFE` vs `REVIEW` vs `UNPROVEN`), `bankingSensitive` flag, byte-span `SiteBuilder` (`src/core/edit.ts`), and `applyPlan()` (`src/core/apply.ts`) pre-write SHA-256 verification.

---

## 2. Reusable Recipe Contract (`MigrationRecipeV2`)

A recipe **must not** modify source code unless every precondition is satisfied:

```ts
export interface MigrationRecipeV2 {
  recipeId: string;                     // e.g., "nexus.fs-rmdir-recursive"
  description: string;
  sourceMajor: number;                  // Minimum source major where pattern occurs
  targetMajor: number;                  // Major where target API is available (`outputFloor`)
  preconditions: {
    requiredModuleSystem?: 'commonjs' | 'esm' | 'any';
    minOutputNode?: string;             // e.g., "14.14.0" for fs.rm
    requireCleanGitOnApply: boolean;
    disallowBankingAutoApply: boolean;  // bankingSensitive
  };
  detect: (sf: SourceFile, ctx: RecipeContext) => Site[];
  transform: (sf: SourceFile, ctx: RecipeContext) => { text: string; edits: number; sites: Site[] };
  postconditions: Array<'verifyReparse' | 'verifyOutsideRanges' | 'idempotentSecondPass' | 'syntaxDiagnosticsClean'>;
  fixtures: { inputDir: string; expectedDir: string };
  rollbackStrategy: 'write-journal-and-external-bak';
  confidenceLevel: 'SAFE' | 'REVIEW' | 'UNPROVEN';
}
```

---

## 3. Supported Migration Modes

1. **Single-file migrations:** Intra-file AST rewrites (`RECIPES`, `OPT_IN_RECIPES`) via `SiteBuilder`.
2. **Multi-file migrations:** 2-pass `ScanningRecipe`-style recipes (e.g., updating a shared helper module export + all callers using `ModuleSymbolGraph`).
3. **Multi-step migrations:** Hop-by-hop execution (`src/upgrade/hops.ts`: `14 -> 16 -> 18 -> 20 -> 22 -> 24`) with per-hop git commit & verification.
4. **Conditional migrations:** Guarded by `outputFloor` (`fs.rm` requires `>= 14.14.0`), `moduleSystem` (`process.mainModule` only in `commonjs`), and `--type-aware` (`fs.truncate(fd)` only when `fd` is `number`).
5. **Dependency migrations:** Coordinated `package.json` / lockfile upgrade recommendations (`src/deps/plan.ts`) paired with code recipes (`express-5`, `jest-upgrade`).
6. **Configuration migrations:** `CONFIG_RECIPES` (`Dockerfile*`, `.nvmrc`, CI YAML, `tsconfig.json` via `jsonc-parser`).
7. **Manual migration instructions:** `nexus.suggest.*` (`src/recipes/suggest/index.ts`) and `REVIEW` sites never auto-mutate; they emit step-by-step instructions, evidence, and validation steps.
