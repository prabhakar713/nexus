# Recommended Implementations & Architectural Blueprints (Part 6)

> **Note:** These are concrete design blueprints for future implementation phases. Per Task 1 rules, **no Nexus source code has been modified**.

---

## 1. Two-Pass `ProjectScanner` + `ModuleSymbolGraph` (Inspired by `openrewrite` & `knip`)

### Problem Solved
Eliminates Nexus's per-file blindness (`src/detect/index.ts`) where helper wrappers, re-exports, and `package.json#scripts` binaries are missed or marked `UNPROVEN`.

### Proposed Interfaces
```ts
export interface ProjectFacts {
  /** Resolved module graph mapping absPath -> imports/exports/re-exports */
  moduleGraph: Map<string, {
    imports: Array<{ specifier: string; resolvedPath: string | null; isNodeBuiltin: boolean }>;
    exports: Map<string, { kind: 'function' | 'const' | 'reexport'; wrapsNodeApi?: string }>;
  }>;
  /** Binaries invoked in package.json#scripts (parsed via unbash or minimal shell tokenizer) */
  scriptBinaries: Set<string>;
  /** Global polyfills/monkey-patches detected across entry files */
  globalPatches: Set<string>;
}

export interface TwoPassDetector {
  id: string;
  scanProjectFacts?(ctx: ScanFileContext): void; // Pass 1 (read-only)
  detectWithFacts(file: SourceFile, facts: ProjectFacts): DetectFinding[]; // Pass 2
}
```
- **Verification Strategy:** Fixture tests with a `lib/legacy-crypto.ts` wrapper exporting `encrypt()` (`crypto.createCipher`) imported by `src/handler.ts`; Pass 1 records `encrypt -> crypto.createCipher` and Pass 2 surfaces findings at both definition and call sites.

---

## 2. Fast Syntax Pre-Filter Before `ts-morph` (Inspired by `ast-grep` & `knip`)

### Problem Solved
Avoids constructing heavy `ts-morph` ASTs on files that do not import or reference any relevant Node built-in or pattern, while preserving `ts-morph` + `SiteBuilder` for exact edits and `--type-aware` checks.

### Proposed Design
1. Maintain a precomputed `Set<string>` of candidate module specifiers (`crypto`, `fs`, `url`, `util`, `tls`, `http`, `http2`, `zlib`, `repl`, `dns`, `sys`, `buffer`) and global identifiers (`Buffer`, `SlowBuffer`, `process`) derived from `ALL_RULES` + `RECIPES`.
2. In `detectInDir()` (`src/detect/index.ts`), run a fast `oxc-parser` (or lexical/import pre-scan) pass to skip `ts-morph` `createSourceFile` on files with zero candidate matches.
3. Keep `SiteBuilder` (`src/core/runner.ts`) as the single source of truth for non-overlapping byte-span edits so byte preservation (`verifyOutsideRanges`) remains 100% intact.

---

## 3. Parameterized Multi-Target Hop Planner (Fixing Hardcoded `TARGET_MAJOR = 24`)

### Problem Solved
Removes the compile-time `TARGET_MAJOR = 24` bottleneck (`src/core/target.ts`, `src/kb/index.ts`, `src/baseline/compare.ts`) so enterprises can run `14 -> 18`, `18 -> 20`, `20 -> 22`, `22 -> 24`, or `24 -> 26` migrations.

### Proposed Design
- Replace `TARGET_MAJOR` constant exports with `DEFAULT_TARGET_MAJOR = 24` and pass `targetMajor: number` explicitly through `PlanOptions`, `HopOptions`, and `CompareOptions`.
- Filter `ALL_RULES` and `RECIPES` by `fromMajor < rule.appliesTo <= targetMajor` (already partially modeled in `selectRecipesForTransition(from, to)` in `src/recipes/all.ts`).

---

## 4. `ncu --doctor`-Style Recipe & Dependency Bisection on Test Failure

### Problem Solved
When `nexus upgrade --apply --execute` fails `tests` after applying multiple recipes or dependency bumps in a single hop, engineers currently have to manually inspect which change broke the build.

### Proposed Design
- On `tests` failure in `runValidationPipeline()` (`src/healing/validation-pipeline.ts`), offer `--bisect`:
  1. Start from the hop's clean `beforeSha256` snapshot (`src/enterprise/rollback.ts`).
  2. Binary-search the applied recipe/dependency list (`O(log N)` runs of `npm test` inside `scriptEnv()`).
  3. Report the minimal culprit recipe ID or package upgrade in `MigrationReport.culprit` and leave the tree either rolled back or with only passing changes applied.

---

## 5. Offline-Safe Packument Indexer for `data/dependency-compat.json`

### Problem Solved
Reduces the **102/200** `unknown` Node 24 records in `data/dependency-compat.json` and expands `verified-empirical` coverage without adding live network calls to the Nexus CLI runtime.

### Proposed Design
- Create a maintainer/CI script (`scripts/refresh-compat-db.mjs`) using `@streamparser/json` (`npm-check-updates` pattern) to stream packument metadata (`versions[*].engines.node`, `deprecated`, `gypfile`, `os`, `cpu`) from the npm registry, followed by an isolated Docker/NVM smoke-import harness (`node -e "import('pkg')"` on Node 18/20/22/24).
- Re-sign `data/dependency-compat.sha256` via `src/core/data-pin.ts` so the Nexus CLI stays 100% offline, deterministic, and integrity-verified.

---

## 6. Porting High-Value `v22-to-v24` Recipes (`nodejs/userland-migrations` Parity)

Prioritized recipes to add to `src/recipes/` (using `ts-morph` + `SiteBuilder` with Nexus's `SAFE`/`REVIEW` confidence gates):
1. `nexus.util-log-to-console-log` (`NX-R008`, DEP0059) — rewrite `util.log(...)` -> `console.log(new Date().toISOString(), ...)` when proven Node `util` import.
2. `nexus.tls-create-secure-pair` (`NX-R002`, DEP0064) — detect/migrate `tls.createSecurePair` to `new tls.TLSSocket(...)` with `REVIEW` gate for custom credential options.
3. `nexus.fs-rmdir-recursive` (`NX-R014`, DEP0147) — rewrite `fs.rmdir(p, { recursive: true })` -> `fs.rm(p, { recursive: true })` (and `rmdirSync` -> `rmSync`).
4. `nexus.fs-truncate-fd` (`NX-R015`, DEP0081) — promote typed `number` `fd` arguments (`--type-aware` / `SAFE`) to `fs.ftruncate(fd, ...)`.
