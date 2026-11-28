# evidence-sample: expected output (SYNTHETIC)

Status: derived by reading, **not executed**. Two evidence folders sit next to each other so that tests can copy them to a temp directory **outside** the service directory (the fixtures live in `research/.../fixtures` and `nexus/fixtures/phase3`, both outside any scanned service; tests that exercise the "inside the project" refusal copy the evidence under the service dir with `makeDir`).

| Folder | Purpose |
|---|---|
| `express-service-evidence/` | complete, READY baseline plus a compare pair and an outcomes file (for `learn`) |
| `incomplete-evidence/` | NOT_READY baseline with six unmet requirements |

Service dir used with both: `../express-service` (package name `synthetic-express-service`).

Sign-off hash rule: canonical sha256 of `baseline/scenarios.json` = canonical JSON of the parsed file (sorted keys, no whitespace) -> sha256 hex = `5959ae77354fa6e1d91af83a837c1cd840952b7921d9ee021eff10f9f46683d3`. Reformatting, CRLF conversion or key reordering of the file must not change it; changing a title, id, `critical` flag or adding a scenario must.

## 1. `nexus baseline check ../express-service --evidence express-service-evidence`

Exit 0. Verdict **READY**, `complete` true.

| Req | Name | Status | Detail |
|---|---|---|---|
| BL-01 | manifest-valid | met | `baseline.json` schema 1, fromMajor 18, toMajor 24, service name equals package name |
| BL-02 | interview-complete | met | no `[[REQUIRED]]` markers; all 8 sections non-empty |
| BL-03 | scenarios-defined | met | 6 scenarios >= minScenarios 3; 3 critical >= minCriticalScenarios 1 |
| BL-04 | scenarios-signed | met | role domain-owner, binds canonical sha256 `5959ae77...83d3`, matches current file, `identityVerified` **false** (reported as a note `ATTESTATION_ONLY`, not a failure) |
| BL-05 | old-node-tests | met | TR-001: phase baseline-old, node major 18 == fromMajor, exit 0, failed 0, total 43 |
| BL-06 | coverage-known | met | coverage.json status `adequate` (lines 82.5 >= weakCoveragePct 60) |
| BL-07 | characterization | met (not required) | coverage adequate, so no characterization tests are required |
| BL-08 | evidence-hygiene | met | evidence dir is outside the service dir; no env values; no file contains a forbidden key (`env`, `headers` values, `body`, `token`, `password`, `secret`) |

JSON: `{ "schema":1, "kind":"nexus-baseline-check", "service":"synthetic-express-service", "verdict":"READY", "complete":true, "requirements":[ {"id":"BL-01","name":"manifest-valid","status":"met","detail":"..."} ... 8 ], "unmet":[], "notes":["ATTESTATION_ONLY"], "coverage":"adequate" }`.

## 2. `nexus baseline check ../express-service --evidence incomplete-evidence`

Exit **1**. Verdict **NOT_READY**.

| Req | Status | Reason code |
|---|---|---|
| BL-01 | met | |
| BL-02 | **unmet** | `INTERVIEW_INCOMPLETE` (`[[REQUIRED]]` markers remain; the marker count is reported, never the text around them) |
| BL-03 | **unmet** | `SCENARIOS_BELOW_MINIMUM` (2 < 3) |
| BL-04 | **unmet** | `SCENARIOS_NOT_SIGNED` (no `scenarios-signoff.json`) |
| BL-05 | **unmet** | `NO_VALID_OLD_NODE_TEST_RUN` (TR-001 was recorded on Node 24, not the declared old major 18; wrong-runtime runs are listed as `rejectedRuns: [{ "runId":"TR-001", "reason":"WRONG_NODE_MAJOR" }]`) |
| BL-06 | **unmet** | `COVERAGE_UNKNOWN` (no `coverage.json`, and no `coverage/coverage-summary.json` in the service dir). Output carries `"coverage": "unknown"` |
| BL-07 | **unmet** | `CHARACTERIZATION_REQUIRED` (coverage unknown counts as weak; none recorded; at least 5 required) |
| BL-08 | met | |

`unmet` has 6 entries in requirement order. `fleet advance <svc> --to baseline-ready` must be refused while this verdict is NOT_READY (F4 test).

## 3. `baseline init|record` expectations

| Command | Expected |
|---|---|
| `baseline init ../express-service --evidence <new dir outside> --from 18 --ticket CHG-SYN-0012` | exit 0; creates `baseline/baseline.json`, `baseline/interview-notes.md` (template, 8 sections, each containing `[[REQUIRED]]`), `baseline/scenarios.json` with `"scenarios": []`, `baseline/test-results/`; prints the created paths; **never** writes inside the service dir |
| the same command again | exit 2 `EVIDENCE_EXISTS` (there is no force flag; the operator deletes the folder) |
| `--evidence` inside the service dir | exit 2 `EVIDENCE_INSIDE_PROJECT` |
| `--from` missing and no `engines` in package.json | exit 2 `FROM_MAJOR_REQUIRED` |
| `baseline record <svc> --evidence <dir> --type test-run --phase baseline-old --node-major 18 --exit-code 0 --passed 42 --failed 0 --skipped 1 --duration-ms 18234 --command-label "npm test"` | exit 0; writes `test-results/TR-00N.json` (next free number); flags whose name matches token/password/secret/key are refused |
| `--type test-run ... --env FOO=bar` | exit 2 `UNKNOWN_OPTION` (env values are never accepted; there is no such flag) |
| `--command-label "npm test --token abc"` | exit 2 `LABEL_REJECTED` (label must match `^[A-Za-z0-9 ._:/@+-]{1,80}$` and must not contain `--`; never echoed) |
| `--type signoff --scope scenarios --role domain-owner --approver X --approval-ref Y` | exit 0; writes `scenarios-signoff.json` with the canonical sha256 bound to the file **at that moment**; `identityVerified` false; refuses when `scenarios.json` is missing or has zero scenarios |
| signoff by `--approver` equal to `--recorded-by` | exit 2 `SEPARATION_OF_DUTIES` |
| `--type coverage` | exit 0; reads `<svc>/coverage/coverage-summary.json` (read-only; numbers only) and writes `coverage.json`; if the file does not exist writes `{"status":"unknown"}` and exit 0 with a warning |
| `--type scenarios-results --runtime old --file <json>` | validates against the results schema (section 4) and copies a normalised version to `runs/old/scenario-results.json` |
| editing `scenarios.json` after sign-off, then `baseline check` | BL-04 **unmet** `SIGNOFF_STALE` (hash differs) |

## 4. `nexus compare express-service-evidence/runs/old express-service-evidence/runs/new --scenarios express-service-evidence/baseline/scenarios.json`

Exit **1**. Output equals `express-service-evidence/expected/compare.expected.json` (key order is not significant; arrays are). In words: SC-001 same; SC-002 different (headers: `keep-alive` added on Node 24); SC-003 different (body hash); SC-004 different (status 400 -> 422); SC-005 `missing-new`; SC-006 same but timing warning (ratio 3 > threshold 2). Summary (all seven keys always present): same 2, different 3, missingOld 0, missingNew 1, missingBoth 0, unknown 0, timingWarnings 1. Verdict `FINDINGS`, `complete` **false** because SC-005 has no new result (an unmeasured scenario is UNPROVEN).

Timing rule: `ratio = newMs / oldMs` rounded to 4 decimals; warning when `ratio > --timing-ratio` (default 2) **and** `newMs - oldMs >= --timing-min-ms` (default 50). SC-006: ratio 3, difference 200 -> warn. SC-004: ratio 1.125 -> no warn. A timing warning never changes `result` (still `same`) and never affects the verdict on its own.

Header comparison: set comparison of lower-case header **names** (the results file stores names only); `x-request-id`, `date`, `content-length`, `etag`, `last-modified`, `set-cookie` are ignored by default (`--ignore-header` repeatable to add). `headersAdded`/`headersRemoved` are sorted.

Variants:

| Variant | Expected |
|---|---|
| old dir given twice | exit 2 `RUNTIME_MISMATCH` (old and new have the same `nodeMajor`) |
| `new` runtime major is not 24 and no `--expect-new` | exit 2 `RUNTIME_MISMATCH` |
| `--expect-new 22` and new major 22 | accepted |
| results of two different services | exit 2 `SERVICE_MISMATCH` |
| a result has a key outside the whitelist (`id,status,headers,bodySha256,durationMs`), for example `"body"` | exit 2 `FORBIDDEN_FIELD`; the offending value is never echoed; the key name is |
| `bodySha256` not 64 hex chars | exit 2 `SCHEMA` |
| a duplicate scenario id in one file | exit 2 `DUPLICATE_ID` |
| a scenario id that is not in `--scenarios` | reported with result `unknown-scenario`, verdict `FINDINGS`, `complete` false |
| all scenarios same | verdict `CLEAN`, `complete` true, exit 0 |
| `--out` inside a project dir | exit 2 |

Negative secret test: a copy of `runs/new/scenario-results.json` in which one result has `"body": "FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E"` -> exit 2; neither stdout, stderr nor the audit log contains `FAKE_SECRET_DO_NOT_LEAK`.

## 5. `outcomes.json` (input of `learn`, see `../memory-store/EXPECTED.md`)

Allowed keys only (whitelist): `schema, kind, service, fromMajor, toMajor, outcomes[], dependencies[], effort, certification`. Per outcome: `migId, ruleId, outcome (fixed-by-recipe|fixed-manually|accepted-risk|not-applicable), recipeId, fixCategory (replace-api|replace-package|config-change|code-restructure|other), label, durationMinutes, approvedBy`. `label` regex `^[A-Za-z0-9 ._:/()+>-]{1,80}$`. `certification.ledgerHeadSha256` placeholder (all `f`) in this sample; in real use `learn` checks that it equals the head of the fleet ledger **if** `--fleet` is given.
