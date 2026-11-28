# service-node20: expected NEXUS results (DRAFT)

Status: **derived by reading** `nexus/src/detect/rules.ts` and `nexus/src/detect/index.ts`. **Not run**. Verify with `nexus detect <this dir>` before using as a golden test. Compare findings as a set.

Synthetic fixture. Only fake value: `synthetic-passphrase-not-real`. ES module service (`"type": "module"`).

## 0. Reconciled with the engine (T31, 2026-11-28)

The draft below (sections 1 to 5, kept as history) was derived by reading `rules.ts`. In T31 it was run: `nexus detect`, `nexus run` (dry run) and `npm test` on Node 24.22.3. `test/fixtures-services.test.ts` reads ONLY the `csv`, `csv-unproven` and `csv-recipes` blocks and the "Reconciled countsBySeverity" line of this section and compares them with what NEXUS prints, as sets. Every difference from the draft was checked against the fixture source and judged to be the engine being right (a rule added after the draft, or a corrected severity); none was adjusted to make the test pass.

```csv
file,line,ruleId
Dockerfile,1,NX-R047
src/fsutil.js,5,NX-R005
src/fsutil.js,9,NX-R017
src/index.js,2,NX-R010
src/index.js,3,NX-R001
src/index.js,4,NX-R004
src/index.js,16,NX-R003
src/index.js,17,NX-R007
src/net.js,12,NX-R002
src/net.js,16,NX-R049
```
Reconciled countsBySeverity: must-fix 4, requires-testing 4, verify 1, recommended 1 (total 10).
```csv-unproven
file,line,reason
src/fsutil.js,13,unknown-arguments
```
```csv-recipes
file,line,recipe,confidence,reason
src/fsutil.js,5,nexus.fs-access-constants,SAFE,namespace-binding
src/index.js,2,nexus.import-assertions-to-attributes,SAFE,static-import-assert
src/index.js,4,nexus.slowbuffer,SAFE,remove-unused-import
src/index.js,17,nexus.util-extend,SAFE,namespace-binding
src/index.js,21,nexus.slowbuffer,SAFE,named-import-call
src/fsutil.js,9,nexus.dirent-path,SAFE,proven-dirent
src/fsutil.js,13,nexus.fs-truncate-fd,REVIEW,fd-not-proven
src/index.js,16,nexus.url-parse,REVIEW,url-parse-review: url.parse() is deprecated (DEP0169); migrate to new URL(input[, base]) after verifying relative/query semantics.
```

Differences from the draft (the engine is right in each case):

| Where | Rule | Change | Why |
|---|---|---|---|
| Dockerfile:1 | NX-R047 | added | New config rule NX-R047 (T27): the Dockerfile base image is an alpine variant (musl libc). The draft predates config rules. Correct: the Dockerfile says `FROM node:<major>-alpine`. |
| src/fsutil.js:9 | NX-R017 | added | `dirent.path` read from a `readdirSync(..., { withFileTypes: true })` result (new rule in T27, removed in 24). Followed through the `.map((d) => d.path)` callback. must-fix, REVIEW (the property is read; the replacement is a person's choice). |
| src/fsutil.js:13 | NX-R018 | not a finding | `fs.truncate(fd, 0, cb)`: `fd` is a plain function parameter, so NEXUS cannot tell a descriptor from a path. It is reported as an UNPROVEN site (reason unknown-arguments), which makes the verdict INCONCLUSIVE-capable, not as a finding. Correct: guessing would be worse. See the csv-unproven block. |
| src/net.js:16 | NX-R049 | added | A request made with the global agent (no agent option) is reported by NX-R049 (T38, after the draft was written), confidence UNPROVEN: the effect on a given upstream is not knowable statically. Correct: the call passes no agent. |

Recipes (dry run, all seven recipes): The draft said "confirm" for `nexus.slowbuffer`: the named import from `node:buffer` is rewritten at line 21 and the unused import specifier is removed (line 4, a cleanup). Resolved.

---

## 1. Findings NEXUS SHOULD report

| File | Line | Rule | Severity | Note |
|---|---|---|---|---|
| src/index.js | 2 | NX-R010 | must-fix | `import ... assert { type: 'json' }` |
| src/index.js | 3 | NX-R001 | must-fix | named import `createCipher` from `node:crypto` (import specifier) |
| src/index.js | 4 | NX-R004 | requires-testing | named import `SlowBuffer` from `node:buffer` (import line only; `new SlowBuffer` on line 21 is not reported) |
| src/index.js | 16 | NX-R003 | requires-testing | `url.parse` through a default import of `node:url` |
| src/index.js | 17 | NX-R007 | verify | `util._extend` with a two-argument call whose second argument is an object literal |
| src/net.js | 12 | NX-R002 | must-fix | `tls.createSecurePair` |
| src/fsutil.js | 5 | NX-R005 | recommended | `fs.X_OK` |

```text
file,line,ruleId
src/index.js,2,NX-R010
src/index.js,3,NX-R001
src/index.js,4,NX-R004
src/index.js,16,NX-R003
src/index.js,17,NX-R007
src/net.js,12,NX-R002
src/fsutil.js,5,NX-R005
```

Expected `countsBySeverity`: must-fix 3, requires-testing 2, verify 1, recommended 1 (total 7). `errors`: none.

## 2. Items NOT covered by any current rule

| Item | Where | Why not covered | KB link | Likely lane |
|---|---|---|---|---|
| `dirent.path` (read from `readdirSync(..., { withFileTypes: true, recursive: true })` results) | src/fsutil.js:9 | Needs type information (SPEC section 6) | KB-013 (removed in 24) | manual; replace with the supported property after confirming on the target docs |
| `fs.truncate(fd, 0, cb)` with a file descriptor | src/fsutil.js:13 | Needs type information | KB-013 (removed in 24) | manual |
| `net.connect({ host, port })` without family options | src/net.js:8 | Behaviour | KB-003 (autoSelectFamily, second-hand) | test every outbound connection; confirm in official docs |
| `http.get` with default global agent | src/net.js:16 | Behaviour | KB-001 | test partner calls |
| Call sites of `createCipher` | src/index.js:11 | Rule reports the import line only | KB-007 | security and domain-owner decision |
| `new SlowBuffer(n)` use | src/index.js:21 | Rule reports the import line only | KB-012 | recipe `nexus.slowbuffer` (named import from `node:buffer`: should match the recipe description; dry run to confirm) |
| ESM JSON import after the `with` change | src/index.js:2 | Runtime behaviour of import attributes on the target | KB-006 | validate on Node 24 |
| Support status of Node 20 itself | all | Not a code finding | not in the knowledge base: **confirm** on the official Node release page | planning |

## 3. Recipes expected on a dry run (UNVERIFIED)

| Recipe | Target |
|---|---|
| `nexus.import-assertions-to-attributes` | src/index.js:2 |
| `nexus.util-extend` | src/index.js:17 (second argument is an object literal) |
| `nexus.fs-access-constants` | src/fsutil.js:5 |
| `nexus.slowbuffer` | src/index.js:4 and :21 (**confirm**) |

## 4. Scan expectations

Declared major 20 in `engines.node`, `.nvmrc`, `Dockerfile`, CI matrix. `moduleType` `module`. npm with lockfile v3.

## 5. Baseline behaviour (reference only)

`npm test` imports `src/index.js` and calls `encrypt`; passes on Node 20 and is expected to fail on 22 and 24 (`createCipher` removed in 22; and the `assert` import syntax fails to load on 22).
