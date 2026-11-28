# dynamic-unproven: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. Every dynamic shape here must produce an `UNPROVEN` item, never be silently skipped, and the verdict must never be `CLEAN`. Command: `nexus inventory <dir>`.

Rule recap (SPEC F1 section 3): the receiver is proven to be an Express app (`const app = express()`), but when the **method or the path of a route cannot be resolved to a static string** the route is `UNPROVEN`. A path with a static head and a dynamic tail would be `REVIEW` with `reason partial-path` (not in this fixture).

| id | category | kind | conf | reason | file:line | attrs |
|---|---|---|---|---|---|---|
| INV-001 | http-route | express | UNPROVEN | dynamic-path | src/dynamic.js:6 | method GET, path null (`base + '/status'`: the head is a variable), scope app |
| INV-002 | http-route | express | UNPROVEN | computed-method | src/dynamic.js:7 | method null (`app[m](...)`), path `/dyn`, scope app |
| INV-003 | http-route | express | UNPROVEN | dynamic-path | src/dynamic.js:10 | method GET, path null (`buildPath()`), scope app |
| INV-004 | env-var | process-env | SAFE | | src/dynamic.js:4 | `API_BASE`, hasDefault false |
| INV-005 | env-var | process-env | UNPROVEN | computed-property | src/dynamic.js:12 | name null (`process.env[name]`), hasDefault null |
| INV-006 | entry-point | main | SAFE | | package.json:4 | target `src/dynamic.js`, exists true |
| INV-007 | unresolved | dynamic-require | UNPROVEN | dynamic-require | src/dynamic.js:9 | (no attrs) |

Totals: 7 items; SAFE 2, REVIEW 0, UNPROVEN 5.
`coverage`: resolved 2, total 7, ratio **0.2857**, files {total 1, analysed 1, skipped 0, errored 0}.
Verdict `FINDINGS` (two resolved items exist) with `complete` **false**. Exit 0 by default; `--fail-on unproven` exits **1**; `--fail-on review` also exits 1.

Must NOT appear: an item for `process.argv[2]` or `process.argv[3]` (not environment access), for `methods.forEach`, or for `console.log`.
