# Enterprise Stress Test Results (`test/stress-enterprise.test.ts`)

Measured directly on Node.js `v24.22.3` (`darwin-arm64`) using `npx vitest run test/stress-enterprise.test.ts`:

| Fixture | Scale Profile | Observed Result | Duration |
|---|---|---|---|
| **Test A** | 75 deps, 25 Express REST APIs, MongoDB (`mongoose`) | 75+ graph nodes, 25/25 routes, MongoDB deprecated options detected | `51 ms` |
| **Test B** | 350 deps, 110 TS REST APIs, `ioredis` + `pg` | 350+ graph nodes, 110/110 routes, clean dependency integrity | `38 ms` |
| **Test C** | 520 deps, 60+ Kafka topics, DLQ, Schema Registry, SIGTERM | 520+ graph nodes, 66 topics, 6 groups, DLQ + Schema Registry + SIGTERM verified | `8 ms` |
| **Test D** | 1,050 deps monorepo (`workspaces`), 110 APIs, Kafka + RabbitMQ, Docker + K8s | 1,050+ graph nodes, 110/110 routes, `NX-R047`/`NX-R056` container/K8s findings | `67 ms` |
| **Test E** | Legacy Node 14 CommonJS, `bcrypt` native, `aws-sdk` v2, `elasticsearch`, rollback | Native `bcrypt`, `aws-sdk` v2, `elasticsearch`, `NX-R028`, `NX-R012` detected; rollback restored `package.json` | `7 ms` |

Total test file duration: `405 ms` (`5/5` passed, `0` failures).
