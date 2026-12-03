# Performance & Scalability Benchmarks

**Test Suite:** `test/e2e-deps-security-perf.test.ts`

## Measured Benchmark Methodology

The E2E scalability suite generates isolated synthetic repositories of **10 files** (small) and **150 files** (medium) and measures wall-clock latency via `performance.now()` across:
- `scanProject(dir)`
- `buildEnterpriseMigrationReport(dir, { fromMajor: 18, targetMajor: 24 })`

All timings are measured live during test execution (completed in ~339 ms total for both repositories on macOS arm64, Node.js `v24.22.3`); no synthetic or extrapolated benchmark numbers are claimed.
