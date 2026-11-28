# fastify-service: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. ESM, top-level `await`, default import of `fastify`. Command: `nexus inventory <dir>`.

| id | category | kind | conf | file:line | attrs |
|---|---|---|---|---|---|
| INV-001 | http-route | fastify | SAFE | src/app.js:7 | GET `/healthz`, scope app, **health liveness** |
| INV-002 | http-route | fastify | SAFE | src/app.js:8 | GET `/payments/:id`, app |
| INV-003 | http-route | fastify | SAFE | src/app.js:9 | POST `/payments`, app (handler is the 3rd argument; the options object is ignored) |
| INV-004 | http-route | fastify | SAFE | src/app.js:10 | DELETE `/payments/:id`, app (`route({ method, url })` form; line of the `route` token) |
| INV-005 | http-route | fastify | SAFE | src/app.js:15 | GET `/statements`, app |
| INV-006 | http-route | fastify | SAFE | src/app.js:15 | HEAD `/statements`, app (method array expands to one item per method, ordered by method name) |
| INV-007 | http-route | fastify | SAFE | src/app.js:21 | GET `/internal/ping`, scope plugin, prefix `/internal`, **health liveness** (inline plugin passed to `register` with a literal prefix; the parameter `instance` is provably the plugin instance) |
| INV-008 | datastore-client | mysql2 | SAFE | src/app.js:5 | package mysql2, flavor mysql (module specifier `mysql2/promise` maps to package `mysql2`) |
| INV-009 | env-var | process-env | SAFE | src/app.js:5 | `MYSQL_URL`, hasDefault false |
| INV-010 | env-var | process-env | SAFE | src/app.js:24 | `PORT`, hasDefault **true** (`??`) |
| INV-011 | entry-point | main | SAFE | package.json:5 | target `src/app.js`, exists true |
| INV-012 | entry-point | script | SAFE | package.json:7 | name `start`, target `src/app.js`, exists true |

Totals: 12 items, all SAFE; `coverage.files.total` 1; verdict `FINDINGS`, `complete` true; exit 0; `summary.health` = `["INV-001","INV-007"]`.

Must NOT appear: an item for `fastify.register(...)` itself (inline plugin, not a mount), `fastify.listen`, or `Fastify(...)`.
