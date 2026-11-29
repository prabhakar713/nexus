# NEXUS Pilot Metrics & Measurement

All measurements below are derived directly from `test/phase16-pilot-program.test.ts` (sample size `n = 6` sanitized pilot profiles) and `vitest` (`n = 200` test files). No external human survey data was fabricated.

| Metric | Formula | Measured Result | Sample Size / Source |
|---|---|---|---|
| **Migration Completion (Auto-Pass)** | Fully passing post-migration test runs / Total profiles | **5 / 6 (83.3%)** | `n = 6` (`phase16-pilot-program.test.ts`) |
| **Test Pass Rate (After Auto-Only)** | Profiles passing `npm test` after SAFE rewrites / Total profiles | **5 / 6 (83.3%)** (Profile E intentionally requires manual `util.isError` fix) | `n = 6` (`phase16-pilot-program.test.ts`) |
| **Manual Intervention Rate** | Profiles requiring manual code remediation / Total profiles | **1 / 6 (16.7%)** (Profile E) | `n = 6` (`phase16-pilot-program.test.ts`) |
| **Transformation Precision (SAFE)** | Correct `SAFE` rewrites / Total `SAFE` rewrites applied | **100%** (0 broken tests on Profiles A, C, D, F) | `n = 4` rewritten profiles |
| **False-Positive Rate (SAFE)** | Incorrect `SAFE` rewrites / Total `SAFE` rewrites | **0%** | `n = 4` rewritten profiles |
| **Rollback Success Rate** | Byte-for-byte restored files / Total rollback files | **100%** | `n = 4` rewritten profiles |
| **Idempotency Rate** | Re-runs producing `0` additional `SAFE` edits / Total profiles | **6 / 6 (100%)** | `n = 6` (`phase16-pilot-program.test.ts`) |
| **Cross-Interface Consistency** | Matching finding counts across SDK & HTTP API | **100%** | `n = 1` cross-interface run |
