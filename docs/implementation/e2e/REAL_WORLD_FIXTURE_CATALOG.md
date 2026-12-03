# Real-World Fixture Corpus Catalog

**Location:** `test/fixtures/e2e-corpus/`

| Fixture | Application Type | Module System | Transition | Key Scenarios |
| --- | --- | --- | --- | --- |
| `express-node16-app` | Express HTTP Service | CommonJS | `16 -> 24` | `process.assert`, `util.isArray`, `SlowBuffer`, live HTTP `/health` |
| `fastify-esm-app` | Fastify Service | ESM | `18 -> 24` | `import ... assert { type: 'json' }`, `package.json` `exports`, `fastify.listen` |
| `koa-ts-app` | Koa TypeScript App | TypeScript | `16 -> 24` | `fs.R_OK`, `url.parse` |
| `nestjs-worker-app` | NestJS Background Worker | CommonJS | `14 -> 24` | `worker_threads`, `child_process`, `crypto`, `tls`, native `bcrypt` |
| `cjs-esm-interop-app` | CJS + ESM Interop | Mixed | `16 -> 24` | Dynamic `import('./helper.mjs')`, `util.isBuffer` |
| `monorepo-workspaces` | Workspace Monorepo | CommonJS | `16 -> 24` | `workspaces`, `pnpm-workspace.yaml`, `package-lock.json` v3, restrictive `engines` |

Each fixture includes `package.json`, source files, lockfiles where applicable, and `expected.json`.
