# Automated Fix Generation Engine

**Modules:** `src/recipes/index.ts`, `src/recipes/config/index.ts`, `src/commands/fix.ts`, `src/commands/suggest.ts`, `src/healing/fix-workflow.ts`, `src/healing/auto-repair.ts`

## Automation Classifications
- `fully-automatic`: Deterministic `ts-morph` AST recipes with `SAFE` confidence (`verifyOutsideRanges` + `verifyReparse`).
- `automatic-with-approval`: Structural/config/Kafka/tsconfig proposals (`FixProposal`) requiring explicit user approval before write.
- `assisted-manual`: Guided findings with evidence and validation steps.
- `manual-only`: Runtime/architectural advisories requiring developer verification.

Every `FixProposal` records `originalCode`, `proposedCode`, `reason`, `evidence`, `riskLevel`, `filesAffected`, `expectedImpact`, `validationSteps`, and `automationClass`.
