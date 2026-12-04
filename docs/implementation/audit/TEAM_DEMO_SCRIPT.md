# Team Demo Script

## Part A–B: Problem & Architecture
- **Explain:** Why Node.js 14–24 migrations break (`process.assert` removed in Node 23/24, import assertions -> attributes in Node 22+, native ABI mismatches, restrictive `engines`).
- **Source Files:** `src/scanner/index.ts`, `src/ast/intelligence.ts`, `src/deps/ecosystem-intel.ts`, `src/core/runner.ts`, `src/reporting/intelligence-report.ts`.

## Part C–E: Live Scanning, Detection & Recommendations
- **Command:** `node dist/cli/index.js intelligence-report test/fixtures/e2e-corpus/express-node16-app --from 16 --to 24 --format md`
- **Real Output:** Readiness Score `73/100`, Completeness `80%`, `NX-R004` (`nexus.slowbuffer`), `NX-R006` (`nexus.process-assert`), `NX-R009` (`nexus.util-is-array`), `NX-R055` (`manual`).

## Part F–H: Transformation, Runtime Validation & Final Report
- **Show:** `test/e2e-orchestrator-matrix.test.ts` running `express-node16-app` on real Node `v16.20.2` (pass) -> unfixed `v24.22.3` (fail: `migration-regression`) -> `runRecipes` (`nexus.process-assert`, `nexus.util-is-array`) -> fixed `v24.22.3` (unit tests + live HTTP `/health` `200` pass).
- **Disclose Limitations:** Node 14/18/20/22 and Docker are not installed on this local macOS arm64 host; those transitions run in CI (`.github/workflows/e2e-matrix.yml`).
