# CI Test Automation

**Workflow:** `.github/workflows/e2e-matrix.yml`

## Triggers & Matrix

- **Pull Requests:** Runs E2E suites on every PR.
- **Scheduled Weekly Regression:** `cron: '0 3 * * 1'` (Monday 03:00 UTC).
- **Manual Dispatch:** `workflow_dispatch`.
- **Node.js Matrix:** `['16', '18', '20', '22', '24']` on `ubuntu-latest`.

## Commands Executed

```bash
npm ci --ignore-scripts
npm run build
npm test -- test/e2e-orchestrator-matrix.test.ts test/e2e-lifecycle-recipes.test.ts test/e2e-deps-security-perf.test.ts
npm run test:coverage -- test/e2e-orchestrator-matrix.test.ts test/e2e-lifecycle-recipes.test.ts test/e2e-deps-security-perf.test.ts
```
