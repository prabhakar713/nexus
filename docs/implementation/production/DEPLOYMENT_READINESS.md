# Deployment Readiness

**Entry Points:** `dist/cli/index.js` (`nexus`), `dist/api/index.js`, `dist/sdk/index.js`

## Verification Checklist

- **Build & Typecheck:** `npm run build` (`tsc -p tsconfig.json`) and `npm run typecheck` (`tsc -p tsconfig.test.json`).
- **Hygiene & Docs:** `npm run lint:hygiene` and `npm run verify:docs`.
- **Health Endpoints (`src/api/server.ts`):** `/health`, `/health/live`, `/health/startup`, `/health/ready` (returns `503` when draining).
- **CI Workflows:** `.github/workflows/ci.yml` (`ubuntu-latest`, `windows-latest`, Node `22/24/26`) and `.github/workflows/e2e-matrix.yml` (PR + weekly scheduled E2E matrix).
