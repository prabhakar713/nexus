# express-service: expected output (SYNTHETIC)

Status: **derived by reading the fixture and SPEC F1. Not executed** (no Node.js was available to the author). The first implementation run must either match this file or the mismatch must be explained and one of the two corrected in a separate, described step.

Used by: F1 acceptance tests F1-A01 to F1-A09, F1-A30 to F1-A33. Command: `nexus inventory <this dir>` (defaults: `--format json --literals safe --kind auto`).

## Top-level fields

| Field | Expected |
|---|---|
| `kind`, `schema` | `"nexus-inventory"`, `1` |
| `service.packageName`, `service.dirName`, `service.kind` | `synthetic-express-service`, `express-service`, `service` |
| `summary.total` | 20 |
| `summary.byCategory` | http-route 10, message-consumer 0, message-producer 0, scheduled-job 0, datastore-client 1, cache-client 1, http-client 1, env-var 4, api-spec 1, public-export 0, entry-point 2, unresolved 0 |
| `summary.health` | `["INV-006","INV-007"]` |
| `summary.envVarNames` | `["DATABASE_URL","FX_SERVICE_URL","PORT","REDIS_URL"]` (sorted, unique) |
| `coverage` | `resolved 20, total 20, ratio 1, byConfidence {SAFE 20, REVIEW 0, UNPROVEN 0}, files {total 2, analysed 2, skipped 0, errored 0}` |
| `verdict`, `complete` | `FINDINGS`, `true` |
| `errors`, `skipped`, `files` | all empty |
| exit code | 0 |

`files.total` counts source files (`src/server.js`, `src/routes/accounts.js`). `openapi.yaml` and `package.json` are read by dedicated readers and are not source files.

## Items (order is part of the contract; `attrs` shown without null fields that are listed in SPEC as always present)

| id | category | kind | conf | file:line | attrs |
|---|---|---|---|---|---|
| INV-001 | http-route | express | SAFE | src/routes/accounts.js:4 | method GET, path `/`, scope router, health null, prefix null |
| INV-002 | http-route | express | SAFE | src/routes/accounts.js:5 | GET `/:id`, router |
| INV-003 | http-route | express | SAFE | src/routes/accounts.js:6 | POST `/`, router |
| INV-004 | http-route | express | SAFE | src/routes/accounts.js:7 | DELETE `/:id`, router |
| INV-005 | http-route | express-mount | SAFE | src/server.js:14 | method null, path `/accounts`, scope app |
| INV-006 | http-route | express | SAFE | src/server.js:16 | GET `/health`, scope app, **health liveness** |
| INV-007 | http-route | express | SAFE | src/server.js:17 | GET `/ready`, app, **health readiness** |
| INV-008 | http-route | express | SAFE | src/server.js:21 | POST `/transfers`, app |
| INV-009 | http-route | express | SAFE | src/server.js:26 | GET `/limits`, app (line of the `.get` token, not of `app.route`) |
| INV-010 | http-route | express | SAFE | src/server.js:27 | PUT `/limits`, app |
| INV-011 | datastore-client | pg | SAFE | src/server.js:9 | package pg, flavor postgres |
| INV-012 | cache-client | ioredis | SAFE | src/server.js:10 | package ioredis, flavor redis |
| INV-013 | http-client | axios | SAFE | src/server.js:22 | package axios, method GET, urlSource env, envVar `FX_SERVICE_URL` |
| INV-014 | env-var | process-env | SAFE | src/server.js:9 | name `DATABASE_URL`, hasDefault false, sensitiveName false |
| INV-015 | env-var | process-env | SAFE | src/server.js:10 | `REDIS_URL`, hasDefault false |
| INV-016 | env-var | process-env | SAFE | src/server.js:11 | `PORT`, hasDefault **true** (`\|\|`) |
| INV-017 | env-var | process-env | SAFE | src/server.js:22 | `FX_SERVICE_URL`, hasDefault false |
| INV-018 | api-spec | openapi | SAFE | openapi.yaml:1 | specKind openapi, specVersion `3.0.3`, pathCount 2, operationCount 3 |
| INV-019 | entry-point | main | SAFE | package.json:4 | entryKind main, name null, target `src/server.js`, exists true |
| INV-020 | entry-point | script | SAFE | package.json:6 | entryKind script, name `start`, target `src/server.js`, exists true |

Must NOT appear: an item for `app.use(express.json())` (line 13, no path), for `app.listen(port)` (line 29), for `pool.query` (line 18), for the `test` script (package.json:7), or any item whose category is `public-export` (kind is `service`).

## JSONL (`--format jsonl`)

Exactly 22 lines: 1 header (`"type":"header"`), 20 items (`"type":"item"`, same order as above), 1 summary (`"type":"summary"`). Every line parses as JSON on its own. Lines end with `\n` only.

## CSV (`--format csv`)

Header row exactly: `id,category,kind,confidence,reason,file,line,method,path,destination,name,detail`. Line endings `\r\n`. 21 rows (header + 20). Two sample rows:

```
INV-006,http-route,express,SAFE,,src/server.js,16,GET,/health,,,health=liveness;pathRedacted=false;prefix=;scope=app
INV-013,http-client,axios,SAFE,,src/server.js,22,GET,,,axios,envVar=FX_SERVICE_URL;urlSource=env
```

Rule for `name`: the first non-null of `attrs.name` and `attrs.package` (SPEC 1.5), so the axios row has `axios` in `name` and not in `detail`. Corrected by T41: the author's sample rows predated the engine; the first sample omitted `pathRedacted=false` and the second kept `package=axios` in `detail`.

Rule for `detail`: all attrs not mapped to a dedicated column, sorted by key, as `key=value` joined by `;`; null is written as empty after `=`; arrays are joined with `|`.

## Variants

| Command | Expected |
|---|---|
| `--category http-route` | 10 items, `summary.total` 10, ids renumbered INV-001 to INV-010; `coverage` computed over the filtered set; the same exit code rules |
| `--literals none` | same 20 items, every `path` is null, `prefix` null, `destination` null; `health` kept (computed before literals are dropped); `specVersion` kept (version, not a literal) |
| `--fail-on review` | exit 0 (no REVIEW or UNPROVEN item) |
| `--out <dir inside the service>` | exit 2, nothing written, stderr starts with `nexus:` |
| `--out <file outside>` | file written; stdout is a summary object without `items` (`wrote`, `format`, `items` 20, `verdict` FINDINGS) |
