# 03 — Scan Lifecycle

**Diagram:** [03-scan-lifecycle.mmd](diagrams/03-scan-lifecycle.mmd)

When a developer runs `nexus scan <dir>` or `nexus analyze <dir>`:
1. **CLI Dispatch (`src/cli/index.ts`):** Commander routes `scan` -> `scanProject(projectDir)` or `analyze` -> `scanProject(projectDir)` + `detectInDir(projectDir)`. `assertProjectDir(projectDir)` verifies the path is a readable directory (`exit 2` on failure).
2. **File Discovery (`src/core/files.ts`):** `listSourceFiles(root)` and `listMatching(root, glob, ignore)` enumerate sorted relative paths via `fast-glob` with `followSymbolicLinks: false`.
3. **Safe File Reading (`readSourceFile` in `src/core/files.ts`):** Rejects symlinks, files `> 2 MiB` (`MAX_FILE_BYTES`), and non-UTF-8 files; splits off UTF-8 BOM (`\uFEFF`).
4. **AST & Config Analysis (`detectInDir` in `src/detect/index.ts`):** Creates an in-memory `ts-morph` project (`newAnalysisProject()`), parses each file sequentially, runs `analyseSourceFile(sf, rel)`, and immediately calls `project.removeSourceFile(sf)` to bound memory.
5. **Verdict & Egress (`src/core/confidence.ts`, `src/core/egress.ts`):** Aggregates `countsBySeverity`, `coverage`, and `decideVerdict()` (`CLEAN | FINDINGS | INCONCLUSIVE`), filters output for secrets, and prints JSON (`exit 0`, `1`, or `2`).
