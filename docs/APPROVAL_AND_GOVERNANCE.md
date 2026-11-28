# Approval Workflows & Enterprise Policy Governance

Implemented in `src/control-plane/governance.ts`.

## Controls
- **RBAC (`assertAuthorized`):** Enforces role permissions at the API and execution layers (`platform-admin`, `migration-admin`, `repo-owner`, `app-team`, `security-reviewer`, `approver`, `auditor`).
- **Policy Inheritance (`mergePolicies`):** Merges `Organization → Business Unit → App Group → Repository` policies without allowing child levels to weaken stricter security settings.
