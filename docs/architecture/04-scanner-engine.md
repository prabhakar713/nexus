# 04 — Scanner Architecture & File Discovery

**Diagrams:** [04-scanner-architecture.mmd](diagrams/04-scanner-architecture.mmd) · [05-file-discovery-filtering.mmd](diagrams/05-file-discovery-filtering.mmd) · [06-source-parsing.mmd](diagrams/06-source-parsing.mmd)

NEXUS separates **environment/manifest scanning** (`src/scanner/index.ts`) from **source-file discovery and safe reading** (`src/core/files.ts`, `src/core/config-read.ts`).

---

## 1. File Discovery & Filtering (`src/core/files.ts`)

- **Source Globs (`SOURCE_GLOB`):** `['**/*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}']`
- **Default Ignores (`SOURCE_IGNORE`):** `['**/node_modules/**', '**/dist/**', '**/build/**', '**/coverage/**', '**/.git/**', '**/*.d.ts']`
- **Symlink Policy:** `fast-glob` is always invoked with `onlyFiles: true` and `followSymbolicLinks: false`. `readSourceFile(abs)` additionally runs `lstatSync(abs).isSymbolicLink()` and skips symlinks (`reason: 'symbolic link'`).
- **Generated Directory Accounting:** `listUnreadGenerated(root)` separately scans `**/dist/**`, `**/build/**`, and `**/coverage/**` (ignoring `node_modules` and `.git`) and reports unique generated directory prefixes in `skipped` (`reason: 'generated directory'`) so coverage reports transparently disclose unread build artifacts.
- **Deterministic Ordering:** Every `fast-glob` result is `.sort()`ed before processing so finding order and `MIG-NNN` IDs are reproducible across OSes.

---

## 2. Large Files, Binary/Encoding Guards & Config Safety

- **2 MiB Size Cap (`MAX_FILE_BYTES = 2 * 1024 * 1024`):**
  - `readSourceFile(abs)` checks `statSync(abs).size > MAX_FILE_BYTES`; oversized files are skipped (`reason: 'larger than 2 MiB'`) rather than exhausting V8 heap during `ts-morph` parsing.
  - `scanProject()` applies `MAX_SCAN_LINE = 4096` when regex-scanning `Dockerfile*` lines to prevent ReDoS/catastrophic backtracking on minified blobs.
- **Strict UTF-8 Verification & BOM Stripping:**
  - `readSourceFile()` reads raw `bytes = readFileSync(abs)`, decodes `decoded = bytes.toString('utf8')`, and verifies `Buffer.from(decoded, 'utf8').equals(bytes)`. Binary or invalid UTF-8 files are skipped (`reason: 'not valid UTF-8'`).
  - Leading `\uFEFF` BOM is stripped (`bom: true`) so AST character offsets align with body text.
- **Safe Config Reading (`src/core/config-read.ts`):**
  - `readConfigText(abs, maxBytes?)` checks `configKind(abs)` (`'file' | 'symlink' | 'other' | 'missing'`) and opens files with `constants.O_RDONLY | constants.O_NOFOLLOW` where supported (mapping `ELOOP`/`EMLINK` to `'symlink'`).

---

## 3. Parsing Architecture (`src/core/project.ts` & `src/detect/index.ts`)

- **In-Memory `ts-morph` Project (`newAnalysisProject()`):**
  ```ts
  new Project({
    useInMemoryFileSystem: true,
    skipLoadingLibFiles: true,
    compilerOptions: { allowJs: true, checkJs: false },
  })
  ```
  `skipLoadingLibFiles: true` is a deliberate architectural choice: it prevents TypeScript's default DOM `lib.d.ts` globals (such as Web `crypto`) from merging with or shadowing local/Node module bindings during static resolution.
- **Execution Model (`IMPLEMENTED` vs. `NOT IMPLEMENTED`):**
  - **Sequential per-file loop (`IMPLEMENTED`):** `detectInDir()` iterates `for (const rel of files)` sequentially on the main event loop.
  - **Memory bounding (`IMPLEMENTED`):** Each file is mounted at `'/' + rel.replace(/\\/g, '/')`, analysed via `analyseSourceFile(sf, rel)`, and immediately evicted via `project.removeSourceFile(sf)` (in `runner.ts`'s `analyseFile()`, eviction sits inside `try ... finally`).
  - **In-process `worker_threads` parallelism (`NOT IMPLEMENTED` / `PROPOSED`):** Cross-repo parallelism exists at the campaign/control-plane level (`runCampaignWaves()`, `runRemoteWorkerOnce()`), not per-file within a single `detectInDir()` call.

---

## 4. Project Scanner (`src/scanner/index.ts`)

`scanProject(rootDir)` inspects non-AST project metadata:
- Root `package.json` (`engines.node`, `dependencies`, `devDependencies`, `scripts`, `packageManager`)
- Node version pins across nested `package.json`, `.nvmrc`, `.node-version`, `.tool-versions`, `Dockerfile*`, `docker-compose*.{yml,yaml}`, and Kubernetes/Helm manifests (`k8sNodePins()`)
- Lockfile-based package manager detection (`npm`, `yarn`, `pnpm`)
- CI configs (`.github/workflows/*.{yml,yaml}`, `Jenkinsfile*`, `.gitlab-ci.yml`) and process managers (PM2 `ecosystem.config.*`, systemd `**/*.service`)
- Native addon hints (`NATIVE_HINTS`, e.g., `node-gyp`, `prebuild`, C++ bindings)

---

## 5. Error Collection & Performance Bottlenecks

- **Per-File Isolation:** Both `detectInDir()` and `scanProject()` isolate file-level failures (`readSourceFile` skips go to `skipped`; thrown parse/analysis exceptions go to `errors` and `statuses: { status: 'error' }`) without aborting the entire scan.
- **Duplicate Files:** Deduplication is path-based (`configFiles` filters out paths already in `files` unless matching `/ecosystem\.config\./`); content-identical duplicate files at different paths are scanned independently (though `FileSystemDetectCache` keys by `fileKey` + `sha256(bytes)`).
- **Primary Bottlenecks:**
  1. Single-threaded `ts-morph` parsing on cold cache (`FileSystemDetectCache` eliminates repeat-run AST parsing for unchanged files).
  2. `buildReport()` creates a second `ts-morph` `Project` pass to compute `fingerprintSourceFindings()` per unique finding file rather than computing fingerprints inside `detectInDir()`'s first pass.
