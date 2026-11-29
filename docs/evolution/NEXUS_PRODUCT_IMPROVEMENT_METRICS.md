# NEXUS Product Improvement Metrics

Measurement populations are strictly separated:
1. **Internal Automated Tests (`vitest`):** `202` test files (`4,100+` tests) verifying AST precision, sandbox purity, RBAC, and API contracts.
2. **Sanitized Pilot Fixtures (`n = 6` profiles):** `5/6 (83.3%)` automated pass, `100%` SAFE precision, `100%` idempotency, `100%` SHA-256 rollback (`phase16-pilot-program.test.ts`).
3. **Production / Opt-In Telemetry:** Currently `0` external production telemetry events (no external usage metrics fabricated).
4. **Feedback Loop:** Sanitized diagnostic -> `FailureIntelligenceStore` classification -> regression fixture (`test/regressions/*`) -> fix -> `npm run release:gate` -> release.
