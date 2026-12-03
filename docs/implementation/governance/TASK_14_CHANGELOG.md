# Task 14 Changelog

## Enterprise Migration Governance, Policy Management & Compliance Engine

### Added
- `src/enterprise/compliance-governance.ts`: `resolveEffectivePolicies`, `evaluateGovernanceCompliance`, `GovernanceAuditLog`, `authorizeGovernanceAction`.
- `test/governance-compliance.test.ts`: Automated tests for scope precedence, mandatory security non-weakening, runtime/dependency/validation policies, expired waivers, audit trail, RBAC, and CLI.
- `docs/implementation/governance/*.md`: 13 Task 14 reference documents.

### Changed
- `src/cli/register-intelligence.ts`: Registered `nexus governance-check <projectDir>`.
- `src/sdk/index.ts`: Exported Task 14 governance and compliance APIs.
- `README.md`: Updated verified test file count to `259 / 259`.
