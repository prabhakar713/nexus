# Critical Defects and Fixes

## Defect Found & Fixed During Independent Audit

### P2 — Missing Recipe Mappings in `DETECT_RULE_TO_RECIPES` (`NX-R006`, `NX-R010`)

- **Original Defect:** `NX-R006` (`process.assert`) and `NX-R010` (`import ... assert { ... }`) had working recipes in `src/recipes/index.ts` (`nexus.process-assert` and `nexus.import-assertions-to-attributes`), but were omitted from `DETECT_RULE_TO_RECIPES` in `src/compat/analyzer.ts`. As a result, `nexus intelligence-report` reported both findings as `Auto-Fix: manual` and lowered `migrationCoverage` and `manualRemediation` scores.
- **Affected Files:** `src/compat/analyzer.ts`, `test/intelligence-reporting.test.ts`
- **Fix:** Added `'NX-R006': ['nexus.process-assert']` and `'NX-R010': ['nexus.import-assertions-to-attributes']` to `DETECT_RULE_TO_RECIPES`.
- **Verified Result:** Re-running `node dist/cli/index.js intelligence-report` on `express-node16-app` and `fastify-esm-app` now reports `nexus.process-assert` and `nexus.import-assertions-to-attributes`, updating readiness scores from `68/100` to `73/100` and `72/100` to `84/100` respectively.
