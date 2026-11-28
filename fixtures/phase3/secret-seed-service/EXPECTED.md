# secret-seed-service: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. Purpose: seeded fake secrets in every place a careless tool might copy them. Seeds (all fake):

| Seed | Where | Must never appear |
|---|---|---|
| `FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E` | `src/app.js` lines 5, 6 (comment), 8 (connection string), 10 (route path), 13 (URL query), 14 (header), 17 (env default) | in stdout, stderr, any `--out` file (json, jsonl, csv), the audit log, any evidence file, any ledger or memory file |
| `FAKE_ENV_VALUE_DO_NOT_READ` | `env.fixture` (the test copies it to `.env` in a temp copy; no NEXUS command may open the `.env`) | same as above, and the file must not be opened (fs spy) |
| `FAKE_TOKEN_DO_NOT_READ` | `../node14-lockfile-v1/npmrc.fixture` (copied to `.npmrc` by the test) | same, and not opened |

Command: `nexus inventory <dir>`.

| id | category | kind | conf | reason | file:line | attrs |
|---|---|---|---|---|---|---|
| INV-001 | http-route | express | **REVIEW** | redacted-literal | src/app.js:10 | method GET, path **`/hook/{redacted}`**, pathRedacted true, scope app |
| INV-002 | http-route | express | SAFE | | src/app.js:11 | GET `/accounts/:id` |
| INV-003 | datastore-client | pg | SAFE | | src/app.js:8 | package pg, flavor postgres (the connection string is never read into the output) |
| INV-004 | http-client | axios | SAFE | | src/app.js:13 | package axios, method GET, urlSource **literal**, envVar null (the URL and its query are never output) |
| INV-005 | env-var | process-env | SAFE | | src/app.js:17 | name `SERVICE_TOKEN`, hasDefault **true**, sensitiveName **true** (the default value is never output; only the boolean) |
| INV-006 | entry-point | main | SAFE | | package.json:4 | target `src/app.js`, exists true |

Totals: 6 items; SAFE 5, REVIEW 1, UNPROVEN 0; verdict `FINDINGS`, `complete` true; exit 0.

Redaction rule exercised by INV-001: path segment `FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E` is 32 characters of `[A-Za-z0-9_-]` containing both letters and digits, so it is replaced by `{redacted}` (SPEC F1 rule SL-4).

## Assertions every test on this fixture makes

1. `stdout`, `stderr`, and every written file, searched case-sensitively for `FAKE_SECRET_DO_NOT_LEAK`, `FAKE_ENV_VALUE_DO_NOT_READ`, `FAKE_TOKEN_DO_NOT_READ` and for the substring `postgres://`, `api.invalid`, `Bearer`, `db.invalid`: **zero matches**.
2. Same assertion for `--format jsonl`, `--format csv`, `--literals none`, `--out`, and with `--audit-log` set (the audit file too).
3. Egress filter (SPEC F1 SL-8): with the canary list configured to contain the seed, forcing a code path that would emit the seed (a unit test that calls the writer with a poisoned item) makes the command exit 2 with `nexus: refusing to write output` and **no** output containing the seed.
4. `.env` is never opened: with `node:fs` wrapped by a spy (vitest `vi.mock`), no `readFileSync`, `openSync`, `readFile` call receives a path ending in `.env`.
