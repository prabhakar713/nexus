# service-node22: expected NEXUS results (DRAFT)

Status: **derived by reading** `nexus/src/detect/rules.ts` and `nexus/src/detect/index.ts`. **Not run**. Verify with `nexus detect <this dir>` before using as a golden test. Compare findings as a set.

Synthetic fixture. No secrets of any kind.

## 0. Reconciled with the engine (T31, 2026-11-28)

The draft below (sections 1 to 5, kept as history) was derived by reading `rules.ts`. In T31 it was run: `nexus detect`, `nexus run` (dry run) and `npm test` on Node 24.22.3. `test/fixtures-services.test.ts` reads ONLY the `csv`, `csv-unproven` and `csv-recipes` blocks and the "Reconciled countsBySeverity" line of this section and compares them with what NEXUS prints, as sets. Every difference from the draft was checked against the fixture source and judged to be the engine being right (a rule added after the draft, or a corrected severity); none was adjusted to make the test pass.

```csv
file,line,ruleId
Dockerfile,1,NX-R047
src/fsutil.js,7,NX-R005
src/fsutil.js,11,NX-R017
src/fsutil.js,19,NX-R013
src/fsutil.js,23,NX-R012
src/legacy.js,10,NX-R003
src/legacy.js,11,NX-R007
src/legacy.js,12,NX-R009
src/legacy.js,13,NX-R008
src/legacy.js,14,NX-R006
src/legacy.js,15,NX-R011
src/legacy.js,19,NX-R004
src/legacy.js,23,NX-R002
```
Reconciled countsBySeverity: must-fix 4, requires-testing 4, verify 4, recommended 1 (total 13).
```csv-unproven
file,line,reason
src/fsutil.js,15,unknown-arguments
```
```csv-recipes
file,line,recipe,confidence,reason
src/fsutil.js,7,nexus.fs-access-constants,SAFE,namespace-binding
src/legacy.js,11,nexus.util-extend,SAFE,namespace-binding
src/legacy.js,12,nexus.util-is-array,SAFE,namespace-binding
src/legacy.js,19,nexus.slowbuffer,SAFE,namespace-binding
src/fsutil.js,11,nexus.dirent-path,SAFE,proven-dirent
src/fsutil.js,15,nexus.fs-truncate-fd,REVIEW,fd-not-proven
src/fsutil.js,23,nexus.buffer-ctor-literal,REVIEW,argument-type-unknown
src/legacy.js,10,nexus.url-parse,REVIEW,url-parse-review: url.parse() is deprecated (DEP0169); migrate to new URL(input[, base]) after verifying relative/query semantics.
src/legacy.js,14,nexus.process-assert,REVIEW,process-assert-no-binding: process.assert() was removed in Node 23; import node:assert and call assert.ok(...).
```

Differences from the draft (the engine is right in each case):

| Where | Rule | Change | Why |
|---|---|---|---|
| Dockerfile:1 | NX-R047 | added | New config rule NX-R047 (T27): the Dockerfile base image is an alpine variant (musl libc). The draft predates config rules. Correct: the Dockerfile says `FROM node:<major>-alpine`. |
| src/fsutil.js:11 | NX-R017 | added | `dirent.path` (T27). Listed as "no rule" in the draft. |
| src/fsutil.js:15 | NX-R018 | not a finding | Same as service-node20: `fd` is a bare parameter, reported as UNPROVEN (csv-unproven block). |
| src/fsutil.js:19 | NX-R013 | added | `process.binding('constants')` (T21), verify/REVIEW. |
| src/fsutil.js:23 | NX-R012 | added | `new Buffer(...)` is reported by NX-R012 (added in T21, after the draft was written). Correct: the draft itself lists these lines as "no rule". |

Recipes (dry run, all seven recipes): The draft said "confirm" for the namespace-qualified `buffer.SlowBuffer`: it is rewritten (SAFE, namespace-binding). Resolved.

---

## 1. Findings NEXUS SHOULD report

| File | Line | Rule | Severity | Note |
|---|---|---|---|---|
| src/legacy.js | 10 | NX-R003 | requires-testing | `url.parse` |
| src/legacy.js | 11 | NX-R007 | verify | `util._extend` (two arguments, second is an object literal) |
| src/legacy.js | 12 | NX-R009 | verify | `util.isArray` |
| src/legacy.js | 13 | NX-R008 | verify | `util.log` |
| src/legacy.js | 14 | NX-R006 | must-fix | `process.assert` (removed in 23) |
| src/legacy.js | 15 | NX-R011 | verify | property named `_headers` |
| src/legacy.js | 19 | NX-R004 | requires-testing | `buffer.SlowBuffer` through a namespace binding of `require('buffer')` |
| src/legacy.js | 23 | NX-R002 | must-fix | `tls.createSecurePair` |
| src/fsutil.js | 7 | NX-R005 | recommended | `fs.F_OK` |

```text
file,line,ruleId
src/legacy.js,10,NX-R003
src/legacy.js,11,NX-R007
src/legacy.js,12,NX-R009
src/legacy.js,13,NX-R008
src/legacy.js,14,NX-R006
src/legacy.js,15,NX-R011
src/legacy.js,19,NX-R004
src/legacy.js,23,NX-R002
src/fsutil.js,7,NX-R005
```

Expected `countsBySeverity`: must-fix 2, requires-testing 2, verify 4, recommended 1 (total 9). `errors`: none.

### Negative controls (MUST produce no finding)

| File | Line | Why |
|---|---|---|
| src/config.mjs | 2 | already uses `with { type: 'json' }`; NX-R010 must not fire |
| src/fsutil.js | 32 | `fs.constants.F_OK`, the supported form |
| src/fsutil.js | 33 | `crypto.createCipheriv`, a different API from `createCipher` |
| src/fsutil.js | 34 | `Array.isArray` |

## 2. Items NOT covered by any current rule

| Item | Where | Why not covered | KB link | Likely lane |
|---|---|---|---|---|
| `dirent.path` | src/fsutil.js:11 | Needs type information | KB-013 (removed in 24) | manual |
| `fs.truncate(fd, 0, cb)` | src/fsutil.js:15 | Needs type information | KB-013 | manual |
| `process.binding('constants')` | src/fsutil.js:19 | No rule; **confirm** status on 24 | none | manual |
| `new Buffer(n)` | src/fsutil.js:23 | No rule; **confirm** | none | manual |
| `fs.createReadStream(file)` default `highWaterMark` | src/fsutil.js:27 | Behaviour (second-hand) | KB-005 | memory comparison under load; confirm in official changelog |
| `require()` of an ES module | src/legacy.js:7 | Module-system behaviour (second-hand) | KB-008 | startup test; confirm in official docs |
| Whether `res` at src/legacy.js:15 really is an `OutgoingMessage` | src/legacy.js:15 | NX-R011 matches any property named `_headers`; the object type is not known (it is reported, but a person must confirm) | KB-013 | confirm the object type |
| OpenSSL 3.5 security level 2 | no key files on purpose | No key material shipped | KB-010 | `nexus certs` on real services |
| `AsyncLocalStorage`, `fetch` (undici 7) | none in code | Not exercised here | KB-011, KB-014 | behaviour tests on real services |

## 3. Recipes expected on a dry run (UNVERIFIED)

| Recipe | Target |
|---|---|
| `nexus.util-extend` | src/legacy.js:11 |
| `nexus.util-is-array` | src/legacy.js:12 |
| `nexus.fs-access-constants` | src/fsutil.js:7 |
| `nexus.slowbuffer` | src/legacy.js:19. **Confirm** by dry run: the recipe description names `new SlowBuffer(n)` from `node:buffer`; a namespace-qualified `new buffer.SlowBuffer(n)` may be skipped, in which case the detect finding stays for manual work |
| `nexus.import-assertions-to-attributes` | none |

## 4. Scan expectations

Declared major 22 in `engines.node`, `.nvmrc`, `Dockerfile`, CI matrix. npm with lockfile v3. `moduleType` null (CommonJS `.js` plus `.mjs`).

## 5. Baseline behaviour (reference only)

`npm test` (`test/smoke.mjs`) calls `canRead('.')` via `fs.F_OK`; passes on Node 22. Its behaviour on 24 depends on whether the deprecated constant still works at runtime (KB-012 says deprecated in 24, removal is 25, KB-028), so it is expected to pass with a deprecation warning; **confirm** by running with `--trace-warnings`.
