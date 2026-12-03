# Governance Test Coverage

**Test Suite:** `test/governance-compliance.test.ts`

## Verified Scenarios

1. Scope precedence (`organization` -> `team`) and refusal to weaken `mandatorySecurity: true` policies.
2. Runtime (`minimumNodeMajor`, `disallowedNodeMajors`), dependency (`packageDenylist`), and validation (`requireValidationPass`) policy violations.
3. Expired exception detection (`exceptionStatus: 'expired'`, `expiredWaivers`).
4. Governance audit log persistence (`GovernanceAuditLog`).
5. Backend RBAC permission checks (`auditor` rejected, `platform-admin` allowed) and `nexus governance-check` CLI integration.
