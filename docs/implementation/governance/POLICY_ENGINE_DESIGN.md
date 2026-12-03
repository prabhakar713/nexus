# Policy Engine Design

**Module:** `src/enterprise/compliance-governance.ts`

## Policy Model

- **Categories (`GovernanceCategory`):** `runtime`, `dependency`, `security`, `migration`, `transformation`, `validation`, `reporting`, `cicd`.
- **Enforcement Modes (`GovernanceEnforcementMode`):** `Enforce`, `Warn`, `Informational`, `Disabled`.
- **Required Metadata:** `policyId`, `name`, `description`, `category`, `version`, `scope`, `conditions`, `severity`, `enforcementMode`, `effectiveDate`, `owner`, `mandatorySecurity`.
