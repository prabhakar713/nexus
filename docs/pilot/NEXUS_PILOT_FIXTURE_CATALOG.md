# NEXUS Pilot Fixture Catalog

All 6 sanitized pilot fixtures live under `nexus/fixtures/pilot/` and contain zero proprietary code, secrets, or PII.

| Fixture | Path | Intentional Challenges | Expected Automated Behavior |
|---|---|---|---|
| **Profile A** | `fixtures/pilot/profile-a-express-cjs` | `url.parse`, `util.isArray`, `new Buffer` | `SAFE` rewrites applied; `npm test` passes; SHA-256 rollback restores byte-for-byte. |
| **Profile B** | `fixtures/pilot/profile-b-ts-esm-fastify` | TypeScript + ESM + Fastify 4 | Clean scan/detect; 0 unsafe rewrites; `npm test` passes. |
| **Profile C** | `fixtures/pilot/profile-c-enterprise-micro` | `util.isArray`, `pg`, `kafkajs`, `Dockerfile` | `SAFE` rewrite on `util.isArray`; `npm test` passes; banking/deployment surfaces detected. |
| **Profile D** | `fixtures/pilot/profile-d-monorepo` | Workspaces (`packages/shared-auth`, `apps/orders-api`) | `SAFE` rewrite in shared workspace package; cross-package test passes. |
| **Profile E** | `fixtures/pilot/profile-e-legacy-node16` | `util.isError` (removed in Node 24), `fs.rmdirSync({ recursive: true })`, `request` | `SAFE` count `0`; `npm test` fails on Node 24 until developer manually replaces `util.isError`. |
| **Profile F** | `fixtures/pilot/profile-f-koa-diverse` | Koa 2 + `util.isArray` | `SAFE` rewrite applied; `npm test` passes. |
