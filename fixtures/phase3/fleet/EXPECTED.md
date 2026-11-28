# fleet: expected output (SYNTHETIC)

Status: derived by reading and by independent re-computation of the hash chain with `sed` + `shasum` (the chain is **verified**; every other value is **derived by reading, not executed**).

Files (**do not edit; any byte change breaks the hashes**):

| File | Purpose |
|---|---|
| `fleet.json` | registry and policy; sha256 `647a0873ec876d6ed7338eefd35e21e71e8b43a6fe8f81764746f5d6176fae98` (recorded in ledger entry 1; `fleet verify` flags a mismatch as `FLEET_JSON_CHANGED`, a warning, not a chain break) |
| `ledger.sample.jsonl` | 19 entries. Tests use prefixes: `head -n 1`, `head -n 16`, `head -n 19` |
| `ledger.sample.hashes.txt` | seq, event, service, hash for each line (reference) |
| `make-ledger.jxa.js` | macOS-only generator used by the author; documents the canonicalisation. NEXUS does not ship it and it is not imported into the repository (T40); the rule is implemented in `src/core/canonical.ts` |

Hash rule (SPEC F4 section 6): `hash = sha256_hex(canonicalJSON(entry without "hash"))`; canonical JSON = keys sorted by UTF-16 code unit, no whitespace, standard JSON string escapes; genesis `prev` = 64 zeros; a stored line is `canonicalJSON(entry including hash)` followed by `\n`.

Heads: after 1 line `d452912e48137204b05dd0fe60d7b325389ac5bd23954e14667ab2c91fa8e1c9`; after 16 `8ec241783e740fb4aef228a4589ac91ee319b841447cabfdfb3d57cec8003036`; after 19 `15000f1e25f382a7e6308cfca07058d1ced8ccbdff8024a7ce2d9a9a695e0806`.

The `approval.record` entries carry `bindsTo: { kind: "label-sha256", sha256 }`, a synthetic label hash. In a real ledger a G1 scenarios approval binds to the canonical sha256 of `scenarios.json` (`kind: "scenarios-sha256"`); the sample uses `label-sha256` because the fleet sample is deliberately not linked to the evidence sample. `fleet verify` accepts both kinds; it only verifies the link when `--evidence` is given and the kind is `scenarios-sha256`.

## Ledger content (what the 19 lines are)

| seq | event | service | notes |
|---|---|---|---|
| 1 | fleet.init | - | binds `fleet.json` hash, serviceCount 6 |
| 2 | service.start | shared-lib-core | ticket CHG-SYN-0001, state `discovery` |
| 3 | approval.record | shared-lib-core | G1, domain-owner, scope scenarios |
| 4 | service.advance | shared-lib-core | discovery -> baseline-ready (baselineVerdict READY) |
| 5 | approval.record | shared-lib-core | G2, service-owner, scope plan |
| 6 | service.advance | shared-lib-core | baseline-ready -> changes |
| 7 | service.advance | shared-lib-core | changes -> validating (G3) |
| 8 | approval.record | shared-lib-core | G6, domain-owner, scope compare |
| 9 | approval.record | shared-lib-core | G6, qa, scope test-green |
| 10 | approval.record | shared-lib-core | G6, security, scope security-review |
| 11 | service.advance | shared-lib-core | validating -> approved (compareVerdict CLEAN, testsGreenOld and testsGreenNew true) |
| 12 | approval.record | shared-lib-core | G7, release-manager, scope rollback |
| 13 | approval.record | shared-lib-core | G7, operations, scope rollout |
| 14 | service.advance | shared-lib-core | approved -> rolled-out (rollbackRehearsed true) |
| 15 | approval.record | shared-lib-core | GC, service-owner, scope certification |
| 16 | service.finish | shared-lib-core | rolled-out -> certified, `dod` DOD-01..DOD-10 all `met` |
| 17 | service.start | cards-api | ticket CHG-SYN-0002, `followedProposal` true |
| 18 | approval.record | cards-api | G1 domain-owner scenarios |
| 19 | service.advance | cards-api | discovery -> baseline-ready |

Gate approvals required (SPEC F4 section 3): G1 domain-owner/scenarios; G2 service-owner/plan; G6 domain-owner/compare, qa/test-green, security/security-review; G7 release-manager/rollback, operations/rollout; GC service-owner/certification (required by `finish`).

## `nexus fleet status --fleet <dir>` (ledger = 19 lines)

```
services: 6
certified: shared-lib-core
in progress: cards-api (baseline-ready)
not-started: accounts-api, notifications-worker, payments-api, statements-batch
blocked: none
chain: ok, 19 entries, head 15000f1e...e0806
```

JSON: `{ "schema":1, "kind":"nexus-fleet-status", "chain":{"ok":true,"entries":19,"head":"15000f1e25f382a7e6308cfca07058d1ced8ccbdff8024a7ce2d9a9a695e0806"}, "inProgress":["cards-api"], "services":[ {"name","state","since","ticket","dependsOn","dependenciesCertified"} ... sorted by name ], "counts": {"not-started":4,"baseline-ready":1,"certified":1, "discovery":0,"changes":0,"validating":0,"approved":0,"rolled-out":0,"blocked":0} }`. Exit 0. `dependenciesCertified` is false for accounts-api and payments-api only when shared-lib-core is not certified; at 19 lines it is true for both.

## `fleet next`

| Ledger prefix | Expected `proposal` | Ranking (full) | Explanation lines |
|---|---|---|---|
| 1 line (just `init`) | **shared-lib-core** | shared-lib-core, notifications-worker, statements-batch, cards-api. (accounts-api and payments-api ineligible: `DEPENDENCY_NOT_CERTIFIED shared-lib-core`) | rule 1: 2 uncertified dependents (accounts-api, payments-api). Remaining three: no certified services yet so similarity is 0 for all; risk ascending 1, 2, 4 |
| 16 lines | **cards-api** | cards-api (sim 0.4444), accounts-api (0.1667), statements-batch (0.0909), notifications-worker (0.0833, risk 1), payments-api (0.0833, risk 5) | rule 1: no remaining dependents for any; rule 2 similarity to certified {shared-lib-core}; tie at 0.0833 broken by risk ascending |
| 19 lines | `null`, `blockedBy: { service: "cards-api", state: "baseline-ready" }` | informational ranking: accounts-api, statements-batch, notifications-worker, payments-api | `IN_PROGRESS` |

Similarity (weighted Jaccard, SPEC F4 section 5): token weights node-major 3, framework 2, package manager 1, tag 1, keyDep 1. Worked numbers at 16 lines (certified reference = shared-lib-core: tokens node:16(3), pm:npm(1), tag:library(1), dep:lodash(1) = 6): cards-api 7, intersection 4, union 9 -> 0.4444; accounts-api 8, intersection 2, union 12 -> 0.1667; statements-batch 6, intersection 1, union 11 -> 0.0909; payments-api 7, intersection 1, union 12 -> 0.0833; notifications-worker 7, intersection 1, union 12 -> 0.0833. Scores are rounded to 4 decimals for output only; comparisons use unrounded numbers.

With several certified services the score of a candidate is the **maximum** over certified services (ASSUMPTION A-12).

## `fleet start`

| Command (ledger prefix) | Expected |
|---|---|
| `start shared-lib-core --ticket T1 --actor synthetic.engineer1` (1 line) | exit 0, appends `service.start` (state `discovery`), `followedProposal` true |
| `start cards-api ...` (1 line) | exit 0 but `followedProposal` **false** and the output carries a warning `NOT_PROPOSED` naming the proposal; start itself is allowed |
| `start accounts-api ...` (1 line) | exit 2, code `DEPENDENCY_NOT_CERTIFIED` (policy `requireDependenciesCertified`), ledger unchanged |
| `start accounts-api ...` (19 lines) | exit 2, code `MAX_IN_PROGRESS`, names `cards-api` and policy `maxInProgress 1`, ledger unchanged |
| `start accounts-api --allow-parallel --reason "x" --approver synthetic.serviceowner --approval-ref APR-X` (19 lines, policy `allowParallel:false`) | exit 2, code `PARALLEL_NOT_ALLOWED` (the flag cannot override a policy that forbids it) |
| same, with a copy of `fleet.json` edited to `allowParallel:true,maxInProgress:2` and the ledger re-initialised for it | exit 0; entry data has `parallel:true`, `reason`, `approver`, `approvalRef`; approver must have role service-owner (otherwise exit 2 `APPROVER_ROLE`) |
| `start unknown-svc` | exit 2 `UNKNOWN_SERVICE` |
| `start cards-api` (19 lines) | exit 2 `ALREADY_STARTED` |
| `start shared-lib-core` (16 lines) | exit 2 `ALREADY_CERTIFIED` |

## `fleet advance` and `fleet finish`

| Command | Expected |
|---|---|
| `advance cards-api --to changes` (19 lines) | exit 2 `GATE_NOT_MET G2`: missing approval `service-owner/plan` |
| `advance cards-api --to validating` | exit 2 `ILLEGAL_TRANSITION baseline-ready -> validating` |
| `advance cards-api --to changes` after a valid `approve cards-api --role service-owner --scope plan --approver synthetic.serviceowner --approval-ref APR-X` | exit 0 |
| `approve ... --approver synthetic.engineer1 --role qa` | exit 2 `APPROVER_ROLE` (not in `roles.qa`) |
| `approve ... --approver <same as actor>` with `separationOfDuties` | exit 2 `SEPARATION_OF_DUTIES` |
| `finish cards-api` (19 lines) | exit 2 `STATE_NOT_ROLLED_OUT`, lists the DoD items that would be unmet |
| `finish` on a service whose DoD has an unmet item | exit 2 `DOD_NOT_MET` with the item ids; ledger unchanged |
| `block cards-api --reason-code SYN_TEST` | exit 0, state `blocked`, remembers `from` state; `unblock` returns to it (needs a service-owner approval) |

## `fleet verify` negative tests (each starts from the 19-line file)

| Mutation | Expected |
|---|---|
| change one byte in line 5 (any value) | exit 1, `CHAIN_BROKEN`, `seq` 5 |
| delete line 7 | exit 1, `SEQ_GAP` at the entry after the gap (`seq` 8 follows 6) |
| swap lines 8 and 9 | exit 1 `SEQ_GAP` or `PREV_MISMATCH` at line 8 |
| append a line with a wrong `prev` | exit 1 `PREV_MISMATCH` |
| append a syntactically valid but unsigned-by-chain line (hash does not match content) | exit 1 `CHAIN_BROKEN` |
| `head -n 17` (truncate the tail) | exit 0, chain ok with 17 entries. **A truncated tail is not detectable without an external anchor** (documented limit; `--anchor <sha256>` makes `verify` exit 1 when the head differs) |
| CRLF line endings throughout | exit 0 (verify strips a trailing `\r` before parsing; the hash covers parsed content, not raw bytes) |
| BOM at file start | exit 2 `LEDGER_FORMAT` (a BOM is not accepted; tell the operator how to fix) |
| empty file | exit 2 `LEDGER_EMPTY` |
| edit `fleet.json` | chain ok, warning `FLEET_JSON_CHANGED` |
| ledger line containing a field named `token` or a string longer than 300 characters | exit 2 `LEDGER_FORBIDDEN_CONTENT` on append; on verify a warning |

Appends are made with `fs.appendFileSync` of a single line after re-verifying the chain, under a lock file (`ledger.lock`, `wx` flag, stale after 10 minutes with a message, never auto-removed).

`fleet status` and `fleet next` against a **broken** chain: exit 2 `CHAIN_BROKEN`; they never present a state derived from a broken chain.
