# Rollback record and rehearsal checklist (DRAFT TEMPLATE)

Rollback restores a **pair**: the previous artifact and the old Node runtime that artifact was built for. A Node 24 artifact cannot be assumed to run on the
old Node. People fill this in. An AI assistant may draft the empty form and the facts section (prompt 09); it never records a rehearsal result.

## 1. The pair

| Item | Value |
| --- | --- |
| Previous artifact id (image tag / build number) and checksum | |
| Where it is stored; retention until | |
| Old Node runtime (major.minor.patch) and location per host / base image tag | |
| Process-manager configuration for the old runtime (location) | |
| Dependency groups whose new versions exclude the old Node (from `05-dependencies/*/lockfile-diff-review.md`) | |
| Database / message schema changes in this release; backward compatible? | |
| Hosts' glibc and OS decision | |

## 2. Triggers and authority

| Trigger (metric and threshold, set by the service owner) | Who may invoke | How to reach them |
| --- | --- | --- |
| | | |

## 3. Rehearsal (pre-production; tick, time, name, evidence file)

| # | Step | Result | Time taken | Who | Evidence file |
| --- | --- | --- | --- | --- | --- |
| 1 | Old artifact retrievable; checksum matches | | | | |
| 2 | Old Node present on the target; the service account finds it (version managers often fail under systemd) | | | | |
| 3 | Process-manager config for the old runtime present and valid | | | | |
| 4 | Stop the Node 24 release cleanly (graceful shutdown; in-flight work drained) | | | | |
| 5 | Start the previous artifact on the old runtime | | | | |
| 6 | Health, readiness, liveness checks pass | | | | |
| 7 | Message and database compatibility confirmed by the owner | | | | |
| 8 | Load-balancer idle and keep-alive timeouts checked against the old and new runtimes | | | | |
| 9 | Traffic switched back; success checks pass | | | | |
| 10 | Total rollback time recorded and within the agreed limit | | | | |
| 11 | The old Node installation is **not** removed | | | | |

## 4. Result

- Rehearsal date (UTC): ______  Environment: ______
- Outcome: PASSED / FAILED / PARTIAL: ______
- Defects found and owners: ______
- Release manager sign-off: ______ (name, date) -> `approvals/G7-rollback.md`
