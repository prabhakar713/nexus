# Policy Exceptions and Waivers

**Module:** `src/enterprise/compliance-governance.ts` (`PolicyException`)

## Waiver Rules

- Every waiver records `exceptionId`, `policyId`, `targetRepoOrApp`, `reason`, `riskJustification`, `approver`, `createdAt`, `expiresAt`, and `reviewStatus`.
- **Expiry Enforcement:** Once `new Date(expiresAt) <= nowMs`, waivers stop suppressing violations (`exceptionStatus: 'expired'`) and appear in `expiredWaivers`.
- **Mandatory Security Protection:** Policies with `mandatorySecurity: true` cannot be waived (`exceptionStatus: 'disallowed-mandatory-security'`).
