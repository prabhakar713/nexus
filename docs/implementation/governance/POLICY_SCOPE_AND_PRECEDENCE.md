# Policy Scope and Precedence

**Module:** `src/enterprise/compliance-governance.ts` (`resolveEffectivePolicies`)

## Precedence Hierarchy

`organization` < `business-unit` < `team` < `repository` < `application` < `environment`

## Mandatory Security Invariant

If a broader scope defines `mandatorySecurity: true` with `enforcementMode: 'Enforce'`, a narrower scope cannot downgrade it to `Warn`, `Informational`, or `Disabled`; the conflict is recorded in `PolicyConflict[]` and the stricter `Enforce` rule is retained.
