# Dependency Governance

**Modules:** `src/enterprise/compliance-governance.ts`, `src/deps/ecosystem-intel.ts`

## Controls

- `packageDenylist` / `packageAllowlist`
- `maxHighRiskDeps` threshold
- Evaluates `EnterpriseMigrationReport.dependencyReport` without blindly upgrading packages across incompatible engine constraints.
