# NEXUS service report: payments-api

Node 18 to Node 24 (stepwise, 3 hops: 18 to 20, 20 to 22, 22 to 24). Ticket CHG0012345. Run 20261128T104503Z-7f3a. NEXUS 0.2.0. Finished 2026-11-28T11:12:40Z by a.rahman.

## Verdict: AMBER

**Rule A2:** at least one must-fix finding is still open.

1 must-fix item and 5 other items need a person before this service can be called done. A person must review before this service is certified.

## 1. What NEXUS changed

| Hop | SAFE recipes on this hop | Edits | Commit |
| --- | --- | --- | --- |
| 18 to 20 | none for this hop | 0 | none |
| 20 to 22 | util-extend, util-is-array, import-assertions-to-attributes | 4 | 3f9c2ab |
| 22 to 24 | fs-access-constants, slowbuffer | 1 | 8d41e07 |

5 edits in 4 files (SAFE sites only): `src/config/load.mjs` (2), `src/routes/transfer.js` (1), `src/util/files.js` (1), `src/util/merge.js` (1). REVIEW and UNPROVEN sites were left unchanged. Nothing was pushed.

## 2. Needs a human (6)

| Id | Kind | Where (file:line) | Code | What |
| --- | --- | --- | --- | --- |
| OI-001 | FINDING | `src/crypto/vault.js:57` | NX-R001 | must-fix: removed API; needs a security decision |
| OI-002 | REVIEW | `src/legacy/pad.js:14` | NX-R012 | requires-testing: replacement depends on the argument type |
| OI-003 | UNPROVEN | `src/plugins/loader.js:12` | NX-U001 | dynamic require: NEXUS cannot see what it loads |
| OI-004 | CERT | `test/fixtures/legacy-client.pem` | - | rsa 1024 bits; Node 24 rejects keys under 2048 |
| OI-005 | DEPENDENCY | `package-lock.json` | NX-W411 | bcrypt: the dependency database says upgrade for Node 24 |
| OI-006 | RUNTIME | `.nvmrc:1` | NX-W312 | 4 runtime declarations still name Node 18 (use bump-runtime) |

## 3. Dependencies and certificates

- Dependencies: lockfile v3; blocked: none; accepted by a person: legacy-pdf; native modules to watch: bcrypt; install scripts: 4.
- Dependency database: checked 2026-11-12 (fresh); verdicts: 0 blocker, 0 replace, 1 upgrade, 2 verify, 7 unknown package, 290 supported.
- Certificates: 3 checked, 1 weak key, 0 private key file, 0 could not be inspected.

## 4. Tests: old Node vs Node 24

| Run | Stages | Provider |
| --- | --- | --- |
| Baseline, Node 18 | install PASSED 38 s; lint NOT RUN; test PASSED 61 s; build PASSED 24 s | docker |
| Target, Node 24 | install PASSED 41 s; lint NOT RUN; test PASSED 58 s; build PASSED 27 s | docker |

Comparison: **SAME**. NEXUS records pass or fail per stage, not test counts.

## 5. Gates

| Gate | Status | Detail | Code |
| --- | --- | --- | --- |
| environment | GREEN | doctor: 0 fail, 1 warn |  |
| repository | GREEN | clean tree on branch node24/CHG0012345 |  |
| node-version | GREEN | Node 18 declared in 4 places |  |
| baseline | GREEN | install, test, build passed on Node 18 |  |
| dependencies | AMBER | 1 dependency accepted by a person; 1 upgrade verdict |  |
| certificates | AMBER | 1 weak key (rsa 1024) | NX-W404 |
| open-items | AMBER | 6 items need a person | NX-W501 |
| changes | GREEN | second dry run reports 0 edits |  |
| target-tests | GREEN | install, test, build passed on Node 24 |  |
| evidence | GREEN | 23 files hashed |  |

## 6. Evidence

Folder: `C:\w\evidence\payments-api`. 23 files hashed (SHA-256) in `upgrade/manifest.json`; manifest hash `d936d4d7dbc0f380434c061f66c4c3ee`.

- `6adfac954a719654` `01-discovery\report\report.json`
- `0458af8444182209` `08-evidence-summary\detect-final.json`
- `ab3ab80b961d0f51` `08-evidence-summary\sbom-after.json`
- `1f00d13d55984eb8` `03-recipes\hop-2.plan.json`
- `ec235e31ddf3899f` `03-recipes\hop-3.plan.json`

## 7. Approvals (to be completed by people)

| Check | Name | Date | Signature |
| --- | --- | --- | --- |
| [ ] Open items above reviewed or ticketed |  |  |  |
| [ ] Diff reviewed: git diff a1b2c3d..8d41e07 |  |  |  |
| [ ] Tests on Node 24 accepted (section 4) |  |  |  |

## 8. Rollback

Committed changes stay in git. To undo: `git revert 8d41e07 3f9c2ab` (newest first) on branch `node24/CHG0012345`, or return to `a1b2c3d`. NEXUS does not change engines, .nvmrc, Dockerfile or CI, and never pushes. Baseline logs: `02-baseline-old-node`.

This page holds file names, line numbers, counts and hashes only. No source code, no secrets. If the evidence folder changed after the manifest hash was taken, treat this page as stale.
