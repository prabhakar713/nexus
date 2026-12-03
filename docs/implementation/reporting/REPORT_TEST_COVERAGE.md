# Reporting Test Coverage

**Test Suite:** `test/intelligence-reporting.test.ts`

## Verified Scenarios

1. **Unified Findings & 7-Part Explainability**
   - Generates `NXU-` prefixed findings across AST, compatibility, and dependency engines.
   - Verifies every finding contains `whatDetected`, `whereDetected` (with `file:line`), `whyItMatters`, `howToVerify`, and `risk.overallRisk`.
2. **Readiness Scoring Cap & What-If Simulation**
   - Confirms `validationStatus === 'not-run'` caps `readinessScore <= 90`.
   - Confirms empty repositories without validation do not receive `100/100`.
   - Verifies `scoring.whatIfResolving(findingId)` returns non-negative delta when resolving a critical finding.
3. **CI Policy Gates**
   - Confirms `policyResult.passed === false` and `policyResult.exitCode === 1` when critical findings exist or `requireValidationPass: true` is unmet.
   - Confirms `exitCode === 0` for clean repos without failing policy gates.
4. **All 5 Export Formats**
   - `json` (`schema === 1`)
   - `md` (`# NEXUS Migration Intelligence Report`)
   - `html` (`<!doctype html>`)
   - `csv` (`findingId,ruleId,file`)
   - `sarif` (`version === '2.1.0'`)
5. **CLI Integration**
   - Executes `nexus intelligence-report <dir> --from 18 --to 24 --format md` via `runCli(registerIntelligence, ...)` and checks `exitCode === 0` and `Readiness Score:` output.
