# memory-store: expected output (SYNTHETIC)

Status: derived by reading; the journal hash chain **verified** with `sed` + `shasum` (7 entries, all OK); everything else **derived by reading, not executed**. Fixed evaluation time for all commands: `--now 2026-11-28T00:00:00Z`.

Layout: `memory.json` (policy), `facts/{deps,outcomes,profiles,effort}.jsonl`, `proposals/RP-0001.json`, `journal.jsonl` (hash chain, same rules as the fleet ledger), `journal.hashes.txt`. (The macOS-only author tool `make-journal.jxa.js` is not imported into the repository, T40.)

Journal head (7 entries): `c561f19d77bb32f54fa74c15114e021281012a049c539681b31729968843a5c7`.

Projection rule: every fact id in `facts/*.jsonl` appears in exactly one `added` list of a `learn.append` journal entry, and every id in an `added` list exists in a fact file. `memory verify` checks both directions (`PROJECTION_MISMATCH` otherwise).

## `nexus memory verify --memory memory-store`

Exit 0. `{ "chain": { "ok": true, "entries": 7, "head": "c561f19d...a5c7" }, "facts": { "dependency-observation": 3, "finding-outcome": 2, "service-profile": 4, "effort": 4 }, "proposals": 1, "tiers": { "observed-internally": 13 }, "problems": [] }`. No fact has tier `verified` (an invariant: `verified` is reserved for facts proven by NEXUS itself, never by memory; a fact with `tier: "verified"` makes verify exit 1 `TIER_FORBIDDEN`).

## `nexus memory list --memory memory-store --now 2026-11-28T00:00:00Z`

| id | type | status at `--now` | why |
|---|---|---|---|
| DO-0001 | dependency-observation (express `>=4.17.0 <4.21.0` needs-upgrade-to 4.21.2) | **trusted** | 2 distinct-service confirmations = requiredConfirmations |
| DO-0002 | dependency-observation (left-pad 1.3.0 works-on-target) | **candidate** | 1 confirmation < 2, no owner sign-off |
| DO-0003 | dependency-observation (oracledb `>=6.0.0 <7`) | **expired** | trusted by owner-signoff, but `expiresAt` is exactly `2026-11-28T00:00:00.000Z`; **expiry is exclusive of the instant: `now >= expiresAt` means expired** |
| OC-0001 | finding-outcome (NX-R003, 3 services) | trusted | 3 confirmations |
| OC-0002 | finding-outcome (NX-R009, 1 service) | candidate | 1 < 2 |
| PF-0001..PF-0004 | service-profile | trusted | owner sign-off, expiry 2028 |
| EF-0001..EF-0004 | effort | trusted | owner sign-off |
| RP-0001 | recipe-proposal | proposed | supportingCount 3 >= proposalThreshold 3; never auto-applied |

Boundary tests: `--now 2026-11-27T23:59:59Z` -> DO-0003 trusted; `--now 2026-11-28T00:00:00Z` -> expired. An expired fact is **never** used by `similar`, `suggest` or `learn` confirmation counting, but is kept in the file (history).

## `nexus similar ../express-service --memory memory-store --now 2026-11-28T00:00:00Z`

Profile of the directory (from `scan` and `detect`, no inventory needed): from major **18** (declared in `baseline.json` if `--evidence` is given; otherwise from `engines`; the fixture has none, so pass `--from 18`), frameworks `["Express"]`, packageManager `null` (no lockfile), dependencies `axios, express, ioredis, pg` (from package.json). Tokens and weights: node:18 (3), fw:Express (2), dep:axios, dep:express, dep:ioredis, dep:pg (1 each) = 9.

| Rank | service | similarity | explanation tokens in common |
|---|---|---|---|
| 1 | svc-beta | **0.5455** | node:18, fw:Express, dep:express (6 of union 11) |
| 2 | svc-alpha | **0.2143** | fw:Express, dep:express (3 of union 14) |

svc-gamma (Hapi, node 16) and svc-omega (node 14) share nothing: similarity 0, omitted (only scores > `--min-similarity`, default 0.05, are listed). Output items are always labelled `"basis":"observed-internally"` and `"verified":false`. Exit 0. Only trusted, unexpired profiles take part.

## `nexus suggest ../express-service --from 18 --memory memory-store --now ...`

Exit 0. Output is advice only:

- `dependencies`: express 4.18.2 (declared) matches DO-0001 -> suggestion `needs-upgrade-to 4.21.2`, `basis` observed-internally, `confirmations` 2, `scope` nodeFrom `[16,18]` includes 18, nodeTo 24. axios, ioredis, pg: no observation. left-pad is not a dependency of this service (DO-0002 is not shown; it is candidate anyway).
- `findings`: none (no `scan` run recorded here), unless `--scan` is passed, in which case each finding whose `ruleId` has a trusted outcome (OC-0001: NX-R003 `fixed-manually`, category replace-api, 3 services) gets `precedent: { ... }`.
- `effort`: `{ "n": 2, "basis": "similar-services", "engineerDays": null, "reason": "INSUFFICIENT_HISTORY", "minHistory": 3 }`. With `--min-history 2`: `{ "n": 2, "min": 4, "median": 5.25, "max": 6.5 }` (effort of svc-beta 4 and svc-alpha 6.5; median of two = mean).
- Every suggestion carries `"autoApply": false`. The command writes no file and never changes a service dir (test: snapshot of the dir before and after).
- Header text of the human output: `Suggestions from internal observations. Not verified by NEXUS. Nothing has been applied.`

## `nexus learn <evidenceDir> --memory <copy of memory-store> --fleet <fleetDir> --now ...` (writes; steward only)

Input: `evidence-sample/express-service-evidence` (`outcomes.json`, `baseline/`, `runs/`). The memory directory is always a **copy** in tests. Rules:

1. `outcomes.json` must validate (whitelist, label regex, no unknown keys) and contain `certification`.
2. Default policy `requireCertified: true`: `--fleet` is required and the service must be `certified` in the ledger. With the fixtures as they are, `synthetic-express-service` is **not** in `fleet/fleet.json`, so `learn` exits 2 with `UNKNOWN_SERVICE` (negative test L-N1). A positive test builds a one-service fleet in a temp dir (using the `fleet` commands or a ledger prepared by the test) so that the service is certified.
3. Escape hatch for a pilot: `--allow-uncertified` is accepted only when `memory.json` policy has `allowUncertified: true`; facts then carry `"uncertified": true`, are always `candidate`, and never count as confirmations.

Expected effect when the service is certified (positive test L-P1), at `--now 2026-11-28T00:00:00Z`:

- the journal gains one `learn.append` entry (seq 8) with `service`, `evidenceSha256` = canonical sha256 of `outcomes.json`, `added`, `confirmed`;
- a service profile `PF-0005` (built from `--service-dir <copy of express-service>`; without that flag the profile is skipped with warning `PROFILE_SKIPPED`) and an effort fact `EF-0005` (engineerDays 6.5) are added as `candidate` (profiles and effort are not confirmable; they need an owner sign-off to become trusted);
- outcome `NX-R003` / label `url.parse to WHATWG URL` matches OC-0001 (`nodeFrom` contains 18, `nodeTo` 24) -> OC-0001 gains the service (count 4, already trusted);
- outcome `NX-R009` merges into OC-0002 -> 2 distinct services -> OC-0002 becomes **trusted** (2 >= required 2);
- dependency `express 4.17.1 -> 4.21.2` merges into DO-0001 (third confirmation, still trusted); `left-pad unchanged, tests pass` merges into DO-0002 -> 2 confirmations -> **trusted**;
- re-running `learn` with the same evidence: no-op, exit 0, `unchanged: true`, journal untouched (idempotent by service id + evidence hash);
- the same service with different evidence: exit 2 `SERVICE_ALREADY_LEARNED` (a service confirms a fact at most once).

Promotion rule for implementers: a fact becomes `trusted` when its number of **distinct confirming service ids** is >= `requiredConfirmations`, or when a valid owner sign-off exists. The trigger is the `confirmed`/`added` content of the `learn.append` entry; there is no separate promote event (ASSUMPTION A-15).

## Refusals (each a test, exit 2, nothing written, offending value never echoed)

| Input | Code |
|---|---|
| `outcomes.json` has a key outside the whitelist (for example `notes`, `stack`, `diff`, `source`, `code`) | `UNKNOWN_FIELD` |
| a `label` that does not match the label regex (backtick, `{`, `;`, `$(`, newline, over 80 chars) | `LABEL_REJECTED` |
| a label equal to or containing `FAKE_SECRET_DO_NOT_LEAK_9F3A7C1E` (configured canary) | `LABEL_REJECTED` (same code; the canary is not echoed) |
| a label that looks like a path (`/`-separated with a drive letter or `..`) | `LABEL_REJECTED` |
| a fact with `"tier": "verified"` supplied anywhere | `TIER_FORBIDDEN` |
| evidence dir inside the memory dir or inside any service dir | `EVIDENCE_LOCATION` |
| memory dir inside a service repo (git work tree) | `MEMORY_INSIDE_PROJECT` |
| `--write`-style flag auto-applying a suggestion | not offered; unknown option |
| `memory signoff DO-0002 --approver X --approval-ref Y` where X equals the last learner | `SEPARATION_OF_DUTIES` |
| `memory signoff` on an expired fact | `FACT_EXPIRED` |
| `memory expire DO-0001 --reason-code SYN` | allowed; adds `fact.expire` journal entry; the fact becomes `expired` immediately |

## Proposals

`nexus memory proposals --memory memory-store` lists `RP-0001` (`NX-R003`, supportingCount 3, status `proposed`). `graduation.fourRecipeTests` are all `false`. `nexus memory graduate RP-0001` is **not a NEXUS command**: graduation = a developer writes the recipe and its four tests (changes what it should; leaves look-alikes alone; second run changes nothing; formatting outside target untouched), a human approves in a PR, the recipe is registered in the normal recipe registry. `memory` only records `recipeId` and the PR reference afterwards (`nexus memory link-proposal RP-0001 --recipe-id <id> --approval-ref <ref>`), refused unless the four booleans are `true`.
