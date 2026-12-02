# 04 — Scanner Engine

**Diagrams:** [04-scanner-architecture.mmd](diagrams/04-scanner-architecture.mmd) · [05-file-discovery-filtering.mmd](diagrams/05-file-discovery-filtering.mmd) · [06-source-parsing.mmd](diagrams/06-source-parsing.mmd)

## How Scanning Works (`src/scanner/index.ts` & `src/core/files.ts`)
- **Discovery:** `listSourceFiles()` runs `fast-glob` with `SOURCE_GLOB = ['**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}']` and `SOURCE_IGNORE = ['**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**', '**/.git/**', '**/*.d.ts']`, returning sorted relative paths (**IMPLEMENTED**).
- **Unread Generated Directories:** `listUnreadGenerated(root)` records any `dist`, `build`, or `coverage` directories containing JS/TS files so the scan marks them skipped rather than silently claiming full coverage (**IMPLEMENTED**).
- **Large / Binary / Symlink Handling:** `readSourceFile(abs)` skips symbolic links, files over `2 MiB`, and files that fail strict UTF-8 round-trip (`!Buffer.from(decoded, 'utf8').equals(bytes)`), recording exact reasons in `FileStatus` (**IMPLEMENTED**).
- **Concurrency:** Scanning is **sequential** (`for (const rel of files)`) to keep memory deterministic; parallel worker-thread AST parsing is **NOT IMPLEMENTED** (**PROPOSED** for large monorepos).
