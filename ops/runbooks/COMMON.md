# Runbooks: common material (DRAFT)

Applies to all five runbooks (`14-to-24.md`, `16-to-24.md`, `18-to-24.md`, `20-to-24.md`, `22-to-24.md`).
Read this once, then the runbook for the service's current Node major.

## Evidence labels

| Label | Meaning | Source |
| --- | --- | --- |
| **V** | Verified on an official Node.js, npm or AWS page by the NEXUS knowledge base | `nexus/data/knowledge-base.json` entries with `"evidence": "verified"` (page cited per entry) |
| **S** | Second-hand: a third-party source. A person must confirm against nodejs.org before relying on it | KB entries with `"evidence": "second-hand"` |
| **confirm** | Not in the knowledge base. Written here as a thing to **check**, not as a fact. Confirm on the official Node.js release notes, API docs (including `nodejs.org/api/deprecations.html`) or migration guides before acting | this kit |

The knowledge base was checked on 2026-11-28 and covers majors 15 to 26 (`researchedMajors`). NEXUS never guesses above that range.
If a fact matters and is labelled S or confirm, a person reads the official page and records the result in the register.

## How NEXUS treats the jump

`{{NEXUS}} plan --from <major> --to 24` evaluates **every** major between the source and 24 and lists the knowledge-base entries introduced in
each. A service on 14 therefore sees 15 to 24; a service on 22 sees 23 and 24. The rung tables in each runbook are the same list, copied
from the knowledge base on the date above. Run `plan` on the real checkout: the knowledge base will have changed.

NEXUS detect rules (NX-R001 to NX-R011) see only API names in source. Behaviour changes (keep-alive, security level, async context,
locale) appear only in `plan` and need tests.

## Items that apply to every source version

| Item | Label | What to do |
| --- | --- | --- |
| Linux prebuilt Node binaries need glibc 2.28 or newer for Node 24 (KB-016). Amazon Linux 2 has glibc 2.26 and reached end of life 30 Jun 2026 (PLAYBOOK, V). A host below 2.28 is a Critical finding and the OS change is a separate release | V | Operations runs `ldd --version` on every host and every build image (Phase 3). Alpine/musl images use a different libc: whether an official musl build exists for your target is **confirm** |
| OpenSSL 3.5, default security level 2: RSA/DSA/DH under 2048 bits and ECC under 224 bits rejected (KB-010); OpenSSL 3.0 tightens algorithms and key sizes from Node 17 (KB-024) | V | Prompt 06 inventory; reissue weak keys; lowering the level is a security decision. Legacy algorithms (MD5/SHA-1 signatures, RC4, old PKCS#12 encryption) and custom OpenSSL options: **confirm** per use |
| AsyncLocalStorage uses AsyncContextFrame (KB-011) | V | Test correlation IDs, APM tracing, request context |
| Runtime deprecation warnings for `url.parse`, `SlowBuffer`, `fs.F_OK`-style constants (KB-012) | V | Run tests with warning flags; separate service from dependency sources |
| Removed in 24: `tls.createSecurePair`, `OutgoingMessage._headers`, `fs.truncate` with a file descriptor, `dirent.path` (KB-013) | V | NX-R002, NX-R011 detect two of these; `dirent.path` and `fs.truncate(fd)` are **not** covered by a current rule |
| undici 7 powers `fetch()` (KB-014) | V | Test every use of global `fetch`, streams and any `undici` import |
| npm 11 ships with Node 24 and does not run on Node 18 (KB-015). PLAYBOOK: needs Node 20.17+ on the 20 line or 22.9+; `--ignore-scripts` also covers `prepare`; no fallback audit endpoint | V | Decide the CI npm version; check the internal registry supports the audit endpoint `npm audit` uses with npm 11 |
| Native addon ABI changes with each major (KB-017) | V | Every native or prebuilt dependency is rebuilt or re-fetched for Node 24, the OS and the CPU. `nexus deps` hints at them |
| ICU updates each major; locale formatting can change (KB-018) | V | Never compare `toLocaleString`/`Intl` output to fixed strings; test statements, exports, rounding display |
| Jan 2026 security release: `async_hooks` plus stack exhaustion can exit with code 7; fix not backported to Node 18 (KB-019) | V | Test deeply nested payloads; do not rely on catching stack overflow |

## Items to CHECK for every source version (not asserted)

Not in the knowledge base. Treat each as a question. Record the answer and the official page in the register.

| Check | Why it is on the list |
| --- | --- |
| ESM/CJS: `require()` of ES modules, `"type": "module"`, `.mjs`/`.cjs`, extension rules, `createRequire`, dual-package resolution, loaders and `--experimental-*` flags in `NODE_OPTIONS` | KB-008 (require of ESM default on 22) is S. Resolution and loader details were not researched |
| `Buffer()` / `new Buffer()` constructor use | Deprecated for a long time; current status on 24 not in the knowledge base. No NEXUS rule |
| `process.binding(...)`, other `process.*` internals | No NEXUS rule; status on 24 **confirm** |
| `fs.rmdir(path, { recursive: true })` | KB-023: runtime-deprecated since 16. What happens on 24 **confirm**; common replacement is `fs.rm` (**confirm** semantics) |
| `http.ServerResponse.writeHeader` | KB-031 records removal in 26, not 24. A Node 24 target does not need it, a later move to 26 will (no NEXUS rule) |
| Timers, `setTimeout` with non-numeric delays, `events` max listeners, `Error` message formats, stack trace format used by log parsers | Not researched; check tests that match error text |
| `child_process`, `worker_threads`, `cluster`, `vm`, `inspector` use | Not researched |
| Stream defaults and error propagation (`highWaterMark` 16 KiB to 64 KiB is S: KB-005) | Memory behaviour under load |
| TypeScript, `@types/node`, ts-node, ts-jest, Babel, bundlers | PLAYBOOK says not to change TS target/module or the TS major as part of this migration; toolchain compatibility is per-package **confirm** |
| Container base image: tag, distro, libc, user, CA bundle, timezone/ICU data | The `FROM node:<major>` change is a configuration decision after assessment (PLAYBOOK Phase 8-12) |
| Process manager, service account, nvm under systemd | PLAYBOOK Phase 16: version managers often fail under systemd |

## Gates (same ids as `claude-setup/CLAUDE.service.md`)

| Gate | Stage | Who approves | Prompt |
| --- | --- | --- | --- |
| G0 | Intake and approvals (ticket, AI data handling, sandbox, registry) | ticket owner | 00 |
| G1 | Baseline on the old Node | QA / engineer | 02 |
| G2 | Discovery reviewed, plan accepted, before any edit | engineer + service owner | 01 |
| G3 | Each recipe applied after reading its patch | engineer (+ domain owner if flagged) | 03 |
| G4 | Each dependency group | engineer (+ security for crypto/identity/native/drivers) | 05 |
| G5 | Certificate and key inventory | security | 06 |
| G6 | Node 24 validation results | engineer + independent reviewer, QA, security, performance | 07 |
| G7 | Rollback rehearsal | release manager + operations | 09 |
| (Phase 18) | Certification | service owner | 08 |

Merge, push, deployment, traffic percentages and durations are decided by people through the bank's normal release process.
No prompt asks the agent to do them.

## Order of work (all versions; each runbook adds version-specific emphasis)

1. Approvals and intake (Phase 0): ticket, Claude data-handling approval, sandbox for tests, registry, install-script policy. (G0)
2. Hosts and OS (Phase 3): glibc on every host and image. This can block everything: start early, in parallel.
3. Discovery (prompt 01) and the certificate inventory (prompt 06). (G2, G5)
4. Baseline on the old Node (prompt 02). If tests are weak or missing, adding tests on the old Node is the first migration task. (G1)
5. Recipes (prompt 03), dry run then write, one recipe per commit. (G3)
6. Remaining findings, one per run (prompt 04). Highest severity first; crypto and money-adjacent items need their approvers.
7. Dependencies group by group (prompt 05). (G4)
8. Reviewer prompt (10) after each batch.
9. Node 24 validation (prompt 07). Humans run the behaviour tests the agent cannot. (G6)
10. Rollback rehearsal (prompt 09). (G7)
11. Evidence summary (prompt 08) and certification.

## Rollback in one sentence

Rollback restores a pair: the previous artifact and the old Node runtime it was built for. A Node 24 artifact cannot be assumed to run on the
old Node (a dependency group may exclude it). Keep CI building both until the rollback window closes.
