# Migration Approval Workflows

**Modules:** `src/enterprise/compliance-governance.ts`, `src/enterprise/policy-engine.ts`

## Risk-Gated Approval Rules

- `maxCriticalFindings` and `requireApprovalForHighRisk` govern whether critical/high-risk changes can proceed.
- Developer or reviewer approval is recorded in `GovernanceAuditLog` (`action: 'approval-recorded'`), while technical correctness remains gated on runtime validation.
