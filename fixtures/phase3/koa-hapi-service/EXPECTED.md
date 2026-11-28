# koa-hapi-service: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. Koa with `@koa/router` (prefix from the `Router` constructor in the same file) and Hapi (`server.route` with an object and with an array). Command: `nexus inventory <dir>`.

Line rules: Koa/Express/Fastify call forms use the method-name token; a Hapi route object inside an array uses the line of the object literal's opening brace; a Hapi `route({...})` single object uses the line of the `route` token. A `method` array expands to one item per method, ordered by method name (`PATCH` before `PUT`).

| id | category | kind | conf | file:line | attrs |
|---|---|---|---|---|---|
| INV-001 | http-route | hapi | SAFE | src/hapi-server.js:5 | GET `/cards/{id}`, scope server (Hapi path syntax is kept as written) |
| INV-002 | http-route | hapi | SAFE | src/hapi-server.js:7 | POST `/cards`, server |
| INV-003 | http-route | hapi | SAFE | src/hapi-server.js:8 | PATCH `/cards/{id}`, server |
| INV-004 | http-route | hapi | SAFE | src/hapi-server.js:8 | PUT `/cards/{id}`, server |
| INV-005 | http-route | hapi | SAFE | src/hapi-server.js:10 | GET `/readiness`, server, **health readiness** |
| INV-006 | http-route | koa | SAFE | src/koa-app.js:7 | GET `/v1/balances/:account`, scope router, prefix `/v1` |
| INV-007 | http-route | koa | SAFE | src/koa-app.js:8 | POST `/v1/holds`, router, prefix `/v1` |
| INV-008 | http-route | koa | SAFE | src/koa-app.js:9 | GET `/v1/health`, router, prefix `/v1`, **health liveness** |
| INV-009 | env-var | process-env | SAFE | src/koa-app.js:13 | `KOA_PORT`, hasDefault true (`\|\|`) |
| INV-010 | entry-point | main | SAFE | package.json:4 | target `src/koa-app.js`, exists true |

Totals: 10 items, all SAFE; `files.total` 2; verdict `FINDINGS`, `complete` true; exit 0; `summary.health` = `["INV-005","INV-008"]`.

Must NOT appear: items for `app.use(router.routes())`, `app.use(async (ctx, next) => ...)`, `new Koa()`, `Hapi.server({ port: 5000 })` (the literal 5000 is never output), `server.start()`.
