# Governance Security and Permissions

**Modules:** `src/enterprise/compliance-governance.ts` (`authorizeGovernanceAction`), `src/control-plane/rbac.ts`

## Backend RBAC Enforcement

`authorizeGovernanceAction(role, action)` delegates directly to `assertAuthorized(role, action)` from `src/control-plane/rbac.ts`, enforcing least-privilege backend checks across `platform-admin`, `migration-admin`, `repo-owner`, `app-team`, `security-reviewer`, `approver`, and `auditor` roles before mutations execute.
