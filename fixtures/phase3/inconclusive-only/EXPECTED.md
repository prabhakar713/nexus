# inconclusive-only: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. Purpose: the only way to reach `INCONCLUSIVE` (no resolved item, but something unknown). `package.json` has no `main`, `exports`, `scripts` or dependencies, so no entry-point or export item exists.

`nexus inventory <dir>`:

| id | category | kind | conf | reason | file:line |
|---|---|---|---|---|---|
| INV-001 | unresolved | dynamic-require | UNPROVEN | dynamic-require | src/index.js:2 |

Totals: 1 item. `coverage`: resolved 0, total 1, ratio 0, byConfidence SAFE 0, REVIEW 0, UNPROVEN 1. Verdict **`INCONCLUSIVE`**, `complete` false. Exit 0 (exit 1 with `--fail-on unproven`). `service.kind` is `unknown`.
