# minimal-clean: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. Purpose: the only way to reach `CLEAN`: nothing found, nothing unknown, nothing skipped, no errors.

`nexus inventory <dir>`: `items` is `[]`; `summary.total` 0; `coverage` resolved 0, total 0, **ratio 1** (as `buildCoverage` defines it for zero candidate sites), `files {total 1, analysed 1, skipped 0, errored 0}`; verdict **`CLEAN`**, `complete` true; `service.kind` `unknown`; exit 0 with every `--fail-on` value.

Negative companion (tests build it with `makeDir`, it is not a fixture file): add a second source file whose content is not valid UTF-8, or a 3 MiB source file, or a file the parser fails on. Expected: verdict **never** `CLEAN`; with no resolved item the verdict is `INCONCLUSIVE`, `complete` false, and the file appears in `skipped` or `errors`; a parse error also gives exit 2.
