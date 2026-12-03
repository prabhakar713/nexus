# Node.js 18 to 24 Real Migration Report

## Scope & Honest Environment Disclosure

- **Target Fixture:** `test/fixtures/e2e-corpus/fastify-esm-app` (`type: "module"`, `engines.node: ">=18.0.0"`, `import pkg from './package.json' assert { type: 'json' }`, `fastify.listen(3000, '127.0.0.1')`, `req.connection.remoteAddress`).
- **Host Runtime Constraint:** On this macOS arm64 host without Docker, `discoverNodeRuntimes()` confirmed **Node.js `v16.20.2`** and **`v24.22.3`** are available, while **Node.js 18 is NOT installed**.
- **What Was Executed Live:**
  1. **Node 18 -> 24 CLI Analysis & Reporting:** `node dist/cli/index.js intelligence-report test/fixtures/e2e-corpus/fastify-esm-app --from 18 --to 24 --format md`
     - Readiness Score: `84/100` (after P2 `NX-R010` recipe-mapping fix; capped `<= 90` because `validationStatus: not-run`)
     - Detected `NXU-349c221d18b3` (`NX-R010`, `index.mjs:1`, `critical`, `SAFE`, Auto-Fix: `nexus.import-assertions-to-attributes`)
  2. **Node 16 -> 24 Full Live Runtime Migration (`express-node16-app`):**
     - **Baseline (`v16.20.2`):** Unit tests passed, live HTTP `/health` returned `200`.
     - **Unfixed Target (`v24.22.3`):** Failed (`process.assert is not a function`) -> `migration-regression`.
     - **After `runRecipes()` + Fixed Target (`v24.22.3`):** `process.assert` -> `assert.ok` and `util.isArray` -> `Array.isArray`; unit tests and live HTTP `/health` both passed on Node `v24.22.3`.
- **Blocker for Live Node 18 Baseline Execution:** Node 18 binary / Docker absent on local host; covered in `.github/workflows/e2e-matrix.yml` (`node: ['16', '18', '20', '22', '24']`).
