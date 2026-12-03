# AST Performance Benchmark (`AST_PERFORMANCE_BENCHMARK.md`)

## Measured Results (120-File Synthetic Monorepo, macOS `arm64`, Node `v24.22.3`)
Executed via [test/ast-intelligence.test.ts](file:///Users/BOSS/Downloads/NBD-X/nexus/test/ast-intelligence.test.ts):

| Metric | Measured Value | Notes |
|---|---|---|
| Total files scanned | `120` | 120 workspace packages (`pkgs/p-0`..`p-119`) |
| Skipped by `hasCandidateAstTokens()` pre-filter | `114` | `ts.preProcessFile` + token index avoided `ts-morph` AST on clean files |
| Parsed with `ts-morph` AST (cold) | `6` | Only files with candidate Node APIs/imports |
| **Cold `analyzeAstProject()` duration** | **`11.08 ms`** | Reusable `Project` instance + `removeSourceFile()` per file |
| **Warm `analyzeAstProject()` duration** | **`4.09 ms`** | SHA-256 content-hash `AST_CACHE` (`cacheHits = 6`) |
