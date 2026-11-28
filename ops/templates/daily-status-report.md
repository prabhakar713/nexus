# Daily status report (DRAFT TEMPLATE)

One page per service per working day, saved as `status/YYYY-MM-DD.md`. Facts only, with pointers. No source code, no secrets, no log lines.
A stage not run is "not run".

| Field | Value |
| --- | --- |
| Date (UTC) / author | |
| Service / ticket / branch | |
| Node: from -> 24 | |
| Overall status | on track / at risk / blocked |

## Gate status

| Gate | State (not started / in progress / waiting for approval / approved / rejected) | Waiting on (name) |
| --- | --- | --- |
| G0 intake | | |
| G1 baseline | | |
| G2 discovery | | |
| G3 recipes | | |
| G4 dependency groups (n of N) | | |
| G5 certificates | | |
| G6 Node 24 validation | | |
| G7 rollback | | |

## Findings

| Severity | Open | In progress | Blocked | Verified | Accepted risk |
| --- | --- | --- | --- | --- | --- |
| must-fix | | | | | |
| requires-testing | | | | | |
| verify | | | | | |
| recommended | | | | | |

## Today

- Done (commit ids, register ids):
- Commands run by the AI assistant (count, any refused or prompted unexpectedly):
- Approvals received (file names in `approvals/`):

## Not run / not verified

- 

## Blockers and decisions needed (who, by when)

- 

## Safety checks (tick; any "no" is reported the same day)

- [ ] No push, merge or deploy happened.
- [ ] No secret or key file was opened by the assistant (check `claude-tool-audit.jsonl` if enabled).
- [ ] No test was edited to make it pass.
- [ ] Evidence folder outside the repository; nothing from it left the VDI except via the checklist.
- [ ] Open "confirm" items: ____ (count) with owner.
